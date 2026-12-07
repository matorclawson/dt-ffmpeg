import { describe, expect, it } from "vitest";

import { GraphError, clip, concatList, concatSegments, getArgs, transcodeH264 } from "../src/index.js";

describe("recipe options beyond the Python reference (defaults keep Python's argv)", () => {
  it("clip writes -avoid_negative_ts only when asked", () => {
    expect(getArgs(clip("a.mp4", "b.mp4", { start: 1, end: 2 }))).toEqual(["-ss", "1", "-to", "2", "-i", "a.mp4", "-c", "copy", "b.mp4", "-y"]);
    expect(getArgs(clip("a.mp4", "b.mp4", { start: 1, avoidNegativeTs: "make_zero" }))).toEqual([
      "-ss", "1", "-i", "a.mp4", "-avoid_negative_ts", "make_zero", "-c", "copy", "b.mp4", "-y",
    ]);
  });
  it("transcodeH264 adds pix_fmt, audio bitrate and faststart only when asked", () => {
    const plain = getArgs(transcodeH264("a.mov", "b.mp4", { crf: 18 })).join(" ");
    expect(plain).not.toMatch(/pix_fmt|b:a|movflags/);
    const full = getArgs(transcodeH264("a.mov", "b.mp4", { crf: 18, pixFmt: "yuv420p", audioBitrate: "192k", faststart: true })).join(" ");
    expect(full).toContain("-pix_fmt yuv420p");
    expect(full).toContain("-b:a 192k");
    expect(full).toContain("-movflags +faststart");
    expect(() => transcodeH264("a", "b", { pixFmt: "" })).toThrow(GraphError);
  });
});

describe("concat demuxer (snapshot argv, no Python counterpart)", () => {
  it("concatList quotes each path and escapes single quotes", () => {
    expect(concatList(["/a/one.mp4", "it's.mp4"])).toBe("file '/a/one.mp4'\nfile 'it'\\''s.mp4'\n");
    expect(() => concatList([])).toThrow(GraphError);
    expect(() => concatList(["a\nb.mp4"])).toThrow(GraphError);
  });
  it("concatSegments stream-copies through the demuxer", () => {
    expect(getArgs(concatSegments("list.txt", "out.mp4", { safe: 0 }))).toEqual(["-f", "concat", "-safe", "0", "-i", "list.txt", "-c", "copy", "out.mp4", "-y"]);
    expect(getArgs(concatSegments("list.txt", "out.mp4")).join(" ")).not.toContain("-safe");
    expect(() => concatSegments("", "out.mp4")).toThrow(GraphError);
  });
});
