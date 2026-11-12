import { spawnSync } from "node:child_process";

export type Runner = (
  cmd: string,
  args: string[],
  cwd: string,
  input?: string,
  env?: NodeJS.ProcessEnv,
) => { code: number; stdout: string; stderr: string };

export const defaultRun: Runner = (cmd, args, cwd, input, env) => {
  const r = spawnSync(cmd, args, { cwd, input, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return { code: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? (r.error ? r.error.message : "") };
};
