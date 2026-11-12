// Builds the demo's .vigia/changes from the test fixtures (fixture seed, not a live watch run).
// Run after `npm run build`: node scripts/seed-demo.ts <demo-dir>
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadCatalog } from "../dist/catalog.js";
import { modeFor, validateEntry } from "../dist/extract.js";
import { writeStore } from "../dist/store.js";
import type { ChangeEntry } from "../dist/types.js";

const root = process.argv[2];
if (!root) throw new Error("usage: node scripts/seed-demo.ts <demo-dir>");
const fx = (n: string) => readFileSync(join(import.meta.dirname, "..", "test", "fixtures", n), "utf8");
const catalog = loadCatalog(root);

const sources = [
  { vendor: "abacatepay", md: "abacatepay-changelog.md", json: "abacatepay-changelog.json" },
  { vendor: "stripe", md: "stripe-entry.md", json: "stripe-entry.json", url: "https://docs.stripe.com/changelog/endive/2026-10-28/removes-payment-method-types" },
];
for (const s of sources) {
  const vendor = catalog.find((v) => v.id === s.vendor)!;
  const url = (s as { url?: string }).url ?? vendor.docs[0].url;
  const md = fx(s.md);
  const raw = (JSON.parse(fx(s.json)) as { entries: unknown[] }).entries;
  const entries = raw
    .map((r) => validateEntry(r, md, vendor, url, modeFor(vendor, url)))
    .filter((e): e is ChangeEntry => e !== null);
  writeStore(root, { schema_version: 1, vendor: s.vendor, pages: {}, entries });
  console.log(`${s.vendor}: ${entries.length} entries`);
}
