import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { vi } from "vitest";

// No test may reach the network or the real home directory.
process.env.HOME = mkdtempSync(join(tmpdir(), "vigia-home-"));
delete process.env.XDG_CACHE_HOME;
// The real fetch stays reachable for tests that talk to a server they started on 127.0.0.1.
(globalThis as { realFetch?: typeof fetch }).realFetch = globalThis.fetch;
vi.stubGlobal("fetch", async () => {
  throw new Error("network call in a test");
});

declare global {
  // eslint-disable-next-line no-var
  var realFetch: typeof fetch;
}
