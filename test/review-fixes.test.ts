import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadBuiltinCatalog } from "../src/catalog.js";
import { main, prBody } from "../src/cli.js";
import { addedLines } from "../src/diff.js";
import { buildFeed, fetchFeed } from "../src/feed.js";
import { syncIssues } from "../src/github.js";
import type { Runner } from "../src/run.js";
import { runScan } from "../src/scan.js";
import { NOW, bareProject, changesDir, tmp } from "./helpers.js";

const git = (cwd: string, ...a: string[]) =>
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "-c", "init.defaultBranch=main", ...a], { cwd, encoding: "utf8" });

describe("added lines cannot be hidden from the diff", () => {
  function repo(change: (dir: string) => void) {
    const dir = tmp("diff");
    git(dir, "init", "-q");
    writeFileSync(join(dir, "a.ts"), "export const a = 1;\n");
    git(dir, "add", ".");
    git(dir, "commit", "-q", "-m", "base");
    change(dir);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "head");
    return addedLines(dir, "HEAD~1..HEAD");
  }
  it("a .gitattributes line that marks the file as not diffable", () => {
    const lines = repo((d) => {
      writeFileSync(join(d, ".gitattributes"), "*.ts -diff\n");
      writeFileSync(join(d, "new.ts"), "fetch('https://api.firecrawl.dev/v1/scrape');\n");
    });
    expect([...(lines.get("new.ts") ?? [])]).toEqual([1]);
  });
  it("a NUL byte in the file", () => {
    const lines = repo((d) => writeFileSync(join(d, "new.ts"), "const z = '\0';\nfetch('https://api.firecrawl.dev/v1/scrape');\n"));
    expect(lines.get("new.ts")?.has(2)).toBe(true);
  });
  it("a text conversion set in .gitattributes", () => {
    const lines = repo((d) => {
      writeFileSync(join(d, ".gitattributes"), "*.ts diff=hide\n");
      git(d, "config", "diff.hide.textconv", "true");
      writeFileSync(join(d, "new.ts"), "fetch('https://api.firecrawl.dev/v1/scrape');\n");
    });
    expect([...(lines.get("new.ts") ?? [])]).toEqual([1]);
  });
});

describe("file names from a repository cannot write markdown or mention people", () => {
  const found = () => runScan(bareProject(), NOW, undefined, { storeRoot: changesDir(), builtinOnly: true }).findings.filter((f) => f.failing);
  const evil = (file: string) => found().map((f) => ({ ...f, site: { ...f.site, file } }));

  it("in an issue", () => {
    const calls: string[][] = [];
    const run: Runner = (_c, args) => {
      calls.push(args);
      return { code: 0, stdout: args[1] === "list" ? "[]" : "", stderr: "" };
    };
    syncIssues(evil("src/@victim `x` [l](http://e).ts"), run, ".", {});
    const body = calls.find((a) => a[0] === "issue" && a[1] === "create")!.at(-1)!;
    const line = body.split("\n").find((l) => l.startsWith("- "))!;
    expect(line).toMatch(/^- `src\/@victim \?x\? \[l\]\(http:\/\/e\)\.ts:\d+`$/);
  });
  it("in a pull request comment", () => {
    const body = prBody(evil("a`b\n@victim.ts"), [], null);
    expect(body).toMatch(/- `a\?b\?@victim\.ts:\d+` /);
    expect(body.split("\n").some((l) => l.startsWith("@victim"))).toBe(false);
  });
  it("and a reason taken from the code cannot mention either", () => {
    const body = prBody(found().map((f) => ({ ...f, failing: false, reason: "pinned to @victim `x`" })), [], null);
    expect(body).not.toMatch(/@victim/);
    expect(body).toContain("pinned to @​victim ?x?");
  });
});

describe("a feed with nothing in it is not a feed to trust", () => {
  const empty = () => JSON.stringify(buildFeed(tmp("none"), loadBuiltinCatalog(), "2026-11-08T09:00:00.000Z", null));
  const ok = (text: string) => (async () => new Response(text, { status: 200 })) as unknown as typeof fetch;
  it("is refused when there is no saved copy", async () => {
    await expect(fetchFeed("http://feed", tmp("cache"), NOW, ok(empty()))).rejects.toThrow("feed unreachable and no saved copy");
  });
  it("gives way to the saved copy", async () => {
    const dir = tmp("cache");
    const good = JSON.stringify(buildFeed(changesDir(), loadBuiltinCatalog(), "2026-11-08T09:00:00.000Z", null));
    await fetchFeed("http://feed", dir, NOW, ok(good));
    const r = await fetchFeed("http://feed", dir, NOW, ok(empty()));
    expect(r.fromCache).toBe(true);
    expect(r.feed.vendors.abacatepay).toHaveLength(1);
  });
});

describe("when the feed cannot be reached and there is no copy", () => {
  const down = (async () => {
    throw new Error("offline");
  }) as unknown as typeof fetch;
  async function run(argv: string[], env: NodeJS.ProcessEnv = {}) {
    const lines: string[] = [];
    const calls: string[][] = [];
    const runner: Runner = (_c, args) => (calls.push(args), { code: 0, stdout: "", stderr: "" });
    const code = await main(argv, { XDG_CACHE_HOME: tmp("cache"), ...env }, { cwd: bareProject(), now: NOW, out: (s) => lines.push(s), fetch: down, run: runner });
    return { code, text: lines.join("\n"), calls };
  }
  it("the pull request check does not fail the user's pull request: it says nothing was checked", async () => {
    const r = await run(["pr", "--pr", "3"]);
    expect(r.code).toBe(0);
    expect(r.text).toBe("vigia: the feed cannot be reached and there is no saved copy: nothing was checked");
    expect(r.calls).toEqual([]);
  });
  it("issues and email do the same", async () => {
    for (const argv of [["issues"], ["email", "--to", "a@b.c"]]) {
      const r = await run(argv, { RESEND_API_KEY: "re" });
      expect(r.code).toBe(0);
      expect(r.text).toContain("nothing was checked");
    }
  });
  it("plain vigia still stops with 2", async () => {
    expect((await run([])).code).toBe(2);
  });
  it("VIGIA_FEED_URL=off never calls the feed: only the project's own changes count", async () => {
    const r = await run([], { VIGIA_FEED_URL: "off" });
    expect(r.code).toBe(0);
    expect(r.text).not.toContain("feed");
  });
});
