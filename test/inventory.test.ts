import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { inventory } from "../src/inventory.js";
import type { Vendor } from "../src/types.js";

const root = fileURLToPath(new URL("./fixtures/app/", import.meta.url));

const vendors: Vendor[] = [
  {
    id: "abacatepay",
    name: "AbacatePay",
    docs: [{ url: "https://docs.abacatepay.com", mode: "page" }],
    hosts: ["api.abacatepay.com"],
  },
  {
    id: "stripe",
    name: "Stripe",
    docs: [{ url: "https://docs.stripe.com", mode: "page" }],
    hosts: ["api.stripe.com"],
    sdk: { package: "stripe", methods: { "checkout.sessions.create": "POST /v1/checkout/sessions" } },
    versionPin: { property: "apiVersion", header: "Stripe-Version" },
  },
];

describe("inventory", () => {
  it("finds url, sdk and version call sites", () => {
    const sites = inventory(root, vendors);
    expect(sites).toHaveLength(4);
    expect(sites.every((s) => s.file === "src/pay.ts")).toBe(true);
    expect(sites.map((s) => s.line)).toEqual([6, 10, 13, 16]);
    expect(sites[0]).toMatchObject({ vendor: "abacatepay", via: "url", method: "POST", path: "/v1/billing/create" });
    expect(sites[1]).toMatchObject({ vendor: "abacatepay", via: "url", method: "GET", path: "/v2/checkouts/get" });
    expect(sites[2]).toMatchObject({ vendor: "stripe", via: "version", version: "2024-06-20", path: null, method: "*" });
    expect(sites[3]).toMatchObject({
      vendor: "stripe",
      via: "sdk",
      method: "POST",
      path: "/v1/checkout/sessions",
      sdkMethod: "checkout.sessions.create",
    });
    expect(sites[0].snippet).toContain("fetch(");
  });

  it("collects argument keys", () => {
    const dir = mkdtempSync(join(tmpdir(), "vigia-inv-"));
    writeFileSync(
      join(dir, "a.ts"),
      [
        'import Stripe from "stripe";',
        'const stripe = new Stripe(k);',
        'stripe.checkout.sessions.create({ mode: "payment", line_items: [{ price: "p", quantity: 1 }] });',
        "stripe.checkout.sessions.create(params);",
        'stripe.checkout.sessions.create({ ...base, mode: "x" });',
        'stripe.checkout.sessions.create({ "payment_method_types": ["card"], mode });',
        'fetch("https://api.abacatepay.com/v1/x", { method: "POST", body: JSON.stringify({ amount: 1, nested: { deep: true } }) });',
        'fetch("https://api.abacatepay.com/v1/x", { body: JSON.stringify(data) });',
        'fetch("https://api.abacatepay.com/v1/x");',
        'stripe.checkout.sessions.create({ mode: "payment", line_items: items.map(i => ({ price: i.p, quantity: 1 })) });',
        "",
      ].join("\n"),
    );
    const sites = inventory(dir, vendors);
    expect(sites).toHaveLength(8);
    expect(sites[7].argKeys).toEqual(expect.arrayContaining(["mode", "line_items"]));
    expect([...sites[0].argKeys!].sort()).toEqual(["line_items", "mode", "price", "quantity"]);
    expect(sites[1].argKeys).toBeNull();
    expect(sites[2].argKeys).toBeNull();
    expect([...sites[3].argKeys!].sort()).toEqual(["mode", "payment_method_types"]);
    expect([...sites[4].argKeys!].sort()).toEqual(["amount", "body", "deep", "method", "nested"]);
    expect(sites[5].argKeys).toBeNull();
    expect(sites[6].argKeys).toEqual([]);
  });

  it("leaves argKeys null on version sites", () => {
    const sites = inventory(root, vendors);
    expect(sites[2].via).toBe("version");
    expect(sites[2].argKeys).toBeNull();
  });

  it("records the call's end line and each key's first line", () => {
    const dir = mkdtempSync(join(tmpdir(), "vigia-inv-"));
    writeFileSync(
      join(dir, "a.ts"),
      [
        'import Stripe from "stripe";',
        "const stripe = new Stripe(k);",
        "stripe.checkout.sessions.create({",
        '  mode: "payment",',
        '  payment_method_types: ["card"],',
        "});",
        "fetch(",
        '  "https://api.abacatepay.com/v1/x",',
        '  { method: "POST" },',
        ");",
        "",
      ].join("\n"),
    );
    const [sdk, url] = inventory(dir, vendors);
    expect(sdk).toMatchObject({ via: "sdk", line: 3, endLine: 6 });
    expect({ ...sdk.keyLines }).toEqual({ mode: 4, payment_method_types: 5 });
    expect(url).toMatchObject({ via: "url", line: 8, endLine: 10 });
    expect(inventory(root, vendors).find((s) => s.via === "version")).toMatchObject({ line: 13, endLine: 13 });
  });

  it("records * when the fetch method cannot be read, and infers .get/.post/... verbs", () => {
    const dir = mkdtempSync(join(tmpdir(), "vigia-inv-"));
    const U = '"https://api.abacatepay.com/v1/x"';
    writeFileSync(
      join(dir, "a.ts"),
      [
        `fetch(${U});`,
        `fetch(${U}, init);`,
        `fetch(${U}, { ...init });`,
        `fetch(${U}, { method: verb });`,
        `fetch(${U}, { method });`,
        `fetch(${U}, { method: "delete" });`,
        `fetch(${U}, { headers: {} });`,
        `client.post(${U}, body);`,
        `this.http.patch(${U});`,
        `got(${U});`,
        "",
      ].join("\n"),
    );
    expect(inventory(dir, vendors).map((s) => s.method)).toEqual(["GET", "*", "*", "*", "*", "DELETE", "GET", "POST", "PATCH", "*"]);
  });

  it("scans .jsx, .mts and .cts files", () => {
    const dir = mkdtempSync(join(tmpdir(), "vigia-inv-"));
    writeFileSync(join(dir, "a.jsx"), 'export const A = () => <b onClick={() => fetch("https://api.abacatepay.com/v1/x")} />;\n');
    writeFileSync(join(dir, "b.mts"), 'fetch("https://api.abacatepay.com/v1/x");\n');
    writeFileSync(join(dir, "c.cts"), 'fetch("https://api.abacatepay.com/v1/x");\n');
    expect(inventory(dir, vendors).map((s) => s.file)).toEqual(["a.jsx", "b.mts", "c.cts"]);
  });

  it("unwraps casts around literals", () => {
    const dir = mkdtempSync(join(tmpdir(), "vigia-inv-"));
    writeFileSync(
      join(dir, "a.ts"),
      [
        'import Stripe from "stripe";',
        'const a = new Stripe(k, { apiVersion: "2024-06-20" as never });',
        'const b = new Stripe(k, { apiVersion: ("2024-06-20" as Stripe.LatestApiVersion) });',
        'const c = new Stripe(k, { apiVersion: <any>"2024-06-21" });',
        'const d = new Stripe(k, { apiVersion: "2024-06-22"! satisfies string });',
        'fetch(("https://api.abacatepay.com/v1/x") as string);',
        "",
      ].join("\n"),
    );
    const sites = inventory(dir, vendors);
    expect(sites.filter((s) => s.via === "version").map((s) => s.version)).toEqual([
      "2024-06-20",
      "2024-06-20",
      "2024-06-21",
      "2024-06-22",
    ]);
    expect(sites.filter((s) => s.via === "url")).toHaveLength(1);
  });

  it("ignores node_modules", () => {
    expect(inventory(root, vendors).some((s) => s.file.includes("node_modules"))).toBe(false);
  });

  it("limits the scan to given files", () => {
    expect(inventory(root, vendors, ["src/pay.ts"])).toHaveLength(4);
    expect(inventory(root, vendors, ["src/none.ts"])).toHaveLength(0);
  });

  it("ignores host mentions that are not URLs", () => {
    const dir = mkdtempSync(join(tmpdir(), "vigia-inv-"));
    writeFileSync(
      join(dir, "a.ts"),
      [
        'console.log("calling api.stripe.com failed");',
        "logger.info(`retry https://api.stripe.com/v1/charges ${x}`);",
        'new Error("api.stripe.com down");',
        'fetch("https://api.stripe.com.evil.test/v1/x");',
        'fetch("https://notapi.stripe.com/v1/x");',
        "fetch(`https://${h}.stripe.com/v1/x`);",
        '// fetch("https://api.stripe.com/v1/x")',
        "",
      ].join("\n"),
    );
    expect(inventory(dir, vendors)).toHaveLength(0);
  });

  it("matches host case-insensitively with a port", () => {
    const dir = mkdtempSync(join(tmpdir(), "vigia-inv-"));
    writeFileSync(join(dir, "a.ts"), 'fetch("https://API.stripe.com:443/v1/x");\naxios.post("https://api.abacatepay.com/v1/billing/create");\n');
    const sites = inventory(dir, vendors);
    expect(sites).toHaveLength(2);
    expect(sites[0]).toMatchObject({ vendor: "stripe", method: "GET", path: "/v1/x" });
    expect(sites[1]).toMatchObject({ vendor: "abacatepay", method: "POST", path: "/v1/billing/create" });
  });

  it("normalizes, dedupes and filters files", () => {
    const sites = inventory(root, vendors, ["./src/pay.ts", "src/pay.ts", "../outside.ts"]);
    expect(sites).toHaveLength(4);
    expect(sites.every((s) => s.file === "src/pay.ts")).toBe(true);
    expect(inventory(root, vendors, ["node_modules/x/index.js"])).toHaveLength(0);
  });

  it("skips tests/arnx at any depth", () => {
    const dir = mkdtempSync(join(tmpdir(), "vigia-inv-"));
    mkdirSync(join(dir, "pkg/tests/arnx"), { recursive: true });
    writeFileSync(join(dir, "pkg/tests/arnx/a.ts"), 'fetch("https://api.stripe.com/v1/x");\n');
    expect(inventory(dir, vendors)).toHaveLength(0);
  });
});
