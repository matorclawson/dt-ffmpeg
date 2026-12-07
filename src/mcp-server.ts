import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { z } from "zod";

import { FFmpegError } from "./errors.js";
import { MCP_TOOLS, findTool } from "./mcp-tools.js";

/**
 * A stdio MCP server with no SDK: newline-delimited JSON-RPC 2.0 on stdin and stdout (the MCP stdio transport),
 * covering `initialize`, `ping`, `tools/list` and `tools/call`, which is everything the ten tools need. Only
 * protocol messages go to stdout; diagnostics go to stderr. For a trusted local caller, not a sandbox.
 */
const SUPPORTED = ["2025-06-18", "2025-03-26", "2024-11-05"];

interface Request {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

type Response = { jsonrpc: "2.0"; id: string | number | null; result?: unknown; error?: { code: number; message: string } };

const fail = (id: Request["id"], code: number, message: string): Response => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

function toolList() {
  return MCP_TOOLS.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: z.toJSONSchema(z.object(tool.inputShape), { io: "input" }),
  }));
}

/** Answer one parsed message. Returns `null` for notifications, which get no reply. */
export async function handleMessage(message: unknown, version: string): Promise<Response | null> {
  if (typeof message !== "object" || message === null || Array.isArray(message)) return fail(null, -32600, "invalid request");
  const request = message as Request;
  const { id, method, params } = request;
  if (typeof method !== "string") return fail(id, -32600, "invalid request");
  if (id === undefined) return null;
  switch (method) {
    case "initialize": {
      const asked = params?.["protocolVersion"];
      const protocolVersion = typeof asked === "string" && SUPPORTED.includes(asked) ? asked : (SUPPORTED[0] as string);
      return { jsonrpc: "2.0", id, result: { protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "dt-ffmpeg", version } } };
    }
    case "ping":
      return { jsonrpc: "2.0", id, result: {} };
    case "tools/list":
      return { jsonrpc: "2.0", id, result: { tools: toolList() } };
    case "tools/call": {
      const name = params?.["name"];
      const tool = typeof name === "string" ? findTool(name) : undefined;
      if (!tool) return fail(id, -32602, `unknown tool: ${String(name)}`);
      try {
        const value = await tool.handler((params?.["arguments"] ?? {}) as Record<string, unknown>);
        const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
        return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text }] } };
      } catch (error) {
        const detail = error instanceof FFmpegError ? `${error.message}\n${error.stderr.toString("utf8").slice(-4000)}` : (error as Error).message;
        return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: detail }], isError: true } };
      }
    }
    default:
      return fail(id, -32601, `method not found: ${method}`);
  }
}

/** Read messages from `input` until it ends, writing one reply line per request to `output`. */
export async function serve(input: Readable, output: Writable, version: string): Promise<void> {
  const lines = createInterface({ input, crlfDelay: Infinity });
  const pending: Promise<void>[] = [];
  for await (const line of lines) {
    if (line.trim() === "") continue;
    pending.push(
      (async () => {
        let reply: Response | null;
        try {
          reply = await handleMessage(JSON.parse(line) as unknown, version);
        } catch {
          reply = fail(null, -32700, "parse error");
        }
        if (reply) output.write(`${JSON.stringify(reply)}\n`);
      })(),
    );
  }
  await Promise.all(pending);
}
