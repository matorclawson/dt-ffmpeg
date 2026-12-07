import { describe, expect, it } from "vitest";

import { input } from "../src/fluent.js";
import { cli } from "../src/cli.js";

function harness(stdin = "") {
  const chunks: string[] = [];
  return { io: { stdin: () => stdin, out: (t: string) => void chunks.push(t) }, text: () => chunks.join("") };
}

describe("cli", () => {
  it("compiles a graph from stdin to an argv", async () => {
    const graph = input("a.mp4").output("o.mp4").overwrite("always").build();
    const h = harness(JSON.stringify(graph));
    expect(await cli(["compile", "-"], h.io)).toBe(0);
    const { argv } = JSON.parse(h.text()) as { argv: string[] };
    expect(argv[0]).toBe("ffmpeg");
    expect(argv).toContain("a.mp4");
    expect(argv).toContain("o.mp4");
  });
  it("compile --cmd replaces the command", async () => {
    const h = harness(JSON.stringify(input("a.mp4").output("o.mp4").build()));
    expect(await cli(["compile", "--cmd", "/x/ffmpeg"], h.io)).toBe(0);
    expect((JSON.parse(h.text()) as { argv: string[] }).argv[0]).toBe("/x/ffmpeg");
  });
  it("lists the recipes", async () => {
    const h = harness();
    expect(await cli(["catalog", "recipes"], h.io)).toBe(0);
    expect(JSON.parse(h.text())).toContain("clip");
  });
  it("reports a bad recipe argument as JSON with exit 2", async () => {
    const h = harness();
    expect(await cli(["recipe", "clip", "oops"], h.io)).toBe(2);
    expect((JSON.parse(h.text()) as { ok: boolean }).ok).toBe(false);
  });
  it("refuses a filename ffmpeg would read as an option, before running anything", async () => {
    const h = harness();
    expect(await cli(["recipe", "convert", "src=-evil.mp4", "dst=o.mp4"], h.io)).toBe(2);
    expect((JSON.parse(h.text()) as { ok: boolean }).ok).toBe(false);
  });
  it("prints usage for no command and exits 2 for an unknown one", async () => {
    const a = harness();
    expect(await cli([], a.io)).toBe(0);
    expect(a.text()).toContain("usage: dt-ffmpeg");
    const b = harness();
    expect(await cli(["nope"], b.io)).toBe(2);
  });
  it("version reports the package version", async () => {
    const h = harness();
    expect(await cli(["version"], h.io)).toBe(0);
    expect((JSON.parse(h.text()) as Record<string, string>)["dt-ffmpeg"]).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
