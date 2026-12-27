/** WCAG relative luminance of a #rrggbb colour. */
function relativeLuminance(hex: string): number {
  const [red, green, blue] = [1, 3, 5].map((start) => {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

const resolved = new Map<string, string | undefined>();

/**
 * A configured colour as #rrggbb. A name or rgb() goes through a canvas, because the
 * level symbol must stay readable on it (#340); undefined when it is not an opaque colour.
 */
function toHex(value: string): string | undefined {
  const hex = value.replace(/^#(.)(.)(.)$/, "#$1$1$2$2$3$3");
  if (/^#[0-9a-f]{6}$/i.test(hex)) return hex;
  if (!resolved.has(value)) {
    const context = document.createElement("canvas").getContext?.("2d");
    if (!context || !CSS.supports?.("color", value)) return undefined;
    context.fillStyle = value;
    resolved.set(value, /^#[0-9a-f]{6}$/i.test(context.fillStyle) ? context.fillStyle : undefined);
  }
  return resolved.get(value);
}

/**
 * White or the given dark colour, whichever has the higher WCAG contrast on the
 * fill (#336). A fill that is not an opaque colour keeps white.
 */
export function readableOn(fill: string, dark: string): string {
  const hex = toHex(fill);
  if (!hex) return "#ffffff";
  const luminance = relativeLuminance(hex);
  const lightContrast = 1.05 / (luminance + 0.05);
  const darkContrast = (luminance + 0.05) / (relativeLuminance(dark) + 0.05);
  return lightContrast >= darkContrast ? "#ffffff" : dark;
}
