import type { HomeAssistant } from "custom-card-helpers";

/** The user settings exposed by Home Assistant; absent on older hosts. */
export type CardLocale = Pick<HomeAssistant["locale"], "language" | "time_format" | "time_zone">;

export function cardLanguage(locale?: CardLocale): string {
  return locale?.language || "en";
}

export function french(locale?: CardLocale): boolean {
  return cardLanguage(locale).toLowerCase().startsWith("fr");
}

export function cardNumber(value: number, locale?: CardLocale): string {
  return new Intl.NumberFormat(cardLanguage(locale)).format(value);
}

export function cardDate(value: Date, locale?: CardLocale, serverTimeZone?: string, seconds = false): string {
  const options: Intl.DateTimeFormatOptions = {
    day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit",
    hour12: locale?.time_format === "12" ? true : locale?.time_format === "24" ? false : undefined,
    ...(seconds ? { second: "2-digit" } : {}),
    // HA's local setting follows the browser; server mode follows HA config.
    timeZone: locale?.time_zone === "local" ? undefined : serverTimeZone || "UTC",
    timeZoneName: "short",
  };
  return new Intl.DateTimeFormat(cardLanguage(locale), options).format(value);
}
