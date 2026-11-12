import { entryId } from "./catalog.js";
import { extractOptions, logUsage, type FirecrawlLike } from "./firecrawl.js";
import { normalizePath, parseEndpoint, sameEndpoint } from "./paths.js";
import type { ChangeEntry, Endpoint, Kind, Vendor } from "./types.js";

export const PROMPT =
  "List every dated change entry on this page. Copy the quote verbatim from the page. Only list endpoints written on the page as METHOD /path; never infer a path. Dates as YYYY-MM-DD. In endpoints list only the endpoints that are deprecated, removed, changed or sunset; list their new replacements in replacements. The quote must include every endpoint and resource you list. In fields list the parameter or field names the change concerns, copied as written.";

const KINDS: Kind[] = ["deprecated", "removed", "changed", "added", "sunset", "other"];
const nullableString = { type: ["string", "null"] };

export const ENTRY_SCHEMA = {
  type: "object",
  properties: {
    entries: {
      type: "array",
      items: {
        type: "object",
        properties: {
          date: { type: "string" },
          title: { type: "string" },
          kind: { type: "string", enum: KINDS },
          breaking: { type: "boolean" },
          endpoints: { type: "array", items: { type: "string" } },
          replacements: { type: "array", items: { type: "string" } },
          resources: { type: "array", items: { type: "string" } },
          fields: { type: "array", items: { type: "string" } },
          api_version: nullableString,
          scope_prefix: nullableString,
          sunset_date: nullableString,
          quote: { type: "string" },
        },
        required: ["date", "title", "kind", "breaking", "endpoints", "replacements", "resources", "quote"],
      },
    },
  },
  required: ["entries"],
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function realDate(d: string): boolean {
  if (!DATE_RE.test(d)) return false;
  const [y, m, day] = d.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, day));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === day;
}

/** Start indexes where `needle` occurs as a whole path token. */
function tokenHits(text: string, needle: string): number[] {
  const hits: number[] = [];
  if (!needle) return hits;
  for (let i = text.indexOf(needle); i !== -1; i = text.indexOf(needle, i + 1)) {
    const before = text[i - 1];
    const after = text[i + needle.length];
    if (before !== undefined && /[A-Za-z0-9_/{}.-]/.test(before)) continue;
    if (after !== undefined) {
      if (/[A-Za-z0-9_/{}-]/.test(after)) continue;
      if (after === "." && /[A-Za-z0-9]/.test(text[i + needle.length + 1] ?? "")) continue;
    }
    hits.push(i);
  }
  return hits;
}

function norm(s: string): string {
  return s.replace(/[*`]/g, "").replace(/\s+/g, " ").trim();
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v : null;
}

function strList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

export function validateEntry(
  raw: unknown,
  markdown: string,
  vendor: Vendor,
  url: string,
  mode: "page" | "links" = "page",
): ChangeEntry | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const page = norm(markdown);
  const inPage = (t: string) => {
    const n = norm(t);
    return n !== "" && page.includes(n);
  };

  const quote = str(r.quote);
  const title = str(r.title);
  if (!quote || !title || !inPage(quote)) return null;
  const q = norm(quote);
  if (q.length < 15 || q.split(" ").length < 3) return null;
  if (typeof r.date !== "string" || !realDate(r.date)) return null;
  const date = r.date;
  const grounds = mode === "links" ? [q, page] : [q];

  const endpoints: Endpoint[] = [];
  const add = (e: Endpoint) => {
    if (!endpoints.some((x) => x.method === e.method && x.path === e.path)) endpoints.push(e);
  };
  const ground = (s: string): Endpoint | null => {
    const ep = parseEndpoint(s);
    if (!ep) return null;
    const pathText = norm(s.trim().split(/\s+/).pop()!);
    let found = false;
    let methodSeen = false;
    for (const g of grounds) {
      for (const i of tokenHits(g, pathText)) {
        found = true;
        if (ep.method !== "*" && new RegExp(`\\b${ep.method}\\s+$`, "i").test(g.slice(0, i))) methodSeen = true;
      }
    }
    return found ? { method: methodSeen ? ep.method : "*", path: normalizePath(pathText) } : null;
  };
  for (const s of strList(r.endpoints)) {
    const ep = ground(s);
    if (ep) add(ep);
  }
  const replacements: Endpoint[] = [];
  for (const s of strList(r.replacements)) {
    const ep = ground(s);
    if (ep && !replacements.some((x) => x.method === ep.method && x.path === ep.path)) replacements.push(ep);
  }

  const resources: string[] = [];
  for (const name of strList(r.resources)) {
    if (!Object.hasOwn(vendor.resources ?? {}, name)) continue;
    const paths = vendor.resources![name];
    // R23: a resource adds * endpoints for every call to its paths, so only the quote can ground it.
    if (!Array.isArray(paths) || !q.includes(norm(name))) continue;
    resources.push(name);
    for (const p of paths) add({ method: "*", path: normalizePath(p) });
  }

  const fields: string[] = [];
  for (const f of strList(r.fields)) {
    const name = f.trim();
    if (!name || fields.includes(name)) continue;
    const re = new RegExp(`(?<![\\w])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w])`);
    if (grounds.some((g) => re.test(g))) fields.push(name);
  }

  const affected = endpoints.filter((e) => !replacements.some((x) => sameEndpoint(e, x)));

  let scope: string | null = str(r.scope_prefix);
  if (scope) {
    const token = scope.split("/").find((x) => x !== "");
    const escaped = token?.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    scope = token && new RegExp(`(^|[^\\w])${escaped}($|[^\\w])`).test(q) ? `/${token}/` : null;
  }

  // api_version feeds rule (c), so it must be in the grounding text: its date part or the whole token.
  let apiVersion = str(r.api_version)?.trim() ?? null;
  if (apiVersion) {
    const v = apiVersion;
    const day = /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null;
    if (!grounds.some((g) => g.includes(v) || (day !== null && g.includes(day)))) apiVersion = null;
  }

  const sunset = str(r.sunset_date);
  return {
    id: entryId(vendor.id, date, quote),
    vendor: vendor.id,
    date,
    title, // display only: never matched against code, so not grounded
    kind: KINDS.includes(r.kind as Kind) ? (r.kind as Kind) : "other",
    breaking: r.breaking === true,
    endpoints: affected,
    replacements,
    resources,
    fields,
    api_version: apiVersion,
    scope_prefix: scope,
    sunset_date: sunset && realDate(sunset) && q.includes(sunset.slice(0, 4)) ? sunset : null,
    quote,
    url,
  };
}

/** The doc with this url gives its mode; a url matching an entryLink is a links-mode entry page. */
export function modeFor(vendor: Vendor, url: string): "page" | "links" {
  const doc = vendor.docs.find((d) => d.url === url);
  if (doc) return doc.mode;
  return vendor.docs.some((d) => d.entryLink && new RegExp(d.entryLink).test(url)) ? "links" : "page";
}

export async function extractEntries(
  fc: FirecrawlLike,
  vendor: Vendor,
  url: string,
  root: string,
): Promise<{ entries: ChangeEntry[]; warning?: string }> {
  const doc = await fc.scrape(url, extractOptions(ENTRY_SCHEMA, PROMPT));
  logUsage(root, { url, kind: "extract", credits: 5 });
  const json = doc.json as { entries?: unknown } | undefined;
  if (!doc.markdown || !json || !Array.isArray(json.entries)) return { entries: [], warning: "no entries extracted" };
  const mode = modeFor(vendor, url);
  const out: ChangeEntry[] = [];
  for (const raw of json.entries) {
    const e = validateEntry(raw, doc.markdown, vendor, url, mode);
    if (e) out.push(e);
  }
  return { entries: out };
}
