import { describe, expect, it } from "vitest";

import { parseFramemd5, parseMetadataPrint, parseVolumedetect } from "../src/index.js";

describe("parseFramemd5", () => {
  it("reads data lines and skips the header", () => {
    const text = [
      "#format: frame checksums",
      "#version: 2",
      "#hash: MD5",
      "#tb 0: 1/25",
      "#media_type 0: video",
      "#codec_id 0: rawvideo",
      "#dimensions 0: 96x96",
      "#sar 0: 1/1",
      "#stream#, dts,        pts, duration,     size, hash",
      "0,          0,          0,        1,     9216, 6c8e2b1e3a7d4f5a9b0c1d2e3f405162",
      "0,          1,          1,        1,     9216, 0123456789abcdef0123456789abcdef",
      "",
    ].join("\n");
    expect(parseFramemd5(text)).toEqual([
      { stream: 0, dts: 0, pts: 0, duration: 1, size: 9216, hash: "6c8e2b1e3a7d4f5a9b0c1d2e3f405162" },
      { stream: 0, dts: 1, pts: 1, duration: 1, size: 9216, hash: "0123456789abcdef0123456789abcdef" },
    ]);
  });
  it("skips lines of another shape and accepts CRLF", () => {
    const text = "0, 0, 0, 1, 10, nothex\r\n0, 0, 0, 1\r\n1, -2, -2, 1, 4, ffffffffffffffffffffffffffffffff\r\n";
    expect(parseFramemd5(text)).toEqual([{ stream: 1, dts: -2, pts: -2, duration: 1, size: 4, hash: "f".repeat(32) }]);
  });
});

describe("parseVolumedetect", () => {
  it("reads the summary and histogram", () => {
    const stderr = [
      "size=N/A time=00:00:03.00 bitrate=N/A speed= 600x",
      "[Parsed_volumedetect_0 @ 0x6000] n_samples: 288000",
      "[Parsed_volumedetect_0 @ 0x6000] mean_volume: -27.3 dB",
      "[Parsed_volumedetect_0 @ 0x6000] max_volume: -6.0 dB",
      "[Parsed_volumedetect_0 @ 0x6000] histogram_6db: 12",
      "[Parsed_volumedetect_0 @ 0x6000] histogram_7db: 340",
    ].join("\n");
    expect(parseVolumedetect(stderr)).toEqual({ samples: 288000, meanDb: -27.3, maxDb: -6, histogram: { 6: 12, 7: 340 } });
  });
  it("reads -inf for silence and returns null without a summary", () => {
    const stderr = "[volumedetect @ 0x1] n_samples: 10\n[volumedetect @ 0x1] mean_volume: -inf dB\n[volumedetect @ 0x1] max_volume: -inf dB\n";
    expect(parseVolumedetect(stderr)).toEqual({ samples: 10, meanDb: Number.NEGATIVE_INFINITY, maxDb: Number.NEGATIVE_INFINITY, histogram: {} });
    expect(parseVolumedetect("mean_volume: -3 dB")).toBeNull();
  });
});

describe("parseMetadataPrint", () => {
  it("groups key=value lines under their frame", () => {
    const text = [
      "frame:0    pts:0       pts_time:0",
      "lavfi.signalstats.YMIN=16",
      "lavfi.signalstats.YMAX=235",
      "frame:1    pts:1024    pts_time:0.0213333",
      "lavfi.aspectralstats.1.centroid=1834.5",
    ].join("\n");
    expect(parseMetadataPrint(text)).toEqual([
      { frame: 0, pts: 0, ptsTime: 0, values: { "lavfi.signalstats.YMIN": "16", "lavfi.signalstats.YMAX": "235" } },
      { frame: 1, pts: 1024, ptsTime: 0.0213333, values: { "lavfi.aspectralstats.1.centroid": "1834.5" } },
    ]);
  });
  it("strips log prefixes, keeps NOPTS as null and ignores pairs before the first frame", () => {
    const text = [
      "stray=1",
      "[Parsed_ametadata_1 @ 0x7000] frame:3    pts:NOPTS   pts_time:NOPTS",
      "[Parsed_ametadata_1 @ 0x7000] lavfi.astats.Overall.RMS_level=-20.5",
    ].join("\n");
    expect(parseMetadataPrint(text)).toEqual([{ frame: 3, pts: null, ptsTime: null, values: { "lavfi.astats.Overall.RMS_level": "-20.5" } }]);
  });
});
