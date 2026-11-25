import { createServer as httpServer, type Server } from "node:http";
import { verifySignature } from "./auth.js";
import { isRepoName } from "./gh.js";
import type { Job } from "./jobs.js";
import type { Settings } from "./settings.js";

const MAX_BODY = 5 * 1024 * 1024;

const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const names = (v: unknown): string[] => (Array.isArray(v) ? v.map((r) => rec(r).full_name).filter(isRepoName) : []);

/** The jobs a webhook asks for. Fields of the wrong shape give no job; this never throws. */
export function jobsFor(event: string, payload: unknown): Job[] {
  const p = rec(payload);
  const inst = rec(p.installation).id;
  if (typeof inst !== "number" || !Number.isInteger(inst)) return [];
  const scan = (repos: string[]): Job[] => repos.map((repo) => ({ kind: "repo", inst, repo }));
  const forget = (repos: string[]): Job[] => repos.map((repo) => ({ kind: "forget", repo }));

  if (event === "installation") {
    if (p.action === "created") return scan(names(p.repositories));
    if (p.action === "deleted") return forget(names(p.repositories));
    return [];
  }
  if (event === "installation_repositories") {
    if (p.action === "added") return scan(names(p.repositories_added));
    if (p.action === "removed") return forget(names(p.repositories_removed));
    return [];
  }
  if (event === "pull_request") {
    if (p.action !== "opened" && p.action !== "synchronize" && p.action !== "reopened") return [];
    const pr = rec(p.pull_request);
    const repo = rec(p.repository).full_name;
    const base = rec(pr.base).ref;
    const head = rec(pr.head).sha;
    const number = p.number;
    if (!isRepoName(repo) || typeof base !== "string" || typeof head !== "string" || !/^[0-9a-f]{40}$/.test(head)) return [];
    if (typeof number !== "number" || !Number.isInteger(number) || number < 1) return [];
    return [{ kind: "pull", inst, repo, number, base, head }];
  }
  return [];
}

const page = (installUrl: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>vigia</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:40rem;margin:4rem auto;padding:0 1rem}a.b{display:inline-block;padding:.6rem 1rem;border-radius:.4rem;background:#1f6feb;color:#fff;text-decoration:none}</style>
</head><body>
<h1>vigia</h1>
<p>vigia reads vendor API changelogs every day and tells you which lines of your code a change will break.
It opens an issue for each affected call and checks every pull request.</p>
<p><a class="b" href="${installUrl.replace(/"/g, "&quot;")}">Install on GitHub</a></p>
<p><a href="/changes.json">The changes it knows about</a> · <a href="https://github.com/arnx-dev/vigia">Source</a></p>
</body></html>
`;

/** `push` receives each job a signed webhook asks for; `feedText` gives the current feed document. */
export function createServer(s: Settings, push: (j: Job) => void, feedText: () => string): Server {
  return httpServer((req, res) => {
    const send = (status: number, body: string, type = "text/plain; charset=utf-8", extra: Record<string, string> = {}) => {
      res.writeHead(status, { "content-type": type, "x-content-type-options": "nosniff", ...extra });
      res.end(body);
    };
    const path = (req.url ?? "/").split("?")[0];

    if (req.method === "POST" && path === "/webhook") {
      const chunks: Buffer[] = [];
      let size = 0;
      let over = false;
      req.on("data", (c: Buffer) => {
        if (over) return;
        size += c.length;
        if (size > MAX_BODY) {
          over = true;
          send(413, "too large", undefined, { connection: "close" });
          return;
        }
        chunks.push(c);
      });
      req.on("error", () => {});
      req.on("end", () => {
        if (over) return;
        const body = Buffer.concat(chunks);
        const sig = req.headers["x-hub-signature-256"];
        if (!verifySignature(s.webhookSecret, body, typeof sig === "string" ? sig : undefined)) return send(401, "bad signature");
        let payload: unknown;
        try {
          payload = JSON.parse(body.toString("utf8"));
        } catch {
          return send(400, "not json");
        }
        const event = req.headers["x-github-event"];
        for (const j of jobsFor(typeof event === "string" ? event : "", payload)) push(j);
        send(202, "ok");
      });
      return;
    }

    if (req.method === "GET" || req.method === "HEAD") {
      if (path === "/changes.json") {
        let text: string;
        try {
          text = feedText();
        } catch {
          return send(503, "the feed is not ready");
        }
        return send(200, text, "application/json", { "cache-control": "max-age=300", "access-control-allow-origin": "*" });
      }
      if (path === "/healthz") return send(200, "ok");
      if (path === "/") return send(200, page(s.installUrl), "text/html; charset=utf-8");
    }
    req.resume();
    send(404, "not found");
  });
}
