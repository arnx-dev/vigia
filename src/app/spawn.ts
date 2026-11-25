import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { installationToken } from "./auth.js";
import { github } from "./gh.js";
import type { Job, JobResult, JobSettings } from "./jobs.js";
import type { Settings } from "./settings.js";
import type { Finding } from "../types.js";

export type Child = (input: string, env: NodeJS.ProcessEnv, seconds: number) => Promise<{ code: number; out: string; timedOut: boolean }>;

export interface SpawnDeps {
  s: Settings;
  fetch: typeof fetch;
  now: Date;
  /** Each job gets its own directory under this one, removed when the job ends. */
  tmp: string;
  log: (line: string) => void;
  /** Runs the job process. */
  child: Child;
}

/**
 * Runs one job in its own process. That process reads a stranger's repository, so it gets the job, a token
 * for that one installation and four settings: not the App's key, the webhook secret or the vendor keys.
 * It is killed after `jobSeconds`.
 */
export async function spawnJob(j: Exclude<Job, { kind: "forget" }>, deps: SpawnDeps): Promise<JobResult> {
  const { s } = deps;
  const where = j.kind === "pull" ? `${j.repo}#${j.number}` : j.repo;
  const none: JobResult = { findings: [], email: null };
  // The token works on this one repository only.
  const token = await installationToken(j.inst, s, deps.now, deps.fetch, j.repo.split("/")[1]);
  const neutral = async (title: string) => {
    if (j.kind !== "pull") return;
    await github(token, deps.fetch).createCheck(j.repo, j.head, { conclusion: "neutral", title, summary: title }).catch(() => {});
  };
  const js: JobSettings = { dataDir: s.dataDir, botLogin: s.botLogin, maxRepoKb: s.maxRepoKb, gitBase: "https://github.com/" };
  const dir = mkdtempSync(join(deps.tmp, "run-"));
  try {
    const r = await deps.child(JSON.stringify({ job: j, token, s: js }), { PATH: process.env.PATH, HOME: dir, TMPDIR: dir, VIGIA_JOB_TMP: dir }, s.jobSeconds);
    const lines = r.out.split("\n").filter(Boolean);
    const last = lines.at(-1) ?? "";
    for (const l of lines) if (!l.startsWith("RESULT ")) deps.log(l.replaceAll(token, "***"));
    if (r.timedOut) {
      deps.log(`${where}: timed out after ${s.jobSeconds} s`);
      await neutral("vigia ran out of time on this pull request");
      return none;
    }
    if (r.code !== 0 || !last.startsWith("RESULT ")) {
      // The process died (out of memory, a crash in the parser): the pull request still gets an answer.
      deps.log(`${where}: the job process ended with code ${r.code}`);
      await neutral("vigia could not check this pull request");
      return none;
    }
    try {
      const parsed = JSON.parse(last.slice(7)) as { findings?: Finding[]; email?: unknown };
      return { findings: Array.isArray(parsed.findings) ? parsed.findings : [], email: typeof parsed.email === "string" ? parsed.email : null };
    } catch {
      return none;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
