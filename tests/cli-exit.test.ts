import { describe, expect, it, vi } from "vitest";

import { FFmpegError } from "../src/errors.js";

// Each test sets what the next probe call throws.
const state = vi.hoisted(() => ({ failure: undefined as Error | undefined }));
vi.mock("../src/probe.js", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  probe: vi.fn(async () => {
    throw state.failure;
  }),
}));

const { cli } = await import("../src/cli.js");

function harness() {
  const chunks: string[] = [];
  return { io: { stdin: () => "", out: (t: string) => void chunks.push(t) }, json: () => JSON.parse(chunks.join("")) as Record<string, unknown> };
}

describe("cli exit code on failure", () => {
  it("is not 0 when ffprobe exited 0 but its output was refused", async () => {
    state.failure = new FFmpegError("ffprobe returned output that is not a probe result", { argv: ["ffprobe"], exitCode: 0 });
    const h = harness();
    expect(await cli(["probe", "a.mp4"], h.io)).toBe(1);
    expect(h.json()).toMatchObject({ ok: false, returncode: 0 });
  });
  it("is 1 when the process was stopped without an exit code", async () => {
    state.failure = new FFmpegError("ffprobe timed out", { argv: ["ffprobe"], signal: "SIGKILL" });
    const h = harness();
    expect(await cli(["probe", "a.mp4"], h.io)).toBe(1);
    expect(h.json()).toMatchObject({ ok: false, returncode: null });
  });
  it("passes ffmpeg's own non-zero exit code through", async () => {
    state.failure = new FFmpegError("ffprobe failed (exit 3)", { argv: ["ffprobe"], exitCode: 3 });
    const h = harness();
    expect(await cli(["probe", "a.mp4"], h.io)).toBe(3);
    expect(h.json()).toMatchObject({ ok: false, returncode: 3 });
  });
});
