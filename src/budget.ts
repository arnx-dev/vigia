import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { writeAtomic } from "./store.js";
import type { Vendor } from "./types.js";

/** When each vendor was last watched (vendor id -> ISO time). */
export interface WatchState {
  last: Record<string, string>;
  /** Firecrawl credits spent by the watch since this file was started. */
  spent: number;
}

const FILE = "watch-state.json";

export function readWatchState(dir: string): WatchState {
  const file = join(dir, FILE);
  if (!existsSync(file)) return { last: {}, spent: 0 };
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<WatchState>;
    return { last: { ...(raw.last ?? {}) }, spent: typeof raw.spent === "number" && raw.spent >= 0 ? raw.spent : 0 };
  } catch {
    return { last: {}, spent: 0 }; // unreadable: every vendor is due again, which is safe
  }
}

export function writeWatchState(dir: string, state: WatchState): void {
  writeAtomic(join(dir, FILE), JSON.stringify(state, null, 2) + "\n");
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
  const days = (v: Vendor) => cadence[v.id] ?? cadence["*"] ?? 1;
  return vendors
    .filter((v) => {
      const last = state.last[v.id];
      return !last || now.getTime() - Date.parse(last) >= days(v) * 86_400_000 - 3_600_000;
    })
    .sort((a, b) => days(a) - days(b)); // the most often watched first, so a credit cap cuts the others

}
