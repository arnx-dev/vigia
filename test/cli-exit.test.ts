import { describe, expect, it } from "vitest";
import { Writable } from "node:stream";
import { exitAfterFlush } from "../src/cli.js";

// `vigia --json | ...` was cut at 64 KB: process.exit ran before a pipe had taken all of stdout.
describe("exitAfterFlush", () => {
  it("exits only once a slow stream has taken everything written to it", async () => {
    let received = 0;
    const slow = new Writable({
      highWaterMark: 1024,
      write(chunk: Buffer, _enc, done) {
        setTimeout(() => {
          received += chunk.length;
          done();
        }, 2);
      },
    });
    const big = "x".repeat(200_000);
    slow.write(big);
    let exitedWith: number | null = null;
    let receivedAtExit = -1;
    await exitAfterFlush(1, [slow], (code) => {
      exitedWith = code;
      receivedAtExit = received;
    });
    expect(exitedWith).toBe(1);
    expect(receivedAtExit).toBe(big.length);
  });
  it("exits with the run's code when the reader went away (`vigia --json | head`)", async () => {
    const closed = new Writable({
      write(_chunk, _enc, done) {
        done(Object.assign(new Error("write EPIPE"), { code: "EPIPE" }));
      },
    });
    let exitedWith: number | null = null;
    await exitAfterFlush(1, [closed], (code) => {
      exitedWith = code;
    });
    expect(exitedWith).toBe(1);
  });
});
