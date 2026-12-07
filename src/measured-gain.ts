import { randomBytes } from "node:crypto";
import { rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";

import { FFmpegError } from "./errors.js";
import { input, output, type Stream } from "./fluent.js";
import type { Options } from "./ir.js";
import {
  canonical,
  detectFfmpeg,
  LoudnessJobError,
  sameInode,
  type FailedAt,
  type LoudnessSection,
  type PreflightCheck,
} from "./loudness-boost.js";
import { LoudnessError, measureLoudness, type Measurement } from "./loudness.js";
import { run, type RunOptions } from "./run.js";

/** Parameters of the constant mode. Every default is provisional until the Architect confirms it (SOW-01 3.7). */
export interface MeasuredGainTargets {
  /** LUFS. */
  integrated: number;
  /** dBTP: the true-peak ceiling of the output. */
  truePeakCeiling: number;
  /** LU: band around the target when the gain was not reduced. */
  tolerance: number;
  /** LUFS: a peak- or limit-capped result is accepted down to this, and refused below it. */
  floor: number;
  /** dB: the largest gain either way. */
  maxGainDb: number;
  /** dB kept under the ceiling for the AAC encode, which can overshoot the measured peak. */
  encodeHeadroomDb: number;
}

export const MEASURED_GAIN_DEFAULTS: MeasuredGainTargets = {
  integrated: -16,
  truePeakCeiling: -1.0,
  tolerance: 0.5,
  floor: -18.0,
  maxGainDb: 30,
  encodeHeadroomDb: 0.5,
};

export type GainLimit = "none" | "peak" | "clamp";

/**
 * dt-broadcastingstudio's current loudness chain (scripts/post/post.mjs, SOW-01 3.7), kept for the phase 7
 * comparison only: one gain to -14 LUFS (limited to +/-30 dB, written with two decimals), then `alimiter` at -2 dBFS.
 */
export const STUDIO_CHAIN = { integrated: -14, maxGainDb: 30, limit: 0.7943, attack: 3, release: 60 } as const;

/** The studio chain's gain for a measured integrated loudness: no peak cap, no floor. */
export function planStudioGain(integrated: number): { gainDb: number; neededGainDb: number; limitedBy: GainLimit } {
  const needed = STUDIO_CHAIN.integrated - integrated;
  const gain = Math.max(-STUDIO_CHAIN.maxGainDb, Math.min(STUDIO_CHAIN.maxGainDb, needed));
  return { gainDb: Number(gain.toFixed(2)), neededGainDb: needed, limitedBy: gain === needed ? "none" : "clamp" };
}

export interface GainPlan {
  gainDb: number;
  limitedBy: GainLimit;
  /** The gain the target alone would have needed, before any limit. */
  neededGainDb: number;
  expectedIntegrated: number;
  expectedTruePeak: number;
  /** Target minus expected loudness; 0 when the target is met. */
  shortfallLu: number;
  /** True when the expected loudness is below the floor. */
  refused: boolean;
}

/** The one constant gain for a measurement: target gain, limited by +/-maxGainDb, then by the peak ceiling. */
export function planGain(m: Pick<Measurement, "integrated" | "truePeak">, targets: MeasuredGainTargets): GainPlan {
  const needed = targets.integrated - m.integrated;
  let gain = Math.max(-targets.maxGainDb, Math.min(targets.maxGainDb, needed));
  let limitedBy: GainLimit = gain === needed ? "none" : "clamp";
  const peakCap = targets.truePeakCeiling - targets.encodeHeadroomDb - m.truePeak;
  if (gain > peakCap) {
    gain = peakCap;
    limitedBy = "peak";
  }
  const expectedIntegrated = m.integrated + gain;
  const shortfall = Math.max(0, targets.integrated - expectedIntegrated);
  return {
    gainDb: gain,
    limitedBy,
    neededGainDb: needed,
    expectedIntegrated,
    expectedTruePeak: m.truePeak + gain,
    shortfallLu: shortfall,
    refused: expectedIntegrated < targets.floor,
  };
}

export interface MeasuredGainReport {
  /** `studioChain` only with `compareStudioChain`. */
  mode: "constant" | "studioChain";
  gainDb: number | null;
  neededGainDb: number | null;
  limitedBy: GainLimit | null;
  before: (LoudnessSection & { peakToLoudnessRatio: number }) | null;
  after: LoudnessSection | null;
  shortfallLu: number | null;
  targets: MeasuredGainTargets;
  span: { startS: number | null; endS: number | null } | "edl";
  passed: boolean;
  failedAt?: FailedAt;
  failure?: { check: LoudnessError["check"]; field: string | null; message: string; values: Record<string, number> };
  ffmpeg: string | null;
  input: { path: string; sizeBytes: number | null };
  output: { path: string; sizeBytes: number | null };
}

export interface MeasuredGainOptions extends RunOptions {
  targets?: Partial<MeasuredGainTargets>;
  span?: { startS?: number; endS?: number };
  filtergraph?: (audio: Stream) => Stream;
  video?: "copy" | "none";
  reportPath?: string;
  /**
   * Phase 7 comparison, not a normaliser: apply the studio's current chain (`STUDIO_CHAIN`: gain to -14 LUFS, then
   * `alimiter`) instead of the constant mode. `targets` are ignored; the result is re-measured and reported, but not
   * held to the constant mode's windows. The report's mode is `studioChain`.
   */
  compareStudioChain?: boolean;
}

const section = (m: Measurement): LoudnessSection => ({
  integrated: m.integrated,
  truePeak: m.truePeak,
  lra: m.lra,
  threshold: m.threshold,
});

/**
 * Apply one constant gain (`volume` only; no limiter, compressor or loudnorm) to reach the target, keep the
 * true-peak ceiling, and re-measure. A result capped below the target is accepted down to the floor and
 * refused below it. Rejects with `LoudnessJobError`, which carries the report; nothing is written but the
 * report on failure.
 */
export async function measuredGain(src: string, dst: string, options: MeasuredGainOptions = {}): Promise<MeasuredGainReport> {
  const { targets: given, span, filtergraph, video = "none", reportPath, compareStudioChain = false, ...runOptions } = options;
  const targets: MeasuredGainTargets = { ...MEASURED_GAIN_DEFAULTS, ...given };
  const report: MeasuredGainReport = {
    mode: compareStudioChain ? "studioChain" : "constant",
    gainDb: null,
    neededGainDb: null,
    limitedBy: null,
    before: null,
    after: null,
    shortfallLu: null,
    targets,
    span: filtergraph ? "edl" : { startS: span?.startS ?? null, endS: span?.endS ?? null },
    passed: false,
    ffmpeg: null,
    input: { path: src, sizeBytes: null },
    output: { path: dst, sizeBytes: null },
  };

  if (reportPath !== undefined) {
    const target = canonical(reportPath);
    if (target === canonical(src) || target === canonical(dst) || (await sameInode(reportPath, src)) || (await sameInode(reportPath, dst))) {
      throw new LoudnessError("report path must not be the input or the output", "sameFile", null);
    }
  }
  const fail = async (failedAt: FailedAt, error: LoudnessError): Promise<never> => {
    report.failedAt = failedAt;
    report.failure = { check: error.check, field: error.field, message: error.message, values: error.values };
    if (reportPath !== undefined) await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
    // The report type differs from the loudnessBoost report, but the error carries it the same way.
    throw new LoudnessJobError(error, failedAt, report as never);
  };
  const preflight = (check: PreflightCheck, message: string, cause?: unknown): Promise<never> =>
    fail("preflight", new LoudnessError(message, check, null, {}, { cause }));
  const asLoudness = (cause: unknown): LoudnessError =>
    cause instanceof LoudnessError
      ? cause
      : new LoudnessError(
          cause instanceof FFmpegError ? `ffmpeg failed: ${cause.message}` : String((cause as Error).message),
          "encode",
          null,
          {},
          { cause },
        );

  const ext = extname(dst);
  const tmp = join(dirname(resolve(dst)), `.${basename(dst, ext)}.tmp-${randomBytes(6).toString("hex")}${ext}`);
  let before: { size: number; mtimeMs: number };
  try {
    const s = await stat(src);
    before = { size: s.size, mtimeMs: s.mtimeMs };
    report.input.sizeBytes = s.size;
  } catch (cause) {
    return preflight("inputRead", `cannot read input ${src}`, cause);
  }
  if (canonical(src) === canonical(dst) || (await sameInode(src, dst))) {
    return preflight("sameFile", "the output path resolves to the input");
  }
  try {
    report.ffmpeg = await detectFfmpeg(runOptions);
  } catch (cause) {
    return preflight("ffmpegDetect", "cannot find ffmpeg or read its version", cause);
  }

  try {
    let measured: Measurement;
    try {
      measured = await measureLoudness(src, { ...runOptions, ...(span ? { span } : {}), ...(filtergraph ? { filtergraph } : {}) });
    } catch (cause) {
      return await fail("pass1", asLoudness(cause));
    }
    report.before = { ...section(measured), peakToLoudnessRatio: measured.truePeak - measured.integrated };
    const studio = compareStudioChain ? planStudioGain(measured.integrated) : null;
    const plan = studio
      ? {
          ...studio,
          expectedIntegrated: measured.integrated + studio.gainDb,
          expectedTruePeak: measured.truePeak + studio.gainDb,
          shortfallLu: Math.max(0, STUDIO_CHAIN.integrated - (measured.integrated + studio.gainDb)),
          refused: false,
        }
      : planGain(measured, targets);
    report.gainDb = plan.gainDb;
    report.neededGainDb = plan.neededGainDb;
    report.limitedBy = plan.limitedBy;
    report.shortfallLu = plan.shortfallLu;
    const numbers = {
      inputIntegrated: measured.integrated,
      inputTruePeak: measured.truePeak,
      peakToLoudnessRatio: measured.truePeak - measured.integrated,
      neededGainDb: plan.neededGainDb,
      gainDb: plan.gainDb,
      expectedIntegrated: plan.expectedIntegrated,
    };
    if (plan.refused) {
      return await fail(
        "pass1",
        new LoudnessError(
          `a constant gain reaches only ${plan.expectedIntegrated.toFixed(2)} LUFS (limited by ${plan.limitedBy}); the floor is ${targets.floor}`,
          "floor",
          null,
          numbers,
        ),
      );
    }

    const inputOptions: Options = {};
    if (span?.startS !== undefined) inputOptions["ss"] = span.startS;
    if (span?.endS !== undefined) inputOptions["to"] = span.endS;
    const source = input(src, inputOptions);
    let audio = source.audio;
    if (filtergraph) audio = filtergraph(audio);
    const gained = studio
      ? audio
          .filter("volume", [`${studio.gainDb.toFixed(2)}dB`])
          .filter("alimiter", [], { limit: STUDIO_CHAIN.limit, attack: STUDIO_CHAIN.attack, release: STUDIO_CHAIN.release, level: "false" })
      : audio.filter("volume", [`${plan.gainDb}dB`]);
    const outOptions: Options = { ar: 48000, "c:a": "aac", "b:a": "160k" };
    if (video === "copy") outOptions["c:v"] = "copy";
    if ([".mp4", ".m4a"].includes(ext.toLowerCase())) outOptions["movflags"] = "+faststart";
    const graph = output(video === "copy" ? [gained, source.video] : [gained], tmp, outOptions).overwrite("always").build();
    try {
      await run(graph, runOptions);
    } catch (cause) {
      return await fail("apply", asLoudness(cause));
    }

    let after: Measurement;
    try {
      after = await measureLoudness(tmp, runOptions);
    } catch (cause) {
      return await fail("verify", asLoudness(cause));
    }
    report.after = section(after);
    const values = { ...numbers, afterIntegrated: after.integrated, afterTruePeak: after.truePeak };
    if (studio) {
      const now = await stat(src);
      if (now.size !== before.size || now.mtimeMs !== before.mtimeMs) {
        return await fail("verify", new LoudnessError("the input changed while the job ran", "inputChanged", null, values));
      }
      report.shortfallLu = Math.max(0, STUDIO_CHAIN.integrated - after.integrated);
      const written = await stat(tmp);
      await rename(tmp, dst);
      report.output.sizeBytes = written.size;
      report.passed = true;
      if (reportPath !== undefined) await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
      return report;
    }
    const high = targets.integrated + targets.tolerance;
    const low = plan.limitedBy === "none" ? targets.integrated - targets.tolerance : targets.floor;
    if (after.integrated > high || after.integrated < low) {
      return await fail("verify", new LoudnessError(`integrated loudness ${after.integrated} LUFS is outside ${low} to ${high}`, "integrated", null, values));
    }
    if (Math.abs(after.integrated - plan.expectedIntegrated) > targets.tolerance) {
      return await fail("verify", new LoudnessError(`integrated loudness ${after.integrated} LUFS differs from the planned ${plan.expectedIntegrated.toFixed(2)} by more than ${targets.tolerance} LU`, "integrated", null, values));
    }
    if (after.truePeak > targets.truePeakCeiling) {
      return await fail("verify", new LoudnessError(`true peak ${after.truePeak} dBTP is above ${targets.truePeakCeiling}`, "truePeak", null, values));
    }
    const now = await stat(src);
    if (now.size !== before.size || now.mtimeMs !== before.mtimeMs) {
      return await fail("verify", new LoudnessError("the input changed while the job ran", "inputChanged", null, values));
    }
    report.shortfallLu = Math.max(0, targets.integrated - after.integrated);
    const written = await stat(tmp);
    await rename(tmp, dst);
    report.output.sizeBytes = written.size;
    report.passed = true;
    if (reportPath !== undefined) await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
    return report;
  } finally {
    await rm(tmp, { force: true });
  }
}
