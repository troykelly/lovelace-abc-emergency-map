/**
 * Accessibility regression for #123: editor switches and sliders must expose
 * their visible caption as the accessible name of the control.
 *
 * ha-switch and ha-slider are external components. The test checks the
 * name that each element forwards to its own control (aria-label / label),
 * not an IDREF on the host, which would not cross the component shadow root.
 */
import { describe, it, expect, vi } from "vitest";
import "./editor";
import type { ABCEmergencyMapCardEditor } from "./editor";
import { resolveTileProvider } from "./tile-providers";

async function mountEditor(): Promise<ABCEmergencyMapCardEditor> {
  const el = document.createElement("abc-emergency-map-card-editor") as ABCEmergencyMapCardEditor;
  (el as unknown as { hass: unknown }).hass = { states: {} };
  (el as unknown as { _config: unknown })._config = {
    type: "custom:abc-emergency-map-card",
    geometry_transitions: true,
    transition_duration: 500,
  };
  document.body.appendChild(el);
  await el.updateComplete;
  return el;
}

describe("explicit OSM request fixture (#287)", () => {
  it("constructs the canonical tile request host without contacting public tiles", () => {
    const config = { type: "custom:abc-emergency-map-card" as const, tile_provider: "osm" as const };
    const resolved = resolveTileProvider(config, false);
    const requestedUrls: string[] = [];
    const fixtureRequest = (url: string) => requestedUrls.push(url);

    fixtureRequest(resolved.url.replace("{z}/{x}/{y}", "10/512/512"));

    expect(requestedUrls).toEqual(["https://tile.openstreetmap.org/10/512/512.png"]);
  });
});

describe("native cross-version provider selector (#131)", () => {
  it("has accessible help, defaults to no tiles, emits one valid provider config change and restores it", async () => {
    const el = await mountEditor();
    const select = el.shadowRoot!.querySelector<HTMLSelectElement>("#tile-provider")!;
    expect(select.tagName).toBe("SELECT");
    expect(select.value).toBe("none");
    expect(Array.from(select.options, (option) => option.value)).toEqual(["none", "osm", "cartodb", "mapbox", "homeassistant", "custom"]);
    expect(select.getAttribute("aria-describedby")).toBe("tile-provider-help");
    let count = 0;
    let config: Record<string, unknown> | undefined;
    el.addEventListener("config-changed", ((event: CustomEvent) => { count++; config = event.detail.config; }) as EventListener);
    select.value = "osm";
    select.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    await el.updateComplete;
    expect(count).toBe(1);
    expect(config?.tile_provider).toBe("osm");
    const restored = document.createElement("abc-emergency-map-card-editor") as ABCEmergencyMapCardEditor;
    (restored as unknown as { hass: unknown }).hass = { states: {} };
    (restored as unknown as { _config: unknown })._config = config;
    document.body.appendChild(restored);
    await restored.updateComplete;
    expect(restored.shadowRoot!.querySelector<HTMLSelectElement>("#tile-provider")!.value).toBe("osm");
    restored.remove();
    el.remove();
  });

  it("selects the experimental HA provider explicitly and explains its limits in French", async () => {
    const el = await mountEditor();
    (el as unknown as { hass: unknown }).hass = { states: {}, locale: { language: "fr-FR" } };
    await el.updateComplete;
    const select = el.shadowRoot!.querySelector<HTMLSelectElement>("#tile-provider")!;
    expect(select.querySelector('option[value="homeassistant"]')?.textContent).toContain("expérimental");
    const changed = vi.fn();
    el.addEventListener("config-changed", changed);
    select.value = "homeassistant";
    select.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    await el.updateComplete;
    expect(changed).toHaveBeenCalledTimes(1);
    expect(changed.mock.calls[0][0].detail.config.tile_provider).toBe("homeassistant");
    expect(el.shadowRoot!.textContent).toContain("API interne de Home Assistant");
    el.remove();
  });
});

describe("editor control names (#123)", () => {
  it("gives every switch an accessible name equal to its caption", async () => {
    const el = await mountEditor();
    const switches = Array.from(el.shadowRoot!.querySelectorAll("ha-switch"));
    expect(switches.length).toBeGreaterThan(0);
    for (const sw of switches) {
      const name = sw.getAttribute("aria-label") ?? "";
      expect(name, "ha-switch must carry its caption as aria-label").not.toBe("");
    }
    expect(
      switches.map((s) => s.getAttribute("aria-label")),
    ).toContain("Enable Animations");
    el.remove();
  });

  it("gives every slider an accessible label equal to its caption", async () => {
    const el = await mountEditor();
    const sliders = Array.from(el.shadowRoot!.querySelectorAll("ha-slider")) as Array<HTMLElement & { label?: string }>;
    expect(sliders.length).toBeGreaterThan(0);
    for (const slider of sliders) {
      expect(slider.label ?? "", "ha-slider must carry its caption as label").not.toBe("");
    }
    expect(sliders.map((s) => s.label)).toContain("Transition Duration (ms)");
    el.remove();
  });
});

describe("editor native source health (#121)", () => {
  it("uses singular English count and French group name", async () => {
    const el = document.createElement("abc-emergency-map-card-editor") as ABCEmergencyMapCardEditor;
    const source = "Original authority name";
    (el as unknown as { hass: unknown }).hass = { locale: { language: "en-AU" }, states: { "geo_location.one": { attributes: { source } } } };
    (el as unknown as { _config: unknown })._config = { type: "custom:abc-emergency-map-card", native_geo_location_sources: [source] };
    const { NativeGeoLocationSourceIndex } = await import("./entity-markers");
    (el as unknown as { _nativeSourceIndex: unknown })._nativeSourceIndex = new NativeGeoLocationSourceIndex((el.hass as unknown as { states: Record<string, never> }).states);
    document.body.appendChild(el);
    await el.updateComplete;
    expect(el.shadowRoot?.querySelector(".source-options")?.textContent).toContain(`${source} (1 entity)`);
    (el as unknown as { hass: unknown }).hass = { ...el.hass, locale: { language: "fr-FR" } };
    await el.updateComplete;
    expect(el.shadowRoot?.querySelector(".source-options")?.getAttribute("aria-label")).toBe("Sources de géolocalisation Home Assistant");
    expect(el.shadowRoot?.querySelector("#native-source-help")?.textContent).toContain("valeurs de l’attribut «\u00a0source\u00a0»");
    el.remove();
  });
  it("uses French zero, one and many counts and keeps upstream source names (#135)", async () => {
    const el = document.createElement("abc-emergency-map-card-editor") as ABCEmergencyMapCardEditor;
    const source = "ABC Emergency (New South Wales)";
    (el as unknown as { hass: unknown }).hass = { locale: { language: "fr-FR" }, states: {
      "geo_location.a": { attributes: { source } },
      "geo_location.b": { attributes: { source } },
    } };
    (el as unknown as { _config: unknown })._config = {
      type: "custom:abc-emergency-map-card", native_geo_location_sources: [source, "Source absente"],
    };
    const { NativeGeoLocationSourceIndex } = await import("./entity-markers");
    (el as unknown as { _nativeSourceIndex: unknown })._nativeSourceIndex = new NativeGeoLocationSourceIndex((el.hass as unknown as { states: Record<string, never> }).states);
    document.body.appendChild(el);
    await el.updateComplete;
    const text = el.shadowRoot?.querySelector(".source-options")?.textContent ?? "";
    expect(text).toContain(`${source} (2 entités)`);
    expect(text).toContain("Source absente (Introuvable dans Home Assistant. Décochez pour retirer cette source de la sélection.)");
    el.remove();
  });
  it("shows a configured native source that matches no entity, with a not-found note", async () => {
    const el = document.createElement("abc-emergency-map-card-editor") as ABCEmergencyMapCardEditor;
    (el as unknown as { hass: unknown }).hass = { states: {} };
    (el as unknown as { _config: unknown })._config = {
      type: "custom:abc-emergency-map-card",
      native_geo_location_sources: ["Missing Feed"],
    };
    document.body.appendChild(el);
    await el.updateComplete;

    const text = el.shadowRoot?.querySelector(".source-options")?.textContent ?? "";
    expect(text).toContain("Missing Feed");
    expect(text).toMatch(/not found in home assistant/i);
  });
});

/** Editor configurations that together show every conditional field. */
const EVERY_FIELD: Record<string, unknown>[] = [
  { tile_provider: "mapbox", show_history: true, geometry_transitions: true },
  { tile_provider: "custom", alert_colors: { extreme: "#cc0000" }, show_warning_levels: false, hide_markers_for_polygons: true },
  { tile_provider: "cartodb" },
  { tile_provider: "homeassistant", marker_min_zoom: 5, marker_polygon_threshold: 500 },
  { tile_provider: "none" },
  { tile_provider: "osm" },
];

async function mountIn(language: string, config: Record<string, unknown>): Promise<ABCEmergencyMapCardEditor> {
  const el = document.createElement("abc-emergency-map-card-editor") as ABCEmergencyMapCardEditor;
  el.hass = { states: {}, locale: { language } } as never;
  el.setConfig({ type: "custom:abc-emergency-map-card", ...config });
  document.body.appendChild(el);
  await el.updateComplete;
  return el;
}

/** Every text that the editor shows or names a control with, for all fields. */
async function textsIn(language: string): Promise<Set<string>> {
  const texts = new Set<string>();
  const add = (value: unknown) => {
    const text = typeof value === "string" ? value.replace(/[ \n]+/g, " ").trim() : "";
    if (text) texts.add(text);
  };
  for (const config of EVERY_FIELD) {
    const el = await mountIn(language, config);
    for (const element of el.shadowRoot!.querySelectorAll<HTMLElement & { label?: unknown }>("*")) {
      if (element.localName === "style" || element.localName === "code") continue;
      element.childNodes.forEach((node) => { if (node.nodeType === Node.TEXT_NODE) add(node.textContent); });
      for (const name of ["label", "aria-label", "title", "placeholder", "helper"]) add(element.getAttribute(name));
      add(element.label);
    }
    el.remove();
  }
  return texts;
}

describe("French editor (#336)", () => {
  const FRENCH = [
    "Paramètres généraux",
    "Titre",
    "Entité principale (facultatif)",
    "Fond de carte et cadrage",
    "Zoom par défaut",
    "Fournisseur du fond de carte",
    "Aucun fond de carte n’est chargé tant que vous n’en choisissez pas un.",
    "L’utilisation d’OpenStreetMap est soumise à sa politique d’usage.",
    "Expérimental\u00a0: utilise une API interne de Home Assistant (2026.9 ou version ultérieure). Les tuiles restent claires en mode sombre. Un problème de tuiles ne concerne que le fond de carte.",
    "Clé d’API Mapbox",
    "Utilisez comme clé un jeton public (commençant par «\u00a0pk.\u00a0») obtenu sur",
    "Toute personne ayant accès à ce tableau de bord peut voir la clé.",
    "Clé d’API CARTO",
    "Obtenez une clé gratuite sur",
    "Si le fond de carte affiche «\u00a0API KEY REQUIRED\u00a0», CARTO n’a pas accepté la clé.",
    "URL des tuiles personnalisées",
    "Mode du thème",
    "Cadrage automatique",
    "Ajuster la vue pour afficher toutes les entités",
    "Éléments affichés",
    "Afficher les zones",
    "Zones définies dans Home Assistant",
    "Afficher les périmètres d’alerte",
    "Contours des incidents\u00a0: feux, inondations, etc.",
    "Masquer les repères si un périmètre est tracé",
    "Le périmètre tracé remplace alors le repère de l’incident",
    "Zoom minimal des repères",
    "Masquer les repères en dessous de ce niveau de zoom",
    "(0\u00a0=\u00a0toujours visibles)",
    "Seuil de taille pour le repère",
    "Ajouter un repère si le périmètre atteint cette dimension (0\u00a0=\u00a0désactivé)",
    "mètres",
    "Regrouper les repères",
    "Les alertes situées au même endroit restent accessibles grâce aux boutons placés au-dessus et en dessous de la carte",
    "Afficher les trajets",
    "Historique des déplacements des entités",
    "Heures à afficher",
    "Afficher le nombre d’incidents",
    "Compteur affiché sur la carte",
    "Couleurs des niveaux d’alerte",
    "Palette de couleurs",
    "Sources des incidents (ABC Emergency)",
    "Capteurs, séparés par des virgules",
    "Capteurs dont l’attribut entity_ids liste des entités geo_location",
    "Le champ des capteurs ci-dessus reste compatible avec les anciennes sources sensor et binary_sensor. Elles fournissent des listes d’entités geo_location\u00a0:",
    "Tous les incidents",
    "Feux de brousse",
    "Niveau «\u00a0Surveillez la situation et agissez\u00a0»",
    "Incidents dont le périmètre contient le lieu surveillé",
    "Animations",
    "Animer les incidents",
    "Effets de pulsation et de halo",
    "Animer les changements de périmètre",
    "Transition progressive entre deux contours",
    "Durée de la transition (ms)",
    "Toujours",
    "Désactivé",
    "Aucun fond de carte (par défaut)",
    "OpenStreetMap",
    "CARTO (clé d’API requise)",
    "Mapbox (clé d’API requise)",
    "Home Assistant (expérimental)",
    "URL personnalisée",
    "Auto (selon Home Assistant)",
    "Toujours clair",
    "Toujours sombre",
    "Australie (par défaut)",
    "États-Unis (NWS)",
    "Europe (services météo)",
    "Contraste élevé (accessibilité)",
    "Couleurs personnalisées",
    "Alerte d’urgence",
    "Surveillez la situation et agissez",
    "Conseils",
    "Information",
    "Conseils\u00a0: couleur",
    "Conseils\u00a0: code hexadécimal",
    "L’option «\u00a0Masquer les repères si un périmètre est tracé\u00a0» n’a aucun effet quand l’option «\u00a0Afficher les périmètres d’alerte\u00a0» est désactivée.",
    "Sans périmètres, les incidents ne peuvent s’afficher que sous forme de repères. Désactivez la première option ou activez la seconde.",
    "Sources de géolocalisation\u00a0: valeurs de l’attribut «\u00a0source\u00a0» des entités geo_location. Si deux intégrations utilisent la même valeur, toutes leurs entités s’affichent.",
    "Aucune source de géolocalisation disponible pour le moment.",
  ];

  it("shows every approved French text", async () => {
    const shown = await textsIn("fr");
    expect(FRENCH.filter((text) => !shown.has(text))).toEqual([]);
  });

  it("leaves no English text", async () => {
    const english = await textsIn("en");
    const french = await textsIn("fr");
    // Product names, words that are the same in both languages, and values that are no text.
    const same = new Set(["OpenStreetMap", "carto.com/basemaps/apikey", "console.mapbox.com", "Information", "#000000", "sensor.abc_emergency_treehouse_incidents_total", "https://{s}.tile.example.com/{z}/{x}/{y}.png"]);
    const isWord = (text: string) => /[a-z]{2}/i.test(text);
    expect([...french].filter((text) => english.has(text) && isWord(text) && !same.has(text))).toEqual([]);
  });

  it("puts a no-break space at French punctuation", async () => {
    const wrong = [...await textsIn("fr")].filter((text) => / [:;!?»=]|[«=] |«[^\u00a0]/.test(text));
    expect(wrong).toEqual([]);
  });
});

describe("API key fields (#351)", () => {
  const FIELDS = [
    ["cartodb", "carto_api_key", "dummy-carto", "https://carto.com/basemaps/apikey/", 3],
    ["mapbox", "api_key", "pk.dummy-mapbox", "https://console.mapbox.com/account/access-tokens/", 2],
  ] as const;
  const KEYS = { api_key: "pk.dummy-mapbox", carto_api_key: "dummy-carto" };
  const field = (el: HTMLElement) => el.shadowRoot!.querySelector<HTMLInputElement>("#carto_api_key, #api_key")!;
  const saves = (el: HTMLElement) => {
    const saved = vi.fn();
    el.addEventListener("config-changed", (event) => saved((event as CustomEvent).detail.config));
    return saved;
  };

  it.each(FIELDS)("%s: shows only its own key, described by short lines with the key page", async (provider, option, key, link, lines) => {
    const el = await mountIn("en", { tile_provider: provider, ...KEYS });
    expect([...el.shadowRoot!.querySelectorAll<HTMLInputElement>("#carto_api_key, #api_key")].map((input) => [input.id, input.value])).toEqual([[option, key]]);
    expect(el.shadowRoot!.querySelector(`label[for=${option}]`)?.textContent).toContain("API Key");
    const help = el.shadowRoot!.querySelector(`#${field(el).getAttribute("aria-describedby")}`)!;
    expect(help.children.length).toBe(lines);
    expect(help.children[1].textContent).toBe("Anyone who can open this dashboard can see the key.");
    expect(help.querySelector("a")!.href).toBe(link);
    expect(help.querySelector("a")!.rel).toBe("noopener noreferrer");
    el.remove();
  });

  it.each(FIELDS)("%s: is plain text that no password manager or keyboard changes", async (provider) => {
    const el = await mountIn("en", { tile_provider: provider });
    const attributes = Object.fromEntries(["type", "autocomplete", "autocapitalize", "spellcheck"].map((name) => [name, field(el).getAttribute(name)]));
    expect(attributes).toEqual({ type: "text", autocomplete: "off", autocapitalize: "off", spellcheck: "false" });
    expect(el.shadowRoot!.querySelector("[type=password], [autocomplete*=password]")).toBeNull();
    el.remove();
  });

  it.each(FIELDS)("%s: saves the trimmed key once, on change and not on each letter, and keeps the other key", async (provider, option) => {
    const el = await mountIn("en", { tile_provider: provider, ...KEYS });
    const saved = saves(el);
    field(el).value = " new-key ";
    field(el).dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    expect(saved).not.toHaveBeenCalled();
    field(el).dispatchEvent(new Event("change", { bubbles: true }));
    expect(saved).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ...KEYS, [option]: "new-key" }));
    field(el).value = "  ";
    field(el).dispatchEvent(new Event("change", { bubbles: true }));
    expect(saved.mock.lastCall![0][option]).toBeUndefined();
    el.remove();
  });

  it.each(FIELDS)("%s: saves on the Enter key press, because the Home Assistant dialog saves before change fires", async (provider, option) => {
    const el = await mountIn("en", { tile_provider: provider });
    const saved = saves(el);
    const press = (init: KeyboardEventInit) => field(el).dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, composed: true, ...init }));
    field(el).value = "typed";
    press({ key: "a" });
    press({ key: "Enter", isComposing: true });
    expect(saved).not.toHaveBeenCalled();
    press({ key: "Enter" });
    expect(saved).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ [option]: "typed" }));
    field(el).dispatchEvent(new Event("change", { bubbles: true }));
    expect(saved).toHaveBeenCalledTimes(1);
    el.remove();
  });
});

describe("tile provider help (#336)", () => {
  const NONE = { en: "No basemap is loaded until you choose one.", fr: "Aucun fond de carte n’est chargé tant que vous n’en choisissez pas un." };
  const OSM = { en: "OpenStreetMap use is subject to its usage policy.", fr: "L’utilisation d’OpenStreetMap est soumise à sa politique d’usage." };
  const HA = {
    en: "Experimental: uses an internal Home Assistant API (2026.9 or later). Tiles stay light in dark mode. Tile problems affect only the background map.",
    fr: "Expérimental\u00a0: utilise une API interne de Home Assistant (2026.9 ou version ultérieure). Les tuiles restent claires en mode sombre. Un problème de tuiles ne concerne que le fond de carte.",
  };
  for (const language of ["en", "fr"] as const) {
    it.each([
      [undefined, NONE[language]], ["none", NONE[language]], ["osm", OSM[language]],
      ["cartodb", undefined], ["mapbox", undefined], ["homeassistant", HA[language]], ["custom", undefined],
    ])(`shows only the help for %s (${language})`, async (provider, help) => {
      const el = await mountIn(language, { tile_provider: provider });
      const root = el.shadowRoot!;
      expect(root.querySelector("#tile-provider-help")?.textContent).toBe(help);
      expect(root.querySelector("#tile-provider")!.getAttribute("aria-describedby")).toBe(help ? "tile-provider-help" : null);
      el.remove();
    });
  }
});

describe("colour preview letters (#336)", () => {
  it.each([
    ["australian", ["#ffffff", "#000000", "#000000", "#ffffff"]],
    ["high_contrast", ["#ffffff", "#000000", "#000000", "#ffffff"]],
  ])("have the higher contrast of black and white on the %s preset", async (preset, letters) => {
    const el = await mountIn("en", { alert_color_preset: preset });
    const styles = [...el.shadowRoot!.querySelectorAll(".color-preview-swatch")].map((swatch) => swatch.getAttribute("style")!);
    expect(styles.map((style) => style.match(/;\s*color:\s*(#\w+)/)![1])).toEqual(letters);
    el.remove();
  });
});

describe("editor option conflict (#336)", () => {
  it("names the options in English as the editor shows them", async () => {
    const el = await mountIn("en", { show_warning_levels: false, hide_markers_for_polygons: true });
    const labels = [...el.shadowRoot!.querySelectorAll(".toggle-label")].map((label) => label.textContent);
    const warning = el.shadowRoot!.querySelector(".config-warning")!.textContent!;
    const quoted = [...warning.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
    expect(quoted).toEqual(["Hide Markers for Polygons", "Show Warning Areas"]);
    for (const label of quoted) expect(labels).toContain(label);
    expect(warning).not.toMatch(/show_warning_levels|hide_markers_for_polygons/);
    el.remove();
  });
});

describe("editor accessible names (#336)", () => {
  it("names the size threshold and describes it with its help and unit", async () => {
    for (const [language, name, description] of [
      ["en", "Polygon Size Threshold", "Show markers for polygons larger than this (0 = disabled) meters"],
      ["fr", "Seuil de taille pour le repère", "Ajouter un repère si le périmètre atteint cette dimension (0\u00a0=\u00a0désactivé) mètres"],
    ]) {
      const el = await mountIn(language, {});
      const root = el.shadowRoot!;
      const field = root.querySelector<HTMLInputElement>('input[type="number"]')!;
      expect(root.querySelector(`label[for="${field.id}"]`)?.textContent).toBe(name);
      const parts = field.getAttribute("aria-describedby")!.split(" ").map((id) => root.getElementById(id)?.textContent);
      expect(parts.join(" ")).toBe(description);
      el.remove();
    }
  });

  it("saves the size threshold, and removes it at 0", async () => {
    const el = await mountIn("en", {});
    const changed = vi.fn();
    el.addEventListener("config-changed", changed);
    const field = el.shadowRoot!.querySelector<HTMLInputElement>('input[type="number"]')!;
    for (const [value, saved] of [["500", 500], ["0", undefined]] as const) {
      field.value = value;
      field.dispatchEvent(new Event("change"));
      expect(changed.mock.lastCall![0].detail.config.marker_polygon_threshold).toBe(saved);
    }
    el.remove();
  });

  it("names colour fields and preview swatches with the full level name", async () => {
    const el = await mountIn("en", { alert_colors: { extreme: "#cc0000" } });
    const names = (selector: string) => [...el.shadowRoot!.querySelectorAll(selector)].map((e) => e.getAttribute("aria-label"));
    const levels = ["Emergency Warning", "Watch and Act", "Advice", "Information"];
    expect(names(".color-picker")).toEqual(levels.map((level) => `${level}: color`));
    expect(names(".color-input")).toEqual(levels.map((level) => `${level}: hex code`));
    expect(names('.color-preview-swatch[role="img"]')).toEqual(levels);
    el.remove();
  });

  it("turns off spelling marks and autofill on the hex fields (#348)", async () => {
    const el = await mountIn("en", { alert_colors: { extreme: "#cc0000" } });
    const fields = [...el.shadowRoot!.querySelectorAll<HTMLInputElement>(".color-input")];
    expect(fields.map((f) => [f.getAttribute("spellcheck"), f.getAttribute("autocomplete")])).toEqual(Array(4).fill(["false", "off"]));
    expect(fields.every((f) => f.classList.contains("native-control") && f.parentElement!.classList.contains("native-field"))).toBe(true);
    el.remove();
  });

  it.each([".color-input", ".color-picker"])("saves a colour from %s with the same payload", async (selector) => {
    const el = await mountIn("en", { alert_colors: { extreme: "#cc0000" } });
    const before = { ...(el as unknown as { _config: Record<string, unknown> })._config };
    const changed = vi.fn();
    el.addEventListener("config-changed", changed);
    const field = el.shadowRoot!.querySelectorAll<HTMLInputElement>(selector)[1]!;
    field.value = "#123456";
    field.dispatchEvent(new Event("input"));
    expect(changed).toHaveBeenCalledTimes(1);
    expect(changed.mock.calls[0]![0].detail).toEqual({ config: { ...before, alert_colors: { extreme: "#cc0000", severe: "#123456" } } });
    el.remove();
  });

  it("balances the level names and rounds the help link ring (#348)", () => {
    const css = (customElements.get("abc-emergency-map-card-editor") as unknown as { styles: { cssText: string } }).styles.cssText;
    expect(css).toMatch(/\.color-label\s*\{[^}]*text-wrap:\s*balance/);
    expect(css).toMatch(/\.native-control-help a:focus-visible\s*\{[^}]*border-radius:\s*2px/);
  });
});
