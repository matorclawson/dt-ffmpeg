import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

import { BinaryNotFoundError } from "./errors.js";

/** Where the executables came from. */
export type BinarySource = "env" | "path" | "cache";

export interface BinaryInfo {
  ffmpeg: string;
  ffprobe: string;
  source: BinarySource;
  /** Always `null`: this package downloads nothing, so it cannot know the licence of a binary it did not fetch. */
  license: null;
}

/** Injection points for tests; the defaults describe the running process. */
export interface ResolveOptions {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  /** The user's home directory (for the cache location). */
  home?: string;
}

const CACHE_DIR_NAME = "dt-ffmpeg";

/**
 * The directory searched after `PATH`: `$XDG_CACHE_HOME/dt-ffmpeg`, `%LOCALAPPDATA%\dt-ffmpeg` on Windows,
 * otherwise `~/.cache/dt-ffmpeg`. It is only read, never created, and nothing in this package writes to it:
 * it holds binaries the user placed there.
 */
export function cacheDir(options: ResolveOptions = {}): string {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const home = options.home ?? homedir();
  const xdg = env["XDG_CACHE_HOME"];
  if (xdg) return join(xdg, CACHE_DIR_NAME);
  if (platform === "win32") {
    return join(env["LOCALAPPDATA"] || join(home, "AppData", "Local"), CACHE_DIR_NAME);
  }
  return join(home, ".cache", CACHE_DIR_NAME);
}

function isExecutableFile(path: string, platform: NodeJS.Platform): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    if (platform !== "win32") accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function candidates(name: string, platform: NodeJS.Platform): string[] {
  return platform === "win32" ? [`${name}.exe`, name] : [name];
}

function onPath(name: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string | null {
  const dirs = (env["PATH"] ?? "").split(platform === "win32" ? ";" : delimiter).filter((dir) => dir !== "");
  for (const dir of dirs) {
    for (const candidate of candidates(name, platform)) {
      const full = join(dir, candidate);
      if (isExecutableFile(full, platform)) return full;
    }
  }
  return null;
}

function fromEnv(variable: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string | null {
  const value = env[variable];
  return value && isExecutableFile(value, platform) ? value : null;
}

function notFound(name: string): BinaryNotFoundError {
  return new BinaryNotFoundError(
    `${name} not found. Install FFmpeg, put it on PATH, or set ${name.toUpperCase()}_BINARY to its path.`,
    { argv: [name] },
  );
}

/**
 * Finds `ffmpeg` and `ffprobe`. For each, in order: the `FFMPEG_BINARY` / `FFPROBE_BINARY` variable (when it names
 * an executable file; a value that does not is ignored, as in the Python package), then `PATH`, then the cache
 * directory. `source` is `env` when either came from a variable, `cache` when either came from the cache, else
 * `path`. Nothing is downloaded.
 *
 * Differences from Python: both executables must be found (Python returned `ffmpeg` in place of a missing
 * `ffprobe`, which then failed on first use), an executable bit is required on POSIX, and the licence is not reported.
 *
 * @throws BinaryNotFoundError naming the executable that is missing; `ffmpeg` is checked first.
 */
export function resolveBinaries(options: ResolveOptions = {}): BinaryInfo {
  const ffmpeg = findBinary("ffmpeg", options);
  const ffprobe = findBinary("ffprobe", options);
  const sources = [ffmpeg.source, ffprobe.source];
  const source: BinarySource = sources.includes("env") ? "env" : sources.includes("cache") ? "cache" : "path";
  return { ffmpeg: ffmpeg.path, ffprobe: ffprobe.path, source, license: null };
}

function findBinary(name: "ffmpeg" | "ffprobe", options: ResolveOptions): { path: string; source: BinarySource } {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const fromVariable = fromEnv(`${name.toUpperCase()}_BINARY`, env, platform);
  if (fromVariable) return { path: fromVariable, source: "env" };
  const found = onPath(name, env, platform);
  if (found) return { path: found, source: "path" };
  const cache = cacheDir(options);
  for (const candidate of candidates(name, platform)) {
    const full = join(cache, candidate);
    if (isExecutableFile(full, platform)) return { path: full, source: "cache" };
  }
  throw notFound(name);
}

/**
 * The command `run`, `probe` and the catalog use: the same order as `resolveBinaries` for one executable, but a
 * missing executable yields its bare name, so the failure stays the spawn error (`BinaryNotFoundError`) at the
 * point of use instead of a second error type before it.
 */
export function resolveBinary(name: "ffmpeg" | "ffprobe", options: ResolveOptions = {}): string {
  try {
    return findBinary(name, options).path;
  } catch (error) {
    if (error instanceof BinaryNotFoundError) return name;
    throw error;
  }
}

/** The `doctor` result: the same keys as the Python package's `doctor` command and MCP tool. */
export type DoctorReport =
  | { ok: true; ffmpeg: string; ffprobe: string; source: BinarySource; license: null }
  | { ok: false; error: string };

/** Reports where the binaries were found, or why they were not. Never throws for a missing binary. */
export function doctor(options: ResolveOptions = {}): DoctorReport {
  try {
    return { ok: true, ...resolveBinaries(options) };
  } catch (error) {
    if (error instanceof BinaryNotFoundError) return { ok: false, error: error.message };
    throw error;
  }
}
