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

  it("contains complete, distinct English and French text for every user-facing string", () => {
    expect(inventory.length).toBeGreaterThan(20);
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
    }
  });

  it("selects both locale variants", () => {
    for (const entry of inventory) {
      expect(cardText({ en: entry.en, fr: entry.fr }, { language: "en" } as never), entry.path).toBe(entry.en);
      expect(cardText({ en: entry.en, fr: entry.fr }, { language: "fr-FR" } as never), entry.path).toBe(entry.fr);
    }
  });
});
