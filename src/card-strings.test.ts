import { describe, expect, it } from "vitest";
import { CARD_STRINGS, cardText } from "./card-strings";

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

  it("uses a non-breaking space before French double punctuation", () => {
    for (const entry of inventory) {
      for (const match of entry.fr.matchAll(/\s([:;!?])/gu)) {
        if (match[0].charCodeAt(0) !== 0x00a0) {
          throw new Error(`${entry.path} has ordinary space before French punctuation: ${entry.fr}`);
        }
      }
      for (const match of entry.fr.matchAll(/([:;!?])/gu)) {
        const before = entry.fr.slice(0, match.index);
        if (before.endsWith(" ")) throw new Error(`${entry.path} has ordinary space before French punctuation: ${entry.fr}`);
        if (before.endsWith("\u00a0")) expect(before.charCodeAt(before.length - 1), entry.path).toBe(0x00a0);
      }
    }
  });

  it("rejects a missing space or ordinary space in French punctuation", () => {
    const invalid = ["texte : suite", "texte: suite"];
    for (const fr of invalid) {
      expect(() => {
        for (const match of fr.matchAll(/([:;!?])/gu)) {
          const before = fr.slice(0, match.index);
          if (before.endsWith(" ") && !before.endsWith("\u00a0")) throw new Error("ordinary space before punctuation");
          if (!before.endsWith("\u00a0")) throw new Error("missing non-breaking space before punctuation");
        }
      }).toThrow();
    }
  });

  it("selects both locale variants", () => {
    for (const entry of inventory) {
      expect(cardText({ en: entry.en, fr: entry.fr }, { language: "en" } as never), entry.path).toBe(entry.en);
      expect(cardText({ en: entry.en, fr: entry.fr }, { language: "fr-FR" } as never), entry.path).toBe(entry.fr);
    }
  });
});
