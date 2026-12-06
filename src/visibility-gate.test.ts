/**
 * Regression test for #93: the card must not refresh while it is not shown.
 *
 * VisibilityGate defers refresh requests while the card is hidden and reports
 * exactly one catch-up refresh when the card becomes visible again.
 */

import { describe, it, expect } from "vitest";
import { VisibilityGate } from "./visibility-gate";

describe("VisibilityGate (#93)", () => {
  it("runs refresh immediately while visible", () => {
    const gate = new VisibilityGate(true);
    expect(gate.request()).toBe(true);
    expect(gate.request()).toBe(true);
    expect(gate.takePending()).toBe(false);
  });

  it("defers refresh requests while hidden and does not run them", () => {
    const gate = new VisibilityGate(false);
    expect(gate.request()).toBe(false);
    expect(gate.request()).toBe(false);
    expect(gate.takePending()).toBe(true);
  });

  it("reports pending once and then clears it", () => {
    const gate = new VisibilityGate(false);
    gate.request();
    expect(gate.takePending()).toBe(true);
    expect(gate.takePending()).toBe(false);
  });

  it("reports no pending work when nothing was requested while hidden", () => {
    const gate = new VisibilityGate(false);
    expect(gate.takePending()).toBe(false);
  });

  it("stops refreshing when hidden and resumes when visible again", () => {
    const gate = new VisibilityGate(true);
    gate.setVisible(false);
    expect(gate.request()).toBe(false);
    gate.setVisible(true);
    expect(gate.request()).toBe(true);
  });
});
