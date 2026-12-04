import { describe, expect, it } from "vitest";

import { assertLocalFilenames, assertLocalPath, GraphError, input } from "../src/index.js";

describe("local filename check", () => {
  it.each(["in.mp4", "dir/in.mp4", "/abs/in.mp4", "./-y", "./a:b.mp4", "dir/a:b.mp4", "a b-c.mp4", "frame_%04d.png"])(
    "accepts %j",
    (filename) => {
      expect(() => assertLocalPath(filename)).not.toThrow();
    },
  );

  it.each([
    "",
    "-",
    "-y",
    "a\0b",
    "pipe:1",
    "concat:a.ts|b.ts",
    "http://example.com/a.mp4",
    "file:in.mp4",
    "crypto+file:in.mp4",
    "subfile,,start,0,end,0,,:in.mp4",
    "a:b.mp4",
  ])("refuses %j", (filename) => {
    expect(() => assertLocalPath(filename)).toThrow(GraphError);
  });

  it("checks both the inputs and the outputs of a graph", () => {
    const graph = (source: string, target: string) => input(source).output(target).build();

    expect(() => assertLocalFilenames(graph("in.mp4", "out.mp4"))).not.toThrow();
    expect(() => assertLocalFilenames(graph("http://example.com/a.mp4", "out.mp4"))).toThrow(/protocol/);
    expect(() => assertLocalFilenames(graph("in.mp4", "-y"))).toThrow(/starts with/);
  });
});
