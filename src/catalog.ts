import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import type { Vendor } from "./types.js";

export class CatalogError extends Error {
  constructor(file: string, message: string) {
    super(`${file}: ${message}`);
    this.name = "CatalogError";
  }
}

const BUILTIN_DIR = fileURLToPath(new URL("../vendors/", import.meta.url));

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === "string");
}

function validate(raw: unknown, file: string): Vendor {
  const fail = (msg: string): never => {
    throw new CatalogError(file, msg);
  };
  if (!isRecord(raw)) return fail("expected a mapping at top level");
  if (typeof raw.id !== "string" || !raw.id) fail("`id` must be a non-empty string");
  if (typeof raw.name !== "string" || !raw.name) fail("`name` must be a non-empty string");
  if (!Array.isArray(raw.docs) || raw.docs.length === 0) fail("`docs` must be a non-empty list");
  for (const d of raw.docs as unknown[]) {
    if (!isRecord(d) || typeof d.url !== "string") fail("each `docs` entry needs a string `url`");
    const doc = d as Record<string, unknown>;
    if (doc.mode !== "page" && doc.mode !== "links") fail("`docs[].mode` must be \"page\" or \"links\"");
    if (doc.entryLink !== undefined && typeof doc.entryLink !== "string") fail("`docs[].entryLink` must be a string");
    if (doc.linkLine !== undefined && typeof doc.linkLine !== "string") fail("`docs[].linkLine` must be a string");
  }
  if (!isStringArray(raw.hosts) || raw.hosts.length === 0) fail("`hosts` must be a non-empty list of strings");
  if (raw.sdk !== undefined) {
    const sdk = raw.sdk;
    if (!isRecord(sdk) || typeof sdk.package !== "string" || !isRecord(sdk.methods)) {
      fail("`sdk` needs a string `package` and a `methods` mapping");
    } else if (!Object.values(sdk.methods).every((m) => typeof m === "string")) {
      fail("`sdk.methods` values must be strings");
    } else if (sdk.aliases !== undefined && !isStringArray(sdk.aliases)) {
      fail("`sdk.aliases` must be a list of strings");
    }
  }
  if (raw.resources !== undefined) {
    const res = raw.resources;
    if (!isRecord(res) || !Object.values(res).every(isStringArray)) {
      fail("`resources` must map names to lists of paths");
    }
  }
  if (raw.versionPin !== undefined) {
    const vp = raw.versionPin;
    if (!isRecord(vp) || typeof vp.property !== "string" || typeof vp.header !== "string") {
      fail("`versionPin` needs string `property` and `header`");
    }
  }
  return raw as unknown as Vendor;
}

function readDir(dir: string): Vendor[] {
  if (!existsSync(dir)) return [];
  const out: Vendor[] = [];
  for (const name of readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort()) {
    const file = join(dir, name);
    let raw: unknown;
    try {
      raw = parse(readFileSync(file, "utf8"));
    } catch (e) {
      throw new CatalogError(name, `invalid YAML: ${(e as Error).message}`);
    }
    out.push(validate(raw, name));
  }
  return out;
}

/** The vendors shipped with vigia; a project's own `.vigia/vendors` is not read. */
export function loadBuiltinCatalog(): Vendor[] {
  return readDir(BUILTIN_DIR).sort((a, b) => a.id.localeCompare(b.id));
}

export function loadCatalog(projectRoot: string): Vendor[] {
  const byId = new Map<string, Vendor>();
  for (const v of readDir(BUILTIN_DIR)) byId.set(v.id, v);
  for (const v of readDir(join(projectRoot, ".vigia", "vendors"))) byId.set(v.id, v);
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
}

/** Stable across runs (R26): model titles drift, the verbatim quote does not. */
export function entryId(vendor: string, date: string, quote: string): string {
  const q = quote.replace(/[*_`~]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
  return createHash("sha256").update(`${vendor}|${date}|${q}`).digest("hex").slice(0, 8);
}
