import { GraphError } from "./errors.js";
import { concat, input, type Stream } from "./fluent.js";
import type { Graph, Options, OverwritePolicy } from "./ir.js";

/** A time given as seconds or as an ffmpeg time string such as `00:00:05`. */
export type TimeValue = number | string;

export interface ConvertOptions {
  overwrite?: OverwritePolicy;
}
export interface ThumbnailOptions {
  /** Seconds into the input. The default is the string `"1.0"` so argv matches the Python reference. */
  time?: TimeValue;
}
export interface TranscodeH264Options {
  crf?: number;
  preset?: string;
  /** Output pixel format, for example `yuv420p` for players that need it. Omitted: ffmpeg's choice (Python's argv). */
  pixFmt?: string;
  /** AAC bitrate, for example `192k`. Omitted: ffmpeg's default (Python's argv). */
  audioBitrate?: string;
  /** Move the index to the front of the file (`-movflags +faststart`). Default false (Python's argv). */
  faststart?: boolean;
}
export interface ExtractAudioOptions {
  codec?: string;
}
export interface ScaleOptions {
  width?: number;
  height?: number;
}
export interface ClipOptions {
  start: TimeValue;
  end?: TimeValue;
  /** `-avoid_negative_ts` for the stream-copied output; `make_zero` starts timestamps at 0. Omitted: Python's argv. */
  avoidNegativeTs?: "make_zero" | "make_non_negative" | "auto" | "disabled";
}

const always = (stream: Stream): Graph => stream.overwrite("always").build();

const nonEmpty = (value: string, name: string): string => {
  if (value === "") throw new GraphError(`${name} must not be empty`);
  return value;
};

export function convert(src: string, dst: string, options: ConvertOptions = {}): Graph {
  return input(src).output(dst).overwrite(options.overwrite ?? "always").build();
}

export function thumbnail(src: string, dst: string, options: ThumbnailOptions = {}): Graph {
  return always(input(src, { ss: options.time ?? "1.0" }).output(dst, { vframes: 1 }));
}

export function transcodeH264(src: string, dst: string, options: TranscodeH264Options = {}): Graph {
  const { crf = 23, preset = "medium", pixFmt, audioBitrate, faststart = false } = options;
  const out: Options = { vcodec: "libx264", crf, preset, acodec: "aac" };
  if (pixFmt !== undefined) out["pix_fmt"] = nonEmpty(pixFmt, "pixFmt");
  if (audioBitrate !== undefined) out["b:a"] = nonEmpty(audioBitrate, "audioBitrate");
  if (faststart) out["movflags"] = "+faststart";
  return always(input(src).output(dst, out));
}

export function extractAudio(src: string, dst: string, options: ExtractAudioOptions = {}): Graph {
  return always(input(src).output(dst, { vn: null, acodec: options.codec ?? "copy" }));
}

export function extractCover(src: string, dst: string): Graph {
  return always(input(src).output(dst, { an: null, vcodec: "copy" }));
}

export function scale(src: string, dst: string, options: ScaleOptions = {}): Graph {
  const { width = 1280, height = -2 } = options;
  return always(input(src).filter("scale", [width, height]).output(dst));
}

export function clip(src: string, dst: string, options: ClipOptions): Graph {
  const input_: Options = { ss: options.start };
  if (options.end !== undefined) input_["to"] = options.end;
  const out: Options = { c: "copy" };
  if (options.avoidNegativeTs !== undefined) out["avoid_negative_ts"] = options.avoidNegativeTs;
  return always(input(src, input_).output(dst, out));
}

export function burnSubtitles(src: string, dst: string, subtitles: string): Graph {
  return always(input(src).filter("subtitles", [subtitles]).output(dst));
}

export function concatDemuxer(paths: string[], dst: string): Graph {
  if (paths.length === 0) throw new GraphError("concatDemuxer needs at least one input path");
  return always(concat(paths.map((path) => input(path))).output(dst));
}

/** Recipe names as the Python reference spelled them (the CLI and MCP surfaces use these). */
export const RECIPES = {
  convert: (a) => convert(str(a, "src"), str(a, "dst"), optional(a, "overwrite", (v) => ({ overwrite: policy(v) }))),
  thumbnail: (a) => thumbnail(str(a, "src"), str(a, "dst"), optional(a, "time", (v) => ({ time: time(v) }))),
  transcode_h264: (a) =>
    transcodeH264(str(a, "src"), str(a, "dst"), {
      ...optional(a, "crf", (v) => ({ crf: num(v, "crf") })),
      ...optional(a, "preset", (v) => ({ preset: text(v, "preset") })),
    }),
  extract_audio: (a) => extractAudio(str(a, "src"), str(a, "dst"), optional(a, "codec", (v) => ({ codec: text(v, "codec") }))),
  extract_cover: (a) => extractCover(str(a, "src"), str(a, "dst")),
  scale: (a) =>
    scale(str(a, "src"), str(a, "dst"), {
      ...optional(a, "width", (v) => ({ width: num(v, "width") })),
      ...optional(a, "height", (v) => ({ height: num(v, "height") })),
    }),
  clip: (a) =>
    clip(str(a, "src"), str(a, "dst"), {
      start: time(need(a, "start")),
      ...optional(a, "end", (v) => ({ end: time(v) })),
    }),
  burn_subtitles: (a) => burnSubtitles(str(a, "src"), str(a, "dst"), str(a, "subtitles")),
  concat_demuxer: (a) => {
    const paths = need(a, "paths");
    if (!Array.isArray(paths) || !paths.every((p) => typeof p === "string")) {
      throw new GraphError("recipe argument paths must be a list of strings");
    }
    return concatDemuxer(paths as string[], str(a, "dst"));
  },
} satisfies Record<string, (args: RecipeArgs) => Graph>;

export type RecipeArgs = Record<string, unknown>;
export type RecipeName = keyof typeof RECIPES;

function need(args: RecipeArgs, key: string): unknown {
  const value = args[key];
  if (value === undefined) throw new GraphError(`missing recipe argument: ${key}`);
  return value;
}
function text(value: unknown, key: string): string {
  if (typeof value !== "string") throw new GraphError(`recipe argument ${key} must be a string`);
  return value;
}
function str(args: RecipeArgs, key: string): string {
  return text(need(args, key), key);
}
function num(value: unknown, key: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new GraphError(`recipe argument ${key} must be a number`);
  return value;
}
function time(value: unknown): TimeValue {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") return value;
  throw new GraphError("recipe time must be a number or a string");
}
function policy(value: unknown): OverwritePolicy {
  if (value === "always" || value === "never") return value;
  throw new GraphError('recipe argument overwrite must be "always" or "never"');
}
/** Apply `make` only when the key is present, so a missing key keeps the recipe default. */
function optional<T extends object>(args: RecipeArgs, key: string, make: (value: unknown) => T): T | Record<string, never> {
  return args[key] === undefined ? {} : make(args[key]);
}

export function listRecipes(): string[] {
  return Object.keys(RECIPES).sort();
}

/** Run a recipe by its Python-style name. Unknown names throw `GraphError` (Python raised `KeyError`). */
export function runRecipe(name: string, args: RecipeArgs = {}): Graph {
  if (!Object.hasOwn(RECIPES, name)) throw new GraphError(`unknown recipe: ${name}`);
  return RECIPES[name as RecipeName](args);
}
