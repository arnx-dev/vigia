import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { dailyRun, nextRun } from "../src/app/daily.js";
import { clearTokens } from "../src/app/auth.js";
import type { Job } from "../src/app/jobs.js";
import { readWatchState, writeWatchState } from "../src/budget.js";
import { loadBuiltinCatalog } from "../src/catalog.js";
import { parseFeed } from "../src/feed.js";
import type { ScrapeDoc } from "../src/firecrawl.js";
import { FakeFirecrawl } from "./fakes/firecrawl.js";
import { writeStore } from "../src/store.js";
import { entry, settings } from "./helpers.js";

const NOW = new Date("2026-11-25T09:00:00Z");
const fx = (n: string) => readFileSync(join(import.meta.dirname, "fixtures", n), "utf8");
const PAGE = "https://docs.abacatepay.com/pages/changelog";
const doc = (changeStatus: "new" | "same"): ScrapeDoc => ({
  markdown: fx("abacatepay-changelog.md"),
  json: JSON.parse(fx("abacatepay-changelog.json")),
  changeTracking: { changeStatus },
});

/** GitHub with two installations: 1 has o/a and o/b, 2 has p/c. */
const gh = (async (url: string) => {
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
  if (url.includes("/app/installations?")) return json([{ id: 1 }, { id: 2 }]);
  const m = /installations\/(\d+)\/access_tokens/.exec(url);
  if (m) return json({ token: `tok${m[1]}`, expires_at: "2099-01-01T00:00:00Z" }, 201);
  if (url.includes("/installation/repositories")) return json({ repositories: [{ full_name: "o/a" }, { full_name: "o/b" }] });
  throw new Error(`unexpected request: ${url}`);
}) as unknown as typeof fetch;

/** Every vendor but AbacatePay was watched a moment ago, so only AbacatePay is due. */
function onlyAbacateDue(dataDir: string) {
  const last: Record<string, string> = {};
  for (const v of loadBuiltinCatalog()) if (v.id !== "abacatepay") last[v.id] = NOW.toISOString();
  writeWatchState(dataDir, { last, spent: 0 });
}

async function run(over: Parameters<typeof settings>[0], fc: FakeFirecrawl | null, prep = onlyAbacateDue) {
  clearTokens();
  const s = settings({ watchOn: true, firecrawlKey: "k", ...over });
  prep(s.dataDir);
  const pushed: Job[] = [];
  const logs: string[] = [];
  const r = await dailyRun({ s, fc, now: NOW, push: (j) => pushed.push(j), fetch: gh, log: (l) => logs.push(l) });
  return { r, s, pushed, logs };
}

describe("daily run", () => {
  it("does not call Firecrawl when the watch is off, and says so in the feed", async () => {
    const fc = new FakeFirecrawl({});
    const { r, s, pushed } = await run({ watchOn: false }, fc);
    expect(fc.calls).toEqual([]);
    expect(r.feed.stale).toBe("watch is off");
    expect(pushed).toEqual([]);
    expect(parseFeed(readFileSync(join(s.dataDir, "changes.json"), "utf8")).stale).toBe("watch is off");
  });

  it("stores new changes, publishes them and rescans every installed repository", async () => {
    const { r, s, pushed, logs } = await run({}, new FakeFirecrawl({ [PAGE]: doc("new") }));
    expect(r.newEntries).toBeGreaterThan(0);
    expect(r.credits).toBe(6);
    expect(r.feed.stale).toBeNull();
    expect(r.feed.updated).toBe(NOW.toISOString());
    expect(r.feed.vendors.abacatepay.length).toBe(r.newEntries);
    expect(pushed).toEqual([
      { kind: "repo", inst: 1, repo: "o/a" },
      { kind: "repo", inst: 1, repo: "o/b" },
      { kind: "repo", inst: 2, repo: "o/a" },
      { kind: "repo", inst: 2, repo: "o/b" },
    ]);
    expect(readWatchState(s.dataDir).last.abacatepay).toBe(NOW.toISOString());
    expect(logs.join("\n")).toContain("watched abacatepay");
    expect(logs.join("\n")).toContain("6 credits");
  });

  it("rescans nothing when the page has not changed", async () => {
    const first = await run({}, new FakeFirecrawl({ [PAGE]: doc("new") }));
    const again = await run({ dataDir: first.s.dataDir }, new FakeFirecrawl({ [PAGE]: doc("same") }), (d) => {
      const st = readWatchState(d);
      st.last.abacatepay = "2026-11-23T09:00:00.000Z";
      writeWatchState(d, st);
    });
    expect(again.r.credits).toBe(1);
    expect(again.r.newEntries).toBe(0);
    expect(again.pushed).toEqual([]);
  });

  it("stops at the credit cap, says so, and watches that vendor again next time", async () => {
    // Something is already stored, as on a seeded server; with nothing stored the feed says that instead.
    const { r, s } = await run({ creditCap: 1 }, new FakeFirecrawl({ [PAGE]: doc("new") }), (d) => {
      onlyAbacateDue(d);
      writeStore(d, { schema_version: 1, vendor: "stripe", pages: {}, entries: [{ ...entry, vendor: "stripe" }] });
    });
    expect(r.credits).toBe(1);
    expect(r.feed.stale).toBe("credit cap reached");
    expect(readWatchState(s.dataDir).last.abacatepay).toBeUndefined();
  });

  it("keeps the feed and goes on when asking GitHub for the installed repositories fails", async () => {
    clearTokens();
    const s = settings({ watchOn: true, firecrawlKey: "k" });
    onlyAbacateDue(s.dataDir);
    const logs: string[] = [];
    const broken = (async () => new Response("no", { status: 500 })) as unknown as typeof fetch;
    const r = await dailyRun({ s, fc: new FakeFirecrawl({ [PAGE]: doc("new") }), now: NOW, push: () => {}, fetch: broken, log: (l) => logs.push(l) });
    expect(r.newEntries).toBeGreaterThan(0);
    expect(existsSync(join(s.dataDir, "changes.json"))).toBe(true);
    expect(logs.join("\n")).toContain("could not list installed repositories");
  });
});

describe("nextRun", () => {
  it("is the next time the clock shows the hour, in UTC", () => {
    expect(nextRun(new Date("2026-11-25T08:59:00Z"), 9).toISOString()).toBe("2026-11-25T09:00:00.000Z");
    expect(nextRun(new Date("2026-11-25T09:00:00Z"), 9).toISOString()).toBe("2026-11-26T09:00:00.000Z");
    expect(nextRun(new Date("2026-11-25T23:30:00Z"), 0).toISOString()).toBe("2026-11-26T00:00:00.000Z");
  });
});
