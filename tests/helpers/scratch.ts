import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * A new scratch directory for one test file. The only place the tests reach the system temp dir: `tmpdir()`
 * follows `TMPDIR`, so a host that keeps scratch space elsewhere sets that variable for the test run.
 */
export function scratchDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}
