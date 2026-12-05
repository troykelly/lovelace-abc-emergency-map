/**
 * Safe content helpers for popup and marker DOM (#127).
 *
 * Untrusted labels are written with textContent; links and images are only
 * accepted when their URL uses an allowed protocol; telemetry is only shown when
 * it is a finite number. Invalid values are omitted, never escaped into markup.
 */

/**
 * Returns a URL safe to use as a link href or image src, or undefined.
 *
 * Allowed: absolute http:/https: URLs and relative Home Assistant paths that
 * start with a single "/" (for example /local/x.png or /api/camera_proxy/...).
 * Rejected: javascript:, data:, vbscript:, protocol-relative "//host" URLs,
 * backslash tricks, control characters, and anything unparseable.
 *
 * @param value - Untrusted URL value from entity attributes
 * @returns The trimmed URL, or undefined when it is not allowed
 */
export function safeUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const url = value.trim();
  if (!url) return undefined;
  // Reject control characters, whitespace, quotes and backslashes: none are
  // needed for an allowed URL, and they are the usual escape-breakout characters.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\s"'`\\]/.test(url)) return undefined;

  // Relative Home Assistant path: a single leading slash, not "//host".
  if (url.startsWith("/")) {
    if (url.startsWith("//") || url.includes("\\")) return undefined;
    return url;
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
  return url;
}

/**
 * Returns the value when it is a finite number, otherwise undefined.
 * Strings such as "12" or "NaN" are rejected: telemetry must already be numeric.
 */
export function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/**
 * Creates an element with optional class and text. Text is always set with
 * textContent, so markup in untrusted values is displayed as plain text.
 */
export function createElement<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}
