// The arnx.dev mark (two eyes), as served on arnx.dev.
const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0F1115"/><ellipse cx="26" cy="30" rx="8.5" ry="12" fill="#FAF8F3" transform="rotate(-8 26 30)"/><ellipse cx="41" cy="28" rx="7.5" ry="11" fill="#FAF8F3" transform="rotate(-8 41 28)"/><ellipse cx="29" cy="32" rx="3.5" ry="5.5" fill="#0F1115" transform="rotate(-8 29 32)"/><ellipse cx="44" cy="30" rx="3" ry="5" fill="#0F1115" transform="rotate(-8 44 30)"/></svg>`;

/** The landing page: one self-contained document in the arnx.dev look. */
export const page = (installUrl: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>vigia: know before it breaks</title>
<meta name="description" content="vigia reads vendor API changelogs every day and tells you which lines of your code a change will break.">
<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(ICON)}">
<style>
:root{--bg:#faf8f3;--fg:#0f1115;--mut:#555b65;--bd:#e8e0d6;--code:#0f1115;--btn:#0f1115;--btnfg:#faf8f3}
@media (prefers-color-scheme:dark){:root{--bg:#0f1115;--fg:#faf8f3;--mut:#bbc2cf;--bd:#424957;--code:#171a21;--btn:#a7f3d0;--btnfg:#0f1115}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:17px/1.65 Inter,system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
main{max-width:44rem;margin:0 auto;padding:2rem 1.5rem 3rem}
a{color:inherit;text-underline-offset:5px}
header{display:flex;align-items:center;gap:.7rem;font-weight:700;font-size:1.15rem}
header svg{width:34px;height:34px}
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
<header>${ICON}<span>vigia</span></header>
<h1>Know which lines break, before they break.</h1>
<p>vigia reads vendor API changelogs every day and tells you which lines of your code a change will break.
It opens an issue for each change that hits your code and checks every pull request.</p>
<a class="b" href="${installUrl.replace(/"/g, "&quot;")}">Install on GitHub</a>
<h2>Two ways to use it</h2>
<ol>
<li><b>On GitHub.</b> Install the App and pick your repositories. You get an issue for each change that hits your code and a check on every pull request. No key, no setup.</li>
<li><b>In a terminal.</b> Run <code>vigia</code> in your project and it lists the affected lines. <a href="https://github.com/arnx-dev/vigia#use-it">Get the CLI</a>.</li>
</ol>
<pre><b>✗ src/lib/firecrawl.ts:14  POST /v1/scrape</b>
  <i>firecrawl 2026-12-10 removed:</i> "The v1 API shuts down on December 10, 2026."
<b>✗ src/checkout.ts:7  POST /v1/checkout/sessions</b>
  <i>stripe 2026-09-30 removed:</i> "Removes the \`payment_method_types\` parameter from the \`create Checkout Session\` method."</pre>
<p class="links"><a href="https://github.com/arnx-dev/vigia">Source</a> · <a href="/changes.json">The changes it knows about</a></p>
<footer>${ICON}<span>vigia is part of the <a href="https://arnx.dev">arnx.dev</a> tool suite.</span></footer>
</main></body></html>
`;
