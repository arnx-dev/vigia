import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { forgetRepo, mailRepo } from "../src/app/mail.js";
import type { Email } from "../src/email.js";
import { runScan } from "../src/scan.js";
import { NOW, bareProject, changesDir, settings } from "./helpers.js";

const findings = () => runScan(bareProject(), NOW, undefined, { storeRoot: changesDir(), builtinOnly: true }).findings.filter((f) => f.failing);
const day = (n: number) => new Date(Date.UTC(2026, 10, n, 9));

function setup(over: Parameters<typeof settings>[0] = {}) {
  const s = settings({ mailOn: true, resendKey: "re", ...over });
  const mails: Email[] = [];
  const send = async (m: Email) => {
    mails.push(m);
    return "id";
  };
  const mail = (now = NOW, config: { email?: string } | null = { email: "dev@example.com" }, f = findings()) =>
    mailRepo("o/r", f, config, { s, now, send });
  return { s, mails, mail };
}

describe("mail from the App", () => {
  it("sends nothing when mail is off, when there is no key, or when the repository names no address", async () => {
    for (const over of [{ mailOn: false }, { resendKey: null }]) {
      const t = setup(over);
      expect(await t.mail()).toBe(0);
      expect(t.mails).toEqual([]);
    }
    const t = setup();
    expect(await t.mail(NOW, null)).toBe(0);
    expect(await t.mail(NOW, {})).toBe(0);
    expect(t.mails).toEqual([]);
  });

  it("mails the address the repository names, once", async () => {
    const t = setup();
    expect(await t.mail()).toBe(1);
    expect(t.mails[0]).toMatchObject({ to: "dev@example.com", from: "vigia <vigia@arnx.dev>" });
    expect(t.mails[0].subject).toContain("o/r");
    expect(t.mails[0].text).toContain(".vigia/config.yaml");
    expect(await t.mail()).toBe(0);
    expect(await t.mail(day(20))).toBe(0);
    expect(t.mails).toHaveLength(1);
  });

  it("ignores a value that is not one plain address", async () => {
    const t = setup();
    for (const email of ["a@b.c, x@y.z", "a@b.c\nbcc: x@y.z", "Name <a@b.c>", "nobody", "a@b", " "]) {
      expect(await t.mail(NOW, { email })).toBe(0);
    }
    expect(t.mails).toEqual([]);
  });

  it("stops at the daily cap for one repository and starts again the next day", async () => {
    const t = setup({ mailPerDay: 2 });
    const [f] = findings();
    const other = (i: number) => [{ ...f, site: { ...f.site, snippet: `call${i}()` } }];
    expect(await t.mail(day(10), undefined, other(1))).toBe(1);
    expect(await t.mail(day(10), undefined, other(2))).toBe(1);
    expect(await t.mail(day(10), undefined, other(3))).toBe(0);
    expect(await t.mail(day(11), undefined, other(3))).toBe(1);
    expect(t.mails).toHaveLength(3);
  });

  it("does not record a mail that was refused", async () => {
    const s = settings({ mailOn: true, resendKey: "re" });
    const refuse = async () => {
      throw new Error("resend: HTTP 422");
    };
    await expect(mailRepo("o/r", findings(), { email: "dev@example.com" }, { s, now: NOW, send: refuse })).rejects.toThrow("422");
    const mails: Email[] = [];
    expect(await mailRepo("o/r", findings(), { email: "dev@example.com" }, { s, now: NOW, send: async (m) => (mails.push(m), "id") })).toBe(1);
  });

  it("forgets a repository's record when the App is removed from it", async () => {
    const t = setup();
    await t.mail();
    expect(existsSync(join(t.s.dataDir, "sent", "o", "r"))).toBe(true);
    forgetRepo("o/r", t.s);
    expect(existsSync(join(t.s.dataDir, "sent", "o", "r"))).toBe(false);
    forgetRepo("../../etc", t.s);
    expect(await t.mail()).toBe(1);
  });
});
