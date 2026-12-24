/** WCAG relative luminance of a #rrggbb colour. */
function relativeLuminance(hex: string): number {
  const [red, green, blue] = [1, 3, 5].map((start) => {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/**
 * White or the given dark colour, whichever has the higher WCAG contrast on the
 * fill (#336). A fill that is not a hex colour keeps white.
 */
export function readableOn(fill: string, dark: string): string {
  const hex = fill.replace(/^#(.)(.)(.)$/, "#$1$1$2$2$3$3");
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return "#ffffff";
  const luminance = relativeLuminance(hex);
  const lightContrast = 1.05 / (luminance + 0.05);
  const darkContrast = (luminance + 0.05) / (relativeLuminance(dark) + 0.05);
  return lightContrast >= darkContrast ? "#ffffff" : dark;
}
