#!/usr/bin/env node
import { readFileSync } from "node:fs";

import { cli } from "../dist/cli.js";

const code = await cli(process.argv.slice(2), {
  stdin: () => readFileSync(0, "utf8"),
  out: (text) => process.stdout.write(text),
});
process.exitCode = code;
