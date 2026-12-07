/** Parsers for text that ffmpeg filters and muxers print. Pure functions; they never run ffmpeg. */

/** One line of `-f framemd5` output. Times are in the stream's time base (the `#tb` header). */
export interface FrameHash {
  stream: number;
  dts: number;
  pts: number;
  duration: number;
  size: number;
  hash: string;
}

/**
 * Parse `-f framemd5` output (version 2): header lines start with `#` and are skipped; each data line is
 * `stream, dts, pts, duration, size, hash`. A line that does not have that shape is skipped.
 */
export function parseFramemd5(text: string): FrameHash[] {
  const frames: FrameHash[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (line === "" || line.startsWith("#")) continue;
    const parts = line.split(",").map((part) => part.trim());
    if (parts.length !== 6) continue;
    const [stream, dts, pts, duration, size] = parts.slice(0, 5).map(Number);
    const hash = parts[5] ?? "";
    if (![stream, dts, pts, duration, size].every((value) => Number.isInteger(value)) || !/^[0-9a-f]{32}$/.test(hash)) continue;
    frames.push({ stream: stream!, dts: dts!, pts: pts!, duration: duration!, size: size!, hash });
  }
  return frames;
}

/** The summary `volumedetect` prints when it closes. */
export interface VolumeDetection {
  samples: number;
  /** dB. */
  meanDb: number;
  /** dB. */
  maxDb: number;
  /** Samples per `histogram_<n>db` bin, keyed by `n` (dB below full scale). */
  histogram: Record<number, number>;
}

const NUMBER = "(-?\\d+(?:\\.\\d+)?|-?inf)";
const toNumber = (text: string): number => (text === "-inf" ? Number.NEGATIVE_INFINITY : text === "inf" ? Number.POSITIVE_INFINITY : Number(text));

/**
 * Parse the `volumedetect` summary from stderr. Returns `null` when no summary is present (for example, the
 * input had no audio). With several `volumedetect` instances, the last summary wins.
 */
export function parseVolumedetect(stderr: string): VolumeDetection | null {
  const prefix = "\\[(?:Parsed_)?volumedetect(?:_\\d+)? @ [^\\]]+\\] ";
  const samples = [...stderr.matchAll(new RegExp(`${prefix}n_samples: (\\d+)`, "g"))].at(-1);
  const mean = [...stderr.matchAll(new RegExp(`${prefix}mean_volume: ${NUMBER} dB`, "g"))].at(-1);
  const max = [...stderr.matchAll(new RegExp(`${prefix}max_volume: ${NUMBER} dB`, "g"))].at(-1);
  if (!samples || !mean || !max) return null;
  const histogram: Record<number, number> = {};
  for (const match of stderr.matchAll(new RegExp(`${prefix}histogram_(\\d+)db: (\\d+)`, "g"))) {
    histogram[Number(match[1])] = Number(match[2]);
  }
  return { samples: Number(samples[1]), meanDb: toNumber(mean[1]!), maxDb: toNumber(max[1]!), histogram };
}

/** One frame of `metadata=mode=print` / `ametadata=mode=print` output. */
export interface MetadataFrame {
  frame: number;
  /** `null` when ffmpeg printed `NOPTS`. */
  pts: number | null;
  ptsTime: number | null;
  /** Every `key=value` line printed for the frame, values as text (for example `lavfi.signalstats.YMIN`). */
  values: Record<string, string>;
}

/**
 * Parse `metadata` / `ametadata` print output (`file=-` writes it to stdout; without `file` it goes to the log).
 * Each frame starts with `frame:<n> pts:<pts> pts_time:<t>` and is followed by `key=value` lines. Log prefixes such
 * as `[Parsed_metadata_1 @ 0x...] ` are removed first.
 */
export function parseMetadataPrint(text: string): MetadataFrame[] {
  const frames: MetadataFrame[] = [];
  let current: MetadataFrame | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/^\[(?:Parsed_)?a?metadata(?:_\d+)? @ [^\]]+\] /, "");
    const head = /^frame:(\d+)\s+pts:(\S+)\s+pts_time:(\S+)/.exec(line);
    if (head) {
      const pts = Number(head[2]);
      const ptsTime = Number(head[3]);
      current = { frame: Number(head[1]), pts: Number.isFinite(pts) ? pts : null, ptsTime: Number.isFinite(ptsTime) ? ptsTime : null, values: {} };
      frames.push(current);
      continue;
    }
    const pair = /^([A-Za-z0-9_.]+)=(.*)$/.exec(line);
    if (pair && current) current.values[pair[1]!] = pair[2]!;
  }
  return frames;
}
