import { z } from "zod";

import { input, type Stream } from "./fluent.js";
import type { Options } from "./ir.js";
import { run, type RunOptions } from "./run.js";

/** One constants file, each with its reason (dt-video SOW-01 section 4.1). */
export const LOUDNESS = {
  /** LUFS: the order for finished spoken recordings. */
  targetI: -16,
  /** LU. */
  targetLra: 11,
  /** dBTP given to loudnorm; leaves 0.5 dB for the AAC encode. */
  encodeTp: -1.5,
  /** dBTP: acceptance ceiling on the encoded output. */
  limitTp: -1.0,
  /** LU: acceptance band, target +/- this. */
  toleranceI: 0.5,
  /** LU: a drop of the loudness range by more than this fails (squash guard). */
  maxLraDrop: 2,
} as const;

/** Options of ffmpeg's `loudnorm` filter. Values are passed through as written. */
export interface LoudnormOptions {
  I?: number | undefined;
  LRA?: number | undefined;
  TP?: number | undefined;
  measured_I?: number | undefined;
  measured_LRA?: number | undefined;
  measured_TP?: number | undefined;
  measured_thresh?: number | undefined;
  offset?: number | undefined;
  linear?: boolean | undefined;
  dual_mono?: boolean | undefined;
  print_format?: "none" | "json" | "summary" | undefined;
}

/** Add a typed `loudnorm` node to a stream. Booleans are written as `true`/`false`, as ffmpeg expects. */
export function loudnorm(stream: Stream, options: LoudnormOptions = {}): Stream {
  const written: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(options)) {
    if (value === undefined) continue;
    written[key] = typeof value === "boolean" ? String(value) : value;
  }
  return stream.filter("loudnorm", [], written);
}

export type LoudnessCheck =
  | "integrated"
  | "truePeak"
  | "lraDrop"
  | "parse"
  | "encode"
  | "sameFile"
  | "inputChanged"
  | "inputRead"
  | "ffmpegDetect"
  | "floor";

/** A loudness job failed. `check` and `field` follow dt-video SOW-01 section 4.5. */
export class LoudnessError extends Error {
  override name = "LoudnessError";
  constructor(
    message: string,
    readonly check: LoudnessCheck,
    readonly field: string | null,
    readonly values: Record<string, number> = {},
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}

/** loudnorm writes every number as a quoted string; `-inf` and `nan` are possible for silence. */
const numeric = (name: string): z.ZodType<number> =>
  z.unknown().transform((raw, ctx): number => {
    const value = typeof raw === "string" ? (raw.trim() === "" ? Number.NaN : Number(raw)) : raw;
    if (typeof value !== "number" || !Number.isFinite(value)) {
      ctx.addIssue({ code: "custom", message: `${name} is not a finite number`, path: [name] });
      return z.NEVER;
    }
    return value;
  });

const MeasurementSchema = z.object({
  input_i: numeric("input_i"),
  input_tp: numeric("input_tp"),
  input_lra: numeric("input_lra"),
  input_thresh: numeric("input_thresh"),
  target_offset: numeric("target_offset"),
});

const PassTwoSchema = z.object({
  output_i: numeric("output_i"),
  output_tp: numeric("output_tp"),
  output_lra: numeric("output_lra"),
  output_thresh: numeric("output_thresh"),
  normalization_type: z.enum(["linear", "dynamic"]).nullable().default(null),
  target_offset: numeric("target_offset"),
});

export interface Measurement {
  integrated: number;
  truePeak: number;
  lra: number;
  threshold: number;
  /** loudnorm's `target_offset`. It is reported as an offset, not as the gain finally applied. */
  offset: number;
}

/** The last top-level JSON object in ffmpeg's stderr, which is where `print_format=json` writes. */
function lastJsonObject(text: string): unknown {
  const end = text.lastIndexOf("}");
  if (end < 0) throw new LoudnessError("no loudnorm JSON in ffmpeg output", "parse", null);
  let depth = 0;
  for (let i = end; i >= 0; i--) {
    const ch = text[i];
    if (ch === "}") depth++;
    else if (ch === "{" && --depth === 0) {
      try {
        return JSON.parse(text.slice(i, end + 1));
      } catch (cause) {
        throw new LoudnessError("loudnorm JSON is not valid JSON", "parse", null, {}, { cause });
      }
    }
  }
  throw new LoudnessError("no loudnorm JSON in ffmpeg output", "parse", null);
}

function parseWith<T>(schema: z.ZodType<T>, stderr: Buffer | string): T {
  const parsed = schema.safeParse(lastJsonObject(typeof stderr === "string" ? stderr : stderr.toString("utf8")));
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  const field = String(issue?.path[0] ?? "") || null;
  throw new LoudnessError(
    field === null ? "loudnorm JSON is not the expected shape" : `loudnorm field ${field} is missing or not a finite number`,
    "parse",
    field,
  );
}

/** Parse pass-1 output. Throws `LoudnessError` (check `parse`) naming the field that is missing or not finite. */
export function parseMeasurement(stderr: Buffer | string): Measurement {
  const m = parseWith(MeasurementSchema, stderr);
  return { integrated: m.input_i, truePeak: m.input_tp, lra: m.input_lra, threshold: m.input_thresh, offset: m.target_offset };
}

export interface AppliedMeasurement {
  integrated: number;
  truePeak: number;
  lra: number;
  threshold: number;
  offset: number;
  normalizationType: "linear" | "dynamic" | null;
}

/** Parse pass-2 output (`output_*` fields and the mode loudnorm used). */
export function parseApplied(stderr: Buffer | string): AppliedMeasurement {
  const m = parseWith(PassTwoSchema, stderr);
  return {
    integrated: m.output_i,
    truePeak: m.output_tp,
    lra: m.output_lra,
    threshold: m.output_thresh,
    offset: m.target_offset,
    normalizationType: m.normalization_type,
  };
}

export interface MeasureLoudnessOptions extends RunOptions {
  /** The kept span in seconds, as the reference's `-ss`/`-to` before the input. Omit to measure everything. */
  span?: { startS?: number; endS?: number };
  /** Audio graph to measure through (cuts, joins, a mix), so the measurement is of what will be encoded. */
  filtergraph?: (audio: Stream) => Stream;
}

/**
 * Pass 1: `loudnorm` with `print_format=json` over the audio of `path`, to a null output.
 * Targets are the order's (`LOUDNESS`). Rejects with `LoudnessError` when the numbers cannot be read.
 */
export async function measureLoudness(path: string, options: MeasureLoudnessOptions = {}): Promise<Measurement> {
  const { span, filtergraph, ...runOptions } = options;
  const inputOptions: Options = {};
  if (span?.startS !== undefined) inputOptions["ss"] = span.startS;
  if (span?.endS !== undefined) inputOptions["to"] = span.endS;
  let audio = input(path, inputOptions).audio;
  if (filtergraph) audio = filtergraph(audio);
  const graph = loudnorm(audio, {
    I: LOUDNESS.targetI,
    TP: LOUDNESS.encodeTp,
    LRA: LOUDNESS.targetLra,
    print_format: "json",
  })
    .output("-", { f: "null" })
    .overwrite("always")
    .build();
  const result = await run(graph, runOptions);
  return parseMeasurement(result.stderr);
}
