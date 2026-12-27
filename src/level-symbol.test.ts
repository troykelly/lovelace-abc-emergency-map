import { describe, expect, it } from "vitest";
import { createLevelSymbol, symbolLevel, symbolPath } from "./level-symbol";

const LEVELS = ["extreme", "severe", "moderate", "minor", "unknown"];

/** Width of the first shape of a path: its first point, then absolute L, H and implicit points. */
function plateWidth(path: string): number {
  const numbers = path.split("Z")[0].match(/[\d.]+/g)!.map(Number);
  const xs = path.includes("H") && path.indexOf("H") < path.indexOf("Z")
    ? [numbers[0], numbers[2], numbers[4]]
    : numbers.filter((_, index) => index % 2 === 0);
  return Math.max(...xs) - Math.min(...xs);
}

describe("level symbols (#340)", () => {
  it.each(["pin", "small"] as const)("has a different %s drawing for every level", (drawing) => {
    expect(new Set(LEVELS.map((level) => symbolPath(level, drawing))).size).toBe(LEVELS.length);
  });

  it("shows the order of urgency by size: triangle, then a clearly smaller diamond", () => {
    const share = (level: string) => plateWidth(symbolPath(level, "pin")) / 40;
    expect(share("extreme")).toBeGreaterThanOrEqual(0.74);
    expect(share("extreme")).toBeLessThanOrEqual(0.78);
    expect(share("severe")).toBeGreaterThanOrEqual(0.6);
    expect(share("severe")).toBeLessThanOrEqual(0.65);
  });

  it("leaves the inner mark out of the small triangle and diamond", () => {
    for (const level of ["extreme", "severe"]) {
      expect(symbolPath(level, "pin").match(/M/g)!.length).toBe(3);
      expect(symbolPath(level, "small").match(/M/g)!.length).toBe(1);
    }
  });

  it.each(["", "critical", "toString", "__proto__"])("treats an unrecognised level %j as unknown", (level) => {
    expect(symbolLevel(level)).toBe("unknown");
  });

  it("is decorative and takes the text colour", () => {
    const svg = createLevelSymbol("severe", 14);
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.dataset.level).toBe("severe");
    expect(svg.querySelector("path")!.getAttribute("fill")).toBe("currentColor");
  });
});
