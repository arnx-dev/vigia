// The public pages of vigia.arnx.dev: the landing page in Portuguese (/) and English (/en), and the
// files search engines and AI crawlers read (robots.txt, sitemap.xml, llms.txt, llms-full.txt).

// The arnx.dev mark (two eyes), as served on arnx.dev.
const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" rx="14" fill="#0F1115"/><ellipse cx="26" cy="30" rx="8.5" ry="12" fill="#FAF8F3" transform="rotate(-8 26 30)"/><ellipse cx="41" cy="28" rx="7.5" ry="11" fill="#FAF8F3" transform="rotate(-8 41 28)"/><ellipse cx="29" cy="32" rx="3.5" ry="5.5" fill="#0F1115" transform="rotate(-8 29 32)"/><ellipse cx="44" cy="30" rx="3" ry="5" fill="#0F1115" transform="rotate(-8 44 30)"/></svg>`;

export const SITE = "https://vigia.arnx.dev";
const SOURCE = "https://github.com/arnx-dev/vigia";
const URLS = { pt: `${SITE}/`, en: `${SITE}/en` };
// A real alert the App opened on the demo repository: the Firecrawl v1 shutdown.
const DEMO_ALERT = "https://github.com/arnx-dev/vigia-demo/issues/6";
const CONTACT = "info@arnx.dev";

export type Lang = "pt" | "en";

const COPY = {
  pt: {
    htmlLang: "pt-BR",
    locale: "pt_BR",
    title: "vigia: saiba quais integrações vão quebrar quando uma API muda",
    desc: "O vigia lê todo dia os changelogs das APIs que você usa e mostra o arquivo e a linha do seu código que vão quebrar. Grátis para repositórios públicos.",
    h1: "Saiba quais integrações vão quebrar, antes que quebrem.",
    lead: "Fornecedores mudam suas APIs o tempo todo. O aviso está no changelog, mas não chega a quem escreveu a integração. O vigia lê por você, todo dia, e mostra o arquivo e a linha do seu código que vão quebrar, antes do prazo e não depois do incidente.",
    install: "Instalar no GitHub",
    demo: "Ver um alerta de demonstração",
    small: "Grátis para repositórios públicos · sem chave, sem configuração",
    other: { label: "EN", aria: "English version", hreflang: "en" },
    caseTitle: "Na prática: a Firecrawl trocou a API v1 pela v2",
    caseIntro: "A Firecrawl anunciou que a versão antiga da sua API (v1) deixaria de funcionar em 10 de dezembro. Quem não atualizasse a integração para a v2 ficaria fora do ar. Em 19 de novembro, o vigia leu 14 projetos públicos que usam a Firecrawl:",
    stats: [
      ["12 de 14", "projetos ainda usavam a versão antiga e iam parar de funcionar."],
      ["41", "integrações para corrigir, cada uma com o arquivo e a linha exatos."],
      ["3 semanas", "de antecedência: o vigia encontrou tudo em 19 de novembro, e o prazo era 10 de dezembro."],
    ],
    costTitle: "Descobrir tarde custa caro",
    costs: [
      ["Checkout parado", "Num sistema de pagamentos, um endpoint removido vira cobrança que falha e cliente que desiste."],
      ["O aviso não chega", "A mudança é anunciada no changelog ou no guia de migração. O aviso existe, só não chega a quem escreveu a integração."],
      ["IA desatualizada", "Assistentes de código muitas vezes sugerem APIs obsoletas: eles conhecem o que estava nos dados de treino."],
    ],
    forTitle: "Para quem é",
    forWho: [
      "<b>Times que dependem de APIs de terceiros.</b> Pagamentos, scraping, e-mail: cada fornecedor muda a API no ritmo dele.",
      "<b>Integrações em que um erro custa caro.</b> Com o vigia, a mudança vira uma tarefa no repositório antes de virar incidente.",
    ],
    howTitle: "Como funciona",
    how: [
      ["Lê os changelogs", "Todo dia o vigia lê os changelogs dos fornecedores e guarda cada mudança com a frase do próprio fornecedor."],
      ["Procura no seu código", "Encontra no seu código as integrações afetadas: métodos do SDK, requisições diretas à API, eventos de webhook e versões fixadas."],
      ["Avisa com arquivo e linha", "Mostra o arquivo e a linha numa issue, no check do pull request ou no terminal. Com um endereço no <code>.vigia/config.yaml</code>, avisa também por e-mail."],
    ],
    use: [
      "<b>No GitHub.</b> Instale o App e escolha os repositórios. Você recebe uma issue para cada mudança que atinge o seu código e uma verificação em cada pull request. Sem chave, sem configuração.",
      `<b>No terminal.</b> Rode <code>npx @arnx-dev/vigia</code> no seu projeto e ele lista as linhas afetadas. <a href="${SOURCE}#use-it">Mais sobre a CLI</a>.`,
    ],
    vsTitle: "Por que não basta o Dependabot ou uma LLM",
    vsCorner: "Critério",
    vsHead: ["Dependabot", "Perguntar a uma LLM", "vigia"],
    vs: [
      ["Vê endpoint desligado no servidor", "Não: não há versão nova de pacote", "Só se ela souber da mudança", "Sim, lê a fonte todo dia"],
      ["Aponta arquivo e linha", "Não", "Às vezes, sem garantia", "Sim"],
      ["Roda sozinho e avisa o autor", "Só para pacotes", "Não: alguém precisa perguntar", "Sim: issue e check no PR"],
    ],
    plansTitle: "Planos",
    write: "Escrever para",
    plans: [
      ["Repositórios públicos", "Grátis", "GitHub App e CLI.", "install"],
      ["Repositórios privados", "Fale com a gente", "Para usar o vigia em repositórios privados, escreva para a gente.", `mailto:${CONTACT}?subject=vigia%20em%20reposit%C3%B3rios%20privados`],
    ],
    offer: "Repositórios públicos: GitHub App e CLI.",
    vendorsTitle: "Fornecedores acompanhados",
    vendorsNote: "Da Stripe, só as mudanças que o changelog dela marca como breaking.",
    faqTitle: "Perguntas frequentes",
    faq: [
      ["O que o vigia avisa?", "Só mudanças que pedem algo do seu código: algo removido, descontinuado, com data de desligamento ou que quebra compatibilidade. Adições e correções não geram alerta, e sem integração afetada não há aviso."],
      ["Quais linguagens ele lê?", "TypeScript e JavaScript: arquivos .ts, .tsx, .js, .jsx, .mjs, .cjs, .mts e .cts."],
      ["O vigia roda o meu código ou usa IA nele?", "Não. O vigia lê o código com o parser do TypeScript, sem executá-lo e sem modelo de IA: o mesmo código dá sempre o mesmo resultado."],
      ["De onde vêm as mudanças?", "Dos changelogs e guias de migração oficiais de cada fornecedor, lidos todo dia. Cada mudança guarda a frase do próprio fornecedor e o link. A lista completa é pública em vigia.arnx.dev/changes.json."],
      ["Preciso de chave ou configuração?", "Não. O App do GitHub só pede que você escolha os repositórios, e a CLI também não pede chave."],
      ["Qual a diferença para o Dependabot?", "O Dependabot avisa quando um pacote tem versão nova. O vigia avisa quando a API do fornecedor muda, mesmo sem versão nova de pacote: um endpoint desligado no servidor não aparece para ferramentas de dependência."],
    ],
    endTitle: "O próximo desligamento já está anunciado em algum changelog.",
    endText: "Instale o vigia hoje e saiba quais linhas ele atinge antes do prazo.",
    links: `<a href="${SOURCE}">Código-fonte</a> · <a href="/changes.json">As mudanças que ele conhece</a>`,
    footer: 'O vigia faz parte da suíte de ferramentas <a href="https://arnx.dev">arnx.dev</a>.',
    theme: { light: "Tema claro", dark: "Tema escuro" },
  },
  en: {
    htmlLang: "en",
    locale: "en_US",
    title: "vigia: know which integrations break when a vendor API changes",
    desc: "vigia reads vendor API changelogs every day and tells you which lines of your code a change will break, by file and line. Free for public repositories.",
    h1: "Know which integrations break, before they break.",
    lead: "Vendors change their APIs all the time. The notice is in the changelog, but it does not reach whoever wrote the integration. vigia reads it for you, every day, and shows the file and line of your code that will break, before the deadline and not after the incident.",
    install: "Install on GitHub",
    demo: "See a demo alert",
    small: "Free for public repositories · no key, no setup",
    other: { label: "PT", aria: "Versão em português", hreflang: "pt-BR" },
    caseTitle: "In practice: Firecrawl replaced its v1 API with v2",
    caseIntro: "Firecrawl announced that the old version of its API (v1) would stop working on December 10. Anyone who had not moved their integration to v2 would go down. On November 19, vigia read 14 public projects that use Firecrawl:",
    stats: [
      ["12 of 14", "projects still used the old version and were going to stop working."],
      ["41", "integrations to fix, each with its exact file and line."],
      ["3 weeks", "of notice: vigia found them all on November 19, and the deadline was December 10."],
    ],
    costTitle: "Finding out late is expensive",
    costs: [
      ["Checkout down", "In a payment system, a removed endpoint means charges that fail and customers who leave."],
      ["The notice does not arrive", "The change is announced in the changelog or the migration guide. The notice exists; it just does not reach whoever wrote the integration."],
      ["Outdated AI", "Coding assistants often suggest deprecated APIs: they know what was in their training data."],
    ],
    forTitle: "Who it is for",
    forWho: [
      "<b>Teams that depend on third-party APIs.</b> Payments, scraping, e-mail: each vendor changes its API at its own pace.",
      "<b>Integrations where a mistake is expensive.</b> With vigia, the change becomes a task in the repository before it becomes an incident.",
    ],
    howTitle: "How it works",
    how: [
      ["Reads the changelogs", "Every day vigia reads vendor changelogs and keeps each change with the vendor's own sentence."],
      ["Matches your code", "It finds the affected integrations in your code: SDK methods, direct API requests, webhook events and pinned versions."],
      ["Reports file and line", "It names the file and line in an issue, in the pull request check or in the terminal. With an address in <code>.vigia/config.yaml</code>, it also sends an e-mail."],
    ],
    use: [
      "<b>On GitHub.</b> Install the App and pick your repositories. You get an issue for each change that hits your code and a check on every pull request. No key, no setup.",
      `<b>In a terminal.</b> Run <code>npx @arnx-dev/vigia</code> in your project and it lists the affected lines. <a href="${SOURCE}#use-it">More on the CLI</a>.`,
    ],
    vsTitle: "Why Dependabot or an LLM is not enough",
    vsCorner: "Criterion",
    vsHead: ["Dependabot", "Asking an LLM", "vigia"],
    vs: [
      ["Sees an endpoint switched off on the server", "No: there is no new package version", "Only if it knows about the change", "Yes, it reads the source every day"],
      ["Points to file and line", "No", "Sometimes, with no guarantee", "Yes"],
      ["Runs on its own and tells the author", "Only for packages", "No: someone has to ask", "Yes: issue and PR check"],
    ],
    plansTitle: "Plans",
    write: "Write to",
    plans: [
      ["Public repositories", "Free", "GitHub App and CLI.", "install"],
      ["Private repositories", "Talk to us", "To use vigia on private repositories, write to us.", `mailto:${CONTACT}?subject=vigia%20on%20private%20repositories`],
    ],
    offer: "Public repositories: GitHub App and CLI.",
    vendorsTitle: "Vendors it watches",
    vendorsNote: "For Stripe, only the changes its changelog marks as breaking.",
    faqTitle: "Questions",
    faq: [
      ["What does vigia flag?", "Only changes that ask something of your code: removed, deprecated, sunset or breaking. Additions and fixes raise nothing, and with no affected integration there is no finding."],
      ["Which languages does it read?", "TypeScript and JavaScript: .ts, .tsx, .js, .jsx, .mjs, .cjs, .mts and .cts files."],
      ["Does vigia run my code or use AI on it?", "No. vigia reads your code with the TypeScript parser, without running it and without an AI model: the same code always gives the same result."],
      ["Where do the changes come from?", "From each vendor's official changelog and migration guides, read every day. Each change keeps the vendor's own sentence and link. The full list is public at vigia.arnx.dev/changes.json."],
      ["Do I need a key or setup?", "No. The GitHub App only asks you to pick repositories, and the CLI needs no key either."],
      ["How is it different from Dependabot?", "Dependabot tells you when a package has a new version. vigia tells you when the vendor's API changes, even with no new package version: an endpoint switched off on the server does not show up in dependency tools."],
    ],
    endTitle: "The next shutdown is already announced in some changelog.",
    endText: "Install vigia today and know which lines it hits before the deadline.",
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

const CSS = `:root{--bg:#faf8f3;--fg:#0f1115;--mut:#555b65;--bd:#e8e0d6;--card:#fffdf8;--code:#0f1115;--btn:#0f1115;--btnfg:#faf8f3;--acc:#0e7350;--accbg:#e3f1ea;color-scheme:light}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#0f1115;--fg:#faf8f3;--mut:#bbc2cf;--bd:#424957;--card:#171a21;--code:#171a21;--btn:#a7f3d0;--btnfg:#0f1115;--acc:#a7f3d0;--accbg:#16322a;color-scheme:dark}}
:root[data-theme="dark"]{--bg:#0f1115;--fg:#faf8f3;--mut:#bbc2cf;--bd:#424957;--card:#171a21;--code:#171a21;--btn:#a7f3d0;--btnfg:#0f1115;--acc:#a7f3d0;--accbg:#16322a;color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:17px/1.65 Inter,system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
main{max-width:68rem;margin:0 auto;padding:1.5rem 1.5rem 3rem}
a{color:inherit;text-underline-offset:5px}
header{display:flex;align-items:center;gap:.7rem;font-weight:700;font-size:1.15rem}
header svg{width:34px;height:34px}
.tools{margin-left:auto;display:flex;gap:.5rem}
.tools a,.tools button{display:inline-flex;align-items:center;justify-content:center;min-width:2.75rem;min-height:2.75rem;padding:0 .7rem;border:1px solid var(--bd);border-radius:7px;background:transparent;color:var(--fg);font:600 .85rem/1 Inter,system-ui,sans-serif;text-decoration:none;cursor:pointer}
.tools a:hover,.tools button:hover{border-color:var(--mut)}
.tools .hi{background:var(--btn);color:var(--btnfg);border-color:var(--btn)}
#theme{font-size:1.1rem}
a:focus-visible,button:focus-visible{outline:2px solid var(--fg);outline-offset:3px}
.hero{display:grid;grid-template-columns:1.1fr .9fr;gap:3rem;align-items:center;margin:4rem 0 1rem}
h1{font-size:clamp(2.2rem,5vw,3.4rem);line-height:1.08;letter-spacing:-.025em;margin:0 0 1.2rem}
p{margin:0 0 1.4rem;color:var(--mut)}
.lead{font-size:1.1rem}
section .lead{max-width:50rem}
.ctas{display:flex;flex-wrap:wrap;gap:.7rem;align-items:center}
.b{display:inline-block;padding:.9rem 1.35rem;border-radius:8px;background:var(--btn);color:var(--btnfg);font-weight:600;font-size:.98rem;text-decoration:none;border:1px solid var(--btn)}
.b2{background:transparent;color:var(--fg);border-color:var(--bd)}
.b2:hover{border-color:var(--mut)}
.small{font-size:.88rem;margin:.9rem 0 0}
pre{margin:0;padding:1.3rem 1.4rem;border-radius:14px;background:var(--code);color:#faf8f3;font:.8rem/1.75 "JetBrains Mono",ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;word-break:break-word;box-shadow:0 20px 50px -25px rgba(15,17,21,.45)}
pre b{color:#ff7878;font-weight:500}pre i{color:#a7f3d0;font-style:normal}
section{margin-top:4.5rem}
section.sub{margin-top:2.5rem}
h2{font-size:clamp(1.4rem,3vw,1.9rem);line-height:1.2;letter-spacing:-.015em;margin:0 0 1.4rem}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:1rem;list-style:none;padding:0;margin:0}
.grid.two{grid-template-columns:repeat(2,1fr)}
.card{border:1px solid var(--bd);border-radius:12px;padding:1.3rem;background:var(--card)}
.card p{margin:0;font-size:.95rem}
.card .b{margin-top:1rem}
.t{font-size:1.05rem;margin:0 0 .4rem}
.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:1rem;margin:0}
.stats div{border-radius:12px;padding:1.4rem;background:var(--accbg)}
.stats dt{font-size:2.3rem;font-weight:700;line-height:1.1;letter-spacing:-.02em;color:var(--acc)}
.stats dd{margin:.5rem 0 0;color:var(--fg);font-size:.95rem;line-height:1.5}
.num{display:inline-flex;align-items:center;justify-content:center;width:1.9rem;height:1.9rem;border-radius:50%;background:var(--btn);color:var(--btnfg);font-weight:700;font-size:.9rem;margin-bottom:.7rem}
ul.plain{margin:0;padding-left:1.3rem;color:var(--mut)}ul.plain li{margin-bottom:.6rem}ul.plain b,.use b{color:var(--fg)}
.use{display:grid;grid-template-columns:1fr 1fr;gap:1rem;margin-top:1rem}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.lbl{display:none}
.tbl{overflow-x:auto;border:1px solid var(--bd);border-radius:12px}
table{width:100%;border-collapse:collapse;font-size:.93rem;min-width:36rem}
th,td{padding:.85rem 1rem;text-align:left;border-bottom:1px solid var(--bd);vertical-align:top}
tr:last-child td,tr:last-child th{border-bottom:0}
thead th{font-size:.85rem;color:var(--mut)}
td{color:var(--mut)}tbody th{font-weight:600}
th:last-child,td:last-child{background:var(--accbg);color:var(--acc);font-weight:600}
.price{font-size:1.6rem;font-weight:700;letter-spacing:-.01em;margin:.2rem 0 .6rem;color:var(--fg)}
.feat{border:2px solid var(--fg)}
.vendors{display:flex;flex-wrap:wrap;gap:.5rem;list-style:none;padding:0;margin:0 0 .8rem}
.vendors li{margin:0;padding:.35rem .85rem;border:1px solid var(--bd);border-radius:999px;color:var(--fg);font-size:.92rem;background:var(--card)}
.note{font-size:.92rem;margin:0}
.faq{max-width:46rem}
h3{font-size:1rem;margin:1.4rem 0 .3rem}
h3+p{margin-bottom:0}
code{font:.9em "JetBrains Mono",ui-monospace,Menlo,Consolas,monospace;background:var(--bd);color:var(--fg);padding:.1em .4em;border-radius:5px}
.end{margin-top:5rem;padding:2.6rem;border-radius:16px;background:var(--code);color:#faf8f3}
.end h2{color:#faf8f3;max-width:38rem}.end p{color:#bbc2cf}
.end .b{background:#a7f3d0;color:#0f1115;border-color:#a7f3d0}
.links{margin:2rem 0 0;font-size:.95rem}
footer{margin-top:2.5rem;padding-top:1.5rem;border-top:1px solid var(--bd);display:flex;align-items:center;gap:.7rem;color:var(--mut);font-size:.95rem}
footer svg{width:26px;height:26px;flex:none}footer a{color:var(--fg);font-weight:600}
@media (max-width:52rem){.hero{grid-template-columns:1fr;gap:2rem;margin-top:2.5rem}.grid,.grid.two,.stats,.use{grid-template-columns:1fr}.end{padding:1.8rem}section{margin-top:3.5rem}.tools .hi{display:none}table{min-width:0}thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}tbody tr{display:block;padding:1rem;border-bottom:1px solid var(--bd)}tbody tr:last-child{border-bottom:0}tbody th,tbody td{display:block;padding:.25rem 0;border:0;background:none}tbody th{font-size:1rem;margin-bottom:.4rem}.lbl{display:block;font-size:.78rem;font-weight:600;color:var(--mut);margin-top:.5rem}td:last-child{margin-top:.6rem;padding:.6rem .8rem;border-radius:8px;background:var(--accbg)}td:last-child .lbl{color:var(--acc);margin-top:0}}`;

/**
 * A line break between neighbouring blocks of the page body. It changes nothing on screen, but a
 * reader that strips the tags (a text extractor, an AI crawler) no longer gets "12 de 14projetos".
 * The example output in <pre> is left exactly as written.
 */
const spaced = (html: string) => {
  const at = html.indexOf("<main>");
  const body = html
    .slice(at)
    .split(/(<pre>[\s\S]*?<\/pre>)/)
    .map((part) => (part.startsWith("<pre>") ? part : part.replace(/(<\/(?:h1|h2|h3|p|li|dt|dd|td|th|div|span)>)(?=<(?!\/))/g, "$1\n")))
    .join("");
  return html.slice(0, at) + body;
};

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
    featureList: c.how.map(([h, t]) => `${h}. ${t.replace(/<[^>]+>/g, "")}`),
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD", description: c.offer },
  };
  const faq = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    inLanguage: c.htmlLang,
    mainEntity: c.faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })),
  };
  const installButton = (cls = "b") => `<a class="${cls}" href="${href}">${c.install}</a>`;
  const html = `<!doctype html>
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
${CSS}
</style>
</head><body><main>
<header>${ICON}<span>vigia</span><nav class="tools">${installButton("hi")}<a id="lang" href="${otherHref}" hreflang="${c.other.hreflang}" lang="${c.other.hreflang}" aria-label="${c.other.aria}">${c.other.label}</a><button type="button" id="theme" aria-label="${c.theme.dark}">&#9790;</button></nav></header>
<div class="hero"><div>
<h1>${c.h1}</h1>
<p class="lead">${c.lead}</p>
<div class="ctas">${installButton()}<a class="b b2" href="${DEMO_ALERT}">${c.demo}</a></div>
<p class="small">${c.small}</p>
</div>
<pre><b>✗ src/lib/firecrawl.ts:14  POST /v1/scrape</b>
  <i>firecrawl 2026-12-10 removed:</i> "The v1 API shuts down on December 10, 2026."
<b>✗ src/checkout.ts:7  POST /v1/checkout/sessions</b>
  <i>stripe 2026-09-30 removed:</i> "Removes the \`payment_method_types\` parameter from the \`create Checkout Session\` method."</pre>
</div>
<section><h2>${c.caseTitle}</h2>
<p class="lead">${c.caseIntro}</p>
<dl class="stats">${c.stats.map(([n, t]) => `<div><dt>${n}</dt><dd>${t}</dd></div>`).join("")}</dl></section>
<section><h2>${c.costTitle}</h2>
<ul class="grid">${c.costs.map(([h, t]) => `<li class="card"><h3 class="t">${h}</h3><p>${t}</p></li>`).join("")}</ul></section>
<section class="sub"><h2>${c.forTitle}</h2>
<ul class="plain">${c.forWho.map((t) => `<li>${t}</li>`).join("")}</ul></section>
<section><h2>${c.howTitle}</h2>
<ol class="grid">${c.how.map(([h, t], i) => `<li class="card"><span class="num">${i + 1}</span><h3 class="t">${h}</h3><p>${t}</p></li>`).join("")}</ol>
<div class="use">${c.use.map((t) => `<p class="card">${t}</p>`).join("")}</div></section>
<section><h2>${c.vsTitle}</h2>
<div class="tbl"><table><thead><tr><th scope="col"><span class="sr">${c.vsCorner}</span></th>${c.vsHead.map((h) => `<th scope="col">${h}</th>`).join("")}</tr></thead>
<tbody>${c.vs.map(([row, ...cells]) => `<tr><th scope="row">${row}</th>${cells.map((x, i) => `<td><span class="lbl">${c.vsHead[i]}</span> ${x}</td>`).join("")}</tr>`).join("")}</tbody></table></div></section>
<section><h2>${c.plansTitle}</h2>
<ul class="grid two">${c.plans
    .map(([h, price, t, cta], i) => `<li class="card${i === 0 ? " feat" : ""}"><h3 class="t">${h}</h3><div class="price">${price}</div><p>${t}</p>${cta === "install" ? installButton() : `<a class="b b2" href="${cta}">${c.write} ${CONTACT}</a>`}</li>`)
    .join("")}</ul></section>
<section><h2>${c.vendorsTitle}</h2>
<ul class="vendors">${vendors.map((v) => `<li>${esc(v)}</li>`).join("")}</ul>
<p class="note">${c.vendorsNote}</p></section>
<section class="faq"><h2>${c.faqTitle}</h2>
${c.faq.map(([q, a]) => `<h3>${q}</h3><p>${a}</p>`).join("\n")}</section>
<section class="end"><h2>${c.endTitle}</h2><p>${c.endText}</p>
<div class="ctas">${installButton()}</div></section>
<p class="links">${c.links}</p>
<footer>${ICON}<span>${c.footer}</span></footer>
</main><script>${bodyScript(c.theme)}</script></body></html>
`;
  return spaced(html);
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
