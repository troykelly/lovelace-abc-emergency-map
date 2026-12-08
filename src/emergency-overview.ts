/** One explicitly selected ABC Emergency registry entry (#138). */
import { LitElement, css, html } from "lit";
import { property, state } from "lit/decorators.js";

interface Entry {
  entry_id: string;
  domain: string;
  title: string;
}
interface RegistryEntity {
  entity_id: string;
  config_entry_id: string | null;
  platform: string;
  unique_id: string;
  hidden_by?: string | null;
  disabled_by?: string | null;
}
interface EntityState {
  state: string;
  attributes: Record<string, unknown>;
}
interface OverviewHass {
  states: Record<string, EntityState>;
  entities?: unknown;
  callWS<T>(message: Record<string, unknown>): Promise<T>;
}
interface OverviewConfig {
  type: string;
  config_entry_id?: string;
  last_known_title?: string;
}
interface Model {
  ready: boolean;
  message: string;
  containment: string;
  entityIds: string[];
  countEntity?: string;
  title?: string;
}
const visible = (r: RegistryEntity, states: OverviewHass["states"]) =>
  !r.hidden_by && !r.disabled_by && !!states[r.entity_id];
const totalFor = (id: string, registry: RegistryEntity[]) =>
  registry.filter(
    (r) =>
      r.config_entry_id === id &&
      r.platform === "abcemergency" &&
      r.unique_id === `${id}_incidents_total` &&
      r.entity_id.startsWith("sensor."),
  );

export function overviewOptions(
  entries: Entry[],
  registry: RegistryEntity[],
  states: OverviewHass["states"],
) {
  const eligible = entries.filter(
    (e) =>
      e.domain === "abcemergency" &&
      totalFor(e.entry_id, registry).some((r) => visible(r, states)),
  );
  return eligible.map((e) => ({
    value: e.entry_id,
    title: e.title,
    label:
      eligible.filter((other) => other.title === e.title).length > 1
        ? `${e.title} (${e.entry_id})`
        : e.title,
  }));
}

export function resolveOverview(
  id: string | undefined,
  entries: Entry[],
  registry: RegistryEntity[],
  states: OverviewHass["states"],
): Model {
  const fail = (message: string, title?: string): Model => ({
    ready: false,
    message,
    title,
    containment: "Unknown",
    entityIds: [],
  });
  if (!id)
    return fail(
      "Select one ABC Emergency instance. If none is available, configure the ABC Emergency integration in Settings → Devices & services, then enable and show its incident count sensor. Registry access is required.",
    );
  const entry = entries.find(
    (e) => e.entry_id === id && e.domain === "abcemergency",
  );
  if (!entry)
    return fail(
      "Selected instance is no longer available. Select an instance explicitly; no other source replaces it.",
    );
  const totals = totalFor(id, registry);
  if (totals.length !== 1 || !visible(totals[0], states))
    return fail(
      "Selected instance is unavailable or its count sensor is hidden, disabled, or not permitted. Map and count are hidden.",
      entry.title,
    );
  const total = states[totals[0].entity_id];
  if (!/^\d+$/.test(total.state) || !Array.isArray(total.attributes.entity_ids))
    return fail(
      "Incident data is unavailable. Map and count are hidden to prevent stale incidents.",
      entry.title,
    );
  const containmentRows = registry.filter(
    (r) =>
      r.config_entry_id === id &&
      r.platform === "abcemergency" &&
      r.unique_id === `${id}_inside_polygon` &&
      r.entity_id.startsWith("binary_sensor."),
  );
  let containment = "Not applicable (state instance)";
  // Only an explicit state-mode summary proves containment is not applicable.
  if (
    containmentRows.length ||
    total.attributes.inside_polygon !== null ||
    total.attributes.containing_count !== null
  ) {
    const row = containmentRows[0];
    const value = total.attributes.inside_polygon;
    if (
      containmentRows.length !== 1 ||
      !visible(row, states) ||
      typeof value !== "boolean" ||
      states[row.entity_id].state !== (value ? "on" : "off")
    )
      return fail(
        "Location or containment data is unavailable. Containment: Unknown. Map and count are hidden because this location snapshot is untrusted.",
        entry.title,
      );
    containment = value ? "Yes" : "No";
  }
  const allowed = new Set(
    registry
      .filter(
        (r) =>
          r.config_entry_id === id &&
          r.platform === "abcemergency" &&
          r.entity_id.startsWith("geo_location.") &&
          visible(r, states),
      )
      .map((r) => r.entity_id),
  );
  const containing = containmentRows[0]
    ? states[containmentRows[0].entity_id].attributes.containing_entity_ids
    : [];
  const listed = [
    ...total.attributes.entity_ids,
    ...(Array.isArray(containing) ? containing : []),
  ];
  const entityIds = [
    ...new Set(
      listed.filter(
        (value): value is string =>
          typeof value === "string" && allowed.has(value),
      ),
    ),
  ];
  const incomplete =
    listed.some((value) => typeof value !== "string" || !allowed.has(value)) ||
    (containment === "Yes" && !Array.isArray(containing));
  return {
    ready: true,
    title: entry.title,
    countEntity: totals[0].entity_id,
    containment,
    message: incomplete
      ? "Some listed incidents cannot be shown; the map is incomplete. Check entity visibility and registry configuration."
      : "",
    entityIds,
  };
}

async function registries(hass: OverviewHass) {
  const [entries, entities] = await Promise.all([
    hass.callWS<Entry[]>({
      type: "config_entries/get",
      domain: "abcemergency",
    }),
    hass.callWS<RegistryEntity[]>({ type: "config/entity_registry/list" }),
  ]);
  return { entries, entities };
}

export class EmergencyOverviewStrategy extends HTMLElement {
  static registryDependencies = ["entities"];
  static getStubConfig(): OverviewConfig {
    return { type: "custom:abc-emergency-overview" };
  }
  static getConfigElement() {
    return document.createElement("abc-emergency-overview-editor");
  }
  static generate(config: OverviewConfig) {
    return {
      type: "grid",
      cards: [{ ...config, type: "custom:abc-emergency-overview-card" }],
    };
  }
}

class OverviewEditor extends LitElement {
  @property({ attribute: false }) hass?: OverviewHass;
  @state() private config: OverviewConfig =
    EmergencyOverviewStrategy.getStubConfig();
  @state() private options: ReturnType<typeof overviewOptions> = [];
  @state() private error = "";
  private registryRef?: unknown;
  setConfig(config: OverviewConfig) {
    this.config = config;
  }
  protected updated() {
    if (this.hass && this.registryRef !== this.hass.entities) {
      this.registryRef = this.hass.entities;
      void this.load();
    }
  }
  private async load() {
    try {
      const data = await registries(this.hass!);
      this.options = overviewOptions(
        data.entries,
        data.entities,
        this.hass!.states,
      );
      this.error = "";
    } catch {
      this.options = [];
      this.error =
        "Registry access failed. Check your Home Assistant permissions.";
    }
  }
  protected render() {
    return html`<label
        >ABC Emergency instance
        <select
          aria-label="ABC Emergency instance"
          .value=${this.config.config_entry_id || ""}
          @change=${(event: Event) => {
            const id = (event.target as HTMLSelectElement).value;
            this.config = {
              type: "custom:abc-emergency-overview",
              config_entry_id: id,
              last_known_title: this.options.find((o) => o.value === id)?.title,
            };
            this.dispatchEvent(
              new CustomEvent("config-changed", {
                detail: { config: this.config },
                bubbles: true,
                composed: true,
              }),
            );
          }}
        >
          <option value="" ?selected=${!this.config.config_entry_id}>
            Select an instance
          </option>
          ${this.config.config_entry_id && !this.options.some((o) => o.value === this.config.config_entry_id) ? html`<option value=${this.config.config_entry_id} selected>Previously selected instance (unavailable)</option>` : ""}${this.options.map((o) => html`<option value=${o.value} ?selected=${this.config.config_entry_id === o.value}>${o.label}</option>`)}
        </select></label
      >
      <p>
        One instance only. Duplicate titles show their registry entry identity
        in parentheses.
      </p>
      <p>
        ${this.error || (!this.options.length ? "Configure ABC Emergency in Settings → Devices & services. Enable and show its incident count sensor, then reload." : "Count reports total incidents; the map badge counts visible mapped incidents. They can differ.")}
      </p>`;
  }
  static styles = css`
    :host {
      display: block;
      color: var(--primary-text-color);
    }
    select {
      display: block;
      width: 100%;
      min-height: 44px;
      background: var(--card-background-color);
      color: var(--primary-text-color);
      font: inherit;
    }
    p {
      line-height: 1.5;
    }
  `;
}

interface CardElement extends HTMLElement {
  hass?: OverviewHass;
  setConfig(config: Record<string, unknown>): void;
}
class OverviewCard extends LitElement {
  @property({ attribute: false }) hass?: OverviewHass;
  @state() private config?: OverviewConfig;
  @state() private data?: Awaited<ReturnType<typeof registries>>;
  @state() private error = "";
  @state() private countCard?: CardElement;
  private mapCard?: CardElement;
  private mapKey = "";
  private countKey = "";
  private registryRef?: unknown;
  private loading = false;
  private generation = 0;
  setConfig(config: OverviewConfig) {
    this.config = config;
    this.data = undefined;
    this.error = "";
    this.registryRef = undefined;
    this.generation++;
  }
  getCardSize() {
    return 7;
  }
  protected updated() {
    if (!this.hass || !this.config) return;
    if (
      !this.loading &&
      (this.registryRef !== this.hass.entities || (!this.data && !this.error))
    ) {
      this.registryRef = this.hass.entities;
      this.data = undefined;
      void this.load();
    }
    if (this.mapCard) this.mapCard.hass = this.hass;
    if (this.countCard) this.countCard.hass = this.hass;
  }
  private async load() {
    this.loading = true;
    const generation = this.generation;
    try {
      const data = await registries(this.hass!);
      if (generation === this.generation) {
        this.data = data;
        this.error = "";
      }
    } catch {
      if (generation === this.generation) {
        this.data = undefined;
        this.error =
          "Registry access failed. Check Home Assistant permissions. Map and count are hidden. Reload or reconnect to retry.";
      }
    } finally {
      this.loading = false;
      this.requestUpdate();
    }
  }
  protected render() {
    if (!this.config || !this.hass) return html``;
    const model = this.data
      ? resolveOverview(
          this.config.config_entry_id,
          this.data.entries,
          this.data.entities,
          this.hass.states,
        )
      : undefined;
    if (!model?.ready) {
      // Remove the old map immediately on health or registry failure.
      this.mapCard = undefined;
      this.mapKey = "";
      this.countCard = undefined;
      this.countKey = "";
      return html`<ha-card
        ><h2>Emergency overview</h2>
        ${model?.title ? html`<h3>${model.title}</h3>` : this.config.last_known_title ? html`<p>Last-known instance title: ${this.config.last_known_title} (historical)</p>` : ""}
        <p role="status">
          ${this.error || model?.message || "Check source access… Map and count are hidden until verified."}
        </p></ha-card
      >`;
    }
    const key = JSON.stringify(model.entityIds);
    if (!this.mapCard || key !== this.mapKey) {
      this.mapCard ||= document.createElement(
        "abc-emergency-map-card",
      ) as CardElement;
      this.mapCard.setConfig({
        type: "custom:abc-emergency-map-card",
        entities: model.entityIds,
        title: "Incident map",
        show_zones: false,
      });
      this.mapKey = key;
    }
    this.mapCard.hass = this.hass;
    if (this.countKey !== model.countEntity) {
      this.countKey = model.countEntity!;
      const countKey = this.countKey;
      const host = window as unknown as {
        loadCardHelpers?: () => Promise<{
          createCardElement(config: Record<string, unknown>): CardElement;
        }>;
      };
      if (host.loadCardHelpers)
        void host
          .loadCardHelpers()
          .then((helpers) => {
            if (this.countKey !== countKey) return;
            const card = helpers.createCardElement({
              type: "tile",
              entity: countKey,
              name: "Total incidents",
            });
            card.hass = this.hass;
            this.countCard = card;
          })
          .catch(() => {
            this.error =
              "Native count card could not load. Reload Home Assistant.";
          });
    }
    return html`<ha-card
      ><h2>Emergency overview</h2>
      <h3>${model.title}</h3>
      ${this.countCard || html`<p role="status">${this.error || "Load incident count…"}</p>`}
      <p>Inside an incident area: <strong>${model.containment}</strong></p>
      <p>No does not mean safe. Follow official emergency advice.</p>
      <p>Total incidents and the map badge can differ.</p>
      ${model.message ? html`<p role="status">${model.message}</p>` : ""}${model.entityIds.length ? this.mapCard : html`<p>No visible mapped incidents for this instance.</p>`}</ha-card
    >`;
  }
  static styles = css`
    :host {
      display: block;
      min-width: 0;
      color: var(--primary-text-color);
    }
    ha-card {
      padding: 16px;
      overflow: hidden;
    }
    h2 {
      font-size: 20px;
      margin: 0 0 12px;
    }
    h3 {
      font-size: 16px;
    }
    p {
      line-height: 1.5;
    }
    abc-emergency-map-card {
      display: block;
      min-width: 0;
    }
  `;
}

if (!customElements.get("ll-strategy-section-abc-emergency-overview"))
  customElements.define(
    "ll-strategy-section-abc-emergency-overview",
    EmergencyOverviewStrategy,
  );
if (!customElements.get("abc-emergency-overview-editor"))
  customElements.define("abc-emergency-overview-editor", OverviewEditor);
if (!customElements.get("abc-emergency-overview-card"))
  customElements.define("abc-emergency-overview-card", OverviewCard);
const strategyWindow = window as unknown as {
  customStrategies?: {
    type: string;
    strategyType: string;
    name: string;
    description: string;
  }[];
};
strategyWindow.customStrategies ||= [];
if (
  !strategyWindow.customStrategies.some(
    (s) => s.type === "abc-emergency-overview" && s.strategyType === "section",
  )
)
  strategyWindow.customStrategies.push({
    type: "abc-emergency-overview",
    strategyType: "section",
    name: "Emergency overview",
    description:
      "Map, total incident count and containment for one ABC Emergency instance.",
  });
