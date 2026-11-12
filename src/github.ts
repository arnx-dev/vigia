import { defaultRun, type Runner } from "./run.js";
import type { Finding } from "./types.js";

function body(group: Finding[]): string {
  const e = group[0].entry;
  const lines = [`${e.vendor} ${e.date} ${e.kind}: "${e.quote}"`, e.url, ""];
  for (const f of group) lines.push(`- ${f.site.file}:${f.site.line}`);
  lines.push("", `Fix, then: \`vigia lock ${e.id}\``);
  return lines.join("\n");
}

const MARKER = "<!-- vigia -->";

function ghEnv(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env = { ...source };
  if (source.VIGIA_GH_TOKEN) env.GH_TOKEN = source.VIGIA_GH_TOKEN;
  delete env.VIGIA_GH_TOKEN;
  return env;
}

export function syncIssues(
  findings: Finding[],
  run: Runner = defaultRun,
  cwd = ".",
  source: NodeJS.ProcessEnv = process.env,
): void {
  const groups = new Map<string, Finding[]>();
  for (const f of findings) {
    if (!f.failing) continue;
    groups.set(f.entry.id, [...(groups.get(f.entry.id) ?? []), f]);
  }
  if (groups.size === 0) return;
  const env = ghEnv(source);

  const list = run(
    "gh",
    ["issue", "list", "--label", "vigia", "--state", "open", "--limit", "1000", "--json", "number,title"],
    cwd,
    undefined,
    env,
  );
  if (list.code !== 0) throw new Error(`gh issue list failed: ${list.stderr.trim()}`);
  let open: { number: number; title: string }[];
  try {
    open = JSON.parse(list.stdout || "[]");
    if (!Array.isArray(open)) throw new Error("not a list");
  } catch {
    throw new Error("gh issue list returned unreadable output");
  }

  run("gh", ["label", "create", "vigia", "--color", "FBCA04", "--force"], cwd, undefined, env);

  const errors: string[] = [];
  for (const [id, group] of groups) {
    const e = group[0].entry;
    const existing = open.find((i) => i.title.includes(`[${id}]`));
    const r = existing
      ? run("gh", ["issue", "edit", String(existing.number), "--body", body(group)], cwd, undefined, env)
      : run(
          "gh",
          [
            "issue",
            "create",
            "--title",
            `vigia: ${e.vendor} ${e.kind} — ${e.title} [${id}]`,
            "--label",
            "vigia",
            "--body",
            body(group),
          ],
          cwd,
          undefined,
          env,
        );
    if (r.code !== 0) errors.push(`${id}: ${r.stderr.trim()}`);
  }
  if (errors.length > 0) throw new Error(`gh issue failed: ${errors.join("; ")}`);
}

export function prComment(
  text: string,
  pr: number,
  run: Runner = defaultRun,
  cwd = ".",
  source: NodeJS.ProcessEnv = process.env,
): void {
  const env = ghEnv(source);
  const text2 = `${MARKER}\n${text}`;
  const found = run(
    "gh",
    [
      "api",
      "--paginate",
      `repos/{owner}/{repo}/issues/${pr}/comments`,
      "--jq",
      // Only our own bot's comment: anyone can paste the marker.
      `.[] | select((.body | startswith("${MARKER}")) and .user.login == "github-actions[bot]") | .id`,
    ],
    cwd,
    undefined,
    env,
  );
  const id = found.code === 0 ? found.stdout.split("\n").find((l) => /^\d+$/.test(l.trim()))?.trim() : undefined;
  const patched = id
    ? run("gh", ["api", "-X", "PATCH", `repos/{owner}/{repo}/issues/comments/${id}`, "-F", "body=@-"], cwd, text2, env)
    : null;
  if (patched?.code === 0) return;
  const r = run("gh", ["pr", "comment", String(pr), "--body-file", "-"], cwd, text2, env);
  if (r.code !== 0) throw new Error(r.stderr.trim() || "gh failed");
}
