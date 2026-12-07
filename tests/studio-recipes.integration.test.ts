import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ambientBed, duckedMix, framemd5, input, mixOneShots, pcmPipeOut } from "../src/index.js";
import { run } from "../src/run.js";
import { PINNED_TOKEN, versionToken } from "./helpers/ffmpeg-version.js";

/** Studio recipes against the pinned ffmpeg 8.1.2. Runs only when DT_FFMPEG_INTEGRATION=1 (the ENG-UK gate). */
const enabled = process.env["DT_FFMPEG_INTEGRATION"] === "1";

describe.skipIf(!enabled)("studio recipes against ffmpeg 8.1.2", () => {
  const dir = mkdtempSync(join(tmpdir(), "dtff-studio-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const duration = (path: string): number =>
    Number(
      (
        JSON.parse(
          execFileSync(process.env["FFPROBE_BINARY"] || "ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "json", path], { encoding: "utf8" }),
        ) as { format: { duration: string } }
      ).format.duration,
    );

  async function tone(name: string, seconds: number, freq: number): Promise<string> {
    const path = join(dir, `${name}.wav`);
    await run(
      input(`sine=frequency=${freq}:sample_rate=48000`, { f: "lavfi", t: seconds }).audio
        .output(path, { "c:a": "pcm_s16le" })
        .overwrite("always")
        .build(),
    );
    return path;
  }

  beforeAll(() => {
    const first = execFileSync(process.env["FFMPEG_BINARY"] || "ffmpeg", ["-version"], { encoding: "utf8" }).split("\n")[0] ?? "";
    expect(versionToken(first)).toMatch(PINNED_TOKEN);
  });

  it("framemd5 prints one hash line per frame", { timeout: 120_000 }, async () => {
    const video = join(dir, "v.nut");
    await run(
      input("testsrc=size=64x64:rate=10", { f: "lavfi", t: 1 }).video.output(video, { "c:v": "rawvideo" }).overwrite("always").build(),
    );
    const result = await run(framemd5(video), { captureStdout: true });
    const lines = Buffer.from(result.stdout ?? "").toString("utf8").split("\n").filter((l) => l !== "" && !l.startsWith("#"));
    expect(lines).toHaveLength(10);
    expect(lines[0]).toMatch(/[0-9a-f]{32}$/);
  });

  it("pcmPipeOut writes 4-byte float samples at the asked rate on stdout", { timeout: 120_000 }, async () => {
    const src = await tone("pcm", 2, 440);
    const result = await run(pcmPipeOut(src), { captureStdout: true });
    const bytes = Buffer.from(result.stdout ?? "").length;
    expect(Math.abs(bytes - 2 * 16000 * 4)).toBeLessThan(16000 * 4 * 0.05);
  });

  it("ambientBed makes an MP3 as long as the main track", { timeout: 120_000 }, async () => {
    const main = await tone("main", 3, 220);
    const bed = await tone("bed", 1, 880);
    const dst = join(dir, "bed.mp3");
    await run(ambientBed(main, bed, dst));
    expect(existsSync(dst)).toBe(true);
    expect(Math.abs(duration(dst) - 3)).toBeLessThan(0.3);
  });

  it("mixOneShots keeps the base length with a shot laid in", { timeout: 120_000 }, async () => {
    const base = await tone("base", 3, 220);
    const shot = await tone("shot", 0.5, 990);
    const dst = join(dir, "shots.mp3");
    await run(mixOneShots(base, [{ path: shot, delayMs: 1000, volume: 0.8 }], dst));
    expect(Math.abs(duration(dst) - 3)).toBeLessThan(0.3);
  });

  it("duckedMix runs a sendcmd file and keeps the longer length", { timeout: 120_000 }, async () => {
    const voice = await tone("duckvoice", 2, 330);
    const bgm = await tone("duckbgm", 3, 110);
    const cmd = join(dir, "duck.cmd");
    writeFileSync(cmd, "0.5 volume volume 0.2;\n1.5 volume volume 1.0;\n");
    const dst = join(dir, "ducked.mp3");
    await run(duckedMix(voice, bgm, cmd, dst));
    expect(Math.abs(duration(dst) - 3)).toBeLessThan(0.3);
  });
});
