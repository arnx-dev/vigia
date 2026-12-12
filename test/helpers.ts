import { generateKeyPairSync } from "node:crypto";
import { cpSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeStore } from "../src/store.js";
import type { Settings } from "../src/app/settings.js";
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

const pem = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }) as string;
/** Server settings for tests: everything off, a throwaway key. */
export const settings = (over: Partial<Settings> = {}): Settings => ({
  port: 0, dataDir: tmp("data"), appId: "42", privateKey: pem, webhookSecret: "s3cret", botLogin: "vigia-watch[bot]",
  firecrawlKey: null, resendKey: null, watchOn: false, mailOn: false, creditCap: 12, cadence: { "*": 1 }, watchHour: 9,
  maxRepoKb: 204800, jobSeconds: 120, mailPerDay: 3, mailTotalPerDay: 50, jobMemoryMb: 512, maxWaiting: 500, maxWaitingPerInstall: 50, creditTotal: 0, installUrl: "https://github.com/apps/vigia-watch", telegram: null, ...over,
});

