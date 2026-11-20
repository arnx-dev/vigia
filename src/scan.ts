import { loadCatalog } from "./catalog.js";
import { loadConfig } from "./config.js";
import { addedLines } from "./diff.js";
import { inventory } from "./inventory.js";
import { match, needsAction } from "./match.js";
import { fieldKey } from "./paths.js";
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

export interface VendorSet {
  vendors: Vendor[];
  /** True when there is no config and the list came from the code. */
  detected: boolean;
  /** Catalogued vendors the code calls that the config leaves out (ids). */
  unlisted: string[];
}

/** Catalogued vendors with at least one call, SDK use or version pin in the code. */
export function detectVendors(cwd: string, catalog: Vendor[]): Vendor[] {
  const used = new Set(
    inventory(cwd, catalog)
      .filter((s) => s.via !== "event" && s.via !== "read") // an event name alone does not show the vendor is used
      .map((s) => s.vendor),
  );
  return catalog.filter((v) => used.has(v.id));
}

/** Vendors named in the config; with no config, the vendors the code calls. */
export function loadVendors(cwd: string): VendorSet {
  const config = loadConfig(cwd);
  const catalog = loadCatalog(cwd);
  const inCode = detectVendors(cwd, catalog);
  if (!config) return { vendors: inCode, detected: true, unlisted: [] };
  const vendors = config.vendors.map((id) => {
    const v = catalog.find((c) => c.id === id);
    if (!v) throw new ScanError(`unknown vendor: ${id}`, "vendor");
    return v;
  });
  const unlisted = inCode.filter((v) => !vendors.includes(v)).map((v) => v.id);
  return { vendors, detected: false, unlisted };
}

/** Findings are range-adjusted: with a range, only added lines can fail; the rest become non-failing `existing`. */
export function runScan(
  cwd: string,
  now: Date,
  range?: string,
): { findings: Finding[]; existing: Finding[]; fyi: ChangeEntry[] } {
  const { vendors } = loadVendors(cwd);
  if (vendors.length === 0) return { findings: [], existing: [], fyi: [] };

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
  const reads = new Map<string, Set<string>>();
  for (const e of entries) {
    if (!needsAction(e)) continue;
    for (const f of e.fields ?? []) reads.set(e.vendor, (reads.get(e.vendor) ?? new Set()).add(fieldKey(f)));
  }
  const { findings: all, fyi } = match(entries, inventory(cwd, vendors, undefined, { reads }), now);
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
