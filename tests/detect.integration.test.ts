import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { detectBlack, detectSilence, input } from "../src/index.js";
import { run } from "../src/run.js";

const enabled = process.env["DT_FFMPEG_INTEGRATION"] === "1";

describe.skipIf(!enabled)("detection against ffmpeg 8.1.2", () => {
  const dir = mkdtempSync(join(tmpdir(), "dtff-detect-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("finds the silent middle of a tone", { timeout: 120_000 }, async () => {
    const src = join(dir, "gap.wav");
    await run(
      input("sine=frequency=440:sample_rate=48000", { f: "lavfi", t: 6 })
        .audio.filter("volume", ["if(between(t,2,4),0,1)"], { eval: "frame" })
        .output(src, { "c:a": "pcm_s16le" })
        .overwrite("always")
        .build(),
    );
    const ranges = await detectSilence(src);
    expect(ranges).toHaveLength(1);
    expect(ranges[0]?.start).toBeCloseTo(2, 1);
    expect(ranges[0]?.end).toBeCloseTo(4, 1);
  });

  it("finds a picture that fades to black", { timeout: 120_000 }, async () => {
    const src = join(dir, "fade.nut");
    await run(
      input("testsrc=size=64x64:rate=10", { f: "lavfi", t: 4 })
        .video.filter("fade", [], { t: "out", st: 2, d: 0.1 })
        .output(src, { "c:v": "rawvideo" })
        .overwrite("always")
        .build(),
    );
    const ranges = await detectBlack(src);
    expect(ranges).toHaveLength(1);
    expect(ranges[0]?.start).toBeGreaterThan(1.9);
    expect(ranges[0]?.start).toBeLessThan(2.3);
    expect(ranges[0]?.end).toBeCloseTo(4, 0);
  });
});
