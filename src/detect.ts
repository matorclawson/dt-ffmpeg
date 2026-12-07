import { input } from "./fluent.js";
import type { Graph } from "./ir.js";
import { run, type RunOptions } from "./run.js";
import { GraphError } from "./errors.js";

/** A detected range in seconds on the input timeline. `end` is null when the range runs to the end of the input. */
export interface DetectedRange {
  start: number;
  end: number | null;
}

export interface SilenceOptions {
  /** Level below which audio counts as silence. Default `-35dB`. */
  noise?: string;
  /** Shortest silence reported, seconds. Default 0.5. */
  minDurationS?: number;
}

export interface BlackOptions {
  /** Shortest black stretch reported, seconds. Default 0.5. */
  minDurationS?: number;
  /** Pixel threshold, 0 to 1. Default 0.10. */
  pixelThreshold?: number;
}

const positive = (value: number, name: string): void => {
  if (!Number.isFinite(value) || value <= 0) throw new GraphError(`${name} must be a positive number`);
};

/** Graph that runs `silencedetect` over the first audio stream and discards the output. Snapshot argv, no Python counterpart. */
export function silenceGraph(src: string, options: SilenceOptions = {}): Graph {
  const { noise = "-35dB", minDurationS = 0.5 } = options;
  positive(minDurationS, "minDurationS");
  return input(src).audio.filter("silencedetect", [], { noise, d: minDurationS }).output("-", { f: "null" }).overwrite("always").build();
}

/** Graph that runs `blackdetect` over the first video stream and discards the output. */
export function blackGraph(src: string, options: BlackOptions = {}): Graph {
  const { minDurationS = 0.5, pixelThreshold = 0.1 } = options;
  positive(minDurationS, "minDurationS");
  if (!(pixelThreshold >= 0 && pixelThreshold <= 1)) throw new GraphError("pixelThreshold must be between 0 and 1");
  return input(src).video.filter("blackdetect", [], { d: minDurationS, pix_th: pixelThreshold }).output("-", { f: "null" }).overwrite("always").build();
}

const NUMBER = "(-?\\d+(?:\\.\\d+)?(?:e[-+]?\\d+)?)";

/** Parse `silencedetect` lines from stderr (the instance is named `Parsed_silencedetect_<n>` when ffmpeg parsed it from a graph). A start without an end runs to the end of the input. */
export function parseSilence(stderr: string): DetectedRange[] {
  const ranges: DetectedRange[] = [];
  let open: number | null = null;
  const pattern = new RegExp(`\\[(?:Parsed_)?silencedetect(?:_\\d+)? @ [^\\]]+\\] silence_(start|end): ${NUMBER}`, "g");
  for (const match of stderr.matchAll(pattern)) {
    const value = Number(match[2]);
    if (match[1] === "start") open = value;
    else if (open !== null) {
      ranges.push({ start: Math.max(0, open), end: value });
      open = null;
    }
  }
  if (open !== null) ranges.push({ start: Math.max(0, open), end: null });
  return ranges;
}

/** Parse `blackdetect` lines from stderr. */
export function parseBlack(stderr: string): DetectedRange[] {
  const pattern = new RegExp(`\\[(?:Parsed_)?blackdetect(?:_\\d+)? @ [^\\]]+\\] black_start: ?${NUMBER} black_end: ?${NUMBER}`, "g");
  return [...stderr.matchAll(pattern)].map((match) => ({ start: Number(match[1]), end: Number(match[2]) }));
}

export async function detectSilence(src: string, options: SilenceOptions & RunOptions = {}): Promise<DetectedRange[]> {
  const { noise, minDurationS, ...runOptions } = options;
  const graph = silenceGraph(src, { ...(noise === undefined ? {} : { noise }), ...(minDurationS === undefined ? {} : { minDurationS }) });
  const result = await run(graph, runOptions);
  return parseSilence(result.stderr.toString("utf8"));
}

export async function detectBlack(src: string, options: BlackOptions & RunOptions = {}): Promise<DetectedRange[]> {
  const { minDurationS, pixelThreshold, ...runOptions } = options;
  const graph = blackGraph(src, {
    ...(minDurationS === undefined ? {} : { minDurationS }),
    ...(pixelThreshold === undefined ? {} : { pixelThreshold }),
  });
  const result = await run(graph, runOptions);
  return parseBlack(result.stderr.toString("utf8"));
}
