import { readFileSync } from "node:fs";

export {
  doctor,
  resolveBinaries,
  resolveBinary,
  type BinaryInfo,
  type BinarySource,
  type DoctorReport,
  type ResolveOptions,
} from "./bins.js";
export { compile, getArgs, type ArgsOptions, type CompileOptions } from "./compile.js";
export {
  BinaryNotFoundError,
  FFmpegAbortError,
  FFmpegError,
  FFmpegTimeoutError,
  GraphError,
  type FFmpegFailure,
} from "./errors.js";
export { escapeChars, escapeFilterToken } from "./escape.js";
export { assertLocalFilenames, assertLocalPath } from "./filenames.js";
export { concat, filterStreams, input, mergeOutputs, output, Stream, type FilterOptions } from "./fluent.js";
export * from "./ir.js";
export {
  measuredGain,
  MEASURED_GAIN_DEFAULTS,
  planGain,
  planStudioGain,
  STUDIO_CHAIN,
  type GainLimit,
  type GainPlan,
  type MeasuredGainOptions,
  type MeasuredGainReport,
  type MeasuredGainTargets,
} from "./measured-gain.js";
export {
  loudnessBoost,
  LoudnessJobError,
  type FailedAt,
  type LoudnessBoostOptions,
  type LoudnessReport,
  type LoudnessSection,
  type PreflightCheck,
} from "./loudness-boost.js";
export {
  loudnorm,
  LOUDNESS,
  LoudnessError,
  measureLoudness,
  parseApplied,
  parseMeasurement,
  type AppliedMeasurement,
  type LoudnessCheck,
  type LoudnormOptions,
  type MeasureLoudnessOptions,
  type Measurement,
} from "./loudness.js";
export {
  burnSubtitles,
  clip,
  concatDemuxer,
  convert,
  extractAudio,
  extractCover,
  listRecipes,
  RECIPES,
  runRecipe,
  scale,
  thumbnail,
  transcodeH264,
  type ClipOptions,
  type ConvertOptions,
  type ExtractAudioOptions,
  type RecipeArgs,
  type RecipeName,
  type ScaleOptions,
  type ThumbnailOptions,
  type TimeValue,
  type TranscodeH264Options,
} from "./recipes.js";
export { formatValue, type Scalar } from "./value.js";
export { parseFramemd5, parseMetadataPrint, parseVolumedetect, type FrameHash, type MetadataFrame, type VolumeDetection } from "./parsers.js";

/**
 * The package version, read from package.json only. The same relative path works from
 * `src/` (tests) and from `dist/` (the built package), so no second copy of the number exists.
 */
export function readVersion(): string {
  const raw = readFileSync(new URL("../package.json", import.meta.url), "utf8");
  const parsed: unknown = JSON.parse(raw);
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !("version" in parsed) ||
    typeof parsed.version !== "string"
  ) {
    throw new Error("package.json has no string version");
  }
  return parsed.version;
}

export const version: string = readVersion();
export { ambientBed, concatList, concatSegments, duckedMix, framemd5, mixOneShots, pcmPipeOut, type AmbientBedOptions, type ConcatSegmentsOptions, type Framemd5Options, type OneShot, type PcmPipeOutOptions } from "./studio-recipes.js";
export {
  filterHelp,
  hasFilter,
  listCodecs,
  listFilters,
  parseCodecs,
  parseFilters,
  type CatalogOptions,
  type CodecInfo,
  type CodecKind,
  type FilterInfo,
} from "./catalog.js";
export { MCP_TOOLS, findTool, type McpTool } from "./mcp-tools.js";
export { handleMessage, serve } from "./mcp-server.js";
export {
  blackGraph,
  detectBlack,
  detectSilence,
  parseBlack,
  parseSilence,
  silenceGraph,
  type BlackOptions,
  type DetectedRange,
  type SilenceOptions,
} from "./detect.js";
