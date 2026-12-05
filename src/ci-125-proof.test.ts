import { describe, it, expect } from "vitest";

describe("ci-125 proof", () => {
  it("deliberately broken assertion", () => {
    expect(1 + 1).toBe(3);
  });
});
