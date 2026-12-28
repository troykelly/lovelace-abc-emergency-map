/** Resolve editor field ink against the painted background, not the HA theme name (#360). */
type RGBA = readonly [number, number, number, number];
const black: RGBA = [0, 0, 0, 1];
const white: RGBA = [255, 255, 255, 1];

export function composite(over: RGBA, under: RGBA): RGBA {
  const a = over[3] + under[3] * (1 - over[3]);
  const channel = (i: number) => a ? (over[i] * over[3] + under[i] * under[3] * (1 - over[3])) / a : 0;
  return [channel(0), channel(1), channel(2), a];
}

function luminance(color: RGBA): number {
  const linear = (v: number) => v <= 10.31475 ? v / 3294.6 : ((v / 255 + .055) / 1.055) ** 2.4;
  return .2126 * linear(color[0]) + .7152 * linear(color[1]) + .0722 * linear(color[2]);
}

export function fieldContrast(ink: RGBA, fill: RGBA): number {
  const a = luminance(composite(ink, fill)) + .05;
  const b = luminance(fill) + .05;
  return Math.max(a, b) / Math.min(a, b);
}

const bestInk = (fill: RGBA): RGBA => fieldContrast(black, fill) >= fieldContrast(white, fill) ? black : white;
const asCss = (color: RGBA): string => `rgb(${color[0]} ${color[1]} ${color[2]} / ${color[3]})`;

export function updateEditorFieldTheme(editor: HTMLElement): void {
  const container = editor.shadowRoot?.querySelector<HTMLElement>(".editor-container");
  if (!container) return;
  if (!container.querySelector(".native-select")) return;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext?.("2d", { willReadFrequently: true });
  if (!ctx) return;
  const cache = new Map<string, RGBA | undefined>();
  const parse = (value: string): RGBA | undefined => {
    value = value.trim();
    if (cache.has(value)) return cache.get(value);
    if (/^(currentcolor|inherit|initial|unset|revert(-layer)?)$/i.test(value) || !CSS.supports("color", value)) return undefined;
    ctx.fillStyle = "#010203";
    ctx.fillStyle = value;
    const first = ctx.fillStyle;
    ctx.fillStyle = "#040506";
    ctx.fillStyle = value;
    if (first !== ctx.fillStyle) return undefined; // Unresolved var(), or unsupported by canvas.
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    const color: RGBA = [r, g, b, a / 255];
    cache.set(value, color);
    return color;
  };
  const surface = (start: Element): RGBA => {
    const layers: RGBA[] = [];
    // Slotted content paints against the shadow container it appears in, not its light-DOM parent.
    for (let el: Element | null = start; el;) {
      const color = parse(getComputedStyle(el).backgroundColor);
      if (color) layers.push(color);
      if (color?.[3] === 1) break;
      const root = el.getRootNode();
      el = el.assignedSlot ?? el.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
    }
    const scheme = getComputedStyle(start).colorScheme;
    const dark = scheme === "dark" || (scheme.includes("dark") && matchMedia("(prefers-color-scheme: dark)").matches);
    return layers.reduceRight((background, layer) => composite(layer, background), dark ? black : white);
  };
  const style = getComputedStyle(container);
  const dialog = surface(container);
  const primary = parse(style.getPropertyValue("--primary-text-color"));
  const secondary = parse(style.getPropertyValue("--secondary-text-color"));
  const readable = (candidate: RGBA | undefined, fill: RGBA, threshold = 4.5) =>
    candidate && fieldContrast(candidate, fill) >= threshold ? candidate : bestInk(fill);
  const set = (el: HTMLElement, name: string, value: RGBA) => el.style.setProperty(name, asCss(value));
  set(container, "--editor-label", readable(primary, dialog));
  set(container, "--editor-help", readable(secondary, dialog));
  set(container, "--editor-focus", readable(primary, dialog, 3));
  for (const field of container.querySelectorAll<HTMLElement>(".native-field:not(.color-row *)")) {
    const control = field.querySelector<HTMLElement>(".native-control");
    if (!control) continue;
    const css = getComputedStyle(control);
    const surround = surface(field);
    const fill = composite(parse(css.backgroundColor) ?? [0, 0, 0, 0], surround);
    const ink = parse(css.getPropertyValue("--mdc-text-field-ink-color")) ?? primary;
    const hint = parse(css.getPropertyValue("--mdc-text-field-label-ink-color")) ?? secondary;
    set(field, "--editor-ink", readable(ink, fill));
    set(field, "--editor-placeholder", readable(hint, fill));
    set(field, "--editor-focus", readable(primary, surround, 3));
    // A contrasting fill is itself a boundary. Otherwise choose a line against both surfaces.
    const edge = [primary, black, white].find(c => c && fieldContrast(c, surround) >= 3 && fieldContrast(c, fill) >= 3);
    set(field, "--editor-boundary", edge ?? readable(primary, surround, 3));
  }
}
