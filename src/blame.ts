import type { Runner } from "./run.js";

const ADDRESS = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

/** True for an address a person reads: not a GitHub no-reply address, not a bot. */
export function deliverable(address: string): boolean {
  if (!ADDRESS.test(address)) return false;
  const a = address.toLowerCase();
  return !a.endsWith("@users.noreply.github.com") && !a.includes("[bot]") && !a.startsWith("noreply@") && !a.startsWith("no-reply@");
}

export function isShallow(root: string, run: Runner): boolean {
  return run("git", ["rev-parse", "--is-shallow-repository"], root).stdout.trim() === "true";
}

/** Address of whoever last changed the line, or null when it is unknown or cannot receive mail. */
export function lineAuthor(root: string, file: string, line: number, run: Runner): string | null {
  const r = run("git", ["blame", "--porcelain", "-L", `${line},${line}`, "--", file], root);
  if (r.code !== 0) return null;
  const m = /^author-mail <([^>]*)>$/m.exec(r.stdout);
  if (!m || m[1] === "not.committed.yet") return null;
  return deliverable(m[1]) ? m[1] : null;
}
