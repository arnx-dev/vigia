import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ChangeEntry } from "./types.js";

export type PageStatus = "new" | "same" | "changed" | "removed" | "unknown";

export interface Store {
  schema_version: 1;
  vendor: string;
  pages: Record<string, { status: PageStatus; checked: string }>;
  entries: ChangeEntry[];
}

/** Writes a file whole: a reader never sees half of it, and a crash never leaves half of it. */
export function writeAtomic(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  const part = `${file}.${process.pid}.tmp`;
  writeFileSync(part, text);
  renameSync(part, file);
}

export function storePath(root: string, vendor: string): string {
  return join(root, ".vigia", "changes", `${vendor}.json`);
}

export function readStore(root: string, vendor: string): Store {
  const file = storePath(root, vendor);
  if (!existsSync(file)) return { schema_version: 1, vendor, pages: {}, entries: [] };
  const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<Store>;
  return {
    schema_version: 1,
    vendor,
    pages: raw.pages ?? {},
    entries: (raw.entries ?? []).map((e) => ({ ...e, replacements: e.replacements ?? [], fields: e.fields ?? [], events: e.events ?? [], exceptions: e.exceptions ?? [] })),
  };
}

function ordered(e: ChangeEntry): ChangeEntry {
  return {
    id: e.id,
    vendor: e.vendor,
    date: e.date,
    title: e.title,
    kind: e.kind,
    breaking: e.breaking,
    endpoints: e.endpoints.map((x) => ({ method: x.method, path: x.path })),
    replacements: (e.replacements ?? []).map((x) => ({ method: x.method, path: x.path })),
    resources: [...e.resources],
    fields: [...(e.fields ?? [])],
    events: [...(e.events ?? [])],
    api_version: e.api_version,
    scope_prefix: e.scope_prefix,
    exceptions: [...(e.exceptions ?? [])],
    sunset_date: e.sunset_date,
    quote: e.quote,
    url: e.url,
  };
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Writes the store; returns false (file untouched) when the bytes are unchanged. */
export function writeStore(root: string, store: Store): boolean {
  const pages: Store["pages"] = {};
  for (const url of Object.keys(store.pages).sort(cmp)) {
    const p = store.pages[url];
    pages[url] = { status: p.status, checked: p.checked };
  }
  const entries = store.entries
    .map(ordered)
    .sort((a, b) => cmp(b.date, a.date) || cmp(a.id, b.id));
  const text =
    JSON.stringify({ schema_version: 1, vendor: store.vendor, pages, entries }, null, 2) + "\n";
  const file = storePath(root, store.vendor);
  if (existsSync(file) && readFileSync(file, "utf8") === text) return false;
  writeAtomic(file, text);
  return true;
}
