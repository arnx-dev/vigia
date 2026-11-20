import Firecrawl from "firecrawl";
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

export interface ScrapeDoc {
  markdown?: string;
  json?: unknown;
  links?: string[];
  warning?: string;
  changeTracking?: {
    changeStatus?: "new" | "same" | "changed" | "removed";
    previousScrapeAt?: string | null;
    diff?: { text?: string };
  };
}

export interface FirecrawlLike {
  scrape(url: string, opts: Record<string, unknown>): Promise<ScrapeDoc>;
}

export function watchOptions(): Record<string, unknown> {
  return {
    formats: ["markdown", "links", { type: "changeTracking", modes: ["git-diff"], tag: "vigia" }],
    onlyMainContent: true,
  };
}

export function extractOptions(schema: object, prompt: string): Record<string, unknown> {
  return { formats: ["markdown", { type: "json", schema, prompt }], onlyMainContent: true };
}

const STATUSES = ["new", "same", "changed", "removed"] as const;

export function mapChangeTracking(raw: unknown): ScrapeDoc["changeTracking"] {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const out: NonNullable<ScrapeDoc["changeTracking"]> = {};
  if (typeof r.changeStatus === "string" && (STATUSES as readonly string[]).includes(r.changeStatus)) {
    out.changeStatus = r.changeStatus as (typeof STATUSES)[number];
  }
  if (typeof r.previousScrapeAt === "string" || r.previousScrapeAt === null) {
    out.previousScrapeAt = r.previousScrapeAt;
  }
  const diff = r.diff;
  if (diff && typeof diff === "object" && typeof (diff as Record<string, unknown>).text === "string") {
    out.diff = { text: (diff as { text: string }).text };
  }
  return out;
}

const RETRIES = 5;

/** Waits out "rate limit" errors (the service says how long), up to a few tries. */
export function withRetry(
  fc: FirecrawlLike,
  sleep: (ms: number) => Promise<unknown> = (ms) => new Promise((r) => setTimeout(r, ms)),
): FirecrawlLike {
  return {
    async scrape(url, opts) {
      for (let attempt = 0; ; attempt++) {
        try {
          return await fc.scrape(url, opts);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (!/rate limit/i.test(msg) || attempt >= RETRIES) throw err;
          const secs = Number(/retry after (\d+)\s*s/i.exec(msg)?.[1] ?? 20);
          await sleep((secs + 1) * 1000);
        }
      }
    },
  };
}

export function realFirecrawl(apiKey: string): FirecrawlLike {
  const client = new Firecrawl({ apiKey });
  return withRetry({
    async scrape(url, opts) {
      // Options are built by watchOptions/extractOptions; the SDK validates them at runtime.
      const doc = await client.scrape(url, opts as never);
      const out: ScrapeDoc = {};
      if (typeof doc.markdown === "string") out.markdown = doc.markdown;
      if (doc.json !== undefined) out.json = doc.json;
      if (Array.isArray(doc.links)) out.links = doc.links.filter((l): l is string => typeof l === "string");
      if (typeof doc.warning === "string") out.warning = doc.warning;
      const ct = mapChangeTracking(doc.changeTracking);
      if (ct) out.changeTracking = ct;
      return out;
    },
  });
}

export function logUsage(
  root: string,
  rec: { url: string; kind: "watch" | "extract"; credits: number },
): void {
  const dir = join(root, ".vigia");
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, "usage.jsonl"), JSON.stringify({ time: new Date().toISOString(), ...rec }) + "\n");
}
