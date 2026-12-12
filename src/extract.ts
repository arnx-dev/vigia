import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { entryId } from "./catalog.js";
import { extractOptions, logUsage, type FirecrawlLike } from "./firecrawl.js";
import { normalizePath, parseEndpoint, sameEndpoint } from "./paths.js";
import type { ChangeEntry, Endpoint, Kind, Vendor } from "./types.js";

export const PROMPT =
  "List every dated change entry on this page. Copy the quote verbatim from the page. Only list endpoints written on the page as METHOD /path; never infer a path. Dates as YYYY-MM-DD. In endpoints list only the endpoints that are deprecated, removed, changed or sunset; list their new replacements in replacements. The quote must include every endpoint and resource you list. In resources list the API objects the change concerns, named as the page names them (for example Checkout.Session). In fields list the parameter or field names the change concerns, copied as written. When a whole API version is deprecated or shut down, give its path prefix in scope_prefix (for example /v1/) and list in exceptions every endpoint path the page says is not affected or not part of the change. In events list the webhook event types the change concerns, copied as written (for example charge.dispute.created).";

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
          events: { type: "array", items: { type: "string" } },
          exceptions: { type: "array", items: { type: "string" } },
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
  // Vendor pages come as markdown: a model quotes the visible text, so links
  // are reduced to their text and markdown escapes are undone before comparing.
  // Escapes first: a page served as markdown comes back with its own syntax escaped (`\[text\](url)`).
  return s
    .replace(/\\([_*`[\]()#~.>+-])/g, "$1")
    .replace(/!?\[([^\]]*)\]\((?:[^()\s]|\([^()\s]*\))*(?:\s+"[^"]*")?\)/g, "$1")
    .replace(/[*`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const MONTHS: string[][] = [
  ["january", "jan", "janeiro"], ["february", "feb", "fevereiro", "fev"], ["march", "mar", "março", "marco"],
  ["april", "apr", "abril", "abr"], ["may", "maio", "mai"], ["june", "jun", "junho"], ["july", "jul", "julho"],
  ["august", "aug", "agosto", "ago"], ["september", "sept", "sep", "setembro", "set"], ["october", "oct", "outubro", "out"],
  ["november", "nov", "novembro"], ["december", "dec", "dezembro", "dez"],
];

/**
 * `date` when the page writes that day (ISO, `Aug 25`, `25 August`, `27 de Nov`, `25/08/2026`), the
 * first of its month when the page writes only `August 2026` / `agosto de 2026`, else `date` unchanged.
 */
function dayOnPage(date: string, page: string): string {
  const [y, m, d] = date.split("-");
  const text = page.toLowerCase();
  if (text.includes(date)) return date;
  const names = `(?:${MONTHS[Number(m) - 1].join("|")})`;
  const dd = `0?${Number(d)}(?:st|nd|rd|th|º)?`;
  const written = [
    `(?<![\\w])${names}\\.? ${dd}(?!\\d)`,
    `(?<![\\w\\d])${dd} (?:de )?${names}(?![\\w])`,
    `(?<![\\d/])0?${Number(d)}/0?${Number(m)}/${y}(?!\\d)`,
  ];
  if (written.some((re) => new RegExp(re).test(text))) return date;
  return new RegExp(`(?<![\\w])${names}\\.?,? (?:de )?${y}(?!\\d)`).test(text) ? `${y}-${m}-01` : date;
}

// Words that say a whole version goes away (English and Portuguese vendor pages).
const SHUTDOWN_RE =
  /shuts?\s+down|shutting\s+down|shutdown|sunset|deprecat|retir(e|ed|es|ing)\b|end[- ]of[- ]life|no longer (be )?(supported|available|work)|stops?\s+working|discontinu|decommission|turned off|descontinu|desativ|encerr|deixar[áa] de funcionar|continuar[áa] funcionando até/i;

/**
 * The path prefix of a whole API version that goes away, or null. A scope flags every call under
 * the prefix, so it needs all of: a version token (`v1`), a kind that takes something away, the
 * token written in the quote as the version itself (not only as the start of one path), and
 * shutdown wording or a sunset date in the quote.
 */
function versionScope(candidate: string | null, kind: unknown, quote: string, sunset: string | null): string | null {
  if (!candidate || !(kind === "sunset" || kind === "deprecated" || kind === "removed")) return null;
  const token = candidate.split("/").find((x) => x.trim() !== "")?.trim();
  if (!token || !/^v\d+$/i.test(token)) return null;
  // `v1` alone, `v1 API`, `/v1/ endpoints`: not inside a word and not followed by `/segment`.
  const asVersion = new RegExp(`(?<![\\w-])/?${token}(?![\\w-])(?!/[\\w{:-])`, "i");
  if (!asVersion.test(quote)) return null;
  if (!sunset && !SHUTDOWN_RE.test(quote)) return null;
  return `/${token.toLowerCase()}/`;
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
  // A quote may join sentences from several paragraphs; then each sentence must be on the page.
  const sentences = (t: string) => norm(t).split(/(?<=[.!?:;])\s+/).filter((x) => x !== "");
  const quoted = (t: string) => inPage(t) || (sentences(t).length > 1 && sentences(t).every(inPage));
  if (!quote || !title || !quoted(quote)) return null;
  const q = norm(quote);
  if (q.length < 15 || q.split(" ").length < 3) return null;
  // An entry page's URL that holds a real day (`/changelog/basil/2025-03-31/...`) is that entry's
  // release day; the model's own date there was wrong for 6 of 66 Stripe entries (all 2023).
  const urlDay = mode === "links" ? /(?<!\d)\d{4}-\d{2}-\d{2}(?!\d)/.exec(url)?.[0] : undefined;
  const modelDay = typeof r.date === "string" && realDate(r.date) ? r.date : null;
  const day = urlDay && realDate(urlDay) ? urlDay : modelDay;
  if (!day) return null;
  // A page that dates its changes only by month gets a made-up day from the model, a different one
  // on each read; the first of the month keeps the entry the same across reads.
  const date = mode === "page" ? dayOnPage(day, page) : day;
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

  // An entry that names its endpoints is about those; an object name then adds nothing but noise.
  const explicit = endpoints.length > 0;
  const resources: string[] = [];
  for (const name of strList(r.resources)) {
    if (!Object.hasOwn(vendor.resources ?? {}, name)) continue;
    const paths = vendor.resources![name];
    // R23: a resource adds * endpoints for every call to its paths, so only the quote can ground it.
    // An object name (`Checkout.Session`, `PaymentIntent`) on a one-entry page is as exact: the page's
    // own list of changed objects writes it that way.
    const objectName = /^[A-Z][A-Za-z0-9]*(\.[A-Z][A-Za-z0-9]*)*$/.test(name) && /[a-z0-9.][A-Z]/.test(name);
    const onPage = mode === "links" && objectName && new RegExp(`(?<![\\w.])${name.replace(/\./g, "\\.")}(?![\\w.]|\\.\\w)`).test(page);
    if (!Array.isArray(paths) || !(q.includes(norm(name)) || onPage)) continue;
    resources.push(name);
    if (!explicit) for (const p of paths) add({ method: "*", path: normalizePath(p) });
  }

  const fields: string[] = [];
  for (const f of strList(r.fields)) {
    const name = f.trim();
    if (!name || fields.includes(name)) continue;
    const re = new RegExp(`(?<![\\w])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w])`);
    if (grounds.some((g) => re.test(g))) fields.push(name);
  }

  // Event names feed the webhook rule, so each must be written in the grounding text.
  const events: string[] = [];
  for (const raw of strList(r.events)) {
    const name = raw.trim();
    if (!/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*(\.\*)?$/.test(name) || !name.includes(".") || events.includes(name)) continue;
    // The page text is compared with `*` removed, so a family `a.b.*` is looked up as `a.b.`.
    const wild = name.endsWith(".*");
    const needle = (wild ? name.slice(0, -1) : name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(?<![\\w.])${needle}${wild ? "(?!\\w)" : "(?!\\w|\\.\\w)"}`);
    if (grounds.some((g) => re.test(g))) events.push(name);
  }

  // Paths the page excludes from a scope-wide change; each must be written on the page.
  // The whole page counts here: an exception only ever removes findings.
  const exceptions: string[] = [];
  for (const s of strList(r.exceptions)) {
    const pathText = norm(s.trim().split(/\s+/).pop() ?? "");
    if (!pathText.startsWith("/") || tokenHits(page, pathText).length === 0) continue;
    const p = normalizePath(pathText);
    if (!exceptions.includes(p)) exceptions.push(p);
  }

  const affected = endpoints.filter((e) => !replacements.some((x) => sameEndpoint(e, x)));

  // api_version feeds rule (c), so it must be in the grounding text: its date part or the whole token.
  let apiVersion = str(r.api_version)?.trim() ?? null;
  if (apiVersion) {
    const v = apiVersion;
    const day = /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null;
    if (!grounds.some((g) => g.includes(v) || (day !== null && g.includes(day)))) apiVersion = null;
  }

  const sunsetRaw = str(r.sunset_date);
  const sunset = sunsetRaw && realDate(sunsetRaw) && q.includes(sunsetRaw.slice(0, 4)) ? sunsetRaw : null;
  // A shutdown of "v1" may come back named only as the version (`v1`, `/v1/`) in api_version.
  const scope = versionScope(str(r.scope_prefix), r.kind, q, sunset) ?? versionScope(str(r.api_version), r.kind, q, sunset);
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
    events,
    api_version: apiVersion,
    scope_prefix: scope,
    exceptions,
    sunset_date: sunset,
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
  saveRaw(root, vendor.id, { url, markdown: doc.markdown, json: doc.json });
  return validateRaw(vendor, url, doc.markdown, doc.json);
}

function validateRaw(vendor: Vendor, url: string, markdown: string | undefined, raw: unknown): { entries: ChangeEntry[]; warning?: string } {
  const json = raw as { entries?: unknown } | undefined;
  if (!markdown || !json || !Array.isArray(json.entries)) return { entries: [], warning: "no entries extracted" };
  const mode = modeFor(vendor, url);
  const out: ChangeEntry[] = [];
  for (const item of json.entries) {
    const e = validateEntry(item, markdown, vendor, url, mode);
    if (e) out.push(e);
  }
  return { entries: out };
}

interface RawPage {
  url: string;
  markdown?: string;
  json?: unknown;
}

function cacheDir(root: string, vendor: string): string {
  return join(root, ".vigia", "cache", vendor);
}

/** Keeps what the service returned, so the checks can be run again without paying for the page. */
function saveRaw(root: string, vendor: string, page: RawPage): void {
  const dir = cacheDir(root, vendor);
  mkdirSync(dir, { recursive: true });
  const name = createHash("sha256").update(page.url).digest("hex").slice(0, 16);
  writeFileSync(join(dir, `${name}.json`), JSON.stringify(page, null, 1) + "\n");
}

/** Entries from the pages kept by earlier extractions, checked with the current rules. No network. */
export function cachedEntries(root: string, vendor: Vendor): { url: string; entries: ChangeEntry[] }[] {
  const dir = cacheDir(root, vendor.id);
  if (!existsSync(dir)) return [];
  const out: { url: string; entries: ChangeEntry[] }[] = [];
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".json")).sort()) {
    const page = JSON.parse(readFileSync(join(dir, f), "utf8")) as RawPage;
    if (typeof page.url !== "string") continue;
    out.push({ url: page.url, entries: validateRaw(vendor, page.url, page.markdown, page.json).entries });
  }
  return out;
}
