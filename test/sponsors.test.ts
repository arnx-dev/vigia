import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadCatalog } from "../src/catalog.js";
import { inventory } from "../src/inventory.js";

function project(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "vigia-sponsors-"));
  mkdirSync(join(dir, "src"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, "src", name), text);
  return dir;
}

describe("built-in catalog: more vendors", () => {
  it("reads SDK calls for Resend, Firecrawl (both package names) and WorkOS", () => {
    const dir = project({
      "mail.ts": [
        'import { Resend } from "resend";',
        "const resend = new Resend(process.env.RESEND_KEY);",
        'export const send = () => resend.emails.send({ from: "a@b.c", to: "d@e.f", subject: "x", html: "y" });',
      ].join("\n"),
      "crawl.ts": [
        'import Firecrawl from "firecrawl";',
        "const fc = new Firecrawl({ apiKey: process.env.FC });",
        'export const page = () => fc.scrape("https://example.com", { formats: ["markdown"] });',
      ].join("\n"),
      "old.ts": [
        'import FirecrawlApp from "@mendable/firecrawl-js";',
        "const app = new FirecrawlApp({ apiKey: process.env.FC });",
        'export const page = () => app.scrapeUrl("https://example.com", { formats: ["markdown"] });',
      ].join("\n"),
      "auth.ts": [
        'import { WorkOS } from "@workos-inc/node";',
        "const workos = new WorkOS(process.env.WORKOS_KEY);",
        "export const user = (id: string) => workos.userManagement.getUser(id);",
      ].join("\n"),
    });
    const sites = inventory(dir, loadCatalog(dir)).filter((s) => s.via === "sdk");
    expect(sites.map((s) => `${s.file} ${s.vendor} ${s.method} ${s.path}`)).toEqual([
      "src/auth.ts workos GET /user_management/users/{}",
      "src/crawl.ts firecrawl POST /v2/scrape",
      "src/mail.ts resend POST /emails",
      "src/old.ts firecrawl POST /v1/scrape",
    ]);
  });

  it("reads direct calls to the Devin API host", () => {
    const dir = project({
      "devin.ts": 'export const start = () => fetch("https://api.devin.ai/v1/sessions", { method: "POST" });',
    });
    const [site] = inventory(dir, loadCatalog(dir));
    expect(site).toMatchObject({ vendor: "devin", via: "url", method: "POST", path: "/v1/sessions" });
  });

  it("rejects sdk aliases that are not a list of strings", () => {
    const dir = mkdtempSync(join(tmpdir(), "vigia-sponsors-"));
    mkdirSync(join(dir, ".vigia", "vendors"), { recursive: true });
    writeFileSync(
      join(dir, ".vigia", "vendors", "x.yaml"),
      "id: x\nname: X\ndocs:\n  - url: https://example.test/log\n    mode: page\nhosts: [api.example.test]\nsdk:\n  package: x\n  aliases: y\n  methods: {}\n",
    );
    expect(() => loadCatalog(dir)).toThrow(/aliases/);
  });
});
