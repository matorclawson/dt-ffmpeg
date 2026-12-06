import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { LoudnessJobError, loudnessBoost, type LoudnessReport } from "../src/index.js";

const json = (o: Record<string, string>): string => `{\n${Object.entries(o).map(([k, v]) => `\t"${k}" : "${v}"`).join(",\n")}\n}\n`;

const dir = mkdtempSync(join(tmpdir(), "dtff-boost-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const stub = join(dir, "stub.mjs");
const cfg = join(dir, "cfg.json");
writeFileSync(
  stub,
  `import { readFileSync, writeFileSync } from "node:fs";
const a = process.argv.slice(2);
if (a[0] === "-version") { process.stdout.write("ffmpeg version n8.1.2 Copyright\\n"); process.exit(0); }
const c = JSON.parse(readFileSync(${JSON.stringify(cfg)}, "utf8"));
const apply = a.join(" ").includes("measured_I");
if (apply) {
  const out = a.filter((x) => x !== "-y").at(-1);
  writeFileSync(out, "encoded");
  process.stderr.write(c.apply);
} else if (a.includes("-f") && a.at(-2) === "null" || a.join(" ").includes("print_format=json")) {
  const isTmp = a.some((x) => x.includes(".tmp-"));
  process.stderr.write(isTmp ? c.verify : c.pass1);
}
`,
);

const pass1 = json({ input_i: "-20.22", input_tp: "-2.76", input_lra: "4.20", input_thresh: "-30.71", target_offset: "0.05" });
const apply = json({ output_i: "-16.0", output_tp: "-1.3", output_lra: "4.0", output_thresh: "-26", normalization_type: "dynamic", target_offset: "0.05" });
const verifyOk = json({ input_i: "-16.02", input_tp: "-1.28", input_lra: "4.00", input_thresh: "-26", target_offset: "0.0" });

const cmd = [process.execPath, stub];
let work: string;
let n = 0;
beforeEach(() => {
  work = join(dir, `job${++n}`);
  writeFileSync(cfg, JSON.stringify({ pass1, apply, verify: verifyOk }));
  rmSync(work, { recursive: true, force: true });
  // make the directory and an input file
  writeFileSync(join(dir, `in${n}.wav`), "pcm");
});
const src = (): string => join(dir, `in${n}.wav`);

describe("loudnessBoost (stub ffmpeg)", () => {
  it("passes, renames the output into place and writes the full report", async () => {
    const dst = join(dir, `out${n}.m4a`);
    const reportPath = join(dir, `report${n}.json`);
    const report = await loudnessBoost(src(), dst, { cmd, reportPath });
    expect(report.passed).toBe(true);
    expect(report.normalizationType).toBe("dynamic");
    expect(report.before).toEqual({ integrated: -20.22, truePeak: -2.76, lra: 4.2, threshold: -30.71 });
    expect(report.after?.integrated).toBe(-16.02);
    expect(report.appliedOffsetDb).toBe(0.05);
    expect(report.lraDrop).toBeCloseTo(0.2);
    expect(report.ffmpeg).toBe("n8.1.2");
    expect(report.output.sizeBytes).toBe(7);
    expect(readFileSync(dst, "utf8")).toBe("encoded");
    expect(JSON.parse(readFileSync(reportPath, "utf8")) as LoudnessReport).toEqual(report);
    expect(readdirSync(dir).filter((f) => f.includes(".tmp-"))).toEqual([]);
    expect(readFileSync(src(), "utf8")).toBe("pcm");
  });

  it("fails the integrated check, leaves no output or temp file and still writes the report", async () => {
    writeFileSync(cfg, JSON.stringify({ pass1, apply, verify: verifyOk.replace("-16.02", "-17.1") }));
    const dst = join(dir, `out${n}.m4a`);
    const reportPath = join(dir, `report${n}.json`);
    const error = await loudnessBoost(src(), dst, { cmd, reportPath }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LoudnessJobError);
    const failed = (error as LoudnessJobError).report;
    expect(failed.passed).toBe(false);
    expect(failed.failedAt).toBe("verify");
    expect(failed.failure?.check).toBe("integrated");
    expect(failed.failure?.values["afterIntegrated"]).toBe(-17.1);
    expect(failed.after?.integrated).toBe(-17.1);
    expect(existsSync(dst)).toBe(false);
    expect(readdirSync(dir).filter((f) => f.includes(".tmp-"))).toEqual([]);
    expect(JSON.parse(readFileSync(reportPath, "utf8")).failedAt).toBe("verify");
  });

  it("fails the true-peak and range checks", async () => {
    writeFileSync(cfg, JSON.stringify({ pass1, apply, verify: verifyOk.replace("-1.28", "-0.8") }));
    await expect(loudnessBoost(src(), join(dir, `o${n}.m4a`), { cmd })).rejects.toMatchObject({ check: "truePeak" });
    writeFileSync(cfg, JSON.stringify({ pass1, apply, verify: verifyOk.replace('"4.00"', '"1.00"') }));
    await expect(loudnessBoost(src(), join(dir, `p${n}.m4a`), { cmd })).rejects.toMatchObject({ check: "lraDrop" });
  });

  it("reports a pass 1 parse failure with before null and the field named", async () => {
    writeFileSync(cfg, JSON.stringify({ pass1: pass1.replace("-20.22", "-inf"), apply, verify: verifyOk }));
    const error = (await loudnessBoost(src(), join(dir, `o${n}.m4a`), { cmd }).catch((e: unknown) => e)) as LoudnessJobError;
    expect(error.report.failedAt).toBe("pass1");
    expect(error.report.failure).toMatchObject({ check: "parse", field: "input_i" });
    expect(error.report.before).toBeNull();
    expect(error.report.appliedOffsetDb).toBeNull();
  });

  it("refuses when the output is the input, as a preflight failure", async () => {
    const error = (await loudnessBoost(src(), src(), { cmd }).catch((e: unknown) => e)) as LoudnessJobError;
    expect(error.report.failedAt).toBe("preflight");
    expect(error.report.failure).toMatchObject({ check: "sameFile", field: null, values: {} });
    expect(readFileSync(src(), "utf8")).toBe("pcm");
  });

  it("reports an unreadable input and an unfindable ffmpeg as preflight failures", async () => {
    const missing = await loudnessBoost(join(dir, "nope.wav"), join(dir, "x.m4a"), { cmd }).catch((e: unknown) => e);
    expect((missing as LoudnessJobError).report.failure?.check).toBe("inputRead");
    const noBin = await loudnessBoost(src(), join(dir, `y${n}.m4a`), { cmd: join(dir, "no-such-ffmpeg") }).catch((e: unknown) => e);
    expect((noBin as LoudnessJobError).report.failure?.check).toBe("ffmpegDetect");
  });

  it("refuses a report path that is the input or the output and writes no report", async () => {
    const dst = join(dir, `out${n}.m4a`);
    await expect(loudnessBoost(src(), dst, { cmd, reportPath: src() })).rejects.toMatchObject({ check: "sameFile" });
    await expect(loudnessBoost(src(), dst, { cmd, reportPath: dst })).rejects.toMatchObject({ check: "sameFile" });
    expect(readFileSync(src(), "utf8")).toBe("pcm");
    expect(existsSync(dst)).toBe(false);
  });
});
