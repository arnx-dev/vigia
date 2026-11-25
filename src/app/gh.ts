import { API, ghHeaders } from "./auth.js";

export interface Check {
  conclusion: "success" | "failure" | "neutral";
  title: string;
  summary: string;
}

const MAX_FILE = 64 * 1024;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
/** `owner/name` as GitHub writes it, and nothing that could change a URL or a command line. */
export const isRepoName = (v: unknown): v is string => typeof v === "string" && REPO.test(v) && !v.includes("..");

/** The few GitHub calls the App makes, with one token (an installation token, or the App's own for `installations`). */
export function github(auth: string, call: typeof fetch = fetch) {
  const headers = ghHeaders(auth);
  const get = (path: string, accept?: string) =>
    call(`${API}${path}`, { headers: accept ? { ...headers, accept } : headers, signal: AbortSignal.timeout(20_000) });
  const post = (path: string, body: unknown) =>
    call(`${API}${path}`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  const pages = async <T>(path: string, pick: (body: unknown) => T[]): Promise<T[]> => {
    const out: T[] = [];
    for (let page = 1; page <= 50; page++) {
      const res = await get(`${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`);
      if (!res.ok) throw new Error(`GET ${path}: HTTP ${res.status}`);
      const got = pick(await res.json());
      out.push(...got);
      if (got.length < 100) break;
    }
    return out;
  };

  return {
    async repoInfo(repo: string): Promise<{ sizeKb: number; defaultBranch: string }> {
      const res = await get(`/repos/${repo}`);
      if (!res.ok) throw new Error(`repository: HTTP ${res.status}`);
      const b = (await res.json()) as { size?: unknown; default_branch?: unknown };
      if (typeof b.size !== "number" || typeof b.default_branch !== "string") throw new Error("repository: unreadable answer");
      return { sizeKb: b.size, defaultBranch: b.default_branch };
    },

    /** A file's text at a ref, or null when it is not there. */
    async fileText(repo: string, path: string, ref: string): Promise<string | null> {
      const res = await get(`/repos/${repo}/contents/${path}?ref=${encodeURIComponent(ref)}`, "application/vnd.github.raw+json");
      // A config is a few lines: anything large is not read.
      if (!res.ok || Number(res.headers.get("content-length") ?? 0) > MAX_FILE) return null;
      const text = await res.text();
      return text.length > MAX_FILE ? null : text;
    },

    async createCheck(repo: string, sha: string, c: Check): Promise<void> {
      const res = await post(`/repos/${repo}/check-runs`, {
        name: "vigia",
        head_sha: sha,
        status: "completed",
        conclusion: c.conclusion,
        output: { title: c.title, summary: c.summary.slice(0, 60_000) },
      });
      if (!res.ok) throw new Error(`check run: HTTP ${res.status}`);
    },

    /** Who last changed each line range of a file, by GitHub login. Bots and unlinked authors are left out. */
    async fileAuthors(repo: string, sha: string, path: string): Promise<{ from: number; to: number; login: string }[]> {
      const [owner, name] = repo.split("/");
      const query =
        "query($o:String!,$n:String!,$sha:GitObjectID!,$p:String!){repository(owner:$o,name:$n){object(oid:$sha){... on Commit{" +
        "blame(path:$p){ranges{startingLine endingLine commit{author{user{login}}}}}}}}}";
      const res = await post("/graphql", { query, variables: { o: owner, n: name, sha, p: path } });
      if (!res.ok) return [];
      const body = (await res.json()) as {
        data?: { repository?: { object?: { blame?: { ranges?: { startingLine: number; endingLine: number; commit?: { author?: { user?: { login?: unknown } | null } | null } }[] } } | null } | null };
      };
      const out: { from: number; to: number; login: string }[] = [];
      for (const r of body.data?.repository?.object?.blame?.ranges ?? []) {
        const login = r.commit?.author?.user?.login;
        if (typeof login === "string" && /^[A-Za-z0-9-]+$/.test(login)) out.push({ from: r.startingLine, to: r.endingLine, login });
      }
      return out;
    },

    /** Repositories this installation token can see. */
    installationRepos(): Promise<string[]> {
      return pages("/installation/repositories", (b) =>
        ((b as { repositories?: { full_name?: unknown }[] }).repositories ?? []).map((r) => r.full_name).filter(isRepoName),
      );
    },

    /** Installation ids of the App (needs the App's own token). */
    installations(): Promise<number[]> {
      return pages("/app/installations", (b) =>
        (Array.isArray(b) ? (b as { id?: unknown }[]) : []).map((i) => i.id).filter((id): id is number => typeof id === "number"),
      );
    },
  };
}

export type GitHub = ReturnType<typeof github>;
