/**
 * Card Editor for ABC Emergency Map Card
 *
 * Provides a visual configuration interface for the card in the Lovelace UI.
 */

import { LitElement, html, css, TemplateResult, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import type { HomeAssistant } from "custom-card-helpers";
import type {
  ABCEmergencyMapCardConfig,
  TileProviderId,
  DarkModeSetting,
  AlertColorPreset,
  AlertLevel,
  ConfigWarning,
} from "./types";
import { ALERT_COLOR_PRESETS, ALERT_COLORS, validateVisibilityConfig } from "./types";
import { NativeGeoLocationSourceIndex } from "./entity-markers";
import { NativeSourceSubscription } from "./native-source-subscription";
import { cardNumber, french } from "./ha-locale";
import { updateEditorFieldTheme } from "./editor-field-theme";
import { readableOn } from "./contrast";

/** Available tile provider options */
const TILE_PROVIDERS: { value: TileProviderId; en: string; fr: string }[] = [
  { value: "none", en: "No basemap (default)", fr: "Aucun fond de carte (par défaut)" },
  { value: "osm", en: "OpenStreetMap", fr: "OpenStreetMap" },
  { value: "cartodb", en: "CARTO (requires API key)", fr: "CARTO (clé d’API requise)" },
  { value: "mapbox", en: "Mapbox (requires API key)", fr: "Mapbox (clé d’API requise)" },
  { value: "homeassistant", en: "Home Assistant (experimental)", fr: "Home Assistant (expérimental)" },
  { value: "custom", en: "Custom URL", fr: "URL personnalisée" },
];

/** Dark mode setting options */
const DARK_MODE_OPTIONS: { value: DarkModeSetting; en: string; fr: string }[] = [
  { value: "auto", en: "Auto (from Home Assistant)", fr: "Auto (selon Home Assistant)" },
  { value: "light", en: "Always Light", fr: "Toujours clair" },
  { value: "dark", en: "Always Dark", fr: "Toujours sombre" },
];

/** Alert color preset options */
const ALERT_COLOR_PRESET_OPTIONS: { value: AlertColorPreset | "custom"; en: string; fr: string }[] = [
  { value: "australian", en: "Australian Warning System (Default)", fr: "Australie (par défaut)" },
  { value: "us_nws", en: "US National Weather Service", fr: "États-Unis (NWS)" },
  { value: "eu_meteo", en: "European Meteorological", fr: "Europe (services météo)" },
  { value: "high_contrast", en: "High Contrast (Accessibility)", fr: "Contraste élevé (accessibilité)" },
  { value: "custom", en: "Custom Colors", fr: "Couleurs personnalisées" },
];

/** Alert level labels for the color editor */
const ALERT_LEVEL_LABELS: { level: AlertLevel; en: string; fr: string }[] = [
  { level: "extreme", en: "Emergency Warning", fr: "Alerte d’urgence" },
  { level: "severe", en: "Watch and Act", fr: "Surveillez la situation et agissez" },
  { level: "moderate", en: "Advice", fr: "Conseils" },
  { level: "minor", en: "Information", fr: "Information" },
];

/**
 * Editor text of validateVisibilityConfig warnings, by id. It names the options as
 * the editor shows them; the shared messages name the YAML keys.
 */
const WARNING_TEXT: Record<string, { message: { en: string; fr: string }; suggestion: { en: string; fr: string } }> = {
  "hide-markers-no-effect": {
    message: {
      en: "\"Hide Markers for Polygons\" has no effect when \"Show Warning Areas\" is off.",
      fr: "L’option «\u00a0Masquer les repères si un périmètre est tracé\u00a0» n’a aucun effet quand l’option «\u00a0Afficher les périmètres d’alerte\u00a0» est désactivée.",
    },
    suggestion: {
      en: "Without warning areas, incidents can only appear as markers. Turn off the first option or turn on the second.",
      fr: "Sans périmètres, les incidents ne peuvent s’afficher que sous forme de repères. Désactivez la première option ou activez la seconde.",
    },
  },
};

@customElement("abc-emergency-map-card-editor")
export class ABCEmergencyMapCardEditor extends LitElement {
  @property({ attribute: false }) public hass!: HomeAssistant;
  @state() private _config?: ABCEmergencyMapCardConfig;

  static styles = css`
    .editor-container {
      padding: 16px;
    }

    .section {
      margin-bottom: 24px;
    }

    .section-title {
      font-weight: 500;
      margin-bottom: 12px;
      color: var(--primary-text-color);
      border-bottom: 1px solid var(--divider-color);
      padding-bottom: 8px;
    }

    .form-row {
      margin-bottom: 16px;
    }

    .form-row-inline {
      display: flex;
      gap: 16px;
      margin-bottom: 16px;
    }

    .form-row-inline > * {
      flex: 1;
    }

    ha-textfield,
    ha-select {
      width: 100%;
    }

    /* One colour for the field lines and all focus rings (#351, #348): the dialog's
       text colour, because the outline, divider and field line colours of a theme can
       be too faint. A text colour with an alpha of 0.5 or less is replaced by
       #767676 (118), which is at least 3:1 on light and on dark dialogs. When the
       text colour is not a colour, is empty or is currentColor, each user gets its
       own colour instead. For that, a var() of --field-ring must not be in a
       shorthand with the width and the style. */
    :host {
      --field-ring: var(--primary-text-color);
    }

    @supports (color: rgb(from red calc(r * clamp(0, (alpha - 0.5) * 1000000, 1)) g b / alpha)) {
      :host {
        --field-ring-on: clamp(0, (alpha - 0.5) * 1000000, 1);
        --field-ring: rgb(from var(--primary-text-color) calc(118 + (r - 118) * var(--field-ring-on))
          calc(118 + (g - 118) * var(--field-ring-on)) calc(118 + (b - 118) * var(--field-ring-on)) / max(alpha, 1 - var(--field-ring-on)));
      }
    }

    /* Filled, with one line at the bottom, like the Home Assistant fields beside them. */
    .native-field {
      position: relative;
      width: 100%;
    }

    .native-field::after {
      content: "";
      position: absolute;
      inset: 0;
      pointer-events: none;
      color: #767676;
      border-bottom: 1px solid;
      border-bottom-color: color-mix(in srgb, var(--field-ring) 70%, currentColor);
    }

    .native-field:hover::after,
    .native-field:focus-within::after {
      border-bottom-width: 2px;
      border-bottom-color: var(--field-ring);
    }

    .native-field:focus-within::after {
      border-radius: 4px 4px 0 0;
      outline: 2px solid;
      outline-color: var(--field-ring);
      outline-offset: 2px;
    }

    .native-field:has(:disabled)::after {
      border-bottom-style: dotted;
    }

    .native-control {
      display: block;
      box-sizing: border-box;
      width: 100%;
      height: 56px;
      padding: 0 16px;
      border: 0;
      border-radius: 4px 4px 0 0;
      outline: none;
      /* The ink that belongs to the field fill: a theme can set both. */
      color: var(--mdc-text-field-ink-color, var(--primary-text-color));
      background: var(--mdc-text-field-fill-color, var(--secondary-background-color, #f5f5f5));
      font: inherit;
    }

    @media (forced-colors: active) {
      .color-row .color-input {
        color: FieldText;
        caret-color: FieldText;
        background: Field;
      }
    }

    .native-select::before {
      content: "";
      position: absolute;
      inset-inline-end: 12px;
      top: calc(50% - 2px);
      border: 5px solid transparent;
      border-bottom: 0;
      border-top-color: var(--editor-ink, currentColor);
      pointer-events: none;
    }

    select.native-control {
      appearance: none;
      font-size: 14px;
      padding-inline: 12px 28px;
      min-width: 0;
    }

    .native-field:not(.color-row *) .native-control {
      color: var(--editor-ink, var(--primary-text-color));
    }

    .native-field:not(.color-row *) .native-control::placeholder,
    .native-field:not(.color-row *) .native-control:disabled {
      color: var(--editor-placeholder, var(--editor-ink, currentColor));
    }

    .native-field:not(.color-row *)::after {
      border-bottom-color: var(--editor-boundary, currentColor);
      outline-color: var(--editor-focus, currentColor);
    }

    @media (forced-colors: active) {
      .native-select::before {
        forced-color-adjust: none;
        border-top-color: ButtonText;
      }
      .native-field:not(.color-row *)::after {
        border-bottom-color: ButtonText;
        outline-color: Highlight;
      }
    }

    .native-control:disabled {
      color: var(--mdc-text-field-label-ink-color, var(--secondary-text-color));
      cursor: not-allowed;
    }

    .native-control::placeholder {
      color: var(--mdc-text-field-label-ink-color, var(--secondary-text-color));
      opacity: 1;
    }

    /* The open list is not on the dialog, so a translucent theme colour cannot fill it.
       Its fill is computed from the text colour, as for the incident count (#336). */
    .native-control option {
      color: CanvasText;
      background: Canvas;
    }

    @supports (color: color(from red srgb-linear clamp(0, (0.5 - r) * 1000000, 1) g b / 1)) {
      .native-control option {
        --option-luminance: (0.2126 * r + 0.7152 * g + 0.0722 * b);
        --option-fill: calc(clamp(0, (0.179 - var(--option-luminance)) * 1000000, 1) +
          clamp(0, (var(--option-luminance) - 0.228) * 1000000, 0.0116122));
        color: rgb(from var(--primary-text-color, #141414) r g b / 1);
        background: color(from currentColor srgb-linear var(--option-fill) var(--option-fill) var(--option-fill) / 1);
      }
    }

    .editor-container .form-row:has(.input-with-unit) .input-label,
    .native-control-label {
      display: block;
      margin-bottom: 6px;
      color: var(--editor-label, var(--primary-text-color));
      font-size: 14px;
    }

    .editor-container .form-row:has(.input-with-unit) .toggle-description,
    .editor-container .form-row:has(.input-with-unit) .unit-label {
      color: var(--editor-help, var(--secondary-text-color));
    }

    .native-control-help {
      margin-top: 4px;
      color: var(--editor-help, var(--secondary-text-color));
      font-size: 12px;
    }

    .native-control-help a {
      color: inherit;
    }

    /* Without a usable text colour the ring takes the link's own colour, which is
       that of the help text. */
    .native-control-help a:focus-visible {
      outline: 2px solid;
      outline-color: var(--editor-focus, var(--field-ring));
      outline-offset: 2px;
      border-radius: 2px;
    }

    ha-entity-picker {
      width: 100%;
    }

    .source-options {
      display: grid;
      gap: 8px;
    }

    .source-option {
      display: flex;
      align-items: center;
      gap: 10px;
      min-height: 40px;
      color: var(--primary-text-color);
    }

    .toggle-row {
      display: flex;
      gap: 12px;
      justify-content: space-between;
      align-items: center;
      padding: 8px 0;
    }

    .toggle-label {
      font-size: 14px;
    }

    .toggle-description {
      font-size: 12px;
      color: var(--secondary-text-color);
    }

    .slider-row {
      margin-bottom: 16px;
    }

    /* A slider after a switch keeps the switch rows' distance. */
    .toggle-row + .slider-row {
      margin-top: 8px;
    }

    .slider-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 8px;
    }

    .slider-label {
      font-size: 14px;
    }

    .slider-value {
      font-size: 14px;
      font-weight: 500;
      color: var(--primary-text-color);
    }

    ha-slider {
      width: 100%;
    }

    /* The caption above is the visible label; this one stays as the accessible name. */
    ha-slider::part(label) {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }

    .source-help {
      padding: 12px;
      background: var(--card-background-color, #f5f5f5);
      border-radius: 4px;
      margin-top: 8px;
    }

    .help-text {
      font-size: 12px;
      color: var(--secondary-text-color);
      margin-bottom: 8px;
    }

    .help-list {
      margin: 0;
      padding-left: 20px;
      font-size: 12px;
      color: var(--secondary-text-color);
    }

    .help-list li {
      margin-bottom: 4px;
    }

    .help-list code {
      background: var(--code-background-color, rgba(0,0,0,0.1));
      padding: 2px 4px;
      border-radius: 2px;
      font-family: monospace;
      font-size: 11px;
    }

    .color-row {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-bottom: 12px;
    }

    .color-swatch {
      width: 32px;
      height: 32px;
      border-radius: 4px;
      border: 1px solid var(--divider-color);
      flex-shrink: 0;
    }

    .color-label {
      flex: 1;
      font-size: 14px;
      text-wrap: balance;
    }

    /* The hex fields are the filled fields above, in a compact size (#348). */
    .color-row .native-field {
      width: 88px;
      flex: none;
    }

    .color-row .native-control {
      height: 32px;
      padding: 0 8px;
      font-family: monospace;
      font-size: 12px;
    }

    .color-picker-wrapper {
      position: relative;
    }

    .color-picker {
      width: 32px;
      height: 32px;
      padding: 0;
      border: none;
      border-radius: 4px;
      cursor: pointer;
    }

    /* The ring of the fields (#348). The colour of the picker shows nothing but
       the ring when the text colour is unusable. */
    .color-picker:focus-visible {
      color: #767676;
      outline: 2px solid;
      outline-color: var(--field-ring);
      outline-offset: 2px;
    }

    .color-preview-row {
      display: flex;
      gap: 8px;
      margin-top: 12px;
      padding: 8px;
      background: var(--card-background-color);
      border-radius: 4px;
    }

    .color-preview-swatch {
      flex: 1;
      height: 24px;
      border-radius: 4px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 10px;
      font-weight: 500;
    }

    .config-warning {
      padding: 12px;
      margin: 8px 0;
      border-radius: 4px;
      font-size: 13px;
    }

    .config-warning.severity-warning {
      background-color: rgba(255, 152, 0, 0.1);
      border-left: 4px solid #ff9800;
    }

    .config-warning.severity-info {
      background-color: rgba(33, 150, 243, 0.1);
      border-left: 4px solid #2196f3;
    }

    .config-warning-message {
      color: var(--primary-text-color);
      margin-bottom: 4px;
    }

    .config-warning-suggestion {
      color: var(--secondary-text-color);
      font-size: 12px;
    }

    .input-header {
      margin-bottom: 8px;
    }

    .input-label {
      font-size: 14px;
    }

    .input-with-unit {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .unit-label {
      font-size: 14px;
      color: var(--secondary-text-color);
      min-width: 50px;
    }
  `;

  public setConfig(config: ABCEmergencyMapCardConfig): void {
    this._config = config;
  }

  private _nativeSourceIndex?: NativeGeoLocationSourceIndex;
  private _nativeSourceSubscription = new NativeSourceSubscription();
  private _fieldThemeObserver?: MutationObserver;
  private _fieldThemeTargets: Element[] = [];

  public connectedCallback(): void {
    super.connectedCallback();
    this._ensureNativeSourceSubscription();
    this._bindFieldThemeObserver();
  }

  public disconnectedCallback(): void {
    super.disconnectedCallback();
    this._fieldThemeObserver?.disconnect();
    this._fieldThemeObserver = undefined;
    this._fieldThemeTargets = [];
    this._nativeSourceSubscription.stop();
    this._nativeSourceIndex = undefined;
  }

  protected updated(): void {
    this._bindFieldThemeObserver();
    this._refreshFieldTheme();
    void this._connectEditorAccessibility();
  }

  private async _connectEditorAccessibility(): Promise<void> {
    const controls = this.shadowRoot?.querySelectorAll<HTMLElement & { updateComplete?: Promise<unknown> }>(
      "ha-switch[aria-describedby], ha-select, ha-slider[aria-valuetext]"
    );
    if (!controls) return;
    await Promise.all([...controls].map(async (control) => {
      if (!customElements.get(control.localName)) await customElements.whenDefined(control.localName);
      await control.updateComplete;
      if (!control.isConnected) return;
      const root = control.shadowRoot;
      if (control.localName === "ha-switch") {
        const id = control.getAttribute("aria-describedby");
        const help = id ? this.shadowRoot?.getElementById(id) : undefined;
        // The actual control is in the switch's shadow root. The reflected
        // relationship can point from that root to visible help in the editor.
        const input = root?.querySelector<HTMLInputElement>('input[role="switch"]');
        if (input && help && "ariaDescribedByElements" in input) input.ariaDescribedByElements = [help];
      } else if (control.localName === "ha-slider") {
        const slider = root?.querySelector<HTMLElement>('[role="slider"]');
        const help = this.shadowRoot?.getElementById(control.getAttribute("aria-describedby") ?? "");
        if (slider && help && "ariaDescribedByElements" in slider) {
          // Chromium may omit the formatted value of a custom range in AX.
          // Include the visible zero label there too, but do not repeat numbers.
          const value = control.closest(".slider-row")?.querySelector(".slider-value");
          slider.ariaDescribedByElements = value && slider.getAttribute("aria-valuenow") === "0" ? [value, help] : [help];
        }
      } else {
        for (const icon of root?.querySelectorAll(".mdc-select__dropdown-icon-graphic") ?? []) {
          icon.setAttribute("aria-hidden", "true");
        }
      }
    }));
  }

  private _refreshFieldTheme(): void {
    this._updateColorInputInk();
    updateEditorFieldTheme(this);
  }

  private _bindFieldThemeObserver(): void {
    const targets: Element[] = [this];
    const owner = this.getRootNode();
    for (let node: Element | null = this.assignedSlot ?? this.parentElement ?? (owner instanceof ShadowRoot ? owner.host : null); node;) {
      targets.push(node);
      const root = node.getRootNode();
      node = node.assignedSlot ?? node.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
    }
    const uniqueTargets = [...new Set(targets)];
    if (uniqueTargets.length === this._fieldThemeTargets.length && uniqueTargets.every((target, index) => target === this._fieldThemeTargets[index])) return;
    this._fieldThemeObserver?.disconnect();
    this._fieldThemeObserver ??= new MutationObserver(() => this._refreshFieldTheme());
    this._fieldThemeTargets = uniqueTargets;
    for (const target of uniqueTargets) {
      this._fieldThemeObserver.observe(target, { attributes: true, attributeFilter: ["style", "class"] });
    }
  }

  private _updateColorInputInk(): void {
    for (const input of this.shadowRoot?.querySelectorAll<HTMLInputElement>(".color-input") ?? []) {
      const fill = getComputedStyle(input).backgroundColor;
      const match = /^rgba?\(\s*([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(fill);
      if (!match) {
        input.style.removeProperty("color");
        input.style.removeProperty("caret-color");
        continue;
      }
      const alphaText = match[4];
      const alpha = alphaText?.endsWith("%") ? Number(alphaText.slice(0, -1)) / 100 : alphaText === undefined ? 1 : Number(alphaText);
      if (alpha !== 1) {
        input.style.removeProperty("color");
        input.style.removeProperty("caret-color");
        continue;
      }
      const luminance = (value: number) => {
        const channel = value / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      };
      const light = 0.2126 * luminance(Number(match[1])) + 0.7152 * luminance(Number(match[2])) + 0.0722 * luminance(Number(match[3]));
      const blackContrast = (light + 0.05) / 0.05;
      const whiteContrast = 1.05 / (light + 0.05);
      const ink = blackContrast >= whiteContrast ? "#000" : "#fff";
      input.style.color = ink;
      input.style.caretColor = ink;
    }
  }

  protected render(): TemplateResult {
    if (!this.hass || !this._config) {
      return html``;
    }

    const tileHelp = this._tileProviderHelp();
    return html`
      <div class="editor-container">
        <!-- Basic Settings -->
        <div class="section">
          <div class="section-title">${this._t("Basic Settings", "Paramètres généraux")}</div>

          <div class="form-row">
            <ha-textfield
              label=${this._t("Title", "Titre")}
              .value=${this._config.title || ""}
              @input=${this._valueChanged}
              .configKey=${"title"}
            ></ha-textfield>
          </div>

          <div class="form-row">
            <ha-entity-picker
              .hass=${this.hass}
              .value=${this._config.entity || ""}
              .label=${this._t("Primary Entity (optional)", "Entité principale (facultatif)")}
              .includeDomains=${["person", "device_tracker", "geo_location"]}
              @value-changed=${this._entityChanged}
              allow-custom-entity
            ></ha-entity-picker>
          </div>
        </div>

        <!-- Map Settings -->
        <div class="section">
          <div class="section-title">${this._t("Map Settings", "Fond de carte et cadrage")}</div>

          ${this._renderSlider(
            this._t("Default Zoom", "Zoom par défaut"),
            "default_zoom",
            this._config.default_zoom ?? 10,
            1,
            20
          )}

          <div class="form-row">
            <label class="native-control-label" for="tile-provider">${this._t("Tile Provider", "Fournisseur du fond de carte")}</label>
            <div class="native-field native-select"><select id="tile-provider" class="native-control" aria-describedby=${tileHelp ? "tile-provider-help" : nothing}
              @change=${this._tileProviderChanged}>
              ${TILE_PROVIDERS.map((provider) => html`<option value=${provider.value} ?selected=${(this._config?.tile_provider || "none") === provider.value}>${this._t(provider.en, provider.fr)}</option>`)}
            </select></div>
            ${tileHelp ? html`<div class="native-control-help" id="tile-provider-help">${tileHelp}</div>` : nothing}
          </div>

          ${this._config.tile_provider === "cartodb"
            ? this._renderApiKey("carto_api_key", this._t("CARTO API Key", "Clé d’API CARTO"), [
                french(this.hass?.locale)
                  ? html`Obtenez une clé gratuite sur <a href="https://carto.com/basemaps/apikey/" target="_blank" rel="noopener noreferrer">carto.com/basemaps/apikey</a>.`
                  : html`Get a free key at <a href="https://carto.com/basemaps/apikey/" target="_blank" rel="noopener noreferrer">carto.com/basemaps/apikey</a>.`,
                this._keyVisibility(),
                this._t("If the map shows \"API KEY REQUIRED\", CARTO did not accept the key.", "Si le fond de carte affiche «\u00a0API KEY REQUIRED\u00a0», CARTO n’a pas accepté la clé."),
              ])
            : nothing}

          ${this._config.tile_provider === "mapbox"
            ? this._renderApiKey("api_key", this._t("Mapbox API Key", "Clé d’API Mapbox"), [
                french(this.hass?.locale)
                  ? html`Utilisez comme clé un jeton public (commençant par «\u00a0pk.\u00a0») obtenu sur <a href="https://console.mapbox.com/account/access-tokens/" target="_blank" rel="noopener noreferrer">console.mapbox.com</a>.`
                  : html`Use a public token (starts with "pk.") from <a href="https://console.mapbox.com/account/access-tokens/" target="_blank" rel="noopener noreferrer">console.mapbox.com</a> as the key.`,
                this._keyVisibility(),
              ])
            : nothing}

          ${this._config.tile_provider === "custom"
            ? html`
                <div class="form-row">
                  <ha-textfield
                    label=${this._t("Custom Tile URL", "URL des tuiles personnalisées")}
                    .value=${this._config.tile_url || ""}
                    @input=${this._valueChanged}
                    .configKey=${"tile_url"}
                    placeholder="https://{s}.tile.example.com/{z}/{x}/{y}.png"
                  ></ha-textfield>
                </div>
              `
            : nothing}

          <div class="form-row">
            <label class="native-control-label" for="theme-mode">${this._t("Theme Mode", "Mode du thème")}</label>
            <div class="native-field native-select"><select id="theme-mode" class="native-control"
              @change=${this._darkModeChanged}>
              ${DARK_MODE_OPTIONS.map((mode) => html`<option value=${mode.value}
                ?selected=${this._normalizeDarkMode(this._config?.dark_mode) === mode.value}>${this._t(mode.en, mode.fr)}</option>`)}
            </select></div>
          </div>

          ${this._renderToggle(
            this._t("Auto-fit Bounds", "Cadrage automatique"),
            this._t("Automatically zoom to show all entities", "Ajuster la vue pour afficher toutes les entités"),
            "auto_fit",
            this._config.auto_fit ?? true
          )}
        </div>

        <!-- Display Options -->
        <div class="section">
          <div class="section-title">${this._t("Display Options", "Éléments affichés")}</div>

          ${this._renderToggle(
            this._t("Show Zones", "Afficher les zones"),
            this._t("Display Home Assistant zones on map", "Zones définies dans Home Assistant"),
            "show_zones",
            this._config.show_zones ?? true
          )}

          ${this._renderToggle(
            this._t("Show Warning Areas", "Afficher les périmètres d’alerte"),
            this._t("Draw incident boundaries, such as fire and flood areas", "Contours des incidents\u00a0: feux, inondations, etc."),
            "show_warning_levels",
            this._config.show_warning_levels ?? true
          )}

          ${this._renderToggle(
            this._t("Hide Markers for Polygons", "Masquer les repères si un périmètre est tracé"),
            this._t("Don't show point markers for incidents with polygon boundaries", "Le périmètre tracé remplace alors le repère de l’incident"),
            "hide_markers_for_polygons",
            this._config.hide_markers_for_polygons ?? true
          )}

          ${this._renderOptionalSlider(
            this._t("Marker Minimum Zoom", "Zoom minimal des repères"),
            this._t("Only show markers when zoomed in (0 = always visible)", "Masquer les repères en dessous de ce niveau de zoom (0\u00a0=\u00a0toujours visibles)"),
            "marker_min_zoom",
            this._config.marker_min_zoom,
            0,
            20
          )}

          ${this._renderNumberInputWithUnit(
            this._t("Polygon Size Threshold", "Seuil de taille pour le repère"),
            this._t("Show markers for polygons larger than this (0 = disabled)", "Ajouter un repère si le périmètre atteint cette dimension (0\u00a0=\u00a0désactivé)"),
            "marker_polygon_threshold",
            this._config.marker_polygon_threshold,
            this._t("meters", "mètres"),
            0,
            100000,
            500
          )}

          ${this._renderConfigWarnings()}

          ${this._renderToggle(
            this._t("Group Markers", "Regrouper les repères"),
            this._t("Keep warnings at the same place reachable with linked controls below and above the map", "Les alertes situées au même endroit restent accessibles grâce aux boutons placés au-dessus et en dessous de la carte"),
            "group_markers",
            this._config.group_markers ?? false
          )}

          ${this._renderToggle(
            this._t("Show History Trails", "Afficher les trajets"),
            this._t("Display movement history for entities", "Historique des déplacements des entités"),
            "show_history",
            this._config.show_history ?? false
          )}

          ${this._config.show_history
            ? this._renderSlider(
                this._t("History Hours", "Heures à afficher"),
                "hours_to_show",
                this._config.hours_to_show ?? 24,
                1,
                168
              )
            : nothing}

          ${this._renderToggle(
            this._t("Show Incident Count", "Afficher le nombre d’incidents"),
            this._t("Show the number of incidents on the map", "Compteur affiché sur la carte"),
            "show_badge",
            this._config.show_badge ?? true
          )}
        </div>

        <!-- Alert Colors -->
        <div class="section">
          <div class="section-title">${this._t("Alert Colors", "Couleurs des niveaux d’alerte")}</div>

          <div class="form-row">
            <ha-select
              label=${this._t("Color Preset", "Palette de couleurs")}
              .value=${this._getEffectivePreset()}
              @selected=${this._alertColorPresetChanged}
              @closed=${(e: Event) => e.stopPropagation()}
            >
              ${ALERT_COLOR_PRESET_OPTIONS.map(
                (option) => html`
                  <mwc-list-item .value=${option.value}>
                    ${this._t(option.en, option.fr)}
                  </mwc-list-item>
                `
              )}
            </ha-select>
          </div>

          ${this._getEffectivePreset() === "custom" ? this._renderCustomColors() : nothing}

          <!-- Color Preview -->
          <div class="color-preview-row">
            ${ALERT_LEVEL_LABELS.map(({ level, en, fr }) => {
              const label = this._t(en, fr);
              const color = this._getEffectiveColor(level);
              const textColor = readableOn(color, "#000000");
              return html`
                <div
                  class="color-preview-swatch"
                  role="img"
                  aria-label=${label}
                  style="background: ${color}; color: ${textColor};"
                >
                  ${label.charAt(0)}
                </div>
              `;
            })}
          </div>
        </div>

        <!-- Dynamic Entity Sources -->
        <div class="section">
          <div class="section-title">${this._t("Dynamic Entity Sources (ABC Emergency)", "Sources des incidents (ABC Emergency)")}</div>

          <div class="form-row">
            <ha-textfield
              label=${this._t("Geo-Location Sources (comma-separated)", "Capteurs, séparés par des virgules")}
              .value=${(this._config.geo_location_sources ?? []).join(", ")}
              @input=${this._geoLocationSourcesChanged}
              placeholder="sensor.abc_emergency_treehouse_incidents_total"
              helper=${this._t("Sensors exposing entity_ids attribute for dynamic geo_location discovery", "Capteurs dont l’attribut entity_ids liste des entités geo_location")}
            ></ha-textfield>
          </div>

          <div class="form-row">
            <div class="help-text" id="native-source-help">${this._t("Native Home Assistant source values from geo_location attributes.source. If two integrations use the same value, all matching entities appear.", "Sources de géolocalisation\u00a0: valeurs de l’attribut «\u00a0source\u00a0» des entités geo_location. Si deux intégrations utilisent la même valeur, toutes leurs entités s’affichent.")}</div>
            <div class="source-options" role="group" aria-label=${french(this.hass?.locale) ? "Sources de géolocalisation Home Assistant" : "Native Home Assistant geolocation sources"}>
              ${this._getNativeSourceOptions().length === 0 && (this._config?.native_geo_location_sources ?? []).length === 0
                ? html`<div class="help-text">${this._t("No native source values are available yet.", "Aucune source de géolocalisation disponible pour le moment.")}</div>`
                : nothing}
              ${this._getMissingNativeSources().map((source) => html`
                    <label class="source-option">
                      <input
                        type="checkbox"
                        aria-describedby="native-source-help"
                        .checked=${true}
                        @change=${(ev: Event) => this._nativeGeoLocationSourceChanged(ev, source)}
                      />
                      <span>${source} (${french(this.hass?.locale) ? "Introuvable dans Home Assistant. Décochez pour retirer cette source de la sélection." : "Not found in Home Assistant. Untick to remove."})</span>
                    </label>
                  `)}
              ${this._getNativeSourceOptions().map(({ source, entityCount }) => html`
                    <label class="source-option">
                      <input
                        type="checkbox"
                        aria-describedby="native-source-help"
                        .checked=${(this._config?.native_geo_location_sources ?? []).includes(source)}
                        @change=${(ev: Event) => this._nativeGeoLocationSourceChanged(ev, source)}
                      />
                      <span>${source} (${cardNumber(entityCount, this.hass?.locale)} ${french(this.hass?.locale) ? entityCount === 1 ? "entité" : "entités" : entityCount === 1 ? "entity" : "entities"})</span>
                    </label>
                  `)}
            </div>
          </div>

          <div class="source-help">
            <div class="help-text">
              ${this._t("Legacy sensor/binary_sensor sources above remain supported. They expose lists of geo_location entities:", "Le champ des capteurs ci-dessus reste compatible avec les anciennes sources sensor et binary_sensor. Elles fournissent des listes d’entités geo_location\u00a0:")}
            </div>
            <ul class="help-list">
              <li><code>sensor.*_incidents_total</code> - ${this._t("All incidents", "Tous les incidents")}</li>
              <li><code>sensor.*_bushfires</code> - ${this._t("Bushfire incidents", "Feux de brousse")}</li>
              <li><code>sensor.*_watch_and_acts</code> - ${this._t("Watch and Act level", "Niveau «\u00a0Surveillez la situation et agissez\u00a0»")}</li>
              <li><code>binary_sensor.*_inside_polygon</code> - ${this._t("Containing incidents", "Incidents dont le périmètre contient le lieu surveillé")}</li>
            </ul>
          </div>
        </div>

        <!-- Animation Settings -->
        <div class="section">
          <div class="section-title">${this._t("Animation Settings", "Animations")}</div>

          ${this._renderToggle(
            this._t("Enable Animations", "Animer les incidents"),
            this._t("Pulse/glow effects for incidents", "Effets de pulsation et de halo"),
            "animations_enabled",
            this._config.animations_enabled ?? true
          )}

          ${this._renderToggle(
            this._t("Geometry Transitions", "Animer les changements de périmètre"),
            this._t("Smooth polygon boundary transitions", "Transition progressive entre deux contours"),
            "geometry_transitions",
            this._config.geometry_transitions ?? true
          )}

          ${this._config.geometry_transitions
            ? this._renderSlider(
                this._t("Transition Duration (ms)", "Durée de la transition (ms)"),
                "transition_duration",
                this._config.transition_duration ?? 500,
                100,
                2000
              )
            : nothing}
        </div>
      </div>
    `;
  }

  /** Help for the selected tile provider, for the providers that need one. */
  private _tileProviderHelp(): string | undefined {
    switch (this._config?.tile_provider || "none") {
      case "none":
        return this._t("No basemap is loaded until you choose one.", "Aucun fond de carte n’est chargé tant que vous n’en choisissez pas un.");
      case "osm":
        return this._t("OpenStreetMap use is subject to its usage policy.", "L’utilisation d’OpenStreetMap est soumise à sa politique d’usage.");
      case "homeassistant":
        return this._t("Experimental: uses an internal Home Assistant API (2026.9 or later). Tiles stay light in dark mode. Tile problems affect only the background map.",
          "Expérimental\u00a0: utilise une API interne de Home Assistant (2026.9 ou version ultérieure). Les tuiles restent claires en mode sombre. Un problème de tuiles ne concerne que le fond de carte.");
      default:
        return undefined;
    }
  }

  /** The English or French text, by the Home Assistant user language. */
  private _t(en: string, fr: string): string {
    return french(this.hass?.locale) ? fr : en;
  }

  private _keyVisibility(): string {
    return this._t("Anyone who can open this dashboard can see the key.", "Toute personne ayant accès à ce tableau de bord peut voir la clé.");
  }

  /**
   * A provider's key field. Plain text, because dashboard users can see the key
   * anyway and a password field invites a password manager to fill in, and so
   * send to the provider, a saved password. Saved on `change`, so that the
   * preview requests no tiles with a part of a key (#351).
   */
  private _renderApiKey(configKey: "api_key" | "carto_api_key", label: string, help: unknown[]): TemplateResult {
    return html`
      <div class="form-row">
        <label class="native-control-label" for=${configKey}>${label}</label>
        <div class="native-field"><input
          id=${configKey}
          class="native-control"
          type="text"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          aria-describedby="${configKey}-help"
          .value=${String(this._config?.[configKey] ?? "")}
          @change=${(e: Event) => this._apiKeyChanged(e, configKey)}
          @keydown=${(e: KeyboardEvent) => {
            // The Home Assistant dialog saves on this key press, before the change event.
            if (e.key === "Enter" && !e.isComposing) this._apiKeyChanged(e, configKey);
          }}
        /></div>
        <div class="native-control-help" id="${configKey}-help">${help.map((line) => html`<div>${line}</div>`)}</div>
      </div>
    `;
  }

  private _apiKeyChanged(ev: Event, configKey: "api_key" | "carto_api_key"): void {
    const target = ev.target as HTMLInputElement;
    target.value = target.value.trim();
    const key = target.value || undefined;
    if (key !== (this._config?.[configKey] || undefined)) this._updateConfig({ [configKey]: key });
  }

  /**
   * Renders a toggle switch row.
   */
  private _renderToggle(
    label: string,
    description: string,
    configKey: string,
    value: boolean
  ): TemplateResult {
    return html`
      <div class="toggle-row">
        <div>
          <div class="toggle-label">${label}</div>
          <div class="toggle-description" id="${configKey}-help">${description}</div>
        </div>
        <ha-switch
          aria-label="${label}"
          aria-describedby="${configKey}-help"
          .checked=${value}
          @change=${(e: Event) => this._toggleChanged(e, configKey)}
        ></ha-switch>
      </div>
    `;
  }

  /**
   * Renders a slider with value display.
   */
  private _renderSlider(
    label: string,
    configKey: string,
    value: number,
    min: number,
    max: number
  ): TemplateResult {
    return html`
      <div class="slider-row">
        <div class="slider-header">
          <span class="slider-label">${label}</span>
          <span class="slider-value">${value}</span>
        </div>
        <ha-slider
          .label=${label}
          .value=${value}
          .min=${min}
          .max=${max}
          .step=${1}
          pin
          @change=${(e: Event) => this._sliderChanged(e, configKey)}
        ></ha-slider>
      </div>
    `;
  }

  /**
   * Renders an optional slider where 0 means "disabled/not set".
   * When value is 0 or undefined, the feature is disabled.
   */
  private _renderOptionalSlider(
    label: string,
    description: string,
    configKey: string,
    value: number | undefined,
    min: number,
    max: number
  ): TemplateResult {
    const displayValue = value ?? 0;
    const displayText = displayValue === 0 ? this._t("Always", "Toujours") : String(displayValue);

    return html`
      <div class="slider-row">
        <div class="slider-header">
          <div>
            <span class="slider-label">${label}</span>
            <div class="toggle-description"><span id="${configKey}-help">${description.split(" (")[0]}</span>${description.slice(description.split(" (")[0].length)}</div>
          </div>
          <span class="slider-value">${displayText}</span>
        </div>
        <ha-slider
          .label=${label}
          .value=${displayValue}
          aria-describedby="${configKey}-help"
          aria-valuetext=${displayText}
          .valueFormatter=${(shown: number) => shown === 0 ? this._t("Always", "Toujours") : String(shown)}
          .min=${min}
          .max=${max}
          .step=${1}
          pin
          @change=${(e: Event) => this._optionalSliderChanged(e, configKey)}
        ></ha-slider>
      </div>
    `;
  }

  /**
   * Renders configuration warnings for conflicting visibility options.
   */
  private _renderConfigWarnings(): TemplateResult | typeof nothing {
    if (!this._config) return nothing;

    const warnings = validateVisibilityConfig(this._config);
    if (warnings.length === 0) return nothing;

    return html`
      ${warnings.map((warning: ConfigWarning) => {
        const text = WARNING_TEXT[warning.id];
        const message = text ? this._t(text.message.en, text.message.fr) : warning.message;
        const suggestion = text ? this._t(text.suggestion.en, text.suggestion.fr) : warning.suggestion;
        return html`
          <div class="config-warning severity-${warning.severity}">
            <div class="config-warning-message">${message}</div>
            ${suggestion ? html`<div class="config-warning-suggestion">${suggestion}</div>` : nothing}
          </div>
        `;
      })}
    `;
  }

  /**
   * Handles optional slider changes.
   * Value of 0 means undefined (disabled).
   */
  private _optionalSliderChanged(ev: Event, configKey: string): void {
    const target = ev.target as HTMLInputElement;
    const numValue = Number(target.value);
    // 0 means "always visible" = undefined in config
    this._updateConfig({ [configKey]: numValue === 0 ? undefined : numValue });
  }

  /**
   * Renders a number input with unit label.
   * Empty or 0 value means the feature is disabled.
   */
  private _renderNumberInputWithUnit(
    label: string,
    description: string,
    configKey: string,
    value: number | undefined,
    unit: string,
    min: number,
    max: number,
    step: number = 100
  ): TemplateResult {
    const displayValue = value ?? "";

    return html`
      <div class="form-row">
        <div class="input-header">
          <label class="input-label" for=${configKey}>${label}</label>
          <div class="toggle-description" id="${configKey}-help">${description}</div>
        </div>
        <div class="input-with-unit">
          <div class="native-field"><input
            id=${configKey}
            class="native-control"
            type="number"
            aria-describedby="${configKey}-help ${configKey}-unit"
            .value=${String(displayValue)}
            min=${min}
            max=${max}
            step=${step}
            @change=${(e: Event) => this._numberInputChanged(e, configKey)}
            placeholder=${this._t("Disabled", "Désactivé")}
          /></div>
          <span class="unit-label" id="${configKey}-unit">${unit}</span>
        </div>
      </div>
    `;
  }

  /**
   * Handles number input changes.
   * Empty or 0 means undefined (disabled).
   */
  private _numberInputChanged(ev: Event, configKey: string): void {
    const target = ev.target as HTMLInputElement;
    const strValue = target.value.trim();
    if (strValue === "" || strValue === "0") {
      this._updateConfig({ [configKey]: undefined });
    } else {
      const numValue = Number(strValue);
      if (!isNaN(numValue) && numValue > 0) {
        this._updateConfig({ [configKey]: numValue });
      }
    }
  }

  /**
   * Handles text input changes.
   */
  private _valueChanged(ev: Event): void {
    const target = ev.target as HTMLInputElement & { configKey: string };
    const configKey = target.configKey;
    const value = target.value;

    if (!configKey) return;

    this._updateConfig({ [configKey]: value || undefined });
  }

  /**
   * Handles entity picker changes.
   */
  private _entityChanged(ev: CustomEvent): void {
    const value = ev.detail.value;
    this._updateConfig({ entity: value || undefined });
  }

  /**
   * Handles tile provider selection.
   */
  private _tileProviderChanged(ev: Event): void {
    const value = (ev.currentTarget as HTMLSelectElement).value as TileProviderId;
    if (!TILE_PROVIDERS.some((provider) => provider.value === value)) return;
    this._updateConfig({ tile_provider: value });
  }

  /**
   * Normalizes dark mode value for the dropdown.
   * Converts legacy boolean values to string format.
   */
  private _normalizeDarkMode(value: DarkModeSetting | undefined): string {
    if (value === undefined) return "auto";
    if (typeof value === "boolean") {
      return value ? "dark" : "light";
    }
    return value;
  }

  /**
   * Handles dark mode dropdown selection.
   */
  private _darkModeChanged(ev: Event): void {
    const target = ev.target as HTMLSelectElement;
    const value = target.value as DarkModeSetting;
    this._updateConfig({ dark_mode: value });
  }

  /**
   * Handles toggle switch changes.
   */
  private _toggleChanged(ev: Event, configKey: string): void {
    const target = ev.target as HTMLInputElement;
    this._updateConfig({ [configKey]: target.checked });
  }

  /**
   * Handles slider changes.
   */
  private _sliderChanged(ev: Event, configKey: string): void {
    const target = ev.target as HTMLInputElement;
    this._updateConfig({ [configKey]: Number(target.value) });
  }

  private _ensureNativeSourceSubscription(): void {
    if (!this.hass?.connection) return;
    if (!this._nativeSourceIndex) this._nativeSourceIndex = new NativeGeoLocationSourceIndex(this.hass.states);
    this._nativeSourceSubscription.start(this.hass.connection, (event) => {
      const entityId = event.data?.entity_id;
      if (!entityId) return;
      this._nativeSourceIndex?.apply({ entity_id: entityId, new_state: event.data?.new_state ?? null });
      if (entityId.startsWith("geo_location.")) this.requestUpdate();
    });
  }

  /** Configured native sources that match no entity (#121). */
  private _getMissingNativeSources(): string[] {
    const available = new Set(this._getNativeSourceOptions().map(({ source }) => source));
    return (this._config?.native_geo_location_sources ?? []).filter((source) => !available.has(source));
  }

  private _getNativeSourceOptions(): Array<{ source: string; entityCount: number }> {
    if (!this.hass?.states) return [];
    this._ensureNativeSourceSubscription();
    const counts = new Map<string, number>();
    for (const source of this._nativeSourceIndex?.getSourceNames() ?? []) {
      counts.set(source, this._nativeSourceIndex?.getEntityIds([source]).length ?? 0);
    }
    return [...counts.entries()]
      .map(([source, entityCount]) => ({ source, entityCount }))
      .sort((a, b) => a.source.localeCompare(b.source, this.hass?.locale?.language));
  }

  private _nativeGeoLocationSourceChanged(ev: Event, source: string): void {
    const checked = (ev.currentTarget as HTMLInputElement).checked;
    const sources = new Set(this._config?.native_geo_location_sources ?? []);
    if (checked) sources.add(source);
    else sources.delete(source);
    this._updateConfig({ native_geo_location_sources: sources.size ? [...sources] : undefined });
  }

  /**
   * Handles geo_location_sources input changes.
   * Parses comma-separated entity IDs into an array.
   */
  private _geoLocationSourcesChanged(ev: Event): void {
    const target = ev.target as HTMLInputElement;
    const value = target.value.trim();

    if (!value) {
      this._updateConfig({ geo_location_sources: undefined });
      return;
    }

    // Parse comma-separated entity IDs, trim whitespace
    const sources = value
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    this._updateConfig({
      geo_location_sources: sources.length > 0 ? sources : undefined,
    });
  }

  /**
   * Gets the effective preset value for the dropdown.
   * Returns "custom" if custom colors are defined, otherwise returns the preset or "australian".
   */
  private _getEffectivePreset(): AlertColorPreset | "custom" {
    // If custom colors are defined, show "custom" in dropdown
    if (this._config?.alert_colors && Object.keys(this._config.alert_colors).length > 0) {
      return "custom";
    }
    return this._config?.alert_color_preset || "australian";
  }

  /**
   * Gets the effective color for a given alert level based on config.
   */
  private _getEffectiveColor(level: AlertLevel): string {
    // Check for custom color first
    if (this._config?.alert_colors?.[level]) {
      return this._config.alert_colors[level]!;
    }
    // Use preset colors
    const preset = this._config?.alert_color_preset || "australian";
    return ALERT_COLOR_PRESETS[preset]?.[level] || ALERT_COLORS[level];
  }

  /**
   * Handles alert color preset selection.
   */
  private _alertColorPresetChanged(ev: CustomEvent): void {
    const target = ev.target as HTMLSelectElement;
    const value = target.value as AlertColorPreset | "custom";

    if (value === "custom") {
      // When switching to custom, initialize with current effective colors
      const customColors: Partial<Record<AlertLevel, string>> = {};
      for (const { level } of ALERT_LEVEL_LABELS) {
        customColors[level] = this._getEffectiveColor(level);
      }
      this._updateConfig({
        alert_color_preset: undefined,
        alert_colors: customColors,
      });
    } else {
      // When selecting a preset, clear custom colors
      this._updateConfig({
        alert_color_preset: value,
        alert_colors: undefined,
      });
    }
  }

  /**
   * Renders custom color inputs for each alert level.
   */
  private _renderCustomColors(): TemplateResult {
    return html`
      <div class="form-row">
        ${ALERT_LEVEL_LABELS.map(({ level, en, fr }) => {
          const label = this._t(en, fr);
          const color = this._config?.alert_colors?.[level] || ALERT_COLORS[level];
          return html`
            <div class="color-row">
              <input
                type="color"
                class="color-picker"
                aria-label=${this._t(`${label}: color`, `${label}\u00a0: couleur`)}
                .value=${color}
                @input=${(e: Event) => this._customColorChanged(e, level)}
              />
              <span class="color-label">${label}</span>
              <div class="native-field"><input
                type="text"
                class="native-control color-input"
                aria-label=${this._t(`${label}: hex code`, `${label}\u00a0: code hexadécimal`)}
                .value=${color}
                @input=${(e: Event) => this._customColorTextChanged(e, level)}
                placeholder="#000000"
                spellcheck="false"
                autocomplete="off"
              /></div>
            </div>
          `;
        })}
      </div>
    `;
  }

  /**
   * Handles color picker changes.
   */
  private _customColorChanged(ev: Event, level: AlertLevel): void {
    const target = ev.target as HTMLInputElement;
    const color = target.value;
    this._updateAlertColor(level, color);
  }

  /**
   * Handles color text input changes.
   */
  private _customColorTextChanged(ev: Event, level: AlertLevel): void {
    const target = ev.target as HTMLInputElement;
    const color = target.value.trim();
    // Only update if it looks like a valid hex color
    if (/^#[0-9A-Fa-f]{6}$/.test(color)) {
      this._updateAlertColor(level, color);
    }
  }

  /**
   * Updates a single alert color in the config.
   */
  private _updateAlertColor(level: AlertLevel, color: string): void {
    const currentColors = this._config?.alert_colors || {};
    this._updateConfig({
      alert_colors: {
        ...currentColors,
        [level]: color,
      },
    });
  }

  /**
   * Updates the configuration and fires the config-changed event.
   */
  private _updateConfig(update: Partial<ABCEmergencyMapCardConfig>): void {
    if (!this._config) return;

    const newConfig = { ...this._config, ...update };
    this._config = newConfig;

    const event = new CustomEvent("config-changed", {
      detail: { config: newConfig },
      bubbles: true,
      composed: true,
    });
    this.dispatchEvent(event);
  }
}

// Register the editor element
declare global {
  interface HTMLElementTagNameMap {
    "abc-emergency-map-card-editor": ABCEmergencyMapCardEditor;
  }
}
