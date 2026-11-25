import { defaultRun, type Runner } from "./run.js";
import { codePath } from "./render.js";
import type { Finding } from "./types.js";

function body(group: Finding[], mentions: Map<string, string>, lock: boolean): string {
  const e = group[0].entry;
  const lines = [`${e.vendor} ${e.date} ${e.kind}: "${e.quote}"`, e.url, ""];
  for (const f of group) {
    const who = mentions.get(f.id);
    lines.push(`- ${codePath(f.site.file, f.site.line)}${who ? ` (@${who})` : ""}`);
  }
  if (lock) lines.push("", `Fix, then: \`vigia lock ${e.id}\``);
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
  /** finding id -> GitHub login of whoever last changed the line; shown as a mention */
  mentions: Map<string, string> = new Map(),
): void {
  // The App cannot write a lock into the repository, so it does not suggest one.
  const text = (group: Finding[]) => body(group, mentions, source.VIGIA_APP !== "1");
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
      ? run("gh", ["issue", "edit", String(existing.number), "--body", text(group)], cwd, undefined, env)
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
            text(group),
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
  /** false: only update a comment vigia already wrote; write no new one */
  create = true,
): void {
  const env = ghEnv(source);
  const bot = source.VIGIA_BOT_LOGIN || "github-actions[bot]";
  const text2 = `${MARKER}\n${text}`;
  const found = run(
    "gh",
    [
      "api",
      "--paginate",
      `repos/{owner}/{repo}/issues/${pr}/comments`,
      "--jq",
      // Only our own bot's comment: anyone can paste the marker.
      `.[] | select((.body | startswith("${MARKER}")) and .user.login == ${JSON.stringify(bot)}) | .id`,
    ],
    cwd,
    undefined,
    env,
  );
  const id = found.code === 0 ? found.stdout.split("\n").find((l) => /^\d+$/.test(l.trim()))?.trim() : undefined;
  const patched = id
    ? run("gh", ["api", "-X", "PATCH", `repos/{owner}/{repo}/issues/comments/${id}`, "-F", "body=@-"], cwd, text2, env)
    : null;
  if (patched?.code === 0 || !create) return;
  const r = run("gh", ["pr", "comment", String(pr), "--body-file", "-"], cwd, text2, env);
  if (r.code !== 0) throw new Error(r.stderr.trim() || "gh failed");
}
