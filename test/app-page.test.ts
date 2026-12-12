import { describe, expect, it } from "vitest";
import { llmsFullTxt, llmsTxt, page, robotsTxt, sitemapXml } from "../src/app/page.js";

const INSTALL = "https://github.com/apps/vigia-watch";
const VENDORS = ["Stripe", "AbacatePay", "Firecrawl"];
const pt = page(INSTALL, "pt", VENDORS);
const en = page(INSTALL, "en", VENDORS);

/** Every JSON-LD block of a page, parsed. */
const ld = (html: string) =>
  [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]) as Record<string, unknown>);

describe("landing page", () => {
  it("serves one language per address: Portuguese at /, English at /en", () => {
    expect(pt).toMatch(/<html lang="pt-BR"/);
    expect(pt).toContain("<h1>Saiba quais integrações vão quebrar, antes que quebrem.</h1>");
    expect(pt).not.toContain("Know which integrations break");
    expect(en).toMatch(/<html lang="en"/);
    expect(en).toContain("<h1>Know which integrations break, before they break.</h1>");
    expect(en).not.toContain("Saiba quais integrações");
  });
  it("links each language to the other, for people and for search engines", () => {
    expect(pt).toContain('<link rel="canonical" href="https://vigia.arnx.dev/">');
    expect(en).toContain('<link rel="canonical" href="https://vigia.arnx.dev/en">');
    for (const html of [pt, en]) {
      expect(html).toContain('<link rel="alternate" hreflang="pt-BR" href="https://vigia.arnx.dev/">');
      expect(html).toContain('<link rel="alternate" hreflang="en" href="https://vigia.arnx.dev/en">');
      expect(html).toContain('<link rel="alternate" hreflang="x-default" href="https://vigia.arnx.dev/">');
    }
    expect(pt).toMatch(/<a[^>]*id="lang"[^>]*href="\/en"/);
    expect(en).toMatch(/<a[^>]*id="lang"[^>]*href="\/"/);
  });
  it("has share cards", () => {
    expect(pt).toContain('<meta property="og:url" content="https://vigia.arnx.dev/">');
    expect(pt).toContain('<meta property="og:image" content="https://vigia.arnx.dev/og.png">');
    expect(pt).toContain('<meta property="og:locale" content="pt_BR">');
    expect(en).toContain('<meta property="og:locale" content="en_US">');
    expect(pt).toContain('<meta name="twitter:card" content="summary_large_image">');
  });
  it("describes the app in JSON-LD, and the FAQ in JSON-LD matches the FAQ on the page", () => {
    for (const html of [pt, en]) {
      const blocks = ld(html);
      const app = blocks.find((b) => b["@type"] === "SoftwareApplication")!;
      expect(app).toMatchObject({ name: "vigia", applicationCategory: "DeveloperApplication" });
      expect(app).not.toHaveProperty("publisher");
      const faq = blocks.find((b) => b["@type"] === "FAQPage")! as { mainEntity: { name: string }[] };
      const shown = [...html.matchAll(/<h3>(.*?)<\/h3>/g)].map((m) => m[1]);
      expect(faq.mainEntity.map((q) => q.name)).toEqual(shown);
      expect(shown.length).toBeGreaterThanOrEqual(4);
    }
  });
  it("lists the vendors it watches", () => {
    for (const v of VENDORS) expect(pt).toContain(`<li>${v}</li>`);
  });
  it("has light and dark themes and a theme toggle", () => {
    expect(pt).toMatch(/<button[^>]*id="theme"/);
    expect(pt).toContain('@media (prefers-color-scheme:dark){:root:not([data-theme="light"])');
    expect(pt).toContain(':root[data-theme="dark"]{');
  });
  it("links the install button, escaped", () => {
    expect(pt).toContain(`href="${INSTALL}">Instalar no GitHub</a>`);
    expect(en).toContain(`href="${INSTALL}">Install on GitHub</a>`);
    expect(page('x" onclick="y', "pt", [])).not.toContain('x" onclick');
  });
});

// Content agreed with the owner on 2026-12-12 (hackathon final): only what vigia does today.
describe("landing page content", () => {
  it("is free for public repositories, and private repositories ask by email, with no price", () => {
    for (const html of [pt, en]) {
      expect(html).toContain('href="mailto:info@arnx.dev');
      expect(html).not.toMatch(/US\$|\$ ?9/);
      const app = ld(html).find((b) => b["@type"] === "SoftwareApplication") as { offers: { price: string } };
      expect(app.offers.price).toBe("0");
    }
    expect(pt).toContain("Grátis para repositórios públicos");
    expect(en).toContain("Free for public repositories");
  });
  it("tells the Firecrawl v1 case with the numbers of the 2026-11-19 run, and no mail that was never sent", () => {
    expect(pt).toContain("<dt>12 de 14</dt>");
    expect(en).toContain("<dt>12 of 14</dt>");
    for (const html of [pt, en]) {
      expect(html).toContain("<dt>41</dt>");
      expect(html).not.toMatch(/véspera|day before/);
    }
  });
  it("names e-mail only together with the address it needs (found by arnx on PR #1)", () => {
    for (const html of [pt, en]) {
      const row = html.match(/<tr><th scope="row">(Roda sozinho|Runs on its own)[\s\S]*?<\/tr>/)![0];
      expect(row).not.toMatch(/e-mail/);
      const step = html.match(/<h3 class="t">(Avisa|Reports)[^<]*<\/h3>\s*<p>(.*?)<\/p>/)![2];
      expect(step).toMatch(/e-mail/);
      expect(step).toMatch(/\.vigia\/config\.yaml/);
    }
  });
  it("speaks of integrations, not calls, and has no pill above the headline (owner, 2026-12-12)", () => {
    const text = (html: string) => html.slice(html.indexOf("<main>")).replace(/<pre>[\s\S]*?<\/pre>/, "").replace(/<script[\s\S]*?<\/script>/g, "");
    expect(text(pt)).not.toMatch(/chamad|chamav/i);
    expect(text(en)).not.toMatch(/\bcall(s|ed)?\b/i);
    for (const html of [pt, en]) expect(html).not.toContain('class="eyebrow"');
    expect(pt).toContain("<h2>Na prática: a Firecrawl trocou a API v1 pela v2</h2>");
    expect(en).toContain("<h2>In practice: Firecrawl replaced its v1 API with v2</h2>");
  });
  it("explains the Firecrawl case before the numbers, in plain words (owner, 2026-12-12)", () => {
    expect(pt).toMatch(/<p class="lead">A Firecrawl anunciou[^<]*10 de dezembro[^<]*19 de novembro[^<]*<\/p>\s*<dl class="stats">/);
    expect(en).toMatch(/<p class="lead">Firecrawl announced[^<]*December 10[^<]*November 19[^<]*<\/p>\s*<dl class="stats">/);
    expect(pt).toContain("<dt>3 semanas</dt>");
    expect(en).toContain("<dt>3 weeks</dt>");
  });
  it("links a real alert in the demo repository", () => {
    expect(pt).toContain('href="https://github.com/arnx-dev/vigia-demo/issues/6"');
  });
  it("names only the vendors in the catalog", () => {
    expect(pt).not.toMatch(/<li>(OpenAI|Anthropic)<\/li>/);
  });
});

// From an outside review of the live page (2026-12-12).
describe("landing page: search and phone details", () => {
  it("keeps the description within what a search result shows", () => {
    for (const html of [pt, en]) {
      const d = html.match(/<meta name="description" content="(.*?)">/)![1];
      expect(d.length).toBeLessThanOrEqual(158);
    }
  });
  it("names each step in its heading, not with one bare verb", () => {
    expect(pt).toContain('<h3 class="t">Lê os changelogs</h3>');
    expect(pt).toContain('<h3 class="t">Procura no seu código</h3>');
    expect(pt).toContain('<h3 class="t">Avisa com arquivo e linha</h3>');
    expect(en).toContain('<h3 class="t">Reads the changelogs</h3>');
  });
  it("leaves no empty table header and hides the decorative logos from screen readers", () => {
    for (const html of [pt, en]) {
      expect(html).not.toMatch(/<th[^>]*><\/th>/);
      const svgs = html.slice(html.indexOf("<body>")).match(/<svg[^>]*>/g)!;
      expect(svgs.length).toBe(2);
      for (const tag of svgs) expect(tag).toContain('aria-hidden="true"');
    }
  });
  it("stacks the comparison on a phone, each cell with the name of its column as real text", () => {
    for (const html of [pt, en]) {
      expect(html).toMatch(/<td><span class="lbl">Dependabot<\/span>/);
      expect(html).toMatch(/<td><span class="lbl">vigia<\/span>/);
      const phone = html.match(/@media \(max-width:52rem\)\{[\s\S]*?\n/)![0];
      expect(phone).toContain("table{min-width:0}");
      expect(phone).toContain(".lbl{display:block");
      // Found by arnx on PR #4: the header row stays in the page for assistive technology.
      expect(phone).not.toContain("thead{display:none}");
      expect(phone).not.toContain("content:attr(");
    }
  });
  it("makes the header controls at least 44px tall and gives the private card a button", () => {
    for (const html of [pt, en]) {
      expect(html).toMatch(/\.tools a,\.tools button\{[^}]*min-height:2\.75rem/);
      expect(html).toMatch(/<a class="b b2" href="mailto:info@arnx\.dev[^"]*">/);
    }
  });
});

// From an outside review (2026-12-12): with the tags stripped, neighbouring texts ran together
// ("12 de 14projetos", "vigiaSim"), which is what a plain-text extractor or an AI crawler reads.
describe("landing page as plain text", () => {
  const plain = (html: string) =>
    html
      .slice(html.indexOf("<main>"))
      .replace(/<script[\s\S]*?<\/script>/g, "")
      .replace(/<[^>]+>/g, "");
  it("keeps a number apart from its caption, and a column name apart from its answer", () => {
    const t = plain(pt);
    expect(t).toMatch(/12 de 14\s+projetos/);
    expect(t).toMatch(/41\s+integrações/);
    expect(t).toMatch(/3 semanas\s+de antecedência/);
    expect(t).toMatch(/Dependabot\s+Não: não há versão nova/);
    expect(t).toMatch(/vigia\s+Sim, lê a fonte todo dia/);
    expect(t).toMatch(/Checkout parado\s+Num sistema/);
    expect(t).toMatch(/1\s+Lê os changelogs\s+Todo dia/);
    expect(t).toMatch(/Repositórios privados\s+Fale com a gente\s+Para usar/);
  });
  it("never glues the end of one block to the start of the next", () => {
    for (const html of [pt, en]) {
      const body = html.slice(html.indexOf("<main>")).replace(/<pre>[\s\S]*?<\/pre>/, "");
      // Any closing tag, links, buttons and containers included (found by arnx on PR #5).
      expect(body).not.toMatch(/<\/[a-z0-9]+><(?!\/)/);
      const t = plain(html);
      expect(t).not.toMatch(/GitHub(Ver|See|EN|PT)/);
      expect(t).toMatch(/(Instalar no GitHub|Install on GitHub)\s+(Ver um alerta|See a demo)/);
    }
  });
  it("leaves the example output exactly as the CLI prints it", () => {
    expect(pt).toContain('<pre><b>✗ src/lib/firecrawl.ts:14  POST /v1/scrape</b>\n  <i>firecrawl 2026-12-10 removed:</i>');
  });
});

describe("files for crawlers", () => {
  it("robots.txt allows everything and names the sitemap", () => {
    expect(robotsTxt()).toBe("User-agent: *\nAllow: /\n\nSitemap: https://vigia.arnx.dev/sitemap.xml\n");
  });
  it("sitemap.xml lists both languages with their alternates", () => {
    const x = sitemapXml();
    expect(x).toContain("<loc>https://vigia.arnx.dev/</loc>");
    expect(x).toContain("<loc>https://vigia.arnx.dev/en</loc>");
    expect(x).toContain('<xhtml:link rel="alternate" hreflang="en" href="https://vigia.arnx.dev/en"/>');
  });
  it("llms.txt says what vigia is, how to use it and which vendors it watches", () => {
    const t = llmsTxt(INSTALL, VENDORS);
    expect(t.startsWith("# vigia\n\n> ")).toBe(true);
    expect(t).toContain(INSTALL);
    expect(t).toContain("https://vigia.arnx.dev/changes.json");
    expect(t).toContain("https://vigia.arnx.dev/llms-full.txt");
    expect(t).toContain("/plugin marketplace add arnx-dev/vigia");
    expect(t).toContain("npx @arnx-dev/vigia");
    for (const v of VENDORS) expect(t).toContain(v);
  });
  it("llms-full.txt is the README with the vendor list", () => {
    const t = llmsFullTxt("# vigia\n\nThe README.\n", VENDORS);
    expect(t).toContain("The README.");
    for (const v of VENDORS) expect(t).toContain(v);
  });
});
