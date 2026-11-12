import type { FirecrawlLike, ScrapeDoc } from "../../src/firecrawl.js";

export class FakeFirecrawl implements FirecrawlLike {
  calls: { url: string; opts: Record<string, unknown> }[] = [];
  private queues = new Map<string, (ScrapeDoc | Error)[]>();

  constructor(docs: Record<string, ScrapeDoc | Error | (ScrapeDoc | Error)[]>) {
    for (const [url, d] of Object.entries(docs)) this.queues.set(url, Array.isArray(d) ? [...d] : [d]);
  }

  async scrape(url: string, opts: Record<string, unknown>): Promise<ScrapeDoc> {
    this.calls.push({ url, opts });
    const q = this.queues.get(url);
    if (!q || q.length === 0) throw new Error(`FakeFirecrawl: no doc for ${url}`);
    const d = q.length > 1 ? q.shift()! : q[0];
    if (d instanceof Error) throw d;
    return d;
  }
}
