import { describe, it, expect } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { watchOptions, extractOptions, logUsage, mapChangeTracking } from "../src/firecrawl.js";
import { FakeFirecrawl } from "./fakes/firecrawl.js";

describe("firecrawl", () => {
  it("watchOptions is fixed", () => {
    const expected = {
      formats: ["markdown", "links", { type: "changeTracking", modes: ["git-diff"], tag: "vigia" }],
      onlyMainContent: true,
    };
    expect(watchOptions()).toEqual(expected);
    expect(watchOptions()).toEqual(watchOptions());
  });
  it("extractOptions", () => {
    const schema = { type: "object" };
    expect(extractOptions(schema, "p")).toEqual({
      formats: ["markdown", { type: "json", schema, prompt: "p" }],
      onlyMainContent: true,
    });
  });
  it("logUsage appends json lines", () => {
    const root = mkdtempSync(join(tmpdir(), "vigia-"));
    logUsage(root, { url: "u1", kind: "watch", credits: 1 });
    logUsage(root, { url: "u2", kind: "extract", credits: 5 });
    const lines = readFileSync(join(root, ".vigia", "usage.jsonl"), "utf8").trim().split("\n");
    expect(lines).toHaveLength(2);
    const rec = JSON.parse(lines[1]);
    expect(rec).toMatchObject({ url: "u2", kind: "extract", credits: 5 });
    expect(new Date(rec.time).toISOString()).toBe(rec.time);
  });
  it("fake serves arrays in order and records calls", async () => {
    const f = new FakeFirecrawl({ a: [{ markdown: "1" }, { markdown: "2" }] });
    expect((await f.scrape("a", { x: 1 })).markdown).toBe("1");
    expect((await f.scrape("a", {})).markdown).toBe("2");
    expect(f.calls).toHaveLength(2);
    expect(f.calls[0]).toEqual({ url: "a", opts: { x: 1 } });
  });
});

describe("mapChangeTracking", () => {
  it("drops an unknown status and a missing diff, keeps a null previousScrapeAt", () => {
    expect(mapChangeTracking({ changeStatus: "moved", previousScrapeAt: null })).toEqual({ previousScrapeAt: null });
    expect(mapChangeTracking({ changeStatus: "changed", diff: { text: "+x" }, previousScrapeAt: "2026-11-01" })).toEqual({
      changeStatus: "changed",
      previousScrapeAt: "2026-11-01",
      diff: { text: "+x" },
    });
    expect(mapChangeTracking({ changeStatus: "same", diff: {} })).toEqual({ changeStatus: "same" });
    expect(mapChangeTracking(null)).toBeUndefined();
  });
});
