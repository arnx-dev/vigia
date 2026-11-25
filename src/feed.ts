import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { readStore, writeStore } from "./store.js";
import type { ChangeEntry, Vendor } from "./types.js";

/** Every vendor's stored changes in one document, as the vigia server publishes it. */
export interface Feed {
  schema_version: 1;
  /** ISO time of the last finished watch. */
  updated: string;
  /** Null, or why the feed may be out of date. */
  stale: string | null;
  vendors: Record<string, ChangeEntry[]>;
}

export class FeedUnavailable extends Error {
  constructor() {
    super("feed unreachable and no saved copy");
  }
}

export const FEED_URL = "https://vigia.arnx.dev/changes.json";
const SAVED = "changes.json";

export const feedUrl = (env: NodeJS.ProcessEnv): string => env.VIGIA_FEED_URL || FEED_URL;

export function cacheDir(env: NodeJS.ProcessEnv): string {
  return env.XDG_CACHE_HOME ? join(env.XDG_CACHE_HOME, "vigia") : join(env.HOME || homedir(), ".cache", "vigia");
}

export function buildFeed(root: string, vendors: Vendor[], updated: string, stale: string | null): Feed {
  const out: Feed = { schema_version: 1, updated, stale, vendors: {} };
  for (const v of vendors) out.vendors[v.id] = readStore(root, v.id).entries;
  return out;
}

const isText = (v: unknown): v is string => typeof v === "string";
const isList = (v: unknown, each: (x: unknown) => boolean): boolean => Array.isArray(v) && v.every(each);
const isEndpoint = (v: unknown): boolean =>
  typeof v === "object" && v !== null && isText((v as { method?: unknown }).method) && isText((v as { path?: unknown }).path);

function isEntry(v: unknown): v is ChangeEntry {
  if (typeof v !== "object" || v === null) return false;
  const e = v as Record<string, unknown>;
  return (
    ["id", "vendor", "date", "title", "kind", "quote", "url"].every((k) => isText(e[k])) &&
    typeof e.breaking === "boolean" &&
    isList(e.endpoints, isEndpoint) &&
    isList(e.resources, isText)
  );
}

export function parseFeed(text: string): Feed {
  const bad = () => new Error("not a vigia feed");
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw bad();
  }
  if (typeof raw !== "object" || raw === null) throw bad();
  const f = raw as Record<string, unknown>;
  if (f.schema_version !== 1 || !isText(f.updated) || Number.isNaN(Date.parse(f.updated))) throw bad();
  if (f.stale !== null && !isText(f.stale)) throw bad();
  if (typeof f.vendors !== "object" || f.vendors === null || Array.isArray(f.vendors)) throw bad();
  for (const [id, entries] of Object.entries(f.vendors)) {
    // The id becomes a file name.
    if (!/^[a-z0-9][a-z0-9_-]*$/.test(id) || !isList(entries, isEntry)) throw bad();
  }
  return { schema_version: 1, updated: f.updated, stale: f.stale as string | null, vendors: f.vendors as Feed["vendors"] };
}

export function writeFeedStores(feed: Feed, dir: string): void {
  for (const [vendor, entries] of Object.entries(feed.vendors)) {
    writeStore(dir, { schema_version: 1, vendor, pages: {}, entries });
  }
}

/** Downloads the feed into `dir`; when that fails, falls back to the copy saved there. */
export async function fetchFeed(
  url: string,
  dir: string,
  now: Date,
  get: typeof fetch = fetch,
): Promise<{ feed: Feed; fromCache: boolean; ageHours: number }> {
  const saved = join(dir, SAVED);
  let feed: Feed | null = null;
  let fromCache = false;
  try {
    const res = await get(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    const got = parseFeed(text);
    // A feed with no change at all means the server lost its data: "no findings" from it would be false.
    if (Object.values(got.vendors).every((v) => v.length === 0)) throw new Error("empty feed");
    feed = got;
    mkdirSync(dir, { recursive: true });
    writeFileSync(saved, text);
  } catch {
    try {
      if (existsSync(saved)) feed = parseFeed(readFileSync(saved, "utf8"));
    } catch {
      feed = null;
    }
    fromCache = true;
  }
  if (!feed) throw new FeedUnavailable();
  writeFeedStores(feed, dir);
  const ageHours = Math.max(0, Math.round((now.getTime() - Date.parse(feed.updated)) / 3_600_000));
  return { feed, fromCache, ageHours };
}
