import type { HomeAssistant } from "custom-card-helpers";
import { CARD_STRINGS, cardText } from "./card-strings";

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

export function localizeLeafletZoom(root: { querySelector?: <T extends Element>(selectors: string) => T | null } | null | undefined, locale?: CardLocale): void {
  const labels = {
    in: cardText(CARD_STRINGS.map.zoomIn, locale),
    out: cardText(CARD_STRINGS.map.zoomOut, locale),
  };
  const zoomIn = root?.querySelector?.<HTMLElement>(".leaflet-control-zoom-in");
  const zoomOut = root?.querySelector?.<HTMLElement>(".leaflet-control-zoom-out");
  if (zoomIn) {
    zoomIn.setAttribute("aria-label", labels.in);
    zoomIn.setAttribute("title", labels.in);
  }
  if (zoomOut) {
    zoomOut.setAttribute("aria-label", labels.out);
    zoomOut.setAttribute("title", labels.out);
  }
}

export function cardNumber(value: number, locale?: CardLocale): string {
  const format = locale?.number_format;
  const language: string | undefined = format === "system" ? undefined
    : format === "language" || !format ? cardLanguage(locale)
      : format === "decimal_comma" ? "de-DE"
        : format === "space_comma" ? "fr-FR" : "en-US";
  const options: Intl.NumberFormatOptions = format === "none" ? { useGrouping: false } : {};
  return new Intl.NumberFormat(language, options).format(value);
}

export function cardDate(value: Date, locale?: CardLocale, serverTimeZone?: string, seconds = false): string {
  const dateOrder = locale?.date_format;
  const dateLocale = cardLanguage(locale);
  const options: Intl.DateTimeFormatOptions = {
    day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit",
    hour12: locale?.time_format === "12" ? true : locale?.time_format === "24" ? false : undefined,
    ...(seconds ? { second: "2-digit" } : {}),
    // HA's local setting follows the browser; server mode follows HA config.
    timeZone: locale?.time_zone === "local" ? undefined : serverTimeZone || "UTC",
    timeZoneName: "short",
  };
  const parts = new Intl.DateTimeFormat(dateLocale, options).formatToParts(value);
  if (dateOrder !== "DMY" && dateOrder !== "MDY" && dateOrder !== "YMD") return parts.map((part) => part.value).join("");

  const dateParts = parts.filter((part) => part.type === "day" || part.type === "month" || part.type === "year");
  const orderedTypes: Intl.DateTimeFormatPartTypes[] = dateOrder === "DMY" ? ["day", "month", "year"]
    : dateOrder === "MDY" ? ["month", "day", "year"] : ["year", "month", "day"];
  const nativeOrder = dateParts.map((part) => part.type);
  if (orderedTypes.every((type, index) => nativeOrder[index] === type)) return parts.map((part) => part.value).join("");

  const firstDatePart = parts.findIndex((part) => part.type === "day" || part.type === "month" || part.type === "year");
  const lastDateToken = parts.reduce((last, part, index) => part.type === "day" || part.type === "month" || part.type === "year" ? index : last, -1);
  const values = new Map(dateParts.map((part) => [part.type, part.value]));
  const isDateToken = (type: Intl.DateTimeFormatPartTypes) => type === "day" || type === "month" || type === "year";
  const firstTimeToken = parts.findIndex((part, index) => index > lastDateToken && part.type !== "literal");
  // The literal run after the last date field contains its CJK suffix as well
  // as the date/time separator; separate the suffix from trailing whitespace.
  const timeBoundary = firstTimeToken < 0 ? parts.length : firstTimeToken;
  const finalDateLiterals = parts.slice(lastDateToken + 1, timeBoundary).map((part) => part.value).join("");
  const timeSeparator = finalDateLiterals.match(/\s+$/u)?.[0] ?? " ";
  const timeStart = parts.findIndex((part) => part.type === "hour" || part.type === "dayPeriod");
  const cjkAffixes = parts.slice(firstDatePart, lastDateToken + 1).some((part) =>
    (part.type === "literal" || part.type === "month") && /[年月日년월일]/u.test(part.value),
  );
  let dateText: string;
  if (cjkAffixes) {
    const suffixByType = new Map<Intl.DateTimeFormatPartTypes, string>();
    for (let index = firstDatePart; index <= lastDateToken; index++) {
      const part = parts[index];
      if (!isDateToken(part.type)) continue;
      let end = index + 1;
      while (end < parts.length && parts[end].type === "literal") end++;
      const literals = parts.slice(index + 1, end).map((literal) => literal.value).join("");
      suffixByType.set(part.type, literals.replace(/\s+$/u, ""));
    }
    const language = dateLocale.toLowerCase().split(/[-_]/u)[0];
    const fieldSeparator = language === "ko" ? " " : "";
    dateText = orderedTypes.map((type) => `${values.get(type) ?? ""}${suffixByType.get(type) ?? ""}`).join(fieldSeparator);
  } else {
    dateText = orderedTypes.map((type) => values.get(type) ?? "").join(" ");
  }
  // For non-CJK output retain the native punctuation/literals following the
  // final date token (for example en-US's comma before the time).
  const dateSuffix = parts.slice(lastDateToken + 1).map((part) => part.value).join("");
  const earlyTimeZone = timeStart < 0 ? [] : parts.slice(timeBoundary, timeStart).filter((part) => part.type === "timeZoneName");
  const tail = cjkAffixes
    ? timeSeparator + parts.slice(timeStart).map((part) => part.value).join("") + earlyTimeZone.map((part) => ` ${part.value}`).join("")
    : dateSuffix;
  return parts.slice(0, firstDatePart).map((part) => part.value).join("") + dateText + tail;
}

/** Localizes Leaflet's own popup close control, which Leaflet creates outside our popup content. */
export function localizeLeafletPopupClose(root: { querySelector?: <T extends Element>(selectors: string) => T | null } | undefined, locale?: CardLocale): void {
  const button = root?.querySelector?.<HTMLAnchorElement>("a.leaflet-popup-close-button");
  if (button) button.setAttribute("aria-label", cardText(CARD_STRINGS.map.popupClose, locale));
}
