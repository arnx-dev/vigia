import { describe, it, expect } from "vitest";
import { normalizePath, parseEndpoint, sameEndpoint } from "../src/paths.js";

describe("paths", () => {
  it("normalizes urls and placeholders", () => {
    expect(normalizePath("https://api.stripe.com/v1/customers/${id}?expand=x")).toBe("/v1/customers/{}");
    expect(normalizePath("/v1/a/:id/b/{x}/<y>/")).toBe("/v1/a/{}/b/{}/{}");
    expect(normalizePath("/v1/x#frag")).toBe("/v1/x");
  });
  it("parses endpoints", () => {
    expect(parseEndpoint("GET /v1/customers/{customer}")).toEqual({ method: "GET", path: "/v1/customers/{}" });
    expect(parseEndpoint("/v1/x")).toEqual({ method: "*", path: "/v1/x" });
    expect(parseEndpoint("nonsense")).toBeNull();
    expect(parseEndpoint("SEE /v1/x")).toBeNull();
    expect(parseEndpoint("post /v1/x")).toEqual({ method: "POST", path: "/v1/x" });
  });
  it("compares endpoints with wildcard method", () => {
    const a = parseEndpoint("GET /v1/customers/{customer}")!;
    expect(sameEndpoint(a, { method: "*", path: normalizePath("/v1/customers/:id") })).toBe(true);
    expect(sameEndpoint(a, parseEndpoint("POST /v1/customers/{customer}")!)).toBe(false);
  });
});
