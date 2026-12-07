import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  input,
  loudnessBoost,
  LoudnessJobError,
  measureLoudness,
  type LoudnessReport,
  type Stream,
} from "../src/index.js";
import { run } from "../src/run.js";
import { PINNED_TOKEN, versionToken } from "./helpers/ffmpeg-version.js";

/**
 * Integration tests against the pinned ffmpeg 8.1.2 (dt-video SOW-01 section 6.2). They run only when
 * DT_FFMPEG_INTEGRATION=1, which the ENG-UK gate sets; elsewhere they are skipped, never silently passed
 * against another version. Fixtures are generated here with lavfi and fixed seeds; nothing binary is committed.
 */
const enabled = process.env["DT_FFMPEG_INTEGRATION"] === "1";
const evidenceDir = process.env["DT_EVIDENCE_DIR"];

describe.skipIf(!enabled)("loudness against ffmpeg 8.1.2", () => {
  const dir = mkdtempSync(join(tmpdir(), "dtff-int-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const record = (name: string, value: unknown): void => {
    if (!evidenceDir) return;
    mkdirSync(evidenceDir, { recursive: true });
    writeFileSync(join(evidenceDir, `${name}.json`), `${JSON.stringify(value, null, 2)}\n`);
  };

  /** Render a fixture: lavfi source `spec`, then the optional graph `shape`, to 48 kHz PCM. */
  async function fixture(
    name: string,
    spec: string,
    shape: (s: Stream) => Stream = (s) => s,
  ): Promise<string> {
    const path = join(dir, `${name}.wav`);
    const graph = shape(input(spec, { f: "lavfi", t: 12 }).audio)
      .output(path, { ar: 48000, "c:a": "pcm_s16le" })
      .overwrite("always")
      .build();
    await run(graph);
    return path;
  }

  /** A pink-noise fixture whose integrated loudness is set to `lufs` by measuring and applying one gain. */
  async function noiseAt(name: string, lufs: number, shape: (s: Stream) => Stream = (s) => s): Promise<string> {
    const raw = await fixture(`${name}-raw`, "anoisesrc=color=pink:seed=7:sample_rate=48000:amplitude=0.1", shape);
    const m = await measureLoudness(raw);
    return fixture(name, "anoisesrc=color=pink:seed=7:sample_rate=48000:amplitude=0.1", (s) =>
      shape(s).filter("volume", [`${(lufs - m.integrated).toFixed(2)}dB`]),
    );
  }

  const listing = (): string[] => readdirSync(dir).sort();

  async function job(src: string, name: string): Promise<LoudnessReport | LoudnessJobError> {
    const dst = join(dir, `${name}.m4a`);
    const reportPath = join(dir, `${name}.report.json`);
    try {
      return await loudnessBoost(src, dst, { reportPath });
    } catch (error) {
      if (error instanceof LoudnessJobError) return error;
      throw error;
    }
  }

  beforeAll(() => {
    const cmd = process.env["FFMPEG_BINARY"] || "ffmpeg";
    const first = execFileSync(cmd, ["-version"], { encoding: "utf8" }).split("\n")[0] ?? "";
    expect(versionToken(first)).toMatch(PINNED_TOKEN);
  });

  it("brings a quiet clip to -16 LUFS +/- 0.5 with the peak under -1.0 and the input untouched", { timeout: 180_000 }, async () => {
    const src = await noiseAt("quiet", -26);
    const before = statSync(src);
    const result = await job(src, "quiet");
    record("quiet", result instanceof LoudnessJobError ? result.report : result);
    expect(result).not.toBeInstanceOf(LoudnessJobError);
    const report = result as LoudnessReport;
    expect(report.passed).toBe(true);
    expect(report.after?.integrated).toBeGreaterThan(-16.5);
    expect(report.after?.integrated).toBeLessThan(-15.5);
    expect(report.after?.truePeak).toBeLessThanOrEqual(-1.0);
    expect(report.normalizationType === "linear" || report.normalizationType === "dynamic").toBe(true);
    expect(report.ffmpeg).toMatch(PINNED_TOKEN);
    expect(existsSync(join(dir, "quiet.m4a"))).toBe(true);
    expect(statSync(src).size).toBe(before.size);
    expect(statSync(src).mtimeMs).toBe(before.mtimeMs);
    // duration within one AAC frame (about 21 ms)
    const out = JSON.parse(
      execFileSync(process.env["FFPROBE_BINARY"] || "ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "json", join(dir, "quiet.m4a")], { encoding: "utf8" }),
    ) as { format: { duration: string } };
    expect(Math.abs(Number(out.format.duration) - 12)).toBeLessThan(0.05);
  });

  it("passes a clip already at target", { timeout: 180_000 }, async () => {
    const src = await noiseAt("ontarget", -16);
    const result = await job(src, "ontarget");
    record("ontarget", result instanceof LoudnessJobError ? result.report : result);
    expect(result).not.toBeInstanceOf(LoudnessJobError);
  });

  it("fails a silent clip with a named field, no output and a report", { timeout: 180_000 }, async () => {
    const src = await fixture("silent", "anullsrc=r=48000:cl=mono");
    const before = listing();
    const result = await job(src, "silent");
    expect(result).toBeInstanceOf(LoudnessJobError);
    const report = (result as LoudnessJobError).report;
    record("silent", report);
    expect(report.passed).toBe(false);
    expect(report.failedAt).toBe("pass1");
    expect(report.failure?.check).toBe("parse");
    expect(report.failure?.field).toMatch(/^input_/);
    expect(existsSync(join(dir, "silent.m4a"))).toBe(false);
    expect(listing()).toEqual([...before, "silent.report.json"].sort());
  });

  // Outcomes of ffmpeg 8.1.2 as recorded on ENG-UK (6 Dec 2026, gate dtff-phase4e) and pinned (SOW section 6.3).
  // peaklimited and wide-lra pass; click misses the loudness window in the verify step (the transient makes the
  // dynamic pass settle at -17.55 LUFS) and fails cleanly with its numbers. The LRA-drop check has its own row below.
  const characterise: [string, "pass" | "integrated", () => Promise<string>][] = [
    ["peaklimited", "pass", () => noiseAt("peaklimited", -20, (s) => s.filter("volume", [], { volume: "18dB", enable: "between(t,5,5.05)" }))],
    ["click", "integrated", () => noiseAt("click", -34, (s) => s.filter("volume", [], { volume: "40dB", enable: "between(t,5,5.05)" }))],
    ["wide-lra", "pass", () => noiseAt("wide-lra", -22, (s) => s.filter("volume", [], { volume: "-45dB", enable: "between(t,6,12)" }))],
  ];
  it.each(characterise)("pins %s: %s", { timeout: 240_000 }, async (name, expected, make) => {
    const src = await make();
    const before = listing();
    const beforeStat = statSync(src);
    const result = await job(src, name);
    const failed = result instanceof LoudnessJobError;
    const report = failed ? result.report : result;
    record(name, report);
    expect(statSync(src).mtimeMs).toBe(beforeStat.mtimeMs);
    expect(failed).toBe(expected !== "pass");
    if (failed) {
      expect(report.passed).toBe(false);
      expect(report.failedAt).toBe("verify");
      expect(report.failure?.check).toBe(expected);
      expect(report.failure?.values).toBeDefined();
      expect(existsSync(join(dir, `${name}.m4a`))).toBe(false);
      expect(listing()).toEqual([...before, `${name}.report.json`].sort());
    } else {
      expect(report.passed).toBe(true);
      expect(report.after?.truePeak).toBeLessThanOrEqual(-1.0);
    }
  });

  // A fixture that trips the LRA-drop check on 8.1.2 (found 7 Dec 2026): 30 s of pink noise switching every
  // 4 s between full level and -15 dB. loudnorm needs about 25 dB and runs dynamic; the range drops from 14.6 to
  // 11.2 LU while the loudness lands in the window, so the job fails on lraDrop alone.
  it("fails a wide-range clip that loudnorm squashes by more than 2 LU, with no output", { timeout: 240_000 }, async () => {
    const src = join(dir, "squash.wav");
    await run(
      input("anoisesrc=color=pink:seed=7:sample_rate=48000:amplitude=0.1", { f: "lavfi", t: 30 })
        .audio.filter("volume", ["-6dB"])
        .filter("volume", ["if(lt(mod(t,8),4),1,0.17783)"], { eval: "frame" })
        .output(src, { ar: 48000, "c:a": "pcm_s16le" })
        .overwrite("always")
        .build(),
    );
    const before = listing();
    const result = await job(src, "squash");
    expect(result).toBeInstanceOf(LoudnessJobError);
    const report = (result as LoudnessJobError).report;
    record("squash", report);
    expect(report.failedAt).toBe("verify");
    expect(report.failure?.check).toBe("lraDrop");
    expect(report.failure?.values["lraDrop"]).toBeGreaterThan(2);
    expect(report.after?.integrated).toBeGreaterThan(-16.5);
    expect(report.after?.integrated).toBeLessThan(-15.5);
    expect(existsSync(join(dir, "squash.m4a"))).toBe(false);
    expect(listing()).toEqual([...before, "squash.report.json"].sort());
  });

  it("refuses a report path that is the output through a symlink, before writing anything", async () => {
    const src = await noiseAt("sym", -26);
    const dst = join(dir, "sym.m4a");
    const link = join(dir, "sym.report.lnk");
    execFileSync("ln", ["-s", dst, link]);
    const before = listing();
    await expect(loudnessBoost(src, dst, { reportPath: link })).rejects.toMatchObject({ check: "sameFile" });
    expect(listing()).toEqual(before);
  });
});
