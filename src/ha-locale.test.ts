import { describe, expect, it, vi } from "vitest";
import { cardDate, cardNumber, localizeLeafletPopupClose, localizeLeafletZoom } from "./ha-locale";

const locale = (values: Record<string, unknown>) => values as never;

describe("Home Assistant locale formatting (#135)", () => {
  it("localizes decimals for every locale, including German", () => {
    expect(cardNumber(12.4, locale({ language: "de-DE" }))).toBe("12,4");
    expect(cardNumber(12.4, locale({ language: "fr-FR" }))).toBe("12,4");
    const numberFormat = Intl.NumberFormat;
    const systemLocaleFormat = vi.spyOn(Intl, "NumberFormat").mockImplementation(function (this: unknown, locales?: Intl.LocalesArgument, options?: Intl.NumberFormatOptions) {
      return new numberFormat(locales ?? "fr-FR", options);
    } as typeof Intl.NumberFormat);
    try {
      expect(cardNumber(1234.5, locale({ language: "en-US", number_format: "system" }))).toBe("1\u202f234,5");
      expect(systemLocaleFormat).toHaveBeenCalledWith(undefined, {});
    } finally {
      systemLocaleFormat.mockRestore();
    }
  });

  it("localizes Leaflet zoom controls after a Home Assistant locale change", () => {
    const root = document.createElement("div");
    root.innerHTML = '<a class="leaflet-control-zoom-in" title="Zoom in"></a><a class="leaflet-control-zoom-out" title="Zoom out"></a>';
    localizeLeafletZoom(root, locale({ language: "fr-FR" }));
    expect(root.querySelector(".leaflet-control-zoom-in")?.getAttribute("aria-label")).toBe("Zoom avant");
    expect(root.querySelector(".leaflet-control-zoom-out")?.getAttribute("title")).toBe("Zoom arrière");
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
    expect(cardNumber(1234.5, locale({ language: "en-US", number_format: "space_comma" }))).toBe("1\u202f234,5");
    expect(cardNumber(1234.5, locale({ language: "en-US", number_format: "none" }))).toBe("1234.5");
    const date = new Date("2026-12-08T13:04:05Z");
    const twelveHour = cardDate(date, locale({ language: "en-US", date_format: "DMY", time_format: "12", time_zone: "server" }), "UTC", true);
    expect(twelveHour).toMatch(/8 Dec 2026/);
    expect(twelveHour).toMatch(/1:04:05\s*pm/i);
    const frenchDmy = cardDate(date, locale({ language: "fr-FR", date_format: "DMY", time_format: "24", time_zone: "server" }), "UTC");
    expect(frenchDmy).toMatch(/8 déc\. 2026/);
    expect(frenchDmy).not.toMatch(/Dec/);
    const frenchYmd = cardDate(date, locale({ language: "fr-FR", date_format: "YMD", time_format: "24", time_zone: "server" }), "UTC");
    expect(frenchYmd).toBe("2026 déc. 8, 13:04 UTC");
    const frenchMdy = cardDate(date, locale({ language: "fr-FR", date_format: "MDY", time_format: "24", time_zone: "server" }), "UTC");
    expect(frenchMdy).toBe("déc. 8 2026, 13:04 UTC");
    const japaneseYmd = cardDate(date, locale({ language: "ja-JP", date_format: "YMD", time_format: "24", time_zone: "server" }), "UTC");
    expect(japaneseYmd).toMatch(/2026年12月8日/);
    const japaneseDmy = cardDate(date, locale({ language: "ja-JP", date_format: "DMY", time_format: "24", time_zone: "server" }), "UTC");
    expect(japaneseDmy).toMatch(/8日\s*12月2026年/);
    expect(japaneseDmy.indexOf("8日")).toBeLessThan(japaneseDmy.indexOf("12月"));
    expect(japaneseDmy.indexOf("12月")).toBeLessThan(japaneseDmy.indexOf("2026年"));
    expect(japaneseDmy).toBe("8日12月2026年 13:04 UTC");
    const japaneseMdy = cardDate(date, locale({ language: "ja-JP", date_format: "MDY", time_format: "24", time_zone: "server" }), "UTC");
    expect(japaneseMdy).toMatch(/12月8日\s*2026年/);
    expect(japaneseMdy.indexOf("12月")).toBeLessThan(japaneseMdy.indexOf("8日"));
    expect(japaneseMdy.indexOf("8日")).toBeLessThan(japaneseMdy.indexOf("2026年"));
    expect(japaneseMdy).toBe("12月8日2026年 13:04 UTC");
    const chineseDmy = cardDate(date, locale({ language: "zh-CN", date_format: "DMY", time_format: "24", time_zone: "server" }), "UTC");
    expect(chineseDmy).toMatch(/8日\s*12月2026年/);
    expect(chineseDmy.indexOf("8日")).toBeLessThan(chineseDmy.indexOf("12月"));
    expect(chineseDmy.indexOf("12月")).toBeLessThan(chineseDmy.indexOf("2026年"));
    expect(chineseDmy).toBe("8日12月2026年 13:04 UTC");
    const japanese12h = cardDate(date, locale({ language: "ja-JP", date_format: "DMY", time_format: "12", time_zone: "server" }), "UTC");
    expect(japanese12h).toBe("8日12月2026年 午後1:04 UTC");
    const chinese12h = cardDate(date, locale({ language: "zh-CN", date_format: "DMY", time_format: "12", time_zone: "server" }), "UTC");
    expect(chinese12h).toBe("8日12月2026年 下午1:04 UTC");
    const koreanDmy = cardDate(date, locale({ language: "ko-KR", date_format: "DMY", time_format: "24", time_zone: "server" }), "UTC");
    expect(koreanDmy).toMatch(/8일\s*12월\s*2026년/);
    expect(koreanDmy.indexOf("8일")).toBeLessThan(koreanDmy.indexOf("12월"));
    expect(koreanDmy.indexOf("12월")).toBeLessThan(koreanDmy.indexOf("2026년"));
    expect(koreanDmy).toBe("8일 12월 2026년 13:04 UTC");
    const korean12h = cardDate(date, locale({ language: "ko-KR", date_format: "DMY", time_format: "12", time_zone: "server" }), "UTC");
    // The day period comes from the runtime: ICU 78.2 returns "PM", ICU 78.3 (Node 26) returns "오후".
    expect(korean12h).toMatch(/^8일 12월 2026년 (?:오후|PM) 1:04 UTC$/);
    const twentyFourHour = cardDate(date, locale({ language: "en-US", date_format: "MDY", time_format: "24", time_zone: "server" }), "UTC");
    expect(twentyFourHour).toMatch(/Dec 8, 2026/);
    expect(twentyFourHour).toMatch(/13:04/);
    const englishDmy = cardDate(date, locale({ language: "en-US", date_format: "DMY", time_format: "24", time_zone: "server" }), "UTC");
    expect(englishDmy).toMatch(/8\s+Dec\s+2026,\s+13:04/);
  });
});
