import type { ABCEmergencyMapCardConfig } from "./types";

/** Camera participation only; never filters incidents or their details. */
export function participatesInLocalFit(
  attributes: Record<string, unknown>,
  config: Pick<ABCEmergencyMapCardConfig, "fit_excluded_event_types">
): boolean {
  const type = attributes.event_type;
  return typeof type !== "string" ||
    !config.fit_excluded_event_types?.includes(type);
}
