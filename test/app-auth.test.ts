import { describe, expect, it } from "vitest";
import { createHmac, createVerify, generateKeyPairSync } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { appJwt, installationToken, verifySignature, clearTokens } from "../src/app/auth.js";
import { readSettings } from "../src/app/settings.js";
import { tmp } from "./helpers.js";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = privateKey.export({ type: "pkcs8", format: "pem" }) as string;
const keyFile = join(tmp("key"), "app.pem");
writeFileSync(keyFile, pem);
const env = { VIGIA_APP_ID: "42", VIGIA_APP_KEY_FILE: keyFile, VIGIA_WEBHOOK_SECRET: "s3cret" };
const NOW = new Date("2026-11-25T09:00:00Z");

describe("settings", () => {
  it("names the variable that is missing", () => {
    expect(() => readSettings({})).toThrow(/VIGIA_APP_ID/);
    expect(() => readSettings({ VIGIA_APP_ID: "1" })).toThrow(/VIGIA_APP_KEY_FILE/);
    expect(() => readSettings({ VIGIA_APP_ID: "1", VIGIA_APP_KEY_FILE: keyFile })).toThrow(/VIGIA_WEBHOOK_SECRET/);
  });
  it("starts with the watch and mail off and the documented limits", () => {
    const s = readSettings(env);
    expect(s).toMatchObject({
      port: 8787, dataDir: "/var/lib/vigia", appId: "42", botLogin: "vigia-watch[bot]", watchOn: false, mailOn: false,
      creditCap: 12, maxRepoKb: 204800, jobSeconds: 120, mailPerDay: 3, watchHour: 9, firecrawlKey: null, resendKey: null,
    });
    expect(s.cadence).toEqual({ firecrawl: 1, stripe: 1, "*": 3 });
    expect(s.privateKey).toBe(pem);
  });
  it("reads switches and numbers, and refuses a number it cannot read", () => {
    const s = readSettings({ ...env, VIGIA_WATCH: "on", VIGIA_MAIL: "on", VIGIA_CREDIT_CAP: "30", VIGIA_CADENCE: "*=1", FIRECRAWL_API_KEY: "k" });
    expect(s).toMatchObject({ watchOn: true, mailOn: true, creditCap: 30, firecrawlKey: "k" });
    expect(s.cadence).toEqual({ "*": 1 });
    expect(() => readSettings({ ...env, VIGIA_CREDIT_CAP: "lots" })).toThrow(/VIGIA_CREDIT_CAP/);
  });
});

describe("webhook signature", () => {
  const body = Buffer.from('{"zen":"x"}');
  const sig = "sha256=" + createHmac("sha256", "s3cret").update(body).digest("hex");
  it("accepts the right signature", () => expect(verifySignature("s3cret", body, sig)).toBe(true));
  it("refuses a changed body, a missing or malformed header and another algorithm", () => {
    expect(verifySignature("s3cret", Buffer.from('{"zen":"y"}'), sig)).toBe(false);
    expect(verifySignature("s3cret", body, undefined)).toBe(false);
    expect(verifySignature("s3cret", body, "sha256=abc")).toBe(false);
    expect(verifySignature("s3cret", body, sig.replace("sha256=", "sha1="))).toBe(false);
    expect(verifySignature("other", body, sig)).toBe(false);
    expect(verifySignature("", body, "sha256=" + createHmac("sha256", "").update(body).digest("hex"))).toBe(false);
  });
});

describe("app tokens", () => {
  it("signs a short-lived token the public key verifies", () => {
    const [h, p, sgn] = appJwt("42", pem, NOW).split(".");
    expect(createVerify("RSA-SHA256").update(`${h}.${p}`).verify(publicKey, sgn, "base64url")).toBe(true);
    const claims = JSON.parse(Buffer.from(p, "base64url").toString());
    expect(claims.iss).toBe("42");
    expect(claims.exp - claims.iat).toBe(600);
    expect(claims.iat).toBe(NOW.getTime() / 1000 - 60);
  });

  it("asks for an installation token once and again after it expires", async () => {
    clearTokens();
    const s = readSettings(env);
    let calls = 0;
    const post = (async (url: string, init: RequestInit) => {
      calls++;
      expect(url).toBe("https://api.github.com/app/installations/7/access_tokens");
      expect(init.method).toBe("POST");
      return new Response(JSON.stringify({ token: `t${calls}`, expires_at: "2026-11-25T10:00:00Z" }), { status: 201 });
    }) as unknown as typeof fetch;
    expect(await installationToken(7, s, NOW, post)).toBe("t1");
    expect(await installationToken(7, s, new Date("2026-11-25T09:30:00Z"), post)).toBe("t1");
    expect(await installationToken(7, s, new Date("2026-11-25T09:56:00Z"), post)).toBe("t2");
    expect(calls).toBe(2);
  });

  it("fails without leaking the answer when GitHub refuses", async () => {
    clearTokens();
    const post = (async () => new Response('{"message":"Bad credentials"}', { status: 401 })) as unknown as typeof fetch;
    await expect(installationToken(8, readSettings(env), NOW, post)).rejects.toThrow("installation token: HTTP 401");
  });
});
