import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  input,
  LoudnessJobError,
  measuredGain,
  measureLoudness,
  type MeasuredGainOptions,
  type MeasuredGainReport,
} from "../src/index.js";
import { run } from "../src/run.js";
import { PINNED_TOKEN, versionToken } from "./helpers/ffmpeg-version.js";

/**
 * measuredGain against the pinned ffmpeg 8.1.2. Runs only when DT_FFMPEG_INTEGRATION=1 (set by the ENG-UK
 * gate). The fixture is seeded pink noise set to a known loudness; limits are exercised with custom targets so
 * no fixture depends on crest-factor tricks.
 */
const enabled = process.env["DT_FFMPEG_INTEGRATION"] === "1";
const evidenceDir = process.env["DT_EVIDENCE_DIR"];

describe.skipIf(!enabled)("measuredGain against ffmpeg 8.1.2", () => {
  const dir = mkdtempSync(join(tmpdir(), "dtff-mg-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const record = (name: string, value: unknown): void => {
    if (!evidenceDir) return;
    mkdirSync(evidenceDir, { recursive: true });
    writeFileSync(join(evidenceDir, `mg-${name}.json`), `${JSON.stringify(value, null, 2)}\n`);
  };

  const SRC = "anoisesrc=color=pink:seed=7:sample_rate=48000:amplitude=0.1";
  async function noiseAt(name: string, lufs: number): Promise<string> {
    const render = async (path: string, gain?: number): Promise<void> => {
      let s = input(SRC, { f: "lavfi", t: 12 }).audio;
      if (gain !== undefined) s = s.filter("volume", [`${gain.toFixed(2)}dB`]);
      await run(s.output(path, { ar: 48000, "c:a": "pcm_s16le" }).overwrite("always").build());
    };
    const raw = join(dir, `${name}-raw.wav`);
    await render(raw);
    const m = await measureLoudness(raw);
    const path = join(dir, `${name}.wav`);
    await render(path, lufs - m.integrated);
    return path;
  }

  async function job(
    name: string,
    src: string,
    options: MeasuredGainOptions = {},
  ): Promise<MeasuredGainReport | LoudnessJobError> {
    try {
      return await measuredGain(src, join(dir, `${name}.m4a`), { reportPath: join(dir, `${name}.report.json`), ...options });
    } catch (error) {
      if (error instanceof LoudnessJobError) return error;
      throw error;
    }
  }

  beforeAll(() => {
    const first = execFileSync(process.env["FFMPEG_BINARY"] || "ffmpeg", ["-version"], { encoding: "utf8" }).split("\n")[0] ?? "";
    expect(versionToken(first)).toMatch(PINNED_TOKEN);
  });

  it("brings a quiet clip to -16 +/- 0.5 with one constant gain and no limit", { timeout: 180_000 }, async () => {
    const src = await noiseAt("quiet", -26);
    const result = await job("quiet", src);
    record("quiet", result instanceof LoudnessJobError ? result.report : result);
    expect(result).not.toBeInstanceOf(LoudnessJobError);
    const r = result as MeasuredGainReport;
    expect(r.passed).toBe(true);
    expect(r.limitedBy).toBe("none");
    expect(r.gainDb).toBeCloseTo(10, 0);
    expect(r.after?.integrated).toBeGreaterThan(-16.5);
    expect(r.after?.integrated).toBeLessThan(-15.5);
    expect(r.after?.truePeak).toBeLessThanOrEqual(-1.0);
    expect(existsSync(join(dir, "quiet.m4a"))).toBe(true);
  });

  it("accepts a peak-limited result above the floor and reports the shortfall", { timeout: 180_000 }, async () => {
    const src = await noiseAt("peaklimited", -26);
    const result = await job("peaklimited", src, { targets: { truePeakCeiling: -8, floor: -30 } });
    record("peaklimited", result instanceof LoudnessJobError ? result.report : result);
    expect(result).not.toBeInstanceOf(LoudnessJobError);
    const r = result as MeasuredGainReport;
    expect(r.passed).toBe(true);
    expect(r.limitedBy).toBe("peak");
    expect(r.shortfallLu).toBeGreaterThan(0.5);
    expect(r.after?.truePeak).toBeLessThanOrEqual(-8);
  });

  it("refuses a result below the floor with no output and a report", { timeout: 180_000 }, async () => {
    const src = await noiseAt("belowfloor", -26);
    const result = await job("belowfloor", src, { targets: { truePeakCeiling: -8 } });
    expect(result).toBeInstanceOf(LoudnessJobError);
    const report = (result as LoudnessJobError).report as unknown as MeasuredGainReport;
    record("belowfloor", report);
    expect(report.passed).toBe(false);
    expect(report.failure?.check).toBe("floor");
    expect(report.limitedBy).toBe("peak");
    expect(existsSync(join(dir, "belowfloor.m4a"))).toBe(false);
    expect(existsSync(join(dir, "belowfloor.report.json"))).toBe(true);
  });

  it("limits by the gain clamp alone when custom targets ask for more than it allows", { timeout: 180_000 }, async () => {
    const src = await noiseAt("clamp", -26);
    const result = await job("clamp", src, { targets: { maxGainDb: 4, floor: -30 } });
    record("clamp", result instanceof LoudnessJobError ? result.report : result);
    expect(result).not.toBeInstanceOf(LoudnessJobError);
    const r = result as MeasuredGainReport;
    expect(r.limitedBy).toBe("clamp");
    expect(r.gainDb).toBe(4);
    expect(r.after?.integrated).toBeGreaterThan(-22.5);
    expect(r.after?.integrated).toBeLessThan(-21.5);
  });
});
