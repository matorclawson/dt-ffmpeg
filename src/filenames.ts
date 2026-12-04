import { GraphError } from "./errors.js";
import type { Graph } from "./ir.js";

function refusal(filename: string): string | null {
  if (filename === "") return "is empty";
  if (filename.includes("\0")) return "contains a NUL byte";
  if (filename.startsWith("-")) return "starts with '-'; write ./-name for such a file";
  if (filename.split("/", 1)[0]?.includes(":")) {
    return "has ':' before the first '/', which ffmpeg can read as a protocol; write ./na:me for such a file";
  }
  return null;
}

/**
 * Throw a `GraphError` unless the string is a plain local path: not empty, no NUL, not starting with `-`
 * (`-` alone included) and with no `:` before the first `/` (`pipe:`, `concat:`, `http:`, `file:`).
 */
export function assertLocalPath(filename: string): void {
  const reason = refusal(filename);
  if (reason) throw new GraphError(`filename ${JSON.stringify(filename)} ${reason}`);
}

/**
 * `assertLocalPath` for every input and output filename of a graph. `compile` and `run` do not call it:
 * they accept whatever ffmpeg accepts. Call it for graphs built from untrusted data.
 *
 * It checks filenames only, so a passing graph is not thereby safe. Global arguments, options, filters
 * that open files (`movie`, `subtitles`) and formats that read further names (`concat`, `lavfi`,
 * playlists) are not examined, and the path is not confined to any directory.
 */
export function assertLocalFilenames(graph: Graph): void {
  for (const { filename } of [...graph.inputs, ...graph.outputs]) assertLocalPath(filename);
}
