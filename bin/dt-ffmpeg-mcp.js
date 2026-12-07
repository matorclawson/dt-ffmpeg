#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { URL } from "node:url";

import { serve } from "../dist/mcp-server.js";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
await serve(process.stdin, process.stdout, version);
