/**
 * Unit tests for safe-content.ts (#127): URL protocol validation and
 * finite-number telemetry validation.
 */
import { describe, it, expect } from "vitest";
import { safeUrl, finiteNumber } from "./safe-content";

describe("safeUrl (#127)", () => {
  it("accepts http, https and relative Home Assistant paths", () => {
    expect(safeUrl("https://example.com/incident/1")).toBe("https://example.com/incident/1");
    expect(safeUrl("http://example.com/a")).toBe("http://example.com/a");
    expect(safeUrl("/local/incident.png")).toBe("/local/incident.png");
    expect(safeUrl("/api/camera_proxy/camera.front?token=abc")).toBe("/api/camera_proxy/camera.front?token=abc");
  });

  it("rejects javascript:, data: and other non-web protocols", () => {
    expect(safeUrl("javascript:alert(1)")).toBeUndefined();
    expect(safeUrl("JaVaScRiPt:alert(1)")).toBeUndefined();
    expect(safeUrl("data:text/html,<script>x</script>")).toBeUndefined();
    expect(safeUrl("vbscript:msgbox")).toBeUndefined();
    expect(safeUrl("ftp://example.com/x")).toBeUndefined();
  });

  it("rejects protocol-relative and backslash paths", () => {
    expect(safeUrl("//evil.example/x")).toBeUndefined();
    expect(safeUrl("/\\evil.example")).toBeUndefined();
  });

  it("rejects whitespace/control-character tricks and unparseable values", () => {
    expect(safeUrl("java\tscript:alert(1)")).toBeUndefined();
    expect(safeUrl("https://exa mple.com")).toBeUndefined();
    expect(safeUrl("not a url")).toBeUndefined();
    expect(safeUrl("")).toBeUndefined();
    expect(safeUrl("   ")).toBeUndefined();
  });

  it("rejects quotes and backslashes that could break out of a CSS url()", () => {
    expect(safeUrl('/local/a"b.png')).toBeUndefined();
    expect(safeUrl("/local/a'b.png")).toBeUndefined();
    expect(safeUrl("/local/a`b.png")).toBeUndefined();
    expect(safeUrl("/local/a\\b.png")).toBeUndefined();
    expect(safeUrl('/local/x.png") ; background:red')).toBeUndefined();
  });

  it("rejects non-string values", () => {
    expect(safeUrl(undefined)).toBeUndefined();
    expect(safeUrl(null)).toBeUndefined();
    expect(safeUrl(42)).toBeUndefined();
    expect(safeUrl({ href: "https://x" })).toBeUndefined();
  });
});

describe("finiteNumber (#127)", () => {
  it("returns finite numbers, including zero and negatives", () => {
    expect(finiteNumber(0)).toBe(0);
    expect(finiteNumber(-12.5)).toBe(-12.5);
    expect(finiteNumber(87)).toBe(87);
  });

  it("rejects NaN, infinities, numeric strings and non-numbers", () => {
    expect(finiteNumber(NaN)).toBeUndefined();
    expect(finiteNumber(Infinity)).toBeUndefined();
    expect(finiteNumber(-Infinity)).toBeUndefined();
    expect(finiteNumber("12")).toBeUndefined();
    expect(finiteNumber("NaN")).toBeUndefined();
    expect(finiteNumber(null)).toBeUndefined();
    expect(finiteNumber(undefined)).toBeUndefined();
    expect(finiteNumber({})).toBeUndefined();
  });
});
