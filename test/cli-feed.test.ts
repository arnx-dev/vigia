import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { loadBuiltinCatalog } from "../src/catalog.js";
import { main } from "../src/cli.js";
import { buildFeed } from "../src/feed.js";
import { writeStore } from "../src/store.js";
import { NOW, bareProject, changesDir, tmp } from "./helpers.js";

const feedText = (stale: string | null = null) =>
  JSON.stringify(buildFeed(changesDir(), loadBuiltinCatalog(), "2026-11-08T09:00:00.000Z", stale));
const serve = (text: string) => {
  let calls = 0;
  const f = (async () => {
    calls++;
    return new Response(text, { status: 200 });
  }) as unknown as typeof fetch;
  return { f, calls: () => calls };
};
const down = (async () => {
  throw new Error("offline");
}) as unknown as typeof fetch;

async function run(argv: string[], cwd: string, fetchFn: typeof fetch, cache = tmp("cache")) {
  const lines: string[] = [];
  const code = await main(argv, { XDG_CACHE_HOME: cache }, { cwd, now: NOW, out: (s) => lines.push(s), fetch: fetchFn });
  return { code, text: lines.join("\n"), cache };
}

describe("plain vigia", () => {
  it("checks the project against the feed and writes nothing into it", async () => {
    const p = bareProject();
    const r = await run([], p, serve(feedText()).f);
    expect(r.code).toBe(1);
    expect(r.text).toContain("✗ src/pay.ts:");
    expect(r.text).not.toContain("last updated");
    expect(existsSync(join(p, ".vigia"))).toBe(false);
  });

  it("works the same as vigia scan, flags included", async () => {
    const p = bareProject();
    expect((await run(["scan"], p, serve(feedText()).f)).code).toBe(1);
    const j = await run(["--json"], p, serve(feedText()).f);
    expect(j.code).toBe(1);
    expect(JSON.parse(j.text).findings.length).toBeGreaterThan(0);
  });

  it("uses the saved copy and says its age when the feed cannot be reached", async () => {
    const p = bareProject();
    const first = await run([], p, serve(feedText()).f);
    const r = await run([], p, down, first.cache);
    expect(r.code).toBe(1);
    expect(r.text).toContain("changes last updated 15 hours ago (feed unreachable)");
  });

  it("stops with 2 when there is no feed and no saved copy", async () => {
    const r = await run([], bareProject(), down);
    expect(r.code).toBe(2);
    expect(r.text).toContain("feed unreachable and no saved copy");
    expect(r.text).not.toContain("✓");
  });

  it("passes on the feed's own warning", async () => {
    const r = await run([], bareProject(), serve(feedText("credit cap reached")).f);
    expect(r.text).toContain("note: credit cap reached");
  });

  it("never downloads when the project keeps its own changes", async () => {
    const p = bareProject();
    writeStore(p, { schema_version: 1, vendor: "abacatepay", pages: {}, entries: [] });
    const s = serve(feedText());
    const r = await run([], p, s.f);
    expect(s.calls()).toBe(0);
    expect(r.code).toBe(0);
  });

  it("still refuses an unknown command", async () => {
    const r = await run(["nonsense"], bareProject(), down);
    expect(r.code).toBe(2);
    expect(r.text).toContain("usage: vigia [scan|watch|pr|issues|email|report|lock|revalidate|init] [options]");
  });
});
