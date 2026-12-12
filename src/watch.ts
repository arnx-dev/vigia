import { extractEntries } from "./extract.js";
import { logUsage, watchOptions, type FirecrawlLike, type ScrapeDoc } from "./firecrawl.js";
import { readStore, writeStore, type PageStatus } from "./store.js";
import type { ChangeEntry, Vendor } from "./types.js";

export interface WatchResult {
  vendor: string;
  newEntries: ChangeEntry[];
  pages: { url: string; status: string; warning?: string; error?: string }[];
  credits: number; // watch scrape 1, extraction 5
  /** The run's credit cap stopped work on this vendor; what was left waits for the next run. */
  capped?: boolean;
}

export const MAX_EXTRACTS = 20;

/** Adds a warning once; several are joined with "; ". */
function warn(page: { warning?: string }, w: string): void {
  const all = page.warning ? page.warning.split("; ") : [];
  if (!all.includes(w)) page.warning = [...all, w].join("; ");
}

const plain = (q: string) => q.replace(/[*_`~]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * The same change read again from the same page: the same quote under another day, or on the same
 * day a quote that holds the other (the model quoted more or less of it).
 */
export function sameChange(a: ChangeEntry, b: ChangeEntry): boolean {
  if (a.vendor !== b.vendor || a.url !== b.url) return false;
  const qa = plain(a.quote);
  const qb = plain(b.quote);
  return qa === qb || (a.date === b.date && (qa.includes(qb) || qb.includes(qa)));
}

/** Newest first by the first YYYY-MM-DD in the URL; undated links after, in page order. */
function newestFirst(links: string[]): string[] {
  const day = (l: string) => /\d{4}-\d{2}-\d{2}/.exec(l)?.[0] ?? null;
  return links
    .map((l, i) => ({ l, i, d: day(l) }))
    .sort((a, b) => {
      if (a.d !== null && b.d !== null && a.d !== b.d) return a.d < b.d ? 1 : -1;
      if ((a.d === null) !== (b.d === null)) return a.d === null ? 1 : -1;
      return a.i - b.i;
    })
    .map((x) => x.l);
}

export async function watch(
  fc: FirecrawlLike,
  vendors: Vendor[],
  root: string,
  now: Date,
  opts: {
    maxExtracts?: number;
    since?: string /* YYYY-MM-DD: older dated links are skipped */;
    creditCap?: number /* for the whole run, all vendors together */;
  } = {},
): Promise<WatchResult[]> {
  const stamp = now.toISOString();
  const max = opts.maxExtracts ?? MAX_EXTRACTS;
  const results: WatchResult[] = [];
  let spent = 0;
  const affords = (n: number) => opts.creditCap === undefined || spent + n <= opts.creditCap;
  for (const vendor of vendors) {
    if (!affords(1)) {
      results.push({ vendor: vendor.id, newEntries: [], pages: [], credits: 0, capped: true });
      continue;
    }
    let capped = false;
    const store = readStore(root, vendor.id);
    const known = new Set(store.entries.map((e) => e.id));
    const newEntries: ChangeEntry[] = [];
    const pages: WatchResult["pages"] = [];
    let credits = 0;
    let extracts = 0; // attempts, capped per vendor and run (R27)
    const take = (found: ChangeEntry[]) => {
      for (const e of found) {
        if (known.has(e.id) || store.entries.some((k) => sameChange(k, e))) continue;
        known.add(e.id);
        store.entries.push(e);
        newEntries.push(e);
      }
    };
    const extract = async (url: string, page: WatchResult["pages"][number]) => {
      extracts++;
      const { entries, warning } = await extractEntries(fc, vendor, url, root);
      credits += 5;
      spent += 5;
      if (warning) warn(page, warning);
      return entries;
    };

    for (const d of vendor.docs) {
      if (!affords(1)) {
        capped = true;
        break;
      }
      const page: WatchResult["pages"][number] = { url: d.url, status: "unknown" };
      pages.push(page);
      const fail = (url: string, err: unknown) => {
        store.pages[url] = { status: "unknown", checked: stamp };
        page.status = "unknown";
        page.error = err instanceof Error ? err.message : String(err);
      };
      // Work left for the next run: stored as unknown, so a "same" scrape is still processed (R8).
      const defer = (n: number) => {
        store.pages[d.url] = { status: "unknown", checked: stamp };
        warn(page, n === 1 ? "1 link left for the next run" : `${n} links left for the next run`);
      };
      let doc: ScrapeDoc;
      try {
        doc = await fc.scrape(d.url, watchOptions());
        logUsage(root, { url: d.url, kind: "watch", credits: 1 });
        credits += 1;
        spent += 1;
      } catch (err) {
        fail(d.url, err);
        continue;
      }
      const status: PageStatus = doc.changeTracking?.changeStatus ?? "unknown";
      // A page this store has never recorded is processed even when the service has seen it before.
      const retry = !Object.hasOwn(store.pages, d.url) || store.pages[d.url].status === "unknown";
      page.status = status;
      if (status === "unknown") page.warning = doc.warning ?? "no change tracking in the response";
      if (status === "same" && !retry) continue;
      store.pages[d.url] = { status, checked: stamp };
      if (status === "removed" || status === "unknown") continue;

      if (d.mode === "page") {
        if (!affords(5)) capped = true;
        if (extracts >= max || !affords(5)) {
          store.pages[d.url] = { status: "unknown", checked: stamp };
          page.warning = "extraction left for the next run";
          continue;
        }
        try {
          take(await extract(d.url, page));
        } catch (err) {
          fail(d.url, err);
        }
        continue;
      }
      const re = d.entryLink ? new RegExp(d.entryLink) : null;
      const entryLinks = [...new Set(doc.links ?? [])].filter((l) => re !== null && re.test(l));
      // linkLine: the index says on each link's line what kind of entry it is (e.g. "Breaking").
      const lineRe = d.linkLine ? new RegExp(d.linkLine) : null;
      const indexLines = lineRe ? (doc.markdown ?? "").split("\n") : [];
      const wanted = entryLinks.filter((l) => {
        if (!lineRe) return true;
        const bare = l.replace(/\.md$/, "");
        return indexLines.some((line) => line.includes(bare) && lineRe.test(line));
      });
      if (lineRe && entryLinks.length > 0 && wanted.length === 0) {
        warn(page, `no link passed linkLine: ${entryLinks.length} links skipped`);
      }
      const day = (l: string) => /\d{4}-\d{2}-\d{2}/.exec(l)?.[0] ?? null;
      const links = newestFirst(
        wanted.filter(
          (l) =>
            (opts.since === undefined || day(l) === null || day(l)! >= opts.since) &&
            (!Object.hasOwn(store.pages, l) || store.pages[l].status === "unknown"),
        ),
      );
      const paidFor = opts.creditCap === undefined ? links.length : Math.max(0, Math.floor((opts.creditCap - spent) / 5));
      if (paidFor < Math.min(links.length, Math.max(0, max - extracts))) capped = true;
      const batch = links.slice(0, Math.max(0, Math.min(max - extracts, paidFor)));
      for (const link of batch) {
        try {
          const found = await extract(link, page);
          store.pages[link] = { status: "new", checked: stamp };
          take(found);
        } catch (err) {
          store.pages[link] = { status: "unknown", checked: stamp };
          // Keep the index unknown too, so the next run retries this link.
          fail(d.url, err);
        }
      }
      // Links over the cap stay out of store.pages, so the next run picks them up.
      if (links.length > batch.length) defer(links.length - batch.length);
    }
    writeStore(root, store);
    results.push({ vendor: vendor.id, newEntries, pages, credits, ...(capped ? { capped } : {}) });
  }
  return results;
}
