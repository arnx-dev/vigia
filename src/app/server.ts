import { createServer as httpServer, type Server } from "node:http";
import { verifySignature } from "./auth.js";
import { isRepoName } from "./gh.js";
import type { Job } from "./jobs.js";
import type { Settings } from "./settings.js";
import { readFileSync } from "node:fs";
import { loadBuiltinCatalog } from "../catalog.js";
import { llmsFullTxt, llmsTxt, page, robotsTxt, sitemapXml } from "./page.js";

const MAX_BODY = 5 * 1024 * 1024;
// Next to dist/ and src/ alike: the repository's own README and share image.
const README = new URL("../../README.md", import.meta.url);
const OG_IMAGE = new URL("../../assets/og.png", import.meta.url);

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

/** One line for the operator when the App is installed or removed; null for every other webhook. */
export function noticeFor(event: string, payload: unknown): string | null {
  const p = rec(payload);
  if (event !== "installation" || (p.action !== "created" && p.action !== "deleted")) return null;
  const login = rec(rec(p.installation).account).login;
  if (typeof login !== "string" || !/^[A-Za-z0-9-]{1,40}$/.test(login)) return null;
  const repos = names(p.repositories);
  const list = repos.slice(0, 10).join(", ") + (repos.length > 10 ? ", ..." : "");
  return `vigia: ${login} ${p.action === "created" ? "installed" : "removed"} the App (${repos.length} ${repos.length === 1 ? "repository" : "repositories"}${list ? ": " + list : ""})`;
}

/**
 * `push` receives each job a signed webhook asks for; `feedText` gives the current feed document;
 * `notice` receives the operator's line for an install or a removal.
 */
export function createServer(s: Settings, push: (j: Job) => void, feedText: () => string, notice: (text: string) => void = () => {}): Server {
  // The public pages do not change while the server runs: built once.
  const vendors = loadBuiltinCatalog().map((v) => v.name);
  const pages: Record<string, [string | Buffer, string]> = {
    "/": [page(s.installUrl, "pt", vendors), "text/html; charset=utf-8"],
    "/en": [page(s.installUrl, "en", vendors), "text/html; charset=utf-8"],
    "/robots.txt": [robotsTxt(), "text/plain; charset=utf-8"],
    "/sitemap.xml": [sitemapXml(), "application/xml; charset=utf-8"],
    "/llms.txt": [llmsTxt(s.installUrl, vendors), "text/markdown; charset=utf-8"],
    "/llms-full.txt": [llmsFullTxt(readFileSync(README, "utf8"), vendors), "text/markdown; charset=utf-8"],
    "/og.png": [readFileSync(OG_IMAGE), "image/png"],
  };
  return httpServer((req, res) => {
    const send = (status: number, body: string | Buffer, type = "text/plain; charset=utf-8", extra: Record<string, string> = {}) => {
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
        const event = typeof req.headers["x-github-event"] === "string" ? (req.headers["x-github-event"] as string) : "";
        for (const j of jobsFor(event, payload)) push(j);
        const line = noticeFor(event, payload);
        if (line) notice(line);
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
      // The English page used to be /?lang=en.
      if (path === "/" && new URLSearchParams((req.url ?? "").split("?")[1] ?? "").get("lang") === "en") {
        return send(301, "moved", undefined, { location: "/en" });
      }
      if (Object.hasOwn(pages, path)) {
        const [body, type] = pages[path];
        return send(200, body, type, { "cache-control": "max-age=300" });
      }
    }
    req.resume();
    send(404, "not found");
  });
}
