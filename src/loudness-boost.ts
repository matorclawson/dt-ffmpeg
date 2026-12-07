import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { lstatSync, readlinkSync, realpathSync } from "node:fs";
import { rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import { promisify } from "node:util";

import { resolveBinary } from "./bins.js";
import { FFmpegError } from "./errors.js";
import { input, output, type Stream } from "./fluent.js";
import type { Options } from "./ir.js";
import {
  LOUDNESS,
  LoudnessError,
  loudnorm,
  measureLoudness,
  parseApplied,
  type LoudnessCheck,
  type Measurement,
} from "./loudness.js";
import { run, type RunOptions } from "./run.js";

const execFileAsync = promisify(execFile);

export type FailedAt = "preflight" | "pass1" | "apply" | "verify";
export type PreflightCheck = Extract<LoudnessCheck, "sameFile" | "inputChanged" | "inputRead" | "ffmpegDetect">;

export interface LoudnessSection {
  integrated: number;
  truePeak: number;
  lra: number;
  threshold: number;
}

export interface LoudnessReport {
  normalizationType: "linear" | "dynamic" | null;
  before: LoudnessSection | null;
  after: LoudnessSection | null;
  appliedOffsetDb: number | null;
  lraDrop: number | null;
  targets: {
    integrated: number;
    truePeak: number;
    lra: number;
    limitTruePeak: number;
    tolerance: number;
    maxLraDrop: number;
  };
  span: { startS: number | null; endS: number | null } | "edl";
  passed: boolean;
  failedAt?: FailedAt;
  failure?: { check: LoudnessCheck | PreflightCheck; field: string | null; message: string; values: Record<string, number> };
  ffmpeg: string | null;
  input: { path: string; sizeBytes: number | null };
  output: { path: string; sizeBytes: number | null };
}

export interface LoudnessBoostOptions extends RunOptions {
  span?: { startS?: number; endS?: number };
  /** Audio graph (cuts, joins, a mix) applied before loudnorm in both passes; the report then says `"edl"`. */
  filtergraph?: (audio: Stream) => Stream;
  /** `copy` keeps the input's video stream as is; `none` (default) writes audio only. */
  video?: "copy" | "none";
  /** Where the report JSON is written, on success and on failure. Must not be the input or the output. */
  reportPath?: string;
}

export class LoudnessJobError extends LoudnessError {
  override name = "LoudnessJobError";
  constructor(
    cause: LoudnessError,
    readonly failedAt: FailedAt,
    readonly report: LoudnessReport,
  ) {
    super(cause.message, cause.check, cause.field, cause.values, { cause });
  }
}

const section = (m: { integrated: number; truePeak: number; lra: number; threshold: number }): LoudnessSection => ({
  integrated: m.integrated,
  truePeak: m.truePeak,
  lra: m.lra,
  threshold: m.threshold,
});

/**
 * realpath of the parent plus the basename: the output does not exist yet, the input does. A final component
 * that is a symlink is followed even when its target does not exist yet, so a report path that links to the
 * output is seen as the output.
 */
export function canonical(path: string): string {
  let full = resolve(path);
  for (let hops = 0; hops < 40; hops += 1) {
    let target: string;
    try {
      if (!lstatSync(full).isSymbolicLink()) break;
      target = readlinkSync(full);
    } catch {
      break;
    }
    full = resolve(dirname(full), target);
  }
  let parent: string;
  try {
    parent = realpathSync(dirname(full));
  } catch {
    parent = dirname(full);
  }
  return join(parent, basename(full));
}

export async function sameInode(a: string, b: string): Promise<boolean> {
  try {
    const [x, y] = await Promise.all([stat(a), stat(b)]);
    return x.ino === y.ino && x.dev === y.dev;
  } catch {
    return false;
  }
}

export async function detectFfmpeg(options: RunOptions): Promise<string> {
  const cmd = options.cmd ?? resolveBinary("ffmpeg", options.env ? { env: options.env } : {});
  const [file, ...prefix] = typeof cmd === "string" ? [cmd] : cmd;
  if (file === undefined) throw new Error("empty cmd");
  const { stdout } = await execFileAsync(file, [...prefix, "-version"], { env: options.env, timeout: 15_000 });
  const match = /^ffmpeg version (\S+)/m.exec(stdout);
  if (!match?.[1]) throw new Error("no version line");
  return match[1];
}

/**
 * Measure, apply `loudnorm` pass 2 with the measured values, encode AAC, re-measure and check
 * (dt-video SOW-01 sections 4.2 to 4.6). Fails only on the output checks; the original is never written.
 * The output is renamed into place on success; on failure nothing is left but the report.
 * Rejects with `LoudnessJobError`, which carries the report.
 */
export async function loudnessBoost(
  src: string,
  dst: string,
  options: LoudnessBoostOptions = {},
): Promise<LoudnessReport> {
  const { span, filtergraph, video = "none", reportPath, ...runOptions } = options;
  const report: LoudnessReport = {
    normalizationType: null,
    before: null,
    after: null,
    appliedOffsetDb: null,
    lraDrop: null,
    targets: {
      integrated: LOUDNESS.targetI,
      truePeak: LOUDNESS.encodeTp,
      lra: LOUDNESS.targetLra,
      limitTruePeak: LOUDNESS.limitTp,
      tolerance: LOUDNESS.toleranceI,
      maxLraDrop: LOUDNESS.maxLraDrop,
    },
    span: filtergraph ? "edl" : { startS: span?.startS ?? null, endS: span?.endS ?? null },
    passed: false,
    ffmpeg: null,
    input: { path: src, sizeBytes: null },
    output: { path: dst, sizeBytes: null },
  };

  // A refused report path is the one failure that writes no report.
  if (reportPath !== undefined) {
    const target = canonical(reportPath);
    if (target === canonical(src) || target === canonical(dst) || (await sameInode(reportPath, src)) || (await sameInode(reportPath, dst))) {
      throw new LoudnessError("report path must not be the input or the output", "sameFile", null);
    }
  }
  const writeReport = async (): Promise<void> => {
    if (reportPath !== undefined) await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  };
  const fail = async (failedAt: FailedAt, error: LoudnessError): Promise<never> => {
    report.failedAt = failedAt;
    report.failure = { check: error.check, field: error.field, message: error.message, values: error.values };
    await writeReport();
    throw new LoudnessJobError(error, failedAt, report);
  };
  const preflight = (check: PreflightCheck, message: string, cause?: unknown): Promise<never> =>
    fail("preflight", new LoudnessError(message, check, null, {}, { cause }));

  const tmp = join(dirname(resolve(dst)), `.${basename(dst, extname(dst))}.tmp-${randomBytes(6).toString("hex")}${extname(dst)}`);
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
    // Pass 1
    let measured: Measurement;
    try {
      measured = await measureLoudness(src, { ...runOptions, ...(span ? { span } : {}), ...(filtergraph ? { filtergraph } : {}) });
    } catch (cause) {
      if (cause instanceof LoudnessError) return await fail("pass1", cause);
      return await fail("pass1", new LoudnessError(String((cause as Error).message), "encode", null, {}, { cause }));
    }
    report.before = section(measured);
    report.appliedOffsetDb = measured.offset;

    // Pass 2: apply and encode to a temp file beside the target.
    const inputOptions: Options = {};
    if (span?.startS !== undefined) inputOptions["ss"] = span.startS;
    if (span?.endS !== undefined) inputOptions["to"] = span.endS;
    const source = input(src, inputOptions);
    let audio = source.audio;
    if (filtergraph) audio = filtergraph(audio);
    const normalised = loudnorm(audio, {
      I: LOUDNESS.targetI,
      TP: LOUDNESS.encodeTp,
      LRA: LOUDNESS.targetLra,
      measured_I: measured.integrated,
      measured_TP: measured.truePeak,
      measured_LRA: measured.lra,
      measured_thresh: measured.threshold,
      offset: measured.offset,
      linear: true,
      print_format: "json",
    });
    const outOptions: Options = { ar: 48000, "c:a": "aac", "b:a": "160k" };
    if (video === "copy") outOptions["c:v"] = "copy";
    if (extname(dst).toLowerCase() === ".mp4" || extname(dst).toLowerCase() === ".m4a") outOptions["movflags"] = "+faststart";
    const streams = video === "copy" ? [normalised, source.video] : [normalised];
    const graph = output(streams, tmp, outOptions).overwrite("always").build();
    let applied;
    try {
      const result = await run(graph, runOptions);
      applied = parseApplied(result.stderr);
    } catch (cause) {
      if (cause instanceof LoudnessError) return await fail("apply", cause);
      const message = cause instanceof FFmpegError ? `ffmpeg failed while encoding: ${cause.message}` : String((cause as Error).message);
      return await fail("apply", new LoudnessError(message, "encode", null, {}, { cause }));
    }
    report.normalizationType = applied.normalizationType;

    // Verify: measure the encoded audio with the same measurement.
    let after: Measurement;
    try {
      after = await measureLoudness(tmp, runOptions);
    } catch (cause) {
      if (cause instanceof LoudnessError) return await fail("verify", cause);
      return await fail("verify", new LoudnessError(String((cause as Error).message), "encode", null, {}, { cause }));
    }
    report.after = section(after);
    report.lraDrop = measured.lra - after.lra;
    const values = {
      beforeIntegrated: measured.integrated,
      beforeTruePeak: measured.truePeak,
      beforeLra: measured.lra,
      afterIntegrated: after.integrated,
      afterTruePeak: after.truePeak,
      afterLra: after.lra,
      lraDrop: report.lraDrop,
    };
    if (Math.abs(after.integrated - LOUDNESS.targetI) > LOUDNESS.toleranceI) {
      return await fail("verify", new LoudnessError(`integrated loudness ${after.integrated} LUFS is outside ${LOUDNESS.targetI} +/- ${LOUDNESS.toleranceI}`, "integrated", null, values));
    }
    if (after.truePeak > LOUDNESS.limitTp) {
      return await fail("verify", new LoudnessError(`true peak ${after.truePeak} dBTP is above ${LOUDNESS.limitTp}`, "truePeak", null, values));
    }
    if (report.lraDrop > LOUDNESS.maxLraDrop) {
      return await fail("verify", new LoudnessError(`loudness range dropped by ${report.lraDrop} LU (limit ${LOUDNESS.maxLraDrop})`, "lraDrop", null, values));
    }

    // The original must be unchanged.
    const now = await stat(src);
    if (now.size !== before.size || now.mtimeMs !== before.mtimeMs) {
      return await fail("verify", new LoudnessError("the input changed while the job ran", "inputChanged", null));
    }
    const written = await stat(tmp);
    await rename(tmp, dst);
    report.output.sizeBytes = written.size;
    report.passed = true;
    await writeReport();
    return report;
  } finally {
    await rm(tmp, { force: true });
  }
}
