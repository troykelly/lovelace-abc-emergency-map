import { describe, expect, it } from "vitest";
import { CARD_STRINGS, cardText } from "./card-strings";
import { LEVEL_MEANINGS } from "./level-legend";
import { CARD_STRING_PREFIX_TRANSLATIONS } from "./source-health";

function pairs(value: unknown, path = ""): { path: string; en: string; fr: string }[] {
  if (value && typeof value === "object" && "en" in value && "fr" in value) {
    const pair = value as { en: string; fr: string };
    return [{ path, en: pair.en, fr: pair.fr }];
  }
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([key, child]) => pairs(child, path ? `${path}.${key}` : key));
  }
  return [];
}

function frenchTextInventory(): Array<{ path: string; fr: string }> {
  const entries = pairs(CARD_STRINGS).map(({ path, fr }) => ({ path: `CARD_STRINGS.${path}`, fr }));
  for (const [level, , fr] of LEVEL_MEANINGS) entries.push({ path: `LEVEL_MEANINGS.${level}`, fr });
  for (const [path, fr] of [
    ["marker-selection", "Sélection au clavier\u00a0:"],
    ["group-off-map", "Hors carte\u00a0:"],
    ["group-removed", "Retiré\u00a0:"],
    ["group-nearby", "À proximité\u00a0:"],
    ["group-here-count", "éléments ici\u00a0:"],
    ["group-nearby-count", "éléments proches\u00a0:"],
    ["group-highest-known", "Plus élevé connu\u00a0:"],
    ["handoff-coordinates", "Coordonnées\u00a0:"],
    ["zone-radius", "Rayon\u00a0:"],
    ["popup-agency", "Agence\u00a0:"],
    ["popup-type", "Type\u00a0:"],
    ["popup-status", "Statut\u00a0:"],
    ["popup-updated", "Source mise à jour\u00a0:"],
    ["popup-distance", "Distance\u00a0:"],
    ["popup-level", "Niveau d’alerte\u00a0:"],
    ["popup-scroll", "Suite ci-dessous\u00a0:"],
    ["map-handoff-error", "Aucun lien de carte\u00a0:"],
  ]) entries.push({ path: `runtime.inlineFrench.${path}`, fr });
  const examples = ["Not an incident entity: sensor.probe", "Source not found: sensor.probe", "Source unavailable: sensor.probe", "Source has no incident list: sensor.probe", "No incidents reported by probe; source may be unavailable", "2 incidents unresolved", "2 of 3 listed incidents unresolved"];
  for (const example of examples) {
    const index = CARD_STRING_PREFIX_TRANSLATIONS.findIndex(([pattern]) => pattern.test(example));
    if (index < 0) continue;
    const [pattern, translate] = CARD_STRING_PREFIX_TRANSLATIONS[index];
    const match = example.match(pattern);
    if (match) {
      const translated = translate(match, { language: "fr" } as never);
      entries.push({ path: `CARD_STRING_PREFIX_TRANSLATIONS.${index}`, fr: translated });
    }
  }
  return entries;
}

describe("French card string inventory (#352)", () => {
  const inventory = pairs(CARD_STRINGS);
  const expectedPaths = [
    "basemap.neutral", "basemap.unavailable", "basemap.scope", "basemap.missingKey", "basemap.invalidUrl",
    "basemap.unknownProvider", "basemap.noResponse", "basemap.keyedTilesFailed", "basemap.nativeUnavailable",
    "basemap.retry", "basemap.partialTitle", "basemap.partial",
    "fit.localExplanation", "fit.local", "fit.allCompact", "fit.allCentre", "fit.all", "fit.noGeometry",
    "fit.localGeometryUnavailable",
    "errors.invalidConfiguration", "errors.invalidConfigurationDetail", "errors.unknown", "errors.loadFailed", "errors.retry",
    "cast.cors", "cast.resourceLoad", "cast.litUnavailable", "cast.networkRestricted", "cast.unknown", "cast.hint",
    "map.title", "map.skip", "map.loading", "map.loadingBase", "map.interactiveName", "map.markerHidden",
    "map.markerVisible", "map.markerCountOne", "map.markerCountZero", "map.markerCountMany",
    "map.incidentCoverageIncomplete", "map.zoomIn", "map.zoomOut", "map.popupClose", "map.warningLocations", "map.peopleDevices",
  ].sort();

  it("contains complete, distinct English and French text for every user-facing string", () => {
    expect(inventory.map((entry) => entry.path).sort()).toEqual(expectedPaths);
    for (const entry of inventory) {
      expect(entry.en, entry.path).not.toBe("");
      expect(entry.fr, entry.path).not.toBe("");
      expect(entry.fr, entry.path).not.toBe(entry.en);
    }
  });

  it("uses a non-breaking space before every French double punctuation mark", () => {
    for (const entry of frenchTextInventory()) {
      for (const match of entry.fr.matchAll(/([;!?])/gu)) {
        const before = entry.fr.slice(0, match.index);
        expect(before.endsWith("\u00a0"), `${entry.path}: ${entry.fr}`).toBe(true);
      }
      expect(entry.fr, entry.path).not.toMatch(/[^\u00a0]:/u);
    }
  });

  it("selects both locale variants", () => {
    for (const entry of inventory) {
      expect(cardText({ en: entry.en, fr: entry.fr }, { language: "en" } as never), entry.path).toBe(entry.en);
      expect(cardText({ en: entry.en, fr: entry.fr }, { language: "fr-FR" } as never), entry.path).toBe(entry.fr);
    }
  });
});
