import { chmodSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { beforeEach, describe, expect, it } from "vitest";

import { BinaryNotFoundError, cacheDir, doctor, resolveBinaries, resolveBinary } from "../src/index.js";

let root: string;

function exe(dir: string, name: string, mode = 0o755): string {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, name);
  writeFileSync(path, "#!/bin/sh\n");
  chmodSync(path, mode);
  return path;
}

function options(env: NodeJS.ProcessEnv) {
  return { env, platform: "linux" as const, home: join(root, "home") };
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "dt-ffmpeg-bins-"));
});

describe("cacheDir", () => {
  it("uses XDG_CACHE_HOME, then LOCALAPPDATA on Windows, then ~/.cache", () => {
    expect(cacheDir({ env: { XDG_CACHE_HOME: "/x" }, platform: "linux", home: "/h" })).toBe("/x/dt-ffmpeg");
    expect(cacheDir({ env: { LOCALAPPDATA: "/l" }, platform: "win32", home: "/h" })).toBe("/l/dt-ffmpeg");
    expect(cacheDir({ env: {}, platform: "win32", home: "/h" })).toBe("/h/AppData/Local/dt-ffmpeg");
    expect(cacheDir({ env: {}, platform: "linux", home: "/h" })).toBe("/h/.cache/dt-ffmpeg");
  });

  it("does not create the directory, also when resolving fails", () => {
    const home = join(root, "home");
    mkdirSync(home);
    const dir = cacheDir({ env: {}, platform: "linux", home });
    expect(() => resolveBinaries({ env: { PATH: "" }, platform: "linux", home })).toThrow(BinaryNotFoundError);
    expect(existsSync(dir)).toBe(false);
  });
});

describe("resolveBinaries", () => {
  it("prefers the variables", () => {
    const ffmpeg = exe(join(root, "a"), "ffmpeg");
    const ffprobe = exe(join(root, "a"), "ffprobe");
    exe(join(root, "bin"), "ffmpeg");
    exe(join(root, "bin"), "ffprobe");
    const info = resolveBinaries(
      options({ FFMPEG_BINARY: ffmpeg, FFPROBE_BINARY: ffprobe, PATH: join(root, "bin") }),
    );
    expect(info).toEqual({ ffmpeg, ffprobe, source: "env", license: null });
  });

  it("finds both on PATH, in PATH order", () => {
    const first = exe(join(root, "one"), "ffmpeg");
    const probe = exe(join(root, "one"), "ffprobe");
    exe(join(root, "two"), "ffmpeg");
    const info = resolveBinaries(options({ PATH: `${join(root, "one")}:${join(root, "two")}` }));
    expect(info).toEqual({ ffmpeg: first, ffprobe: probe, source: "path", license: null });
  });

  it("takes one from a variable and the other from PATH, and reports env", () => {
    const ffmpeg = exe(join(root, "a"), "ffmpeg");
    const probe = exe(join(root, "bin"), "ffprobe");
    const info = resolveBinaries(options({ FFMPEG_BINARY: ffmpeg, PATH: join(root, "bin") }));
    expect(info).toMatchObject({ ffmpeg, ffprobe: probe, source: "env" });
  });

  it("ignores a variable that names a missing file or a directory", () => {
    const ffmpeg = exe(join(root, "bin"), "ffmpeg");
    exe(join(root, "bin"), "ffprobe");
    const info = resolveBinaries(
      options({ FFMPEG_BINARY: join(root, "nope"), FFPROBE_BINARY: root, PATH: join(root, "bin") }),
    );
    expect(info).toMatchObject({ ffmpeg, source: "path" });
  });

  it("ignores a file without the executable bit", () => {
    exe(join(root, "bin"), "ffmpeg", 0o644);
    exe(join(root, "bin"), "ffprobe");
    expect(() => resolveBinaries(options({ PATH: join(root, "bin") }))).toThrow(BinaryNotFoundError);
  });

  it("falls back to the cache directory and reports cache", () => {
    const cache = join(root, "cache");
    const ffmpeg = exe(join(cache, "dt-ffmpeg"), "ffmpeg");
    const ffprobe = exe(join(cache, "dt-ffmpeg"), "ffprobe");
    const info = resolveBinaries(options({ XDG_CACHE_HOME: cache, PATH: "" }));
    expect(info).toEqual({ ffmpeg, ffprobe, source: "cache", license: null });
  });

  it("names ffprobe when only ffmpeg exists (Python returned ffmpeg for ffprobe)", () => {
    exe(join(root, "bin"), "ffmpeg");
    const run = () => resolveBinaries(options({ PATH: join(root, "bin") }));
    expect(run).toThrow(BinaryNotFoundError);
    expect(run).toThrow(/^ffprobe not found.*FFPROBE_BINARY/);
  });

  it("names ffmpeg first when both are missing, and carries it in argv", () => {
    try {
      resolveBinaries(options({ PATH: "", XDG_CACHE_HOME: join(root, "empty") }));
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(BinaryNotFoundError);
      expect((error as BinaryNotFoundError).argv).toEqual(["ffmpeg"]);
      expect((error as Error).message).toMatch(/^ffmpeg not found/);
    }
  });

  it("ignores empty PATH entries", () => {
    exe(root, "ffmpeg");
    exe(root, "ffprobe");
    expect(() => resolveBinaries({ env: { PATH: ":" }, platform: "linux", home: join(root, "h") })).toThrow(
      BinaryNotFoundError,
    );
  });

  it("looks for .exe names on Windows", () => {
    const dir = join(root, "win");
    const ffmpeg = exe(dir, "ffmpeg.exe");
    const ffprobe = exe(dir, "ffprobe.exe");
    const info = resolveBinaries({ env: { PATH: dir }, platform: "win32", home: join(root, "h") });
    expect(info).toMatchObject({ ffmpeg, ffprobe, source: "path" });
  });
});

describe("doctor", () => {
  it("has the Python keys when binaries are found", () => {
    const ffmpeg = exe(join(root, "bin"), "ffmpeg");
    const ffprobe = exe(join(root, "bin"), "ffprobe");
    const report = doctor(options({ PATH: join(root, "bin") }));
    expect(report).toEqual({ ok: true, ffmpeg, ffprobe, source: "path", license: null });
    expect(Object.keys(report).sort()).toEqual(["ffmpeg", "ffprobe", "license", "ok", "source"]);
  });

  it("returns ok false with an error string instead of throwing", () => {
    const report = doctor(options({ PATH: "", XDG_CACHE_HOME: join(root, "empty") }));
    expect(report).toEqual({ ok: false, error: expect.stringMatching(/^ffmpeg not found/) });
  });
});

describe("resolveBinary", () => {
  it("returns the variable, then PATH, then the bare name when the executable is missing", () => {
    const home = join(root, "home");
    const viaVariable = exe(join(root, "v"), "ffmpeg");
    expect(resolveBinary("ffmpeg", { ...options({ FFMPEG_BINARY: viaVariable, PATH: "" }), home })).toBe(viaVariable);
    const viaPath = exe(join(root, "bin"), "ffprobe");
    expect(resolveBinary("ffprobe", { ...options({ PATH: join(root, "bin") }), home })).toBe(viaPath);
    expect(resolveBinary("ffmpeg", { ...options({ PATH: "" }), home })).toBe("ffmpeg");
  });
  it("does not need the other executable to exist", () => {
    const home = join(root, "home");
    const only = exe(join(root, "only"), "ffmpeg");
    expect(resolveBinary("ffmpeg", { ...options({ PATH: join(root, "only") }), home })).toBe(only);
    expect(() => resolveBinaries({ ...options({ PATH: join(root, "only") }), home })).toThrow(BinaryNotFoundError);
  });
});
