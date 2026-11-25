import { createHmac, createSign, timingSafeEqual } from "node:crypto";
import type { Settings } from "./settings.js";

export const API = "https://api.github.com";

/** True when `header` is GitHub's `sha256=<hex>` signature of `body` under `secret`. */
export function verifySignature(secret: string, body: Buffer, header: string | undefined): boolean {
  if (!secret || !header || !/^sha256=[0-9a-f]{64}$/.test(header)) return false;
  const want = createHmac("sha256", secret).update(body).digest();
  return timingSafeEqual(want, Buffer.from(header.slice(7), "hex"));
}

const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url");

/** The App's own token: valid 10 minutes, backdated a minute for clock drift. */
export function appJwt(appId: string, pem: string, now: Date): string {
  const iat = Math.floor(now.getTime() / 1000) - 60;
  const head = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iat, exp: iat + 600, iss: appId })}`;
  return `${head}.${createSign("RSA-SHA256").update(head).sign(pem, "base64url")}`;
}

export const ghHeaders = (auth: string): Record<string, string> => ({
  authorization: `Bearer ${auth}`,
  accept: "application/vnd.github+json",
  "x-github-api-version": "2022-11-28",
  "user-agent": "vigia",
});

const tokens = new Map<string, { token: string; until: number }>();
export const clearTokens = (): void => tokens.clear();

/**
 * A token for one installation, reused until five minutes before it expires.
 * With `repo` (the name without the owner) it works on that repository only, with the permissions a job needs.
 */
export async function installationToken(inst: number, s: Settings, now: Date, post: typeof fetch = fetch, repo?: string): Promise<string> {
  const key = `${inst}:${repo ?? "*"}`;
  const have = tokens.get(key);
  if (have && now.getTime() < have.until) return have.token;
  const res = await post(`${API}/app/installations/${inst}/access_tokens`, {
    method: "POST",
    headers: { ...ghHeaders(appJwt(s.appId, s.privateKey, now)), "content-type": "application/json" },
    signal: AbortSignal.timeout(20_000),
    ...(repo === undefined
      ? {}
      : {
          body: JSON.stringify({
            repositories: [repo],
            permissions: { contents: "read", metadata: "read", issues: "write", pull_requests: "write", checks: "write" },
          }),
        }),
  });
  if (!res.ok) throw new Error(`installation token: HTTP ${res.status}`);
  const body = (await res.json()) as { token?: unknown; expires_at?: unknown };
  if (typeof body.token !== "string" || typeof body.expires_at !== "string") throw new Error("installation token: unreadable answer");
  tokens.set(key, { token: body.token, until: Date.parse(body.expires_at) - 300_000 });
  return body.token;
}
