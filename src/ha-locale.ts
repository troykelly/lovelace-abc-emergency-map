import type { HomeAssistant } from "custom-card-helpers";

/** The user settings exposed by Home Assistant; absent on older hosts. */
export type CardLocale = Pick<HomeAssistant["locale"], "language" | "time_format" | "time_zone"> & {
  number_format?: string;
  date_format?: string;
};

export function cardLanguage(locale?: CardLocale): string {
  return locale?.language || "en";
}

export function french(locale?: CardLocale): boolean {
  return cardLanguage(locale).toLowerCase().startsWith("fr");
}

export function cardNumber(value: number, locale?: CardLocale): string {
  const format = locale?.number_format;
  const language = format === "language" || !format ? cardLanguage(locale)
    : format === "decimal_comma" ? "de-DE"
      : format === "space_comma" ? "fr-FR" : "en-US";
  const options: Intl.NumberFormatOptions = format === "none" ? { useGrouping: false } : {};
  return new Intl.NumberFormat(language, options).format(value);
}

export function cardDate(value: Date, locale?: CardLocale, serverTimeZone?: string, seconds = false): string {
  const dateOrder = locale?.date_format;
  const dateLocale = dateOrder === "DMY" ? "en-GB" : dateOrder === "MDY" ? "en-US" : dateOrder === "YMD" ? "sv-SE" : cardLanguage(locale);
  const options: Intl.DateTimeFormatOptions = {
    day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit",
    hour12: locale?.time_format === "12" ? true : locale?.time_format === "24" ? false : undefined,
    ...(seconds ? { second: "2-digit" } : {}),
    // HA's local setting follows the browser; server mode follows HA config.
    timeZone: locale?.time_zone === "local" ? undefined : serverTimeZone || "UTC",
    timeZoneName: "short",
  };
  return new Intl.DateTimeFormat(dateLocale, options).format(value);
}

/** Localizes Leaflet's own popup close control, which Leaflet creates outside our popup content. */
export function localizeLeafletPopupClose(root: { querySelector?: <T extends Element>(selectors: string) => T | null } | undefined, locale?: CardLocale): void {
  const button = root?.querySelector?.<HTMLAnchorElement>("a.leaflet-popup-close-button");
  if (button) button.setAttribute("aria-label", french(locale) ? "Fermer la fenêtre contextuelle" : "Close popup");
}
