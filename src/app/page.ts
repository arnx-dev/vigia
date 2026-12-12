// The public pages of vigia.arnx.dev: the landing page in Portuguese (/) and English (/en), and the
// files search engines and AI crawlers read (robots.txt, sitemap.xml, llms.txt, llms-full.txt).

// The arnx.dev mark (two eyes), as served on arnx.dev.
const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0F1115"/><ellipse cx="26" cy="30" rx="8.5" ry="12" fill="#FAF8F3" transform="rotate(-8 26 30)"/><ellipse cx="41" cy="28" rx="7.5" ry="11" fill="#FAF8F3" transform="rotate(-8 41 28)"/><ellipse cx="29" cy="32" rx="3.5" ry="5.5" fill="#0F1115" transform="rotate(-8 29 32)"/><ellipse cx="44" cy="30" rx="3" ry="5" fill="#0F1115" transform="rotate(-8 44 30)"/></svg>`;

export const SITE = "https://vigia.arnx.dev";
const SOURCE = "https://github.com/arnx-dev/vigia";
const URLS = { pt: `${SITE}/`, en: `${SITE}/en` };

export type Lang = "pt" | "en";

const COPY = {
  pt: {
    htmlLang: "pt-BR",
    locale: "pt_BR",
    title: "vigia: saiba quais linhas vão quebrar quando uma API muda",
    desc: "O vigia lê todo dia os changelogs das APIs dos seus fornecedores e mostra quais linhas do seu código uma mudança vai quebrar, com arquivo e linha.",
    h1: "Saiba quais linhas vão quebrar, antes que quebrem.",
    lead: "O vigia lê todo dia os changelogs das APIs dos seus fornecedores e mostra quais linhas do seu código uma mudança vai quebrar. Ele abre uma issue para cada mudança que atinge o seu código e verifica cada pull request.",
    install: "Instalar no GitHub",
    other: { label: "EN", aria: "English version", hreflang: "en" },
    howTitle: "Como funciona",
    how: [
      ["Lê.", "Todo dia o vigia lê os changelogs dos fornecedores e guarda cada mudança com a frase do próprio fornecedor."],
      ["Procura.", "Encontra no seu código as chamadas afetadas: métodos do SDK, chamadas diretas à API, eventos de webhook e versões fixadas."],
      ["Avisa.", "Mostra o arquivo e a linha: numa issue, no check do pull request ou no terminal."],
    ],
    useTitle: "Duas formas de usar",
    use: [
      "<b>No GitHub.</b> Instale o App e escolha os repositórios. Você recebe uma issue para cada mudança que atinge o seu código e uma verificação em cada pull request. Sem chave, sem configuração.",
      `<b>No terminal.</b> Rode <code>vigia</code> no seu projeto e ele lista as linhas afetadas. <a href="${SOURCE}#use-it">Baixe a CLI</a>.`,
    ],
    vendorsTitle: "Fornecedores acompanhados",
    vendorsNote: "Da Stripe, só as mudanças que o changelog dela marca como breaking.",
    faqTitle: "Perguntas frequentes",
    faq: [
      ["O que o vigia avisa?", "Só mudanças que pedem algo do seu código: algo removido, descontinuado, com data de desligamento ou que quebra compatibilidade. Adições e correções não geram alerta, e sem chamada afetada não há aviso."],
      ["Quais linguagens ele lê?", "TypeScript e JavaScript: arquivos .ts, .tsx, .js, .jsx, .mjs, .cjs, .mts e .cts."],
      ["O vigia roda o meu código ou usa IA nele?", "Não. O vigia lê o código com o parser do TypeScript, sem executá-lo e sem modelo de IA: o mesmo código dá sempre o mesmo resultado."],
      ["De onde vêm as mudanças?", "Dos changelogs e guias de migração oficiais de cada fornecedor, lidos todo dia. Cada mudança guarda a frase do próprio fornecedor e o link. A lista completa é pública em vigia.arnx.dev/changes.json."],
      ["Preciso de chave ou configuração?", "Não. O App do GitHub só pede que você escolha os repositórios, e a CLI também não pede chave."],
    ],
    links: `<a href="${SOURCE}">Código-fonte</a> · <a href="/changes.json">As mudanças que ele conhece</a>`,
    footer: 'O vigia faz parte da suíte de ferramentas <a href="https://arnx.dev">arnx.dev</a>.',
    theme: { light: "Tema claro", dark: "Tema escuro" },
  },
  en: {
    htmlLang: "en",
    locale: "en_US",
    title: "vigia: know which lines break when a vendor API changes",
    desc: "vigia reads vendor API changelogs every day and tells you which lines of your code a change will break, by file and line.",
    h1: "Know which lines break, before they break.",
    lead: "vigia reads vendor API changelogs every day and tells you which lines of your code a change will break. It opens an issue for each change that hits your code and checks every pull request.",
    install: "Install on GitHub",
    other: { label: "PT", aria: "Versão em português", hreflang: "pt-BR" },
    howTitle: "How it works",
    how: [
      ["Reads.", "Every day vigia reads vendor changelogs and keeps each change with the vendor's own sentence."],
      ["Matches.", "It finds the affected calls in your code: SDK methods, direct API calls, webhook events and pinned versions."],
      ["Reports.", "It names the file and line: in an issue, in the pull request check or in the terminal."],
    ],
    useTitle: "Two ways to use it",
    use: [
      "<b>On GitHub.</b> Install the App and pick your repositories. You get an issue for each change that hits your code and a check on every pull request. No key, no setup.",
      `<b>In a terminal.</b> Run <code>vigia</code> in your project and it lists the affected lines. <a href="${SOURCE}#use-it">Get the CLI</a>.`,
    ],
    vendorsTitle: "Vendors it watches",
    vendorsNote: "For Stripe, only the changes its changelog marks as breaking.",
    faqTitle: "Questions",
    faq: [
      ["What does vigia flag?", "Only changes that ask something of your code: removed, deprecated, sunset or breaking. Additions and fixes raise nothing, and with no affected call there is no finding."],
      ["Which languages does it read?", "TypeScript and JavaScript: .ts, .tsx, .js, .jsx, .mjs, .cjs, .mts and .cts files."],
      ["Does vigia run my code or use AI on it?", "No. vigia reads your code with the TypeScript parser, without running it and without an AI model: the same code always gives the same result."],
      ["Where do the changes come from?", "From each vendor's official changelog and migration guides, read every day. Each change keeps the vendor's own sentence and link. The full list is public at vigia.arnx.dev/changes.json."],
      ["Do I need a key or setup?", "No. The GitHub App only asks you to pick repositories, and the CLI needs no key either."],
    ],
    links: `<a href="${SOURCE}">Source</a> · <a href="/changes.json">The changes it knows about</a>`,
    footer: 'vigia is part of the <a href="https://arnx.dev">arnx.dev</a> tool suite.',
    theme: { light: "Light theme", dark: "Dark theme" },
  },
};

// Runs before the body is drawn: the last theme chosen in this browser.
const HEAD_SCRIPT = `(function(){try{var t=window.localStorage.getItem("vigia-theme");if(t==="light"||t==="dark")document.documentElement.setAttribute("data-theme",t)}catch(e){}})();`;

const bodyScript = (labels: { light: string; dark: string }) => `(function(){var d=document.documentElement,b=document.getElementById("theme"),L=${JSON.stringify(labels)};
var mq=window.matchMedia("(prefers-color-scheme: dark)");
function dark(){var t=d.getAttribute("data-theme");return t?t==="dark":mq.matches}
function show(){var k=dark();b.textContent=k?"\\u2600":"\\u263E";b.setAttribute("aria-label",k?L.light:L.dark)}
b.addEventListener("click",function(){var t=dark()?"light":"dark";d.setAttribute("data-theme",t);try{window.localStorage.setItem("vigia-theme",t)}catch(e){}show()});
mq.addEventListener("change",show);show()})();`;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** JSON inside a <script>: `<` escaped so no text can close the tag. */
const jsonLd = (v: unknown) => `<script type="application/ld+json">${JSON.stringify(v).replace(/</g, "\\u003c")}</script>`;

/** The landing page in one language: one self-contained document in the arnx.dev look. */
export const page = (installUrl: string, lang: Lang = "pt", vendors: string[] = []) => {
  const c = COPY[lang];
  const href = esc(installUrl);
  const url = URLS[lang];
  const otherHref = lang === "pt" ? "/en" : "/";
  const app = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "vigia",
    url,
    description: c.desc,
    inLanguage: c.htmlLang,
    applicationCategory: "DeveloperApplication",
    operatingSystem: "GitHub; Node.js 24 (CLI)",
    license: "https://www.apache.org/licenses/LICENSE-2.0",
    sameAs: [SOURCE, installUrl],
    featureList: c.how.map(([h, t]) => `${h} ${t}`),
  };
  const faq = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    inLanguage: c.htmlLang,
    mainEntity: c.faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })),
  };
  return `<!doctype html>
<html lang="${c.htmlLang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${c.title}</title>
<meta name="description" content="${esc(c.desc)}">
<meta name="robots" content="index, follow">
<link rel="canonical" href="${url}">
<link rel="alternate" hreflang="pt-BR" href="${URLS.pt}">
<link rel="alternate" hreflang="en" href="${URLS.en}">
<link rel="alternate" hreflang="x-default" href="${URLS.pt}">
<link rel="alternate" type="application/json" title="vigia feed" href="/changes.json">
<meta property="og:type" content="website">
<meta property="og:site_name" content="vigia">
<meta property="og:title" content="${esc(c.title)}">
<meta property="og:description" content="${esc(c.desc)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${SITE}/og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(c.h1)}">
<meta property="og:locale" content="${c.locale}">
<meta property="og:locale:alternate" content="${lang === "pt" ? COPY.en.locale : COPY.pt.locale}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(c.title)}">
<meta name="twitter:description" content="${esc(c.desc)}">
<meta name="twitter:image" content="${SITE}/og.png">
<meta name="theme-color" media="(prefers-color-scheme: light)" content="#faf8f3">
<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#0f1115">
<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(ICON)}">
${jsonLd(app)}
${jsonLd(faq)}
<script>${HEAD_SCRIPT}</script>
<style>
:root{--bg:#faf8f3;--fg:#0f1115;--mut:#555b65;--bd:#e8e0d6;--code:#0f1115;--btn:#0f1115;--btnfg:#faf8f3;color-scheme:light}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#0f1115;--fg:#faf8f3;--mut:#bbc2cf;--bd:#424957;--code:#171a21;--btn:#a7f3d0;--btnfg:#0f1115;color-scheme:dark}}
:root[data-theme="dark"]{--bg:#0f1115;--fg:#faf8f3;--mut:#bbc2cf;--bd:#424957;--code:#171a21;--btn:#a7f3d0;--btnfg:#0f1115;color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:17px/1.65 Inter,system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
main{max-width:44rem;margin:0 auto;padding:2rem 1.5rem 3rem}
a{color:inherit;text-underline-offset:5px}
header{display:flex;align-items:center;gap:.7rem;font-weight:700;font-size:1.15rem}
header svg{width:34px;height:34px}
.tools{margin-left:auto;display:flex;gap:.5rem}
.tools a,.tools button{display:inline-flex;align-items:center;justify-content:center;min-width:2.6rem;height:2.3rem;padding:0 .7rem;border:1px solid var(--bd);border-radius:7px;background:transparent;color:var(--fg);font:600 .85rem/1 Inter,system-ui,sans-serif;text-decoration:none;cursor:pointer}
.tools a:hover,.tools button:hover{border-color:var(--mut)}
#theme{font-size:1.1rem}
.tools button:focus-visible,.tools a:focus-visible,.b:focus-visible,a:focus-visible{outline:2px solid var(--fg);outline-offset:3px}
h1{font-size:clamp(2.1rem,6vw,3.2rem);line-height:1.1;letter-spacing:-.02em;margin:4rem 0 1.2rem}
p{margin:0 0 1.6rem;color:var(--mut)}
.b{display:inline-block;padding:.85rem 1.3rem;border-radius:7px;background:var(--btn);color:var(--btnfg);font-weight:600;font-size:.95rem;text-decoration:none}
.links{margin:1.5rem 0 0;font-size:.95rem}
h2{font-size:1.15rem;margin:3rem 0 .6rem}
h3{font-size:1rem;margin:1.4rem 0 .3rem}
h3+p{margin-bottom:0}
ol,ul{margin:0;padding-left:1.3rem;color:var(--mut)}li{margin-bottom:.6rem}li b{color:var(--fg)}
.vendors{display:flex;flex-wrap:wrap;gap:.5rem;list-style:none;padding:0;margin:0 0 .8rem}
.vendors li{margin:0;padding:.3rem .75rem;border:1px solid var(--bd);border-radius:999px;color:var(--fg);font-size:.92rem}
.note{font-size:.92rem;margin:0}
code{font:.9em "JetBrains Mono",ui-monospace,Menlo,Consolas,monospace;background:var(--bd);color:var(--fg);padding:.1em .4em;border-radius:5px}
pre{margin:3rem 0 0;padding:1.2rem 1.3rem;border-radius:12px;background:var(--code);color:#faf8f3;font:.82rem/1.7 "JetBrains Mono",ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;word-break:break-word}
pre b{color:#ff7878;font-weight:500}pre i{color:#a7f3d0;font-style:normal}
footer{margin-top:4rem;padding-top:1.5rem;border-top:1px solid var(--bd);display:flex;align-items:center;gap:.7rem;color:var(--mut);font-size:.95rem}
footer svg{width:26px;height:26px;flex:none}footer a{color:var(--fg);font-weight:600}
</style>
</head><body><main>
<header>${ICON}<span>vigia</span><nav class="tools"><a id="lang" href="${otherHref}" hreflang="${c.other.hreflang}" lang="${c.other.hreflang}" aria-label="${c.other.aria}">${c.other.label}</a><button type="button" id="theme" aria-label="${c.theme.dark}">&#9790;</button></nav></header>
<h1>${c.h1}</h1>
<p>${c.lead}</p>
<a class="b" href="${href}">${c.install}</a>
<pre><b>✗ src/lib/firecrawl.ts:14  POST /v1/scrape</b>
  <i>firecrawl 2026-12-10 removed:</i> "The v1 API shuts down on December 10, 2026."
<b>✗ src/checkout.ts:7  POST /v1/checkout/sessions</b>
  <i>stripe 2026-09-30 removed:</i> "Removes the \`payment_method_types\` parameter from the \`create Checkout Session\` method."</pre>
<section><h2>${c.howTitle}</h2>
<ol>${c.how.map(([h, t]) => `<li><b>${h}</b> ${t}</li>`).join("")}</ol></section>
<section><h2>${c.useTitle}</h2>
<ol>${c.use.map((t) => `<li>${t}</li>`).join("")}</ol></section>
<section><h2>${c.vendorsTitle}</h2>
<ul class="vendors">${vendors.map((v) => `<li>${esc(v)}</li>`).join("")}</ul>
<p class="note">${c.vendorsNote}</p></section>
<section><h2>${c.faqTitle}</h2>
${c.faq.map(([q, a]) => `<h3>${q}</h3><p>${a}</p>`).join("\n")}</section>
<p class="links">${c.links}</p>
<footer>${ICON}<span>${c.footer}</span></footer>
</main><script>${bodyScript(c.theme)}</script></body></html>
`;
};

export const robotsTxt = () => `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`;

export const sitemapXml = () => {
  const alt = `<xhtml:link rel="alternate" hreflang="pt-BR" href="${URLS.pt}"/><xhtml:link rel="alternate" hreflang="en" href="${URLS.en}"/><xhtml:link rel="alternate" hreflang="x-default" href="${URLS.pt}"/>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
<url><loc>${URLS.pt}</loc>${alt}</url>
<url><loc>${URLS.en}</loc>${alt}</url>
</urlset>
`;
};

/** The short summary for AI crawlers (llmstxt.org): what vigia is, how to use it, where the data is. */
export const llmsTxt = (installUrl: string, vendors: string[]) => `# vigia

> vigia tells you which lines of your code a vendor's API change will break, before it breaks. It reads vendor API changelogs every day and reports each affected call as file:line.

vigia keeps each change with the vendor's own sentence and a link to it. It then reads TypeScript and JavaScript code with the TypeScript parser (no AI model, no network, the same result every time) and finds the calls a change hits: SDK methods, direct API calls, webhook events and pinned API versions. Only changes that ask something of your code are reported: removed, deprecated, sunset or breaking. With no affected call there is no finding.

## Use it

- [GitHub App](${installUrl}): install it and pick repositories. It opens an issue for each change that hits your code and checks every pull request. No key, no setup.
- [CLI](${SOURCE}#use-it): run \`npx @arnx-dev/vigia\` in a project (Node 24+). It lists the affected lines and exits 1 when a call is affected.
- [Claude Code](${SOURCE}/tree/main/plugin): \`/plugin marketplace add arnx-dev/vigia\`, then \`/plugin install vigia@vigia\`. Claude then checks the project with vigia when you ask whether an API change affects your code.
- [GitHub Action](${SOURCE}#use-it): \`vigia init\` writes one workflow that checks pull requests and opens issues daily.

## Data

- [Change feed](${SITE}/changes.json): every vendor change vigia knows, with its date, kind, the vendor's sentence and link (JSON, updated daily).

## Vendors watched

${vendors.map((v) => `- ${v}`).join("\n")}

## More

- [Full documentation](${SITE}/llms-full.txt)
- [Source code](${SOURCE}): Apache-2.0
- [Página em português](${URLS.pt}) · [English page](${URLS.en})
`;

/** The full text for AI crawlers: the README, then the vendors watched today. */
export const llmsFullTxt = (readme: string, vendors: string[]) =>
  `${readme.trimEnd()}\n\n## Vendors watched now\n\n${vendors.map((v) => `- ${v}`).join("\n")}\n\nLanding page: ${URLS.en} (English), ${URLS.pt} (Português). Feed: ${SITE}/changes.json\n`;
