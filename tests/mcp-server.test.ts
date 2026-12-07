import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";

import { handleMessage, serve } from "../src/mcp-server.js";

describe("mcp server", () => {
  it("initializes with the asked protocol version and the tools capability", async () => {
    const r = await handleMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } }, "9.9.9");
    expect(r?.result).toMatchObject({ protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "dt-ffmpeg", version: "9.9.9" } });
    const other = await handleMessage({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "1999-01-01" } }, "1");
    expect((other?.result as { protocolVersion: string }).protocolVersion).toBe("2025-06-18");
  });
  it("lists the ten tools with JSON schemas", async () => {
    const r = await handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/list" }, "1");
    const tools = (r?.result as { tools: { name: string; inputSchema: { type: string; properties?: object } }[] }).tools;
    expect(tools).toHaveLength(10);
    const probe = tools.find((t) => t.name === "probe_file");
    expect(probe?.inputSchema.type).toBe("object");
    expect(probe?.inputSchema.properties).toHaveProperty("path");
  });
  it("calls a tool and wraps its value as text content", async () => {
    const r = await handleMessage({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "list_recipes", arguments: {} } }, "1");
    const text = (r?.result as { content: { text: string }[] }).content[0]?.text ?? "";
    expect(JSON.parse(text)).toContain("clip");
  });
  it("reports a tool failure as isError content, and an unknown tool or method as a JSON-RPC error", async () => {
    const bad = await handleMessage({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "probe_file", arguments: {} } }, "1");
    expect(bad?.result).toMatchObject({ isError: true });
    expect((await handleMessage({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "nope" } }, "1"))?.error?.code).toBe(-32602);
    expect((await handleMessage({ jsonrpc: "2.0", id: 6, method: "nope" }, "1"))?.error?.code).toBe(-32601);
  });
  it("sends no reply to a notification", async () => {
    expect(await handleMessage({ jsonrpc: "2.0", method: "notifications/initialized" }, "1")).toBeNull();
  });
  it("serves newline-delimited requests and answers a parse error", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const chunks: string[] = [];
    output.on("data", (c: Buffer) => chunks.push(c.toString("utf8")));
    const done = serve(input, output, "1");
    input.write('{"jsonrpc":"2.0","id":1,"method":"ping"}\n');
    input.write("not json\n");
    input.end();
    await done;
    const lines = chunks.join("").trim().split("\n").map((l) => JSON.parse(l) as { id: unknown; error?: { code: number } });
    expect(lines).toHaveLength(2);
    expect(lines.some((l) => l.id === 1)).toBe(true);
    expect(lines.some((l) => l.error?.code === -32700)).toBe(true);
  });
});
