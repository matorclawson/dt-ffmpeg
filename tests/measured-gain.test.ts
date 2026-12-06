import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { LoudnessJobError, MEASURED_GAIN_DEFAULTS, measuredGain, planGain } from "../src/index.js";

const d = MEASURED_GAIN_DEFAULTS;

describe("planGain", () => {
  it("quiet input: the target gain, nothing limiting", () => {
    expect(planGain({ integrated: -26, truePeak: -12 }, d)).toMatchObject({ gainDb: 10, limitedBy: "none", shortfallLu: 0, refused: false });
  });

  it("already above the target: a negative gain, still constant", () => {
    expect(planGain({ integrated: -12, truePeak: -3 }, d)).toMatchObject({ gainDb: -4, limitedBy: "none", refused: false });
  });

  it("peak-limited between the floor and the target: accepted with the shortfall", () => {
    const plan = planGain({ integrated: -20, truePeak: -4 }, d);
    expect(plan.limitedBy).toBe("peak");
    expect(plan.gainDb).toBeCloseTo(2.5);
    expect(plan.expectedIntegrated).toBeCloseTo(-17.5);
    expect(plan.shortfallLu).toBeCloseTo(1.5);
    expect(plan.refused).toBe(false);
  });

  it("peak-limited below the floor: refused, with the gain the target would need", () => {
    const plan = planGain({ integrated: -20.22, truePeak: -2.76 }, d);
    expect(plan.limitedBy).toBe("peak");
    expect(plan.refused).toBe(true);
    expect(plan.neededGainDb).toBeCloseTo(4.22);
  });

  it("the 30 dB clamp is treated like the peak cap, above and below the floor", () => {
    const custom = { ...d, integrated: -10, maxGainDb: 5 };
    expect(planGain({ integrated: -20, truePeak: -40 }, custom)).toMatchObject({ gainDb: 5, limitedBy: "clamp", refused: false, shortfallLu: 5 });
    expect(planGain({ integrated: -30, truePeak: -40 }, custom)).toMatchObject({ gainDb: 5, limitedBy: "clamp", refused: true });
    expect(planGain({ integrated: -70, truePeak: -80 }, d)).toMatchObject({ gainDb: 30, limitedBy: "clamp", refused: true });
  });
});

const block = (i: string, tp: string): string =>
  `{\n\t"input_i" : "${i}",\n\t"input_tp" : "${tp}",\n\t"input_lra" : "4.00",\n\t"input_thresh" : "-30",\n\t"target_offset" : "0.0"\n}\n`;

describe("measuredGain (stub ffmpeg)", () => {
  const dir = mkdtempSync(join(tmpdir(), "dtff-mg-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const stub = join(dir, "stub.mjs");
  const cfg = join(dir, "cfg.json");
  const argvLog = join(dir, "argv.json");
  writeFileSync(
    stub,
    `import { readFileSync, writeFileSync } from "node:fs";
const a = process.argv.slice(2);
if (a[0] === "-version") { process.stdout.write("ffmpeg version n8.1.2 x\\n"); process.exit(0); }
const c = JSON.parse(readFileSync(${JSON.stringify(cfg)}, "utf8"));
if (a.join(" ").includes("volume=")) {
  writeFileSync(${JSON.stringify(argvLog)}, JSON.stringify(a));
  writeFileSync(a.filter((x) => x !== "-y").at(-1), "encoded");
} else {
  process.stderr.write(a.some((x) => x.includes(".tmp-")) ? c.verify : c.pass1);
}
`,
  );
  const cmd = [process.execPath, stub];
  let n = 0;
  beforeEach(() => {
    n++;
    writeFileSync(join(dir, `in${n}.wav`), "pcm");
  });
  const src = (): string => join(dir, `in${n}.wav`);
  const setup = (pass1: string, verify: string): void => writeFileSync(cfg, JSON.stringify({ pass1, verify }));

  it("snapshot: one volume filter, no loudnorm in the apply step; report says constant", async () => {
    setup(block("-26.0", "-12.0"), block("-16.1", "-2.1"));
    const dst = join(dir, `o${n}.m4a`);
    const report = await measuredGain(src(), dst, { cmd, span: { startS: 5.5, endS: 1198 } });
    expect(report).toMatchObject({ mode: "constant", gainDb: 10, limitedBy: "none", passed: true });
    expect(report.shortfallLu).toBeCloseTo(0.1);
    expect(JSON.parse(readFileSync(argvLog, "utf8"))).toEqual([
      "-ss", "5.5", "-to", "1198", "-i", src(),
      "-filter_complex", "[0:a]volume=10dB[s0]",
      "-map", "[s0]",
      "-ar", "48000", "-b:a", "160k", "-c:a", "aac", "-movflags", "+faststart",
      expect.stringContaining(".tmp-"), "-y",
    ]);
    expect(readFileSync(dst, "utf8")).toBe("encoded");
  });

  it("accepts a peak-capped result above the floor and records the shortfall", async () => {
    setup(block("-20.0", "-4.0"), block("-17.5", "-1.6"));
    const report = await measuredGain(src(), join(dir, `o${n}.m4a`), { cmd });
    expect(report).toMatchObject({ passed: true, limitedBy: "peak" });
    expect(report.shortfallLu).toBeCloseTo(1.5);
  });

  it("refuses below the floor with the numbers, no output, no temp file, a report", async () => {
    setup(block("-20.22", "-2.76"), block("-16", "-1"));
    const dst = join(dir, `o${n}.m4a`);
    const reportPath = join(dir, `r${n}.json`);
    const error = (await measuredGain(src(), dst, { cmd, reportPath }).catch((e: unknown) => e)) as LoudnessJobError;
    expect(error).toBeInstanceOf(LoudnessJobError);
    expect(error.check).toBe("floor");
    expect(error.values["neededGainDb"]).toBeCloseTo(4.22);
    expect(existsSync(dst)).toBe(false);
    expect(readdirSync(dir).filter((f) => f.includes(".tmp-"))).toEqual([]);
    expect(JSON.parse(readFileSync(reportPath, "utf8"))).toMatchObject({ passed: false, failedAt: "pass1", failure: { check: "floor" } });
  });

  it("fails the verify step when the output peak is above the ceiling", async () => {
    setup(block("-26.0", "-12.0"), block("-16.0", "-0.5"));
    await expect(measuredGain(src(), join(dir, `o${n}.m4a`), { cmd })).rejects.toMatchObject({ check: "truePeak", failedAt: "verify" });
    expect(existsSync(join(dir, `o${n}.m4a`))).toBe(false);
  });

  it("fails the verify step when the output is not where the constant gain should land it", async () => {
    setup(block("-26.0", "-12.0"), block("-17.2", "-3"));
    await expect(measuredGain(src(), join(dir, `o${n}.m4a`), { cmd })).rejects.toMatchObject({ check: "integrated" });
  });
});
