import { describe, expect, it } from "vitest";
import { cardDate, cardNumber, localizeLeafletPopupClose } from "./ha-locale";

const locale = (values: Record<string, unknown>) => values as never;

describe("Home Assistant locale formatting (#135)", () => {
  it("localizes decimals for every locale, including German", () => {
    expect(cardNumber(12.4, locale({ language: "de-DE" }))).toBe("12,4");
    expect(cardNumber(12.4, locale({ language: "fr-FR" }))).toBe("12,4");
  });

  it("localizes Leaflet popup close controls", () => {
    const root = document.createElement("div");
    const close = document.createElement("a");
    close.className = "leaflet-popup-close-button";
    root.appendChild(close);
    localizeLeafletPopupClose(root, locale({ language: "fr-FR" }));
    expect(close.getAttribute("aria-label")).toBe("Fermer la fenêtre contextuelle");
  });

  it("honors Home Assistant number and date format preferences", () => {
    expect(cardNumber(1234.5, locale({ language: "en-US", number_format: "decimal_comma" }))).toBe("1.234,5");
    expect(cardNumber(1234.5, locale({ language: "en-US", number_format: "space_comma" }))).toBe("1 234,5");
    expect(cardNumber(1234.5, locale({ language: "en-US", number_format: "none" }))).toBe("1234.5");
    const date = new Date("2026-12-08T13:04:05Z");
    const twelveHour = cardDate(date, locale({ language: "en-US", date_format: "DMY", time_format: "12", time_zone: "server" }), "UTC", true);
    expect(twelveHour).toMatch(/8 Dec 2026/);
    expect(twelveHour).toMatch(/1:04:05 pm/i);
    const twentyFourHour = cardDate(date, locale({ language: "en-US", date_format: "MDY", time_format: "24", time_zone: "server" }), "UTC");
    expect(twentyFourHour).toMatch(/Dec 8, 2026/);
    expect(twentyFourHour).toMatch(/13:04/);
  });
});
