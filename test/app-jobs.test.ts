import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Queue, cloneRepo, runChild, runJob, type Job, type JobDeps } from "../src/app/jobs.js";
import { defaultRun, type Runner } from "../src/run.js";
import { NOW, changesDir, tmp } from "./helpers.js";

const TOKEN = "ghs_SECRETTOKEN123";
const git = (cwd: string, ...a: string[]) =>
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "-c", "init.defaultBranch=main", ...a], { cwd, encoding: "utf8" });
const FIXTURE = join(import.meta.dirname, "fixtures", "app", "src", "pay.ts");

/** A bare "GitHub" holding o/r: `main` without vendor calls unless `withCall`, plus pull refs made by `pull()`. */
function remote(withCall: boolean) {
  const base = tmp("remotes");
  const bare = join(base, "o", "r.git");
  mkdirSync(join(base, "o"), { recursive: true });
  const work = tmp("work");
  git(work, "init", "-q");
  mkdirSync(join(work, "src"));
  writeFileSync(join(work, "src", "other.ts"), "export const x = 1;\n");
  if (withCall) cpSync(FIXTURE, join(work, "src", "pay.ts"));
  git(work, "add", ".");
  git(work, "commit", "-q", "-m", "first");
  git(work, "clone", "-q", "--bare", work, bare);
  git(work, "remote", "add", "origin", bare);
  let n = 0;
  /** Commits `change` on a branch off main and publishes it as pull request n. */
  const pull = (change: (dir: string) => void): { number: number; head: string } => {
    n++;
    git(work, "checkout", "-q", "-b", `pr${n}`, "main");
    change(work);
    git(work, "add", "-A");
    git(work, "commit", "-q", "-m", `pr ${n}`);
    const head = git(work, "rev-parse", "HEAD").trim();
    git(work, "push", "-q", "origin", `HEAD:refs/pull/${n}/head`);
    git(work, "checkout", "-q", "main");
    return { number: n, head };
  };
  return { base: `file://${base}/`, pull };
}

interface World {
  deps: JobDeps;
  gh: string[][];
  checks: { sha: string; conclusion: string; title: string }[];
  logs: string[];
  all: () => string;
}

function world(gitBase: string, o: { sizeKb?: number; config?: string; login?: string | null; commentId?: string } = {}): World {
  const gh: string[][] = [];
  const cmds: string[] = [];
  const checks: World["checks"] = [];
  const logs: string[] = [];
  const run: Runner = (cmd, args, cwd, input, env) => {
    cmds.push([cmd, ...args].join(" "));
    if (cmd !== "gh") return defaultRun(cmd, args, cwd, input, env);
    gh.push([...args, ...(input ? [input] : [])]);
    expect(env?.GH_TOKEN).toBe(TOKEN);
    expect(env?.GH_REPO).toBe("o/r");
    const listsComments = args[0] === "api" && args.includes("--paginate");
    return { code: 0, stdout: args[0] === "issue" && args[1] === "list" ? "[]" : listsComments ? (o.commentId ?? "") : "", stderr: "" };
  };
  const fetchFn = (async (url: string, init?: RequestInit) => {
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
    expect((init?.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
    if (url === "https://api.github.com/repos/o/r") return json({ size: o.sizeKb ?? 100, default_branch: "main" });
    if (url.startsWith("https://api.github.com/repos/o/r/contents/")) {
      expect(url).toContain("ref=main");
      return o.config === undefined ? json({}, 404) : new Response(o.config, { status: 200 });
    }
    if (url === "https://api.github.com/repos/o/r/check-runs") {
      const b = JSON.parse(String(init?.body));
      expect(b.name).toBe("vigia");
      checks.push({ sha: b.head_sha, conclusion: b.conclusion, title: b.output.title });
      return json({}, 201);
    }
    if (url === "https://api.github.com/graphql") {
      const user = o.login ? { login: o.login } : null;
      const ranges = [{ startingLine: 1, endingLine: 999, commit: { author: { user } } }];
      return json({ data: { repository: { object: { blame: { ranges } } } } });
    }
    throw new Error(`unexpected request: ${url}`);
  }) as unknown as typeof fetch;
  const deps: JobDeps = {
    s: { dataDir: changesDir(), botLogin: "vigia-watch[bot]", maxRepoKb: 204800, gitBase },
    token: TOKEN,
    run,
    fetch: fetchFn,
    now: NOW,
    tmp: tmp("jobs"),
    log: (l) => logs.push(l),
  };
  return { deps, gh, checks, logs, all: () => [...cmds, ...logs, ...gh.flat()].join("\n") };
}

const repoJob: Job = { kind: "repo", inst: 7, repo: "o/r" };
const pullJob = (p: { number: number; head: string }): Job => ({ kind: "pull", inst: 7, repo: "o/r", number: p.number, base: "main", head: p.head });
const created = (w: World) => w.gh.filter((a) => a[0] === "issue" && a[1] === "create");

describe("repository job", () => {
  it("opens an issue for the affected call and mentions who last changed the line", async () => {
    const w = world(remote(true).base, { login: "octocat" });
    await runJob(repoJob, w.deps);
    expect(created(w)).toHaveLength(1);
    const body = created(w)[0][created(w)[0].indexOf("--body") + 1];
    expect(body).toMatch(/- `src\/pay\.ts:\d+` \(@octocat\)/);
    expect(body).not.toContain("vigia lock");
  });

  it("mentions nobody when GitHub cannot name the author", async () => {
    const w = world(remote(true).base, { login: null });
    await runJob(repoJob, w.deps);
    expect(created(w)[0].join(" ")).not.toContain("@");
  });

  it("opens nothing for a repository without affected calls", async () => {
    const w = world(remote(false).base);
    await runJob(repoJob, w.deps);
    expect(w.gh).toHaveLength(0);
  });

  it("does not clone a repository over the size cap", async () => {
    const w = world(remote(true).base, { sizeKb: 204801 });
    await runJob(repoJob, w.deps);
    expect(w.all()).not.toContain("clone");
    expect(w.gh).toHaveLength(0);
  });

  it("follows the vendor list of the default branch's config", async () => {
    const w = world(remote(true).base, { config: "vendors: [stripe]\n" });
    await runJob(repoJob, w.deps);
    expect(created(w)).toHaveLength(0);
  });

  it("treats an unreadable config as no config", async () => {
    const w = world(remote(true).base, { config: "vendors: 3\n" });
    await runJob(repoJob, w.deps);
    expect(created(w)).toHaveLength(1);
  });

  it("removes the clone and never shows the token", async () => {
    const w = world(remote(true).base, { login: "octocat" });
    await runJob(repoJob, w.deps);
    expect(readdirSync(w.deps.tmp)).toEqual([]);
    expect(w.all()).not.toContain(TOKEN);
    expect(w.all()).not.toContain(Buffer.from(`x-access-token:${TOKEN}`).toString("base64"));
  });

  it("does not follow a symlink out of the clone", async () => {
    const r = remote(false);
    const outside = join(tmp("outside"), "secret.ts");
    cpSync(FIXTURE, outside);
    // main itself carries the link: rebuild the remote with it
    const base = tmp("remotes");
    mkdirSync(join(base, "o"), { recursive: true });
    const work = tmp("work");
    git(work, "init", "-q");
    symlinkSync(outside, join(work, "leak.ts"));
    git(work, "add", ".");
    git(work, "commit", "-q", "-m", "link");
    git(work, "clone", "-q", "--bare", work, join(base, "o", "r.git"));
    void r;
    const w = world(`file://${base}/`);
    await runJob(repoJob, w.deps);
    expect(w.gh).toHaveLength(0);
    // and the clone holds no link at all: the scanner's own skip is not the only guard
    const dir = join(tmp("clone"), "repo");
    cloneRepo("o/r", "main", dir, defaultRun, { PATH: process.env.PATH }, `file://${base}/`);
    expect(lstatSync(join(dir, "leak.ts")).isSymbolicLink()).toBe(false);
  });
});

describe("pull request job", () => {
  const addsCall = (dir: string) => cpSync(FIXTURE, join(dir, "src", "pay.ts"));

  it("fails the check and comments when the pull request adds an affected call", async () => {
    const r = remote(false);
    const p = r.pull(addsCall);
    const w = world(r.base);
    await runJob(pullJob(p), w.deps);
    expect(w.checks).toEqual([{ sha: p.head, conclusion: "failure", title: "1 affected call added" }]);
    const comment = w.gh.find((a) => a[0] === "pr" && a[1] === "comment")!;
    expect(comment.at(-1)).toMatch(/`src\/pay\.ts:\d+`/);
    expect(comment.at(-1)).not.toContain("vigia lock");
    expect(w.gh.find((a) => a[0] === "api")!.join(" ")).toContain('.user.login == "vigia-watch[bot]"');
    expect(w.all()).not.toContain(TOKEN);
  });

  it("passes when the pull request adds nothing affected, even if main already has such a call", async () => {
    const r = remote(true);
    const p = r.pull((dir) => writeFileSync(join(dir, "README.md"), "hi\n"));
    const w = world(r.base);
    await runJob(pullJob(p), w.deps);
    expect(w.checks).toEqual([{ sha: p.head, conclusion: "success", title: "no affected calls added" }]);
  });

  it("leaves no comment when there is nothing to say, but updates one it wrote earlier", async () => {
    const r = remote(false);
    const p = r.pull((dir) => writeFileSync(join(dir, "README.md"), "hi\n"));
    const quiet = world(r.base);
    await runJob(pullJob(p), quiet.deps);
    expect(quiet.gh.some((a) => a[0] === "pr" || a.includes("PATCH"))).toBe(false);
    const earlier = world(r.base, { commentId: "123" });
    await runJob(pullJob(p), earlier.deps);
    const patch = earlier.gh.find((a) => a.includes("PATCH"))!;
    expect(patch.join(" ")).toContain("issues/comments/123");
    expect(patch.at(-1)).toContain("No affected call sites.");
    expect(earlier.checks[0].conclusion).toBe("success");
  });

  it("cannot switch itself off by editing the config in the pull request", async () => {
    const r = remote(false);
    const p = r.pull((dir) => {
      addsCall(dir);
      mkdirSync(join(dir, ".vigia"));
      writeFileSync(join(dir, ".vigia", "config.yaml"), "vendors: [stripe]\n");
      mkdirSync(join(dir, ".vigia", "changes"));
      writeFileSync(join(dir, ".vigia", "changes", "abacatepay.json"), '{"entries":[]}');
    });
    const w = world(r.base);
    await runJob(pullJob(p), w.deps);
    expect(w.checks[0].conclusion).toBe("failure");
  });

  it("gives a neutral check when the repository is over the size cap", async () => {
    const r = remote(false);
    const p = r.pull(addsCall);
    const w = world(r.base, { sizeKb: 999999 });
    await runJob(pullJob(p), w.deps);
    expect(w.checks).toEqual([{ sha: p.head, conclusion: "neutral", title: "too large to check" }]);
    expect(w.all()).not.toContain("clone");
  });

  it("gives a neutral check when the pull request's head cannot be fetched", async () => {
    const r = remote(false);
    const w = world(r.base);
    const head = "a".repeat(40);
    await runJob({ kind: "pull", inst: 7, repo: "o/r", number: 99, base: "main", head }, w.deps);
    expect(w.checks).toEqual([{ sha: head, conclusion: "neutral", title: "vigia could not check this pull request" }]);
    expect(readdirSync(w.deps.tmp)).toEqual([]);
    expect(w.logs.join("\n")).toContain("o/r#99");
  });

  it("refuses a base branch name that could be read as an option", async () => {
    const r = remote(false);
    const p = r.pull(addsCall);
    const w = world(r.base);
    await runJob({ ...(pullJob(p) as Extract<Job, { kind: "pull" }>), base: "--upload-pack=x" }, w.deps);
    expect(w.checks[0].conclusion).toBe("neutral");
    expect(w.all()).not.toContain("clone");
  });
});

describe("queue", () => {
  it("runs one job at a time and keeps only the newest waiting job for the same pull request", async () => {
    const ran: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let active = 0;
    const q = new Queue(async (j) => {
      expect(++active).toBe(1);
      if (ran.length === 0) await gate;
      ran.push(j.kind === "pull" ? `${j.repo}#${j.number}@${j.head}` : j.repo);
      active--;
    });
    const p = (head: string, number = 1): Job => ({ kind: "pull", inst: 1, repo: "o/r", number, base: "main", head });
    q.push(p("a"));
    q.push(p("b"));
    q.push(p("x", 2));
    q.push(p("c"));
    q.push({ kind: "repo", inst: 1, repo: "o/r" });
    q.push({ kind: "repo", inst: 1, repo: "o/r" });
    release();
    await q.idle();
    expect(ran).toEqual(["o/r#1@a", "o/r#2@x", "o/r#1@c", "o/r"]);
  });

  it("keeps going after a job throws", async () => {
    const ran: string[] = [];
    const q = new Queue(async (j) => {
      if (j.repo === "bad/one") throw new Error("boom");
      ran.push(j.repo);
    });
    q.push({ kind: "repo", inst: 1, repo: "bad/one" });
    q.push({ kind: "repo", inst: 1, repo: "o/r" });
    await q.idle();
    expect(ran).toEqual(["o/r"]);
  });
});

describe("child process", () => {
  it("gives the output of a process that ends in time", async () => {
    expect(await runChild(process.execPath, ["-e", "process.stdin.on('data', d => process.stdout.write('got ' + d))"], "x", {}, 5)).toEqual({ code: 0, out: "got x", timedOut: false });
  });
  it("kills a process that runs past its time", async () => {
    const r = await runChild(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], "", {}, 0.3);
    expect(r.timedOut).toBe(true);
  });
  it("passes only the environment it is given", async () => {
    process.env.VIGIA_WEBHOOK_SECRET = "leak";
    const r = await runChild(process.execPath, ["-e", "process.stdout.write(String(process.env.VIGIA_WEBHOOK_SECRET))"], "", { PATH: process.env.PATH }, 5);
    delete process.env.VIGIA_WEBHOOK_SECRET;
    expect(r.out).toBe("undefined");
  });
});

it("exists so the fixture is real", () => expect(existsSync(FIXTURE)).toBe(true));

// From a signed webhook to a failing check, through the real server, queue and job code.
import { createHmac } from "node:crypto";
import type { AddressInfo } from "node:net";
import { createServer } from "../src/app/server.js";
import { settings } from "./helpers.js";

describe("end to end", () => {
  it("a signed pull request webhook ends in a comment and a failing check", async () => {
    const r = remote(false);
    const p = r.pull((dir) => cpSync(FIXTURE, join(dir, "src", "pay.ts")));
    const w = world(r.base);
    const q = new Queue(async (j) => void (await runJob(j, w.deps)));
    const server = createServer(settings(), (j) => q.push(j), () => "{}");
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    const body = JSON.stringify({
      action: "opened", number: p.number, installation: { id: 7 }, repository: { full_name: "o/r" },
      pull_request: { base: { ref: "main" }, head: { sha: p.head } },
    });
    const res = await globalThis.realFetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/webhook`, {
      method: "POST", body,
      headers: { "x-github-event": "pull_request", "x-hub-signature-256": "sha256=" + createHmac("sha256", "s3cret").update(body).digest("hex") },
    });
    expect(res.status).toBe(202);
    await q.idle();
    server.close();
    expect(w.checks).toEqual([{ sha: p.head, conclusion: "failure", title: "1 affected call added" }]);
    expect(w.gh.some((a) => a[0] === "pr" && a[1] === "comment")).toBe(true);
  });
});
