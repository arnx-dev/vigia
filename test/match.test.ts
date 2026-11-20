import { describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inventory } from "../src/inventory.js";
import { isFailingKind, match } from "../src/match.js";
import type { CallSite, ChangeEntry, Vendor } from "../src/types.js";

function entry(p: Partial<ChangeEntry> & { id: string }): ChangeEntry {
  return {
    vendor: "abacatepay",
    date: "2026-10-01",
    title: "t",
    kind: "changed",
    breaking: false,
    endpoints: [],
    replacements: [],
    fields: [],
    events: [],
    exceptions: [],
    resources: [],
    api_version: null,
    scope_prefix: null,
    sunset_date: null,
    quote: "q",
    url: "https://docs.example.com/changelog",
    ...p,
  };
}

function site(p: Partial<CallSite>): CallSite {
  return { vendor: "abacatepay", via: "url", method: "POST", path: null, file: "src/pay.ts", line: 1, endLine: 1, snippet: "s", argKeys: null, ...p };
}

const NOW = new Date("2026-11-09T00:00:00Z");

const moved = entry({
  id: "aba-moved",
  kind: "removed",
  endpoints: [{ method: "GET", path: "/v2/checkouts/get" }],
});
const v1 = entry({
  id: "aba-v1",
  kind: "sunset",
  scope_prefix: "/v1/billing",
  sunset_date: "2028-03-01",
  endpoints: [{ method: "POST", path: "/v1/billing/create" }],
});
const stripeV = entry({
  id: "stripe-endive",
  vendor: "stripe",
  date: "2026-10-28",
  breaking: true,
  api_version: "2026-10-28.endive",
});

describe("match replacements", () => {
  it("a site on the replacement path gives no finding", () => {
    const e = entry({
      id: "r",
      kind: "removed",
      endpoints: [{ method: "GET", path: "/v2/checkouts/get" }],
      replacements: [{ method: "GET", path: "/v2/subscriptions/checkouts/get" }],
    });
    const { findings } = match([e], [site({ method: "GET", path: "/v2/subscriptions/checkouts/get" })], NOW);
    expect(findings).toEqual([]);
  });
});

describe("match", () => {
  const sites = [
    site({ method: "POST", path: "/v1/billing/create", line: 6 }),
    site({ method: "GET", path: "/v2/checkouts/get", line: 10 }),
    site({ vendor: "stripe", via: "version", method: "*", version: "2024-06-20", line: 13 }),
  ];

  it("(a)(b)(c) matches moved endpoint, sunset and version pin", () => {
    const { findings, fyi } = match([moved, v1, stripeV], sites, NOW);
    expect(fyi).toEqual([]);
    expect(findings.map((f) => f.id)).toEqual([
      "aba-v1@src/pay.ts:6",
      "aba-moved@src/pay.ts:10",
      "stripe-endive@src/pay.ts:13",
    ]);
    expect(findings[0]).toMatchObject({ failing: true, daysLeft: 478, reason: "calls POST /v1/billing/create" });
    expect(findings[1]).toMatchObject({ failing: true, daysLeft: null, reason: "calls GET /v2/checkouts/get" });
    expect(findings[2]).toMatchObject({ failing: false, reason: "pinned to 2024-06-20; 1 breaking versions since" });
  });

  it("ignores time of day in daysLeft", () => {
    const { findings } = match([v1], sites, new Date("2026-11-09T15:30:00Z"));
    expect(findings[0].daysLeft).toBe(478);
  });

  it("(b) matches scope_prefix with sunset reason", () => {
    const e = entry({ id: "aba-scope", kind: "deprecated", scope_prefix: "/v1/billing", sunset_date: "2028-03-01" });
    const e2 = entry({ id: "aba-scope2", kind: "deprecated", scope_prefix: "/v1/billing" });
    const { findings } = match([e, e2], [sites[0]], NOW);
    expect(findings.map((f) => f.reason)).toEqual([
      "uses /v1/billing (sunset 2028-03-01)",
      "uses /v1/billing",
    ]);
  });

  it("(b) does not use scope_prefix for non-sunset kinds", () => {
    const e = entry({ id: "x", kind: "changed", scope_prefix: "/v1/billing" });
    expect(match([e], [sites[0]], NOW).findings).toEqual([]);
  });

  it("(c) uses the newest breaking entry and counts all newer", () => {
    const older = entry({ id: "s-old", vendor: "stripe", date: "2025-03-01", breaking: true, api_version: "2025-03-01.basil" });
    const nonBreaking = entry({ id: "s-nb", vendor: "stripe", date: "2026-01-01", api_version: "2026-01-01.x" });
    const behind = entry({ id: "s-behind", vendor: "stripe", date: "2023-01-01", breaking: true, api_version: "2023-01-01" });
    const { findings, fyi } = match([older, stripeV, nonBreaking, behind], [sites[2]], NOW);
    expect(findings).toHaveLength(1);
    expect(findings[0].entry.id).toBe("stripe-endive");
    expect(findings[0].reason).toBe("pinned to 2024-06-20; 2 breaking versions since");
    expect(findings[0].failing).toBe(false);
    expect(fyi.map((e) => e.id)).toEqual(["s-nb", "s-old", "s-behind"]);
  });

  it("(a) added entry matching an endpoint is FYI, not a finding", () => {
    const added = entry({ id: "aba-added", kind: "added", endpoints: [{ method: "POST", path: "/v1/billing/create" }] });
    const { findings, fyi } = match([added], [sites[0]], NOW);
    expect(findings).toEqual([]);
    expect(fyi).toEqual([added]);
  });

  it("entry without a site goes to fyi only", () => {
    const refunds = entry({ id: "aba-refunds", endpoints: [{ method: "POST", path: "/v1/refunds" }] });
    const { findings, fyi } = match([refunds], sites, NOW);
    expect(findings).toEqual([]);
    expect(fyi).toEqual([refunds]);
  });

  it("(a) GET entry vs POST site on same path gives no finding", () => {
    const get = entry({ id: "aba-get", endpoints: [{ method: "GET", path: "/v1/billing/create" }] });
    expect(match([get], [sites[0]], NOW).findings).toEqual([]);
  });

  it("one site can match several entries; duplicates dedupe", () => {
    const a = entry({ id: "a", kind: "deprecated", endpoints: [{ method: "POST", path: "/v1/billing/create" }] });
    const b = entry({ id: "b", kind: "removed", endpoints: [{ method: "*", path: "/v1/billing/create" }, { method: "POST", path: "/v1/billing/create" }] });
    const { findings } = match([a, b], [sites[0], { ...sites[0] }], NOW);
    expect(findings.map((f) => f.id)).toEqual(["a@src/pay.ts:6", "b@src/pay.ts:6"]);
  });

  it("sorts fyi by date desc then id", () => {
    const x = entry({ id: "b", date: "2026-01-01" });
    const y = entry({ id: "a", date: "2026-01-01" });
    const z = entry({ id: "c", date: "2026-05-01" });
    expect(match([x, y, z], [], NOW).fyi.map((e) => e.id)).toEqual(["c", "a", "b"]);
  });

  const pinSite = (version: string) => site({ vendor: "stripe", via: "version", method: "*", version, line: 13 });

  it("(c) ignores non-date pins and non-date api_versions", () => {
    expect(match([stripeV], [pinSite("2")], NOW).findings).toEqual([]);
    const v2 = entry({ id: "s-v2", vendor: "stripe", breaking: true, api_version: "v2" });
    expect(match([v2], [pinSite("2024-06-20")], NOW).findings).toEqual([]);
    const { findings } = match([v2, stripeV], [pinSite("2024-06-20")], NOW);
    expect(findings[0].reason).toBe("pinned to 2024-06-20; 1 breaking versions since");
  });

  it("(c) no finding when pin equals or is newer than the entry", () => {
    expect(match([stripeV], [pinSite("2026-10-28")], NOW).findings).toEqual([]);
    expect(match([stripeV], [pinSite("2027-01-01")], NOW).findings).toEqual([]);
  });

  it("(c) ignores other vendors and non-breaking entries", () => {
    const other = entry({ id: "o", vendor: "abacatepay", breaking: true, api_version: "2026-10-28" });
    const nb = entry({ id: "nb", vendor: "stripe", api_version: "2026-10-28" });
    expect(match([other, nb], [pinSite("2024-06-20")], NOW).findings).toEqual([]);
  });

  it("ignores a non-date sunset_date in daysLeft", () => {
    const e = entry({ id: "bad", kind: "sunset", sunset_date: "soon", endpoints: [{ method: "POST", path: "/v1/billing/create" }] });
    expect(match([e], [sites[0]], NOW).findings[0].daysLeft).toBeNull();
  });

  it("sorts findings by failing, then file, then line", () => {
    const fail = entry({ id: "f", kind: "removed", endpoints: [{ method: "POST", path: "/p" }] });
    // calls whose method cannot be read against a GET-only entry: a non-failing check
    const ok = entry({ id: "n", kind: "removed", endpoints: [{ method: "GET", path: "/p" }] });
    fail.endpoints = [{ method: "*", path: "/p" }];
    const ss = [
      site({ path: "/p", file: "b.ts", line: 1, method: "*" }),
      site({ path: "/p", file: "a.ts", line: 9, method: "*" }),
      site({ path: "/p", file: "a.ts", line: 2, method: "*" }),
    ];
    expect(match([ok, fail], ss, NOW).findings.map((f) => f.id)).toEqual([
      "f@a.ts:2", "f@a.ts:9", "f@b.ts:1", "n@a.ts:2", "n@a.ts:9", "n@b.ts:1",
    ]);
  });

  it("skips entries of other vendors", () => {
    const other = entry({ id: "o", vendor: "stripe", endpoints: [{ method: "POST", path: "/v1/billing/create" }] });
    expect(match([other], [sites[0]], NOW).findings).toEqual([]);
  });
});

describe("isFailingKind", () => {
  it("flags deprecated, removed, sunset and breaking changed", () => {
    expect(isFailingKind(entry({ id: "1", kind: "deprecated" }))).toBe(true);
    expect(isFailingKind(entry({ id: "2", kind: "changed", breaking: true }))).toBe(true);
    expect(isFailingKind(entry({ id: "3", kind: "changed" }))).toBe(false);
    expect(isFailingKind(entry({ id: "4", kind: "added" }))).toBe(false);
  });
});

describe("match fields", () => {
  const f = entry({
    id: "stripe-pmt",
    vendor: "stripe",
    kind: "removed",
    breaking: true,
    endpoints: [{ method: "*", path: "/v1/checkout/sessions" }],
    fields: ["payment_method_types"],
  });
  const call = (argKeys: string[] | null) =>
    site({ vendor: "stripe", via: "sdk", method: "POST", path: "/v1/checkout/sessions", argKeys });

  it("fails when the call passes the field", () => {
    const { findings } = match([f], [call(["mode", "payment_method_types"])], NOW);
    expect(findings).toHaveLength(1);
    expect(findings[0].failing).toBe(true);
  });
  it("drops the finding when the call omits the field", () => {
    const r = match([f], [call(["mode"])], NOW);
    expect(r.findings).toHaveLength(0);
    expect(r.fyi.map((e) => e.id)).toEqual(["stripe-pmt"]);
  });
  it("says nothing when the arguments cannot be read", () => {
    expect(match([f], [call(null)], NOW).findings).toEqual([]);
  });
  it("matches dotted and bracketed fields by their last segment", () => {
    const dotted = { ...f, fields: ["payment_method_options.card.request_three_d_secure"] };
    expect(match([dotted], [call(["request_three_d_secure"])], NOW).findings).toHaveLength(1);
    expect(match([dotted], [call(["mode"])], NOW).findings).toHaveLength(0);
    const arr = { ...f, fields: ["line_items[].price"] };
    expect(match([arr], [call(["price"])], NOW).findings[0].failing).toBe(true);
  });
  it("reports a field hit at the key's line and keeps the call's first line", () => {
    const s = { ...call(["mode", "payment_method_types"]), line: 3, endLine: 6, keyLines: { mode: 4, payment_method_types: 5 } };
    const [hit] = match([f], [s], NOW).findings;
    expect(hit).toMatchObject({ id: "stripe-pmt@src/pay.ts:5", callLine: 3 });
    expect(hit.site).toMatchObject({ line: 5, endLine: 6 });
  });
  it("leaves entries without fields unchanged", () => {
    const { findings } = match([{ ...f, fields: [] }], [call(["mode"])], NOW);
    expect(findings[0].failing).toBe(true);
  });
});

describe("match unknown methods", () => {
  const removed = entry({ id: "cust", kind: "removed", endpoints: [{ method: "GET", path: "/v2/customer/{}" }] });

  it("fetch with a non-literal init against a GET removal gives one non-failing check", () => {
    const dir = mkdtempSync(join(tmpdir(), "vigia-match-"));
    writeFileSync(join(dir, "a.ts"), "export const r = (id: string, init: RequestInit) => fetch(`https://api.abacatepay.com/v2/customer/${id}`, init);\n");
    const abacate: Vendor = { id: "abacatepay", name: "A", docs: [{ url: "https://d", mode: "page" }], hosts: ["api.abacatepay.com"] };
    const { findings } = match([removed], inventory(dir, [abacate]), NOW);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ failing: false, reason: "check: method unknown" });
  });

  it("a * site still fails against a * endpoint; a known method still fails normally", () => {
    const any = entry({ id: "any", kind: "removed", endpoints: [{ method: "*", path: "/v2/customer/{}" }] });
    expect(match([any], [site({ method: "*", path: "/v2/customer/{}" })], NOW).findings[0].failing).toBe(true);
    expect(match([removed], [site({ method: "GET", path: "/v2/customer/{}" })], NOW).findings[0].failing).toBe(true);
  });

  it("a field entry with unknown method and the field passed is a check, not a failure", () => {
    const f = { ...removed, id: "cf", fields: ["email"] };
    const s = site({ method: "*", path: "/v2/customer/{}", argKeys: ["email"] });
    expect(match([f], [s], NOW).findings[0]).toMatchObject({ failing: false, reason: "check: method unknown" });
    expect(match([f], [{ ...s, argKeys: ["name"] }], NOW).findings).toEqual([]);
  });
});

describe("what is worth reporting", () => {
  const call = site({ path: "/v2/products/create", method: "POST", argKeys: null });

  it("stays silent on additions and non-breaking changes, and lists them as FYI", () => {
    const fix = entry({ id: "fix", kind: "changed", breaking: false, endpoints: [{ method: "POST", path: "/v2/products/create" }], fields: ["imageUrl"] });
    const added = entry({ id: "added", kind: "added", endpoints: [{ method: "POST", path: "/v2/products/create" }] });
    const other = entry({ id: "other", kind: "other", endpoints: [{ method: "POST", path: "/v2/products/create" }] });
    const r = match([fix, added, other], [call], NOW);
    expect(r.findings).toEqual([]);
    expect(r.fyi.map((e) => e.id).sort()).toEqual(["added", "fix", "other"]);
  });

  it("reports a breaking field change only on calls seen to pass the field", () => {
    const brk = entry({ id: "brk", kind: "changed", breaking: true, endpoints: [{ method: "POST", path: "/v2/products/create" }], fields: ["imageUrl"] });
    expect(match([brk], [call], NOW).findings).toEqual([]);
    const [f] = match([brk], [{ ...call, argKeys: ["imageUrl"], keyLines: { imageUrl: 1 } }], NOW).findings;
    expect(f).toMatchObject({ failing: true, reason: "calls POST /v2/products/create" });
  });
});

describe("webhook events", () => {
  const handler = (event: string, line: number) => site({ via: "event", method: "*", event, line, endLine: line, file: "hooks/pay.ts" });

  it("fails a handler of a removed event, by name or by wildcard", () => {
    const gone = entry({ id: "gone", kind: "removed", events: ["charge.succeeded", "charge.dispute.*"] });
    const r = match([gone], [handler("charge.succeeded", 3), handler("charge.dispute.created", 5), handler("invoice.paid", 7)], NOW);
    expect(r.findings.map((f) => `${f.site.line} ${f.failing} ${f.reason}`)).toEqual([
      "3 true handles charge.succeeded",
      "5 true handles charge.dispute.created",
    ]);
  });

  it("only asks for a check when the event changed but stays", () => {
    const changed = entry({ id: "chg", kind: "changed", breaking: true, events: ["charge.succeeded"] });
    const [f] = match([changed], [handler("charge.succeeded", 3)], NOW).findings;
    expect(f).toMatchObject({ failing: false, reason: "check: handles charge.succeeded" });
  });

  it("ignores events of another vendor and events that were only added", () => {
    const added = entry({ id: "new", kind: "added", events: ["charge.succeeded"] });
    const foreign = entry({ id: "foreign", vendor: "stripe", kind: "removed", events: ["charge.succeeded"] });
    expect(match([added, foreign], [handler("charge.succeeded", 3)], NOW).findings).toEqual([]);
  });
});

describe("reads of a removed field", () => {
  const gone = entry({ id: "gone", kind: "removed", breaking: true, fields: ["collected.shipping_details"], endpoints: [{ method: "*", path: "/v1/sessions/{}" }] });
  const read = (file: string) => site({ via: "read", method: "*", field: "shipping_details", file, line: 9, endLine: 9 });
  const call = (file: string, path: string) => site({ via: "sdk", method: "GET", path, file, line: 4, endLine: 4, argKeys: [] });

  it("fails when the file also calls the object the change is about", () => {
    const r = match([gone], [call("a.ts", "/v1/sessions/{}"), read("a.ts")], NOW);
    expect(r.findings.map((f) => `${f.site.file}:${f.site.line} ${f.failing} ${f.reason}`)).toEqual(["a.ts:9 true reads shipping_details"]);
  });

  it("says nothing when the file calls something else, or the field only changed", () => {
    expect(match([gone], [call("b.ts", "/v1/refunds"), read("b.ts")], NOW).findings).toEqual([]);
    const changed = { ...gone, id: "chg", kind: "changed" as const };
    expect(match([changed], [call("a.ts", "/v1/sessions/{}"), read("a.ts")], NOW).findings.filter((f) => f.site.via === "read")).toEqual([]);
  });

  it("says nothing for an added field", () => {
    const added = entry({ id: "new", kind: "added", fields: ["shipping_details"], endpoints: [{ method: "*", path: "/v1/sessions/{}" }] });
    expect(match([added], [call("a.ts", "/v1/sessions/{}"), read("a.ts")], NOW).findings).toEqual([]);
  });
});

describe("a version shutdown with exceptions", () => {
  const shut = entry({ id: "v1", vendor: "firecrawl", kind: "sunset", breaking: true, scope_prefix: "/v1/", sunset_date: "2026-12-10", exceptions: ["/v1/extract"] });
  const call = (path: string, line: number) => site({ vendor: "firecrawl", via: "sdk", method: "POST", path, line, endLine: line, argKeys: [] });

  it("fails every call under the version except the excepted paths, with the days left", () => {
    const r = match([shut], [call("/v1/scrape", 1), call("/v1/extract", 2), call("/v1/extract/{}", 3), call("/v2/scrape", 4)], NOW);
    expect(r.findings.map((f) => `${f.site.line} ${f.failing} ${f.reason} ${f.daysLeft}`)).toEqual(["1 true uses /v1/ (sunset 2026-12-10) 31"]);
  });
});
