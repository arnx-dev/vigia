import { describe, expect, it } from "vitest";
import { dueVendors, parseCadence, readWatchState, writeWatchState } from "../src/budget.js";
import type { Vendor } from "../src/types.js";
import { tmp } from "./helpers.js";

const v = (id: string): Vendor => ({ id, name: id, docs: [{ url: "https://x", mode: "page" }], hosts: ["h"] });
const NOW = new Date("2026-11-25T09:00:00Z");

describe("cadence", () => {
  it("reads vendor=days pairs with a default", () => {
    expect(parseCadence("firecrawl=1,stripe=1,*=3")).toEqual({ firecrawl: 1, stripe: 1, "*": 3 });
    expect(parseCadence(undefined)).toEqual({ "*": 1 });
    expect(parseCadence("")).toEqual({ "*": 1 });
  });
  it("refuses a pair it cannot read", () => {
    for (const bad of ["x", "stripe=0", "stripe=two", "=1"]) expect(() => parseCadence(bad)).toThrow(/VIGIA_CADENCE/);
  });
  it("a vendor is due when never watched or its days have passed", () => {
    const state = { spent: 0, last: { stripe: "2026-11-24T09:00:05Z", resend: "2026-11-24T09:00:00Z", workos: "2026-11-22T09:00:10Z" } };
    const due = dueVendors([v("stripe"), v("resend"), v("workos"), v("devin")], { stripe: 1, "*": 3 }, state, NOW);
    expect(due.map((x) => x.id)).toEqual(["stripe", "workos", "devin"]);
  });
  it("keeps the state on disk", () => {
    const dir = tmp("state");
    expect(readWatchState(dir)).toEqual({ last: {}, spent: 0 });
    writeWatchState(dir, { last: { stripe: "2026-11-24T09:00:00Z" }, spent: 0 });
    expect(readWatchState(dir).last.stripe).toBe("2026-11-24T09:00:00Z");
  });
});
