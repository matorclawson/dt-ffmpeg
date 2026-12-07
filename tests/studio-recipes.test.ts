import { describe, expect, it } from "vitest";

import { GraphError, ambientBed, duckedMix, framemd5, getArgs, mixOneShots, pcmPipeOut } from "../src/index.js";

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
  it("ambientBed loops the second input and mixes to the length of the first", () => {
    const args = getArgs(ambientBed("m.wav", "a.wav", "o.mp3", { volume: 0.3 })).join(" ");
    expect(args).toContain("-stream_loop -1 -i a.wav");
    expect(args).toContain("volume=0.3");
    expect(args).toContain("amix=");
    expect(args).toContain("duration=first");
    expect(args).toContain("-shortest");
    expect(args).toContain("-c:a libmp3lame");
    expect(args).toContain("-q:a 4");
    expect(() => ambientBed("m", "a", "o", { volume: 0 })).toThrow(GraphError);
  });
  it("mixOneShots delays and mixes N shots over the base", () => {
    const args = getArgs(mixOneShots("b.wav", [{ path: "x.wav", delayMs: 1500 }, { path: "y.wav", delayMs: 0, volume: 0.5 }], "o.mp3")).join(" ");
    expect(args).toContain("adelay=1500|1500");
    expect(args).toContain("adelay=0|0");
    expect(args).toContain("inputs=3");
    expect(args).toContain("duration=first");
    expect(() => mixOneShots("b", [], "o")).toThrow(GraphError);
    expect(() => mixOneShots("b", [{ path: "x", delayMs: -1 }], "o")).toThrow(GraphError);
  });
  it("duckedMix feeds the background through asendcmd with the command file", () => {
    const args = getArgs(duckedMix("v.wav", "b.wav", "/w/duck.cmd", "o.mp3")).join(" ");
    expect(args).toContain("asendcmd=f=/w/duck.cmd");
    expect(args).toContain("eval=frame");
    expect(args).toContain("duration=longest");
    expect(() => duckedMix("v", "b", "", "o")).toThrow(GraphError);
  });
});
