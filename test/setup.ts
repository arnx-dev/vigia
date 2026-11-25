import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { vi } from "vitest";

// No test may reach the network or the real home directory.
process.env.HOME = mkdtempSync(join(tmpdir(), "vigia-home-"));
delete process.env.XDG_CACHE_HOME;
vi.stubGlobal("fetch", async () => {
  throw new Error("network call in a test");
});
