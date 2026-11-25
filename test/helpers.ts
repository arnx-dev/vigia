import { cpSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeStore } from "../src/store.js";
import type { ChangeEntry } from "../src/types.js";

export const NOW = new Date("2026-11-09T00:00:00Z");

export const entry: ChangeEntry = {
  id: "1a2b3c4d",
  vendor: "abacatepay",
  date: "2026-09-23",
  title: "Checkout moved",
  kind: "changed",
  breaking: true,
  endpoints: [{ method: "GET", path: "/v2/checkouts/get" }],
  replacements: [],
  fields: [],
  events: [],
  exceptions: [],
  resources: [],
  api_version: null,
  scope_prefix: null,
  sunset_date: null,
  quote: "Ação necessária: GET /v2/checkouts/get passa a ser GET /v2/subscriptions/checkouts/get.",
  url: "https://docs.abacatepay.com/pages/changelog",
};

export const tmp = (name: string) => mkdtempSync(join(tmpdir(), `vigia-${name}-`));

/** A copy of the fixture app, which calls AbacatePay; no `.vigia` directory. */
export function bareProject(): string {
  const root = tmp("proj");
  cpSync(join(import.meta.dirname, "fixtures", "app"), root, { recursive: true });
  return root;
}

/** A directory holding `.vigia/changes` with the AbacatePay entry. */
export function changesDir(entries: ChangeEntry[] = [entry]): string {
  const dir = tmp("changes");
  writeStore(dir, { schema_version: 1, vendor: "abacatepay", pages: {}, entries });
  return dir;
}
