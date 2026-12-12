import { describe, expect, it } from "vitest";
import { page } from "../src/app/page.js";

const html = page("https://github.com/apps/vigia-watch");

describe("landing page", () => {
  it("is in Portuguese by default, with the English text on the same page", () => {
    expect(html).toMatch(/<html lang="pt-BR"/);
    expect(html).toContain('<h1 lang="pt-BR">Saiba quais linhas vão quebrar, antes que quebrem.</h1>');
    expect(html).toContain('<h1 lang="en">Know which lines break, before they break.</h1>');
    // Without the script the English text stays hidden.
    expect(html).toMatch(/html\[lang="pt-BR"\] body \[lang="en"\]\{display:none\}/);
  });
  it("has a language toggle that also follows ?lang=en", () => {
    expect(html).toMatch(/<button[^>]*id="lang"/);
    expect(html).toContain("lang=");
    expect(html).toContain("URLSearchParams(location.search).get(\"lang\")");
  });
  it("has light and dark themes and a theme toggle", () => {
    expect(html).toMatch(/<button[^>]*id="theme"/);
    expect(html).toContain('@media (prefers-color-scheme:dark){:root:not([data-theme="light"])');
    expect(html).toContain(':root[data-theme="dark"]{');
  });
  it("links the install button in both languages, escaped", () => {
    expect(html).toContain('href="https://github.com/apps/vigia-watch">Instalar no GitHub</a>');
    expect(html).toContain('href="https://github.com/apps/vigia-watch">Install on GitHub</a>');
    expect(page('x" onclick="y')).not.toContain('x" onclick');
  });
});
