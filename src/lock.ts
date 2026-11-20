import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { loadCatalog } from "./catalog.js";
import { isFailingKind } from "./match.js";
import { fieldKey, parseEndpoint, sameEndpoint } from "./paths.js";
import { readStore } from "./store.js";
import type { ChangeEntry, Vendor } from "./types.js";

export type LockRule = {
  label: string;
  /** Regex sources; a file violates when every one matches. */
  all: string[];
  /** Regex whose match gives the line. */
  lineOf: string;
  /** Version rule: a line violates only when its captured date is older than this. */
  minDate?: string;
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}/;

function esc(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&");
}

/** The text in any letter case, without regex flags (lock rules are plain sources). */
function anyCase(s: string): string {
  return [...s].map((c) => (/[a-z]/i.test(c) ? `[${c.toLowerCase()}${c.toUpperCase()}]` : esc(c))).join("");
}

function hostRe(vendor: Vendor): string {
  return `(?<![A-Za-z0-9.-])(?:${vendor.hosts.map(esc).join("|")})`;
}

const SEG_END = "(?![\\w.-])";
/** After an endpoint path: query, quote, backtick, a `${` template tail, or end of line. */
const PATH_END = "(?=[?'\"`$]|$)";
const PARAM = "(?:\\$\\{[^}]*\\}|[^/'\"`?\\s]+)";

/** Escapes literal path parts; each `{}` becomes a parameter pattern. */
function pathRe(path: string): string {
  return path.split("{}").map(esc).join(PARAM);
}

function sdkChain(chain: string): string {
  return "\\." + chain.split(".").map(esc).join("\\.") + "\\s*\\(";
}

export function lockRules(entry: ChangeEntry, vendor: Vendor): LockRule[] {
  if (!isFailingKind(entry)) return [];
  const rules: LockRule[] = [];
  const fields = entry.fields ?? [];
  const fieldRe = fields.length > 0 ? [`(?<![\\w$])["']?(?:${[...new Set(fields.map(fieldKey))].map(esc).join("|")})["']?\\s*:`] : [];
  const host = hostRe(vendor);

  for (const ep of entry.endpoints) {
    const segs = ep.path.split("/").filter(Boolean);
    if (segs.length === 0) continue;
    const prefix = `${host}/${pathRe(segs[0])}${SEG_END}`;
    const label = `${ep.method} ${ep.path}`;
    if (segs.length === 1) {
      const only = `${host}/${pathRe(segs[0])}${PATH_END}`;
      rules.push({ label, all: [only, ...fieldRe], lineOf: only });
      continue;
    }
    const tail = `(?:/${pathRe(segs[0])}|\\})/${segs.slice(1).map(pathRe).join("/")}${PATH_END}`;
    rules.push({ label, all: [prefix, tail, ...fieldRe], lineOf: tail });
  }

  if (entry.scope_prefix) {
    const p = entry.scope_prefix.replace(/\/+$/, "");
    if (p && (entry.kind === "sunset" || entry.kind === "deprecated" || entry.kind === "removed")) {
      const re = `${host}${pathRe(p)}${SEG_END}`;
      rules.push({ label: `uses ${entry.scope_prefix}`, all: [re], lineOf: re });
    }
  }

  // Webhook events: a handler naming the event, in a file that names the vendor.
  for (const ev of entry.events ?? []) {
    const name = ev.endsWith(".*") ? `${esc(ev.slice(0, -1))}[\\w.]+` : esc(ev);
    const re = `['"\`]${name}['"\`]`;
    rules.push({ label: `handles ${ev}`, all: [anyCase(vendor.id), re], lineOf: re });
  }

  for (const [chain, ep] of Object.entries(vendor.sdk?.methods ?? {})) {
    const target = parseEndpoint(ep);
    if (!target) continue;
    if (entry.endpoints.some((e) => sameEndpoint(e, target))) {
      const re = sdkChain(chain);
      rules.push({ label: `${chain}()`, all: [re, ...fieldRe], lineOf: re });
    }
  }

  return rules;
}

/**
 * The API version pin rule, written only by `vigia lock <id> --version` (R24): a file fails when it
 * imports or requires the vendor SDK and pins an older version on one line.
 */
export function versionRules(entry: ChangeEntry, vendor: Vendor): LockRule[] {
  if (!vendor.versionPin || !vendor.sdk || !entry.breaking || !entry.api_version || !DATE_RE.test(entry.api_version)) return [];
  const pkg = esc(vendor.sdk.package);
  const imp = `(?:\\bfrom|\\brequire\\s*\\(|\\bimport\\s*\\(?)\\s*['"]${pkg}['"]`;
  const pin = `(?<![\\w$])["']?${esc(vendor.versionPin.property)}["']?[ \\t]*:[ \\t]*['"](\\d{4}-\\d{2}-\\d{2})`;
  const min = entry.api_version.slice(0, 10);
  return [{ label: `${vendor.versionPin.property} older than ${min}`, all: [imp, pin], lineOf: pin, minDate: min }];
}

type Runner = "vitest" | "jest" | "node";

/** vitest if listed, else jest if listed, else node:test. */
function runnerFor(pkgFile: string): Runner {
  if (!existsSync(pkgFile)) return "node";
  try {
    const pkg = JSON.parse(readFileSync(pkgFile, "utf8")) as Record<string, Record<string, string> | undefined>;
    const has = (n: string) => Boolean(pkg.dependencies?.[n] || pkg.devDependencies?.[n]);
    return has("vitest") ? "vitest" : has("jest") ? "jest" : "node";
  } catch {
    return "node";
  }
}

function render(entry: ChangeEntry, rules: LockRule[], runner: Runner): string {
  // jest: globals, CommonJS requires (jest runs .ts as CommonJS unless set up for ESM).
  const head = {
    vitest: ['import { test, expect } from "vitest";', 'import { readdirSync, readFileSync } from "node:fs";', 'import { join, relative, sep } from "node:path";'],
    node: ['import { test } from "node:test";', 'import assert from "node:assert/strict";', 'import { readdirSync, readFileSync } from "node:fs";', 'import { join, relative, sep } from "node:path";'],
    jest: ['const { readdirSync, readFileSync } = require("node:fs");', 'const { join, relative, sep } = require("node:path");'],
  }[runner];
  const fail = {
    vitest: "expect(hits.length, msg).toBe(0);",
    node: "assert.equal(hits.length, 0, msg);",
    jest: 'expect(msg).toBe("");',
  }[runner];
  const info = { title: entry.title, date: entry.date, quote: entry.quote, url: entry.url };
  return [
    `// Written by vigia lock. Fails while the code still uses what this change affects.`,
    `// @ts-nocheck`,
    ...head,
    ``,
    `const ENTRY = ${JSON.stringify(info, null, 2)};`,
    `const RULES = ${JSON.stringify(rules, null, 2)};`,
    `const SKIP = new Set([".arnx", ".vigia", "node_modules", "dist", ".git"]);`,
    `const EXT = /\\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts)$/;`,
    `const root = process.cwd();`,
    ``,
    `function walk(dir, out) {`,
    `  for (const e of readdirSync(dir, { withFileTypes: true })) {`,
    `    const p = join(dir, e.name);`,
    `    if (e.isDirectory()) {`,
    `      if (SKIP.has(e.name)) continue;`,
    `      const rel = relative(root, p).split(sep).join("/");`,
    `      if (rel === "tests/arnx" || rel.endsWith("/tests/arnx")) continue;`,
    `      walk(p, out);`,
    `    } else if (e.isFile() && EXT.test(e.name)) out.push(p);`,
    `  }`,
    `  return out;`,
    `}`,
    ``,
    `function scan() {`,
    `  const hits = new Set();`,
    `  for (const file of walk(root, [])) {`,
    `    let text;`,
    `    try { text = readFileSync(file, "utf8"); } catch { continue; }`,
    `    const rel = relative(root, file).split(sep).join("/");`,
    `    for (const rule of RULES) {`,
    `      if (!rule.all.every((s) => new RegExp(s, "m").test(text))) continue;`,
    `      const re = new RegExp(rule.lineOf);`,
    `      let seen = false;`,
    `      text.split("\\n").forEach((line, i) => {`,
    `        const m = re.exec(line);`,
    `        if (!m) return;`,
    `        seen = true;`,
    `        if (rule.minDate && !(m[1] < rule.minDate)) return;`,
    `        hits.add(rel + ":" + (i + 1) + "  " + rule.label);`,
    `      });`,
    `      if (!seen) {`,
    `        const last = new RegExp(rule.all[rule.all.length - 1], "m").exec(text);`,
    `        const line = text.slice(0, last.index).split("\\n").length;`,
    `        hits.add(rel + ":" + line + "  " + rule.label);`,
    `      }`,
    `    }`,
    `  }`,
    `  return [...hits];`,
    `}`,
    ``,
    `test(ENTRY.title, () => {`,
    `  const hits = scan();`,
    `  const msg = hits.length ? hits.join("\\n") + "\\n" + ENTRY.quote + "\\n(" + ENTRY.date + ") " + ENTRY.url : "";`,
    `  ${fail}`,
    `});`,
    ``,
  ].join("\n");
}

export function writeLock(root: string, entryId: string, opts: { workdir: string; version?: boolean }): string {
  const dir = join(root, ".vigia", "changes");
  let entry: ChangeEntry | undefined;
  if (existsSync(dir)) {
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".json")).sort()) {
      entry = readStore(root, f.slice(0, -".json".length)).entries.find((e) => e.id === entryId);
      if (entry) break;
    }
  }
  if (!entry) throw new Error(`unknown entry: ${entryId}`);
  const vendor = loadCatalog(root).find((v) => v.id === entry!.vendor);
  if (!vendor) throw new Error(`unknown vendor: ${entry.vendor}`);
  const pins = versionRules(entry, vendor);
  const rules = opts.version ? pins : lockRules(entry, vendor);
  if (rules.length === 0) {
    if (opts.version) throw new Error(`no API version pin to lock for ${entryId}`);
    throw new Error(`nothing to lock for ${entryId}${pins.length > 0 ? " (use --version for the API version pin)" : ""}`);
  }

  const wd = relative(root, resolve(root, opts.workdir));
  if (wd.startsWith("..") || isAbsolute(wd)) throw new Error(`workdir outside project: ${opts.workdir}`);

  const name = `vigia-${vendor.id}-${entry.id}${opts.version ? "-version" : ""}.test.ts`;
  const file = join(root, ".arnx", "tests", opts.workdir, "tests", "arnx", name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, render(entry, rules, runnerFor(join(root, opts.workdir, "package.json"))));
  return relative(root, file);
}
