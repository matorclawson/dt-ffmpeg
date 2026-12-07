import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { cli } from "../src/cli.js";
import { input } from "../src/fluent.js";
import { run } from "../src/run.js";

/** The CLI against the pinned ffmpeg 8.1.2. Runs only when DT_FFMPEG_INTEGRATION=1 (the ENG-UK gate). */
const enabled = process.env["DT_FFMPEG_INTEGRATION"] === "1";

describe.skipIf(!enabled)("cli against ffmpeg 8.1.2", () => {
  const dir = mkdtempSync(join(tmpdir(), "dtff-cli-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  async function call(args: string[], stdin = ""): Promise<{ code: number; text: string }> {
    const chunks: string[] = [];
    const code = await cli(args, { stdin: () => stdin, out: (t) => void chunks.push(t) });
    return { code, text: chunks.join("") };
  }

  it("doctor finds both binaries", { timeout: 60_000 }, async () => {
    const { code, text } = await call(["doctor"]);
    expect(code).toBe(0);
    expect((JSON.parse(text) as { ok: boolean }).ok).toBe(true);
  });

  it("probes, converts by recipe and runs a graph", { timeout: 120_000 }, async () => {
    const src = join(dir, "tone.wav");
    await run(input("sine=frequency=440:sample_rate=48000", { f: "lavfi", t: 1 }).audio.output(src, { "c:a": "pcm_s16le" }).overwrite("always").build());

    const probed = await call(["probe", src]);
    expect(probed.code).toBe(0);
    expect((JSON.parse(probed.text) as { streams: unknown[] }).streams).toHaveLength(1);

    const converted = join(dir, "tone.flac");
    const recipe = await call(["recipe", "convert", `src=${src}`, `dst=${converted}`]);
    expect(recipe.code).toBe(0);
    expect(existsSync(converted)).toBe(true);

    const graph = JSON.stringify(input(src).output(join(dir, "again.wav")).overwrite("always").build());
    const ran = await call(["run", "-"], graph);
    expect(ran.code).toBe(0);
    expect(existsSync(join(dir, "again.wav"))).toBe(true);
  });

  it("lists filters and codecs and prints filter help from the real ffmpeg", { timeout: 60_000 }, async () => {
    const filters = JSON.parse((await call(["catalog", "filters"])).text) as { name: string }[];
    expect(filters.some((f) => f.name === "volume")).toBe(true);
    expect(filters.some((f) => f.name === "loudnorm")).toBe(true);
    const codecs = JSON.parse((await call(["catalog", "codecs"])).text) as { name: string; encoding: boolean }[];
    expect(codecs.some((c) => c.name === "aac" && c.encoding)).toBe(true);
    const help = await call(["filter-help", "volume"]);
    expect(help.code).toBe(0);
    expect(help.text).toContain("volume");
  });

  it("reports an ffmpeg failure as JSON with its exit code", { timeout: 60_000 }, async () => {
    const result = await call(["recipe", "convert", `src=${join(dir, "missing.wav")}`, `dst=${join(dir, "x.flac")}`]);
    expect(result.code).not.toBe(0);
    expect((JSON.parse(result.text) as { ok: boolean }).ok).toBe(false);
  });
});
