import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { main } from "../src/cli.js";
import { lockRules, versionRules, writeLock } from "../src/lock.js";
import { writeStore } from "../src/store.js";
import type { ChangeEntry, Vendor } from "../src/types.js";
import { loadCatalog } from "../src/catalog.js";

const FIXTURE = join(import.meta.dirname, "fixtures", "app");
const TMP = join(import.meta.dirname, ".tmp");

const base: ChangeEntry = {
  id: "aaaa0001",
  vendor: "abacatepay",
  date: "2026-10-10",
  title: "v1 sunset",
  kind: "sunset",
  breaking: true,
  endpoints: [],
  replacements: [],
  fields: [],
  resources: [],
  api_version: null,
  scope_prefix: "/v1/",
  sunset_date: "2028-03-01",
  quote: "A v1 continuará funcionando até 1º de março de 2028.",
  url: "https://docs.abacatepay.com/pages/changelog",
};
const moved: ChangeEntry = {
  ...base,
  id: "aaaa0002",
  date: "2026-09-23",
  title: "Checkout moved",
  kind: "changed",
  endpoints: [{ method: "GET", path: "/v2/checkouts/get" }],
  scope_prefix: null,
  sunset_date: null,
};
const stripeEntry: ChangeEntry = {
  ...base,
  id: "bbbb0001",
  vendor: "stripe",
  title: "Sessions changed",
  kind: "removed",
  endpoints: [{ method: "POST", path: "/v1/checkout/sessions" }],
  api_version: "2025-09-30.clover",
  scope_prefix: null,
  sunset_date: null,
};

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

let n = 0;
function project(entries: ChangeEntry[], vitest = true): string {
  const root = join(TMP, `lock-${process.pid}-${n++}`);
  dirs.push(root);
  mkdirSync(TMP, { recursive: true });
  cpSync(FIXTURE, root, { recursive: true });
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({ name: "app", type: "module", devDependencies: vitest ? { vitest: "*" } : {} }),
  );
  writeFileSync(join(root, "vitest.config.mjs"), 'export default { test: { include: ["tests/**/*.test.ts"] } };\n');
  for (const v of new Set(entries.map((e) => e.vendor))) {
    writeStore(root, { schema_version: 1, vendor: v, pages: {}, entries: entries.filter((e) => e.vendor === v) });
  }
  return root;
}

/** Writes the lock, puts it where arnx runs it, and runs it with vitest. */
function lockAndRun(root: string, id: string, version = false) {
  const rel = writeLock(root, id, { workdir: ".", version });
  const dest = join(root, "tests", "arnx");
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  writeFileSync(join(dest, rel.split("/").pop()!), readFileSync(join(root, rel)));
  const r = spawnSync("npx", ["vitest", "run", "tests/arnx"], { cwd: root, encoding: "utf8", timeout: 60_000 });
  return { code: r.status, text: `${r.stdout}\n${r.stderr}` };
}

function edit(root: string, from: string | RegExp, to: string) {
  const f = join(root, "src", "pay.ts");
  writeFileSync(f, readFileSync(f, "utf8").replace(from, to));
}

describe("writeLock paths", () => {
  it("collapses workdir . and nests other workdirs", () => {
    const root = project([base]);
    expect(writeLock(root, base.id, { workdir: "." })).toBe(
      ".arnx/tests/tests/arnx/vigia-abacatepay-aaaa0001.test.ts",
    );
    expect(writeLock(root, base.id, { workdir: "api" })).toBe(
      ".arnx/tests/api/tests/arnx/vigia-abacatepay-aaaa0001.test.ts",
    );
    expect(existsSync(join(root, ".arnx/tests/api/tests/arnx/vigia-abacatepay-aaaa0001.test.ts"))).toBe(true);
  });

  it("uses node:test when the workdir has no vitest", () => {
    const root = project([base], false);
    const text = readFileSync(join(root, writeLock(root, base.id, { workdir: "." })), "utf8");
    expect(text).toContain('from "node:test"');
    expect(text).toContain("node:assert/strict");
    expect(text).not.toContain('"vitest"');
  });

  it("uses vitest when the workdir package.json has it", () => {
    const root = project([base]);
    expect(readFileSync(join(root, writeLock(root, base.id, { workdir: "." })), "utf8")).toContain('from "vitest"');
  });

  it("rejects a workdir outside the project", () => {
    const root = project([base]);
    expect(() => writeLock(root, base.id, { workdir: "../x" })).toThrow("workdir outside project");
  });

  it("throws on unknown entry and on nothing to lock", () => {
    const root = project([{ ...base, id: "cccc0001", kind: "added", scope_prefix: null }]);
    expect(() => writeLock(root, "nope", { workdir: "." })).toThrow("unknown entry: nope");
    expect(() => writeLock(root, "cccc0001", { workdir: "." })).toThrow("nothing to lock for cccc0001");
  });

  it("a pin-only entry points to --version and writes a -version lock", () => {
    const pinOnly: ChangeEntry = { ...stripeEntry, id: "cccc0002", endpoints: [] };
    const root = project([pinOnly]);
    expect(() => writeLock(root, "cccc0002", { workdir: "." })).toThrow(
      "nothing to lock for cccc0002 (use --version for the API version pin)",
    );
    expect(writeLock(root, "cccc0002", { workdir: ".", version: true })).toBe(
      ".arnx/tests/tests/arnx/vigia-stripe-cccc0002-version.test.ts",
    );
  });
});

describe("lockRules", () => {
  const vendors = loadCatalog(FIXTURE);
  const stripe = vendors.find((v) => v.id === "stripe") as Vendor;

  it("builds sdk rules and never a version rule", () => {
    const rules = lockRules(stripeEntry, stripe);
    expect(rules.some((r) => r.all[0] === "\\.checkout\\.sessions\\.create\\s*\\(")).toBe(true);
    expect(rules.some((r) => r.minDate)).toBe(false);
  });

  it("builds a version-only rule anchored to the sdk import", () => {
    const [v, ...more] = versionRules(stripeEntry, stripe);
    expect(more).toEqual([]);
    expect(v.minDate).toBe("2025-09-30");
    const all = (t: string) => v.all.every((s) => new RegExp(s, "m").test(t));
    expect(all('import Stripe from "stripe";\nnew Stripe(k, { apiVersion: "2024-06-20" });')).toBe(true);
    expect(all('const S = require("stripe");\nnew S(k, { apiVersion: "2024-06-20" });')).toBe(true);
    expect(all('makeClient({ apiVersion: "2023-01-01" });')).toBe(false);
    expect(all('import x from "stripe-mock";\nmakeClient({ apiVersion: "2023-01-01" });')).toBe(false);
  });
});

describe("field rules", () => {
  const stripe = loadCatalog(FIXTURE).find((v) => v.id === "stripe") as Vendor;
  const fieldEntry: ChangeEntry = { ...stripeEntry, id: "bbbb0002", api_version: null, fields: ["payment_method_types"] };

  it("adds a field regex to endpoint and sdk rules", () => {
    const rules = lockRules(fieldEntry, stripe);
    const sdk = rules.find((r) => r.label === "checkout.sessions.create()")!;
    expect(sdk.all).toHaveLength(2);
    const re = new RegExp(sdk.all[1]);
    expect(re.test('{ payment_method_types: ["card"] }')).toBe(true);
    expect(re.test('{ "payment_method_types": ["card"] }')).toBe(true);
    expect(re.test('{ mode: "payment" }')).toBe(false);
    expect(lockRules(stripeEntry, stripe).find((r) => r.label === "checkout.sessions.create()")!.all).toHaveLength(1);
  });

  it("builds the key regex from the last segment of a dotted field", () => {
    const e: ChangeEntry = { ...fieldEntry, fields: ["payment_method_options.card.request_three_d_secure", "line_items[].price"] };
    const sdk = lockRules(e, stripe).find((r) => r.label === "checkout.sessions.create()")!;
    const re = new RegExp(sdk.all[1]);
    expect(re.test("{ card: { request_three_d_secure: 'any' } }")).toBe(true);
    expect(re.test("{ price: 1 }")).toBe(true);
    expect(re.test("{ mode: 1 }")).toBe(false);
  });

  it("fails on a dotted field's key", () => {
    const e: ChangeEntry = { ...fieldEntry, id: "bbbb0003", fields: ["payment_method_options.card.request_three_d_secure"] };
    const root = project([e]);
    edit(root, "sessions.create({})", 'sessions.create({ mode: "payment" })');
    expect(lockAndRun(root, e.id).code).toBe(0);
    edit(root, 'sessions.create({ mode: "payment" })', "sessions.create({ payment_method_options: { card: { request_three_d_secure: 'any' } } })");
    expect(lockAndRun(root, e.id).code).not.toBe(0);
  }, 120_000);

  it("passes without the field and fails with file:line when it is passed", () => {
    const root = project([fieldEntry]);
    edit(root, "sessions.create({})", 'sessions.create({ mode: "payment" })');
    expect(lockAndRun(root, fieldEntry.id).code).toBe(0);
    edit(root, 'sessions.create({ mode: "payment" })', 'sessions.create({ payment_method_types: ["card"] })');
    const bad = lockAndRun(root, fieldEntry.id);
    expect(bad.code).not.toBe(0);
    expect(bad.text).toContain("src/pay.ts:");
  }, 120_000);
});

describe("lock regexes", () => {
  const abacate = loadCatalog(FIXTURE).find((v) => v.id === "abacatepay") as Vendor;
  const hit = (e: ChangeEntry, text: string) =>
    lockRules(e, abacate).some((r) => r.all.every((s) => new RegExp(s, "m").test(text)));

  it("accepts a ${qs} tail after the path", () => {
    expect(hit(moved, 'fetch(`https://api.abacatepay.com/v2/checkouts/get${qs}`)')).toBe(true);
    expect(hit(moved, 'fetch(`https://api.abacatepay.com/v2/checkouts/getx`)')).toBe(false);
  });

  it("needs a left boundary on the host", () => {
    expect(hit(moved, 'fetch("https://xapi.abacatepay.com/v2/checkouts/get")')).toBe(false);
    expect(hit(moved, 'fetch("https://api.abacatepay.com/v2/checkouts/get")')).toBe(true);
  });

  it("anchors a single-segment endpoint", () => {
    const one: ChangeEntry = { ...moved, endpoints: [{ method: "GET", path: "/v2" }] };
    expect(hit(one, 'fetch("https://api.abacatepay.com/v2/other")')).toBe(false);
    expect(hit(one, 'fetch("https://api.abacatepay.com/v2?x=1")')).toBe(true);
  });

  it("ignores replacements", () => {
    const e: ChangeEntry = { ...moved, replacements: [{ method: "GET", path: "/v2/subscriptions/checkouts/get" }] };
    expect(hit(e, 'fetch("https://api.abacatepay.com/v2/subscriptions/checkouts/get")')).toBe(false);
  });
});

describe("generated lock under vitest", () => {
  it("fails on the v1 sunset with file:line, passes after migrating", () => {
    const root = project([base]);
    const bad = lockAndRun(root, base.id);
    expect(bad.code).not.toBe(0);
    expect(bad.text).toContain("src/pay.ts:3");
    expect(bad.text).toContain("A v1 continuará");
    expect(bad.text).toContain("https://docs.abacatepay.com/pages/changelog");
    edit(root, 'api.abacatepay.com/v1"', 'api.abacatepay.com/v2"');
    expect(lockAndRun(root, base.id).code).toBe(0);
  }, 120_000);

  it("fails on a same-file const base call, passes with v2", () => {
    const entry: ChangeEntry = {
      ...base,
      id: "aaaa0003",
      kind: "removed",
      scope_prefix: null,
      endpoints: [{ method: "POST", path: "/v1/billing/create" }],
    };
    const root = project([entry]);
    const bad = lockAndRun(root, entry.id);
    expect(bad.code).not.toBe(0);
    expect(bad.text).toContain("src/pay.ts:6");
    edit(root, 'api.abacatepay.com/v1"', 'api.abacatepay.com/v2"');
    expect(lockAndRun(root, entry.id).code).toBe(0);
  }, 120_000);

  it("moved endpoint fails on the old path, passes on the new one", () => {
    const root = project([moved]);
    const bad = lockAndRun(root, moved.id);
    expect(bad.code).not.toBe(0);
    expect(bad.text).toContain("src/pay.ts:10");
    edit(root, "/v2/checkouts/get", "/v2/subscriptions/checkouts/get");
    expect(lockAndRun(root, moved.id).code).toBe(0);
  }, 120_000);

  it("does not match its own text when copied into a scanned file", () => {
    const root = project([moved, base]);
    rmSync(join(root, "src"), { recursive: true });
    mkdirSync(join(root, "src"));
    for (const e of [moved, base]) {
      const text = readFileSync(join(root, writeLock(root, e.id, { workdir: "." })), "utf8");
      writeFileSync(join(root, "src", `lockcopy-${e.id}.ts`), text);
    }
    expect(lockAndRun(root, moved.id).code).toBe(0);
    expect(lockAndRun(root, base.id).code).toBe(0);
  }, 120_000);

  it("scans .jsx, .mts and .cts files", () => {
    const root = project([base]);
    rmSync(join(root, "src", "pay.ts"));
    writeFileSync(join(root, "src", "a.mts"), 'fetch("https://api.abacatepay.com/v1/x");\n');
    writeFileSync(join(root, "src", "b.cts"), 'fetch("https://api.abacatepay.com/v1/x");\n');
    writeFileSync(join(root, "src", "c.jsx"), 'fetch("https://api.abacatepay.com/v1/x");\n');
    const r = lockAndRun(root, base.id);
    expect(r.code).not.toBe(0);
    for (const f of ["src/a.mts:1", "src/b.cts:1", "src/c.jsx:1"]) expect(r.text).toContain(f);
  }, 120_000);

  it("on a CRLF file, a path that ends its line still fails with file:line (fallback)", () => {
    const root = project([moved]);
    writeFileSync(join(root, "src", "pay.ts"), "export const a = 1;\r\nexport const r = fetch(`https://api.abacatepay.com/v2/checkouts/get\r\n?id=1`);\r\n");
    const r = lockAndRun(root, moved.id);
    expect(r.code).not.toBe(0);
    expect(r.text).toContain("src/pay.ts:2");
  }, 120_000);

  it("fails with file:line when a path is split across lines", () => {
    const root = project([moved]);
    writeFileSync(
      join(root, "src", "pay.ts"),
      'const u = "https://api.abacatepay.com/v2" +\n  "/checkouts" +\n  "/get";\nfetch("https://api.abacatepay.com/v2/other");\nconst x = "/v2/checkouts/get";\n',
    );
    const r = lockAndRun(root, moved.id);
    expect(r.code).not.toBe(0);
    expect(r.text).toMatch(/src\/pay\.ts:\d+/);
  }, 120_000);

  it("fails on the sdk call and passes once it is gone, without a pin upgrade", () => {
    const root = project([stripeEntry]);
    const bad = lockAndRun(root, stripeEntry.id);
    expect(bad.code).not.toBe(0);
    expect(bad.text).toContain("src/pay.ts:16");
    expect(bad.text).not.toContain("src/pay.ts:13");
    edit(root, /stripe\.checkout\.sessions\.create\(\{\}\)/, "null");
    expect(lockAndRun(root, stripeEntry.id).code).toBe(0);
  }, 120_000);

  it("--version lock fails on an older pin next to the sdk import, ignores other clients", () => {
    const root = project([stripeEntry]);
    const bad = lockAndRun(root, stripeEntry.id, true);
    expect(bad.code).not.toBe(0);
    expect(bad.text).toContain("src/pay.ts:13");
    expect(bad.text).not.toContain("src/pay.ts:16");
    edit(root, "2024-06-20", "2025-09-30");
    writeFileSync(join(root, "src", "other.ts"), 'export const c = makeClient({ apiVersion: "2023-01-01" });\n');
    expect(lockAndRun(root, stripeEntry.id, true).code).toBe(0);
  }, 120_000);
});

describe("generated lock under node:test", () => {
  it("fails with file:line, then passes after migrating", () => {
    const root = project([base], false);
    const rel = writeLock(root, base.id, { workdir: "." });
    const dest = join(root, "tests", "arnx");
    mkdirSync(dest, { recursive: true });
    writeFileSync(join(dest, rel.split("/").pop()!), readFileSync(join(root, rel)));
    const run = () => spawnSync("node", ["--test", "tests/arnx/*.test.ts"], { cwd: root, encoding: "utf8", timeout: 60_000 });
    const bad = run();
    expect(bad.status).not.toBe(0);
    expect(`${bad.stdout}${bad.stderr}`).toContain("src/pay.ts:3");
    edit(root, 'api.abacatepay.com/v1"', 'api.abacatepay.com/v2"');
    expect(run().status).toBe(0);
  }, 120_000);
});

describe("generated lock for jest", () => {
  function jestProject(): string {
    const root = project([base], false);
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "app", devDependencies: { jest: "*" } }));
    return root;
  }

  it("uses jest globals: no test-framework import, test() and expect()", () => {
    const root = jestProject();
    const text = readFileSync(join(root, writeLock(root, base.id, { workdir: "." })), "utf8");
    expect(text).not.toContain('"vitest"');
    expect(text).not.toContain("node:test");
    expect(text).not.toMatch(/^import /m);
    expect(text).toContain('require("node:fs")');
    expect(text).toContain("test(ENTRY.title");
    expect(text).toContain('expect(msg).toBe("")');
  });

  it("keeps vitest when both are listed", () => {
    const root = project([base]);
    writeFileSync(join(root, "package.json"), JSON.stringify({ devDependencies: { jest: "*", vitest: "*" } }));
    expect(readFileSync(join(root, writeLock(root, base.id, { workdir: "." })), "utf8")).toContain('from "vitest"');
  });

  it("fails with file:line under jest-style globals, passes after migrating", () => {
    const root = jestProject();
    const rel = writeLock(root, base.id, { workdir: "." });
    const shim =
      'globalThis.test = (_n, f) => f(); globalThis.expect = (v) => ({ toBe: (w) => { if (v !== w) { console.error(v); process.exit(1); } } });' +
      `require(${JSON.stringify(join(root, rel))});`;
    const run = () => spawnSync("node", ["-e", shim], { cwd: root, encoding: "utf8", timeout: 60_000 });
    const bad = run();
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain("src/pay.ts:3");
    edit(root, 'api.abacatepay.com/v1"', 'api.abacatepay.com/v2"');
    expect(run().status).toBe(0);
  }, 120_000);
});

describe("vigia lock cli", () => {
  it("prints the written path and next step; a set-up project gets no note", async () => {
    const root = project([base]);
    mkdirSync(join(root, ".arnx"), { recursive: true });
    writeFileSync(join(root, ".arnx", "review.yaml"), "projects: []\n");
    const lines: string[] = [];
    const code = await main(["lock", base.id, "--workdir", "api"], {}, { cwd: root, out: (s) => lines.push(s) });
    expect(code).toBe(0);
    expect(lines).toEqual([".arnx/tests/api/tests/arnx/vigia-abacatepay-aaaa0001.test.ts", "next: npx arnx check"]);
  });

  it("notes the arnx setup when .arnx/review.yaml is missing", async () => {
    const root = project([base]);
    const lines: string[] = [];
    expect(await main(["lock", base.id], {}, { cwd: root, out: (s) => lines.push(s) })).toBe(0);
    expect(lines.at(-1)).toBe("note: arnx check needs a set-up project: npx arnx setup, then npx arnx approve");
  });

  it("--version writes the version lock; an entry without a pin exits 2", async () => {
    const root = project([stripeEntry, base]);
    const lines: string[] = [];
    expect(await main(["lock", stripeEntry.id, "--version"], {}, { cwd: root, out: (s) => lines.push(s) })).toBe(0);
    expect(lines[0]).toBe(".arnx/tests/tests/arnx/vigia-stripe-bbbb0001-version.test.ts");
    expect(await main(["lock", base.id, "--version"], {}, { cwd: root, out: (s) => lines.push(s) })).toBe(2);
    expect(lines.at(-1)).toBe("error: no API version pin to lock for aaaa0001");
  });

  it("exits 2 on unknown entry and on usage", async () => {
    const root = project([base]);
    const lines: string[] = [];
    expect(await main(["lock", "zzz"], {}, { cwd: root, out: (s) => lines.push(s) })).toBe(2);
    expect(lines.at(-1)).toBe("error: unknown entry: zzz");
    expect(await main(["lock"], {}, { cwd: root, out: (s) => lines.push(s) })).toBe(2);
    expect(await main(["lock", "x", "--bogus"], {}, { cwd: root, out: (s) => lines.push(s) })).toBe(2);
  });
});

describe("lock rules for webhook events", () => {
  const vendor: Vendor = { id: "payco", name: "PayCo", docs: [{ url: "https://d.test", mode: "page" }], hosts: ["api.payco.test"] };
  const entry = {
    id: "e1", vendor: "payco", date: "2026-01-01", title: "t", kind: "removed", breaking: true, endpoints: [], replacements: [],
    resources: [], fields: [], events: ["charge.succeeded", "charge.dispute.*"], api_version: null, scope_prefix: null, sunset_date: null,
    quote: "q", url: "u",
  } as ChangeEntry;
  const hits = (text: string) => lockRules(entry, vendor).filter((r) => r.all.every((s) => new RegExp(s, "m").test(text))).map((r) => r.label);

  it("fails a file that names the vendor and handles the event", () => {
    expect(hits('// PayCo webhook\nswitch (t) { case "charge.succeeded": break; }')).toEqual(["handles charge.succeeded"]);
    expect(hits("import payco from 'payco';\nif (t === 'charge.dispute.created') {}")).toEqual(["handles charge.dispute.*"]);
  });

  it("passes other events and files that do not name the vendor", () => {
    expect(hits('// PayCo\ncase "charge.failed":')).toEqual([]);
    expect(hits('case "charge.succeeded":')).toEqual([]);
  });
});
