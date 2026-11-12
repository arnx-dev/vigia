import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { arnxCheck } from "../src/arnx.js";
import type { Runner } from "../src/run.js";

function root(withTests: boolean): string {
  const r = mkdtempSync(join(tmpdir(), "vigia-arnx-"));
  if (withTests) mkdirSync(join(r, ".arnx", "tests"), { recursive: true });
  return r;
}

describe("arnxCheck", () => {
  it("returns nothing-accepted without spawning when .arnx/tests is missing", () => {
    const run: Runner = () => {
      throw new Error("spawned");
    };
    expect(arnxCheck(root(false), run)).toEqual({ result: "nothing-accepted", failed: [] });
  });

  it("parses a failing run and collects failures from all projects", () => {
    const calls: string[][] = [];
    const run: Runner = (cmd, args) => {
      calls.push([cmd, ...args]);
      return {
        code: 1,
        stderr: "",
        stdout: JSON.stringify({
          result: "fail",
          projects: [
            { failed: [{ test_id: "t1", outcome: "failed", message: "boom", accepted: true }] },
            { failed: [{ test_id: "t2", outcome: "failed", message: "bang", accepted: true }] },
          ],
        }),
      };
    };
    const r = arnxCheck(root(true), run);
    expect(r).toEqual({
      result: "fail",
      failed: [
        { test_id: "t1", message: "boom" },
        { test_id: "t2", message: "bang" },
      ],
    });
    expect(calls[0][0]).toBe(process.execPath);
    expect(calls[0].slice(-2)).toEqual(["check", "--json"]);
    expect(calls[0][1]).toMatch(/arnx[\\/]dist[\\/]cli\.js$/);
  });

  it("parses pass despite exit code", () => {
    const run: Runner = () => ({ code: 0, stderr: "", stdout: JSON.stringify({ result: "pass", projects: [] }) });
    expect(arnxCheck(root(true), run)).toEqual({ result: "pass", failed: [] });
  });

  it("reports error on non-JSON stdout", () => {
    const run: Runner = () => ({ code: 1, stderr: "x", stdout: "not json" });
    expect(arnxCheck(root(true), run).result).toBe("error");
  });

  it("keeps arnx's error text: the JSON error, else the first stderr line", () => {
    const err = JSON.stringify({ result: "error", error: "no .arnx/config.toml: run arnx setup", exit_code: 2 });
    expect(arnxCheck(root(true), () => ({ code: 2, stderr: "progress\n", stdout: err }))).toEqual({
      result: "error",
      failed: [],
      message: "no .arnx/config.toml: run arnx setup",
    });
    const msg = JSON.stringify({ result: "usage-error", message: "unknown option --x" });
    expect(arnxCheck(root(true), () => ({ code: 2, stderr: "", stdout: msg })).message).toBe("unknown option --x");
    const crash = arnxCheck(root(true), () => ({ code: 1, stderr: "\nError: Docker is not running\n  at x\n", stdout: "" }));
    expect(crash).toEqual({ result: "error", failed: [], message: "Error: Docker is not running" });
  });

  it("keeps the no-report reason", () => {
    const out = JSON.stringify({ result: "no-report", projects: [{ no_report: true, no_report_reason: "the tests timed out after 900 s" }] });
    expect(arnxCheck(root(true), () => ({ code: 2, stderr: "", stdout: out })).message).toBe("the tests timed out after 900 s");
  });

  it("spawns arnx without secrets in the env", () => {
    let seen: NodeJS.ProcessEnv | undefined;
    const run: Runner = (_c, _a, _d, _i, env) => {
      seen = env;
      return { code: 0, stderr: "", stdout: JSON.stringify({ result: "pass", projects: [] }) };
    };
    arnxCheck(root(true), run, { PATH: "/bin", VIGIA_GH_TOKEN: "a", GH_TOKEN: "b", GITHUB_TOKEN: "c", FIRECRAWL_API_KEY: "d" });
    expect(seen).toEqual({ PATH: "/bin" });
  });
});
