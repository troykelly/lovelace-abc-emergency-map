# Configuration Reference

Complete reference for all ABC Emergency Map Card configuration options.

---

## Table of Contents

- [Core Settings](#core-settings)
- [Map Settings](#map-settings)
- [Display Options](#display-options)
- [Marker Visibility](#marker-visibility)
- [Alert Colors](#alert-colors)
- [Zone Styling](#zone-styling)
- [History Trails](#history-trails)
- [Animations](#animations)
- [Badge Settings](#badge-settings)
- [Tile Providers](#tile-providers)
- [Dynamic Entity Discovery](#dynamic-entity-discovery)
- [Card size and dashboard layout](#card-size-and-dashboard-layout)
- [Entity picker suggestions](#entity-picker-suggestions)
- [Full Configuration Example](#full-configuration-example)

---

## Card size and dashboard layout

The layout follows the width of the card, not the width or height of the browser window.
A card up to 480 px wide uses the compact popup, header and badge styles.

| View | Map height |
| --- | --- |
| Masonry (existing YAML) | 300 px |
| Sections, auto height (default) | 300 px |
| Sections, assigned rows | The space left after the title, notices and incident list; at least 200 px, or 176 px while a "Basemap unavailable" notice shows |
| Panel | The space left after the other content; at least 200 px |

In Sections, the card uses the full section width by default. You can set the size in the
layout editor or in YAML:

```yaml
type: custom:abc-emergency-map-card
grid_options:
  columns: 12   # minimum 9
  rows: 8       # "auto" is the default; minimum 5, or 8 with the incident list
```

If the assigned rows are too few for all the content, the card scrolls.
Masonry views estimate the card as 6 units, plus 1 for a title and 4 for the incident list.

Earlier versions used a map of 250, 350 or 400 px, set by the browser window height.

## Emergency overview automatic section (HA 2026.11+)

Load the card resource, reload the browser, then add a section in a **Sections** view.
Select **Automatic section → Community sections → Emergency overview**. Select exactly
one ABC Emergency instance. No instance is selected automatically, including in previews.
Duplicate titles end with “ID …” and the last characters of the entry ID. The selected identity persists when
the entry title changes; a removed entry never falls back to another instance.

The section uses a native total-incident tile and the existing map. Total incidents and
the map badge can differ (containment-only incidents, visibility, or missing entities).
The map only uses visible entities linked to the selected entry in the entity registry;
it never uses source-name matching. Registry access, an enabled visible count sensor,
and current state access are required. Missing registry permissions show setup guidance.
Hidden or unresolved incidents are not named; an incomplete-map diagnostic explains omissions.

Containment uses **Yes**, **No**, or **Unknown**, never “Safe”. State instances show
**Not applicable (state instance)**. Unknown or inconsistent location/containment data
withholds the map and count to prevent stale location snapshots. Count sensor failure
also withholds both. A valid zero remains a valid empty state. Follow official advice;
“No” is not a safety guarantee.

HA manages add, reload, removal and convert-to-manual. Manual conversion preserves a
live overview card with the selected registry identity; it does not freeze incident data.
The converted card has no visual instance picker. To change the instance, edit
`config_entry_id` in the card YAML, or delete the section and add the automatic section again.
The standalone map remains available on older HA. The automatic-section lifecycle needs
HA 2026.11+; the repository's HA 2026.2.3 test sidecar cannot exercise it.

Advanced YAML in a sections view:

```yaml
sections:
  - strategy:
      type: custom:abc-emergency-overview
      config_entry_id: YOUR_CONFIG_ENTRY_ID
      last_known_title: Home # optional historical label if the entry disappears
```

## Display names and locale

Device tracker and person marker titles use Home Assistant's contextual display name when its helper is available. Older Home Assistant versions use the entity's `friendly_name`, then its entity ID. Incident headlines remain the agency's original `friendly_name`; a registry rename never replaces an agency warning. Entity IDs remain visible in marker popups to distinguish identical names.

The card uses Home Assistant user locale for French popup, source-status and incident-list labels, numeric details and timestamps. Tracker state values `home` and `not_home` appear as Home and Away in English or À la maison and Absent in French. English singular source and incident counts use “entity” and “incident”. French units and date fields use no-break spacing. It respects the 12/24-hour preference and the server timezone when selected; local timezone mode follows the browser. If no user locale is available, source timestamps retain their original explicit UTC display. The original agency headline, warning text, status and source name remain unchanged. Other languages currently use English card-owned labels, while numeric and timestamp formats follow the user locale. Native source choices keep their raw source names as stable configuration values.

## Entity picker suggestions (HA 2026.6+)

Home Assistant can suggest this card from the **By entity** picker for compatible entities.
A `geo_location.*` incident needs finite, in-range latitude and longitude attributes. Its
suggestion configures `entities` with that incident. A `sensor.*` or `binary_sensor.*`
source needs an `entity_ids` or `containing_entity_ids` list. Every value in each present
list must be a valid `geo_location.*` ID; empty lists are valid. The source suggestion
configures `geo_location_sources`, so it tracks later list changes.

The picker checks only the selected candidate and its listed values. It does not scan all
Home Assistant states. Unknown or unavailable states do not make structurally valid
entities ineligible. The card's normal rendering and source-health rules still apply.

Use **By card** or manual YAML on older Home Assistant versions. This suggestion does not
replace the existing card editor or stub configuration.

## Core Settings

Basic configuration options for the card.

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `type` | string | - | **Required.** Must be `custom:abc-emergency-map-card` |
| `title` | string | - | Card title displayed in the header |
| `entity` | string | - | Primary entity to track (deprecated, use `entities`) |
| `entities` | string[] | `[]` | List of entities to display as markers |
| `default_zoom` | number | `10` | Initial zoom level (1-20, where 1 is world view) |
| `hours_to_show` | number | `24` | Hours of history to display for trails |

### Example

```yaml
type: custom:abc-emergency-map-card
title: Family Tracker
entities:
  - person.john
  - person.jane
  - device_tracker.car
default_zoom: 12
hours_to_show: 48
```

---

## Map Settings

Configure the map appearance and behavior.

### Local camera fit without hiding advisories

The default includes every displayed incident in camera fit. To opt in to a local
view that excludes the current API heat label, use:

```yaml
fit_excluded_event_types:
  - Heat
```

This list matches only the entity's exact `event_type` attribute. It does not infer
severity, headline, icon or aliases. `Extreme Heat` is a historical upstream label,
not a permanent alias: add it explicitly only if your entities use it. Unknown or
missing types remain eligible. Maintain the list if upstream labels change.

Excluded incidents keep their map layers, counts, list entries (when enabled) and
details while their source is available. Unavailable incidents remain in the source
status, but are omitted from the current count, list and map until the source recovers.
The source status warns that coverage may be incomplete; missing or misconfigured
sources can also require configuration changes. Camera retention is not guaranteed
when automatic fit is enabled and the displayed extent changes.
An explanation above the map shows the excluded event types. On narrow maps, popups adapt their
width and position to keep the actual control footprint clear.
The incident list scrolls inside the card. When it reaches the top or bottom, wheel and touch scrolling continue to the dashboard. The "More incidents below" cue is a separate line under the list.
Selecting an incident from the list centres an offscreen location before it opens
the details popup. **Fit local** (also the map's Home key) uses eligible incidents plus zones
and trackers. **Fit all** includes every displayed incident regardless of `auto_fit`.
Neither action changes the policy or enables automatic camera updates. After a user
pan/zoom, automatic fit stays suppressed. If all geometry is excluded, the camera
stays unchanged and the local control is disabled; use the all control to see it.

When the card width changes, automatic fit first tries to keep its zoom and
clear the controls. If the controls cannot fit safely over the map, they move
outside it. After a manual pan or zoom, the width change does not refit the map.

With `auto_fit: false`, initial placement still occurs, but later updates do not
move the camera. If `default_zoom` is explicitly set in that mode, the controls say
**Centre local / Centre all**: they centre the selected extent at that exact zoom,
without promising that all geometry fits. With no explicit zoom, they fit bounds.

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `tile_provider` | string | `none` | Tile provider: `none`, `osm`, `cartodb`, `mapbox`, `custom`, `homeassistant` (experimental) |
| `tile_url` | string | - | Custom tile URL template (when `tile_provider: custom`) |
| `tile_attribution` | string | - | Custom tile attribution text |
| `api_key` | string | - | Mapbox API key, also used for `{accessToken}` in a custom `tile_url`. Never sent by `tile_provider: cartodb` |
| `carto_api_key` | string | - | CARTO API key, required for `tile_provider: cartodb`. Never sent to another provider |
| `dark_mode` | string | `auto` | Theme mode: `auto`, `light`, `dark` |
| `auto_fit` | boolean | `true` | Auto-zoom to eligible entities/incidents |
| `fit_excluded_event_types` | string[] | `[]` | Exact, case-sensitive incident `event_type` values excluded from automatic/local camera fit only |
| `fit_padding` | number \| [number, number] | `50` | Padding for auto-fit in pixels |
| `fit_max_zoom` | number | `17` | Maximum zoom level when auto-fitting |

### Tile Providers

The provider selector uses the browser's native select control rather than a Home Assistant-version-specific `ha-select` option/event API. Select a provider explicitly; keyboard and pointer changes use the standard `config-changed` event. No remote basemap remains the default, and the card does not silently fall back to another tile provider. The OSM entry includes its existing usage-policy disclosure. This is a cross-version compatibility measure, not proof of saved-card behavior in every supported Home Assistant release; live save/reopen validation remains necessary.

| Provider | Description | API Key Required | Dark Mode |
|----------|-------------|------------------|-----------|
| `none` | No background imagery (default); incidents are drawn as configured | No | Both |
| `osm` | OpenStreetMap (explicit legacy choice; OSMF policy applies) | No | No |
| `cartodb` | CARTO Voyager, or Dark Matter in dark mode ([CARTO terms](https://carto.com/legal/basemap-terms/) apply) | Yes, `carto_api_key` | Yes |
| `mapbox` | Mapbox Streets | Yes, `api_key` | Yes |
| `homeassistant` | Experimental Home Assistant cached raster tiles | No | Light tiles in both themes |
| `custom` | Your own tile server | Depends | Depends |

**Migration and outages (#279):** Cards without `tile_provider` no longer contact an external tile server. They show a plain background and a small neutral label ("No basemap"; French: "Aucun fond de carte") at the bottom left. The label is not a warning, is not announced, ignores pointer input, and moves a bottom-left count badge up to avoid overlap. The warning notice appears only for a real fault: a provider that fails, an unknown provider, a missing CARTO or Mapbox key or a missing custom URL. The label and the warning never show together. Existing explicit `tile_provider: osm` stays OSM; the card does not silently switch a configured provider. Explicit OSM requests use the canonical `https://tile.openstreetmap.org/{z}/{x}/{y}.png` template without subdomain rotation. The card uses Leaflet image tile requests and configures no cache-bypass headers. OSMF's [tile policy](https://operations.osmfoundation.org/policies/tiles/) requires attribution, a browser Referer and normal HTTP caching, and permits a block without notice. Home Assistant serves `Referrer-Policy: no-referrer`, which would strip the Referer and make OSM return its "Access blocked" tile (#294). OSM tile images therefore set their own `referrerpolicy="strict-origin"`: OSM receives your Home Assistant origin only (scheme, host and port, for example `https://ha.example.com/`), never the dashboard path or query, and nothing when an HTTPS page would load HTTP tiles. CARTO tile images do the same, because a CARTO key with website restrictions needs it. Other providers keep Home Assistant's policy. OSM can still block heavy or non-compliant use; for a dependable emergency map choose a provider whose terms cover your use. If a configured tile layer fails, the card removes it, still draws incidents as configured and shows a notice; change provider settings or reload the card after service recovery. Choose and configure a tile service only when its terms permit your use. The card does not prefetch or cache tiles for offline use; browser HTTP caching and each provider's rules apply. External tile services receive map tile coordinates and browser request details, including the Referer per browser policy; `none` sends no basemap requests. Invalid provider names, absent CARTO or Mapbox keys and missing custom URLs do not fall back to OSM. Home Assistant's [map_tiles integration](https://www.home-assistant.io/integrations/map_tiles/) serves HA's own maps on HA 2026.9+, but its internal API is not assumed to be a supported custom-card raster endpoint.

### Experimental Home Assistant tiles

```yaml
tile_provider: homeassistant
```

This is an explicit opt-in. The provider uses the internal `map_tiles` integration introduced in Home Assistant 2026.9. It is not a supported public custom-card API and may change or disappear. The card detects capability at runtime; an older or incompatible server leaves the map without a basemap, and incidents are drawn as configured. It does not silently contact another tile host.

The card uses the Home Assistant dashboard's own origin, sends a scoped short-lived tile token only in the `X-Map-Tiles-Token` request header, rejects redirects, and does not put credentials in card configuration or image URLs. Home Assistant supplies the cached OpenStreetMap raster tiles; they remain light in both themes. The card retains warning colours and attribution, and overzooms raster tiles above zoom 19 rather than requesting unsupported levels.

The loading chip remains until all tiles for the current view load or the card reports a tile failure. The warning is outside the map, so it does not cover the controls or the map. One automatic retry is attempted; if an error remains, select **Retry tiles**. A partial failure retains usable tiles. Home Assistant's bounded in-memory cache is not an offline map or an availability guarantee. Choose an alternative provider explicitly if needed.

### Example: Mapbox Tiles

```yaml
type: custom:abc-emergency-map-card
tile_provider: mapbox
api_key: pk.your_mapbox_public_access_token
dark_mode: auto
```

### Example: Custom Tiles

```yaml
type: custom:abc-emergency-map-card
tile_provider: custom
tile_url: "https://{s}.tile.example.com/{z}/{x}/{y}.png"
tile_attribution: "Map data &copy; Example"
```

### Theme Modes

| Mode | Behavior |
|------|----------|
| `auto` | Follows Home Assistant theme setting (default) |
| `light` | Always use light mode tiles and UI |
| `dark` | Always use dark mode tiles and UI |

---

## Display Options

Control what elements are shown on the map.

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `show_zones` | boolean | `true` | Show Home Assistant zones |
| `show_warning_levels` | boolean | `true` | Show ABC Emergency incident polygons ("Show Warning Areas" in the editor) |
| `show_legend` | boolean | `true` | Show the collapsed warning level key below the map |
| `show_history` | boolean | `false` | Show entity movement trails |
| `show_badge` | boolean | `true` | Show incident count badge ("Show Incident Count" in the editor) |
| `show_new_indicator` | boolean | `true` | Show "new" count in badge |

### Example

```yaml
type: custom:abc-emergency-map-card
show_zones: true
show_warning_levels: true
show_history: true
show_badge: true
show_new_indicator: true
```

### Warning levels and symbols

Select **Warning levels** (**Niveaux d’alerte** in French) below the map to see all five pins, their names and what they mean. The key starts closed and uses your configured incident colors. Set `show_legend: false` in YAML to hide the key. This leaves the symbols on the map and does not affect warning areas. `show_warning_levels` controls polygons, not the key.

Emergency Warning uses a triangle with an exclamation mark, Watch and Act a diamond with an exclamation mark, and Advice an exclamation mark alone. A circled **i** means Information. A **?** means the level is unknown, not Information. Picture pins carry a small level symbol. On pictures, in incident popups and in the optional incident list, the triangle and diamond are solid so they stay legible at small sizes.

In a Sections dashboard, allow at least six rows with the key, or nine with both the key and the incident list. Without the key the minimums are five and eight respectively.

### Incident list and update time

Set `show_incident_list: true` to show an optional list of incidents below the map (default `false`).

Each row shows the severity, the headline and `Updated <time>` (`Mis à jour <heure>` in French), the time the authority last updated the incident. The time comes only from the incident's `updated` attribute. The card accepts an ISO 8601 date-time with an explicit zone, for example `2026-12-07T14:30:00Z` or `2026-12-07T16:30:15+02:00`. It converts the time to an exact instant and shows it in the Home Assistant language and format. With the "server" time zone setting the card uses the Home Assistant server zone. With "local" it uses the browser zone. Without Home Assistant locale data it shows UTC with a `UTC` label. The `<time>` element carries the normalized UTC ISO value.

If `updated` is missing, has no explicit zone or is not valid, the row shows `Update time not available` (`Heure de mise à jour non disponible` in French). The card also rejects a date that does not exist in the Gregorian calendar, for example `2026-02-30` or `2026-04-31`, and accepts `2028-02-29`. The card never uses the Home Assistant state time (`last_updated` or `last_changed`) as a replacement, because that time shows when Home Assistant saw a change, not when the authority updated the incident. The time does not change the row order or the focus.

### Grouped markers

Set `group_markers: true` to keep warnings and people reachable when they share a point (default `false`).

Grouped warning targets use the same warning colours and level symbols as ordinary pins. If symbols directly overlap, the highest known warning level takes priority. Each place keeps its 24px hit area, and activating any hit area in a group opens the full list of places and levels. Dark and light themes use a contrasting edge; grouped mode does not remove the keyboard controls or the warning-level key.

- A control above the map names each warning location. It shows the number of warnings and the highest known level as text. An unknown level never counts as a level.
- Each person or device has its own control below the map. It is not counted as a warning.
- `hide_markers_for_polygons` and `marker_polygon_threshold` still remove the point target of a single warning that has an area. Two exceptions, because the area alone cannot tell items apart: warnings at identical coordinates keep their target, and so does a warning under another target (for example a person at the same point). The text controls above the map stay in all cases.
- A group that shrinks to one warning stays open.
- Point targets stay at the true positions. Targets that overlap on screen open one list. Items at different positions are called nearby items.
- A tap on overlapping warning areas lists every area at that point. Each entry highlights its own area.
- Details open under the map, not in a popup. Opening and closing them does not move the map.
- `Tab`, `Shift+Tab`, `Enter`, `Space` and `Escape` reach and close every item.
- A place outside the view shows its direction on its control.

Polygons are drawn as before. With many places, only the focused or open one has a connector line.

### Allowed Link and Picture URLs

Links in incident popups (the "More Info" link from `external_link`) and entity marker pictures (from `entity_picture`) are used only when the URL is one of:

- an absolute `http:` or `https:` URL
- a relative path that starts with a single `/`, such as `/local/image.png` (protocol-relative `//host` URLs are not allowed)

Leading and trailing whitespace is trimmed first. Any other value is omitted: `javascript:`, `data:` and other schemes, URLs containing quotes, backslashes, whitespace inside the URL or control characters, and values that cannot be parsed. An invalid link is left out of the popup, and an invalid picture falls back to the domain-coloured marker icon. The rest of the popup and the marker are still shown.

---

## Marker Visibility

Control how entity markers are displayed relative to incident polygons. These options help reduce visual clutter when viewing large-scale incidents.

### How Incidents Are Displayed

Incidents can be displayed as either **markers** (pin icons) or **polygons** (boundary shapes):

| Entity Has | Displays As |
|------------|-------------|
| Polygon/MultiPolygon geometry | Polygon boundary with popup |
| Point-only geometry | Marker with popup |
| No geometry (lat/lon only) | Marker with popup |

By default, when an incident has polygon data, only the polygon is shown (the marker is hidden to reduce visual clutter).

### Configuration Options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `hide_markers_for_polygons` | boolean | `true` | Hide markers when incident has polygon geometry |
| `marker_min_zoom` | number | - | Hide markers below this zoom level (1–20) |
| `marker_polygon_threshold` | number | - | Show markers for polygons whose largest bounding-box extent is at least this many meters; hide markers below this extent |

### Configuration Priority

`marker_min_zoom` hides markers below its configured zoom without hiding drawn warning areas. A high value can hide every marker when the card fits widely separated incidents. The strip below the map counts incidents without a readable warning area at that zoom; people and devices do not count. Select **Show** to make the markers visible without changing the saved configuration, or **Hide** to restore the limit. The override lasts until you select **Hide**, change the configured limit, or leave the card. A very small warning area can get a supplemental marker when markers are visible.

 At or above that zoom, marker eligibility is also controlled by polygon rendering and `hide_markers_for_polygons`:

- When `hide_markers_for_polygons` is `true` and a polygon is actually drawn, its pin is suppressed unless `marker_polygon_threshold` is set and the polygon's largest bounding-box extent is at least that many metres. Equality meets the threshold. Without a size threshold, the pin stays suppressed.
- When `hide_markers_for_polygons` is `false`, or the incident has no drawn polygon, the size threshold does not apply. Point-only incidents are not suppressed by the polygon rule.

Drawn warning areas use the same severity shapes as pins, even when the point pin is suppressed. A short line connects a symbol to a small or overlapping area if it cannot fit clearly inside. If a symbol cannot be placed, select the warning under **Areas in this view** to highlight its exact outline and show its symbol when space permits. The **Warning levels** legend explains the shapes.
- `show_warning_levels: false` disables polygon rendering, so polygon-based pin suppression does not apply.

The size extent is the largest width or height of the polygon's bounding box, not its area or perimeter. These settings affect marker visibility only; neither `marker_min_zoom` nor `marker_polygon_threshold` guarantees that any pin will be visible.

### Example: Show Markers for All Incidents

Disable polygon rendering to show only markers:

```yaml
type: custom:abc-emergency-map-card
geo_location_sources:
  - sensor.abc_emergency_auremer_incidents_total
show_warning_levels: false
```

### Example: Show Polygons Only (Hide Markers)

Default behavior - markers hidden when polygon exists:

```yaml
type: custom:abc-emergency-map-card
geo_location_sources:
  - sensor.abc_emergency_auremer_incidents_total
hide_markers_for_polygons: true
```

### Example: Show Both Polygons and Markers

Display markers alongside polygon boundaries:

```yaml
type: custom:abc-emergency-map-card
geo_location_sources:
  - sensor.abc_emergency_auremer_incidents_total
hide_markers_for_polygons: false
```

### Example: Show Markers Only When Zoomed In

Allow markers at zoom 12 and above (polygon pins still follow the polygon visibility rules):

```yaml
type: custom:abc-emergency-map-card
geo_location_sources:
  - sensor.abc_emergency_auremer_incidents_total
hide_markers_for_polygons: true
marker_min_zoom: 12
```

### Example: Show Markers for Larger Incidents

For drawn polygons, suppress pins unless their largest bounding-box extent is at least 10km. This does not guarantee a pin is visible: `marker_min_zoom` still applies, and polygon rendering must be enabled. Polygons remain visible regardless of marker filters.

```yaml
type: custom:abc-emergency-map-card
geo_location_sources:
  - sensor.abc_emergency_auremer_incidents_total
hide_markers_for_polygons: true
marker_polygon_threshold: 10000
```

### Example: Combine Zoom and Size Thresholds

Allow polygon pins only at zoom 10 or higher and for drawn polygons with extent at least 5km. Smaller polygons stay visible without pins; the settings do not guarantee pins for other incidents:

```yaml
type: custom:abc-emergency-map-card
geo_location_sources:
  - sensor.abc_emergency_auremer_incidents_total
hide_markers_for_polygons: true
marker_min_zoom: 10
marker_polygon_threshold: 5000
```

---

## Alert Colors

Customize the colors used for incident severity levels. By default, the card uses the Australian Warning System color scheme.

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `alert_color_preset` | string | `australian` | Color preset: `australian`, `us_nws`, `eu_meteo`, `high_contrast` |
| `alert_colors` | object | - | Custom colors for individual alert levels (overrides preset) |

### Color Presets

| Preset | Extreme | Severe | Moderate | Minor | Description |
|--------|---------|--------|----------|-------|-------------|
| `australian` | Red (#cc0000) | Orange (#ff6600) | Yellow (#ffcc00) | Blue (#3366cc) | Australian Warning System (default) |
| `us_nws` | Red (#cc0000) | Orange (#ff6600) | Yellow (#ffcc00) | Cyan (#00bfff) | US National Weather Service style |
| `eu_meteo` | Red (#cc0000) | Orange (#ff6600) | Yellow (#ffcc00) | Green (#33cc33) | European Meteorological style |
| `high_contrast` | Dark Red (#990000) | Dark Orange (#cc5500) | Dark Yellow (#ccaa00) | Dark Blue (#003399) | Accessibility-focused darker variants |

### Example: Using a Preset

```yaml
type: custom:abc-emergency-map-card
geo_location_sources:
  - sensor.abc_emergency_auremer_incidents_total
alert_color_preset: us_nws
```

### Example: Custom Colors

Override individual alert levels with custom colors:

```yaml
type: custom:abc-emergency-map-card
geo_location_sources:
  - sensor.abc_emergency_auremer_incidents_total
alert_colors:
  extreme: "#ff0000"
  severe: "#ff8800"
  moderate: "#ffdd00"
  minor: "#0088ff"
```

### Example: Preset with Overrides

Start with a preset and override specific levels:

```yaml
type: custom:abc-emergency-map-card
geo_location_sources:
  - sensor.abc_emergency_auremer_incidents_total
alert_color_preset: australian
alert_colors:
  minor: "#00ff00"  # Override just the minor level
```

### Alert Level Mapping

| Level | Australian Term | US NWS Term | Meaning |
|-------|-----------------|-------------|---------|
| `extreme` | Emergency Warning | Warning | Immediate danger - take action now |
| `severe` | Watch and Act | Watch | Conditions changing - prepare to act |
| `moderate` | Advice | Advisory | Incident occurring - stay informed |
| `minor` | Information | Statement | General information |

---

## Zone Styling

Customize the appearance of Home Assistant zones.

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `zone_color` | string | `#4285f4` | Zone fill color (CSS color value) |
| `zone_opacity` | number | `0.2` | Zone fill opacity (0-1) |
| `zone_border_opacity` | number | `0.5` | Zone border opacity (0-1) |

### Example

```yaml
type: custom:abc-emergency-map-card
show_zones: true
zone_color: "#ff0000"
zone_opacity: 0.3
zone_border_opacity: 0.8
```

---

## History Trails

Configure entity movement history trails.

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `show_history` | boolean | `false` | Enable history trails |
| `history_entities` | string[] | - | Specific entities to show history for (defaults to all) |
| `history_line_weight` | number | `3` | Trail line weight in pixels |
| `hours_to_show` | number | `24` | Hours of history to display |

### Example

```yaml
type: custom:abc-emergency-map-card
show_history: true
history_entities:
  - person.john
  - device_tracker.car
history_line_weight: 4
hours_to_show: 12
```

---

## Animations

Configure incident animations and transitions.

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `animations_enabled` | boolean | `true` | Enable pulse/glow effects |
| `animation_duration` | number | `2000` | Animation duration in milliseconds |
| `geometry_transitions` | boolean | `true` | Enable smooth polygon morphing |
| `transition_duration` | number | `500` | Transition duration in milliseconds |

### Example

```yaml
type: custom:abc-emergency-map-card
animations_enabled: true
animation_duration: 3000
geometry_transitions: true
transition_duration: 750
```

### Disabling Animations

For users who prefer reduced motion:

```yaml
type: custom:abc-emergency-map-card
animations_enabled: false
geometry_transitions: false
```

> **Note:** The card also follows the `prefers-reduced-motion` setting without any option: incident animations, boundary transitions, map pans and zooms, the pin hover scale and fades all stop, and the change applies without a reload.

When `animations_enabled` is `false` or your system requests reduced motion, changed incident pins and warning areas show a still **+ New** or **↻ Updated** label for `animation_duration`. The label does not replace the warning-level symbol or take keyboard focus. In a crowded view, labels that would cover other markers or map controls stay out of the way; the change remains in the incident control's screen-reader description.

---

## Badge Settings

Configure the incident count badge.

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `show_badge` | boolean | `true` | Show the badge |
| `show_new_indicator` | boolean | `true` | Show "new" count for recent incidents |
| `badge_position` | string | `top-right` | Badge position |

### Badge Positions

| Position | Description |
|----------|-------------|
| `top-left` | Top left corner of the map |
| `top-right` | Top right corner of the map (default) |
| `bottom-left` | Bottom left corner of the map |
| `bottom-right` | Bottom right corner of the map |

### Example

```yaml
type: custom:abc-emergency-map-card
show_badge: true
show_new_indicator: true
badge_position: bottom-right
```

---

## Tile Providers

Detailed configuration for each tile provider.

### OpenStreetMap (explicit only)

No API key is required, but the OSMF tile policy limits this best-effort service. Verify it permits your usage:

```yaml
type: custom:abc-emergency-map-card
tile_provider: osm
```

### CARTO

Clean tiles with dark mode support. CARTO requires an API key since 25 September 2026:

```yaml
type: custom:abc-emergency-map-card
tile_provider: cartodb
carto_api_key: your_carto_api_key
dark_mode: auto
```

1. Request a free key at [carto.com/basemaps/apikey](https://carto.com/basemaps/apikey/). You need an e-mail address, not a CARTO account. Personal use is free up to 5 million tiles a month, commercial use up to 1 million.
2. Put the key in the **CARTO API Key** field of the visual editor, or in `carto_api_key`. A Mapbox key in `api_key` is not used for CARTO.

Without a key the card requests nothing from CARTO. It still draws incidents as configured and says "This affects only the background map. CARTO needs an API key. Add it in card settings."

**Who can see the key:** anyone who can open the dashboard, because the browser needs it to load the tiles. Any signed-in Home Assistant user can also read it through the API, even if the dashboard is limited to administrators. This is also true with `!secret`, and for a Mapbox key.

**Limit the key:** CARTO keys are made for use in web pages. In the [CARTO dashboard](https://dashboard.basemaps.carto.com) you can limit a key to the host names of your Home Assistant, without `https://` and port. List every address you use, local and remote. CARTO does not allow `localhost` or `127.0.0.1` together with public addresses in one key. CARTO receives the address of your Home Assistant (scheme, host and port) with each tile request, but not the dashboard path. A key with website restrictions works only with `tile_provider: cartodb`.

**Wrong key:** CARTO answers with a normal image that says "API KEY REQUIRED", so the card cannot detect it. See [Troubleshooting](troubleshooting.md#carto-tiles-say-api-key-required).

### Mapbox

High-quality tiles, requires a public access token (`pk.`). Anyone who can open the dashboard, and any signed-in Home Assistant user, can see it:

```yaml
type: custom:abc-emergency-map-card
tile_provider: mapbox
api_key: pk.your_mapbox_public_access_token
dark_mode: auto
```

Get your token at [console.mapbox.com](https://console.mapbox.com/account/access-tokens/).

### Custom Tile Server

Use any tile server:

```yaml
type: custom:abc-emergency-map-card
tile_provider: custom
tile_url: "https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png"
tile_attribution: "Map data &copy; OpenTopoMap contributors"
```

URL placeholders:
- `{s}` - Subdomain (for load balancing)
- `{z}` - Zoom level
- `{x}` - Tile X coordinate
- `{y}` - Tile Y coordinate

---

## Dynamic Entity Discovery

Use either source option to dynamically discover and display incident entities. The existing sensor-list option remains unchanged.

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `geo_location_sources` | string[] | `[]` | Sensor/binary_sensor entity IDs that expose `entity_ids` or `containing_entity_ids` |
| `native_geo_location_sources` | string[] | `[]` | Exact Home Assistant `geo_location` `attributes.source` values; all matching entities are included |

### How It Works

`geo_location_sources` reads `entity_ids` or `containing_entity_ids` from configured sensor and binary_sensor entity IDs, as it did before this feature.

`native_geo_location_sources` matches exact string values from each `geo_location` entity's `attributes.source`. It includes every geo_location entity with a selected value. If two integration instances use the same source value, the card includes entities from both. The card checks current Home Assistant states on updates, so entities that enter or leave a source are reflected without a separate full-state scan.

### Available Sources

| Sensor Pattern | Description |
|----------------|-------------|
| `sensor.abc_emergency_*_incidents_total` | All incidents |
| `sensor.abc_emergency_*_bushfires` | Bushfire incidents |
| `sensor.abc_emergency_*_floods` | Flood incidents |
| `sensor.abc_emergency_*_storms` | Storm incidents |
| `sensor.abc_emergency_*_emergency_warnings` | Emergency Warning level |
| `sensor.abc_emergency_*_watch_and_acts` | Watch and Act level |
| `sensor.abc_emergency_*_advices` | Advice level |
| `binary_sensor.abc_emergency_*_inside_polygon` | Incidents affecting a location |

### Example: Native Home Assistant Source Names

Select source names as they appear in `geo_location` entity attributes. Quote values that contain spaces.

```yaml
type: custom:abc-emergency-map-card
title: Native Geolocation Sources
native_geo_location_sources:
  - "ABC Emergency"
  - "ABC Emergency Victoria"
```

The card includes all matching entities. If multiple instances use the same value, they are included together.

### Example: Show All Incidents

```yaml
type: custom:abc-emergency-map-card
title: All Incidents
geo_location_sources:
  - sensor.abc_emergency_auremer_incidents_total
```

### Example: Show Only Bushfires

```yaml
type: custom:abc-emergency-map-card
title: Bushfires Only
geo_location_sources:
  - sensor.abc_emergency_auremer_bushfires
```

### Example: Show Incidents Affecting Home

```yaml
type: custom:abc-emergency-map-card
title: Incidents Affecting Me
geo_location_sources:
  - binary_sensor.abc_emergency_auremer_inside_polygon
```

### Example: Multiple Sources

```yaml
type: custom:abc-emergency-map-card
title: High Priority Incidents
geo_location_sources:
  - sensor.abc_emergency_auremer_emergency_warnings
  - sensor.abc_emergency_auremer_watch_and_acts
```

---

## Full Configuration Example

A comprehensive example using all available options:

```yaml
type: custom:abc-emergency-map-card
title: Complete Emergency Map

# Core Settings
entities:
  - person.john
  - person.jane
  - device_tracker.car
default_zoom: 10
hours_to_show: 24

# Map Settings
tile_provider: cartodb
carto_api_key: your_carto_api_key
dark_mode: auto
auto_fit: true
fit_padding: 50
fit_max_zoom: 17

# Display Options
show_zones: true
show_warning_levels: true
show_history: true
show_badge: true
show_new_indicator: true

# Alert Colors
alert_color_preset: australian
alert_colors:
  # Override specific levels if needed
  # extreme: "#ff0000"

# Zone Styling
zone_color: "#4285f4"
zone_opacity: 0.2
zone_border_opacity: 0.5

# History Trails
history_entities:
  - person.john
history_line_weight: 3

# Animations
animations_enabled: true
animation_duration: 2000
geometry_transitions: true
transition_duration: 500

# Badge
badge_position: top-right

# Dynamic Entity Discovery
geo_location_sources:
  - sensor.abc_emergency_auremer_incidents_total
```

---

## See Also

- [Getting Started](getting-started.md) - First-time setup guide
- [Features](features.md) - Detailed feature documentation
- [Examples](examples/) - Copy-paste configuration examples
- [Troubleshooting](troubleshooting.md) - Common issues and solutions
