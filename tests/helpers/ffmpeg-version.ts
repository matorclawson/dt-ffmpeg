/**
 * The ffmpeg the integration tests are pinned to. Builds name it differently: the macOS gate build prints
 * `ffmpeg version n8.1.2`, the Linux gate build `ffmpeg version 8.1.2-tas`. Both are 8.1.2; nothing else is.
 */
export const PINNED_TOKEN = /^n?8\.1\.2(?:-[0-9A-Za-z.]+)?$/;

/** The version token from the first line of `ffmpeg -version` (`n8.1.2`, `8.1.2-tas`), or "" when absent. */
export function versionToken(firstLine: string): string {
  return /^ffmpeg version (\S+)/.exec(firstLine)?.[1] ?? "";
}
