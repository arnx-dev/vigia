import type { ChangeEntry, Finding } from "./types.js";

/** `file:line` as a code span. The name comes from the repository, so it cannot end the span or start a line. */
export function codePath(file: string, line: number): string {
  // eslint-disable-next-line no-control-regex
  return "`" + `${file}:${line}`.replace(/[`\u0000-\u001f\u007f]/g, "?") + "`";
}

/** Text taken from the code, made safe to show in markdown: no code span, no line break, no mention. */
export function plain(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[`\u0000-\u001f\u007f]/g, "?").replace(/@/g, "@\u200b");
}

/** The lock command for a finding: a version pin is locked with --version. */
export function lockCommand(f: Finding): string {
  return `vigia lock ${f.entry.id}${f.site.via === "version" ? " --version" : ""}`;
}

function block(f: Finding): string {
  const e = f.entry;
  const mark = f.failing ? "✗" : "!";
  const kind = e.kind === "changed" && e.breaking ? "changed (breaking)" : e.kind;
  const left = f.daysLeft !== null ? ` (${f.daysLeft} days left)` : "";
  const what = f.site.path !== null ? `${f.site.method} ${f.site.path}` : f.site.snippet;
  return [
    `${mark} ${f.site.file}:${f.site.line}  ${what}${f.failing ? "" : `  (${f.reason})`}`,
    `  ${e.vendor} ${e.date} ${kind}${left}: "${e.quote}"`,
    `  ${e.url}   lock: ${lockCommand(f)}`,
  ].join("\n");
}

export function renderText(findings: Finding[], fyi: ChangeEntry[], existing: Finding[] = [], range = false): string {
  const lines: string[] = [];
  const failing = findings.filter((f) => f.failing);
  const heads = findings.filter((f) => !f.failing);
  if (findings.length === 0 && existing.length === 0) {
    lines.push("no affected call sites");
  } else {
    if (failing.length > 0) lines.push(failing.map(block).join("\n"));
    if (heads.length > 0) lines.push(range ? "new (heads-up)" : "heads-up", heads.map(block).join("\n"));
    if (existing.length > 0) lines.push("already in the code", existing.map(block).join("\n"));
  }
  if (fyi.length > 0) lines.push(`FYI: ${fyi.length} vendor changes touch no call site.`);
  return lines.join("\n");
}

/** `existing` findings (range mode, on no added line) are listed with existing: true. */
export function renderJson(
  findings: Finding[],
  fyi: ChangeEntry[],
  extra: Record<string, unknown> = {},
  existing: Finding[] = [],
): object {
  const row = (f: Finding, old: boolean) => ({
    id: f.id,
    failing: f.failing,
    existing: old,
    reason: f.reason,
    daysLeft: f.daysLeft,
    site: f.site,
    entry: f.entry,
  });
  return {
    schema_version: 1,
    result: findings.some((f) => f.failing) ? "findings" : "clean",
    findings: [...findings.map((f) => row(f, false)), ...existing.map((f) => row(f, true))],
    fyi,
    ...extra,
  };
}
