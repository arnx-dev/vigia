import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";

export function loadConfig(root: string): { vendors: string[] } | null {
  const file = join(root, ".vigia", "config.yaml");
  if (!existsSync(file)) return null;
  const raw = parse(readFileSync(file, "utf8")) as { vendors?: unknown } | null;
  const v = raw?.vendors;
  if (!Array.isArray(v) || v.length === 0 || !v.every((x) => typeof x === "string")) {
    throw new Error(".vigia/config.yaml: vendors must be a non-empty list");
  }
  return { vendors: v as string[] };
}
