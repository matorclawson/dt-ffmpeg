import { z } from "zod";

import { doctor as doctorReport } from "./bins.js";
import { filterHelp, listCodecs, listFilters } from "./catalog.js";
import { compile } from "./compile.js";
import { GraphError } from "./errors.js";
import { assertLocalFilenames } from "./filenames.js";
import { parseGraph } from "./ir.js";
import { probe } from "./probe.js";
import { convert, listRecipes, runRecipe } from "./recipes.js";
import { run } from "./run.js";

/**
 * The ten tools of the Python MCP server, as plain data: a name, a description, a zod input shape and a handler.
 * No MCP SDK is needed to define or test them; `bin/dt-ffmpeg-mcp.js` registers them with the SDK when it is
 * installed. Names and argument names are the Python ones. Tools that run ffmpeg refuse filenames ffmpeg would
 * read as an option or a protocol (`assertLocalFilenames`); the server is for a trusted local caller, not a
 * sandbox.
 */
export interface McpTool {
  name: string;
  description: string;
  inputShape: z.ZodRawShape;
  handler: (input: Record<string, unknown>) => Promise<unknown>;
}

const str = z.string();

function tool<S extends z.ZodRawShape>(
  name: string,
  description: string,
  inputShape: S,
  handler: (input: z.output<z.ZodObject<S>>) => Promise<unknown>,
): McpTool {
  const schema = z.object(inputShape);
  return { name, description, inputShape, handler: async (input) => handler(schema.parse(input)) };
}

export const MCP_TOOLS: McpTool[] = [
  tool("doctor", "Resolve ffmpeg/ffprobe paths and report how they were found.", {}, async () => doctorReport()),
  tool("probe_file", "Probe a media file with ffprobe and return typed JSON.", { path: str }, async ({ path }) => probe(path)),
  tool("compile_graph_json", "Compile a Graph JSON document to an ffmpeg argv list (does not run).", { graph_json: str }, async ({ graph_json }) => ({
    argv: compile(parseGraph(graph_json)),
  })),
  tool("run_graph", "Run a Graph JSON document with ffmpeg.", { graph_json: str }, async ({ graph_json }) => {
    const graph = parseGraph(graph_json);
    assertLocalFilenames(graph);
    const result = await run(graph);
    return { returncode: 0, argv: result.argv };
  }),
  tool("convert_file", "One-liner conversion via the convert recipe.", { src: str, dst: str }, async ({ src, dst }) => {
    const graph = convert(src, dst);
    assertLocalFilenames(graph);
    const result = await run(graph);
    return { path: dst, returncode: 0, argv: result.argv };
  }),
  tool("list_ffmpeg_filters", "List filters from the installed ffmpeg binary. Do not invent names.", {}, async () => listFilters()),
  tool("list_ffmpeg_codecs", "List codecs from the installed ffmpeg binary.", {}, async () => listCodecs()),
  tool("ffmpeg_filter_help", "ffmpeg's own help text for one filter.", { name: str }, async ({ name }) => filterHelp(name)),
  tool("list_recipes", "List the recipe names.", {}, async () => listRecipes()),
  tool(
    "run_named_recipe",
    "Run a named recipe on src and dst; extra_json is a JSON object of further recipe arguments.",
    { name: str, src: str, dst: str, extra_json: z.string().default("{}") },
    async ({ name, src, dst, extra_json }) => {
      const extras: unknown = extra_json === "" ? {} : JSON.parse(extra_json);
      if (typeof extras !== "object" || extras === null || Array.isArray(extras)) {
        throw new GraphError("extra_json must be an object");
      }
      const graph = runRecipe(name, { ...(extras as Record<string, unknown>), src, dst });
      assertLocalFilenames(graph);
      const result = await run(graph);
      return { returncode: 0, argv: result.argv };
    },
  ),
];

export function findTool(name: string): McpTool | undefined {
  return MCP_TOOLS.find((item) => item.name === name);
}
