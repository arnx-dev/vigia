// The arnx.dev mark (two eyes), as served on arnx.dev.
const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0F1115"/><ellipse cx="26" cy="30" rx="8.5" ry="12" fill="#FAF8F3" transform="rotate(-8 26 30)"/><ellipse cx="41" cy="28" rx="7.5" ry="11" fill="#FAF8F3" transform="rotate(-8 41 28)"/><ellipse cx="29" cy="32" rx="3.5" ry="5.5" fill="#0F1115" transform="rotate(-8 29 32)"/><ellipse cx="44" cy="30" rx="3" ry="5" fill="#0F1115" transform="rotate(-8 44 30)"/></svg>`;

const TITLE = { pt: "vigia: saiba antes que quebre", en: "vigia: know before it breaks" };
const DESC = {
  pt: "O vigia lê todo dia os changelogs das APIs dos seus fornecedores e mostra quais linhas do seu código uma mudança vai quebrar.",
  en: "vigia reads vendor API changelogs every day and tells you which lines of your code a change will break.",
};

// Runs before the body is drawn: language from ?lang= or the last choice, theme from the last choice.
const HEAD_SCRIPT = `(function(){var d=document.documentElement,s=null;try{s=window.localStorage}catch(e){}
var q=new URLSearchParams(location.search).get("lang"),l=q==="en"||q==="pt"?q:null;
try{l=l||(s&&s.getItem("vigia-lang"))}catch(e){}
if(l==="en"){d.lang="en";document.title=${JSON.stringify(TITLE.en)}}
var t=null;try{t=s&&s.getItem("vigia-theme")}catch(e){}
if(t==="light"||t==="dark")d.setAttribute("data-theme",t)})();`;

// Wires the two buttons; each choice is kept in this browser only.
const BODY_SCRIPT = `(function(){var d=document.documentElement,s=null;try{s=window.localStorage}catch(e){}
var T=${JSON.stringify(TITLE)},D=${JSON.stringify(DESC)},m=document.querySelector('meta[name="description"]');
var lb=document.getElementById("lang"),tb=document.getElementById("theme");
function save(k,v){try{s&&s.setItem(k,v)}catch(e){}}
function showLang(){var en=d.lang==="en";document.title=en?T.en:T.pt;m.setAttribute("content",en?D.en:D.pt);
lb.setAttribute("aria-label",en?"Ver em português":"View in English")}
function dark(){var t=d.getAttribute("data-theme");return t?t==="dark":window.matchMedia("(prefers-color-scheme: dark)").matches}
function showTheme(){var k=dark();tb.textContent=k?"\\u2600":"\\u263E";
tb.setAttribute("aria-label",d.lang==="en"?(k?"Light theme":"Dark theme"):(k?"Tema claro":"Tema escuro"))}
lb.addEventListener("click",function(){d.lang=d.lang==="en"?"pt-BR":"en";save("vigia-lang",d.lang==="en"?"en":"pt");
var u=new URL(location.href);u.searchParams.delete("lang");history.replaceState(null,"",u);showLang();showTheme()});
tb.addEventListener("click",function(){var t=dark()?"light":"dark";d.setAttribute("data-theme",t);save("vigia-theme",t);showTheme()});
window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change",showTheme);
showLang();showTheme()})();`;

/** Text in both languages: the page shows the one matching <html lang>. */
const t = (tag: string, pt: string, en: string, attrs = "") =>
  `<${tag} lang="pt-BR"${attrs}>${pt}</${tag}><${tag} lang="en"${attrs}>${en}</${tag}>`;

/** The landing page: one self-contained document in the arnx.dev look, Portuguese first. */
export const page = (installUrl: string) => {
  const href = installUrl.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${TITLE.pt}</title>
<meta name="description" content="${DESC.pt}">
<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(ICON)}">
<script>${HEAD_SCRIPT}</script>
<style>
:root{--bg:#faf8f3;--fg:#0f1115;--mut:#555b65;--bd:#e8e0d6;--code:#0f1115;--btn:#0f1115;--btnfg:#faf8f3;color-scheme:light}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#0f1115;--fg:#faf8f3;--mut:#bbc2cf;--bd:#424957;--code:#171a21;--btn:#a7f3d0;--btnfg:#0f1115;color-scheme:dark}}
:root[data-theme="dark"]{--bg:#0f1115;--fg:#faf8f3;--mut:#bbc2cf;--bd:#424957;--code:#171a21;--btn:#a7f3d0;--btnfg:#0f1115;color-scheme:dark}
html[lang="pt-BR"] body [lang="en"]{display:none}
html[lang="en"] body [lang="pt-BR"]{display:none}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:17px/1.65 Inter,system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
main{max-width:44rem;margin:0 auto;padding:2rem 1.5rem 3rem}
a{color:inherit;text-underline-offset:5px}
header{display:flex;align-items:center;gap:.7rem;font-weight:700;font-size:1.15rem}
header svg{width:34px;height:34px}
.tools{margin-left:auto;display:flex;gap:.5rem}
.tools button{min-width:2.6rem;height:2.3rem;padding:0 .7rem;border:1px solid var(--bd);border-radius:7px;background:transparent;color:var(--fg);font:600 .85rem/1 Inter,system-ui,sans-serif;cursor:pointer}
.tools button:hover{border-color:var(--mut)}
#theme{font-size:1.1rem}
.tools button:focus-visible,.b:focus-visible,a:focus-visible{outline:2px solid var(--fg);outline-offset:3px}
h1{font-size:clamp(2.1rem,6vw,3.2rem);line-height:1.1;letter-spacing:-.02em;margin:4rem 0 1.2rem}
p{margin:0 0 1.6rem;color:var(--mut)}
.b{display:inline-block;padding:.85rem 1.3rem;border-radius:7px;background:var(--btn);color:var(--btnfg);font-weight:600;font-size:.95rem;text-decoration:none}
.links{margin:1.5rem 0 0;font-size:.95rem}
h2{font-size:1.15rem;margin:3rem 0 .6rem}
ol{margin:0;padding-left:1.3rem;color:var(--mut)}li{margin-bottom:.6rem}li b{color:var(--fg)}
code{font:.9em "JetBrains Mono",ui-monospace,Menlo,Consolas,monospace;background:var(--bd);color:var(--fg);padding:.1em .4em;border-radius:5px}
pre{margin:3rem 0 0;padding:1.2rem 1.3rem;border-radius:12px;background:var(--code);color:#faf8f3;font:.82rem/1.7 "JetBrains Mono",ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;word-break:break-word}
pre b{color:#ff7878;font-weight:500}pre i{color:#a7f3d0;font-style:normal}
footer{margin-top:4rem;padding-top:1.5rem;border-top:1px solid var(--bd);display:flex;align-items:center;gap:.7rem;color:var(--mut);font-size:.95rem}
footer svg{width:26px;height:26px;flex:none}footer a{color:var(--fg);font-weight:600}
</style>
</head><body><main>
<header>${ICON}<span>vigia</span><div class="tools"><button type="button" id="lang"><span lang="pt-BR">EN</span><span lang="en">PT</span></button><button type="button" id="theme" aria-label="Tema">&#9790;</button></div></header>
${t("h1", "Saiba quais linhas vão quebrar, antes que quebrem.", "Know which lines break, before they break.")}
${t(
  "p",
  "O vigia lê todo dia os changelogs das APIs dos seus fornecedores e mostra quais linhas do seu código uma mudança vai quebrar.\nEle abre uma issue para cada mudança que atinge o seu código e verifica cada pull request.",
  "vigia reads vendor API changelogs every day and tells you which lines of your code a change will break.\nIt opens an issue for each change that hits your code and checks every pull request.",
)}
<a class="b" lang="pt-BR" href="${href}">Instalar no GitHub</a><a class="b" lang="en" href="${href}">Install on GitHub</a>
${t("h2", "Duas formas de usar", "Two ways to use it")}
<ol>
${t(
  "li",
  "<b>No GitHub.</b> Instale o App e escolha os repositórios. Você recebe uma issue para cada mudança que atinge o seu código e uma verificação em cada pull request. Sem chave, sem configuração.",
  "<b>On GitHub.</b> Install the App and pick your repositories. You get an issue for each change that hits your code and a check on every pull request. No key, no setup.",
)}
${t(
  "li",
  '<b>No terminal.</b> Rode <code>vigia</code> no seu projeto e ele lista as linhas afetadas. <a href="https://github.com/arnx-dev/vigia#use-it">Baixe a CLI</a>.',
  '<b>In a terminal.</b> Run <code>vigia</code> in your project and it lists the affected lines. <a href="https://github.com/arnx-dev/vigia#use-it">Get the CLI</a>.',
)}
</ol>
<pre><b>✗ src/lib/firecrawl.ts:14  POST /v1/scrape</b>
  <i>firecrawl 2026-12-10 removed:</i> "The v1 API shuts down on December 10, 2026."
<b>✗ src/checkout.ts:7  POST /v1/checkout/sessions</b>
  <i>stripe 2026-09-30 removed:</i> "Removes the \`payment_method_types\` parameter from the \`create Checkout Session\` method."</pre>
${t(
  "p",
  '<a href="https://github.com/arnx-dev/vigia">Código-fonte</a> · <a href="/changes.json">As mudanças que ele conhece</a>',
  '<a href="https://github.com/arnx-dev/vigia">Source</a> · <a href="/changes.json">The changes it knows about</a>',
  ' class="links"',
)}
<footer>${ICON}${t("span", 'O vigia faz parte da suíte de ferramentas <a href="https://arnx.dev">arnx.dev</a>.', 'vigia is part of the <a href="https://arnx.dev">arnx.dev</a> tool suite.')}</footer>
</main><script>${BODY_SCRIPT}</script></body></html>
`;
};
