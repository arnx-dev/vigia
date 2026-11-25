import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Finding } from "./types.js";

/** What was mailed, so a finding is not mailed again on every run. Holds hashes, never addresses. */
export interface Sent {
  schema_version: 1;
  sent: Record<string, Record<string, { at: string; daysLeft: number | null }>>;
}

/** A finding is mailed again when its days left drop to one of these. */
const REMIND_AT = [30, 14, 7, 3, 1];

const hash = (s: string, n: number) => createHash("sha256").update(s).digest("hex").slice(0, n);

export const sentPath = (root: string) => join(root, ".vigia", "sent.json");

export function readSent(root: string): Sent {
  const file = sentPath(root);
  if (!existsSync(file)) return { schema_version: 1, sent: {} };
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<Sent>;
    return { schema_version: 1, sent: raw.sent && typeof raw.sent === "object" ? raw.sent : {} };
  } catch {
    return { schema_version: 1, sent: {} };
  }
}

export function writeSent(root: string, sent: Sent): void {
  const file = sentPath(root);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(sent, null, 2) + "\n");
}

export const recipientKey = (address: string) => hash(address.trim().toLowerCase(), 16);

/** Follows the call, not its line number: moving the code does not make it new. */
export const findingKey = (f: Finding) => `${f.entry.id}@${f.site.file}#${hash(f.site.snippet.trim(), 8)}`;

export function due(f: Finding, sent: Sent, address: string): boolean {
  const prev = sent.sent[recipientKey(address)]?.[findingKey(f)];
  if (!prev) return true;
  const left = f.daysLeft;
  if (left === null) return false;
  return REMIND_AT.some((t) => left <= t && (prev.daysLeft === null || prev.daysLeft > t));
}

export function record(sent: Sent, address: string, findings: Finding[], now: Date): void {
  const mine = (sent.sent[recipientKey(address)] ??= {});
  for (const f of findings) mine[findingKey(f)] = { at: now.toISOString().slice(0, 10), daysLeft: f.daysLeft };
}

/** Drops calls that are no longer affected: if one comes back, it is mailed again. */
export function prune(sent: Sent, current: Finding[]): boolean {
  const live = new Set(current.map(findingKey));
  let changed = false;
  for (const [who, keys] of Object.entries(sent.sent)) {
    for (const k of Object.keys(keys)) {
      if (!live.has(k)) {
        delete keys[k];
        changed = true;
      }
    }
    if (Object.keys(keys).length === 0) {
      delete sent.sent[who];
      changed = true;
    }
  }
  return changed;
}
