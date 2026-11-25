import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { dueVendors, readWatchState, writeWatchState } from "../budget.js";
import { loadBuiltinCatalog } from "../catalog.js";
import { buildFeed, type Feed } from "../feed.js";
import type { FirecrawlLike } from "../firecrawl.js";
import { readStore, writeAtomic } from "../store.js";
import { watch } from "../watch.js";
import { appJwt, installationToken } from "./auth.js";
import { github } from "./gh.js";
import type { Job } from "./jobs.js";
import type { Settings } from "./settings.js";

export interface DailyDeps {
  s: Settings;
  /** Null when there is no Firecrawl key. */
  fc: FirecrawlLike | null;
  now: Date;
  push: (j: Job) => void;
  fetch: typeof fetch;
  log: (line: string) => void;
}

/** When the stored changes were last brought up to date: the newest watch, else the newest stored file. */
function lastUpdate(dataDir: string, now: Date): string {
  const times = Object.values(readWatchState(dataDir).last).map((t) => Date.parse(t)).filter((t) => !Number.isNaN(t));
  if (times.length > 0) return new Date(Math.max(...times)).toISOString();
  const dir = join(dataDir, ".vigia", "changes");
  const files = existsSync(dir) ? readdirSync(dir).map((f) => statSync(join(dir, f)).mtimeMs) : [];
  return new Date(files.length > 0 ? Math.max(...files) : now.getTime()).toISOString();
}

/** Builds the feed from what is stored and writes it to `dataDir/changes.json`. */
export function publishFeed(dataDir: string, stale: string | null, now: Date): Feed {
  const feed = buildFeed(dataDir, loadBuiltinCatalog(), lastUpdate(dataDir, now), stale);
  writeAtomic(join(dataDir, "changes.json"), JSON.stringify(feed));
  return feed;
}

/**
 * One daily run: watch the vendors that are due, under the credit cap; publish the feed; when something
 * new was stored, queue a scan of every installed repository.
 */
export async function dailyRun(deps: DailyDeps): Promise<{ feed: Feed; credits: number; newEntries: number }> {
  const { s, now } = deps;
  if (!s.watchOn || !deps.fc) {
    deps.log("daily: watch is off");
    return { feed: publishFeed(s.dataDir, "watch is off", now), credits: 0, newEntries: 0 };
  }
  const state = readWatchState(s.dataDir);
  // The total budget outlives a run: what is left of it bounds this run, with the daily cap.
  const left = s.creditTotal > 0 ? Math.max(0, s.creditTotal - state.spent) : Infinity;
  if (left === 0) {
    deps.log("daily: credit budget used up, nothing watched");
    return { feed: publishFeed(s.dataDir, "credit budget used up", now), credits: 0, newEntries: 0 };
  }
  const due = dueVendors(loadBuiltinCatalog(), s.cadence, state, now);
  const results = await watch(deps.fc, due, s.dataDir, now, { creditCap: Math.min(s.creditCap, left) });
  let credits = 0;
  let newEntries = 0;
  let capped = false;
  let unread = 0;
  for (const r of results) {
    credits += r.credits;
    newEntries += r.newEntries.length;
    const errors = r.pages.filter((p) => p.error);
    unread += errors.length;
    for (const p of errors) deps.log(`daily: ${r.vendor} ${p.url}: ${p.error}`);
    if (r.capped) capped = true;
    // A vendor that was cut short or could not be read is due again next time.
    else if (errors.length === 0) state.last[r.vendor] = now.toISOString();
  }
  state.spent += credits;
  writeWatchState(s.dataDir, state);
  const empty = loadBuiltinCatalog().every((v) => readStore(s.dataDir, v.id).entries.length === 0);
  const stale = empty
    ? "no changes stored yet"
    : capped
      ? "credit cap reached"
      : unread > 0
        ? `${unread} ${unread === 1 ? "page" : "pages"} could not be read`
        : null;
  const feed = publishFeed(s.dataDir, stale, now);
  deps.log(`daily: watched ${due.map((v) => v.id).join(", ") || "nothing"}; ${newEntries} new entries; ${credits} credits${stale ? `; ${stale}` : ""}`);

  if (newEntries > 0) {
    try {
      const app = github(appJwt(s.appId, s.privateKey, now), deps.fetch);
      for (const inst of await app.installations()) {
        const token = await installationToken(inst, s, now, deps.fetch);
        for (const repo of await github(token, deps.fetch).installationRepos()) deps.push({ kind: "repo", inst, repo });
      }
    } catch (e) {
      deps.log(`daily: could not list installed repositories: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { feed, credits, newEntries };
}

/** `p`, or a rejection after `ms`: a call that never answers must not stop the daily timer for good. */
export function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timed out")), ms);
    t.unref?.();
    p.then(resolve, reject).finally(() => clearTimeout(t));
  });
}

/** The next time the UTC clock shows `hourUtc`:00, strictly after `now`. */
export function nextRun(now: Date, hourUtc: number): Date {
  const t = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hourUtc));
  if (t.getTime() <= now.getTime()) t.setUTCDate(t.getUTCDate() + 1);
  return t;
}

/** Calls `run` every day at `hourUtc`. Returns a function that stops it. */
export function startDaily(run: () => Promise<unknown>, hourUtc: number, onError: (e: unknown) => void = () => {}): () => void {
  let timer: NodeJS.Timeout;
  const arm = () => {
    timer = setTimeout(() => {
      withTimeout(run(), 30 * 60_000).catch(onError).finally(arm);
    }, nextRun(new Date(), hourUtc).getTime() - Date.now());
    timer.unref?.();
  };
  arm();
  return () => clearTimeout(timer);
}
