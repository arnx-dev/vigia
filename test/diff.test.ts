import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addedLines } from "../src/diff.js";

const git = (cwd: string, ...a: string[]) =>
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd, encoding: "utf8" });

describe("addedLines", () => {
  it("returns exact line sets for a 2-hunk diff", () => {
    const dir = mkdtempSync(join(tmpdir(), "vigia-diff-"));
    git(dir, "init", "-q");
    const base = Array.from({ length: 10 }, (_, i) => `l${i + 1}`);
    writeFileSync(join(dir, "a.txt"), base.join("\n") + "\n");
    git(dir, "add", "a.txt");
    git(dir, "commit", "-qm", "base");
    const next = [...base];
    next[1] = "changed2"; // line 2
    next.splice(7, 0, "new8a", "new8b"); // lines 8,9
    writeFileSync(join(dir, "a.txt"), next.join("\n") + "\n");
    writeFileSync(join(dir, "b.txt"), "x\ny\n");
    git(dir, "add", "a.txt", "b.txt");
    git(dir, "commit", "-qm", "next");
    const m = addedLines(dir, "HEAD~1..HEAD");
    expect([...m.get("a.txt")!].sort((x, y) => x - y)).toEqual([2, 8, 9]);
    expect([...m.get("b.txt")!]).toEqual([1, 2]);
  });

  it("throws on an invalid range", () => {
    const dir = mkdtempSync(join(tmpdir(), "vigia-diff-"));
    git(dir, "init", "-q");
    expect(() => addedLines(dir, "nope..nada")).toThrow();
  });

  const repo = () => {
    const dir = mkdtempSync(join(tmpdir(), "vigia-diff-"));
    git(dir, "init", "-q");
    writeFileSync(join(dir, "seed.txt"), "s\n");
    git(dir, "add", "seed.txt");
    git(dir, "commit", "-qm", "base");
    return dir;
  };

  it("handles file names with spaces and quotes", () => {
    const dir = repo();
    writeFileSync(join(dir, "a b.txt"), "x\n");
    writeFileSync(join(dir, 'q"r.txt'), "x\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "n");
    const m = addedLines(dir, "HEAD~1..HEAD");
    expect([...m.get("a b.txt")!]).toEqual([1]);
    expect([...m.get('q"r.txt')!]).toEqual([1]);
  });

  it("treats '+++ ' inside a hunk as content", () => {
    const dir = repo();
    writeFileSync(join(dir, "c.txt"), "keep\n-- gone\n");
    git(dir, "add", "c.txt");
    git(dir, "commit", "-qm", "c");
    writeFileSync(join(dir, "c.txt"), "keep\n++ y\n");
    git(dir, "add", "c.txt");
    git(dir, "commit", "-qm", "d");
    const m = addedLines(dir, "HEAD~1..HEAD");
    expect([...m.get("c.txt")!]).toEqual([2]);
    expect([...m.keys()]).toEqual(["c.txt"]);
  });

  it("paths are relative to a subdirectory root", () => {
    const dir = repo();
    mkdirSync(join(dir, "pkg"));
    writeFileSync(join(dir, "pkg", "z.ts"), "x\n");
    writeFileSync(join(dir, "other.ts"), "x\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "p");
    const m = addedLines(join(dir, "pkg"), "HEAD~1..HEAD");
    expect([...m.keys()]).toEqual(["z.ts"]);
  });
});
