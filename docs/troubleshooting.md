# Troubleshooting Guide

Common issues and their solutions for the ABC Emergency Map Card.

---

## Table of Contents

- [Installation Issues](#installation-issues)
- [Configuration Issues](#configuration-issues)
  - [Map Shows But No Polygons](#map-shows-but-no-polygons)
  - [Incidents Not Visible](#incidents-not-visible-marker-visibility-issues)
  - [Map is Blank/Grey](#map-is-blankgrey)
  - [Wrong Location Displayed](#wrong-location-displayed)
- [Display Issues](#display-issues)
- [Cast Issues](#cast-issues)
- [Performance Issues](#performance-issues)
- [Integration Issues](#integration-issues)
- [Offline and Network Use](#offline-and-network-use)
- [Getting Help](#getting-help)

---

## Installation Issues

### Card Not Appearing in Lovelace

**Symptoms:**
- Card doesn't show in the "Add Card" dialog
- "Custom element doesn't exist" error

**Solutions:**

1. **Refresh your browser**
   - Press `Ctrl+F5` (Windows/Linux) or `Cmd+Shift+R` (Mac)
   - This clears cached JavaScript

2. **Verify resource is loaded**
   - Go to **Settings** > **Dashboards** > **Resources**
   - Check that `abc-emergency-map-card.js` is listed
   - Check that there is only one resource for the card, of type **JavaScript module**.
   - If you manage resources in YAML, check the entry under `lovelace.resources` instead.

3. **Check the installation method**
   - Marketplace: Open **Settings** > **Marketplace** and confirm that **ABC Emergency Map Card** shows as installed. For a new install, use **Add from link**; the card is not in the catalog.
   - Legacy HACS: Open **HACS** and confirm that **ABC Emergency Map Card** shows as downloaded.
   - Manual: Check that the standalone JavaScript file exists under `www` in your Home Assistant configuration directory.

4. **Check browser console**
   - Press `F12` to open Developer Tools
   - Look for errors in the Console tab
   - Common errors:
     - `404 Not Found` - Resource URL incorrect
     - `SyntaxError` - Corrupted download

### "Custom element doesn't exist: abc-emergency-map-card"

**Cause:** The JavaScript module hasn't loaded.

**Solutions:**

1. **Check the resource URL for your installation:**
   - Marketplace: Use the URL registered by Marketplace or shown in the install dialog. It starts with `/local/community/lovelace-abc-emergency-map/abc-emergency-map-card.js`.
   - Legacy HACS: Use the `/hacsfiles/` URL shown by HACS. On a migrated system, follow the Home Assistant repair if it asks you to update an old YAML resource URL.
   - Manual: Use the URL that matches your file under `www`. The [manual installation guide](getting-started.md#manual-installation) uses `/local/abc-emergency-map-card.js`.

2. **Reload the dashboard tab.** If the error occurs after you update, reload before you open the card editor again.

3. **Check for a Home Assistant repair.** Restart if Home Assistant could not serve resources because the `www` directory was created after startup.

---

## Configuration Issues

### Map Shows But No Polygons

**Symptoms:**
- Map loads correctly
- No incident polygons visible
- Badge shows "0"

**Possible Causes:**

1. **No active incidents (good news!)**
   - Check [ABC Emergency](https://www.abc.net.au/emergency) for current incidents
   - If there are no incidents, the map will be empty

2. **ABC Emergency Integration not installed**
   - Install from: https://github.com/troykelly/homeassistant-abcemergency
   - Configure the integration after installation

3. **Wrong entity configuration**
   - Check that entities exist in Developer Tools > States
   - Verify entity IDs are correct

4. **`geo_location_sources` misconfigured**
   ```yaml
   # Correct format
   geo_location_sources:
     - sensor.abc_emergency_auremer_incidents_total
   ```

### Incidents Not Visible (Marker Visibility Issues)

**Symptoms:**
- Incident appears on ABC Emergency website but not on your map
- Polygon visible but no marker
- Marker disappears when zooming out

**Solutions:**

1. **Check geometry type**

   Some incidents have Point-only geometry (no polygon boundaries). Check the entity's `geometry_type` attribute in Developer Tools > States.

   | Geometry Type | Default Display |
   |---------------|-----------------|
   | Polygon/MultiPolygon | Polygon boundary (marker hidden) |
   | Point | Marker only |
   | None | Marker at lat/lon |

2. **Check visibility settings**

   | Symptom | Possible Cause | Fix |
   |---------|----------------|-----|
   | No polygons visible | `show_warning_levels: false` | Set to `true` |
   | No markers visible | `hide_markers_for_polygons: true` | Set to `false` |
   | Markers disappear when zooming out | `marker_min_zoom` set | Lower the value or remove |
   | Small polygon marker hidden | Polygon extent is below `marker_polygon_threshold` | Lower the threshold; polygons at or above it show markers |

3. **Show both polygons and markers**

   ```yaml
   type: custom:abc-emergency-map-card
   geo_location_sources:
     - sensor.abc_emergency_auremer_incidents_total
   hide_markers_for_polygons: false
   ```

4. **Check for configuration conflicts**

   The card logs warnings to the browser console for problematic configurations:
   - Open Developer Tools (F12) > Console
   - Look for messages starting with "ABC Emergency Map:"
   - Common warnings:
     - "marker_min_zoom set but hide_markers_for_polygons is false"
     - "marker_polygon_threshold set but hide_markers_for_polygons is false"

5. **Point-only geometry incidents**

   If an incident only has Point geometry (no polygon boundaries from the data source):
   - Set `hide_markers_for_polygons: false` to ensure markers are visible
   - These incidents display as markers, not polygons
   - The `marker_min_zoom` and `marker_polygon_threshold` options still apply

---

### Map is Blank/Grey

**Symptoms:**
- Card appears but map is blank
- Grey/white area where map should be

**Possible Causes:**

1. **Tile provider issues**
   ```yaml
   # Needs no key
   tile_provider: osm
   ```

2. **API key missing (CARTO or Mapbox)**
   ```yaml
   tile_provider: cartodb
   carto_api_key: your_carto_api_key  # Required for CARTO
   ```
   ```yaml
   tile_provider: mapbox
   api_key: pk.your_valid_mapbox_key  # Required for Mapbox
   ```

3. **Network/firewall blocking tiles**
   - Check if you can access tile URLs directly
   - Corporate firewalls may block OpenStreetMap

4. **Custom tile URL incorrect**
   ```yaml
   # Verify URL format
   tile_url: "https://tiles.example.org/{z}/{x}/{y}.png"  # Replace with your permitted server
   ```

### CARTO Tiles Say "API KEY REQUIRED"

CARTO got no key, or did not accept the key. It sends these tiles as normal images, so the card cannot show a warning.

1. **After CARTO's change of 25 September 2026:** card versions 1.3.3 and older send no key. Update the card, then add a key in `carto_api_key` ([how to get one](configuration.md#carto)).
2. Compare the key with the one in the e-mail from CARTO. CARTO treats an incomplete key, or one with its letters changed to upper case, as no key.
3. Check the key and its usage in the [CARTO dashboard](https://dashboard.basemaps.carto.com).
4. If the key was not valid before and is valid now, clear the browser's cached images. The browser can keep these tiles for 30 days. A new or corrected key needs no clearing, because the tile address changes.

With `tile_provider: custom` and a CARTO address in `tile_url`, change to `tile_provider: cartodb`, or add `?key=your_carto_api_key` to that address. A key with website restrictions works only with `tile_provider: cartodb`, because custom tiles do not send the address of your Home Assistant.

### CARTO or Mapbox Tiles Could Not Be Loaded

The provider refused the key, or you have no connection to it. Check the key first.

For CARTO, also check the website restrictions of the key. CARTO refuses requests (403) from an address that is not in the list:

- Add each host name that you use to open Home Assistant, or remove the restriction. Then reload the page.
- CARTO does not allow `localhost` or `127.0.0.1` together with public addresses in one key. Use a second key, or open Home Assistant with its host name.

### Wrong Location Displayed

**Symptoms:**
- Map shows unexpected area
- Entities not visible

**Solutions:**

1. **Set explicit center/zoom:**
   ```yaml
   default_zoom: 10
   auto_fit: false
   ```

2. **Check entity coordinates:**
   - Developer Tools > States
   - Verify latitude/longitude are correct

3. **Disable auto-fit temporarily:**
   ```yaml
   auto_fit: false
   ```

---

## Display Issues

### Dark Mode Not Working

**Symptoms:**
- Map stays light when HA is in dark mode
- Incorrect theme colors

**Solutions:**

1. **Check `dark_mode` setting:**
   ```yaml
   dark_mode: auto  # Should detect automatically
   ```

2. **Use provider with dark support:**
   ```yaml
   tile_provider: cartodb  # Has dark variant
   carto_api_key: your_carto_api_key
   dark_mode: auto
   ```

3. **Force dark mode:**
   ```yaml
   dark_mode: dark
   ```

### Zones Not Showing

**Symptoms:**
- Zones exist in HA but not on map

**Solutions:**

1. **Enable zones:**
   ```yaml
   show_zones: true
   ```

2. **Check zone configuration:**
   - Developer Tools > States > zone.*
   - Verify zones have latitude, longitude, and radius

3. **Zoom out:**
   - Zones may be outside current view
   - Enable auto-fit: `auto_fit: true`

### Badge Not Displaying

**Symptoms:**
- No badge visible on map

**Solutions:**

1. **Enable badge:**
   ```yaml
   show_badge: true
   ```

2. **No incidents:**
   - Badge may hide when count is 0
   - Verify incidents exist

3. **Check position:**
   ```yaml
   badge_position: top-right  # Try different positions
   ```

### Animations Not Working

**Symptoms:**
- No pulse effects on new incidents
- No transition animations

**Solutions:**

1. **Enable animations:**
   ```yaml
   animations_enabled: true
   geometry_transitions: true
   ```

2. **Check browser settings:**
   - Some browsers/OS have "reduce motion" enabled
   - The card respects `prefers-reduced-motion`

3. **Verify incident is "new":**
   - Only incidents < 5 minutes old animate

---

## Cast Issues

This card includes experimental support for Google Cast devices (Chromecast, Nest Hub, etc.).

### Configuration Error on Cast

**Symptoms:**
- Card shows "Configuration Error" when cast to Chromecast/Nest Hub
- Works fine in regular browsers

**Possible Causes:**

1. **Network restrictions in Cast environment**
   - Cast devices may have limited network access
   - CDN resources may fail to load

2. **CORS issues**
   - Some Home Assistant configurations may not have proper CORS headers for Cast

**Solutions:**

1. **Check console logs on Cast**
   - Cast devices are difficult to debug
   - The card logs detailed error messages with Cast-specific diagnostics

2. **Verify CORS configuration**
   Add to your `configuration.yaml`:
   ```yaml
   http:
     cors_allowed_origins:
       - https://cast.home-assistant.io
   ```
   (Note: HA 0.97+ should handle this automatically)

3. **Check the browser engine of the device**
   - The card needs an engine that supports ES2022 class static blocks (Chrome 94 or later)
   - An older engine cannot load the card, and the card cannot show its own error

4. **Use built-in map card for Cast**
   If custom cards continue to fail, use the native map card for Cast dashboards:
   ```yaml
   type: map
   geo_location_sources:
     - abc_emergency
   entities:
     - zone.home
   dark_mode: true
   ```

### Cast Shows Loading Indicator

**Symptoms:**
- Card stuck on "Loading map (Cast mode)..."

**Solutions:**

1. **Check network connectivity**
   - The Cast device must reach your Home Assistant instance to load the card
   - Leaflet is bundled in the card, so no CDN access is needed for it

2. **Wait longer**
   - Cast devices may be slower than desktop browsers

3. **Check for firewall rules**
   - Ensure the device can reach Home Assistant and your tile server

### Debugging Cast Issues

The card provides enhanced logging in Cast environments:

```
ABC Emergency Map: Cast environment detected { ... }
ABC Emergency Map: Loading Leaflet in Cast environment
ABC Emergency Map: Leaflet X.X.X ready (HA local CSS)
ABC Emergency Map: Successfully initialized in Cast environment
```

Errors show specific error types:
```
ABC Emergency Map: Cast error type: CORS_BLOCKED|RESOURCE_LOAD_FAILED|etc
```

To debug:
1. Open the Cast device's debug URL (if available)
2. Or use the Home Assistant Cast app's debugging features
3. Check for error patterns in the console

---

## Performance Issues

### Map is Slow/Laggy

**Symptoms:**
- Slow pan/zoom
- Delayed updates
- Browser becomes unresponsive

**Solutions:**

1. **Reduce history window:**
   ```yaml
   hours_to_show: 12  # Reduce from 24
   show_history: false  # Disable if not needed
   ```

2. **Limit entities:**
   ```yaml
   history_entities:
     - person.john  # Only specific entities
   ```

3. **Disable animations:**
   ```yaml
   animations_enabled: false
   geometry_transitions: false
   ```

4. **Use simpler tiles:**
   ```yaml
   tile_provider: osm  # Lighter than Mapbox
   ```

### High Memory Usage

**Symptoms:**
- Browser tab uses excessive memory
- Page crashes on mobile

**Solutions:**

1. **Reduce history:**
   ```yaml
   hours_to_show: 6
   show_history: false
   ```

2. **Limit incident sources:**
   ```yaml
   geo_location_sources:
     - sensor.abc_emergency_auremer_emergency_warnings  # Only high priority
   ```

---

## Integration Issues

### Entity Not Updating

**Symptoms:**
- Map shows stale data
- Incidents don't update

**Solutions:**

1. **Check ABC Emergency Integration:**
   - Developer Tools > States
   - Verify geo_location entities are updating

2. **Restart integration:**
   - Settings > Integrations > ABC Emergency > Reload

3. **Check WebSocket connection:**
   - Browser console for connection errors

### Entity ID Mismatch

**Symptoms:**
- Sensors report entities that don't exist
- `geo_location_sources` doesn't find entities

**Known Issue:** Entity IDs generated by sensors may not match actual entity IDs.

**Workaround:**
- Use explicit entity configuration instead of `geo_location_sources`
- Check actual entity IDs in Developer Tools > States

---

## Browser Console Debugging

### How to Access

1. Press `F12` to open Developer Tools
2. Click "Console" tab
3. Filter by "abc-emergency" if available

### Common Errors

| Error | Cause | Solution |
|-------|-------|----------|
| `404 Not Found` | Resource URL wrong | Fix URL in Resources |
| `Uncaught TypeError` | API mismatch | Update card to latest |
| `Failed to fetch` | Network issue | Check internet/firewall |
| `Invalid configuration` | YAML error | Validate configuration |

### Getting Debug Information

For bug reports, include:
1. Browser console errors
2. Card configuration (YAML)
3. Home Assistant version
4. Card version
5. Screenshot of issue

---

## Offline and Network Use

The card runs on a local network with no public internet only in part. This section states what works without the network and what still needs it.

### Leaflet (the map library)

The card ships its own copy of Leaflet 1.9.4 (JavaScript and stylesheet, from the same package), so a normal start makes no CDN request for Leaflet.

The card loads the stylesheet for each card in this order and stops at the first that succeeds:

1. Home Assistant's own local Leaflet stylesheet. Works offline.
2. The stylesheet bundled in the card. Works offline.
3. `unpkg.com`, then `cdn.jsdelivr.net`. Needs the network. Reached only if the bundled copy is not usable.

The card draws with its bundled script, whatever another part of the page put in `window.L`. It does not change that value or its icon defaults. The card sets `window.L` only when the page has none. Home Assistant's Leaflet and the CDNs are only later fallbacks, used if the bundled copy is not usable. A failed link or script is removed and never counted as loaded.

With no public network, a card that is configured with a local tile URL starts and draws its markers and tiles. The browser console shows `Using HA's local Leaflet CSS`, or `Using bundled Leaflet CSS` if Home Assistant's stylesheet is not available. The [Cast assessment](126-cast-assessment.md) records how this was checked.

### Map tiles (the map background)

The default card sends no tile requests and draws incidents and polygons, as configured, over a blank background. An explicitly configured tile provider can fetch network tiles. If a configured provider refuses access or fails, the card removes its tiles and shows a basemap notice; it does not switch to OSM. The card does not serve tiles itself.

To keep a basemap offline, run a local tile server and configure the card's tile provider to point at it. The card does not ship tiles.

### Incident data

Incident data comes from Home Assistant's own entity states, so it needs no external host beyond the ABC Emergency integration's own feed.

### Release size

Each release has a single file, `abc-emergency-map-card.js`, and a ZIP with a smaller main file that loads separate chunks. Both include Leaflet's script and stylesheet. At v1.2.49 the single file is 365,497 bytes raw and 103,017 bytes gzipped (level 9), and the ZIP is 497,197 bytes.

CI prints the gzip size (`gzip -9 -n`) in bytes and in KiB (1024 bytes). It warns above 500 KiB. This is an advisory warning, not a hard gate. No smaller budget is enforced.

### Cast devices

Cast is not verified: the card has not been run on a Cast receiver. The card needs no CDN for Leaflet, and needs an engine that can parse ES2022 (Chrome 94 or later). Tiles still need their own network access unless a local tile server is configured. See the [Cast assessment](126-cast-assessment.md).

---

## Getting Help

### Before Reporting an Issue

1. **Update to latest version** - Many issues are fixed in updates
2. **Check existing issues** - Your problem may already be reported
3. **Try minimal configuration** - Isolate the issue

### Reporting an Issue

File issues at: https://github.com/troykelly/lovelace-abc-emergency-map/issues

Include:
- Card version
- Home Assistant version
- Browser and version
- Configuration (YAML)
- Console errors
- Steps to reproduce

### Community Help

- [Home Assistant Community](https://community.home-assistant.io/)
- [GitHub Discussions](https://github.com/troykelly/lovelace-abc-emergency-map/discussions)

---

## See Also

- [Getting Started](getting-started.md) - Installation guide
- [Configuration](configuration.md) - Configuration reference
- [Features](features.md) - Feature documentation
