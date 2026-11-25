import { describe, expect, it } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseConfig } from "../src/config.js";
import { runScan } from "../src/scan.js";
import { writeStore } from "../src/store.js";
import { NOW, bareProject, changesDir } from "./helpers.js";

const failing = (r: { findings: { failing: boolean }[] }) => r.findings.filter((f) => f.failing).length;

describe("scan against changes kept outside the project", () => {
  it("finds the call with the outside changes and nothing without them", () => {
    const p = bareProject();
    expect(failing(runScan(p, NOW))).toBe(0);
    expect(failing(runScan(p, NOW, undefined, { storeRoot: changesDir(), builtinOnly: true }))).toBeGreaterThan(0);
  });

  it("ignores the project's own stored changes and vendor files", () => {
    const p = bareProject();
    writeStore(p, { schema_version: 1, vendor: "abacatepay", pages: {}, entries: [] });
    mkdirSync(join(p, ".vigia", "vendors"), { recursive: true });
    writeFileSync(
      join(p, ".vigia", "vendors", "abacatepay.yaml"),
      "id: abacatepay\nname: AbacatePay\ndocs:\n  - url: https://example.com\n    mode: page\nhosts: [nowhere.example.com]\n",
    );
    expect(failing(runScan(p, NOW, undefined, { storeRoot: changesDir(), builtinOnly: true }))).toBeGreaterThan(0);
  });

  it("takes the config from the source, not from the project", () => {
    const p = bareProject();
    const src = { storeRoot: changesDir(), builtinOnly: true };
    expect(failing(runScan(p, NOW, undefined, { ...src, config: { vendors: ["stripe"] } }))).toBe(0);
    expect(failing(runScan(p, NOW, undefined, { ...src, config: { email: "a@b.c" } }))).toBeGreaterThan(0);
    mkdirSync(join(p, ".vigia"), { recursive: true });
    writeFileSync(join(p, ".vigia", "config.yaml"), "vendors: [stripe]\n");
    expect(failing(runScan(p, NOW, undefined, { ...src, config: null }))).toBeGreaterThan(0);
  });
});

describe("parseConfig", () => {
  it("accepts a config with only an email", () => {
    expect(parseConfig("email: a@b.c")).toEqual({ email: "a@b.c" });
  });
  it("refuses an empty vendor list", () => {
    expect(() => parseConfig("vendors: []")).toThrow(/vendors must be a non-empty list/);
  });
  it("refuses an email that is not text", () => {
    expect(() => parseConfig("email: [a]")).toThrow(/email must be text/);
  });
});
