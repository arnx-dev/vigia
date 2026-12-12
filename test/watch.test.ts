import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { watch } from "../src/watch.js";
import { readStore, writeStore, storePath } from "../src/store.js";
import { watchOptions, type ScrapeDoc } from "../src/firecrawl.js";
import { FakeFirecrawl } from "./fakes/firecrawl.js";
import type { Vendor } from "../src/types.js";

const fx = (n: string) => readFileSync(join(import.meta.dirname, "fixtures", n), "utf8");
const A = "https://docs.example/changelog";
const S = "https://docs.example/changelog-index";
const S1 = "https://docs.example/changelog/endive/2026-10-28/removes-payment-method-types";
const S2 = "https://docs.example/changelog/empty";

const abacate: Vendor = { id: "abacatepay", name: "AbacatePay", docs: [{ url: A, mode: "page" }], hosts: ["a"] };
const stripe: Vendor = {
  id: "stripe",
  name: "Stripe",
  docs: [{ url: S, mode: "links", entryLink: "^https://docs\\.example/changelog/" }],
  hosts: ["s"],
  resources: { "Checkout Sessions": ["/v1/checkout/sessions"] },
};

const ct = (changeStatus: "new" | "same" | "changed" | "removed") => ({ changeTracking: { changeStatus } });
const abDoc = (s: "new" | "same" | "changed" | "removed"): ScrapeDoc => ({
  markdown: fx("abacatepay-changelog.md"),
  json: JSON.parse(fx("abacatepay-changelog.json")),
  ...ct(s),
});
const entryDoc: ScrapeDoc = { markdown: fx("stripe-entry.md"), json: JSON.parse(fx("stripe-entry.json")) };
const index = (status: "new" | "same" | "changed"): ScrapeDoc => ({
  markdown: fx("stripe-changelog.md"),
  links: [S1, "https://docs.example/changelog#x"],
  ...ct(status),
});

let root: string;
const t = (n: number) => new Date(Date.UTC(2026, 10, n));
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "vigia-watch-"));
});

describe("watch", () => {
  it("page mode: new, same (no churn), changed (no duplicates)", async () => {
    const fc = new FakeFirecrawl({ [A]: [abDoc("new"), abDoc("new"), abDoc("same"), abDoc("changed"), abDoc("changed")] });
    const r1 = await watch(fc, [abacate], root, t(1));
    expect(r1[0].newEntries).toHaveLength(2);
    expect(r1[0].pages).toEqual([{ url: A, status: "new" }]);
    expect(fc.calls[0].opts).toEqual(watchOptions());
    const bytes1 = readFileSync(storePath(root, "abacatepay"), "utf8");
    expect(bytes1.endsWith("\n")).toBe(true);
    expect(JSON.parse(bytes1).pages[A]).toEqual({ status: "new", checked: t(1).toISOString() });

    const before = fc.calls.length;
    const r2 = await watch(fc, [abacate], root, t(2));
    expect(r2[0].newEntries).toEqual([]);
    expect(fc.calls.length - before).toBe(1); // watch scrape only
    expect(readFileSync(storePath(root, "abacatepay"), "utf8")).toBe(bytes1);
    expect(writeStore(root, readStore(root, "abacatepay"))).toBe(false);

    const r3 = await watch(fc, [abacate], root, t(3));
    expect(r3[0].newEntries).toEqual([]);
    expect(readStore(root, "abacatepay").entries).toHaveLength(2);
  });

  it("same quote with a different title is one stored entry", async () => {
    const retitled = JSON.parse(fx("abacatepay-changelog.json"));
    for (const e of retitled.entries) e.title = "Renamed " + e.title;
    const fc = new FakeFirecrawl({ [A]: [abDoc("new"), abDoc("new"), { ...abDoc("changed"), json: retitled }] });
    await watch(fc, [abacate], root, t(1));
    const r = await watch(fc, [abacate], root, t(2));
    expect(r[0].newEntries).toEqual([]);
    expect(readStore(root, "abacatepay").entries).toHaveLength(2);
  });

  it("logs each watch scrape at 1 credit", async () => {
    const fc = new FakeFirecrawl({ [A]: abDoc("same") });
    await watch(fc, [abacate], root, t(1));
    const lines = readFileSync(join(root, ".vigia", "usage.jsonl"), "utf8").trim().split("\n");
    expect(JSON.parse(lines[0])).toMatchObject({ url: A, kind: "watch", credits: 1 });
  });

  it("caps extractions per run, newest links first; the rest wait for the next run", async () => {
    const links = Array.from({ length: 25 }, (_, i) => `https://docs.example/changelog/endive/2026-09-${String(i + 1).padStart(2, "0")}/x`);
    const docs: Record<string, ScrapeDoc | ScrapeDoc[]> = {
      [S]: [{ markdown: "x", links, ...ct("new") }, { markdown: "x", links, ...ct("same") }],
    };
    for (const l of links) docs[l] = entryDoc;
    const fc = new FakeFirecrawl(docs);
    const r1 = await watch(fc, [stripe], root, t(1), { maxExtracts: 20 });
    expect(fc.calls.slice(1).map((c) => c.url)).toEqual(links.slice(5).reverse());
    expect(r1[0].credits).toBe(1 + 20 * 5);
    expect(r1[0].pages[0].warning).toBe("5 links left for the next run");
    const s1 = readStore(root, "stripe");
    expect(links.slice(0, 5).some((l) => Object.hasOwn(s1.pages, l))).toBe(false);
    const before = fc.calls.length;
    const r2 = await watch(fc, [stripe], root, t(2), { maxExtracts: 20 });
    expect(fc.calls.slice(before + 1).map((c) => c.url)).toEqual(links.slice(0, 5).reverse());
    expect(r2[0].credits).toBe(1 + 5 * 5);
    expect(readStore(root, "stripe").pages[S].status).toBe("same");
  });

  it("orders undated links after dated ones, in page order", async () => {
    const u1 = "https://docs.example/changelog/a/notes";
    const u2 = "https://docs.example/changelog/b/notes";
    const d1 = "https://docs.example/changelog/r/2026-01-01/x";
    const d2 = "https://docs.example/changelog/r/2026-02-01/x";
    const fc = new FakeFirecrawl({ [S]: { markdown: "x", links: [u1, d1, u2, d2], ...ct("new") }, [u1]: entryDoc, [u2]: entryDoc, [d1]: entryDoc, [d2]: entryDoc });
    await watch(fc, [stripe], root, t(1));
    expect(fc.calls.slice(1).map((c) => c.url)).toEqual([d2, d1, u1, u2]);
  });

  it("defaults to 20 extractions per vendor and run", async () => {
    const links = Array.from({ length: 22 }, (_, i) => `https://docs.example/changelog/r/2026-08-${String(i + 1).padStart(2, "0")}/x`);
    const docs: Record<string, ScrapeDoc> = { [S]: { markdown: "x", links, ...ct("new") } };
    for (const l of links) docs[l] = entryDoc;
    const fc = new FakeFirecrawl(docs);
    await watch(fc, [stripe], root, t(1));
    expect(fc.calls).toHaveLength(21);
  });

  it("sorts entries by date desc then id", async () => {
    const fc = new FakeFirecrawl({ [A]: abDoc("new") });
    await watch(fc, [abacate], root, t(1));
    const e = readStore(root, "abacatepay").entries;
    expect(e[0].date >= e[1].date).toBe(true);
  });

  it("links mode: extracts only matching links", async () => {
    const fc = new FakeFirecrawl({ [S]: index("new"), [S1]: entryDoc });
    const r = await watch(fc, [stripe], root, t(1));
    expect(r[0].newEntries).toHaveLength(1);
    expect(fc.calls.map((c) => c.url)).toEqual([S, S1]);
    expect(readStore(root, "stripe").pages[S1]).toEqual({ status: "new", checked: t(1).toISOString() });
  });

  it("links mode: a link that yielded nothing is not extracted again", async () => {
    const idx: ScrapeDoc = { markdown: "x", links: [S2], ...ct("changed") };
    const fc = new FakeFirecrawl({ [S]: idx, [S2]: { markdown: "nothing here" } });
    await watch(fc, [stripe], root, t(1));
    await watch(fc, [stripe], root, t(2));
    expect(fc.calls.filter((c) => c.url === S2)).toHaveLength(1);
    expect(readStore(root, "stripe").pages[S2].status).toBe("new");
  });

  it("missing changeTracking: unknown, warning, no extraction", async () => {
    const fc = new FakeFirecrawl({ [A]: { markdown: "x", warning: "lookup timed out" } });
    const r = await watch(fc, [abacate], root, t(1));
    expect(r[0].pages).toEqual([{ url: A, status: "unknown", warning: "lookup timed out" }]);
    expect(r[0].newEntries).toEqual([]);
    expect(fc.calls).toHaveLength(1);
    expect(readStore(root, "abacatepay").pages[A].status).toBe("unknown");
    expect(readStore(root, "abacatepay").entries).toEqual([]);
  });

  it("unknown then same: the next scrape is extracted anyway", async () => {
    const fc = new FakeFirecrawl({ [A]: [{ markdown: "x" }, abDoc("same"), abDoc("same")] });
    await watch(fc, [abacate], root, t(1));
    const r = await watch(fc, [abacate], root, t(2));
    expect(r[0].newEntries).toHaveLength(2);
    expect(fc.calls).toHaveLength(3);
    expect(readStore(root, "abacatepay").pages[A].status).toBe("same");
  });

  it("a page that gives no entries warns in the result", async () => {
    const fc = new FakeFirecrawl({ [A]: { markdown: "x", ...ct("new") } });
    const r = await watch(fc, [abacate], root, t(1));
    expect(r[0].pages).toEqual([{ url: A, status: "new", warning: "no entries extracted" }]);
  });

  it("removed: records status, extracts nothing", async () => {
    const fc = new FakeFirecrawl({ [A]: abDoc("removed") });
    const r = await watch(fc, [abacate], root, t(1));
    expect(r[0].newEntries).toEqual([]);
    expect(fc.calls).toHaveLength(1);
    expect(readStore(root, "abacatepay").pages[A].status).toBe("removed");
  });
});

describe("errors", () => {
  it("page mode: extract failure is recorded, other pages kept, retried next run", async () => {
    const B = "https://docs.example/other";
    const two: Vendor = {
      ...abacate,
      docs: [
        { url: B, mode: "page" },
        { url: A, mode: "page" },
      ],
    };
    const fc = new FakeFirecrawl({
      [B]: [abDoc("new"), abDoc("new"), abDoc("same"), abDoc("same")],
      [A]: [abDoc("new"), new Error("boom"), abDoc("same"), abDoc("same")],
    });
    const r1 = await watch(fc, [two], root, t(1));
    expect(r1[0].pages[0]).toEqual({ url: B, status: "new" });
    expect(r1[0].pages[1]).toEqual({ url: A, status: "unknown", error: "boom" });
    expect(r1[0].newEntries).toHaveLength(2);
    const s1 = readStore(root, "abacatepay");
    expect(s1.pages[A]).toEqual({ status: "unknown", checked: t(1).toISOString() });
    expect(s1.pages[B].status).toBe("new");
    expect(s1.entries).toHaveLength(2);
    const r2 = await watch(fc, [two], root, t(2));
    expect(fc.calls.filter((c) => c.url === A)).toHaveLength(4);
    expect(r2[0].pages[1].error).toBeUndefined();
    expect(readStore(root, "abacatepay").pages[A].status).toBe("same");
  });

  it("watch scrape failure is recorded and does not stop the run", async () => {
    const fc = new FakeFirecrawl({ [A]: new Error("net down") });
    const r = await watch(fc, [abacate], root, t(1));
    expect(r[0].pages).toEqual([{ url: A, status: "unknown", error: "net down" }]);
    expect(readStore(root, "abacatepay").pages[A].status).toBe("unknown");
  });

  it("links mode: a link whose extraction threw is extracted again", async () => {
    const fc = new FakeFirecrawl({ [S]: [index("new"), index("same")], [S1]: [new Error("x"), entryDoc] });
    const r1 = await watch(fc, [stripe], root, t(1));
    expect(r1[0].pages[0]).toMatchObject({ status: "unknown", error: "x" });
    expect(readStore(root, "stripe").pages[S1].status).toBe("unknown");
    const r2 = await watch(fc, [stripe], root, t(2));
    expect(r2[0].newEntries).toHaveLength(1);
    expect(fc.calls.filter((c) => c.url === S1)).toHaveLength(2);
    expect(readStore(root, "stripe").pages[S1].status).toBe("new");
  });
});

describe("store", () => {
  it("writes shuffled input in a fixed byte layout", () => {
    const mk = (id: string, date: string) => ({
      id, vendor: "v", date, title: "t" + id, kind: "other" as const, breaking: false,
      endpoints: [{ path: "/p", method: "GET" }], replacements: [], resources: [], fields: [], api_version: null,
      scope_prefix: null, sunset_date: null, quote: "q", url: "u",
    });
    writeStore(root, {
      schema_version: 1,
      vendor: "v",
      pages: { b: { checked: "c", status: "same" }, a: { checked: "c", status: "new" } },
      entries: [mk("b", "2026-01-01"), mk("z", "2026-02-01"), mk("a", "2026-01-01")],
    });
    const entry = (id: string, date: string) =>
      `    {\n      "id": "${id}",\n      "vendor": "v",\n      "date": "${date}",\n      "title": "t${id}",\n      "kind": "other",\n      "breaking": false,\n      "endpoints": [\n        {\n          "method": "GET",\n          "path": "/p"\n        }\n      ],\n      "replacements": [],\n      "resources": [],\n      "fields": [],\n      "events": [],\n      "api_version": null,\n      "scope_prefix": null,\n      "exceptions": [],\n      "sunset_date": null,\n      "quote": "q",\n      "url": "u"\n    }`;
    const expected =
      '{\n  "schema_version": 1,\n  "vendor": "v",\n  "pages": {\n    "a": {\n      "status": "new",\n      "checked": "c"\n    },\n    "b": {\n      "status": "same",\n      "checked": "c"\n    }\n  },\n  "entries": [\n' +
      [entry("z", "2026-02-01"), entry("a", "2026-01-01"), entry("b", "2026-01-01")].join(",\n") +
      "\n  ]\n}\n";
    expect(readFileSync(storePath(root, "v"), "utf8")).toBe(expected);
  });

  it("returns an empty store when missing", () => {
    expect(readStore(root, "nope")).toEqual({ schema_version: 1, vendor: "nope", pages: {}, entries: [] });
    expect(existsSync(storePath(root, "nope"))).toBe(false);
  });
});

describe("choosing which index links to read", () => {
  const L = (day: string, slug: string) => `https://docs.example/changelog/endive/${day}/${slug}`;
  const rows = [
    `| [Removes a thing](${L("2026-09-30", "removes-a-thing")}.md) | Payments | Breaking | api |`,
    `| [Adds a thing](${L("2026-09-30", "adds-a-thing")}) | Payments | Non-breaking | api |`,
    `| [Old removal](${L("2024-01-10", "old-removal")}) | Billing | Breaking | api |`,
  ].join("\n");
  const links = [L("2026-09-30", "removes-a-thing"), L("2026-09-30", "adds-a-thing"), L("2024-01-10", "old-removal")];
  const docs = () => {
    const d: Record<string, ScrapeDoc> = { [S]: { markdown: rows, links, ...ct("new") } };
    for (const l of links) d[l] = entryDoc;
    return d;
  };
  const filtered: Vendor = { ...stripe, docs: [{ ...stripe.docs[0], linkLine: "\\| Breaking \\|" }] };

  it("reads only links whose index line matches the vendor's linkLine", async () => {
    const fc = new FakeFirecrawl(docs());
    const r = await watch(fc, [filtered], root, t(1));
    expect(fc.calls.slice(1).map((c) => c.url)).toEqual([links[0], links[2]]);
    expect(r[0].pages[0].warning).toBeUndefined();
    expect(Object.hasOwn(readStore(root, "stripe").pages, links[1])).toBe(false);
  });

  it("skips links dated before --since", async () => {
    const fc = new FakeFirecrawl(docs());
    const r = await watch(fc, [filtered], root, t(1), { since: "2025-01-01" });
    expect(fc.calls.slice(1).map((c) => c.url)).toEqual([links[0]]);
    expect(r[0].pages[0].warning).toBeUndefined();
  });

  it("says so when linkLine matches no line that holds a link", async () => {
    const fc = new FakeFirecrawl({ [S]: { markdown: "nothing here", links, ...ct("new") } });
    const r = await watch(fc, [filtered], root, t(1));
    expect(fc.calls).toHaveLength(1);
    expect(r[0].pages[0].warning).toBe("no link passed linkLine: 3 links skipped");
  });
});

describe("a page the store has never recorded", () => {
  it("is extracted even when the service reports it unchanged", async () => {
    const fc = new FakeFirecrawl({ [A]: abDoc("same") });
    const r = await watch(fc, [abacate], root, t(1));
    expect(r[0].newEntries.length).toBeGreaterThan(0);
    const again = await watch(fc, [abacate], root, t(2));
    expect(again[0].newEntries).toEqual([]);
    expect(fc.calls).toHaveLength(3);
  });
});

describe("kept pages", () => {
  it("an extraction keeps the raw page, and its entries can be rebuilt without the network", async () => {
    const { cachedEntries } = await import("../src/extract.js");
    const fc = new FakeFirecrawl({ [A]: abDoc("new") });
    const r = await watch(fc, [abacate], root, t(1));
    const kept = cachedEntries(root, abacate);
    expect(kept.map((p) => p.url)).toEqual([A]);
    expect(kept[0].entries.map((e) => e.id).sort()).toEqual(r[0].newEntries.map((e) => e.id).sort());
  });
});

describe("credit cap", () => {
  it("stops before an extraction it cannot pay for; the next run reads it", async () => {
    const fc = new FakeFirecrawl({ [S]: [index("new"), index("same")], [S1]: entryDoc });
    const [r] = await watch(fc, [stripe], root, t(1), { creditCap: 3 });
    expect(r.capped).toBe(true);
    expect(r.credits).toBe(1);
    expect(r.newEntries).toHaveLength(0);
    const [again] = await watch(fc, [stripe], root, t(2));
    expect(again.capped).toBeUndefined();
    expect(again.newEntries).toHaveLength(1);
  });

  it("page mode: the page is read again on the next run", async () => {
    const fc = new FakeFirecrawl({ [A]: [abDoc("new"), abDoc("same")] });
    const [r] = await watch(fc, [abacate], root, t(1), { creditCap: 5 });
    expect(r.capped).toBe(true);
    expect(r.credits).toBe(1);
    const [again] = await watch(fc, [abacate], root, t(2));
    expect(again.newEntries.length).toBeGreaterThan(0);
  });

  it("counts across vendors and does not touch the ones it never reached", async () => {
    const fc = new FakeFirecrawl({ [A]: abDoc("new"), [S]: index("new"), [S1]: entryDoc });
    const rs = await watch(fc, [abacate, stripe], root, t(1), { creditCap: 6 });
    expect(rs.map((r) => r.credits)).toEqual([6, 0]);
    expect(rs[0].capped).toBeUndefined();
    expect(rs[1]).toMatchObject({ vendor: "stripe", capped: true, pages: [] });
    expect(fc.calls.map((c) => c.url)).not.toContain(S);
    expect(existsSync(storePath(root, "stripe"))).toBe(false);
  });
});

// 2026-12-02 backfill: re-reading a single page added the same change again when the model
// quoted more of it, or picked another day for it.
describe("a re-read page whose quotes drift", () => {
  const md =
    "## 02 de Nov, 2026\n`POST /v2/sub-accounts/create` cadastra o vendedor pelo CPF ou CNPJ. `GET /v2/sub-accounts/get` e `GET /v2/sub-accounts/list` trazem o saldo de cada subconta.\n";
  const entry = (quote: string, date = "2026-11-02") => ({
    date, title: "Subcontas", kind: "added", breaking: false, endpoints: [], replacements: [], resources: [], quote,
  });
  const doc = (s: "new" | "changed", ...entries: object[]): ScrapeDoc => ({ markdown: md, json: { entries }, ...ct(s) });
  const short = "POST /v2/sub-accounts/create cadastra o vendedor pelo CPF ou CNPJ.";
  const long = short + " GET /v2/sub-accounts/get e GET /v2/sub-accounts/list trazem o saldo de cada subconta.";

  it("does not add a longer quote of an entry it already has", async () => {
    const fc = new FakeFirecrawl({ [A]: [doc("new", entry(short)), doc("new", entry(short)), doc("changed", entry(long))] });
    await watch(fc, [abacate], root, t(1));
    const r = await watch(fc, [abacate], root, t(2));
    expect(r[0].newEntries).toEqual([]);
    expect(readStore(root, "abacatepay").entries.map((e) => e.quote)).toEqual([short]);
  });
  it("does not add the same quote again under another day", async () => {
    const fc = new FakeFirecrawl({ [A]: [doc("new", entry(long)), doc("new", entry(long)), doc("changed", entry(long, "2026-11-20"))] });
    await watch(fc, [abacate], root, t(1));
    const r = await watch(fc, [abacate], root, t(2));
    expect(r[0].newEntries).toEqual([]);
    expect(readStore(root, "abacatepay").entries).toHaveLength(1);
  });
  it("still adds a new change written on the same day", async () => {
    const other = "GET /v2/sub-accounts/get e GET /v2/sub-accounts/list trazem o saldo de cada subconta.";
    const fc = new FakeFirecrawl({ [A]: [doc("new", entry(short)), doc("new", entry(short)), doc("changed", entry(short), entry(other))] });
    await watch(fc, [abacate], root, t(1));
    const r = await watch(fc, [abacate], root, t(2));
    expect(r[0].newEntries.map((e) => e.quote)).toEqual([other]);
  });
});
