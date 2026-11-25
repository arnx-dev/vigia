import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dueVendors, readWatchState, writeWatchState } from "../budget.js";
import { loadBuiltinCatalog } from "../catalog.js";
import { buildFeed, type Feed } from "../feed.js";
import type { FirecrawlLike } from "../firecrawl.js";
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
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(dataDir, "changes.json"), JSON.stringify(feed));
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
  const due = dueVendors(loadBuiltinCatalog(), s.cadence, state, now);
  const results = await watch(deps.fc, due, s.dataDir, now, { creditCap: s.creditCap });
  let credits = 0;
  let newEntries = 0;
  let capped = false;
  for (const r of results) {
    credits += r.credits;
    newEntries += r.newEntries.length;
    if (r.capped) capped = true;
    else state.last[r.vendor] = now.toISOString();
    for (const p of r.pages) if (p.error) deps.log(`daily: ${r.vendor} ${p.url}: ${p.error}`);
  }
  writeWatchState(s.dataDir, state);
  const feed = publishFeed(s.dataDir, capped ? "credit cap reached" : null, now);
  deps.log(`daily: watched ${due.map((v) => v.id).join(", ") || "nothing"}; ${newEntries} new entries; ${credits} credits${capped ? "; credit cap reached" : ""}`);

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
      run().catch(onError).finally(arm);
    }, nextRun(new Date(), hourUtc).getTime() - Date.now());
    timer.unref?.();
  };
  arm();
  return () => clearTimeout(timer);
}
