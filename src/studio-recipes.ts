import { GraphError } from "./errors.js";
import { input } from "./fluent.js";
import type { Graph } from "./ir.js";

/** Snapshot recipes for what the studios run today. They have no Python counterpart, so their argv is a snapshot, not parity. */

export interface Framemd5Options {
  /** Convert frames to this pixel format before hashing (the render diagnostics hash rgb24). Omit to hash the native format. */
  pixFmt?: string;
}

/** One md5 line per video frame of the first video stream, written to stdout. */
export function framemd5(src: string, options: Framemd5Options = {}): Graph {
  const out: Record<string, string> = { f: "framemd5" };
  if (options.pixFmt !== undefined) {
    if (options.pixFmt === "") throw new GraphError("pixFmt must not be empty");
    out["pix_fmt"] = options.pixFmt;
  }
  return input(src).video.output("-", out).overwrite("always").build();
}

export interface PcmPipeOutOptions {
  /** Sample rate in Hz. Default 16000. */
  sampleRate?: number;
  /** Channel count. Default 1. */
  channels?: number;
}

/** The audio of `src` as raw little-endian 32-bit float PCM on stdout (binary: read it with a buffer, not text). */
export function pcmPipeOut(src: string, options: PcmPipeOutOptions = {}): Graph {
  const { sampleRate = 16000, channels = 1 } = options;
  if (!Number.isInteger(sampleRate) || sampleRate <= 0) throw new GraphError("sampleRate must be a positive integer");
  if (!Number.isInteger(channels) || channels <= 0) throw new GraphError("channels must be a positive integer");
  return input(src).audio.output("-", { f: "f32le", ac: channels, ar: sampleRate }).overwrite("always").build();
}
