import { readFileSync } from "node:fs";
import { parseCadence } from "../budget.js";

/** Everything the server can be told without a code change. Read once at start from the environment. */
export interface Settings {
  port: number;
  /** Holds `.vigia/changes`, the watch cache and state, the feed and the mail records. */
  dataDir: string;
  appId: string;
  privateKey: string;
  webhookSecret: string;
  /** Login of the App's bot account, to find its own comments. */
  botLogin: string;
  firecrawlKey: string | null;
  resendKey: string | null;
  watchOn: boolean;
  mailOn: boolean;
  /** Firecrawl credits one daily run may spend. */
  creditCap: number;
  cadence: Record<string, number>;
  watchHour: number;
  maxRepoKb: number;
  jobSeconds: number;
  /** Mails a day to one repository, and to one address. */
  mailPerDay: number;
  /** Mails a day from the whole server. */
  mailTotalPerDay: number;
  /** Memory limit of one job process, in MB. */
  jobMemoryMb: number;
  /** Jobs that may wait; more are dropped. */
  maxWaiting: number;
  maxWaitingPerInstall: number;
  /** Firecrawl credits the watch may spend in total (0 = no total). Counted in watch-state.json. */
  creditTotal: number;
  installUrl: string;
  /** Where the operator hears of installs and removals; null when not set. */
  telegram: { token: string; chat: string } | null;
}

function need(env: NodeJS.ProcessEnv, name: string): string {
  const v = env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
}

function num(env: NodeJS.ProcessEnv, name: string, fallback: number, max = Number.MAX_SAFE_INTEGER): number {
  const v = env[name];
  if (v === undefined || v === "") return fallback;
  if (!/^\d+$/.test(v) || Number(v) > max) throw new Error(`${name} must be a whole number`);
  return Number(v);
}

export function readSettings(env: NodeJS.ProcessEnv): Settings {
  const appId = need(env, "VIGIA_APP_ID");
  const keyFile = need(env, "VIGIA_APP_KEY_FILE");
  const webhookSecret = need(env, "VIGIA_WEBHOOK_SECRET");
  return {
    port: num(env, "PORT", 8787, 65535),
    dataDir: env.VIGIA_DATA || "/var/lib/vigia",
    appId,
    privateKey: readFileSync(keyFile, "utf8"),
    webhookSecret,
    botLogin: env.VIGIA_BOT_LOGIN || "vigia-watch[bot]",
    firecrawlKey: env.FIRECRAWL_API_KEY || null,
    resendKey: env.RESEND_API_KEY || null,
    watchOn: env.VIGIA_WATCH === "on",
    mailOn: env.VIGIA_MAIL === "on",
    creditCap: num(env, "VIGIA_CREDIT_CAP", 12),
    cadence: parseCadence(env.VIGIA_CADENCE ?? "firecrawl=1,stripe=1,*=3"),
    watchHour: num(env, "VIGIA_WATCH_HOUR", 9, 23),
    maxRepoKb: num(env, "VIGIA_MAX_REPO_KB", 204800),
    jobSeconds: num(env, "VIGIA_JOB_SECONDS", 120),
    mailPerDay: num(env, "VIGIA_MAIL_PER_DAY", 3),
    mailTotalPerDay: num(env, "VIGIA_MAIL_TOTAL_PER_DAY", 50),
    jobMemoryMb: num(env, "VIGIA_JOB_MEMORY_MB", 512),
    maxWaiting: num(env, "VIGIA_MAX_WAITING", 500),
    maxWaitingPerInstall: num(env, "VIGIA_MAX_WAITING_PER_INSTALL", 50),
    creditTotal: num(env, "VIGIA_CREDIT_TOTAL", 150),
    installUrl: env.VIGIA_INSTALL_URL || "https://github.com/apps/vigia-watch",
    telegram: env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID ? { token: env.TELEGRAM_BOT_TOKEN, chat: env.TELEGRAM_CHAT_ID } : null,
  };
}
