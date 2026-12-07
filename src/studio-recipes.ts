import { GraphError } from "./errors.js";
import { filterStreams, input, output } from "./fluent.js";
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

const positive = (value: number, name: string): void => {
  if (!Number.isFinite(value) || value <= 0) throw new GraphError(`${name} must be a positive number`);
};

export interface AmbientBedOptions {
  /** Linear gain of the ambient track. Default 0.2. */
  volume?: number;
}

/** Loop `ambient` under `main` for the length of `main`; audio only, MP3 out (quality 4). */
export function ambientBed(main: string, ambient: string, dst: string, options: AmbientBedOptions = {}): Graph {
  const { volume = 0.2 } = options;
  positive(volume, "volume");
  const bed = input(ambient, { stream_loop: -1 }).audio.filter("volume", [volume]);
  const mix = filterStreams([input(main).audio, bed], "amix", [], { inputs: 2, duration: "first", dropout_transition: 0 });
  return output([mix], dst, { "c:a": "libmp3lame", "q:a": 4, shortest: null }).overwrite("always").build();
}

export interface OneShot {
  path: string;
  /** Start offset in milliseconds. */
  delayMs: number;
  /** Linear gain. Default 1. */
  volume?: number;
}

/** Lay N one-shots over a base track at given offsets; the result is as long as the base. MP3 out (quality 4). */
export function mixOneShots(base: string, shots: OneShot[], dst: string): Graph {
  if (shots.length === 0) throw new GraphError("mixOneShots needs at least one shot");
  const streams = [input(base).audio];
  for (const shot of shots) {
    if (!Number.isInteger(shot.delayMs) || shot.delayMs < 0) throw new GraphError("delayMs must be a non-negative integer");
    const volume = shot.volume ?? 1;
    positive(volume, "volume");
    streams.push(input(shot.path).audio.filter("adelay", [`${shot.delayMs}|${shot.delayMs}`]).filter("volume", [volume]));
  }
  const mix = filterStreams(streams, "amix", [], { inputs: streams.length, duration: "first", dropout_transition: 0 });
  return output([mix], dst, { "c:a": "libmp3lame", "q:a": 4 }).overwrite("always").build();
}

/** Duck a background track under a voice track. The volume changes come from a `sendcmd` file the caller wrote. */
export function duckedMix(voice: string, background: string, commandFile: string, dst: string): Graph {
  if (commandFile === "") throw new GraphError("commandFile must not be empty");
  const bgm = input(background).audio.filter("asendcmd", [], { f: commandFile }).filter("volume", [1.0], { eval: "frame" });
  const mix = filterStreams([input(voice).audio, bgm], "amix", [], { inputs: 2, duration: "longest", dropout_transition: 0 });
  return output([mix], dst, { "c:a": "libmp3lame", "q:a": 4 }).overwrite("always").build();
}
