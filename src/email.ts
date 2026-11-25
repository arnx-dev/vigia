import type { Finding } from "./types.js";

export interface Email {
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** Resend's shared test sender; a real one needs a domain verified in the Resend account. */
export const DEFAULT_FROM = "vigia <onboarding@resend.dev>";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** One section per vendor change, with the calls it affects. Only failing findings are mailed. */
export function buildEmail(findings: Finding[], repo: string, from: string, to: string, note?: string): Email | null {
  const failing = findings.filter((f) => f.failing);
  if (failing.length === 0) return null;
  const groups = new Map<string, Finding[]>();
  for (const f of failing) groups.set(f.entry.id, [...(groups.get(f.entry.id) ?? []), f]);
  const n = failing.length;
  const subject = `vigia: ${n} ${n === 1 ? "call" : "calls"} in ${repo} affected by vendor API changes`;
  const text: string[] = [`${repo}: ${n} ${n === 1 ? "call is" : "calls are"} affected by vendor API changes.`, ""];
  const html: string[] = [`<p><strong>${esc(repo)}</strong>: ${n} ${n === 1 ? "call is" : "calls are"} affected by vendor API changes.</p>`];
  if (note) {
    text.push(note, "");
    html.push(`<p>${esc(note)}</p>`);
  }
  for (const group of groups.values()) {
    const e = group[0].entry;
    const left = group[0].daysLeft !== null ? ` (${group[0].daysLeft} days left)` : "";
    const head = `${e.vendor} ${e.date} ${e.kind}${left}: ${e.title}`;
    text.push(head, `"${e.quote}"`, e.url, ...group.map((f) => `  ${f.site.file}:${f.site.line}  ${f.reason}`), "");
    html.push(
      `<h3>${esc(head)}</h3>`,
      `<blockquote>${esc(e.quote)}</blockquote>`,
      `<p><a href="${esc(e.url)}">${esc(e.url)}</a></p>`,
      `<ul>${group.map((f) => `<li><code>${esc(f.site.file)}:${f.site.line}</code> ${esc(f.reason)}<br><code>${esc(f.site.snippet)}</code></li>`).join("")}</ul>`,
    );
  }
  return { from, to, subject, text: text.join("\n").trimEnd(), html: html.join("\n") };
}

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

/** Sends through Resend; returns the message id. */
export async function sendEmail(apiKey: string, mail: Email, fetchImpl: FetchLike = fetch): Promise<string> {
  const res = await fetchImpl("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: mail.from, to: [mail.to], subject: mail.subject, text: mail.text, html: mail.html }),
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`Resend answered ${res.status}: ${body.slice(0, 300)}`);
  try {
    return String((JSON.parse(body) as { id?: unknown }).id ?? "");
  } catch {
    return "";
  }
}
