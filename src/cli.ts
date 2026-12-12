#!/usr/bin/env node
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { arnxCheck, type ArnxCheck } from "./arnx.js";
import { prComment, syncIssues } from "./github.js";
import { defaultRun, type Runner } from "./run.js";
import { isShallow, lineAuthor } from "./blame.js";
import { buildEmail, DEFAULT_FROM, sendEmail, type Email } from "./email.js";
import { due, prune, readSent, record, writeSent } from "./sent.js";
import { cachedEntries } from "./extract.js";
import { realFirecrawl, type FirecrawlLike } from "./firecrawl.js";
import { writeLock } from "./lock.js";
import { cacheDir, FeedUnavailable, feedUrl, fetchFeed } from "./feed.js";
import { runScan, loadVendors, ScanError, type ScanSource } from "./scan.js";
import { codePath, lockCommand, plain, renderJson, renderText } from "./render.js";
import { reportCommand } from "./report.js";
import { readStore, writeStore } from "./store.js";
import type { Finding, Vendor } from "./types.js";
import { watch } from "./watch.js";

export interface Deps {
  fc?: FirecrawlLike;
  now?: Date;
  out?: (s: string) => void;
  cwd?: string;
  run?: Runner;
  send?: (mail: Email) => Promise<string>;
  fetch?: typeof fetch;
}

const USAGE = "usage: vigia [scan|watch|pr|issues|email|report|lock|revalidate|init] [options]";
const SCAN_USAGE = "usage: vigia scan [--range A..B] [--json] [--strict]";
const EMAIL_USAGE = "usage: vigia email --to ADDRESS [--authors] [--all] [--from SENDER] [--repo NAME]";
const WATCH_USAGE = "usage: vigia watch [--max-extracts N] [--since YYYY-MM-DD]";
const NO_VENDOR = "no known vendor is called in the code: nothing to check";

export async function main(argv: string[], env: NodeJS.ProcessEnv, deps: Deps = {}): Promise<number> {
  const out = deps.out ?? ((s: string) => void process.stdout.write(s + "\n"));
  try {
    return await run(argv, env, deps, out);
  } catch (e) {
    out(`error: ${e instanceof Error ? e.message : String(e)}`);
    return 2;
  }
}

async function run(argv: string[], env: NodeJS.ProcessEnv, deps: Deps, out: (s: string) => void): Promise<number> {
  const cwd = deps.cwd ?? process.cwd();
  const now = deps.now ?? new Date();
  // No command means scan: `vigia` and `vigia --json` check the project.
  const bare = argv[0] === undefined || argv[0].startsWith("-");
  const cmd = bare ? "scan" : argv[0];
  const rest = bare ? argv : argv.slice(1);
  const strict = rest.includes("--strict");

  if (cmd === "init") {
    // Writes the one workflow file that runs vigia on GitHub Actions.
    const rel = ".github/workflows/vigia.yml";
    if (rest.length > 0) {
      out("usage: vigia init");
      return 2;
    }
    const file = join(cwd, rel);
    if (existsSync(file)) {
      out(`${rel} already exists`);
      return 2;
    }
    mkdirSync(join(cwd, ".github", "workflows"), { recursive: true });
    copyFileSync(fileURLToPath(new URL("../templates/vigia.yml", import.meta.url)), file);
    out(`wrote ${rel}`);
    return 0;
  }

  if (cmd === "lock") {
    const LOCK_USAGE = "usage: vigia lock <entry-id> [--version] [--workdir dir]";
    let id: string | undefined;
    let workdir = ".";
    let version = false;
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i];
      if (a === "--version") version = true;
      else if (a === "--workdir" || a.startsWith("--workdir=")) {
        const v = a === "--workdir" ? rest[++i] : a.slice("--workdir=".length);
        if (!v || v.startsWith("-")) {
          out(LOCK_USAGE);
          return 2;
        }
        workdir = v;
      } else if (!a.startsWith("-") && id === undefined) id = a;
      else {
        out(LOCK_USAGE);
        return 2;
      }
    }
    if (!id) {
      out(LOCK_USAGE);
      return 2;
    }
    out(writeLock(cwd, id, { workdir, version }));
    out("next: npx arnx check");
    if (!existsSync(join(cwd, ".arnx", "review.yaml"))) {
      out("note: arnx check needs a set-up project: npx arnx setup, then npx arnx approve");
    }
    return 0;
  }

  if (cmd === "issues") {
    if (rest.length > 0) {
      out("usage: vigia issues");
      return 2;
    }
    const src = await feedOrSkip(cwd, env, deps, now, out);
    if (src === SKIP) return 0;
    const { findings } = runScan(cwd, now, undefined, src);
    syncIssues(findings, deps.run ?? defaultRun, cwd, env);
    return 0;
  }

  if (cmd === "report") {
    const r = reportCommand(rest, env, cwd, now);
    if (!r.ok) {
      out("usage: vigia report --out <file> [--repo owner/name] [--sha <sha>]");
      return 2;
    }
    out(`wrote ${r.file}`);
    return 0;
  }

  if (cmd === "pr") return pr(rest, env, deps, out, cwd, now);

  if (cmd === "email") {
    // Mails the failing findings through Resend: each one once, then again as its deadline gets close.
    let to: string | undefined;
    let from = env.VIGIA_EMAIL_FROM || DEFAULT_FROM;
    let repo = env.GITHUB_REPOSITORY || "this repository";
    let authors = false;
    let all = false;
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i];
      const v = rest[i + 1];
      if (a === "--to" && v) to = rest[++i];
      else if (a === "--from" && v) from = rest[++i];
      else if (a === "--repo" && v) repo = rest[++i];
      else if (a === "--authors") authors = true;
      else if (a === "--all") all = true;
      else {
        to = undefined;
        break;
      }
    }
    if (!to || !/^[^\s@]+@[^\s@]+$/.test(to)) {
      out(EMAIL_USAGE);
      return 2;
    }
    if (!deps.send && !env.RESEND_API_KEY) {
      out("RESEND_API_KEY is not set");
      return 2;
    }
    const src = await feedOrSkip(cwd, env, deps, now, out);
    if (src === SKIP) return 0;
    const failing = runScan(cwd, now, undefined, src).findings.filter((f) => f.failing);
    const sent = readSent(cwd);
    if (prune(sent, failing)) writeSent(cwd, sent);
    if (failing.length === 0) {
      out("no affected call sites: nothing to send");
      return 0;
    }

    // With --authors each call goes to whoever last changed its line; --to gets the rest.
    const git = deps.run ?? defaultRun;
    if (authors && isShallow(cwd, git)) {
      out("shallow clone: authors cannot be read, sending to --to (use fetch-depth: 0)");
      authors = false;
    }
    const byAddress = new Map<string, Finding[]>();
    for (const f of failing) {
      const who = (authors && lineAuthor(cwd, f.site.file, f.site.line, git)) || to;
      byAddress.set(who, [...(byAddress.get(who) ?? []), f]);
    }

    let mails = 0;
    for (const [address, mine] of byAddress) {
      const news = all ? mine : mine.filter((f) => due(f, sent, address));
      const mail = buildEmail(news, repo, from, address, address === to ? undefined : "You last changed these lines.");
      if (!mail) continue;
      const id = await (deps.send ?? ((m) => sendEmail(env.RESEND_API_KEY!, m)))(mail);
      record(sent, address, news, now);
      writeSent(cwd, sent);
      mails++;
      // An author's address is not repeated in full in a log others can read.
      const shown = address === to ? address : address.replace(/^(.)[^@]*/, "$1…");
      out(`sent to ${shown}: ${mail.subject}${id ? ` (${id})` : ""}`);
    }
    if (mails === 0) out("nothing new to send");
    return 0;
  }

  if (cmd === "revalidate") {
    // Re-checks pages kept from earlier extractions against the current rules. No network, no key.
    const { vendors: vs } = loadVendors(cwd);
    for (const v of vs) {
      const store = readStore(cwd, v.id);
      const at = new Map(store.entries.map((e, i) => [e.id, i]));
      let added = 0;
      let checked = 0;
      for (const page of cachedEntries(cwd, v)) {
        for (const e of page.entries) {
          checked++;
          const i = at.get(e.id);
          if (i !== undefined) store.entries[i] = e;
          else {
            at.set(e.id, store.entries.push(e) - 1);
            added++;
          }
        }
      }
      writeStore(cwd, store);
      out(`${v.id}: ${checked} entries re-checked from kept pages, ${added} new`);
    }
    return 0;
  }

  if (cmd !== "watch" && cmd !== "scan") {
    out(USAGE);
    return 2;
  }

  let maxExtracts: number | undefined;
  let since: string | undefined;
  if (cmd === "watch") {
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i];
      if (a === "--strict") continue;
      if (a === "--since" || a.startsWith("--since=")) {
        const v = a === "--since" ? rest[++i] : a.slice("--since=".length);
        if (v !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
          since = v;
          continue;
        }
      }
      if (a === "--max-extracts" || a.startsWith("--max-extracts=")) {
        const v = a === "--max-extracts" ? rest[++i] : a.slice("--max-extracts=".length);
        if (v !== undefined && /^\d+$/.test(v)) {
          maxExtracts = Number(v);
          continue;
        }
      }
      out(WATCH_USAGE);
      return 2;
    }
  }

  if (cmd === "watch" && !deps.fc && !env.FIRECRAWL_API_KEY) {
    out("FIRECRAWL_API_KEY is not set");
    return 2;
  }

  let range: string | undefined;
  let json = false;
  if (cmd === "scan") {
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i];
      if (a === "--json") json = true;
      else if (a === "--strict") continue;
      else if (a === "--range" || a.startsWith("--range=")) {
        range = a === "--range" ? rest[++i] : a.slice("--range=".length);
        if (!range || range.startsWith("-")) {
          out(SCAN_USAGE);
          return 2;
        }
      } else {
        out(SCAN_USAGE);
        return 2;
      }
    }
  }

  let vendors: Vendor[];
  let detected: boolean;
  let unlisted: string[];
  try {
    ({ vendors, detected, unlisted } = loadVendors(cwd));
  } catch (e) {
    if (e instanceof ScanError) {
      out(e.message);
      return 2;
    }
    throw e;
  }
  if (vendors.length === 0) {
    out(NO_VENDOR);
    return strict ? 2 : 0;
  }
  const quiet = cmd === "scan" && json;
  if (detected && !quiet) out(`vendors found in the code: ${vendors.map((v) => v.id).join(", ")}`);
  const notWatched = unlisted.length > 0 ? `not watched: ${unlisted.join(", ")} (called in the code, not in .vigia/config.yaml)` : null;

  if (cmd === "watch") {
    const fc = deps.fc ?? realFirecrawl(env.FIRECRAWL_API_KEY!);
    let credits = 0;
    for (const r of await watch(fc, vendors, cwd, now, { maxExtracts, since })) {
      credits += r.credits;
      out(`${r.vendor}: ${r.newEntries.length} new entries`);
      for (const p of r.pages) {
        if (p.error) out(`  ${p.url}: ${p.error}`);
        if (p.warning) out(`  ${p.url}: ${p.warning}`);
      }
    }
    out(`credits used: ${credits}`);
    if (notWatched) out(notWatched);
    return 0;
  }

  let scanned;
  try {
    scanned = runScan(cwd, now, range, await feedSource(cwd, env, deps, now, quiet ? () => {} : out));
  } catch (e) {
    if (e instanceof ScanError && e.kind === "range") {
      out(SCAN_USAGE);
      out(e.message);
      return 2;
    }
    throw e;
  }
  const { findings, existing, fyi } = scanned;

  if (json) {
    out(JSON.stringify(renderJson(findings, fyi, {}, existing), null, 2));
  } else {
    out(renderText(findings, fyi, existing, range !== undefined));
    if (notWatched) out(notWatched);
  }
  return findings.some((f) => f.failing) ? 1 : 0;
}

/**
 * A project that keeps no changes of its own is checked against the published feed.
 * The feed is saved outside the project; nothing is written into it.
 */
async function feedSource(
  cwd: string,
  env: NodeJS.ProcessEnv,
  deps: Deps,
  now: Date,
  note: (s: string) => void,
): Promise<ScanSource | undefined> {
  const own = join(cwd, ".vigia", "changes");
  if (existsSync(own) && readdirSync(own).some((f) => f.endsWith(".json"))) return undefined;
  if (env.VIGIA_FEED_URL === "off") return undefined;
  const dir = cacheDir(env);
  const r = await fetchFeed(feedUrl(env), dir, now, deps.fetch ?? fetch);
  if (r.fromCache) note(`changes last updated ${r.ageHours} hours ago (feed unreachable)`);
  if (r.feed.stale) note(`note: ${r.feed.stale}`);
  return { storeRoot: dir, builtinOnly: false };
}

const SKIP = Symbol("skip");

/**
 * For the commands that run unattended (pr, issues, email): when the feed is down and nothing is saved,
 * say that nothing was checked and let the run pass, so our outage does not fail a user's pull request.
 */
async function feedOrSkip(
  cwd: string,
  env: NodeJS.ProcessEnv,
  deps: Deps,
  now: Date,
  out: (s: string) => void,
): Promise<ScanSource | undefined | typeof SKIP> {
  try {
    return await feedSource(cwd, env, deps, now, out);
  } catch (e) {
    if (!(e instanceof FeedUnavailable)) throw e;
    out("vigia: the feed cannot be reached and there is no saved copy: nothing was checked");
    return SKIP;
  }
}

const PR_USAGE = "usage: vigia pr [--range A..B] [--pr N]";

/** The pull request comment. `arnx` is null where arnx is not run and no lock can be written (the App). */
export function prBody(findings: Finding[], existing: Finding[], arnx: ArnxCheck | null): string {
  const item = (f: Finding) => {
    const e = f.entry;
    const left = f.daysLeft !== null ? ` (${f.daysLeft} days left)` : "";
    return `- ${codePath(f.site.file, f.site.line)} ${e.vendor} ${e.date} ${e.kind}${left}: "${e.quote}" ${e.url}${arnx ? ` (\`${lockCommand(f)}\`)` : ""}`;
  };
  const lines = ["## vigia", ""];
  const failing = findings.filter((f) => f.failing);
  const heads = findings.filter((f) => !f.failing);
  if (failing.length > 0) lines.push("### New in this PR", ...failing.map(item), "");
  if (heads.length > 0) lines.push("### New (heads-up)", ...heads.map((f) => `${item(f)} — ${plain(f.reason)}`), "");
  if (existing.length > 0) {
    lines.push(`<details><summary>${existing.length} already in the code</summary>`, "", ...existing.map(item), "", "</details>", "");
  }
  if (!arnx) {
    // nothing to add
  } else if (arnx.result === "fail" || arnx.result === "tests-changed") {
    lines.push(`### arnx check: ${arnx.result}`, ...arnx.failed.map((t) => `- ${t.test_id}: ${t.message}`), "");
  } else if (arnx.result === "no-report" || arnx.result === "error") {
    lines.push(`arnx check: ${arnx.result}${arnx.message ? `: ${arnx.message}` : ""}`, "");
  }
  if (lines.length === 2) lines.push("No affected call sites.");
  return lines.join("\n").trimEnd();
}

async function pr(rest: string[], env: NodeJS.ProcessEnv, deps: Deps, out: (s: string) => void, cwd: string, now: Date): Promise<number> {
  let range: string | undefined;
  let num: number | undefined;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    const val = (flag: string) => (a === flag ? rest[++i] : a.slice(flag.length + 1));
    if (a === "--range" || a.startsWith("--range=")) range = val("--range");
    else if (a === "--pr" || a.startsWith("--pr=")) {
      const v = val("--pr");
      num = v && /^\d+$/.test(v) && Number(v) >= 1 ? Number(v) : NaN;
    } else {
      out(PR_USAGE);
      return 2;
    }
    if ((a.startsWith("--range") && (!range || range.startsWith("-"))) || Number.isNaN(num)) {
      out(PR_USAGE);
      return 2;
    }
  }
  const runner = deps.run ?? defaultRun;
  const src = await feedOrSkip(cwd, env, deps, now, out);
  if (src === SKIP) return 0;
  let scanned;
  try {
    scanned = runScan(cwd, now, range, src);
  } catch (e) {
    if (e instanceof ScanError && e.kind === "range") {
      out(PR_USAGE);
      out(e.message);
      return 2;
    }
    throw e;
  }
  const arnx = arnxCheck(cwd, runner, env);
  const body = prBody(scanned.findings, scanned.existing, arnx);
  out(body);
  if (num !== undefined) {
    try {
      prComment(body, num, runner, cwd, env);
    } catch (e) {
      out(`warning: could not post PR comment: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, body + "\n");
  if (scanned.findings.some((f) => f.failing) || arnx.result === "fail" || arnx.result === "tests-changed") return 1;
  return arnx.result === "no-report" || arnx.result === "error" ? 2 : 0;
}

function isDirect(): boolean {
  const arg = process.argv[1];
  if (!arg) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(arg)).href;
  } catch {
    return false;
  }
}

/**
 * Exits once each stream has handed everything written to it to the OS. `process.exit` alone cut
 * `vigia --json | ...` at 64 KB: a pipe takes stdout in pieces, and exit dropped the rest.
 */
export async function exitAfterFlush(
  code: number,
  streams: NodeJS.WritableStream[] = [process.stdout, process.stderr],
  exit: (code: number) => void = process.exit,
): Promise<void> {
  // A write's callback runs after every earlier write to the same stream has been flushed. A reader
  // that went away (`vigia --json | head`) makes it fail with EPIPE: nothing is left to deliver then.
  await Promise.all(
    streams.map(
      (s) =>
        new Promise<void>((done) => {
          s.on("error", () => done());
          s.write("", () => done());
        }),
    ),
  );
  exit(code);
}

if (isDirect()) {
  await exitAfterFlush(await main(process.argv.slice(2), process.env));
}
