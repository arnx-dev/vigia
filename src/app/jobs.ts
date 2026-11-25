import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { prBody } from "../cli.js";
import { parseConfig, type Config } from "../config.js";
import { prComment, syncIssues } from "../github.js";
import type { Runner } from "../run.js";
import { runScan, type ScanSource } from "../scan.js";
import type { Finding } from "../types.js";
import { github, isRepoName, type GitHub } from "./gh.js";

export type Job =
  | { kind: "repo"; inst: number; repo: string }
  | { kind: "pull"; inst: number; repo: string; number: number; base: string; head: string }
  | { kind: "forget"; repo: string };

const key = (j: Job): string => (j.kind === "pull" ? `pull:${j.repo}#${j.number}` : `${j.kind}:${j.repo}`);

/** One job at a time. A waiting job is dropped when a newer one for the same repository or pull request arrives. */
export class Queue {
  private waiting: Job[] = [];
  private running = false;
  private settled: (() => void)[] = [];

  constructor(
    private readonly work: (j: Job) => Promise<void>,
    private readonly onError: (j: Job, e: unknown) => void = () => {},
    /** At most `max` jobs wait, and `perInst` of them for one installation; more are dropped. */
    private readonly limits: { max: number; perInst: number; onDrop?: (j: Job) => void } = { max: Infinity, perInst: Infinity },
  ) {}

  /** False when the job was dropped because the queue is full. A forget job is always taken. */
  push(j: Job): boolean {
    this.waiting = this.waiting.filter((w) => key(w) !== key(j));
    if (j.kind !== "forget") {
      const mine = this.waiting.filter((w) => w.kind !== "forget" && w.inst === j.inst).length;
      if (this.waiting.length >= this.limits.max || mine >= this.limits.perInst) {
        this.limits.onDrop?.(j);
        return false;
      }
    }
    this.waiting.push(j);
    if (!this.running) void this.pump();
    return true;
  }

  /** Someone waits on a pull request; a repository scan can wait. */
  private next(): Job | undefined {
    const i = this.waiting.findIndex((w) => w.kind === "pull");
    return this.waiting.splice(i === -1 ? 0 : i, 1)[0];
  }

  /** Resolves when nothing is running or waiting. */
  idle(): Promise<void> {
    return !this.running && this.waiting.length === 0 ? Promise.resolve() : new Promise((r) => this.settled.push(r));
  }

  get size(): number {
    return this.waiting.length + (this.running ? 1 : 0);
  }

  private async pump(): Promise<void> {
    this.running = true;
    for (let j = this.next(); j; j = this.next()) {
      try {
        await this.work(j);
      } catch (e) {
        this.onError(j, e);
      }
    }
    this.running = false;
    for (const r of this.settled.splice(0)) r();
  }
}

/** Runs a program with exactly `env`, feeds it `input`, and kills it (and its children) after `seconds`. */
export function runChild(
  cmd: string,
  args: string[],
  input: string,
  env: NodeJS.ProcessEnv,
  seconds: number,
): Promise<{ code: number; out: string; timedOut: boolean }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { env, detached: true, stdio: ["pipe", "pipe", "inherit"] });
    let out = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        process.kill(-child.pid!, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    }, seconds * 1000);
    child.stdout.on("data", (d) => {
      if (out.length < 1_000_000) out += d;
    });
    child.on("error", () => {
      clearTimeout(timer);
      resolve({ code: 1, out, timedOut });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, out, timedOut });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

/** What a job needs to know; it never sees the App's private key, the webhook secret or the vendor keys. */
export interface JobSettings {
  dataDir: string;
  botLogin: string;
  maxRepoKb: number;
  /** Where repositories are cloned from; `https://github.com/` outside tests. */
  gitBase: string;
}

export interface JobDeps {
  s: JobSettings;
  /** Installation token for the job's repository. */
  token: string;
  run: Runner;
  fetch: typeof fetch;
  now: Date;
  /** Clones are made in a new directory under this one and removed afterwards. */
  tmp: string;
  log: (line: string) => void;
}

const BRANCH = /^[A-Za-z0-9_][A-Za-z0-9_./-]*$/;
const SHA = /^[0-9a-f]{40}$/;
const MAX_MENTION_FILES = 20;

/** Environment for git: the token travels as a header, never in the URL; no user or system config is read. */
function gitEnv(s: JobSettings, token: string, home: string): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH,
    HOME: home,
    GIT_TERMINAL_PROMPT: "0",
    GIT_LFS_SKIP_SMUDGE: "1",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: `http.${s.gitBase}.extraheader`,
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`,
  };
}

/**
 * Clones `repo` into `dir`. Symlinks are checked out as plain files, hooks and submodules are off,
 * so nothing outside `dir` is read and nothing from the repository runs.
 * With `pull`, the base branch is cloned with its history and the pull request's head is checked out.
 */
export function cloneRepo(
  repo: string,
  branch: string,
  dir: string,
  run: Runner,
  env: NodeJS.ProcessEnv,
  gitBase: string,
  pull?: number,
): void {
  const git = (cwd: string, args: string[]) => {
    const r = run("git", args, cwd, undefined, env);
    if (r.code !== 0) throw new Error(`git ${args[0]} failed: ${r.stderr.trim().split("\n").pop() ?? ""}`);
  };
  git(join(dir, ".."), [
    "clone", "--quiet", "-c", "core.symlinks=false", "-c", "core.hooksPath=/dev/null",
    "--no-recurse-submodules", "--single-branch", "--branch", branch,
    ...(pull === undefined ? ["--depth", "1"] : []),
    `${gitBase}${repo}.git`, dir,
  ]);
  if (pull === undefined) return;
  git(dir, ["fetch", "--quiet", "origin", `refs/pull/${pull}/head`]);
  git(dir, ["checkout", "--quiet", "--detach", "FETCH_HEAD"]);
}

async function repoConfig(api: GitHub, repo: string, branch: string): Promise<Config | null> {
  try {
    const text = await api.fileText(repo, ".vigia/config.yaml", branch);
    return text === null ? null : parseConfig(text);
  } catch {
    return null; // a config we cannot read is no config: the vendors come from the code
  }
}

async function mentions(api: GitHub, repo: string, sha: string, findings: Finding[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const files = [...new Set(findings.map((f) => f.site.file))].slice(0, MAX_MENTION_FILES);
  for (const file of files) {
    let ranges: Awaited<ReturnType<GitHub["fileAuthors"]>> = [];
    try {
      ranges = await api.fileAuthors(repo, sha, file);
    } catch {
      continue;
    }
    for (const f of findings) {
      if (f.site.file !== file) continue;
      const who = ranges.find((r) => f.site.line >= r.from && f.site.line <= r.to);
      if (who) out.set(f.id, who.login);
    }
  }
  return out;
}

/** Clones, scans and reports one job. Never throws: a failure becomes a log line and, for a pull request, a neutral check. */
export async function runJob(j: Job, deps: JobDeps): Promise<JobResult> {
  const r = await run1(j, deps);
  return { findings: r.findings, email: r.email };
}

/** What a job hands back: the failing findings, and the address the default branch's config names for mail. */
export interface JobResult {
  findings: Finding[];
  email: string | null;
}

async function run1(j: Job, deps: JobDeps): Promise<JobResult> {
  const none: JobResult = { findings: [], email: null };
  if (j.kind === "forget") return none;
  const { s, token, run } = deps;
  const where = j.kind === "pull" ? `${j.repo}#${j.number}` : j.repo;
  const log = (m: string) => deps.log(`${where}: ${m}`.replaceAll(token, "***"));
  const api = github(token, deps.fetch);
  const neutral = async (title: string) => {
    if (j.kind !== "pull" || !SHA.test(j.head)) return;
    try {
      await api.createCheck(j.repo, j.head, { conclusion: "neutral", title, summary: title });
    } catch (e) {
      log(`could not write the check: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  let work: string | null = null;
  try {
    if (!isRepoName(j.repo)) throw new Error("unexpected repository name");
    if (j.kind === "pull" && (!BRANCH.test(j.base) || !Number.isInteger(j.number) || j.number < 1)) {
      throw new Error("unexpected pull request fields");
    }
    const info = await api.repoInfo(j.repo);
    if (info.sizeKb > s.maxRepoKb) {
      log(`skipped, ${info.sizeKb} KB is over the cap`);
      await neutral("too large to check");
      return none;
    }
    if (!BRANCH.test(info.defaultBranch)) throw new Error("unexpected default branch name");
    const config = await repoConfig(api, j.repo, info.defaultBranch);

    work = mkdtempSync(join(deps.tmp, "job-"));
    const dir = join(work, "repo");
    const env = gitEnv(s, token, work);
    cloneRepo(j.repo, j.kind === "pull" ? j.base : info.defaultBranch, dir, run, env, s.gitBase, j.kind === "pull" ? j.number : undefined);
    const head = run("git", ["rev-parse", "HEAD"], dir, undefined, env).stdout.trim();
    if (!SHA.test(head)) throw new Error("could not read the checked-out commit");

    const src: ScanSource = { storeRoot: s.dataDir, builtinOnly: true, config };
    const ghEnv: NodeJS.ProcessEnv = {
      PATH: process.env.PATH,
      HOME: work,
      GH_TOKEN: token,
      GH_REPO: j.repo,
      GH_PROMPT_DISABLED: "1",
      VIGIA_BOT_LOGIN: s.botLogin,
      VIGIA_APP: "1",
    };

    if (j.kind === "pull") {
      const { findings, existing } = runScan(dir, deps.now, `origin/${j.base}...HEAD`, src);
      const body = prBody(findings, existing, null);
      const failing = findings.filter((f) => f.failing);
      try {
        // With nothing to say, only an earlier vigia comment is brought up to date.
        prComment(body, j.number, run, dir, ghEnv, findings.length > 0 || existing.length > 0);
      } catch (e) {
        log(`could not comment: ${e instanceof Error ? e.message : String(e)}`);
      }
      const n = failing.length;
      await api.createCheck(j.repo, head, {
        conclusion: n > 0 ? "failure" : "success",
        title: n === 0 ? "no affected calls added" : n === 1 ? "1 affected call added" : `${n} affected calls added`,
        summary: body,
      });
      log(`${n} affected calls added`);
      return { findings: failing, email: null };
    }

    const failing = runScan(dir, deps.now, undefined, src).findings.filter((f) => f.failing);
    if (failing.length > 0) syncIssues(failing, run, dir, ghEnv, await mentions(api, j.repo, head, failing));
    log(`${failing.length} affected calls`);
    return { findings: failing, email: typeof config?.email === "string" ? config.email : null };
  } catch (e) {
    log(`failed: ${e instanceof Error ? e.message : String(e)}`);
    await neutral("vigia could not check this pull request");
    return none;
  } finally {
    if (work) rmSync(work, { recursive: true, force: true });
  }
}
