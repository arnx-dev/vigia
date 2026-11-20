import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { prComment, syncIssues } from "../src/github.js";
import type { Runner } from "../src/run.js";
import type { ChangeEntry, Finding } from "../src/types.js";

const entry = (id: string, kind: ChangeEntry["kind"] = "removed"): ChangeEntry => ({
  id,
  vendor: "acme",
  date: "2026-09-23",
  title: "Checkout moved",
  kind,
  breaking: false,
  endpoints: [],
  replacements: [],
  fields: [],
  resources: [],
  api_version: null,
  scope_prefix: null,
  sunset_date: null,
  quote: "GET /v2/x is removed.",
  url: "https://docs.example.com/changelog",
});
const finding = (id: string, line: number, failing = true): Finding => ({
  id: `${id}@a.ts:${line}`,
  entry: entry(id),
  site: { vendor: "acme", via: "url", method: "GET", path: "/v2/x", file: "a.ts", line, snippet: "", argKeys: null },
  failing,
  reason: "r",
  daysLeft: null,
});

interface Call {
  cmd: string;
  args: string[];
  input?: string;
  env?: NodeJS.ProcessEnv;
}
function fake(list: unknown[] = [], fail: (args: string[]) => boolean = () => false) {
  const calls: Call[] = [];
  const run: Runner = (cmd, args, _cwd, input, env) => {
    calls.push({ cmd, args, input, env });
    if (fail(args)) return { code: 1, stdout: "", stderr: "no" };
    return { code: 0, stdout: args[0] === "issue" && args[1] === "list" ? JSON.stringify(list) : "", stderr: "" };
  };
  return { run, calls };
}

describe("syncIssues", () => {
  it("edits an existing issue matched on [entryId]", () => {
    const { run, calls } = fake([{ number: 7, title: "vigia: acme removed — Old [1a2b3c4d]" }]);
    syncIssues([finding("1a2b3c4d", 3), finding("1a2b3c4d", 9)], run);
    const edit = calls.find((c) => c.args[1] === "edit")!;
    expect(edit.args.slice(0, 3)).toEqual(["issue", "edit", "7"]);
    expect(calls.some((c) => c.args[0] === "issue" && c.args[1] === "create")).toBe(false);
    expect(edit.args.join(" ")).toContain("a.ts:3");
    expect(edit.args.join(" ")).toContain("a.ts:9");
    expect(edit.args.join(" ")).toContain("vigia lock 1a2b3c4d");
  });

  it("creates a new issue with the vigia label", () => {
    const { run, calls } = fake([]);
    syncIssues([finding("ffff0000", 3)], run);
    const create = calls.find((c) => c.args[0] === "issue" && c.args[1] === "create")!;
    expect(create.args).toContain("--label");
    expect(create.args[create.args.indexOf("--label") + 1]).toBe("vigia");
    expect(create.args[create.args.indexOf("--title") + 1]).toBe("vigia: acme removed — Checkout moved [ffff0000]");
  });

  it("creates the label before any issue, and continues past a failing entry", () => {
    const { run, calls } = fake([], (a) => a.includes("create") && a.includes("--title") && a.join(" ").includes("[aaaa0000]"));
    expect(() => syncIssues([finding("aaaa0000", 1), finding("bbbb0000", 2)], run)).toThrow(/aaaa0000/);
    const label = calls.findIndex((c) => c.args[0] === "label");
    const create = calls.findIndex((c) => c.args[0] === "issue" && c.args[1] === "create");
    expect(label).toBeGreaterThan(-1);
    expect(label).toBeLessThan(create);
    expect(calls.filter((c) => c.args[0] === "issue" && c.args[1] === "create")).toHaveLength(2);
    expect(calls.find((c) => c.args[1] === "list")!.args).toContain("--limit");
  });

  it("throws a clear error on unreadable list output", () => {
    const run: Runner = () => ({ code: 0, stdout: "<html>", stderr: "" });
    expect(() => syncIssues([finding("aaaa0000", 1)], run)).toThrow("gh issue list returned unreadable output");
  });

  it("creates nothing for non-failing findings and never closes", () => {
    const { run, calls } = fake([]);
    syncIssues([finding("ffff0000", 3, false)], run);
    expect(calls).toEqual([]);
  });
});

describe("prComment", () => {
  it("creates a marked comment when none exists", () => {
    const { run, calls } = fake([]);
    prComment("hello", 5, run, ".", { VIGIA_GH_TOKEN: "tok" });
    expect(calls[0].args.slice(0, 2)).toEqual(["api", "--paginate"]);
    expect(calls[0].args[2]).toBe("repos/{owner}/{repo}/issues/5/comments");
    expect(calls[1].args).toEqual(["pr", "comment", "5", "--body-file", "-"]);
    expect(calls[1].input).toBe("<!-- vigia -->\nhello");
    expect(calls[1].env?.GH_TOKEN).toBe("tok");
  });

  it("patches the existing marked comment", () => {
    const calls: Call[] = [];
    const run: Runner = (cmd, args, _c, input) => {
      calls.push({ cmd, args, input });
      return { code: 0, stdout: args[0] === "api" && args[1] === "--paginate" ? "4242\n" : "", stderr: "" };
    };
    prComment("hello", 5, run);
    expect(calls[1].args).toEqual(["api", "-X", "PATCH", "repos/{owner}/{repo}/issues/comments/4242", "-F", "body=@-"]);
    expect(calls[1].input).toBe("<!-- vigia -->\nhello");
  });

  it("only takes over marked comments written by github-actions[bot]", () => {
    const { run, calls } = fake([]);
    prComment("hello", 5, run);
    expect(calls[0].args.at(-1)).toBe(
      '.[] | select((.body | startswith("<!-- vigia -->")) and .user.login == "github-actions[bot]") | .id',
    );
  });

  it("creates a new comment when the PATCH fails", () => {
    const calls: Call[] = [];
    const run: Runner = (cmd, args, _c, input) => {
      calls.push({ cmd, args, input });
      if (args[1] === "--paginate") return { code: 0, stdout: "4242\n", stderr: "" };
      if (args[1] === "-X") return { code: 1, stdout: "", stderr: "HTTP 403" };
      return { code: 0, stdout: "", stderr: "" };
    };
    prComment("hello", 5, run);
    expect(calls).toHaveLength(3);
    expect(calls[2].args).toEqual(["pr", "comment", "5", "--body-file", "-"]);
    expect(calls[2].input).toBe("<!-- vigia -->\nhello");
  });
});

describe("workflow templates", () => {
  const t = (n: string) => readFileSync(join(import.meta.dirname, "..", "templates", n), "utf8");
  it("pr template checks out full history without persisting credentials", () => {
    const doc = parse(t("vigia-pr.yml")) as { jobs: { check: { steps: { uses?: string; with?: Record<string, unknown> }[] } } };
    const co = doc.jobs.check.steps.find((st) => st.uses?.startsWith("actions/checkout"))!;
    expect(co.with).toEqual({ "fetch-depth": 0, "persist-credentials": false });
  });
  it("pr template references no Firecrawl secret", () => {
    expect(t("vigia-pr.yml")).not.toContain("FIRECRAWL");
  });
  it("action.yml has no expression inside run blocks", () => {
    const doc = parse(t("../action.yml")) as { runs: { steps: { run?: string }[] } };
    const runs = doc.runs.steps.map((st) => st.run ?? "");
    expect(runs.length).toBeGreaterThan(0);
    for (const r of runs) expect(r).not.toContain("${{");
  });
  it("action.yml allows report with a fixed output path", () => {
    const a = t("../action.yml");
    expect(a).toContain("watch|pr|issues|email|report) ;;");
    expect(a).toContain("--out site/index.html");
  });
  it("watch template passes the key and commits only .vigia/changes", () => {
    const w = t("vigia-watch.yml");
    expect(w).toContain("firecrawl-key: ${{ secrets.FIRECRAWL_API_KEY }}");
    expect(w).not.toMatch(/^\s*env:/m);
    expect(w).toContain("git status --porcelain .vigia/changes");
  });
});
