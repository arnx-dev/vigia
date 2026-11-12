import { describe, it, expect } from "vitest";
import { renderReport } from "../src/report.js";
import type { ChangeEntry, Finding } from "../src/types.js";

const entry: ChangeEntry = {
  id: "abc12345",
  vendor: "acme",
  date: "2026-10-01",
  title: "Widgets <moved>",
  kind: "removed",
  breaking: true,
  endpoints: [{ method: "GET", path: "/v1/widgets" }],
  replacements: [],
  fields: [],
  resources: [],
  api_version: null,
  scope_prefix: null,
  sunset_date: null,
  quote: 'GET /v1/widgets is "gone" & <b>removed</b>',
  url: "https://docs.example/changelog#widgets",
};
const finding: Finding = {
  id: "abc12345@src/pay.ts:7",
  entry,
  site: { vendor: "acme", via: "url", method: "GET", path: "/v1/widgets", file: "src/pay.ts", line: 7, snippet: "fetch('/v1/widgets')", argKeys: null },
  failing: true,
  reason: "removed",
  daysLeft: null,
};
const meta = { repo: "o/r", sha: "deadbeef", generated: "2026-11-09T10:00:00.000Z" };

describe("renderReport", () => {
  it("shows plain text when repo or sha is not real", () => {
    for (const m of [{ ...meta, repo: "local" }, { ...meta, sha: "unknown" }, { ...meta, repo: 'a"b/<c>' }]) {
      const html = renderReport([finding], [], m);
      expect(html).not.toContain("github.com");
      expect(html).toContain("src/pay.ts:7");
    }
  });

  it("percent-encodes each path segment in blob links", () => {
    const f = { ...finding, site: { ...finding.site, file: "src/a b/#x?.ts" } };
    expect(renderReport([f], [], meta)).toContain('href="https://github.com/o/r/blob/deadbeef/src/a%20b/%23x%3F.ts#L7"');
  });

  it("shows escaped quote, doc link and line link", () => {
    const html = renderReport([finding], [], meta);
    expect(html).toContain("GET /v1/widgets is &quot;gone&quot; &amp; &lt;b&gt;removed&lt;/b&gt;");
    expect(html).not.toContain("<b>removed</b>");
    expect(html).toContain('href="https://docs.example/changelog#widgets"');
    expect(html).toContain('href="https://github.com/o/r/blob/deadbeef/src/pay.ts#L7"');
    expect(html).toContain("Widgets &lt;moved&gt;");
  });

  it("is self-contained", () => {
    const html = renderReport([finding], [entry], meta);
    expect(html).not.toMatch(/<script|<link|@import|src="http/i);
    expect(html).toContain("prefers-color-scheme");
  });

  it("renders an empty list as nothing to fix", () => {
    expect(renderReport([], [], meta)).toContain("Nada a corrigir / Nothing to fix");
  });

  it("refuses javascript: doc urls as links", () => {
    const bad = { ...finding, entry: { ...entry, url: "javascript:alert(1)" } };
    expect(renderReport([bad], [], meta)).not.toContain('href="javascript:');
  });
});
