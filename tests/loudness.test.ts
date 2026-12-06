import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import {
  LoudnessError,
  loudnorm,
  input,
  measureLoudness,
  parseApplied,
  parseMeasurement,
} from "../src/index.js";

const pass1 = `[Parsed_loudnorm_0 @ 0x1] \n{\n\t"input_i" : "-20.22",\n\t"input_tp" : "-2.76",\n\t"input_lra" : "4.20",\n\t"input_thresh" : "-30.71",\n\t"output_i" : "-17.0",\n\t"output_tp" : "-1.5",\n\t"output_lra" : "4.0",\n\t"output_thresh" : "-27.0",\n\t"normalization_type" : "dynamic",\n\t"target_offset" : "0.05"\n}\n`;

describe("loudnorm JSON parsing", () => {
  it("coerces quoted numbers and reads the last object among log noise", () => {
    const noisy = `size=N/A time=00:00:01\n{"stale": 1}\n${pass1}`;
    expect(parseMeasurement(noisy)).toEqual({
      integrated: -20.22,
      truePeak: -2.76,
      lra: 4.2,
      threshold: -30.71,
      offset: 0.05,
    });
  });

  it("reads pass 2 and the mode used", () => {
    expect(parseApplied(pass1)).toMatchObject({ integrated: -17, truePeak: -1.5, normalizationType: "dynamic", offset: 0.05 });
  });

  it("names the field when it is -inf, non-numeric or missing", () => {
    const field = (text: string): string | null => {
      try {
        parseMeasurement(text);
      } catch (error) {
        expect(error).toBeInstanceOf(LoudnessError);
        expect((error as LoudnessError).check).toBe("parse");
        return (error as LoudnessError).field;
      }
      throw new Error("expected a throw");
    };
    expect(field(pass1.replace('"-20.22"', '"-inf"'))).toBe("input_i");
    expect(field(pass1.replace('"-2.76"', '"abc"'))).toBe("input_tp");
    expect(field(pass1.replace(/\t"input_thresh".*\n/, ""))).toBe("input_thresh");
    expect(field("no json here")).toBeNull();
    expect(field("{ not json }")).toBeNull();
  });
});

describe("loudnorm node", () => {
  it("writes booleans as true/false and skips undefined", () => {
    const args = loudnorm(input("a.wav").audio, { I: -16, linear: true, offset: undefined })
      .output("o.wav")
      .getArgs();
    expect(args.join(" ")).toContain("loudnorm=I=-16:linear=true");
    expect(args.join(" ")).not.toContain("offset");
  });
});

describe("measureLoudness (stub ffmpeg)", () => {
  const dir = mkdtempSync(join(tmpdir(), "dtff-loud-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const stub = join(dir, "stub.mjs");
  const log = join(dir, "argv.json");
  writeFileSync(
    stub,
    `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)));\nprocess.stderr.write(${JSON.stringify(pass1)});\n`,
  );

  it("snapshot: argv of pass 1 over a span, audio only, to a null output", async () => {
    const result = await measureLoudness("rec.mov", { cmd: [process.execPath, stub], span: { startS: 5.5, endS: 1198 } });
    expect(result.integrated).toBe(-20.22);
    expect(JSON.parse(readFileSync(log, "utf8"))).toEqual([
      "-ss",
      "5.5",
      "-to",
      "1198",
      "-i",
      "rec.mov",
      "-filter_complex",
      "[0:a]loudnorm=I=-16:LRA=11:TP=-1.5:print_format=json[s0]",
      "-map",
      "[s0]",
      "-f",
      "null",
      "-",
      "-y",
    ]);
  });
});
