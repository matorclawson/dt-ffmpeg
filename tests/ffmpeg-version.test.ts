import { describe, expect, it } from "vitest";

import { PINNED_TOKEN, versionToken } from "./helpers/ffmpeg-version.js";

describe("the pinned ffmpeg version", () => {
  it("accepts 8.1.2 as both gate builds name it", () => {
    expect(versionToken("ffmpeg version n8.1.2 Copyright (c) 2000-2026")).toMatch(PINNED_TOKEN);
    expect(versionToken("ffmpeg version 8.1.2-tas Copyright (c) 2000-2026")).toMatch(PINNED_TOKEN);
  });
  it("refuses every other version", () => {
    for (const token of ["n8.1.1", "8.1.20", "n8.1.3", "8.1", "9.1", "n8.1.2x", "N-12345-g0abc", ""]) {
      expect(token).not.toMatch(PINNED_TOKEN);
    }
    expect(versionToken("not ffmpeg")).toBe("");
  });
});
