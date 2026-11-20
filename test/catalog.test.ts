import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CatalogError, entryId, loadCatalog } from "../src/catalog.js";
import { modeFor } from "../src/extract.js";

function tmpProject(): string {
  return mkdtempSync(join(tmpdir(), "vigia-catalog-"));
}

function writeVendor(root: string, file: string, body: string): void {
  const dir = join(root, ".vigia", "vendors");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, file), body);
}

describe("loadCatalog", () => {
  it("loads the built-in vendors sorted by id", () => {
    const vendors = loadCatalog(tmpProject());
    expect(vendors.map((v) => v.id)).toEqual(["abacatepay", "devin", "firecrawl", "resend", "stripe", "workos"]);
    const stripe = vendors.find((v) => v.id === "stripe")!;
    expect(stripe.sdk?.methods["checkout.sessions.create"]).toBe("POST /v1/checkout/sessions");
    expect(stripe.versionPin).toEqual({ property: "apiVersion", header: "Stripe-Version" });
  });

  it("lets a project vendor replace the built-in with the same id", () => {
    const root = tmpProject();
    writeVendor(
      root,
      "stripe.yaml",
      "id: stripe\nname: Stripe\ndocs:\n  - url: https://example.test/log\n    mode: page\nhosts: [api.example.test]\n",
    );
    const stripe = loadCatalog(root).find((v) => v.id === "stripe")!;
    expect(stripe.hosts).toEqual(["api.example.test"]);
    expect(stripe.sdk).toBeUndefined();
  });

  it("throws CatalogError naming the file when hosts is missing", () => {
    const root = tmpProject();
    writeVendor(
      root,
      "broken.yaml",
      "id: broken\nname: Broken\ndocs:\n  - url: https://example.test/log\n    mode: page\n",
    );
    expect(() => loadCatalog(root)).toThrow(CatalogError);
    expect(() => loadCatalog(root)).toThrow(/broken\.yaml/);
  });
});

describe("built-in stripe entryLink", () => {
  const stripe = loadCatalog(tmpProject()).find((v) => v.id === "stripe")!;
  const re = new RegExp(stripe.docs[0].entryLink!);
  const real = "https://docs.stripe.com/changelog/endive/2026-10-28/wero-bank-redirect-payment-method-support";

  it("matches real entry links, with or without .md", () => {
    expect(re.test(real)).toBe(true);
    expect(re.test(real + ".md")).toBe(true);
  });

  it("makes a real-shape entry page a links-mode page", () => {
    expect(modeFor(stripe, "https://docs.stripe.com/changelog/endive/2026-10-28/removes-payment-method-types")).toBe("links");
  });

  it("does not match the index, a release page or an anchor", () => {
    for (const u of ["https://docs.stripe.com/changelog", "https://docs.stripe.com/changelog/endive", "https://docs.stripe.com/changelog#x"]) {
      expect(re.test(u)).toBe(false);
    }
  });
});

describe("entryId", () => {
  it("is 8 lowercase hex chars and stable", () => {
    const id = entryId("stripe", "2026-10-28", "x");
    expect(id).toMatch(/^[0-9a-f]{8}$/);
    expect(entryId("stripe", "2026-10-28", "x")).toBe(id);
    expect(entryId("stripe", "2026-10-28", "y")).not.toBe(id);
  });

  it("hashes vendor|date|normalized quote", () => {
    const q = "Removes the `payment_method_types`  parameter.";
    const want = createHash("sha256").update("stripe|2026-10-28|removes the paymentmethodtypes parameter.").digest("hex").slice(0, 8);
    expect(entryId("stripe", "2026-10-28", q)).toBe(want);
    expect(entryId("stripe", "2026-10-28", "REMOVES the **payment_method_types**\nparameter.")).toBe(want);
  });
});
