/**
 * Lazy editor loader (#137).
 *
 * Home Assistant calls getConfigElement() synchronously, then sets hass and
 * setConfig on the returned element. This loader is defined eagerly and holds
 * those values. The real editor module loads on first connection, so the editor
 * code is not part of the card's initial transfer.
 */

import type { HomeAssistant } from "custom-card-helpers";
import type { ABCEmergencyMapCardConfig } from "./types";

export const EDITOR_LOADER_TAG = "abc-emergency-map-card-editor-loader";
const EDITOR_TAG = "abc-emergency-map-card-editor";

export class ABCEmergencyMapCardEditorLoader extends HTMLElement {
  private _hass?: HomeAssistant;
  private _config?: ABCEmergencyMapCardConfig;
  private _editor?: HTMLElement & { hass?: HomeAssistant; setConfig?: (c: ABCEmergencyMapCardConfig) => void };
  private _loading = false;

  set hass(value: HomeAssistant) {
    this._hass = value;
    if (this._editor) this._editor.hass = value;
  }

  get hass(): HomeAssistant | undefined {
    return this._hass;
  }

  setConfig(config: ABCEmergencyMapCardConfig): void {
    this._config = config;
    if (this._editor?.setConfig) this._editor.setConfig(config);
  }

  connectedCallback(): void {
    if (this._editor || this._loading) return;
    this._loading = true;
    void import("./editor").then(() => {
      this._loading = false;
      const editor = document.createElement(EDITOR_TAG) as NonNullable<ABCEmergencyMapCardEditorLoader["_editor"]>;
      if (this._hass) editor.hass = this._hass;
      if (this._config && editor.setConfig) editor.setConfig(this._config);
      this._editor = editor;
      this.appendChild(editor);
    });
  }
}

if (!customElements.get(EDITOR_LOADER_TAG)) {
  customElements.define(EDITOR_LOADER_TAG, ABCEmergencyMapCardEditorLoader);
}
