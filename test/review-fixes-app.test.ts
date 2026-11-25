import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { clearTokens, installationToken } from "../src/app/auth.js";
import { dailyRun, withTimeout } from "../src/app/daily.js";
import { github } from "../src/app/gh.js";
import { Queue, type Job } from "../src/app/jobs.js";
import { forgetRepo, mailRepo } from "../src/app/mail.js";
import { createServer } from "../src/app/server.js";
import { readSettings } from "../src/app/settings.js";
import { spawnJob } from "../src/app/spawn.js";
import { readWatchState, writeWatchState } from "../src/budget.js";
import { loadBuiltinCatalog } from "../src/catalog.js";
import type { Email } from "../src/email.js";
import type { ScrapeDoc } from "../src/firecrawl.js";
import { runScan } from "../src/scan.js";
import { writeStore } from "../src/store.js";
import { FakeFirecrawl } from "./fakes/firecrawl.js";
import { NOW, bareProject, changesDir, entry, settings, tmp } from "./helpers.js";

const findings = () => runScan(bareProject(), NOW, undefined, { storeRoot: changesDir(), builtinOnly: true }).findings.filter((f) => f.failing);

describe("mail caps cannot be reset or multiplied", () => {
  function setup(over: Parameters<typeof settings>[0] = {}) {
    const s = settings({ mailOn: true, resendKey: "re", ...over });
    const mails: Email[] = [];
    const [f] = findings();
    let n = 0;
    const mail = (repo: string, email = "dev@example.com") =>
      mailRepo(repo, [{ ...f, site: { ...f.site, snippet: `call${n++}()` } }], { email }, { s, now: NOW, send: async (m) => (mails.push(m), "id") });
    return { s, mails, mail };
  }
  it("removing and adding the repository again does not start the day's count over", async () => {
    const t = setup({ mailPerDay: 2 });
    for (let i = 0; i < 5; i++) {
      await t.mail("o/r");
      forgetRepo("o/r", t.s);
    }
    expect(t.mails).toHaveLength(2);
  });
  it("one address gets no more than the daily cap, however many repositories name it", async () => {
    const t = setup({ mailPerDay: 2 });
    for (let i = 0; i < 6; i++) await t.mail(`o/r${i}`);
    expect(t.mails).toHaveLength(2);
    expect(await t.mail("o/other", "someone-else@example.com")).toBe(1);
  });
  it("the server sends no more than its total for the day", async () => {
    const t = setup({ mailTotalPerDay: 3 });
    for (let i = 0; i < 6; i++) await t.mail(`o/r${i}`, `dev${i}@example.com`);
    expect(t.mails).toHaveLength(3);
  });
});

describe("a job process that dies", () => {
  const job: Job = { kind: "pull", inst: 7, repo: "o/r", number: 5, base: "main", head: "a".repeat(40) };
  it("leaves a neutral check on the pull request", async () => {
    clearTokens();
    const seen: { url: string; body?: string }[] = [];
    const gh = (async (url: string, init?: RequestInit) => {
      seen.push({ url, body: init?.body ? String(init.body) : undefined });
      return new Response(JSON.stringify({ token: "tok", expires_at: "2099-01-01T00:00:00Z" }), { status: 201 });
    }) as unknown as typeof fetch;
    const r = await spawnJob(job, { s: settings(), fetch: gh, now: new Date(), tmp: tmp("spawn"), log: () => {}, child: async () => ({ code: 134, out: "", timedOut: false }) });
    expect(r).toEqual({ findings: [], email: null });
    const check = seen.find((c) => c.url.endsWith("/repos/o/r/check-runs"))!;
    expect(JSON.parse(check.body!)).toMatchObject({ conclusion: "neutral", output: { title: "vigia could not check this pull request" } });
  });
  it("gets a token for that one repository only, with the four permissions", async () => {
    clearTokens();
    let body: Record<string, unknown> = {};
    const gh = (async (_url: string, init?: RequestInit) => {
      if (init?.body && String(init.body).includes("repositories")) body = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ token: "tok", expires_at: "2099-01-01T00:00:00Z" }), { status: 201 });
    }) as unknown as typeof fetch;
    await spawnJob(job, { s: settings(), fetch: gh, now: new Date(), tmp: tmp("spawn"), log: () => {}, child: async () => ({ code: 0, out: 'RESULT {"findings":[],"email":"a@b.c"}\n', timedOut: false }) });
    expect(body).toEqual({ repositories: ["r"], permissions: { contents: "read", metadata: "read", issues: "write", pull_requests: "write", checks: "write" } });
  });
  it("keeps tokens for different repositories apart", async () => {
    clearTokens();
    let n = 0;
    const gh = (async () => new Response(JSON.stringify({ token: `t${++n}`, expires_at: "2099-01-01T00:00:00Z" }), { status: 201 })) as unknown as typeof fetch;
    const s = settings();
    expect(await installationToken(7, s, NOW, gh, "a")).toBe("t1");
    expect(await installationToken(7, s, NOW, gh, "b")).toBe("t2");
    expect(await installationToken(7, s, NOW, gh, "a")).toBe("t1");
  });
});

describe("a config file too large to be a config", () => {
  it("is treated as missing", async () => {
    const big = (async () => new Response("x".repeat(70_000), { status: 200 })) as unknown as typeof fetch;
    expect(await github("t", big).fileText("o/r", ".vigia/config.yaml", "main")).toBeNull();
    const says = (async () => new Response("email: a@b.c", { status: 200, headers: { "content-length": "99999999" } })) as unknown as typeof fetch;
    expect(await github("t", says).fileText("o/r", ".vigia/config.yaml", "main")).toBeNull();
  });
});

describe("queue limits", () => {
  const repo = (inst: number, name: string): Job => ({ kind: "repo", inst, repo: name });
  const pull = (inst: number, name: string, number = 1): Job => ({ kind: "pull", inst, repo: name, number, base: "main", head: "a".repeat(40) });
  function gated(limits: { max: number; perInst: number }) {
    const ran: string[] = [];
    const dropped: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const q = new Queue(
      async (j) => {
        if (ran.length === 0) await gate;
        ran.push(`${j.kind}:${j.repo}`);
      },
      () => {},
      { ...limits, onDrop: (j) => dropped.push(`${j.kind}:${j.repo}`) },
    );
    return { q, ran, dropped, release };
  }
  it("takes pull requests before repository scans", async () => {
    const t = gated({ max: 100, perInst: 100 });
    t.q.push(repo(1, "o/first"));
    t.q.push(repo(1, "o/a"));
    t.q.push(repo(2, "p/b"));
    t.q.push(pull(3, "q/c"));
    t.release();
    await t.q.idle();
    expect(t.ran).toEqual(["repo:o/first", "pull:q/c", "repo:o/a", "repo:p/b"]);
  });
  it("one installation cannot fill the queue, and the queue has an end", async () => {
    const t = gated({ max: 4, perInst: 2 });
    t.q.push(repo(9, "z/running"));
    for (let i = 0; i < 5; i++) t.q.push(repo(1, `o/r${i}`));
    t.q.push(repo(2, "p/a"));
    t.q.push(repo(3, "q/a"));
    t.q.push(repo(4, "s/a"));
    t.q.push({ kind: "forget", repo: "o/gone" });
    t.release();
    await t.q.idle();
    expect(t.ran).toEqual(["repo:z/running", "repo:o/r0", "repo:o/r1", "repo:p/a", "repo:q/a", "forget:o/gone"]);
    expect(t.dropped).toEqual(["repo:o/r2", "repo:o/r3", "repo:o/r4", "repo:s/a"]);
  });
});

describe("daily run: honest feed and a total budget", () => {
  const PAGE = "https://docs.abacatepay.com/pages/changelog";
  const fx = (n: string) => readFileSync(join(import.meta.dirname, "fixtures", n), "utf8");
  const doc: ScrapeDoc = { markdown: fx("abacatepay-changelog.md"), json: JSON.parse(fx("abacatepay-changelog.json")), changeTracking: { changeStatus: "new" } };
  const noGh = (async () => new Response("[]", { status: 200 })) as unknown as typeof fetch;
  function only(dataDir: string, ...ids: string[]) {
    const last: Record<string, string> = {};
    for (const v of loadBuiltinCatalog()) if (!ids.includes(v.id)) last[v.id] = NOW.toISOString();
    writeWatchState(dataDir, { last, spent: readWatchState(dataDir).spent });
  }
  const run = (s: ReturnType<typeof settings>, fc: FakeFirecrawl, logs: string[] = []) =>
    dailyRun({ s, fc, now: NOW, push: () => {}, fetch: noGh, log: (l) => logs.push(l) });

  it("a vendor whose page could not be read is tried again next time, and the feed says so", async () => {
    const s = settings({ watchOn: true, firecrawlKey: "k" });
    writeStore(s.dataDir, { schema_version: 1, vendor: "abacatepay", pages: {}, entries: [entry] });
    only(s.dataDir, "abacatepay");
    const r = await run(s, new FakeFirecrawl({ [PAGE]: new Error("402 payment required") }));
    expect(r.feed.stale).toBe("1 page could not be read");
    expect(readWatchState(s.dataDir).last.abacatepay).toBeUndefined();
  });

  it("says so when nothing is stored at all", async () => {
    const s = settings({ watchOn: true, firecrawlKey: "k" });
    only(s.dataDir);
    expect((await run(s, new FakeFirecrawl({}))).feed.stale).toBe("no changes stored yet");
  });

  it("stops spending when the total budget is used up, across runs", async () => {
    const s = settings({ watchOn: true, firecrawlKey: "k", creditCap: 12, creditTotal: 7 });
    only(s.dataDir, "abacatepay");
    const first = await run(s, new FakeFirecrawl({ [PAGE]: doc }));
    expect(first.credits).toBe(6);
    expect(readWatchState(s.dataDir).spent).toBe(6);
    only(s.dataDir, "abacatepay");
    const second = await run(s, new FakeFirecrawl({ [PAGE]: doc }));
    expect(second.credits).toBe(1);
    only(s.dataDir, "abacatepay");
    const fc = new FakeFirecrawl({ [PAGE]: doc });
    const third = await run(s, fc);
    expect(fc.calls).toEqual([]);
    expect(third.feed.stale).toBe("credit budget used up");
  });

  it("watches the vendors with the shortest cadence first", async () => {
    const s = settings({ watchOn: true, firecrawlKey: "k", creditCap: 1, cadence: { stripe: 1, "*": 3 } });
    only(s.dataDir, "abacatepay", "stripe");
    const fc = new FakeFirecrawl({});
    await run(s, fc);
    expect(fc.calls[0].url).toContain("stripe");
  });

  it("an unreadable state file counts as empty instead of stopping the server", () => {
    const dir = tmp("state");
    writeFileSync(join(dir, "watch-state.json"), '{"last": {"str');
    expect(readWatchState(dir)).toEqual({ last: {}, spent: 0 });
  });

  it("files are replaced whole, never half-written", () => {
    const dir = tmp("atomic");
    writeWatchState(dir, { last: { stripe: "2026-11-24T09:00:00Z" }, spent: 3 });
    writeStore(dir, { schema_version: 1, vendor: "stripe", pages: {}, entries: [] });
    expect(readdirSync(dir).filter((f) => f.includes(".tmp"))).toEqual([]);
    expect(readdirSync(join(dir, ".vigia", "changes"))).toEqual(["stripe.json"]);
    expect(readWatchState(dir).spent).toBe(3);
  });

  it("gives up on a run that never ends", async () => {
    await expect(withTimeout(new Promise(() => {}), 20)).rejects.toThrow("timed out");
    expect(await withTimeout(Promise.resolve(5), 20)).toBe(5);
  });
});

describe("server", () => {
  it("answers 503 instead of stopping when the feed file is missing", async () => {
    const server = createServer(settings(), () => {}, () => {
      throw new Error("ENOENT");
    });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    const res = await globalThis.realFetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/changes.json`);
    server.close();
    expect(res.status).toBe(503);
  });
  it("has the new limits as settings with defaults", () => {
    const keyFile = join(tmp("key"), "k.pem");
    writeFileSync(keyFile, "x");
    const s = readSettings({ VIGIA_APP_ID: "1", VIGIA_APP_KEY_FILE: keyFile, VIGIA_WEBHOOK_SECRET: "s" });
    expect(s).toMatchObject({ mailTotalPerDay: 50, jobMemoryMb: 512, maxWaiting: 500, maxWaitingPerInstall: 50, creditTotal: 150 });
    expect(existsSync(keyFile)).toBe(true);
  });
});
