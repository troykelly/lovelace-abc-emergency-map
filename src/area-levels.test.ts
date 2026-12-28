import { describe, expect, it } from "vitest";
import { areaMeetsViewport } from "./area-levels";

const rect = (left: number, top: number, right: number, bottom: number) => [
  { x: left, y: top },
  { x: right, y: top },
  { x: right, y: bottom },
  { x: left, y: bottom },
];
const viewport = { left: 0, top: 0, right: 10, bottom: 10 };

describe("area meets viewport", () => {
  it("rejects a viewport wholly in a hole or between multipolygon parts", () => {
    expect(
      areaMeetsViewport(
        [[rect(-10, -10, 20, 20), rect(-1, -1, 11, 11)]],
        viewport,
      ),
    ).toBe(false);
    expect(
      areaMeetsViewport(
        [[rect(-10, -5, -1, 15)], [rect(11, -5, 20, 15)]],
        viewport,
      ),
    ).toBe(false);
  });
  it("accepts a tiny island, crossing edges, and an exposed section next to a hole", () => {
    expect(areaMeetsViewport([[rect(2, 2, 2.1, 2.1)]], viewport)).toBe(true);
    expect(areaMeetsViewport([[rect(-8, 4, 12, 5)]], viewport)).toBe(true);
    expect(
      areaMeetsViewport(
        [[rect(-10, -10, 20, 20), rect(-1, -1, 9, 11)]],
        viewport,
      ),
    ).toBe(true);
    expect(areaMeetsViewport([[rect(-10, -10, 20, 20)]], viewport)).toBe(true);
  });
});
