#!/usr/bin/env node
// The vigia server: webhooks in, one job at a time out, the feed, and the daily watch.
import { mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { realFirecrawl } from "../firecrawl.js";
import { dailyRun, publishFeed, startDaily } from "./daily.js";
import { Queue, runChild, type Job } from "./jobs.js";
import { forgetRepo, mailRepo } from "./mail.js";
import { createServer } from "./server.js";
import { readSettings } from "./settings.js";
import { spawnJob } from "./spawn.js";
import { sendEmail } from "../email.js";

const s = readSettings(process.env);
const log = (line: string) => process.stdout.write(`${new Date().toISOString()} ${line}\n`);
const JOB = fileURLToPath(new URL("./job-main.js", import.meta.url));
const tmp = join(tmpdir(), "vigia-jobs");
mkdirSync(tmp, { recursive: true });
mkdirSync(s.dataDir, { recursive: true });

async function work(j: Job): Promise<void> {
  if (j.kind === "forget") {
    forgetRepo(j.repo, s);
    log(`${j.repo}: forgotten`);
    return;
  }
  const now = new Date();
  const { findings, email } = await spawnJob(j, {
    s,
    fetch,
    now,
    tmp,
    log,
    child: (input, env, seconds) => runChild(process.execPath, [`--max-old-space-size=${s.jobMemoryMb}`, JOB], input, env, seconds),
  });
  if (j.kind !== "repo" || !s.mailOn || !s.resendKey || !email || findings.length === 0) return;
  // Mail goes only to the address the repository's default branch names in its config (read by the job process).
  const key = s.resendKey;
  const sent = await mailRepo(j.repo, findings, { email }, { s, now, send: (m) => sendEmail(key, m) });
  if (sent > 0) log(`${j.repo}: ${sent} mail sent`);
}

const queue = new Queue(work, (j, e) => log(`${j.repo}: job failed: ${e instanceof Error ? e.message : String(e)}`), {
  max: s.maxWaiting,
  perInst: s.maxWaitingPerInstall,
  onDrop: (j) => log(`${j.repo}: dropped, the queue is full`),
});
publishFeed(s.dataDir, s.watchOn && s.firecrawlKey ? null : "watch is off", new Date());
const feedText = () => readFileSync(join(s.dataDir, "changes.json"), "utf8");

// Installs and removals go to the log and, when a Telegram bot is set, to the operator's chat.
const notice = (text: string) => {
  log(text);
  const tg = s.telegram;
  if (!tg) return;
  fetch(`https://api.telegram.org/bot${tg.token}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: tg.chat, text, disable_web_page_preview: true }),
    signal: AbortSignal.timeout(10_000),
  }).then(
    (r) => (r.ok ? undefined : log(`telegram: HTTP ${r.status}`)),
    () => log("telegram: could not send"),
  );
};

const server = createServer(s, (j) => queue.push(j), feedText, notice);
server.listen(s.port, "127.0.0.1", () => log(`listening on 127.0.0.1:${s.port}; watch ${s.watchOn ? "on" : "off"}; mail ${s.mailOn ? "on" : "off"}`));

const stop = startDaily(
  () => dailyRun({ s, fc: s.firecrawlKey ? realFirecrawl(s.firecrawlKey) : null, now: new Date(), push: (j) => queue.push(j), fetch, log }),
  s.watchHour,
  (e) => log(`daily: failed: ${e instanceof Error ? e.message : String(e)}`),
);

// One bad request or job must not take the server down.
process.on("uncaughtException", (e) => log(`error: ${e instanceof Error ? e.message : String(e)}`));
process.on("unhandledRejection", (e) => log(`error: ${e instanceof Error ? e.message : String(e)}`));

for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.on(sig, () => {
    stop();
    server.close();
    void queue.idle().then(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
