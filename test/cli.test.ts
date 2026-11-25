import { beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../src/cli.js";
import { writeStore } from "../src/store.js";
import { FakeFirecrawl } from "./fakes/firecrawl.js";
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

  it("no config, no vendor call in the code: exact line, 0; --strict 2", async () => {
    const bare = mkdtempSync(join(tmpdir(), "vigia-cli-"));
    mkdirSync(join(bare, "src"));
    writeFileSync(join(bare, "src", "a.ts"), 'export const x = () => fetch("https://example.com/v1/x");\n');
    const a = await run(["scan"], bare);
    expect(a).toEqual({ code: 0, text: "no known vendor is called in the code: nothing to check" });
    expect((await run(["scan", "--strict"], bare)).code).toBe(2);
  });

  it("no config: the vendors are the ones the code calls", async () => {
    const bare = project(false);
    // The project keeps its own (empty) changes, so the feed is not used.
    writeStore(bare, { schema_version: 1, vendor: "abacatepay", pages: {}, entries: [] });
    const clean = await run(["scan"], bare);
    expect(clean.code).toBe(0);
    expect(clean.text.split("\n")[0]).toBe("vendors found in the code: abacatepay, stripe");

    writeStore(bare, { schema_version: 1, vendor: "abacatepay", pages: {}, entries: [entry] });
    const hit = await run(["scan"], bare);
    expect(hit.code).toBe(1);
    expect(hit.text).toContain("✗ src/pay.ts:");
    const json = JSON.parse((await run(["scan", "--json"], bare)).text);
    expect(json.findings.length).toBeGreaterThan(0);
  });

  it("with a config, names vendors the code calls that the config leaves out", async () => {
    const r = await run(["scan"], root);
    expect(r.text.split("\n").at(-1)).toBe("not watched: stripe (called in the code, not in .vigia/config.yaml)");
    writeFileSync(join(root, ".vigia", "config.yaml"), "vendors: [abacatepay, stripe]\n");
    expect((await run(["scan"], root)).text).not.toContain("not watched");
  });

  it("watch without a config reads only the vendors the code calls", async () => {
    const bare = project(false);
    const fc = new FakeFirecrawl({});
    const lines: string[] = [];
    const code = await main(["watch"], {}, { cwd: bare, now: NOW, fc, out: (s) => lines.push(s) });
    expect(code).toBe(0);
    expect(lines[0]).toBe("vendors found in the code: abacatepay, stripe");
    expect(fc.calls.map((c) => c.url).sort()).toEqual(["https://docs.abacatepay.com/pages/changelog", "https://docs.stripe.com/changelog.md"]);
  });

  it("clean run prints exactly the clean line", async () => {
    writeFileSync(join(root, ".vigia", "config.yaml"), "vendors: [abacatepay]\n");
    writeStore(root, { schema_version: 1, vendor: "abacatepay", pages: {}, entries: [] });
    const r = await run(["scan"], root);
    expect(r).toEqual({ code: 0, text: "no affected call sites\nnot watched: stripe (called in the code, not in .vigia/config.yaml)" });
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

  it("unknown command prints usage", async () => {
    for (const argv of [["bogus"], ["nope"]]) {
      const r = await run(argv, root);
      expect(r.code).toBe(2);
      expect(r.text).toBe("usage: vigia [scan|watch|pr|issues|email|report|lock|revalidate|init] [options]");
    }
  });

  it("watch --max-extracts caps extraction and prints the credits used", async () => {
    const page = "https://docs.abacatepay.com/pages/changelog";
    const fc = new FakeFirecrawl({ [page]: { markdown: "x", changeTracking: { changeStatus: "new" } } });
    const lines: string[] = [];
    const code = await main(["watch", "--max-extracts", "0"], {}, { cwd: root, now: NOW, fc, out: (s) => lines.push(s) });
    expect(code).toBe(0);
    expect(fc.calls).toHaveLength(1);
    expect(lines).toEqual(["abacatepay: 0 new entries", `  ${page}: extraction left for the next run`, "credits used: 1", "not watched: stripe (called in the code, not in .vigia/config.yaml)"]);
    for (const argv of [["watch", "--max-extracts"], ["watch", "--max-extracts=x"], ["watch", "--bogus"]]) {
      expect(await run(argv, root)).toEqual({ code: 2, text: "usage: vigia watch [--max-extracts N] [--since YYYY-MM-DD]" });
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
    writeStore(dir, { schema_version: 1, vendor: "abacatepay", pages: {}, entries: [entry] });
    writeFileSync(join(dir, "README.txt"), "x\n");
    git(dir, "init", "-q");
    git(dir, "add", "README.txt", ".vigia");
    git(dir, "commit", "-qm", "base");
    // The method cannot be read here, so the hit on a GET endpoint is a check, not a failure.
    writeFileSync(join(dir, "src", "a.ts"), 'export const f = (init: RequestInit) => fetch("https://api.abacatepay.com/v2/checkouts/get", init);\n');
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

describe("email", () => {
  const send = async (argv: string[], env: NodeJS.ProcessEnv = {}) => {
    const sent: { to: string; from: string; subject: string; text: string; html: string }[] = [];
    const lines: string[] = [];
    const code = await main(argv, env, { cwd: root, now: NOW, out: (s) => lines.push(s), send: async (m) => (sent.push(m), "id_1") });
    return { code, text: lines.join("\n"), sent };
  };

  it("mails the failing findings, grouped by vendor change", async () => {
    const r = await send(["email", "--to", "dev@example.com", "--repo", "acme/shop"]);
    expect(r.code).toBe(0);
    expect(r.sent).toHaveLength(1);
    const m = r.sent[0];
    expect(m.to).toBe("dev@example.com");
    expect(m.from).toBe("vigia <onboarding@resend.dev>");
    expect(m.subject).toBe("vigia: 1 call in acme/shop affected by vendor API changes");
    expect(m.text).toContain(QUOTE);
    expect(m.text).toMatch(/src\/pay\.ts:\d+ {2}calls GET \/v2\/checkouts\/get/);
    expect(m.html).toContain("<code>src/pay.ts:");
    expect(r.text).toBe("sent to dev@example.com: vigia: 1 call in acme/shop affected by vendor API changes (id_1)");
  });

  it("sends nothing when no call is affected", async () => {
    writeStore(root, { schema_version: 1, vendor: "abacatepay", pages: {}, entries: [] });
    const r = await send(["email", "--to", "dev@example.com"]);
    expect(r).toMatchObject({ code: 0, sent: [] });
    expect(r.text).toBe("no affected call sites: nothing to send");
  });

  it("mails a finding once, and again when its deadline gets close", async () => {
    const dated = { ...entry, sunset_date: "2026-12-20" };
    writeStore(root, { schema_version: 1, vendor: "abacatepay", pages: {}, entries: [dated] });
    const at = async (day: string, argv = ["email", "--to", "dev@example.com"]) => {
      const sent: unknown[] = [];
      const lines: string[] = [];
      const code = await main(argv, {}, { cwd: root, now: new Date(day), out: (s) => lines.push(s), send: async (m) => (sent.push(m), "id") });
      return { code, n: sent.length, text: lines.join("\n") };
    };
    expect((await at("2026-11-09T00:00:00Z")).n).toBe(1); // 41 days left
    expect(await at("2026-11-10T00:00:00Z")).toEqual({ code: 0, n: 0, text: "nothing new to send" });
    expect((await at("2026-11-21T00:00:00Z")).n).toBe(1); // 29 days left: under 30
    expect((await at("2026-11-22T00:00:00Z")).n).toBe(0);
    expect((await at("2026-12-14T00:00:00Z")).n).toBe(1); // 6 days left: under 7
    expect((await at("2026-12-14T00:00:00Z", ["email", "--to", "dev@example.com", "--all"])).n).toBe(1);
    // The record holds no address.
    expect(readFileSync(join(root, ".vigia", "sent.json"), "utf8")).not.toContain("dev@example.com");
  });

  it("keeps a separate record for each address, and forgets a fixed call", async () => {
    expect((await send(["email", "--to", "a@example.com"])).sent).toHaveLength(1);
    expect((await send(["email", "--to", "b@example.com"])).sent).toHaveLength(1);
    expect((await send(["email", "--to", "a@example.com"])).sent).toHaveLength(0);
    writeStore(root, { schema_version: 1, vendor: "abacatepay", pages: {}, entries: [] });
    await send(["email", "--to", "a@example.com"]);
    writeStore(root, { schema_version: 1, vendor: "abacatepay", pages: {}, entries: [entry] });
    expect((await send(["email", "--to", "a@example.com"])).sent).toHaveLength(1);
  });

  it("does not record a mail that Resend refused", async () => {
    const lines: string[] = [];
    const fail = async () => {
      throw new Error("Resend answered 403");
    };
    expect(await main(["email", "--to", "a@example.com"], {}, { cwd: root, now: NOW, out: (s) => lines.push(s), send: fail })).toBe(2);
    expect((await send(["email", "--to", "a@example.com"])).sent).toHaveLength(1);
  });

  describe("--authors", () => {
    const commitAs = (email: string, msg: string) =>
      execFileSync("git", ["-c", `user.email=${email}`, "-c", "user.name=t", "commit", "-qam", msg], { cwd: root });

    beforeEach(() => {
      execFileSync("git", ["init", "-q"], { cwd: root });
      execFileSync("git", ["add", "-A"], { cwd: root });
      commitAs("ana@example.com", "first");
    });

    it("mails the person who last changed the line", async () => {
      const r = await send(["email", "--to", "team@example.com", "--authors", "--repo", "acme/shop"]);
      expect(r.code).toBe(0);
      expect(r.sent.map((m) => m.to)).toEqual(["ana@example.com"]);
      expect(r.sent[0].text).toContain("You last changed these lines.");
      // The address is in the git history, but the log does not repeat it in full.
      expect(r.text).toBe("sent to a…@example.com: vigia: 1 call in acme/shop affected by vendor API changes (id_1)");
    });

    it("falls back to --to for an address that cannot receive mail", async () => {
      for (const email of ["123+ana@users.noreply.github.com", "41898282+github-actions[bot]@users.noreply.github.com", "nobody"]) {
        execFileSync("git", ["-c", `user.email=${email}`, "-c", "user.name=t", "commit", "-q", "--amend", "--reset-author", "-m", "first"], { cwd: root });
        rmSync(join(root, ".vigia", "sent.json"), { force: true });
        const r = await send(["email", "--to", "team@example.com", "--authors"]);
        expect(r.sent.map((m) => m.to)).toEqual(["team@example.com"]);
        expect(r.sent[0].text).not.toContain("You last changed");
      }
    });

    it("falls back to --to for a line that is not committed", async () => {
      const file = join(root, "src", "pay.ts");
      writeFileSync(file, readFileSync(file, "utf8").replace(/^(.*checkouts\/get.*)$/m, "$1 // edited"));
      const r = await send(["email", "--to", "team@example.com", "--authors"]);
      expect(r.sent.map((m) => m.to)).toEqual(["team@example.com"]);
    });

    it("falls back to --to in a shallow clone, and says why", async () => {
      const file = join(root, "README.md");
      writeFileSync(file, "x\n");
      execFileSync("git", ["add", "-A"], { cwd: root });
      commitAs("bia@example.com", "second");
      const shallow = mkdtempSync(join(tmpdir(), "vigia-shallow-"));
      execFileSync("git", ["clone", "-q", "--depth", "1", `file://${root}`, shallow]);
      const sent: { to: string }[] = [];
      const lines: string[] = [];
      await main(["email", "--to", "team@example.com", "--authors"], {}, { cwd: shallow, now: NOW, out: (s) => lines.push(s), send: async (m) => (sent.push(m), "id_1") });
      expect(sent.map((m) => m.to)).toEqual(["team@example.com"]);
      expect(lines[0]).toBe("shallow clone: authors cannot be read, sending to --to (use fetch-depth: 0)");
    });
  });

  it("needs an address and a key", async () => {
    expect((await send(["email"])).code).toBe(2);
    expect((await send(["email", "--to", "nope"])).code).toBe(2);
    expect(await run(["email", "--to", "dev@example.com"], root)).toEqual({ code: 2, text: "RESEND_API_KEY is not set" });
  });

  it("posts to Resend with the key and reports a refusal", async () => {
    const { sendEmail } = await import("../src/email.js");
    const calls: { url: string; auth: string; body: { to: string[] } }[] = [];
    const ok = async (url: string, init: { headers: Record<string, string>; body: string }) => {
      calls.push({ url, auth: init.headers.Authorization, body: JSON.parse(init.body) });
      return { ok: true, status: 200, text: async () => '{"id":"abc"}' };
    };
    const mail = { from: "a@b.c", to: "d@e.f", subject: "s", text: "t", html: "<p>t</p>" };
    expect(await sendEmail("re_key", mail, ok)).toBe("abc");
    expect(calls).toEqual([{ url: "https://api.resend.com/emails", auth: "Bearer re_key", body: { ...mail, to: ["d@e.f"] } }]);
    const refused = async () => ({ ok: false, status: 403, text: async () => "domain not verified" });
    await expect(sendEmail("re_key", mail, refused)).rejects.toThrow("Resend answered 403: domain not verified");
  });
});
