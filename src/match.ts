import { fieldKey, sameEndpoint } from "./paths.js";
import type { CallSite, ChangeEntry, Finding } from "./types.js";

const DAY_MS = 86_400_000;

export function isFailingKind(e: ChangeEntry): boolean {
  return e.kind === "deprecated" || e.kind === "removed" || e.kind === "sunset" || (e.kind === "changed" && e.breaking);
}

function utcDay(iso: string): number {
  return Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}/;

function daysLeft(entry: ChangeEntry, now: Date): number | null {
  if (!entry.sunset_date || !DATE_RE.test(entry.sunset_date)) return null;
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((utcDay(entry.sunset_date) - today) / DAY_MS);
}

function cmp(a: string | number, b: string | number): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function match(
  entries: ChangeEntry[],
  sites: CallSite[],
  now: Date,
): { findings: Finding[]; fyi: ChangeEntry[] } {
  const found = new Map<string, Finding>();
  const matched = new Set<string>();

  const add = (entry: ChangeEntry, site: CallSite, reason: string, failing = isFailingKind(entry), keyLine?: number) => {
    const at = keyLine !== undefined && keyLine !== site.line ? { ...site, line: keyLine } : site;
    const id = `${entry.id}@${at.file}:${at.line}`;
    if (found.has(id)) return;
    matched.add(entry.id);
    const f: Finding = { id, entry, site: at, failing, reason, daysLeft: daysLeft(entry, now) };
    if (at !== site) f.callLine = site.line;
    found.set(id, f);
  };
  // Field-level entries only hit calls that pass one of the fields (or may, when the keys are unknown).
  // A hit is reported at the first matched key's line.
  // `unsure`: the hit is real only if an unknown detail lines up; it never fails.
  const addPath = (entry: ChangeEntry, site: CallSite, reason: string, unsure = false) => {
    const fails = !unsure && isFailingKind(entry);
    const fields = entry.fields ?? [];
    if (fields.length === 0) return add(entry, site, reason, fails);
    const keys = site.argKeys ?? null;
    if (keys === null) return add(entry, site, `check: may pass ${fields[0]}`, false);
    const hit = [...new Set(fields.map(fieldKey))].filter((k) => keys.includes(k));
    if (hit.length === 0) return;
    const lines = hit.map((k) => site.keyLines?.[k]).filter((l): l is number => l !== undefined);
    add(entry, site, reason, fails, lines.length > 0 ? Math.min(...lines) : undefined);
  };

  for (const site of sites) {
    const own = entries.filter((e) => e.vendor === site.vendor);
    for (const entry of own) {
      if (site.path !== null) {
        const path = site.path;
        const eps = entry.endpoints.filter((ep) => sameEndpoint(ep, { method: site.method, path }));
        if (eps.length > 0) {
          // A call whose method we could not read only may hit a method-specific endpoint (R25).
          if (site.method === "*" && eps.every((ep) => ep.method !== "*")) addPath(entry, site, "check: method unknown", true);
          else addPath(entry, site, `calls ${site.method} ${path}`);
          continue;
        }
        // scope_prefix is normalized to "/token/" by extract.ts, so startsWith is segment-safe.
        if (entry.scope_prefix && path.startsWith(entry.scope_prefix) && (entry.kind === "sunset" || entry.kind === "deprecated")) {
          addPath(
            entry,
            site,
            entry.sunset_date
              ? `uses ${entry.scope_prefix} (sunset ${entry.sunset_date})`
              : `uses ${entry.scope_prefix}`,
          );
        }
      }
    }
    if (site.via === "version" && site.version && DATE_RE.test(site.version)) {
      const pin = site.version.slice(0, 10);
      const newer = own.filter((e) => e.breaking && e.api_version && DATE_RE.test(e.api_version) && e.api_version.slice(0, 10) > pin);
      if (newer.length > 0) {
        newer.sort(
          (a, b) =>
            cmp(b.api_version!.slice(0, 10), a.api_version!.slice(0, 10)) || cmp(b.date, a.date) || cmp(a.id, b.id),
        );
        // A pin is not a call: it never fails on its own (R24).
        add(newer[0], site, `pinned to ${site.version}; ${newer.length} breaking versions since`, false);
      }
    }
  }

  const findings = [...found.values()].sort(
    (a, b) =>
      Number(b.failing) - Number(a.failing) ||
      cmp(a.site.file, b.site.file) ||
      cmp(a.site.line, b.site.line) ||
      cmp(a.entry.id, b.entry.id),
  );
  const fyi = entries.filter((e) => !matched.has(e.id)).sort((a, b) => cmp(b.date, a.date) || cmp(a.id, b.id));
  return { findings, fyi };
}
