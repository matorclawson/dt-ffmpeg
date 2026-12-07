import { describe, expect, it } from "vitest";

import { GraphError, framemd5, getArgs, pcmPipeOut } from "../src/index.js";

describe("studio recipes (snapshot argv, no Python counterpart)", () => {
  it("framemd5 hashes the first video stream to stdout", () => {
    const args = getArgs(framemd5("a.mp4")).filter((a) => a !== "-y");
    expect(args).toContain("-i");
    expect(args).toContain("a.mp4");
    expect(args.join(" ")).toContain("-f framemd5");
    expect(args.at(-1)).toBe("-");
    expect(args.join(" ")).not.toContain("pix_fmt");
  });
  it("framemd5 can convert to rgb24 first", () => {
    expect(getArgs(framemd5("a.mp4", { pixFmt: "rgb24" })).join(" ")).toContain("-pix_fmt rgb24");
    expect(() => framemd5("a.mp4", { pixFmt: "" })).toThrow(GraphError);
  });
  it("pcmPipeOut writes mono 16 kHz f32le by default", () => {
    const args = getArgs(pcmPipeOut("a.mp4")).filter((a) => a !== "-y").join(" ");
    expect(args).toContain("-ac 1");
    expect(args).toContain("-ar 16000");
    expect(args).toContain("-f f32le");
    expect(args.endsWith(" -")).toBe(true);
  });
  it("pcmPipeOut refuses bad numbers", () => {
    expect(() => pcmPipeOut("a.mp4", { sampleRate: 0 })).toThrow(GraphError);
    expect(() => pcmPipeOut("a.mp4", { channels: 1.5 })).toThrow(GraphError);
  });
});
