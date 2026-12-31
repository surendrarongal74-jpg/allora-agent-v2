import { describe, expect, it } from "vitest";
import { companionColors } from "./companion-palette";

describe("mobile companion palette", () => {
  it("keeps the light surfaces warm and readable", () => {
    const colors = companionColors("light");
    expect(colors.canvas).toBe("#F6F8F5");
    expect(colors.surface).toBe("#FFFFFF");
    expect(colors.orange).toBe("#F47735");
  });

  it("provides a distinct dark surface set", () => {
    const colors = companionColors("dark");
    expect(colors.canvas).toBe("#101B1A");
    expect(colors.surface).toBe("#172523");
    expect(colors.ink).toBe("#F1F6F2");
  });
});
