/** One explicitly selected ABC Emergency registry entry (#138). */
import { LitElement, css, html } from "lit";
import { property, state } from "lit/decorators.js";
import { repeat } from "lit/directives/repeat.js";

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
  /** Short diagnostic heading for a failure state. */
  heading?: string;
  /** Concrete next step for the dashboard owner. */
  nextStep?: string;
  message: string;
  containment: string;
  entityIds: string[];
  countEntity?: string;
  title?: string;
  /** Listed incidents that cannot be shown on the map. */
  omitted?: number;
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
  return eligible.map((e) => {
    const twins = eligible.filter((other) => other.title === e.title);
    return {
      value: e.entry_id,
      title: e.title,
      label:
        twins.length > 1
          ? `${e.title} — ID ${shortId(
              e.entry_id,
              twins.map((t) => t.entry_id),
            )}`
          : e.title,
    };
  });
}

/**
 * Shortened registry entry identity used to tell same-title entries apart.
 * Uses the last 6 characters, or the full identity when the short form is
 * not unique among the given identities.
 */
export function shortId(id: string, among: string[] = [id]): string {
  const tail = (value: string) => (value.length > 6 ? value.slice(-6) : value);
  const unique = among.filter((other) => tail(other) === tail(id)).length === 1;
  return unique && id.length > 6 ? `…${tail(id)}` : id;
}

/** Reports only what is known about incidents missing from the map. */
function incompleteMessage(omitted: number, listMissing: boolean): string {
  const unknown =
    "The list of incidents that contain the tracked location is unavailable";
  if (!omitted)
    return listMissing
      ? `Map may be incomplete: ${unknown.toLowerCase()}.`
      : "";
  const one = omitted === 1;
  const known = `${listMissing ? "at least " : ""}${omitted} listed incident${one ? " is" : "s are"} hidden, not permitted, or not linked to this instance, so the map does not show ${one ? "it" : "them"}.`;
  return `Map incomplete: ${known}${listMissing ? ` ${unknown}, so more can be missing.` : ""}`;
}

export function resolveOverview(
  id: string | undefined,
  entries: Entry[],
  registry: RegistryEntity[],
  states: OverviewHass["states"],
): Model {
  const fail = (
    heading: string,
    message: string,
    nextStep: string,
    title?: string,
  ): Model => ({
    ready: false,
    heading,
    message,
    nextStep,
    title,
    containment: "Unknown",
    entityIds: [],
  });
  if (!id)
    return fail(
      "No instance selected",
      "This section shows one ABC Emergency instance. No instance is selected, so map and count are hidden.",
      "Edit this section and select an instance. If the list is empty, add ABC Emergency in Settings → Devices & services, then enable and show its incident count sensor.",
    );
  const entry = entries.find(
    (e) => e.entry_id === id && e.domain === "abcemergency",
  );
  if (!entry)
    return fail(
      "Selected instance removed",
      "The selected ABC Emergency instance is no longer in Home Assistant. No other instance replaces it. Map and count are hidden.",
      "Edit this section and select an available instance. If you add the integration again, it gets a new ID: you must then select it here.",
    );
  const totals = totalFor(id, registry);
  if (totals.length !== 1 || !visible(totals[0], states))
    return fail(
      "Count sensor not available",
      "The incident count sensor of this instance is hidden, disabled, missing or not permitted. Map and count are hidden.",
      "In Settings → Devices & services → ABC Emergency, enable and show the total incidents sensor, then reload.",
      entry.title,
    );
  const total = states[totals[0].entity_id];
  if (!/^\d+$/.test(total.state) || !Array.isArray(total.attributes.entity_ids))
    return fail(
      "Incident data unavailable",
      "The instance did not report a current incident list. Map and count are hidden to prevent stale incidents.",
      "Check the ABC Emergency integration status and logs. The section updates when data returns.",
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
        "Location unknown",
        "Containment: Unknown. Location or containment data is unavailable or inconsistent. Map and count are hidden because this location snapshot is not trusted. Unknown does not mean safe.",
        "Check the tracked person or zone location and the inside-incident-area sensor. The section updates when data returns.",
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
  const omitted = new Set(
    listed.filter((value) => typeof value !== "string" || !allowed.has(value)),
  ).size;
  const listMissing = containment === "Yes" && !Array.isArray(containing);
  return {
    ready: true,
    title: entry.title,
    countEntity: totals[0].entity_id,
    containment,
    omitted,
    message: incompleteMessage(omitted, listMissing),
    entityIds,
  };
}

/** Advice that matches the containment value; never implies safety. */
export function containmentAdvice(containment: string): string {
  if (containment === "Yes")
    return "The location this instance tracks is inside at least one incident area. Follow official emergency advice now.";
  if (containment === "No")
    return "No means the location this instance tracks is not inside a mapped incident area. It does not mean safe, and it says nothing about other locations. Follow official emergency advice.";
  if (containment.startsWith("Not applicable"))
    return "This instance covers a whole state, not one location, so containment does not apply. Follow official emergency advice.";
  return "Unknown does not mean safe. Follow official emergency advice.";
}

function identity(
  title: string | undefined,
  config: OverviewConfig,
  entries: Entry[] = [],
) {
  const id = config.config_entry_id;
  // Same-title entries share one suffix rule with the editor.
  const among = title
    ? entries.filter((e) => e.title === title).map((e) => e.entry_id)
    : [];
  const short = (value: string) =>
    shortId(value, among.includes(value) ? among : [value]);
  if (title)
    return html`<p class="identity">
      Instance:
      <strong>${title}</strong
      >${id ? html` <span class="id">(ID ${short(id)})</span>` : ""}
    </p>`;
  if (config.last_known_title)
    return html`<p class="identity">
      Last-known instance title: ${config.last_known_title}
      (historical)${id ? html`, <span class="id">ID ${short(id)}</span>` : ""}
    </p>`;
  return "";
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
  private select(id: string) {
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
  }
  protected render() {
    const selected = this.config.config_entry_id;
    const choices = [...this.options];
    if (selected && !choices.some((o) => o.value === selected))
      choices.unshift({
        value: selected,
        title: "",
        label: `Previously selected instance (unavailable) — ID ${shortId(selected)}`,
      });
    // Radios keep every choice, and its identity, visible without a popup.
    return html`<fieldset>
        <legend>ABC Emergency instance</legend>
        ${repeat(
          choices,
          // Keyed: a row must never be reused for another entry.
          (o) => o.value,
          (o) =>
            html`<label
              ><input
                type="radio"
                name="instance"
                value=${o.value}
                .checked=${selected === o.value}
                @change=${() => this.select(o.value)}
              />
              <span>${o.label}</span></label
            >`,
        )}
        ${choices.length ? "" : html`<p>No instance is available.</p>`}
      </fieldset>
      <p>
        One instance only. When two instances have the same title, each option
        ends with "ID" and the last characters of its internal ID. To tell them
        apart by name, rename one in Settings → Devices & services → ABC
        Emergency.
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
    fieldset {
      border: 1px solid var(--secondary-text-color);
      border-radius: 8px;
      margin: 0;
      padding: 4px 12px;
    }
    label {
      display: flex;
      align-items: center;
      gap: 12px;
      min-height: 44px;
      overflow-wrap: anywhere;
      cursor: pointer;
    }
    input {
      width: 20px;
      height: 20px;
      flex: none;
      margin: 0;
      accent-color: var(--primary-color);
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
      const heading = this.error
        ? "Registry access failed"
        : model?.heading || "Checking source access";
      return html`<ha-card
        ><h2 id="title">Emergency overview</h2>
        ${identity(model?.title, this.config, this.data?.entries)}
        <div class="diagnostic" role="status" aria-labelledby="diag">
          <h3 id="diag">${heading}</h3>
          <p>
            ${this.error || model?.message || "Map and count are hidden until the source is verified."}
          </p>
          ${!this.error && model?.nextStep ? html`<p><strong>Next step:</strong> ${model.nextStep}</p>` : ""}
        </div></ha-card
      >`;
    }
    const key = JSON.stringify([model.entityIds, !!model.message]);
    if (!this.mapCard || key !== this.mapKey) {
      this.mapCard ||= document.createElement(
        "abc-emergency-map-card",
      ) as CardElement;
      this.mapCard.setConfig({
        type: "custom:abc-emergency-map-card",
        entities: model.entityIds,
        title: model.message ? "Incident map (incomplete)" : "Incident map",
        show_zones: false,
      });
      this.mapKey = key;
    }
    this.mapCard.classList.toggle("incomplete", !!model.message);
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
              // Theme text colour keeps the icon above 3:1 contrast (#138).
              color: "var(--primary-text-color)",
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
      ><h2 id="title">Emergency overview</h2>
      ${identity(model.title, this.config, this.data?.entries)}
      ${this.countCard || html`<p role="status">${this.error || "Loading incident count…"}</p>`}
      <p class="containment">
        Tracked location inside an incident area:
        <strong>${model.containment}</strong>
      </p>
      <p class="advice">${containmentAdvice(model.containment)}</p>
      <p class="note">
        Total incidents counts every incident this instance reports. The map
        badge counts visible mapped incidents. They can differ.
      </p>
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
      margin: 0 0 4px;
    }
    p {
      line-height: 1.5;
    }
    .identity {
      color: var(--secondary-text-color);
      margin: 0 0 12px;
    }
    .id {
      white-space: nowrap;
    }
    .diagnostic {
      border-inline-start: 4px solid var(--warning-color, #b45309);
      padding-inline-start: 12px;
    }
    /* An incomplete map must not show a clear status line (#138). */
    abc-emergency-map-card.incomplete::part(source-status-populated) {
      display: none;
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
