import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ENTRY_SCHEMA, PROMPT, extractEntries, modeFor, validateEntry } from "../src/extract.js";
import { extractOptions } from "../src/firecrawl.js";
import { entryId } from "../src/catalog.js";
import { FakeFirecrawl } from "./fakes/firecrawl.js";
import type { Vendor } from "../src/types.js";

const fx = (n: string) => readFileSync(join(import.meta.dirname, "fixtures", n), "utf8");
const abacate: Vendor = {
  id: "abacatepay",
  name: "AbacatePay",
  docs: [{ url: "https://docs.example/changelog", mode: "page" }],
  hosts: ["api.abacatepay.com"],
};
const stripe: Vendor = {
  id: "stripe",
  name: "Stripe",
  docs: [{ url: "https://docs.example/upgrades", mode: "links", entryLink: "^https://docs\\.example/upgrades/[^/]+$" }],
  hosts: ["api.stripe.com"],
  resources: { "Checkout Sessions": ["/v1/checkout/sessions"] },
};
const URL_A = "https://docs.example/changelog";
const URL_S = "https://docs.example/upgrades/endive";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "vigia-extract-"));
});

describe("extractEntries", () => {
  it("drops hallucinated quotes and invented endpoints", async () => {
    const fc = new FakeFirecrawl({
      [URL_A]: { markdown: fx("abacatepay-changelog.md"), json: JSON.parse(fx("abacatepay-changelog.json")) },
    });
    const { entries, warning } = await extractEntries(fc, abacate, URL_A, root);
    expect(warning).toBeUndefined();
    expect(entries).toHaveLength(2);
    const moved = entries[0];
    expect(moved.endpoints).toEqual([{ method: "GET", path: "/v2/checkouts/get" }]);
    expect(moved.replacements).toEqual([{ method: "GET", path: "/v2/subscriptions/checkouts/get" }]);
    const sunset = entries[1];
    expect(sunset.kind).toBe("sunset");
    expect(sunset.scope_prefix).toBe("/v1/");
    expect(sunset.sunset_date).toBe("2028-03-01");
    expect(sunset.id).toBe(entryId("abacatepay", sunset.date, sunset.quote));
    expect(sunset.vendor).toBe("abacatepay");
    expect(sunset.url).toBe(URL_A);
    expect(fc.calls[0].opts).toEqual(extractOptions(ENTRY_SCHEMA, PROMPT));
    const lines = readFileSync(join(root, ".vigia", "usage.jsonl"), "utf8").trim().split("\n");
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toMatchObject({ url: URL_A, kind: "extract", credits: 5 });
  });

  it("keeps api_version only when its date or token is in the grounding text", () => {
    const page = fx("stripe-entry.md");
    const raw = JSON.parse(fx("stripe-entry.json")).entries[0];
    const v = (api_version: string, mode: "page" | "links" = "links") => validateEntry({ ...raw, api_version }, page, stripe, URL_S, mode)!.api_version;
    expect(v("2027-01-01.x")).toBeNull();
    expect(v("2026-10-28.endive")).toBe("2026-10-28.endive");
    expect(v("2026-10-28.other")).toBe("2026-10-28.other");
    expect(v("2026-10-28.endive", "page")).toBeNull();
  });

  it("maps resources to wildcard endpoints", async () => {
    const fc = new FakeFirecrawl({
      [URL_S]: { markdown: fx("stripe-entry.md"), json: JSON.parse(fx("stripe-entry.json")) },
    });
    const [e] = (await extractEntries(fc, stripe, URL_S, root)).entries;
    expect(e.endpoints).toEqual([{ method: "*", path: "/v1/checkout/sessions" }]);
    expect(e.resources).toEqual(["Checkout Sessions"]);
    expect(e.api_version).toBe("2026-10-28.endive");
    expect(e.breaking).toBe(true);
    expect(e.fields).toEqual(["payment_method_types"]);
  });

  it("links-mode entry pages ground fields and endpoints from the page, not only the quote", () => {
    const page = "## 2026-10-28.endive\n\nRemoves the `payment_method_types` parameter from `POST /v1/charges` for Checkout.";
    const raw = {
      date: "2026-10-28",
      title: "Removes it",
      kind: "removed",
      breaking: true,
      endpoints: ["POST /v1/charges"],
      resources: [],
      fields: ["payment_method_types"],
      quote: "Removes the parameter from Checkout for good",
    };
    const e = validateEntry(raw, page + "\nRemoves the parameter from Checkout for good", stripe, URL_S, modeFor(stripe, URL_S))!;
    expect(e.fields).toEqual(["payment_method_types"]);
    expect(e.endpoints).toEqual([{ method: "POST", path: "/v1/charges" }]);
    const strict = validateEntry(raw, page + "\nRemoves the parameter from Checkout for good", stripe, URL_S, "page")!;
    expect(strict.fields).toEqual([]);
    expect(modeFor(stripe, "https://docs.example/upgrades")).toBe("links");
    expect(modeFor(stripe, "https://elsewhere.example/x")).toBe("page");
  });

  it("warns when the page has no json entries or no markdown", async () => {
    const fc = new FakeFirecrawl({ [URL_S]: { markdown: "x" }, [URL_A]: { json: { entries: [] } } });
    expect(await extractEntries(fc, stripe, URL_S, root)).toEqual({ entries: [], warning: "no entries extracted" });
    expect(await extractEntries(fc, abacate, URL_A, root)).toEqual({ entries: [], warning: "no entries extracted" });
  });
});

describe("validateEntry", () => {
  const md = "On 2026-01-02 the **Widgets** API drops `GET /v1/widgets/:id` for good.";
  const base = {
    date: "2026-01-02",
    title: "Widgets",
    kind: "removed",
    breaking: true,
    endpoints: ["GET /v1/widgets/:id"],
    resources: [],
    api_version: null,
    scope_prefix: null,
    sunset_date: null,
    quote: "the Widgets API drops GET /v1/widgets/:id for good",
  };
  const v = (o: Record<string, unknown>) => validateEntry({ ...base, ...o }, md, abacate, URL_A);

  it("finds a plain quote in markdown with links and escaped underscores", () => {
    const page =
      "Adds the [submission\\_method](https://docs.example/api/disputes#submission_method) property to the " +
      '[evidence\\_details](https://docs.example/api/disputes "Evidence") hash on the [Dispute](https://docs.example/api/disputes) object.';
    const e = validateEntry(
      {
        ...base,
        kind: "added",
        breaking: false,
        endpoints: [],
        fields: ["submission_method"],
        quote: "Adds the submission_method property to the evidence_details hash on the Dispute object.",
      },
      page,
      stripe,
      URL_S,
      "links",
    );
    expect(e).not.toBeNull();
    expect(e!.fields).toEqual(["submission_method"]);
  });

  it("keeps webhook event names only when the page writes them", () => {
    const page = "The `charge.refund.updated` event is removed. All `charge.dispute.*` events change. See also invoice.paid_out_of_band.";
    const e = validateEntry(
      {
        ...base,
        endpoints: [],
        events: ["charge.refund.updated", "charge.dispute.*", "invoice.paid", "customer.created", "refund", "Charge.Refund"],
        quote: "The charge.refund.updated event is removed.",
      },
      page,
      stripe,
      URL_S,
      "links",
    );
    expect(e!.events).toEqual(["charge.refund.updated", "charge.dispute.*"]);
  });

  it("accepts a quote joined from two paragraphs of a page served as escaped markdown", () => {
    const page = [
      "\\## What’s new",
      "",
      "Within a \\[Checkout Session\\](https://docs.example/api/checkout/sessions/object.md), the \\`shipping\\_details\\` top-level field has moved.",
      "",
      "\\## Why is this a breaking change?",
      "",
      "This change breaks compatibility because we’re removing the \\`shipping\\_details\\` field. Update your integration.",
    ].join("\n");
    const raw = {
      ...base,
      endpoints: ["GET /api/checkout/sessions"],
      fields: ["shipping_details"],
      quote: "Within a Checkout Session, the `shipping_details` top-level field has moved. This change breaks compatibility because we’re removing the `shipping_details` field. Update your integration.",
    };
    const e = validateEntry(raw, page, stripe, URL_S, "links");
    expect(e).not.toBeNull();
    expect(e!.fields).toEqual(["shipping_details"]);
    expect(e!.endpoints).toEqual([]); // a path inside a docs link is not an endpoint
    // one sentence that is not on the page sinks the whole quote
    expect(validateEntry({ ...raw, quote: raw.quote + " It also deletes your account." }, page, stripe, URL_S, "links")).toBeNull();
  });

  it("grounds replacements and drops them from endpoints", () => {
    const text = "GET /v2/checkouts/get is replaced by GET /v2/subscriptions/checkouts/get today.";
    const e = validateEntry(
      {
        ...base,
        quote: text,
        endpoints: ["GET /v2/checkouts/get", "GET /v2/subscriptions/checkouts/get"],
        replacements: ["GET /v2/subscriptions/checkouts/get", "GET /v2/invented"],
      },
      text,
      abacate,
      URL_A,
    )!;
    expect(e.endpoints).toEqual([{ method: "GET", path: "/v2/checkouts/get" }]);
    expect(e.replacements).toEqual([{ method: "GET", path: "/v2/subscriptions/checkouts/get" }]);
  });

  it("keeps grounded fields and drops the rest", () => {
    const text = "Removes the payment_method_types parameter from Checkout Sessions today.";
    const e = validateEntry(
      { ...base, quote: text, endpoints: [], fields: ["payment_method_types", "payment_method", "invented_field", 3] },
      text,
      abacate,
      URL_A,
    )!;
    expect(e.fields).toEqual(["payment_method_types"]);
    expect(v({})?.fields).toEqual([]);
  });

  it("keeps a resource only when the quote names it, in links mode too", () => {
    const page = "Checkout Sessions overview.\n\nThe widgets endpoint is removed for every account today.";
    const raw = { ...base, endpoints: [], resources: ["Checkout Sessions"], quote: "The widgets endpoint is removed for every account today." };
    const e = validateEntry(raw, page, stripe, URL_S, "links")!;
    expect(e.resources).toEqual([]);
    expect(e.endpoints).toEqual([]);
    const quoted = validateEntry({ ...raw, quote: "Checkout Sessions overview." }, page, stripe, URL_S, "links")!;
    expect(quoted.resources).toEqual(["Checkout Sessions"]);
  });

  it("accepts markdown-decorated text and normalizes paths", () => {
    expect(v({})?.endpoints).toEqual([{ method: "GET", path: "/v1/widgets/{}" }]);
  });
  it("rejects bad dates and non-objects", () => {
    expect(v({ date: "2026-1-2" })).toBeNull();
    expect(validateEntry("x", md, abacate, URL_A)).toBeNull();
    expect(validateEntry(null, md, abacate, URL_A)).toBeNull();
  });
  it("coerces odd model output", () => {
    const e = v({ kind: "weird", breaking: "yes", endpoints: "nope", resources: null, api_version: null })!;
    expect(e.kind).toBe("other");
    expect(e.breaking).toBe(false);
    expect(e.endpoints).toEqual([]);
    expect(e.resources).toEqual([]);
  });
  it("drops resources not in the vendor map", () => {
    const e = validateEntry({ ...base, endpoints: [], resources: ["Widgets"] }, md, stripe, URL_S)!;
    expect(e.resources).toEqual([]);
    expect(e.endpoints).toEqual([]);
  });
  it("drops mapped resources not in the page", () => {
    const e = validateEntry({ ...base, endpoints: [], resources: ["Checkout Sessions"] }, md, stripe, URL_S)!;
    expect(e.resources).toEqual([]);
    expect(e.endpoints).toEqual([]);
  });
  it("ignores inherited object keys as resources", () => {
    const text = "The constructor field was removed from the widgets payload today.";
    const e = validateEntry(
      { ...base, endpoints: [], resources: ["constructor", "toString", "__proto__"], quote: text },
      text,
      stripe,
      URL_S,
    )!;
    expect(e.resources).toEqual([]);
  });
  it("in page mode, endpoints must be in the entry's own quote", () => {
    const page = "Other note: GET /v1/other is gone. Today the Widgets API drops GET /v1/widgets/:id for good.";
    const e = validateEntry({ ...base, endpoints: ["GET /v1/other", "GET /v1/widgets/:id"] }, page, abacate, URL_A, "page")!;
    expect(e.endpoints).toEqual([{ method: "GET", path: "/v1/widgets/{}" }]);
    const l = validateEntry({ ...base, endpoints: ["GET /v1/other"] }, page, abacate, URL_A, "links")!;
    expect(l.endpoints).toEqual([{ method: "GET", path: "/v1/other" }]);
  });
  it("requires whole-token paths", () => {
    const text = "Now GET /v2/checkouts/get is the new way to fetch one.";
    const e = validateEntry({ ...base, endpoints: ["GET /v2/checkouts"], quote: text }, text, abacate, URL_A)!;
    expect(e.endpoints).toEqual([]);
  });
  it("falls back to any method when the method is not on the page", () => {
    const text = "Now GET /v2/checkouts/get is the new way to fetch one.";
    const e = validateEntry({ ...base, endpoints: ["DELETE /v2/checkouts/get"], quote: text }, text, abacate, URL_A)!;
    expect(e.endpoints).toEqual([{ method: "*", path: "/v2/checkouts/get" }]);
  });
  it("stores scope_prefix as /token/ only", () => {
    const text = "The v1 API shuts down on 2026-01-02 for every widget.";
    expect(validateEntry({ ...base, endpoints: [], quote: text, scope_prefix: "/v1/invented/admin" }, text, abacate, URL_A)?.scope_prefix).toBe("/v1/");
  });
  it("drops entries with a tiny quote", () => {
    expect(validateEntry({ ...base, quote: "v1" }, "v1", abacate, URL_A)).toBeNull();
  });
  it("rejects impossible dates and unsupported sunset years", () => {
    expect(v({ date: "2026-13-45" })).toBeNull();
    expect(v({ sunset_date: "2026-13-45" })?.sunset_date).toBeNull();
    expect(v({ sunset_date: "2031-01-01" })?.sunset_date).toBeNull();
    const text = "Support ends on 2031-01-01 for all of the old widgets.";
    expect(validateEntry({ ...base, endpoints: [], quote: text, sunset_date: "2031-01-01" }, text, abacate, URL_A)?.sunset_date).toBe("2031-01-01");
  });
  it("matches multi-line quotes after collapsing whitespace", () => {
    const text = "The Widgets API\n   drops   GET /v1/widgets/:id\n for good.";
    const e = validateEntry({ ...base, quote: "The Widgets API drops GET /v1/widgets/:id for good." }, text, abacate, URL_A);
    expect(e?.endpoints).toEqual([{ method: "GET", path: "/v1/widgets/{}" }]);
  });
  it("drops scope_prefix whose version is not in the quote", () => {
    const text = "The v1 API shuts down on 2026-01-02 for every widget.";
    const w = (scope_prefix: string) => validateEntry({ ...base, endpoints: [], quote: text, scope_prefix }, text, abacate, URL_A)?.scope_prefix;
    expect(w("/v2/")).toBeNull();
    expect(w("/v1/")).toBe("/v1/");
  });
  it("drops invalid sunset_date and keeps bare entries", () => {
    const e = v({ endpoints: [], sunset_date: "soon" })!;
    expect(e.sunset_date).toBeNull();
    expect(e.endpoints).toEqual([]);
  });
});

describe("exceptions to a scope-wide change", () => {
  it("keeps only excepted paths the page writes", () => {
    const vendor: Vendor = { id: "firecrawl", name: "Firecrawl", docs: [{ url: "https://docs.example/migrate", mode: "page" }], hosts: ["api.firecrawl.dev"] };
    const page = "The v1 API shuts down on December 10, 2026. Calls to /v1/extract or /v1/deep-research are not part of this migration.";
    const e = validateEntry(
      {
        date: "2026-12-10", title: "v1 shuts down", kind: "sunset", breaking: true, endpoints: [], replacements: [], resources: [],
        scope_prefix: "/v1/", sunset_date: "2026-12-10", exceptions: ["/v1/extract", "POST /v1/deep-research", "/v1/agent", "extract"],
        quote: "The v1 API shuts down on December 10, 2026.",
      },
      page, vendor, "https://docs.example/migrate",
    );
    expect(e).toMatchObject({ scope_prefix: "/v1/", sunset_date: "2026-12-10", exceptions: ["/v1/extract", "/v1/deep-research"] });
  });
});

describe("a version shutdown named only by its version", () => {
  it("takes the path prefix from the version name when the quote names it", () => {
    const vendor: Vendor = { id: "firecrawl", name: "Firecrawl", docs: [{ url: "https://docs.example/migrate", mode: "page" }], hosts: ["api.firecrawl.dev"] };
    const raw = {
      date: "2026-12-10", title: "Migrate", kind: "sunset", breaking: true, endpoints: [], replacements: [], resources: [],
      api_version: "v1", scope_prefix: null, sunset_date: "2026-12-10",
      quote: "The v1 scrape and crawl endpoints stop working on December 10, 2026.",
    };
    const page = raw.quote;
    expect(validateEntry(raw, page, vendor, "https://docs.example/migrate")!.scope_prefix).toBe("/v1/");
    expect(validateEntry({ ...raw, kind: "added" }, page, vendor, "https://docs.example/migrate")!.scope_prefix).toBeNull();
    expect(validateEntry({ ...raw, api_version: "v3" }, page, vendor, "https://docs.example/migrate")!.scope_prefix).toBeNull();
  });
});

// Cases from the 2026-12-02 backfill: 18 of 19 scope_prefix values were wrong, and the one real
// shutdown came back with the version in api_version only.
describe("scope_prefix only for a whole-version shutdown", () => {
  const vendor: Vendor = { id: "acme", name: "Acme", docs: [{ url: "https://docs.example/log", mode: "page" }], hosts: ["api.acme.dev"] };
  const scope = (o: Record<string, unknown>) => {
    const raw = { date: "2026-09-10", title: "t", breaking: true, endpoints: [], replacements: [], resources: [], api_version: null, sunset_date: null, ...o };
    return validateEntry(raw, raw.quote as string, vendor, "https://docs.example/log")?.scope_prefix;
  };
  it("drops a version named in a change that is not a shutdown", () => {
    expect(scope({ kind: "removed", scope_prefix: "/v2/", quote: "Removes the deposit_insurance_eligibility parameter from the create method for v2 Financial Accounts." })).toBeNull();
  });
  it("drops a version the quote writes only as the start of one path", () => {
    expect(scope({ kind: "deprecated", scope_prefix: "/v1/", quote: "The /v1/audit-logs endpoint is deprecated; use the v2 or v3 audit logs endpoints instead." })).toBeNull();
  });
  it("drops a prefix that is not a version", () => {
    expect(scope({ kind: "removed", scope_prefix: "/enterprise/", quote: "POST /v2/enterprise/organizations/{org_id}/clone has been removed and now returns `410 Gone`." })).toBeNull();
  });
  it("drops a scope on a change that does not take anything away", () => {
    expect(scope({ kind: "added", scope_prefix: "/v1/", quote: "The v1 API is deprecated in favour of v2, which adds search." })).toBeNull();
  });
  it("keeps a version shutdown given only as api_version /v1/", () => {
    const quote =
      "The v1 API shuts down on December 10, 2026. The v1 scrape, crawl, batch scrape, search, map, and account endpoints stop working on Thursday, December 10, 2026, 15:00 UTC, and from then on they return HTTP 410.";
    expect(scope({ date: "2026-12-10", kind: "removed", api_version: "/v1/", scope_prefix: null, quote })).toBe("/v1/");
  });
});

// 2026-12-02 backfill: 6 of 66 Stripe entries came back dated 2023, while each entry page's URL
// carries the release day (`/changelog/basil/2025-03-31/...`).
describe("an entry page's date", () => {
  const page = fx("stripe-entry.md");
  const raw = { ...JSON.parse(fx("stripe-entry.json")).entries[0], date: "2023-10-01" };
  it("comes from the entry page's URL when it holds a real day", () => {
    const e = validateEntry(raw, page, stripe, "https://docs.example/upgrades/endive/2025-03-31/layout.md", "links")!;
    expect(e.date).toBe("2025-03-31");
    expect(e.id).toBe(entryId("stripe", "2025-03-31", e.quote));
  });
  it("stays the model's on a page-mode page and on a URL without a real day", () => {
    expect(validateEntry(raw, page, stripe, "https://docs.example/upgrades/2025-03-31", "page")!.date).toBe("2023-10-01");
    expect(validateEntry(raw, page, stripe, "https://docs.example/upgrades/2025-02-30/x", "links")!.date).toBe("2023-10-01");
  });
});

// 2026-12-02 backfill: a page that dates its changes only by month ("August 2026") got a
// different made-up day on each read, so the same change was stored twice.
describe("a day the page does not write", () => {
  const devin: Vendor = { id: "devin", name: "Devin", docs: [{ url: "https://docs.example/notes", mode: "page" }], hosts: ["api.devin.ai"] };
  const quote = "POST /v2/enterprise/organizations/{org_id}/clone has been removed and now returns 410 Gone.";
  const day = (page: string, date: string, q = quote) =>
    validateEntry({ date, title: "t", kind: "removed", breaking: true, endpoints: [], replacements: [], resources: [], quote: q }, page, devin, "https://docs.example/notes")?.date;
  it("becomes the first of the month when the page writes only the month", () => {
    expect(day(`## August 2026\n- ${quote}\n`, "2026-08-25")).toBe("2026-08-01");
    expect(day(`## agosto de 2026\n- ${quote}\n`, "2026-08-25")).toBe("2026-08-01");
  });
  it("is kept when the page writes it", () => {
    expect(day(`## August 2026\n- Removed (Aug 25): ${quote}\n`, "2026-08-25")).toBe("2026-08-25");
    expect(day(`## 27 de Nov, 2026\n${quote}\n`, "2026-11-27")).toBe("2026-11-27");
    expect(day(`## November 27, 2026\n${quote}\n`, "2026-11-27")).toBe("2026-11-27");
    expect(day(`## 2026-11-27\n${quote}\n`, "2026-11-27")).toBe("2026-11-27");
    expect(day(`- **Schedules (Sept 10)**: ${quote}\n## September 2026\n`, "2026-09-10")).toBe("2026-09-10");
  });
  it("is kept when the page writes neither the day nor the month", () => {
    expect(day(`${quote}\n`, "2026-08-25")).toBe("2026-08-25");
  });
});
