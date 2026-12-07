import { describe, expect, it } from "vitest";

import { blackGraph, getArgs, parseBlack, parseSilence, silenceGraph } from "../src/index.js";

describe("detection parsing", () => {
  it("pairs silence starts and ends, and leaves a trailing start open", () => {
    const stderr = [
      "[Parsed_silencedetect_0 @ 0x6000] silence_start: 1.5",
      "[Parsed_silencedetect_0 @ 0x6000] silence_end: 3.25 | silence_duration: 1.75",
      "frame= 10 fps=0.0",
      "[silencedetect @ 0x6000] silence_start: -0.002",
      "[silencedetect @ 0x6000] silence_end: 0.8 | silence_duration: 0.802",
      "[silencedetect @ 0x6000] silence_start: 9",
    ].join("\n");
    expect(parseSilence(stderr)).toEqual([
      { start: 1.5, end: 3.25 },
      { start: 0, end: 0.8 },
      { start: 9, end: null },
    ]);
  });
  it("reads black ranges in both spacings ffmpeg has used", () => {
    const stderr = [
      "[Parsed_blackdetect_1 @ 0x7000] black_start:0 black_end:1.5 black_duration:1.5",
      "[blackdetect @ 0x7000] black_start: 4.2 black_end: 6 black_duration: 1.8",
    ].join("\n");
    expect(parseBlack(stderr)).toEqual([
      { start: 0, end: 1.5 },
      { start: 4.2, end: 6 },
    ]);
  });
  it("finds nothing in unrelated text", () => {
    expect(parseSilence("silence_start: 1")).toEqual([]);
    expect(parseBlack("")).toEqual([]);
  });
});

describe("detection graphs (snapshot argv)", () => {
  it("silence: silencedetect with noise and minimum duration, null output", () => {
    const args = getArgs(silenceGraph("a.wav", { noise: "-40dB", minDurationS: 1 })).join(" ");
    expect(args).toContain("silencedetect=d=1:noise=-40dB");
    expect(args).toContain("-f null -");
  });
  it("black: blackdetect with defaults", () => {
    const args = getArgs(blackGraph("a.mp4")).join(" ");
    expect(args).toContain("blackdetect=d=0.5:pix_th=0.1");
    expect(() => blackGraph("a.mp4", { pixelThreshold: 2 })).toThrow();
  });
});
