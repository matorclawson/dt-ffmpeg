#!/usr/bin/env node
import { readFileSync } from "node:fs";

import { serve } from "../dist/mcp-server.js";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
await serve(process.stdin, process.stdout, version);
