import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { GraphError, getArgs, listRecipes, parsePythonJson, runRecipe, type Graph, GraphSchema } from "../src/index.js";

interface Case {
  recipe: string;
  kwargs: Record<string, unknown>;
  graph: unknown;
  argv: string[];
}

const cases = parsePythonJson(readFileSync(new URL("./golden/recipes.json", import.meta.url), "utf8")) as Case[];

describe("recipes match the Python reference", () => {
  it.each(cases.map((c, i) => [`${i} ${c.recipe} ${JSON.stringify(c.kwargs)}`, c] as const))("%s", (_label, c) => {
    const graph: Graph = runRecipe(c.recipe, c.kwargs);
    expect(graph).toEqual(GraphSchema.parse(c.graph));
    expect(getArgs(graph)).toEqual(c.argv);
  });

  it("lists the nine recipes, sorted", () => {
    expect(listRecipes()).toEqual([
      "burn_subtitles",
      "clip",
      "concat_demuxer",
      "convert",
      "extract_audio",
      "extract_cover",
      "scale",
      "thumbnail",
      "transcode_h264",
    ]);
  });

  it("rejects unknown names, including inherited object keys", () => {
    expect(() => runRecipe("nope")).toThrow(GraphError);
    expect(() => runRecipe("toString")).toThrow(GraphError);
    expect(() => runRecipe("constructor")).toThrow(GraphError);
  });

  it("rejects missing or mistyped arguments", () => {
    expect(() => runRecipe("convert", { src: "a" })).toThrow(/missing recipe argument: dst/);
    expect(() => runRecipe("scale", { src: "a", dst: "b", width: "9" })).toThrow(/width must be a number/);
    expect(() => runRecipe("convert", { src: "a", dst: "b", overwrite: "maybe" })).toThrow(GraphError);
    expect(() => runRecipe("concat_demuxer", { paths: [], dst: "o.mp4" })).toThrow(GraphError);
  });
});
