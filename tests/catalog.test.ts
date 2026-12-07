import { describe, expect, it } from "vitest";

import { filterHelp, listCodecs, listFilters, parseCodecs, parseFilters } from "../src/catalog.js";

const FILTERS = `Filters:
  T.. = Timeline support
  .S. = Slice threading
  A = Audio input/output
  V = Video input/output
  N = Dynamic number and/or type of input/output
  | = Source or sink filter
 TS aap               AA->A      Apply Affine Projection algorithm to first audio stream.
 .. abench            A->A       Benchmark part of a filtergraph.
 T. volume            A->A       Change input volume.
 .S scale             V->V       Scale the input video size and/or convert the image format.
 .. anullsrc          |->A       Null audio source, return empty audio frames.
 .. concat            N->N       Concatenate audio and video streams.
`;

const CODECS = `Codecs:
 D..... = Decoding supported
 .E.... = Encoding supported
 ..V... = Video codec
 ..A... = Audio codec
 ..S... = Subtitle codec
 ..D... = Data codec
 ..T... = Attachment codec
 -------
 DEV.LS h264                 H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10
 DEA.L. aac                  AAC (Advanced Audio Coding)
 DES... mov_text             MOV text
 D.D... timed_id3            timed ID3 metadata
 D.T... ttf                  TrueType font
`;

describe("catalog parsing", () => {
  it("reads filters with two-character flags and AA->A pads, and skips the legend", () => {
    const filters = parseFilters(FILTERS);
    expect(filters.map((f) => f.name)).toEqual(["aap", "abench", "volume", "scale", "anullsrc", "concat"]);
    expect(filters[2]).toEqual({ name: "volume", threading: "T.", io: "A->A", description: "Change input volume." });
    expect(filters[4]?.io).toBe("|->A");
  });
  it("reads codecs with kind and direction, and skips the legend", () => {
    const codecs = parseCodecs(CODECS);
    expect(codecs.map((c) => c.name)).toEqual(["h264", "aac", "mov_text", "timed_id3", "ttf"]);
    expect(codecs[0]).toEqual({ name: "h264", kind: "video", description: "H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10", decoding: true, encoding: true });
    expect(codecs[2]?.kind).toBe("subtitle");
    expect(codecs[3]?.kind).toBe("data");
    expect(codecs[4]?.kind).toBe("attachment");
  });
});

describe("catalog against a stub ffmpeg", () => {
  const stub = (text: string): { cmd: string[] } => ({ cmd: [process.execPath, "-e", `process.stdout.write(${JSON.stringify(text)})`, "--"] });
  it("lists filters and codecs from the command's output", async () => {
    expect((await listFilters(stub(FILTERS))).length).toBe(6);
    expect((await listCodecs(stub(CODECS))).length).toBe(5);
  });
  it("returns help text, and refuses a name that is not a filter name", async () => {
    expect(await filterHelp("volume", stub("Filter volume\n"))).toBe("Filter volume\n");
    await expect(filterHelp("volume;rm", stub(""))).rejects.toThrow(/not a filter name/);
  });
});
