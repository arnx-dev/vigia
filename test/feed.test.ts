import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadBuiltinCatalog } from "../src/catalog.js";
import { buildFeed, cacheDir, feedUrl, fetchFeed, parseFeed, writeFeedStores, FEED_URL } from "../src/feed.js";
import { readStore } from "../src/store.js";
import { NOW, changesDir, entry, tmp } from "./helpers.js";

const feed = () => buildFeed(changesDir(), loadBuiltinCatalog(), "2026-11-08T09:00:00.000Z", null);
const ok = (text: string) => (async () => new Response(text, { status: 200 })) as unknown as typeof fetch;
const down = (async () => {
  throw new Error("offline");
}) as unknown as typeof fetch;

describe("feed", () => {
  it("round-trips the stored entries of every vendor", () => {
    const f = parseFeed(JSON.stringify(feed()));
    expect(Object.keys(f.vendors)).toContain("stripe");
    const dir = tmp("out");
    writeFeedStores(f, dir);
    expect(readStore(dir, "abacatepay").entries).toEqual(readStore(changesDir(), "abacatepay").entries);
    expect(f.updated).toBe("2026-11-08T09:00:00.000Z");
    expect(f.stale).toBeNull();
  });

  it("refuses text that is not a feed", () => {
    expect(() => parseFeed("{}")).toThrow();
    expect(() => parseFeed("<html>")).toThrow();
    expect(() => parseFeed(JSON.stringify({ ...feed(), vendors: { stripe: [{}] } }))).toThrow();
    expect(() => parseFeed(JSON.stringify({ ...feed(), vendors: { "../x": [] } }))).toThrow();
  });

  it("saves a downloaded feed and writes its stores", async () => {
    const dir = tmp("cache");
    const r = await fetchFeed("http://feed", dir, NOW, ok(JSON.stringify(feed())));
    expect(r.fromCache).toBe(false);
    expect(r.ageHours).toBe(15);
    expect(readStore(dir, "abacatepay").entries[0].id).toBe(entry.id);
    expect(existsSync(join(dir, "changes.json"))).toBe(true);
  });

  it("uses the saved copy when the feed cannot be reached", async () => {
    const dir = tmp("cache");
    await fetchFeed("http://feed", dir, NOW, ok(JSON.stringify(feed())));
    const r = await fetchFeed("http://feed", dir, new Date("2026-11-10T09:00:00Z"), down);
    expect(r.fromCache).toBe(true);
    expect(r.ageHours).toBe(48);
    expect(r.feed.vendors.abacatepay).toHaveLength(1);
  });

  it("keeps the saved copy when the answer is not a feed", async () => {
    const dir = tmp("cache");
    await fetchFeed("http://feed", dir, NOW, ok(JSON.stringify(feed())));
    const before = readFileSync(join(dir, "changes.json"), "utf8");
    const r = await fetchFeed("http://feed", dir, NOW, ok("{}"));
    expect(r.fromCache).toBe(true);
    expect(readFileSync(join(dir, "changes.json"), "utf8")).toBe(before);
    const r2 = await fetchFeed("http://feed", dir, NOW, (async () => new Response("no", { status: 502 })) as unknown as typeof fetch);
    expect(r2.fromCache).toBe(true);
  });

  it("fails when there is no feed and no saved copy", async () => {
    await expect(fetchFeed("http://feed", tmp("cache"), NOW, down)).rejects.toThrow("feed unreachable and no saved copy");
    const dir = tmp("cache");
    writeFileSync(join(dir, "changes.json"), "broken");
    await expect(fetchFeed("http://feed", dir, NOW, down)).rejects.toThrow("feed unreachable and no saved copy");
  });

  it("takes the address and the cache directory from the environment", () => {
    expect(feedUrl({})).toBe(FEED_URL);
    expect(feedUrl({ VIGIA_FEED_URL: "http://x" })).toBe("http://x");
    expect(cacheDir({ XDG_CACHE_HOME: "/c" })).toBe("/c/vigia");
    expect(cacheDir({ HOME: "/h" })).toBe("/h/.cache/vigia");
  });
});
