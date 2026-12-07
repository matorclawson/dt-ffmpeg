import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { resolveBinary } from "./bins.js";

const execFileAsync = promisify(execFile);

export interface FilterInfo {
  name: string;
  description: string;
  /** The capability flags as ffmpeg prints them: two characters on ffmpeg 8.1.2 (`T.`), three on versions with the command flag. */
  threading: string;
  /** Pad types, for example `A->A`. */
  io: string;
}

export type CodecKind = "video" | "audio" | "subtitle" | "data" | "attachment" | "other";

export interface CodecInfo {
  name: string;
  kind: CodecKind;
  description: string;
  decoding: boolean;
  encoding: boolean;
}

/**
 * Parse `ffmpeg -filters`. Differences from the Python reference: two or three capability flags are accepted
 * (ffmpeg 8.1.2 prints two, and Python's pattern needed exactly three of `T`, `S` and `.`, so it listed no
 * filter at all there), and the legend lines of the header are skipped because a line must carry pad types such
 * as `A->A` or `AA->A` to count.
 */
export function parseFilters(text: string): FilterInfo[] {
  const filters: FilterInfo[] = [];
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([A-Z.]{2,3})\s+(\S+)\s+([ANV|]+->[ANV|]+)\s+(.*)$/.exec(line);
    if (!match) continue;
    const [, threading, name, io, description] = match;
    filters.push({ name: name as string, description: (description as string).trim(), threading: threading as string, io: io as string });
  }
  return filters;
}

const KINDS: Record<string, CodecKind> = { V: "video", A: "audio", S: "subtitle", D: "data", T: "attachment" };

/**
 * Parse `ffmpeg -codecs`. Differences from the Python reference: data and attachment codecs are listed (Python
 * dropped them), and the legend line `D..... = Decoding supported` is not read as a codec named `=`.
 */
export function parseCodecs(text: string): CodecInfo[] {
  const codecs: CodecInfo[] = [];
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([D.])([E.])([VASDT.])[A-Z.]*\s+(\S+)\s+(.*)$/.exec(line);
    if (!match) continue;
    const [, decoding, encoding, kind, name, description] = match;
    if (name === "=") continue;
    codecs.push({
      name: name as string,
      kind: KINDS[kind as string] ?? "other",
      description: (description as string).trim(),
      decoding: decoding === "D",
      encoding: encoding === "E",
    });
  }
  return codecs;
}

export interface CatalogOptions {
  /** The command, or a command prefix. Default: resolved ffmpeg (`FFMPEG_BINARY`, `PATH`, cache). */
  cmd?: string | string[];
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
}

async function ffmpegText(args: string[], options: CatalogOptions): Promise<string> {
  const cmd = options.cmd ?? resolveBinary("ffmpeg", options.env === undefined ? {} : { env: options.env });
  const [file, ...prefix] = typeof cmd === "string" ? [cmd] : cmd;
  if (file === undefined) throw new Error("empty cmd");
  try {
    const { stdout, stderr } = await execFileAsync(file, [...prefix, "-hide_banner", ...args], {
      env: options.env,
      timeout: options.timeoutMs ?? 30_000,
      maxBuffer: 16 * 1024 * 1024,
    });
    return stdout || stderr;
  } catch (error) {
    // ffmpeg exits non-zero for `-h filter=<unknown>`; its text is still the answer.
    const failed = error as { stdout?: string; stderr?: string };
    const text = failed.stdout || failed.stderr;
    if (text) return text;
    throw error;
  }
}

export async function listFilters(options: CatalogOptions = {}): Promise<FilterInfo[]> {
  return parseFilters(await ffmpegText(["-filters"], options));
}

export async function listCodecs(options: CatalogOptions = {}): Promise<CodecInfo[]> {
  return parseCodecs(await ffmpegText(["-codecs"], options));
}

/** ffmpeg's own help text for one filter. */
export async function filterHelp(name: string, options: CatalogOptions = {}): Promise<string> {
  if (!/^[A-Za-z0-9_]+$/.test(name)) throw new Error(`not a filter name: ${JSON.stringify(name)}`);
  return ffmpegText(["-h", `filter=${name}`], options);
}

export async function hasFilter(name: string, options: CatalogOptions = {}): Promise<boolean> {
  return (await listFilters(options)).some((item) => item.name === name);
}
