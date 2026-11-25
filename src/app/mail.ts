import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "../config.js";
import { buildEmail, type Email } from "../email.js";
import { due, prune, readSent, record, writeSent } from "../sent.js";
import type { Finding } from "../types.js";
import { isRepoName } from "./gh.js";
import type { Settings } from "./settings.js";

const FROM = "vigia <vigia@arnx.dev>";
/** One plain address: no display name, no list, nothing that could add a header. */
const ADDRESS = /^[^\s@,;:<>"'()\\]+@[^\s@,;:<>"'()\\]+\.[^\s@,;:<>"'()\\]+$/;

/** Where one repository's record of sent mail is kept (hashes only, no addresses). */
const recordDir = (repo: string, s: Settings): string => join(s.dataDir, "sent", ...repo.split("/"));

function sentToday(dir: string, day: string): number {
  try {
    const raw = JSON.parse(readFileSync(join(dir, "mail-day.json"), "utf8")) as { day?: unknown; count?: unknown };
    return raw.day === day && typeof raw.count === "number" ? raw.count : 0;
  } catch {
    return 0;
  }
}

/**
 * Mails a repository's affected calls to the address its config names, through our sender.
 * Each call once, again as its deadline nears, and never more than `mailPerDay` mails a day per repository.
 * Returns the number of mails sent.
 */
export async function mailRepo(
  repo: string,
  findings: Finding[],
  config: Config | null,
  deps: { s: Settings; now: Date; send: (m: Email) => Promise<string> },
): Promise<number> {
  const { s, now } = deps;
  const to = config?.email?.trim();
  if (!s.mailOn || !s.resendKey || !to || to.length > 254 || !ADDRESS.test(to) || !isRepoName(repo)) return 0;
  const dir = recordDir(repo, s);
  const failing = findings.filter((f) => f.failing);
  const sent = readSent(dir);
  if (prune(sent, failing)) writeSent(dir, sent);
  const news = failing.filter((f) => due(f, sent, to));
  const day = now.toISOString().slice(0, 10);
  const count = sentToday(dir, day);
  if (news.length === 0 || count >= s.mailPerDay) return 0;
  const mail = buildEmail(news, repo, FROM, to, `You get this because .vigia/config.yaml in ${repo} names this address.`);
  if (!mail) return 0;
  await deps.send(mail);
  record(sent, to, news, now);
  writeSent(dir, sent);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "mail-day.json"), JSON.stringify({ day, count: count + 1 }));
  return 1;
}

/** Removes everything kept about a repository. */
export function forgetRepo(repo: string, s: Settings): void {
  if (!isRepoName(repo)) return;
  const dir = recordDir(repo, s);
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
}
