export interface StateChangedEventLike {
  data?: { entity_id?: string; new_state?: { attributes?: Record<string, unknown> } | null };
}

const MEMBER_KEYS = ["entity_ids", "containing_entity_ids"] as const;

/** Tracks relevant HA state events without enumerating the global state map. */
export class StateUpdateTracker {
  private readonly configured = new Set<string>();
  private readonly sources = new Set<string>();
  private readonly members = new Map<string, Set<string>>();
  private readonly zones = new Set<string>();
  private readonly pending = new Set<string>();
  private readonly changedSources = new Set<string>();
  private pendingRelevant = false;
  private zonesEnabled: boolean;
  private readonly changedZoneIds = new Set<string>();

  constructor(configuredIds: Iterable<string>, sourceIds: Iterable<string>, zonesEnabled = true) {
    this.zonesEnabled = zonesEnabled;
    for (const id of configuredIds) this.configured.add(id);
    for (const id of sourceIds) this.sources.add(id);
  }

  setZonesEnabled(enabled: boolean): void {
    this.zonesEnabled = enabled;
    if (!enabled) this.zones.clear();
  }

  seedSource(id: string, attributes?: Record<string, unknown>): void {
    if (this.sources.has(id) && !this.changedSources.has(id)) this.members.set(id, this.readMembers(attributes));
  }

  seedZone(id: string): void {
    if (this.zonesEnabled && id.startsWith("zone.") && !this.changedZoneIds.has(id)) this.zones.add(id);
  }

  clearZones(): void {
    this.zones.clear();
    this.zonesEnabled = false;
  }

  handle(event: StateChangedEventLike): void {
    const id = event.data?.entity_id;
    if (!id) return;

    if (this.sources.has(id)) {
      const oldMembers = this.members.get(id) ?? new Set<string>();
      const newMembers = this.readMembers(event.data?.new_state?.attributes);
      this.members.set(id, newMembers);
      this.changedSources.add(id);
      this.pending.add(id);
      this.pendingRelevant = true;
      for (const member of oldMembers) this.pending.add(member);
      for (const member of newMembers) this.pending.add(member);
      return;
    }
    if (id.startsWith("zone.")) {
      if (!this.zonesEnabled) return;
      this.changedZoneIds.add(id);
      if (event.data?.new_state === null) this.zones.delete(id);
      else this.zones.add(id);
      this.pending.add(id);
      this.pendingRelevant = true;
      return;
    }
    if (this.isRelevant(id)) this.pending.add(id);
  }

  isRelevant(id: string): boolean {
    if (this.configured.has(id) || this.sources.has(id) || this.zones.has(id)) return true;
    for (const members of this.members.values()) if (members.has(id)) return true;
    return false;
  }

  consume(): boolean {
    const relevant = this.pendingRelevant || this.pending.size > 0;
    this.pending.clear();
    this.changedSources.clear();
    this.pendingRelevant = false;
    return relevant;
  }

  getZoneIds(): Iterable<string> {
    return this.zones;
  }

  private readMembers(attributes?: Record<string, unknown>): Set<string> {
    const result = new Set<string>();
    for (const key of MEMBER_KEYS) {
      const ids = attributes?.[key];
      if (Array.isArray(ids)) for (const id of ids) if (typeof id === "string") result.add(id);
    }
    return result;
  }
}
