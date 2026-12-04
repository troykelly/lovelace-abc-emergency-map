import { afterEach, describe, expect, it, vi } from "vitest";
import "./editor";
import type { HomeAssistant } from "custom-card-helpers";
import type { ABCEmergencyMapCardConfig } from "./types";

function makeConnection() {
  const callbacks: ((event: unknown) => void)[] = [];
  const pending: ((unsubscribe: () => Promise<void>) => void)[] = [];
  const unsubscribe = vi.fn(async () => undefined);
  return {
    callbacks,
    pending,
    unsubscribe,
    subscribeEvents: vi.fn((callback: (event: unknown) => void) => {
      callbacks.push(callback);
      return new Promise<() => Promise<void>>((resolve) => pending.push(resolve));
    }),
  };
}

function entity(id: string, source: string) {
  return {
    entity_id: id,
    state: "active",
    last_changed: "2026-01-01T00:00:00Z",
    last_updated: "2026-01-01T00:00:00Z",
    context: {},
    attributes: { source, latitude: -33, longitude: 151 },
  };
}

describe("editor native source reconnect", () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it("rebinds after disconnect and refreshes visible source values", async () => {
    const first = makeConnection();
    const second = makeConnection();
    const editor = document.createElement("abc-emergency-map-card-editor") as HTMLElement & {
      hass: HomeAssistant;
      setConfig: (config: ABCEmergencyMapCardConfig) => void;
      updateComplete: Promise<boolean>;
    };
    editor.hass = {
      connection: first,
      states: { "geo_location.first": entity("geo_location.first", "Source One") },
    } as unknown as HomeAssistant;
    editor.setConfig({ type: "custom:abc-emergency-map-card" });
    document.body.append(editor);
    await editor.updateComplete;
    expect(editor.shadowRoot?.textContent).toContain("Source One");
    first.pending[0](first.unsubscribe);
    await Promise.resolve();

    editor.remove();
    await Promise.resolve();
    editor.hass = {
      connection: second,
      states: { "geo_location.second": entity("geo_location.second", "Source Two") },
    } as unknown as HomeAssistant;
    document.body.append(editor);
    await editor.updateComplete;
    expect(second.subscribeEvents).toHaveBeenCalledTimes(1);
    second.pending[0](second.unsubscribe);
    await Promise.resolve();

    first.callbacks[0]({ data: { entity_id: "geo_location.first", new_state: null } });
    await editor.updateComplete;
    expect(editor.shadowRoot?.textContent).not.toContain("Source One");
    second.callbacks[0]({ data: { entity_id: "geo_location.second", new_state: entity("geo_location.second", "Source Two") } });
    await editor.updateComplete;
    expect(editor.shadowRoot?.textContent).toContain("Source Two");
    expect(first.unsubscribe).toHaveBeenCalledOnce();

    editor.remove();
    await Promise.resolve();
    expect(second.unsubscribe).toHaveBeenCalledOnce();
  });
});
