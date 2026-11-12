import { beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../src/cli.js";
import { writeStore } from "../src/store.js";
import type { ChangeEntry } from "../src/types.js";

const QUOTE = "Ação necessária: GET /v2/checkouts/get passa a ser GET /v2/subscriptions/checkouts/get.";
const entry: ChangeEntry = {
  id: "1a2b3c4d",
  vendor: "abacatepay",
  date: "2026-09-23",
  title: "Checkout moved",
  kind: "changed",
  breaking: true,
  endpoints: [{ method: "GET", path: "/v2/checkouts/get" }],
  replacements: [],
  fields: [],
  resources: [],
  api_version: null,
  scope_prefix: null,
  sunset_date: null,
  quote: QUOTE,
  url: "https://docs.abacatepay.com/pages/changelog",
};
const NOW = new Date("2026-11-09T00:00:00Z");

const git = (cwd: string, ...a: string[]) =>
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd, encoding: "utf8" });

function project(config = true): string {
  const root = mkdtempSync(join(tmpdir(), "vigia-cli-"));
  cpSync(join(import.meta.dirname, "fixtures", "app"), root, { recursive: true });
  if (config) {
    mkdirSync(join(root, ".vigia"), { recursive: true });
    writeFileSync(join(root, ".vigia", "config.yaml"), "vendors: [abacatepay]\n");
    writeStore(root, { schema_version: 1, vendor: "abacatepay", pages: {}, entries: [entry] });
  }
  return root;
}

async function run(argv: string[], cwd: string, env: NodeJS.ProcessEnv = {}) {
  const lines: string[] = [];
  const code = await main(argv, env, { cwd, now: NOW, out: (s) => lines.push(s) });
  return { code, text: lines.join("\n") };
}

let root: string;
beforeEach(() => {
  root = project();
});

describe("scan", () => {
  it("fails with call-site findings and the quote", async () => {
    const r = await run(["scan"], root);
    expect(r.code).toBe(1);
    expect(r.text).toContain("✗ src/pay.ts:");
    expect(r.text).toContain(QUOTE);
    expect(r.text).toContain("lock: vigia lock 1a2b3c4d");
    expect(r.text).toContain("changed (breaking)");
  });

  it("--json parses with result findings", async () => {
    const r = await run(["scan", "--json"], root);
    const j = JSON.parse(r.text);
    expect(j.schema_version).toBe(1);
    expect(j.result).toBe("findings");
    expect(j.findings[0].site.file).toBe("src/pay.ts");
    expect(r.code).toBe(1);
  });

  it("--range: pre-existing findings are listed, never fail", async () => {
    git(root, "init", "-q");
    git(root, "add", "src/pay.ts", ".vigia/config.yaml");
    git(root, "commit", "-qm", "base");
    writeFileSync(join(root, "src", "ok.ts"), 'export const x = fetch("https://example.com/ok");\n');
    git(root, "add", "src/ok.ts");
    git(root, "commit", "-qm", "clean");
    const r = await run(["scan", "--range", "HEAD~1..HEAD"], root);
    expect(r.code).toBe(0);
    expect(r.text).toContain("already in the code");
    expect(r.text).toContain("src/pay.ts:");
  });

  it("--range: an added deprecated call fails", async () => {
    git(root, "init", "-q");
    writeFileSync(join(root, "README.txt"), "x\n");
    git(root, "add", "README.txt");
    git(root, "commit", "-qm", "base");
    git(root, "add", "src/pay.ts");
    git(root, "commit", "-qm", "add pay");
    const r = await run(["scan", "--range", "HEAD~1..HEAD"], root);
    expect(r.code).toBe(1);
    expect(r.text).toContain("✗ src/pay.ts:");
  });

  it("invalid range exits 2", async () => {
    git(root, "init", "-q");
    const r = await run(["scan", "--range", "nope..nada"], root);
    expect(r.code).toBe(2);
    expect(r.text).toContain("usage");
  });

  it("no config: exact line, 0; --strict 2", async () => {
    const bare = project(false);
    const a = await run(["scan"], bare);
    expect(a).toEqual({ code: 0, text: "no .vigia/config.yaml: nothing to check" });
    expect((await run(["scan", "--strict"], bare)).code).toBe(2);
  });

  it("clean run prints exactly the clean line", async () => {
    writeFileSync(join(root, ".vigia", "config.yaml"), "vendors: [abacatepay]\n");
    writeStore(root, { schema_version: 1, vendor: "abacatepay", pages: {}, entries: [] });
    const r = await run(["scan"], root);
    expect(r).toEqual({ code: 0, text: "no affected call sites" });
  });

  it("unknown vendor exits 2", async () => {
    writeFileSync(join(root, ".vigia", "config.yaml"), "vendors: [nope]\n");
    expect(await run(["scan"], root)).toEqual({ code: 2, text: "unknown vendor: nope" });
  });

  it("an old API version pin alone is a heads-up and exits 0", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vigia-pin-"));
    mkdirSync(join(dir, ".vigia"), { recursive: true });
    writeFileSync(join(dir, ".vigia", "config.yaml"), "vendors: [stripe]\n");
    writeFileSync(join(dir, "app.ts"), 'import Stripe from "stripe";\nconst s = new Stripe(k, { apiVersion: "2024-06-20" });\n');
    const breaking: ChangeEntry = {
      ...entry,
      id: "6f6f6f6f",
      vendor: "stripe",
      date: "2026-10-28",
      kind: "removed",
      endpoints: [{ method: "*", path: "/v1/checkout/sessions" }],
      fields: ["payment_method_types"],
      api_version: "2026-10-28.endive",
    };
    writeStore(dir, { schema_version: 1, vendor: "stripe", pages: {}, entries: [breaking] });
    const r = await run(["scan"], dir);
    expect(r.code).toBe(0);
    expect(r.text).toContain("heads-up");
    expect(r.text).toContain("! app.ts:2");
    expect(r.text).toContain("pinned to 2024-06-20; 1 breaking versions since");
    expect(r.text).toContain("lock: vigia lock 6f6f6f6f --version");
  });
});

describe("report", () => {
  it("writes the html from flags, exits 0 even with findings", async () => {
    const r = await run(["report", "--out", "site/index.html", "--repo", "o/r", "--sha", "abc1234"], root);
    expect(r.code).toBe(0);
    const html = readFileSync(join(root, "site", "index.html"), "utf8");
    expect(html).toContain("https://github.com/o/r/blob/abc1234/src/pay.ts#L");
    expect(html).toContain("2026-11-09T00:00:00.000Z");
  });

  it("falls back to GITHUB_REPOSITORY and GITHUB_SHA; no --out is usage", async () => {
    await run(["report", "--out", "x.html"], root, { GITHUB_REPOSITORY: "a/b", GITHUB_SHA: "f00dcafe" });
    expect(readFileSync(join(root, "x.html"), "utf8")).toContain("a/b/blob/f00dcafe/");
    expect(await run(["report"], root)).toEqual({
      code: 2,
      text: "usage: vigia report --out <file> [--repo owner/name] [--sha <sha>]",
    });
  });
});

describe("watch and usage", () => {
  it("watch without a key returns 2", async () => {
    expect(await run(["watch"], root)).toEqual({ code: 2, text: "FIRECRAWL_API_KEY is not set" });
  });

  it("unknown or missing command prints usage", async () => {
    for (const argv of [[], ["bogus"], ["nope"]]) {
      const r = await run(argv, root);
      expect(r.code).toBe(2);
      expect(r.text).toBe("usage: vigia <watch|scan|pr|lock|issues|report> [options]");
    }
  });

  it("watch --max-extracts caps extraction and prints the credits used", async () => {
    const { FakeFirecrawl } = await import("./fakes/firecrawl.js");
    const page = "https://docs.abacatepay.com/pages/changelog";
    const fc = new FakeFirecrawl({ [page]: { markdown: "x", changeTracking: { changeStatus: "new" } } });
    const lines: string[] = [];
    const code = await main(["watch", "--max-extracts", "0"], {}, { cwd: root, now: NOW, fc, out: (s) => lines.push(s) });
    expect(code).toBe(0);
    expect(fc.calls).toHaveLength(1);
    expect(lines).toEqual(["abacatepay: 0 new entries", `  ${page}: extraction left for the next run`, "credits used: 1"]);
    for (const argv of [["watch", "--max-extracts"], ["watch", "--max-extracts=x"], ["watch", "--bogus"]]) {
      expect(await run(argv, root)).toEqual({ code: 2, text: "usage: vigia watch [--max-extracts N]" });
    }
  });

  it("watch with a fake client reports per-vendor lines", async () => {
    const { FakeFirecrawl } = await import("./fakes/firecrawl.js");
    const lines: string[] = [];
    const code = await main(["watch"], {}, { cwd: root, now: NOW, fc: new FakeFirecrawl({}), out: (s) => lines.push(s) });
    expect(code).toBe(0);
    expect(lines[0]).toBe("abacatepay: 0 new entries");
    expect(readFileSync(join(root, ".vigia", "config.yaml"), "utf8")).toContain("abacatepay");
  });

  it("malformed or invalid config exits 2 with an error", async () => {
    for (const body of ["vendors: [a\n", "vendors: stripe\n", "vendors: []\n", "other: 1\n"]) {
      writeFileSync(join(root, ".vigia", "config.yaml"), body);
      const r = await run(["scan"], root);
      expect(r.code).toBe(2);
      expect(r.text.startsWith("error:")).toBe(true);
    }
    writeFileSync(join(root, ".vigia", "config.yaml"), "vendors: stripe\n");
    expect((await run(["scan"], root)).text).toBe("error: .vigia/config.yaml: vendors must be a non-empty list");
  });

  it("--range=A..B works from a subdirectory project", async () => {
    git(root, "init", "-q");
    writeFileSync(join(root, "README.txt"), "x\n");
    git(root, "add", "README.txt");
    git(root, "commit", "-qm", "base");
    // project lives in pkg/
    const outer = mkdtempSync(join(tmpdir(), "vigia-outer-"));
    git(outer, "init", "-q");
    writeFileSync(join(outer, "seed.txt"), "s\n");
    git(outer, "add", "seed.txt");
    git(outer, "commit", "-qm", "base");
    const pkg = join(outer, "pkg");
    cpSync(root, pkg, { recursive: true, filter: (s) => !s.endsWith(".git") });
    git(outer, "add", "pkg/src/pay.ts", "pkg/.vigia");
    git(outer, "commit", "-qm", "add");
    const r = await run(["scan", "--range=HEAD~1..HEAD"], pkg);
    expect(r.code).toBe(1);
    expect(r.text).toContain("✗ src/pay.ts:");
  });

  it("unknown flags and dash ranges print usage and exit 2", async () => {
    for (const argv of [["scan", "--bogus"], ["scan", "--range", "--json"], ["scan", "--range=-x"], ["scan", "--range"]]) {
      const r = await run(argv, root);
      expect(r.code).toBe(2);
      expect(r.text).toContain("usage: vigia scan");
    }
  });
});

describe("pr and issues", () => {
  type Call = { cmd: string; args: string[]; input?: string };
  function fakeRun(arnxStdout: string | null, arnxCode = 0) {
    const calls: Call[] = [];
    const runner = (cmd: string, args: string[], _cwd: string, input?: string) => {
      calls.push({ cmd, args, input });
      if (cmd === "gh") return { code: 0, stdout: args[1] === "list" ? "[]" : "", stderr: "" };
      return { code: arnxCode, stdout: arnxStdout ?? "", stderr: "" };
    };
    return { calls, runner };
  }
  async function runWith(argv: string[], cwd: string, runner: ReturnType<typeof fakeRun>["runner"], env: NodeJS.ProcessEnv = {}) {
    const lines: string[] = [];
    const code = await main(argv, env, { cwd, now: NOW, out: (s) => lines.push(s), run: runner });
    return { code, text: lines.join("\n") };
  }

  function repoWithAddedCall(): string {
    git(root, "init", "-q");
    writeFileSync(join(root, "README.txt"), "x\n");
    git(root, "add", "README.txt");
    git(root, "commit", "-qm", "base");
    git(root, "add", "src/pay.ts", ".vigia");
    git(root, "commit", "-qm", "add");
    return root;
  }

  it("pr posts one comment, writes the summary and exits 1 on a new finding", async () => {
    repoWithAddedCall();
    const { calls, runner } = fakeRun(null);
    const summary = join(root, "summary.md");
    const r = await runWith(["pr", "--range", "HEAD~1..HEAD", "--pr", "12"], root, runner, { GITHUB_STEP_SUMMARY: summary });
    expect(r.code).toBe(1);
    const post = calls.find((c) => c.cmd === "gh" && c.args[0] === "pr")!;
    expect(post.args.slice(0, 3)).toEqual(["pr", "comment", "12"]);
    expect(post.input).toContain("src/pay.ts:");
    expect(post.input).toContain(QUOTE);
    expect(readFileSync(summary, "utf8").trim()).toBe(post.input!.replace("<!-- vigia -->\n", ""));
  });

  it("pr without --pr posts nothing; arnx failure exits 1, no-report exits 2", async () => {
    mkdirSync(join(root, ".arnx", "tests"), { recursive: true });
    writeFileSync(join(root, ".vigia", "config.yaml"), "vendors: [abacatepay]\n");
    writeStore(root, { schema_version: 1, vendor: "abacatepay", pages: {}, entries: [] });
    let f = fakeRun(JSON.stringify({ result: "fail", projects: [{ failed: [{ test_id: "t1", message: "boom" }] }] }), 1);
    let r = await runWith(["pr"], root, f.runner);
    expect(r.code).toBe(1);
    expect(r.text).toContain("t1: boom");
    expect(f.calls.some((c) => c.cmd === "gh")).toBe(false);
    f = fakeRun(JSON.stringify({ result: "no-report", projects: [] }), 2);
    r = await runWith(["pr"], root, f.runner);
    expect(r.code).toBe(2);
  });

  it("pr lists already-in-code findings but passes", async () => {
    repoWithAddedCall();
    writeFileSync(join(root, "other.txt"), "y\n");
    git(root, "add", "other.txt");
    git(root, "commit", "-qm", "later");
    const r = await runWith(["pr", "--range", "HEAD~1..HEAD"], root, fakeRun(null).runner);
    expect(r.code).toBe(0);
    expect(r.text).toMatch(/<details><summary>1 already in the code<\/summary>\n\n- `src\/pay\.ts:\d+`[^\n]*\n\n<\/details>/);
    expect(r.text).not.toContain("New in this PR");
  });

  it("issues creates one issue per failing entry", async () => {
    const { calls, runner } = fakeRun(null);
    const r = await runWith(["issues"], root, runner);
    expect(r.code).toBe(0);
    const create = calls.filter((c) => c.args[0] === "issue" && c.args[1] === "create");
    expect(create).toHaveLength(1);
    expect(create[0].args.join(" ")).toContain("[1a2b3c4d]");
    expect(create[0].args.join(" ")).toContain("vigia lock 1a2b3c4d");
  });

  it("pr survives gh failures: warns, writes the summary, keeps the verdict", async () => {
    repoWithAddedCall();
    const runner = (cmd: string) => ({ code: cmd === "gh" ? 1 : 0, stdout: "", stderr: "denied" });
    const summary = join(root, "summary2.md");
    const r = await runWith(["pr", "--range", "HEAD~1..HEAD", "--pr", "3"], root, runner, { GITHUB_STEP_SUMMARY: summary });
    expect(r.code).toBe(1);
    expect(r.text).toContain("warning: could not post PR comment: denied");
    expect(readFileSync(summary, "utf8")).toContain("src/pay.ts:");
  });

  it("pr shows arnx's error text", async () => {
    mkdirSync(join(root, ".arnx", "tests"), { recursive: true });
    writeStore(root, { schema_version: 1, vendor: "abacatepay", pages: {}, entries: [] });
    const out = JSON.stringify({ result: "error", error: "no environment set up: run arnx setup" });
    const r = await runWith(["pr"], root, fakeRun(out, 2).runner);
    expect(r.code).toBe(2);
    expect(r.text).toContain("arnx check: error: no environment set up: run arnx setup");
  });

  it("pr exit codes follow the arnx result", async () => {
    mkdirSync(join(root, ".arnx", "tests"), { recursive: true });
    writeStore(root, { schema_version: 1, vendor: "abacatepay", pages: {}, entries: [] });
    const res = async (stdout: string) => (await runWith(["pr"], root, fakeRun(stdout).runner)).code;
    expect(await res(JSON.stringify({ result: "tests-changed", projects: [] }))).toBe(1);
    expect(await res("garbage")).toBe(2);
    expect(await res(JSON.stringify({ result: "pass", projects: [] }))).toBe(0);
    rmSync(join(root, ".arnx"), { recursive: true });
    expect(await res("")).toBe(0);
  });

  it("a field added inside an existing multi-line call fails scan --range and pr", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vigia-multi-"));
    mkdirSync(join(dir, ".vigia"), { recursive: true });
    mkdirSync(join(dir, "src"));
    writeFileSync(join(dir, ".vigia", "config.yaml"), "vendors: [stripe]\n");
    const pmt: ChangeEntry = {
      ...entry,
      id: "5e5e5e5e",
      vendor: "stripe",
      date: "2026-10-28",
      title: "Removes payment_method_types",
      kind: "removed",
      endpoints: [{ method: "*", path: "/v1/checkout/sessions" }],
      fields: ["payment_method_types"],
      quote: "Removes the payment method types parameter from Checkout Sessions.",
      url: "https://docs.stripe.com/changelog/endive/2026-10-28/removes-payment-method-types",
    };
    writeStore(dir, { schema_version: 1, vendor: "stripe", pages: {}, entries: [pmt] });
    const file = join(dir, "src", "pay.ts");
    const head = 'import Stripe from "stripe";\nconst stripe = new Stripe(k);\nexport const s = stripe.checkout.sessions.create({\n';
    writeFileSync(file, head + '  mode: "payment",\n  success_url: "x"\n});\n');
    git(dir, "init", "-q");
    git(dir, "add", "src/pay.ts", ".vigia");
    git(dir, "commit", "-qm", "base");
    writeFileSync(file, head + '  mode: "payment",\n  payment_method_types: ["card"],\n  success_url: "x"\n});\n');
    git(dir, "add", "src/pay.ts");
    git(dir, "commit", "-qm", "add field");

    const r = await run(["scan", "--range", "HEAD~1..HEAD"], dir);
    expect(r.code).toBe(1);
    expect(r.text).toContain("✗ src/pay.ts:5");
    expect(r.text).not.toContain("already in the code");
    const j = JSON.parse((await run(["scan", "--range", "HEAD~1..HEAD", "--json"], dir)).text);
    expect(j.findings).toHaveLength(1);
    expect(j.findings[0]).toMatchObject({ failing: true, existing: false });
    expect(j.findings[0].site.line).toBe(5);
    const p = await runWith(["pr", "--range", "HEAD~1..HEAD"], dir, fakeRun(null).runner);
    expect(p.code).toBe(1);
    expect(p.text).toContain("`src/pay.ts:5`");
  });

  it("a non-failing finding on an added line is a new heads-up, not already in the code", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vigia-heads-"));
    mkdirSync(join(dir, ".vigia"), { recursive: true });
    mkdirSync(join(dir, "src"));
    writeFileSync(join(dir, ".vigia", "config.yaml"), "vendors: [abacatepay]\n");
    writeStore(dir, { schema_version: 1, vendor: "abacatepay", pages: {}, entries: [{ ...entry, kind: "added", breaking: false }] });
    writeFileSync(join(dir, "README.txt"), "x\n");
    git(dir, "init", "-q");
    git(dir, "add", "README.txt", ".vigia");
    git(dir, "commit", "-qm", "base");
    writeFileSync(join(dir, "src", "a.ts"), 'fetch("https://api.abacatepay.com/v2/checkouts/get");\n');
    git(dir, "add", "src/a.ts");
    git(dir, "commit", "-qm", "add");
    const r = await run(["scan", "--range", "HEAD~1..HEAD"], dir);
    expect(r.code).toBe(0);
    expect(r.text).toContain("new (heads-up)");
    expect(r.text).not.toContain("already in the code");
    const p = await runWith(["pr", "--range", "HEAD~1..HEAD"], dir, fakeRun(null).runner);
    expect(p.code).toBe(0);
    expect(p.text).toContain("### New (heads-up)");
  });

  it("pr rejects --pr 0", async () => {
    const r = await runWith(["pr", "--pr", "0"], root, fakeRun(null).runner);
    expect(r.code).toBe(2);
  });
});
