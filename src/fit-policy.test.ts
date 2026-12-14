import { describe, expect, it } from "vitest";
import { participatesInLocalFit } from "./fit-policy";

describe("opt-in camera policy (#94)", () => {
  it("excludes only explicitly configured exact event types", () => {
    const config = { fit_excluded_event_types: ["Heat"] };
    expect(participatesInLocalFit({ event_type: "Heat" }, config)).toBe(false);
    for (const event_type of ["Extreme Heat", "Heatwave", "heat", "Bushfire", "Unknown", undefined]) {
      expect(participatesInLocalFit({ event_type, severity: "extreme", headline: "Heat" }, config)).toBe(true);
    }
  });
  it("preserves default fit and unknown types", () => {
    expect(participatesInLocalFit({ event_type: "Heat" }, {})).toBe(true);
    expect(participatesInLocalFit({}, { fit_excluded_event_types: ["Heat"] })).toBe(true);
    expect(participatesInLocalFit({ event_type: "Heat" }, { fit_excluded_event_types: [] })).toBe(true);
  });
});
