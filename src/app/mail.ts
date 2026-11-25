import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "../config.js";
import { buildEmail, type Email } from "../email.js";
import { due, prune, readSent, record, recipientKey, writeSent } from "../sent.js";
import { writeAtomic } from "../store.js";
import type { Finding } from "../types.js";
import { isRepoName } from "./gh.js";
import type { Settings } from "./settings.js";

const FROM = "vigia <vigia@arnx.dev>";
/** One plain address: no display name, no list, nothing that could add a header. */
const ADDRESS = /^[^\s@,;:<>"'()\\]+@[^\s@,;:<>"'()\\]+\.[^\s@,;:<>"'()\\]+$/;

/** Where one repository's record of sent mail is kept (hashes only, no addresses). */
const recordDir = (repo: string, s: Settings): string => join(s.dataDir, "sent", ...repo.split("/"));

/** Today's mail counts. One file for the whole server, so forgetting a repository does not reset them. */
interface Day {
  day: string;
  total: number;
  repos: Record<string, number>;
  /** By hash of the address. */
  to: Record<string, number>;
}

const dayFile = (s: Settings) => join(s.dataDir, "mail-day.json");

function readDay(s: Settings, day: string): Day {
  const fresh: Day = { day, total: 0, repos: {}, to: {} };
  try {
    const raw = JSON.parse(readFileSync(dayFile(s), "utf8")) as Partial<Day>;
    if (raw.day !== day || typeof raw.total !== "number") return fresh;
    return { day, total: raw.total, repos: { ...(raw.repos ?? {}) }, to: { ...(raw.to ?? {}) } };
  } catch {
    return fresh;
  }
}

/**
 * Mails a repository's affected calls to the address its config names, through our sender.
 * Each call once, again as its deadline nears. Per day: at most `mailPerDay` to one repository and to one
 * address, and `mailTotalPerDay` from the whole server.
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
  const today = readDay(s, now.toISOString().slice(0, 10));
  const who = recipientKey(to);
  const name = repo.toLowerCase();
  if (news.length === 0) return 0;
  if (today.total >= s.mailTotalPerDay || (today.repos[name] ?? 0) >= s.mailPerDay || (today.to[who] ?? 0) >= s.mailPerDay) return 0;
  const mail = buildEmail(news, repo, FROM, to, `You get this because .vigia/config.yaml in ${repo} names this address.`);
  if (!mail) return 0;
  // Counted before sending: a mail that may have left is never sent twice over a cap.
  today.total++;
  today.repos[name] = (today.repos[name] ?? 0) + 1;
  today.to[who] = (today.to[who] ?? 0) + 1;
  writeAtomic(dayFile(s), JSON.stringify(today));
  await deps.send(mail);
  record(sent, to, news, now);
  writeSent(dir, sent);
  return 1;
}

/** Removes everything kept about a repository. */
export function forgetRepo(repo: string, s: Settings): void {
  if (!isRepoName(repo)) return;
  const dir = recordDir(repo, s);
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
}
