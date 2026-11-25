import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Vendor } from "./types.js";

/** When each vendor was last watched (vendor id -> ISO time). */
export interface WatchState {
  last: Record<string, string>;
}

const FILE = "watch-state.json";

export function readWatchState(dir: string): WatchState {
  const file = join(dir, FILE);
  if (!existsSync(file)) return { last: {} };
  const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<WatchState>;
  return { last: { ...(raw.last ?? {}) } };
}

export function writeWatchState(dir: string, state: WatchState): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, FILE), JSON.stringify(state, null, 2) + "\n");
}

/** `"firecrawl=1,stripe=1,*=3"`: days between watches per vendor; `*` is every other vendor. */
export function parseCadence(text: string | undefined): Record<string, number> {
  const out: Record<string, number> = { "*": 1 };
  for (const pair of (text ?? "").split(",").map((p) => p.trim()).filter(Boolean)) {
    const m = /^([a-z0-9_-]+|\*)=([1-9]\d*)$/.exec(pair);
    if (!m) throw new Error(`VIGIA_CADENCE: cannot read "${pair}" (expected vendor=days)`);
    out[m[1]] = Number(m[2]);
  }
  return out;
}

/** Vendors never watched, or last watched at least their number of days ago (with an hour of slack). */
export function dueVendors(vendors: Vendor[], cadence: Record<string, number>, state: WatchState, now: Date): Vendor[] {
  return vendors.filter((v) => {
    const last = state.last[v.id];
    if (!last) return true;
    const days = cadence[v.id] ?? cadence["*"] ?? 1;
    return now.getTime() - Date.parse(last) >= days * 86_400_000 - 3_600_000;
  });
}
