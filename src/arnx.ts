import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { defaultRun, type Runner } from "./run.js";

export type ArnxResult = "pass" | "fail" | "no-report" | "nothing-accepted" | "tests-changed" | "error";
export interface ArnxCheck {
  result: ArnxResult;
  failed: { test_id: string; message: string }[];
  message?: string; // arnx's own error text (or no-report reason), shown in the PR body
}

const RESULTS: ArnxResult[] = ["pass", "fail", "no-report", "nothing-accepted", "tests-changed"];

const SECRETS = ["VIGIA_GH_TOKEN", "GH_TOKEN", "GITHUB_TOKEN", "FIRECRAWL_API_KEY"];

type CheckJson = {
  result?: unknown;
  error?: unknown;
  message?: unknown;
  projects?: { failed?: { test_id: string; message?: string }[]; no_report_reason?: unknown }[];
};

const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

export function arnxCheck(root: string, run: Runner = defaultRun, source: NodeJS.ProcessEnv = process.env): ArnxCheck {
  if (!existsSync(join(root, ".arnx", "tests"))) return { result: "nothing-accepted", failed: [] };
  const pkg = createRequire(import.meta.url).resolve("@arnx-dev/arnx/package.json");
  const bin = join(dirname(pkg), "dist", "cli.js");
  const env = { ...source };
  for (const k of SECRETS) delete env[k];
  const r = run(process.execPath, [bin, "check", "--json"], root, undefined, env);
  const stderrLine = text(r.stderr.split("\n").find((l) => l.trim() !== ""));
  const error = (message: string | undefined): ArnxCheck =>
    message === undefined ? { result: "error", failed: [] } : { result: "error", failed: [], message };
  let data: CheckJson;
  try {
    data = JSON.parse(r.stdout);
  } catch {
    return error(stderrLine);
  }
  const own = text(data?.error) ?? text(data?.message);
  const result = RESULTS.find((x) => x === data?.result);
  if (!result) return error(own ?? stderrLine);
  const failed = (data.projects ?? []).flatMap((p) =>
    (p.failed ?? []).map((f) => ({ test_id: f.test_id, message: f.message ?? "" })),
  );
  const reason = result === "no-report" ? (data.projects ?? []).map((p) => text(p.no_report_reason)).find(Boolean) : undefined;
  const message = own ?? reason;
  return message === undefined ? { result, failed } : { result, failed, message };
}
