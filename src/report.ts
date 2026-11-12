import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { lockCommand } from "./render.js";
import { runScan } from "./scan.js";
import type { ChangeEntry, Finding } from "./types.js";

export interface ReportMeta {
  repo: string;
  sha: string;
  generated: string;
}

const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** Only http(s) targets become links; anything else is shown as plain text. */
function link(url: string, label: string): string {
  return /^https?:\/\//i.test(url) ? `<a href="${esc(url)}">${esc(label)}</a>` : esc(label);
}

function card(f: Finding, meta: ReportMeta): string {
  const e = f.entry;
  const kind = e.kind === "changed" && e.breaking ? "changed (breaking)" : e.kind;
  const left = f.daysLeft !== null ? ` · ${f.daysLeft} dias / days left` : "";
  const what = f.site.path !== null ? `${f.site.method} ${f.site.path}` : f.site.snippet;
  const where = `${f.site.file}:${f.site.line}`;
  const real = meta.repo !== "local" && meta.sha !== "unknown" && /^[\w.-]+\/[\w.-]+$/.test(meta.repo);
  const path = f.site.file.split("/").map(encodeURIComponent).join("/");
  const blob = real ? `https://github.com/${meta.repo}/blob/${meta.sha}/${path}#L${f.site.line}` : "";
  const cls = f.failing ? "fail" : "warn";
  return `<article class="card ${cls}">
<h3>${esc(e.title)}</h3>
<p class="meta">${esc(e.vendor)} · ${esc(e.date)} · ${esc(kind)}${esc(left)}</p>
<p><code>${esc(what)}</code> em / in ${link(blob, where)}</p>
<blockquote>${esc(e.quote)}</blockquote>
<p>${link(e.url, "doc")} · <code>${esc(lockCommand(f))}</code></p>
</article>`;
}

const CSS = `:root{--bg:#fff;--fg:#1b1f24;--mut:#59636e;--card:#f6f8fa;--bd:#d0d7de;--fail:#cf222e;--warn:#9a6700;--link:#0969da}
@media (prefers-color-scheme:dark){:root{--bg:#0d1117;--fg:#e6edf3;--mut:#8b949e;--card:#161b22;--bd:#30363d;--fail:#ff7b72;--warn:#d29922;--link:#58a6ff}}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,sans-serif}
main{max-width:46rem;margin:0 auto;padding:1.5rem 1rem}
a{color:var(--link)}h1{margin:0 0 .25rem}h2{margin-top:2rem}
.meta,.foot{color:var(--mut);font-size:.9rem}
.card{background:var(--card);border:1px solid var(--bd);border-left:4px solid var(--fail);border-radius:6px;padding:.5rem 1rem;margin:1rem 0}
.card.warn{border-left-color:var(--warn)}.card h3{margin:.5rem 0 0}
blockquote{margin:.5rem 0;padding-left:.75rem;border-left:3px solid var(--bd);overflow-wrap:anywhere}
code{font:.9em ui-monospace,monospace;overflow-wrap:anywhere}`;

export function renderReport(findings: Finding[], fyi: ChangeEntry[], meta: ReportMeta): string {
  const failing = findings.filter((f) => f.failing);
  const other = findings.filter((f) => !f.failing);
  const parts: string[] = [];
  if (findings.length === 0) parts.push(`<p><strong>Nada a corrigir / Nothing to fix</strong></p>`);
  if (failing.length > 0) parts.push(`<h2>A corrigir / To fix (${failing.length})</h2>`, ...failing.map((f) => card(f, meta)));
  if (other.length > 0) parts.push(`<h2>Atenção / Heads-up (${other.length})</h2>`, ...other.map((f) => card(f, meta)));
  if (fyi.length > 0) {
    parts.push(
      `<h2>FYI (${fyi.length})</h2>`,
      `<p class="meta">Mudanças sem chamada afetada / Changes touching no call site.</p>`,
      `<ul>${fyi.map((e) => `<li>${esc(e.vendor)} ${esc(e.date)}: ${link(e.url, e.title)}</li>`).join("")}</ul>`,
    );
  }
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>vigia report</title>
<style>${CSS}</style>
</head>
<body>
<main>
<h1>vigia</h1>
<p class="meta">${esc(meta.repo)} @ <code>${esc(meta.sha.slice(0, 7))}</code> · ${esc(meta.generated)}</p>
${parts.join("\n")}
</main>
</body>
</html>
`;
}

export function reportCommand(
  rest: string[],
  env: NodeJS.ProcessEnv,
  cwd: string,
  now: Date,
): { ok: true; file: string } | { ok: false } {
  let out: string | undefined;
  let repo: string | undefined;
  let sha: string | undefined;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    const m = /^(--out|--repo|--sha)(?:=(.*))?$/.exec(a);
    if (!m) return { ok: false };
    const v = m[2] ?? rest[++i];
    if (!v || v.startsWith("-")) return { ok: false };
    if (m[1] === "--out") out = v;
    else if (m[1] === "--repo") repo = v;
    else sha = v;
  }
  if (!out) return { ok: false };
  if (!sha) {
    sha = env.GITHUB_SHA;
    if (!sha) {
      try {
        sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
      } catch {
        sha = "unknown";
      }
    }
  }
  const { findings, existing, fyi } = runScan(cwd, now);
  const html = renderReport([...findings, ...existing], fyi, {
    repo: repo ?? env.GITHUB_REPOSITORY ?? "local",
    sha,
    generated: now.toISOString(),
  });
  const file = resolve(cwd, out);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, html);
  return { ok: true, file };
}
