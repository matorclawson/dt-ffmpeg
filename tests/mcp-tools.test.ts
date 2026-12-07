import { describe, expect, it } from "vitest";

import { input } from "../src/fluent.js";
import { MCP_TOOLS, findTool } from "../src/mcp-tools.js";

describe("MCP tool definitions", () => {
  it("are the Python server's ten tools, by name", () => {
    expect(MCP_TOOLS.map((t) => t.name).sort()).toEqual(
      [
        "compile_graph_json",
        "convert_file",
        "doctor",
        "ffmpeg_filter_help",
        "list_ffmpeg_codecs",
        "list_ffmpeg_filters",
        "list_recipes",
        "probe_file",
        "run_graph",
        "run_named_recipe",
      ].sort(),
    );
    expect(MCP_TOOLS.every((t) => t.description.length > 0)).toBe(true);
  });
  it("compile_graph_json returns the argv", async () => {
    const graph = JSON.stringify(input("a.mp4").output("o.mp4").build());
    const out = (await findTool("compile_graph_json")?.handler({ graph_json: graph })) as { argv: string[] };
    expect(out.argv[0]).toBe("ffmpeg");
    expect(out.argv).toContain("o.mp4");
  });
  it("list_recipes lists clip", async () => {
    expect(await findTool("list_recipes")?.handler({})).toContain("clip");
  });
  it("rejects a missing argument", async () => {
    await expect(findTool("probe_file")?.handler({})).rejects.toThrow();
  });
  it("run_graph and convert_file refuse a filename that looks like an option", async () => {
    const graph = JSON.stringify(input("-evil.mp4").output("o.mp4").build());
    await expect(findTool("run_graph")?.handler({ graph_json: graph })).rejects.toThrow(/filename/);
    await expect(findTool("convert_file")?.handler({ src: "-x.mp4", dst: "o.mp4" })).rejects.toThrow(/filename/);
  });
  it("run_named_recipe needs an object for extra_json and a known recipe", async () => {
    await expect(findTool("run_named_recipe")?.handler({ name: "clip", src: "a.mp4", dst: "o.mp4", extra_json: "[]" })).rejects.toThrow(/object/);
    await expect(findTool("run_named_recipe")?.handler({ name: "nope", src: "a.mp4", dst: "o.mp4" })).rejects.toThrow(/unknown recipe/);
  });
});
