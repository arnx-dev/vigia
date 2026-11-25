import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";

export interface Config {
  vendors?: string[];
  email?: string;
}

const FILE = ".vigia/config.yaml";

export function parseConfig(text: string): Config {
  const raw = parse(text) as unknown;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error(`${FILE}: expected vendors or email`);
  const { vendors, email } = raw as { vendors?: unknown; email?: unknown };
  const out: Config = {};
  if (vendors !== undefined) {
    if (!Array.isArray(vendors) || vendors.length === 0 || !vendors.every((x) => typeof x === "string")) {
      throw new Error(`${FILE}: vendors must be a non-empty list`);
    }
    out.vendors = vendors as string[];
  }
  if (email !== undefined) {
    if (typeof email !== "string") throw new Error(`${FILE}: email must be text`);
    out.email = email;
  }
  if (out.vendors === undefined && out.email === undefined) throw new Error(`${FILE}: vendors must be a non-empty list`);
  return out;
}

export function loadConfig(root: string): Config | null {
  const file = join(root, ".vigia", "config.yaml");
  if (!existsSync(file)) return null;
  return parseConfig(readFileSync(file, "utf8"));
}
