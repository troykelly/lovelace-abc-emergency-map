import { describe, expect, it, vi } from "vitest";
import {
  resolveOverview,
  overviewOptions,
  EmergencyOverviewStrategy,
  shortId,
  containmentAdvice,
} from "./emergency-overview";

if (!customElements.get("abc-emergency-map-card"))
  customElements.define(
    "abc-emergency-map-card",
    class extends HTMLElement {
      setConfig() {}
    },
  );

const entry = { entry_id: "entry-a", domain: "abcemergency", title: "Home" };
const registry = [
  {
    entity_id: "sensor.total",
    config_entry_id: "entry-a",
    platform: "abcemergency",
    unique_id: "entry-a_incidents_total",
  },
  {
    entity_id: "geo_location.a",
    config_entry_id: "entry-a",
    platform: "abcemergency",
    unique_id: "a",
  },
  {
    entity_id: "geo_location.b",
    config_entry_id: "entry-b",
    platform: "abcemergency",
    unique_id: "b",
  },
];
const states = {
  "sensor.total": {
    state: "1",
    attributes: {
      entity_ids: ["geo_location.a", "geo_location.b"],
      inside_polygon: null,
      containing_count: null,
    },
  },
  "geo_location.a": { state: "unknown", attributes: { source: "Same name" } },
  "geo_location.b": { state: "unknown", attributes: { source: "Same name" } },
};
describe("Emergency overview identity and health", () => {
  it("uses registry identity, never a shared source name", () => {
    const model = resolveOverview("entry-a", [entry], registry, states);
    expect(model.entityIds).toEqual(["geo_location.a"]);
    expect(model.countEntity).toBe("sensor.total");
    expect(model.containment).toBe("Not applicable (state instance)");
  });
  it("does not replace a removed entry with another instance", () => {
    expect(resolveOverview("removed", [entry], registry, states).ready).toBe(
      false,
    );
  });
  it("keeps valid zero distinct from failure", () => {
    expect(
      resolveOverview("entry-a", [entry], registry, {
        ...states,
        "sensor.total": {
          state: "0",
          attributes: {
            entity_ids: [],
            inside_polygon: null,
            containing_count: null,
          },
        },
      }).ready,
    ).toBe(true);
    expect(
      resolveOverview("entry-a", [entry], registry, {
        ...states,
        "sensor.total": {
          state: "unavailable",
          attributes: states["sensor.total"].attributes,
        },
      }).entityIds,
    ).toEqual([]);
  });
  it("suppresses stale count and map for unknown containment", () => {
    const locationRegistry = [
      ...registry,
      {
        entity_id: "binary_sensor.inside",
        config_entry_id: "entry-a",
        platform: "abcemergency",
        unique_id: "entry-a_inside_polygon",
      },
    ];
    const model = resolveOverview("entry-a", [entry], locationRegistry, {
      ...states,
      "binary_sensor.inside": { state: "unavailable", attributes: {} },
    });
    expect(model.ready).toBe(false);
    expect(model.containment).toBe("Unknown");
    expect(model.entityIds).toEqual([]);
    expect(model.countEntity).toBeUndefined();
  });
  it("shows No, not Safe, only for healthy false containment", () => {
    const locationRegistry = [
      ...registry,
      {
        entity_id: "binary_sensor.inside",
        config_entry_id: "entry-a",
        platform: "abcemergency",
        unique_id: "entry-a_inside_polygon",
      },
    ];
    const model = resolveOverview("entry-a", [entry], locationRegistry, {
      ...states,
      "sensor.total": {
        state: "1",
        attributes: {
          ...states["sensor.total"].attributes,
          inside_polygon: false,
          containing_count: 0,
        },
      },
      "binary_sensor.inside": { state: "off", attributes: {} },
    });
    expect(model.ready).toBe(true);
    expect(model.containment).toBe("No");
  });
  it("does not expose hidden sources or hidden incidents", () => {
    expect(
      overviewOptions(
        [entry],
        registry.map((r) => ({ ...r, hidden_by: "user" })),
        states,
      ),
    ).toEqual([]);
    expect(
      resolveOverview(
        "entry-a",
        [entry],
        registry.map((r) =>
          r.entity_id === "geo_location.a" ? { ...r, hidden_by: "user" } : r,
        ),
        states,
      ).entityIds,
    ).toEqual([]);
  });
  it("labels duplicate titles with distinct persistent identities", () => {
    const other = { ...entry, entry_id: "entry-b" };
    const extra = {
      ...registry[0],
      entity_id: "sensor.other",
      config_entry_id: "entry-b",
      unique_id: "entry-b_incidents_total",
    };
    expect(
      overviewOptions([entry, other], [...registry, extra], {
        ...states,
        "sensor.other": states["sensor.total"],
      }).map((o) => o.label),
    ).toEqual(["Home — ID …ntry-a", "Home — ID …ntry-b"]);
  });
  it("shortens long duplicate identities only when the tail stays unique", () => {
    const a = "01JABCDEF0000000000000A1B2C3";
    const b = "01JABCDEF0000000000000D4E5F6";
    expect(shortId(a, [a, b])).toBe("…A1B2C3");
    const c = "01JXXXXXXXXXXXXXXXXXXXA1B2C3";
    expect(shortId(a, [a, c])).toBe(a);
  });
  it("matches advice to the containment value and never says safe", () => {
    expect(containmentAdvice("Yes")).toContain("location this instance tracks");
    expect(containmentAdvice("Yes")).not.toMatch(/\byou\b/i);
    expect(containmentAdvice("No")).toContain("location this instance tracks");
    expect(containmentAdvice("No")).toContain("does not mean safe");
    expect(containmentAdvice("Not applicable (state instance)")).toContain(
      "does not apply",
    );
    expect(containmentAdvice("Not applicable (state instance)")).not.toMatch(
      /^No /,
    );
    expect(containmentAdvice("Unknown")).toContain("does not mean safe");
  });
  it("gives each failure a heading and a next step", () => {
    for (const model of [
      resolveOverview(undefined, [entry], registry, states),
      resolveOverview("removed", [entry], registry, states),
      resolveOverview("entry-a", [entry], [], states),
    ]) {
      expect(model.ready).toBe(false);
      expect(model.heading).toBeTruthy();
      expect(model.nextStep).toBeTruthy();
    }
  });
  it("includes registry-linked containment-only incidents and warns about missing members", () => {
    const rows = [
      ...registry,
      {
        entity_id: "binary_sensor.inside",
        config_entry_id: "entry-a",
        platform: "abcemergency",
        unique_id: "entry-a_inside_polygon",
      },
    ];
    const model = resolveOverview("entry-a", [entry], rows, {
      ...states,
      "sensor.total": {
        state: "0",
        attributes: {
          entity_ids: [],
          inside_polygon: true,
          containing_count: 1,
        },
      },
      "binary_sensor.inside": {
        state: "on",
        attributes: {
          containing_entity_ids: ["geo_location.a", "geo_location.missing"],
        },
      },
    });
    expect(model.entityIds).toEqual(["geo_location.a"]);
    expect(model.message).toContain("Map incomplete: 1 listed incident is");
    expect(model.omitted).toBe(1);
  });
  it("does not claim omitted incidents when only the containing list is missing", () => {
    const rows = [
      ...registry,
      {
        entity_id: "binary_sensor.inside",
        config_entry_id: "entry-a",
        platform: "abcemergency",
        unique_id: "entry-a_inside_polygon",
      },
    ];
    const inside = (ids: string[]) =>
      resolveOverview("entry-a", [entry], rows, {
        ...states,
        "sensor.total": {
          state: "1",
          attributes: {
            entity_ids: ids,
            inside_polygon: true,
            containing_count: 1,
          },
        },
        "binary_sensor.inside": { state: "on", attributes: {} },
      }).message;
    expect(inside(["geo_location.a"])).toBe(
      "Map may be incomplete: the list of incidents that contain the tracked location is unavailable.",
    );
    expect(inside(["geo_location.missing"])).toContain("at least 1 listed");
    expect(inside(["geo_location.missing"])).toContain("more can be missing");
  });
  it("restores a saved editor selection after asynchronous options load", async () => {
    const editor = document.createElement(
      "abc-emergency-overview-editor",
    ) as HTMLElement & {
      hass: unknown;
      setConfig(config: unknown): void;
      updateComplete: Promise<boolean>;
    };
    editor.setConfig({
      type: "custom:abc-emergency-overview",
      config_entry_id: "entry-a",
    });
    editor.hass = {
      entities: {},
      states,
      callWS: vi.fn(async (msg) =>
        msg.type === "config_entries/get" ? [entry] : registry,
      ),
    };
    document.body.append(editor);
    await vi.waitFor(() =>
      expect(
        editor.shadowRoot?.querySelector<HTMLInputElement>("input:checked")
          ?.value,
      ).toBe("entry-a"),
    );
    editor.remove();
  });
  it("keeps the checked radio equal to the saved entry when the unavailable choice goes away", async () => {
    const other = { ...entry, entry_id: "entry-b", title: "Other" };
    const rows = [
      ...registry,
      {
        ...registry[0],
        entity_id: "sensor.other",
        config_entry_id: "entry-b",
        unique_id: "entry-b_incidents_total",
      },
    ];
    const editor = document.createElement(
      "abc-emergency-overview-editor",
    ) as HTMLElement & {
      hass: unknown;
      setConfig(config: unknown): void;
      updateComplete: Promise<boolean>;
    };
    let saved = "";
    editor.addEventListener("config-changed", (event) => {
      saved = (event as CustomEvent).detail.config.config_entry_id;
    });
    editor.setConfig({
      type: "custom:abc-emergency-overview",
      config_entry_id: "removed",
    });
    editor.hass = {
      entities: {},
      states: { ...states, "sensor.other": states["sensor.total"] },
      callWS: vi.fn(async (msg) =>
        msg.type === "config_entries/get" ? [entry, other] : rows,
      ),
    };
    document.body.append(editor);
    const radios = () => [
      ...editor.shadowRoot!.querySelectorAll<HTMLInputElement>("input"),
    ];
    await vi.waitFor(() => expect(radios()).toHaveLength(3));
    radios()[1].click();
    await editor.updateComplete;
    expect(saved).toBe("entry-a");
    expect(
      radios()
        .filter((r) => r.checked)
        .map((r) => r.value),
    ).toEqual([saved]);
    editor.remove();
  });
  it("marks the embedded map incomplete so its clear status line is hidden", async () => {
    const callWS = vi.fn(async (msg) =>
      msg.type === "config_entries/get" ? [entry] : registry,
    );
    const card = document.createElement(
      "abc-emergency-overview-card",
    ) as HTMLElement & { hass: unknown; setConfig(config: unknown): void };
    card.setConfig({
      type: "custom:abc-emergency-overview",
      config_entry_id: "entry-a",
    });
    card.hass = {
      entities: {},
      states: {
        ...states,
        "sensor.total": {
          ...states["sensor.total"],
          attributes: {
            ...states["sensor.total"].attributes,
            entity_ids: ["geo_location.a", "geo_location.hidden"],
          },
        },
      },
      callWS,
    };
    document.body.append(card);
    await vi.waitFor(() =>
      expect(
        card.shadowRoot?.querySelector("abc-emergency-map-card")?.classList,
      ).toContain("incomplete"),
    );
    card.remove();
  });
  it("clears stale data after a failed registry refresh and recovers on change", async () => {
    const callWS = vi.fn(async (msg) =>
      msg.type === "config_entries/get" ? [entry] : registry,
    );
    const card = document.createElement(
      "abc-emergency-overview-card",
    ) as HTMLElement & { hass: unknown; setConfig(config: unknown): void };
    card.setConfig({
      type: "custom:abc-emergency-overview",
      config_entry_id: "entry-a",
    });
    card.hass = { entities: {}, states, callWS };
    document.body.append(card);
    await vi.waitFor(() =>
      expect(card.shadowRoot?.textContent).toContain("Not applicable"),
    );
    callWS.mockRejectedValue(new Error("forbidden"));
    card.hass = { entities: {}, states, callWS };
    await vi.waitFor(() =>
      expect(card.shadowRoot?.textContent).toContain("Registry access failed"),
    );
    expect(card.shadowRoot?.textContent).not.toContain("Not applicable");
    callWS.mockImplementation(async (msg) =>
      msg.type === "config_entries/get" ? [entry] : registry,
    );
    card.hass = { entities: {}, states, callWS };
    await vi.waitFor(() =>
      expect(card.shadowRoot?.textContent).toContain("Not applicable"),
    );
    card.remove();
  });
  it("previews setup instead of silently selecting an instance", () => {
    expect(EmergencyOverviewStrategy.getStubConfig()).toEqual({
      type: "custom:abc-emergency-overview",
    });
  });
});
