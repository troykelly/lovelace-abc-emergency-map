/**
 * Incident badge state for #128.
 *
 * The count is the number of unique incident IDs. An incident is "new" only
 * when it first appears after the initial render, and only for the
 * NEW_INCIDENT_THRESHOLD_MS window. Incidents present at the first update are
 * the baseline and are never new.
 */

import { NEW_INCIDENT_THRESHOLD_MS } from "./types";
import { CARD_STRINGS, cardFormat, cardText } from "./card-strings";
import type { CardLocale } from "./ha-locale";

export interface IncidentBadgeState {
  /** Number of unique incidents currently present. */
  count: number;
  /** Number of incidents that appeared after the first render, within the window. */
  newCount: number;
}

export class IncidentBadgeTracker {
  /** Whether the baseline (first render) has been taken. */
  private _hasBaseline = false;
  /** Incident IDs present at the baseline or seen since. */
  private _known = new Set<string>();
  /** Time (ms) at which each post-baseline incident first appeared. */
  private _firstSeen = new Map<string, number>();

  constructor(private readonly _now: () => number = Date.now) {}

  /**
   * Updates the tracker with the current incident IDs and returns the badge
   * state. The first call only sets the baseline, so its incidents are not new.
   */
  public update(ids: Iterable<string>): IncidentBadgeState {
    const current = new Set(ids);
    const now = this._now();

    if (!this._hasBaseline) {
      this._hasBaseline = true;
      this._known = current;
    } else {
      // Incidents are never forgotten, so a feed that empties and refills
      // (for example on reconnect) does not label its incidents as new.
      for (const id of current) {
        if (!this._known.has(id)) {
          this._known.add(id);
          this._firstSeen.set(id, now);
        }
      }
    }

    let newCount = 0;
    for (const id of current) {
      const seen = this._firstSeen.get(id);
      if (seen !== undefined && now - seen <= NEW_INCIDENT_THRESHOLD_MS) {
        newCount++;
      }
    }

    return { count: current.size, newCount };
  }
}

export type BadgePosition = "top-left" | "top-right" | "bottom-left" | "bottom-right";

const BADGE_POSITIONS: readonly BadgePosition[] = ["top-left", "top-right", "bottom-left", "bottom-right"];

/** Resolves a configured badge position; unknown values use top-right. */
export function resolveBadgePosition(value: unknown): BadgePosition {
  return BADGE_POSITIONS.includes(value as BadgePosition) ? (value as BadgePosition) : "top-right";
}

/** Text parts of the badge. newText is null when no "new" suffix applies. */
export function badgeLabel(
  state: IncidentBadgeState,
  showNewIndicator: boolean,
  locale?: CardLocale,
): { count: string; newText: string | null } {
  const count = locale?.language?.toLowerCase().startsWith("fr")
    ? state.count === 0
      ? cardText(CARD_STRINGS.map.markerCountZero, locale)
      : state.count === 1
        ? cardText(CARD_STRINGS.map.markerCountOne, locale)
        : cardFormat(CARD_STRINGS.map.markerCountMany, locale, { count: state.count })
    : String(state.count);
  const newText = showNewIndicator && state.newCount > 0
    ? locale?.language?.toLowerCase().startsWith("fr") ? `+${state.newCount} nouveau${state.newCount > 1 ? "x" : ""}` : `+${state.newCount} new`
    : null;
  return { count, newText };
}
