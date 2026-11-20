import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { inventory } from "../src/inventory.js";
import type { Vendor } from "../src/types.js";

const pay: Vendor = {
  id: "payco",
  name: "PayCo",
  docs: [{ url: "https://docs.payco.test/changelog", mode: "page" }],
  hosts: ["api.payco.test"],
  sdk: {
    package: "payco",
    methods: { "charges.create": "POST /v1/charges", "customers.retrieve": "GET /v1/customers/:id" },
  },
};

function project(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "vigia-cross-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

const lines = (dir: string, via?: string) =>
  inventory(dir, [pay])
    .filter((s) => !via || s.via === via)
    .map((s) => `${s.file}:${s.line} ${s.via} ${s.method} ${s.path}`);

describe("SDK client used across files", () => {
  it("follows a named export through a relative import", () => {
    const dir = project({
      "src/lib/payco.ts": 'import PayCo from "payco";\nexport const payco = new PayCo(process.env.K!);\n',
      "src/routes/pay.ts": 'import { payco as p } from "../lib/payco";\nexport const go = () => p.charges.create({ amount: 1 });\n',
    });
    expect(lines(dir)).toEqual(["src/routes/pay.ts:2 sdk POST /v1/charges"]);
  });

  it("follows a default export, an export list and an alias import", () => {
    const dir = project({
      "src/lib/payco.ts": 'import PayCo from "payco";\nconst client = new PayCo("k");\nexport default client;\nexport { client as payco };\n',
      "src/a.ts": 'import payco from "@/lib/payco";\nexport const a = (id: string) => payco.customers.retrieve(id);\n',
      "src/b.ts": 'import { payco } from "~/lib/payco.js";\nexport const b = () => payco.charges.create({});\n',
    });
    expect(lines(dir)).toEqual(["src/a.ts:2 sdk GET /v1/customers/{}", "src/b.ts:2 sdk POST /v1/charges"]);
  });

  it("follows a factory function and CommonJS exports", () => {
    const dir = project({
      "lib/client.js": 'const PayCo = require("payco");\nfunction getPayco() {\n  return new PayCo(process.env.K);\n}\nmodule.exports = { getPayco };\n',
      "lib/single.js": 'const PayCo = require("payco");\nmodule.exports = new PayCo("k");\n',
      "a.js": 'const { getPayco } = require("./lib/client");\nasync function a() {\n  const payco = await getPayco();\n  return payco.charges.create({});\n}\n',
      "b.js": 'const payco = require("./lib/single");\nexports.b = () => payco.charges.create({});\n',
      "c.js": 'const { getPayco } = require("./lib/client");\nexports.c = () => getPayco().charges.create({});\n',
    });
    expect(lines(dir)).toEqual(["a.js:4 sdk POST /v1/charges", "b.js:2 sdk POST /v1/charges", "c.js:2 sdk POST /v1/charges"]);
  });

  it("reads a client kept on a class and one assigned after its declaration", () => {
    const dir = project({
      "svc.ts": [
        'import PayCo from "payco";',
        "export class Billing {",
        "  private payco = new PayCo('k');",
        "  private other: PayCo;",
        "  constructor() {",
        "    this.other = new PayCo('k2');",
        "  }",
        "  one() {",
        "    return this.payco.charges.create({});",
        "  }",
        "  two() {",
        "    return this.other.charges.create({});",
        "  }",
        "}",
        "let lazy: PayCo | undefined;",
        "export function three() {",
        "  lazy = new PayCo('k');",
        "  return lazy.charges.create({});",
        "}",
      ].join("\n"),
    });
    expect(lines(dir)).toEqual(["svc.ts:9 sdk POST /v1/charges", "svc.ts:12 sdk POST /v1/charges", "svc.ts:18 sdk POST /v1/charges"]);
  });

  it("reads a client made conditionally", () => {
    const dir = project({
      "lib/payco.ts": 'import PayCo from "payco";\nexport const payco = process.env.K ? new PayCo(process.env.K) : null;\nconst g = globalThis as any;\nexport const cached = g.payco ?? new PayCo("k");\n',
      "a.ts": 'import { payco, cached } from "./lib/payco";\nexport const a = () => payco!.charges.create({});\nexport const b = () => cached.charges.create({});\n',
    });
    expect(lines(dir)).toEqual(["a.ts:2 sdk POST /v1/charges", "a.ts:3 sdk POST /v1/charges"]);
  });

  it("does not take a local file for the SDK package, nor another package's client", () => {
    const dir = project({
      "payco.ts": "export const payco = { charges: { create: () => 1 } };\n",
      "a.ts": 'import { payco } from "./payco";\nexport const a = () => payco.charges.create();\n',
      "b.ts": 'import Other from "other";\nconst payco = new Other();\nexport const b = () => payco.charges.create();\n',
    });
    expect(lines(dir)).toEqual([]);
  });
});

describe("HTTP clients with a base URL", () => {
  it("reads axios.create({ baseURL }) calls, in the file and through an import", () => {
    const dir = project({
      "api.js": 'const axios = require("axios");\nconst api = axios.create({ baseURL: "https://api.payco.test/v1", headers: {} });\nmodule.exports = { api };\nexports.pix = (data) => api.post("/pix/create", data);\n',
      "use.ts": 'import { api } from "./api";\nexport const get = (id: string) => api.get(`/charges/${id}`);\nexport const any = () => api.request({ url: "/refunds", method: "delete" });\n',
    });
    expect(lines(dir)).toEqual([
      "api.js:4 url POST /v1/pix/create",
      "use.ts:2 url GET /v1/charges/{}",
      "use.ts:3 url DELETE /v1/refunds",
    ]);
  });

  it("ignores clients whose base URL is another host", () => {
    const dir = project({
      "api.ts": 'import axios from "axios";\nconst api = axios.create({ baseURL: "https://api.else.test/v1" });\nexport const x = () => api.get("/charges");\n',
    });
    expect(lines(dir)).toEqual([]);
  });
});

describe("wrapper functions", () => {
  it("reports each caller of a wrapper with its own path and method", () => {
    const dir = project({
      "lib/payco.ts": [
        'const BASE = "https://api.payco.test/v2";',
        "export async function request(path: string, init: RequestInit = {}) {",
        "  return fetch(`${BASE}${path}`, { ...init, headers: { a: 'b' } });",
        "}",
        'export const list = () => request("/charges/list");',
      ].join("\n"),
      "use.ts": [
        'import { request } from "./lib/payco";',
        'export const make = () => request("/charges/create", { method: "POST", body: "{}" });',
        "export const dyn = (p: string) => request(p);",
      ].join("\n"),
    });
    expect(lines(dir)).toEqual(["lib/payco.ts:5 url GET /v2/charges/list", "use.ts:2 url POST /v2/charges/create"]);
  });

  it("reads the method from a wrapper parameter and string concatenation", () => {
    const dir = project({
      "c.ts": [
        'const BASE = "https://api.payco.test/v1";',
        "async function call(method: string, path: string, body?: unknown) {",
        "  return fetch(BASE + path, { method, body: JSON.stringify(body) });",
        "}",
        'export const a = () => call("POST", "/charges", { amount: 1 });',
        "class Client {",
        "  private async send(path: string) {",
        "    return fetch(`https://api.payco.test/v1${path}`, { method: 'DELETE' });",
        "  }",
        "  drop(id: string) {",
        "    return this.send(`/charges/${id}`);",
        "  }",
        "}",
      ].join("\n"),
    });
    expect(lines(dir)).toEqual(["c.ts:5 url POST /v1/charges", "c.ts:11 url DELETE /v1/charges/{}"]);
  });

  it("keeps the wrapper's own line when no caller can be read", () => {
    const dir = project({
      "c.ts": 'export const call = (path: string) => fetch(`https://api.payco.test/v1${path}`);\nexport const a = (p: string) => call(p);\n',
    });
    const sites = inventory(dir, [pay]);
    expect(sites.map((s) => `${s.file}:${s.line} ${s.vendor}`)).toEqual(["c.ts:1 payco"]);
  });
});

describe("webhook events", () => {
  it("lists handled event names in files that mention the vendor", () => {
    const dir = project({
      "hooks/payco.ts": [
        "export function handle(event: { type: string }) {",
        "  switch (event.type) {",
        '    case "charge.succeeded":',
        "      return 1;",
        '    case "customer.subscription.deleted":',
        "      return 2;",
        "  }",
        '  if (event.type === "invoice.paid") return 3;',
        '  return ["refund.created"].includes(event.type);',
        "}",
      ].join("\n"),
      "other.ts": 'export const f = (t: string) => t === "charge.succeeded";\n',
    });
    const events = inventory(dir, [pay]).filter((s) => s.via === "event");
    expect(events.map((s) => `${s.file}:${s.line} ${s.event}`)).toEqual([
      "hooks/payco.ts:3 charge.succeeded",
      "hooks/payco.ts:5 customer.subscription.deleted",
      "hooks/payco.ts:8 invoice.paid",
      "hooks/payco.ts:9 refund.created",
    ]);
  });
});

describe("reads of a changed field", () => {
  const files = {
    "hook.ts": [
      'import PayCo from "payco";',
      "const payco = new PayCo('k');",
      "export async function done(id: string) {",
      "  const c = await payco.customers.retrieve(id);",
      "  const { shipping_details: ship } = c;",
      '  return [c.shipping_details, c["charges"], ship, payco.charges.create({})];',
      "}",
    ].join("\n"),
    "other.ts": "export const f = (x: any) => x.shipping_details;\n",
  };

  it("lists reads of watched fields only in files that use the vendor, and never the SDK's own members", () => {
    const dir = project(files);
    const reads = new Map([["payco", new Set(["shipping_details", "charges"])]]);
    const got = inventory(dir, [pay], undefined, { reads }).filter((s) => s.via === "read");
    expect(got.map((s) => `${s.file}:${s.line} ${s.field}`)).toEqual([
      "hook.ts:5 shipping_details",
      "hook.ts:6 shipping_details",
      "hook.ts:6 charges",
    ]);
  });

  it("reports no reads unless asked", () => {
    expect(inventory(project(files), [pay]).filter((s) => s.via === "read")).toEqual([]);
  });
});

describe("arguments kept in a const", () => {
  it("reads the keys of a const object passed to a call", () => {
    const dir = project({
      "a.ts": [
        'import PayCo from "payco";',
        "const payco = new PayCo('k');",
        "const params = { amount: 1, payment_method_types: ['card'] };",
        "export const a = () => payco.charges.create(params);",
        "export const b = (p: object) => payco.charges.create(p);",
      ].join("\n"),
    });
    const [a, b] = inventory(dir, [pay]);
    expect(a.argKeys).toEqual(["amount", "payment_method_types"]);
    expect(a.keyLines).toEqual({ amount: 3, payment_method_types: 3 });
    expect(b.argKeys).toBeNull();
  });
});
