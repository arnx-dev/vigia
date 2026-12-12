import { afterEach, describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import type { Job } from "../src/app/jobs.js";
import { createServer, jobsFor, noticeFor } from "../src/app/server.js";
import { spawnJob } from "../src/app/spawn.js";
import { clearTokens } from "../src/app/auth.js";
import { settings, tmp } from "./helpers.js";

let server: Server | undefined;
afterEach(() => server?.close());

async function start(feed = '{"feed":true}') {
  const pushed: Job[] = [];
  server = createServer(settings(), (j) => pushed.push(j), () => feed);
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const hook = (event: string, payload: unknown, sign: string | null = "s3cret") => {
    const body = JSON.stringify(payload);
    const headers: Record<string, string> = { "x-github-event": event, "content-type": "application/json" };
    if (sign !== null) headers["x-hub-signature-256"] = "sha256=" + createHmac("sha256", sign).update(body).digest("hex");
    return globalThis.realFetch(`${url}/webhook`, { method: "POST", headers, body });
  };
  return { url, pushed, hook };
}

const pull = (action: string) => ({
  action,
  number: 5,
  installation: { id: 7 },
  repository: { full_name: "o/r" },
  pull_request: { base: { ref: "main" }, head: { sha: "a".repeat(40) } },
});

describe("webhook", () => {
  it("refuses a request that is unsigned or signed with another secret", async () => {
    const s = await start();
    expect((await s.hook("pull_request", pull("opened"), null)).status).toBe(401);
    expect((await s.hook("pull_request", pull("opened"), "wrong")).status).toBe(401);
    expect(s.pushed).toEqual([]);
  });

  it("refuses a body over 5 MB before reading it as JSON", async () => {
    const s = await start();
    const res = await s.hook("pull_request", { junk: "x".repeat(6 * 1024 * 1024) }).catch(() => ({ status: 413 }));
    expect(res.status).toBe(413);
    expect(s.pushed).toEqual([]);
  });

  it("queues one job for a signed pull request event", async () => {
    const s = await start();
    expect((await s.hook("pull_request", pull("opened"))).status).toBe(202);
    expect(s.pushed).toEqual([{ kind: "pull", inst: 7, repo: "o/r", number: 5, base: "main", head: "a".repeat(40) }]);
  });

  it("answers a signed event it does not use without queuing anything", async () => {
    const s = await start();
    expect((await s.hook("ping", { zen: "x" })).status).toBe(202);
    expect((await s.hook("pull_request", pull("closed"))).status).toBe(202);
    expect(s.pushed).toEqual([]);
  });

  it("answers a signed body that is not JSON with 400", async () => {
    const s = await start();
    const body = "not json";
    const sig = "sha256=" + createHmac("sha256", "s3cret").update(body).digest("hex");
    const res = await globalThis.realFetch(`${s.url}/webhook`, { method: "POST", headers: { "x-github-event": "ping", "x-hub-signature-256": sig }, body });
    expect(res.status).toBe(400);
  });
});

describe("pages", () => {
  it("serves the feed, a health answer, the landing page and 404", async () => {
    const s = await start('{"feed":1}');
    const feed = await globalThis.realFetch(`${s.url}/changes.json`);
    expect(await feed.text()).toBe('{"feed":1}');
    expect(feed.headers.get("content-type")).toBe("application/json");
    expect(feed.headers.get("access-control-allow-origin")).toBe("*");
    expect(await (await globalThis.realFetch(`${s.url}/healthz`)).text()).toBe("ok");
    const home = await (await globalThis.realFetch(`${s.url}/`)).text();
    expect(home).toContain('href="https://github.com/apps/vigia-watch"');
    expect(home).toContain('<html lang="pt-BR"');
    const english = await globalThis.realFetch(`${s.url}/en`);
    expect(await english.text()).toContain('<html lang="en"');
    const old = await globalThis.realFetch(`${s.url}/?lang=en`, { redirect: "manual" });
    expect(old.status).toBe(301);
    expect(old.headers.get("location")).toBe("/en");
    expect(await (await globalThis.realFetch(`${s.url}/robots.txt`)).text()).toContain("Sitemap: https://vigia.arnx.dev/sitemap.xml");
    const map = await globalThis.realFetch(`${s.url}/sitemap.xml`);
    expect(map.headers.get("content-type")).toBe("application/xml; charset=utf-8");
    expect(await (await globalThis.realFetch(`${s.url}/llms.txt`)).text()).toContain("Stripe");
    expect(await (await globalThis.realFetch(`${s.url}/llms-full.txt`)).text()).toContain("## What vigia reads in your code");
    const og = await globalThis.realFetch(`${s.url}/og.png`);
    expect(og.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await og.arrayBuffer()).subarray(1, 4).toString()).toBe("PNG");
    expect((await globalThis.realFetch(`${s.url}/nothing`)).status).toBe(404);
    expect((await globalThis.realFetch(`${s.url}/changes.json`, { method: "POST" })).status).toBe(404);
  });
});

describe("jobsFor", () => {
  const repos = [{ full_name: "o/a" }, { full_name: "o/b" }];
  it("scans every repository of a new installation", () => {
    expect(jobsFor("installation", { action: "created", installation: { id: 7 }, repositories: repos })).toEqual([
      { kind: "repo", inst: 7, repo: "o/a" },
      { kind: "repo", inst: 7, repo: "o/b" },
    ]);
  });
  it("scans repositories added later and forgets removed ones", () => {
    expect(jobsFor("installation_repositories", { action: "added", installation: { id: 7 }, repositories_added: repos })).toHaveLength(2);
    expect(jobsFor("installation_repositories", { action: "removed", installation: { id: 7 }, repositories_removed: repos })).toEqual([
      { kind: "forget", repo: "o/a" },
      { kind: "forget", repo: "o/b" },
    ]);
    expect(jobsFor("installation", { action: "deleted", installation: { id: 7 }, repositories: repos })).toEqual([
      { kind: "forget", repo: "o/a" },
      { kind: "forget", repo: "o/b" },
    ]);
  });
  it("takes pull requests when opened, pushed to or reopened", () => {
    for (const a of ["opened", "synchronize", "reopened"]) expect(jobsFor("pull_request", pull(a))).toHaveLength(1);
    for (const a of ["closed", "edited", "labeled"]) expect(jobsFor("pull_request", pull(a))).toEqual([]);
  });
  it("gives nothing, and does not throw, for fields of the wrong shape", () => {
    for (const p of [null, 3, "x", {}, { action: "opened" }, { ...pull("opened"), number: "5" }, { ...pull("opened"), repository: { full_name: "../x" } },
      { ...pull("opened"), pull_request: { base: { ref: "main" }, head: { sha: "zz" } } }, { ...pull("opened"), installation: {} }]) {
      expect(jobsFor("pull_request", p)).toEqual([]);
    }
    expect(jobsFor("installation", { action: "created", installation: { id: 7 }, repositories: [{ full_name: 3 }, null, { full_name: "o/ok" }] })).toEqual([
      { kind: "repo", inst: 7, repo: "o/ok" },
    ]);
  });
});

describe("spawnJob", () => {
  const job: Job = { kind: "pull", inst: 7, repo: "o/r", number: 5, base: "main", head: "a".repeat(40) };
  const gh = (seen: { url: string; body?: string }[]) =>
    (async (url: string, init?: RequestInit) => {
      seen.push({ url, body: init?.body ? String(init.body) : undefined });
      if (url.endsWith("/access_tokens")) return new Response(JSON.stringify({ token: "tok", expires_at: "2099-01-01T00:00:00Z" }), { status: 201 });
      return new Response("{}", { status: 201 });
    }) as unknown as typeof fetch;

  it("hands the child the job, the token and only the settings it needs", async () => {
    clearTokens();
    const seen: { url: string; body?: string }[] = [];
    let input = "";
    const r = await spawnJob(job, {
      s: settings({ firecrawlKey: "fc-secret", resendKey: "re-secret" }), fetch: gh(seen), now: new Date(), tmp: tmp("spawn"), log: () => {},
      child: async (text) => {
        input = text;
        return { code: 0, out: 'o/r#5: 1 affected calls added\nRESULT {"findings":[{"id":"x"}]}\n', timedOut: false };
      },
    });
    const sent = JSON.parse(input);
    expect(sent.job).toEqual(job);
    expect(sent.token).toBe("tok");
    expect(Object.keys(sent.s).sort()).toEqual(["botLogin", "dataDir", "gitBase", "maxRepoKb"]);
    expect(input).not.toContain("s3cret");
    expect(input).not.toContain("fc-secret");
    expect(input).not.toContain("PRIVATE KEY");
    expect(r.findings).toEqual([{ id: "x" }]);
  });

  it("writes a neutral check when the child runs out of time", async () => {
    clearTokens();
    const seen: { url: string; body?: string }[] = [];
    const logs: string[] = [];
    await spawnJob(job, {
      s: settings(), fetch: gh(seen), now: new Date(), tmp: tmp("spawn"), log: (l) => logs.push(l),
      child: async () => ({ code: 1, out: "", timedOut: true }),
    });
    const check = seen.find((c) => c.url.endsWith("/repos/o/r/check-runs"))!;
    expect(JSON.parse(check.body!)).toMatchObject({ head_sha: "a".repeat(40), conclusion: "neutral", output: { title: "vigia ran out of time on this pull request" } });
    expect(logs.join("\n")).toContain("o/r#5: timed out");
  });
});

describe("operator notice", () => {
  const inst = (action: string, repos: string[] = ["o/a", "o/b"]) => ({
    action,
    installation: { id: 7, account: { login: "o" } },
    repositories: repos.map((full_name) => ({ full_name })),
  });

  it("names the account and repositories on an install and on a removal", () => {
    expect(noticeFor("installation", inst("created"))).toBe("vigia: o installed the App (2 repositories: o/a, o/b)");
    expect(noticeFor("installation", inst("deleted", ["o/a"]))).toBe("vigia: o removed the App (1 repository: o/a)");
  });

  it("says nothing for other webhooks or an unreadable account", () => {
    expect(noticeFor("installation", inst("suspend"))).toBeNull();
    expect(noticeFor("pull_request", pull("opened"))).toBeNull();
    expect(noticeFor("installation", { action: "created", installation: { id: 7, account: { login: "a b\nc" } } })).toBeNull();
  });

  it("reaches the server's notice only through a signed webhook", async () => {
    const got: string[] = [];
    server = createServer(settings(), () => {}, () => "{}", (t) => got.push(t));
    await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/webhook`;
    const body = JSON.stringify(inst("created"));
    const post = (sig: string) => globalThis.realFetch(url, { method: "POST", headers: { "x-github-event": "installation", "x-hub-signature-256": sig }, body });
    expect((await post("sha256=00")).status).toBe(401);
    expect(got).toEqual([]);
    expect((await post("sha256=" + createHmac("sha256", "s3cret").update(body).digest("hex"))).status).toBe(202);
    expect(got).toEqual(["vigia: o installed the App (2 repositories: o/a, o/b)"]);
  });
});
