import { loadCatalog } from "./catalog.js";
import { loadConfig } from "./config.js";
import { addedLines } from "./diff.js";
import { inventory } from "./inventory.js";
import { match } from "./match.js";
import { readStore } from "./store.js";
import type { ChangeEntry, Finding, Vendor } from "./types.js";

export class ScanError extends Error {
  constructor(
    message: string,
    readonly kind: "vendor" | "range",
  ) {
    super(message);
  }
}

/** Vendors named in the config, or null when there is no config. */
export function loadVendors(cwd: string): Vendor[] | null {
  const config = loadConfig(cwd);
  if (!config) return null;
  const catalog = loadCatalog(cwd);
  return config.vendors.map((id) => {
    const v = catalog.find((c) => c.id === id);
    if (!v) throw new ScanError(`unknown vendor: ${id}`, "vendor");
    return v;
  });
}

/** Findings are range-adjusted: with a range, only added lines can fail; the rest become non-failing `existing`. */
export function runScan(
  cwd: string,
  now: Date,
  range?: string,
): { findings: Finding[]; existing: Finding[]; fyi: ChangeEntry[] } {
  const vendors = loadVendors(cwd);
  if (!vendors) return { findings: [], existing: [], fyi: [] };

  let added: Map<string, Set<number>> | null = null;
  if (range !== undefined) {
    try {
      added = addedLines(cwd, range);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new ScanError(msg.split("\n").find((l) => l.startsWith("fatal:")) ?? msg.split("\n")[0], "range");
    }
  }

  const entries = vendors.flatMap((v) => readStore(cwd, v.id).entries);
  const { findings: all, fyi } = match(entries, inventory(cwd, vendors), now);
  if (!added) return { findings: all, existing: [], fyi };

  const findings: Finding[] = [];
  const existing: Finding[] = [];
  for (const f of all) {
    if (touched(f, added.get(f.site.file))) findings.push(f);
    else existing.push({ ...f, failing: false });
  }
  return { findings, existing, fyi };
}

/** New in the range: any line of the call, or the matched key's line, was added. */
function touched(f: Finding, lines: Set<number> | undefined): boolean {
  if (!lines) return false;
  if (lines.has(f.site.line)) return true;
  const start = Math.min(f.callLine ?? f.site.line, f.site.line);
  const end = Math.max(f.site.endLine ?? f.site.line, f.site.line);
  for (const l of lines) if (l >= start && l <= end) return true;
  return false;
}
