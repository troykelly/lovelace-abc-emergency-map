# Getting Started

## Prerequisites

1. Sign in to Home Assistant as an administrator to install the card and manage dashboard resources.
2. Install the separate [ABC Emergency integration](https://github.com/troykelly/homeassistant-abcemergency#readme) to get incident data. Follow its installation instructions, then set it up under **Settings** > **Devices & services** > **Add integration** > **ABC Emergency**. The map card does not install this integration.

## Installation

Choose **one** method. Do not register the card twice.

| Method | When to use it |
| --- | --- |
| [Home Assistant Marketplace](#home-assistant-marketplace-recommended) | Recommended on Home Assistant **2026.11 or later**. Home Assistant **2026.12 or later** can use the ZIP; 2026.11 uses the standalone JavaScript file. |
| [HACS](#hacs-legacy) | Use on older Home Assistant installations that already run HACS. No separate Marketplace add-on is needed on newer versions. |
| [Manual installation](#manual-installation) | Use if you prefer to install and update the standalone JavaScript file yourself. |

The project declares `2024.1.0` as the minimum for the legacy build in its release metadata. This is not a verified compatibility range. It does not make Marketplace available before 2026.11. See [Tested versions](#tested-versions) for the versions that were tested.

### Home Assistant Marketplace (recommended)

[![Open ABC Emergency Map Card in Marketplace](https://my.home-assistant.io/badges/marketplace_repository.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=troykelly&repository=lovelace-abc-emergency-map&category=plugin)

1. Open **Settings** > **Marketplace**. Read and accept the community software warning if prompted.
2. Select **Add from link** in the upper-right corner. The card is a custom repository and is not in the Marketplace catalog.
3. Enter `https://github.com/troykelly/lovelace-abc-emergency-map` and select **Add**. If prompted, [connect your GitHub account](https://www.home-assistant.io/integrations/marketplace/#connecting-github). Select **Dashboard** if asked for the repository type.
4. Open **ABC Emergency Map Card**, select **Install**, review the release, and select **Install** again.
5. Let Marketplace register the dashboard resource. If you manage resources in YAML, add the JavaScript module URL shown in the install dialog to your `lovelace.resources` instead. The URL starts with `/local/community/lovelace-abc-emergency-map/abc-emergency-map-card.js`.
6. Restart Home Assistant if a repair asks for it. Reload your browser, then [add the card to your dashboard](#adding-the-card-to-your-dashboard).

Use **Settings** > **Updates** for Marketplace updates. Reload the browser after an update. If an editor tab was open during the update, reload that tab before you open the editor again.

### HACS (legacy)

[![Open ABC Emergency Map Card in HACS](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=troykelly&repository=lovelace-abc-emergency-map&category=plugin)

1. Open **HACS** from the sidebar.
2. Open the three-dot menu and select **Custom repositories**.
3. Enter `https://github.com/troykelly/lovelace-abc-emergency-map`. Select **Dashboard** (called **Lovelace** in older HACS versions) and select **Add**.
4. Search for **ABC Emergency Map Card**, open the repository, then select **Download** and confirm.
5. Check that HACS registered the `abc-emergency-map-card.js` resource. If you manage resources in YAML, add the `/hacsfiles/` URL shown by HACS to your `lovelace.resources` as `type: module`.
6. Reload the browser, then [add the card to your dashboard](#adding-the-card-to-your-dashboard).

Use HACS to update the card until you upgrade to Marketplace. The legacy download remains a single file.

### Move an existing HACS install to Marketplace

1. Back up Home Assistant before you upgrade.
2. Upgrade to Home Assistant **2026.11 or later**. Home Assistant [migrates HACS installations automatically](https://www.home-assistant.io/integrations/marketplace/#coming-from-hacs). Do not uninstall or install the card again first.
3. Open **Settings** > **Marketplace** and confirm that **ABC Emergency Map Card** shows as installed. Keep your existing card configuration, including `type: custom:abc-emergency-map-card`.
4. If you manage resources in YAML, replace the old `/hacsfiles/` URL as described in the migration repair. Do not keep both resource entries.
5. Reload the browser and open your existing dashboard. Use **Settings** > **Updates** for future card updates.

### Manual installation

1. Download the standalone `abc-emergency-map-card.js` from the [latest release](https://github.com/troykelly/lovelace-abc-emergency-map/releases/latest), not the ZIP or the source archive.
   To check the download before installing it, save `SHA256SUMS` from the **same release** in the same folder. On Linux, run `sha256sum --check --ignore-missing SHA256SUMS` there and confirm `abc-emergency-map-card.js: OK`. On macOS, compare `shasum -a 256 abc-emergency-map-card.js` with its entry. On Windows, use `Get-FileHash .\abc-emergency-map-card.js -Algorithm SHA256` in PowerShell. If the values differ, do not install the file. These checks detect corrupted downloads, not publisher identity.
2. Copy it to `www/abc-emergency-map-card.js` inside your Home Assistant configuration directory. Restart Home Assistant if you just created the `www` directory.
3. Register `/local/abc-emergency-map-card.js` as a **JavaScript module** in **Settings** > **Dashboards** > three-dot menu > **Resources**. Enable Advanced Mode in your profile if you do not see **Resources**.
4. If you manage resources in YAML, use this entry instead. Merge it into your existing `lovelace` section; do not add a second section:

   ```yaml
   lovelace:
     resources:
       - url: /local/abc-emergency-map-card.js
         type: module
   ```

5. Reload the browser, then [add the card to your dashboard](#adding-the-card-to-your-dashboard).

To update manually, replace the JavaScript file with the new release asset. Change a version query string on the existing URL (for example, `?v=2`) to avoid a cached copy, then reload the browser. If you already use a different manual resource path, keep it unless you also move the file.

---

## Tested versions

The published [v1.2.47 release](https://github.com/troykelly/lovelace-abc-emergency-map/releases/tag/v1.2.47) files were tested on 2026-12-12 in these Home Assistant versions. These are two tested points, **not a supported range or a minimum version**. Other versions were not tested. Later card releases, including the one that adds this section, were not part of this test.

| Home Assistant Core | Frontend | Single JavaScript file | ZIP contents | Viewports |
| --- | --- | --- | --- | --- |
| 2026.2.3 | 20260128.6 | Passed | Passed | 390×844 and 1280×900 |
| 2026.12.0 | 20261125.4 | Passed | Passed | 390×844 and 1280×900 |

The test used headless Chrome 158.0.8127.91 and synthetic incident states. The files (the single `.js`, or the extracted contents of the ZIP) were copied into `www` and registered by hand as a `/local/` JavaScript module resource on a storage-mode dashboard.

A pass means:

- The served files matched the release files.
- The card showed three markers and at least one polygon, and was listed in the custom card registry.
- With the first marker focused, **Enter** opened its popup.
- The visual editor mounted. With the ZIP contents, the separate editor chunk was requested only when the editor was opened.

Each page also logged one unhandled `recorder/info: unknown_command` rejection from the Home Assistant frontend (the recorder was not loaded) and a `favicon.ico` 404.

Not tested: installation or update through Marketplace or HACS (including which release file they select), upgrade from an earlier card version, YAML-mode dashboards, the ABC Emergency integration or live data, map tiles, dark theme, pointer activation of markers, editing or saving in the visual editor, other browsers, the companion apps and Cast.

### Automated checks

The project's [CI workflow](../.github/workflows/ci.yml) uses Node.js 26 and pnpm 9. It does not run Home Assistant.

- The dependency upgrade gate (Dependabot branches only) passed for [#265](https://github.com/troykelly/lovelace-abc-emergency-map/actions/runs/48087314272/job/147551207253) and [#266](https://github.com/troykelly/lovelace-abc-emergency-map/actions/runs/48084887606/job/147542595310).
- A throwaway pull request, [#182](https://github.com/troykelly/lovelace-abc-emergency-map/pull/182), added the unit test step and a deliberately wrong assertion. Its [hosted Build and Test job failed](https://github.com/troykelly/lovelace-abc-emergency-map/actions/runs/47578888834/job/145858539161) on that assertion, as intended. It was closed without merge. This shows that a failing test fails the check; it does not show that branch protection blocks a merge.

## Adding the Card to Your Dashboard

### Using the Visual Editor

1. Go to your dashboard
2. Click the **three dots** menu (top right)
3. Click **Edit Dashboard**
4. Click **Add Card**
5. Search for **ABC Emergency Map Card**
6. Configure using the visual editor
7. **Important:** Add your ABC Emergency sensor to the "Geo-Location Sources" field

### Using YAML

1. Go to your dashboard
2. Click the **three dots** menu (top right)
3. Click **Edit Dashboard**
4. Click **Add Card**
5. Click **Manual** at the bottom
6. Enter:

```yaml
type: custom:abc-emergency-map-card
title: Emergency Map
geo_location_sources:
  - sensor.abc_emergency_YOUR_INSTANCE_incidents_total
```

Replace `YOUR_INSTANCE` with the identifier in your sensor entity ID. This legacy field accepts sensor or binary_sensor entity IDs that expose incident entity lists.

---

## Basic Configuration

The minimum configuration requires specifying your incident data source:

```yaml
type: custom:abc-emergency-map-card
title: Emergency Map
geo_location_sources:
  - sensor.abc_emergency_auremer_incidents_total
```

> **Important:** You must configure `geo_location_sources` to tell the card where to find incident data. This is the sensor entity from the ABC Emergency integration that lists incident entity IDs. Without this, the map will be empty.

### Use Native Home Assistant Geolocation Sources

You can select native Home Assistant source names instead of sensor entity IDs. Find the exact `source` value in a `geo_location` entity's attributes. The card includes all matching entities, including entities from two integrations that share one value.

```yaml
native_geo_location_sources:
  - "ABC Emergency"
```

Keep `geo_location_sources` unchanged when your dashboard already uses sensor or binary_sensor entity IDs.

### Finding Your Sensor Name

1. Go to **Developer Tools** > **States** in Home Assistant
2. Filter for `sensor.abc_emergency`
3. Look for sensors ending in `_incidents_total`, `_bushfires`, `_floods`, etc.
4. Use the full entity ID in your configuration

This will:
- Display ABC Emergency incidents as polygons
- Show the Australian Warning System colors
- Auto-fit the map to show all incidents
- Enable animations for new/updated incidents

### Adding Entity Tracking

To also show people or devices on the map:

```yaml
type: custom:abc-emergency-map-card
title: Emergency Map
entities:
  - person.john
  - person.jane
  - device_tracker.phone
```

### Filtering Incidents by Type

Use `geo_location_sources` to show specific incident types:

```yaml
type: custom:abc-emergency-map-card
title: Bushfires Only
geo_location_sources:
  - sensor.abc_emergency_auremer_bushfires
```

Available sensors from ABC Emergency Integration:
- `sensor.abc_emergency_*_incidents_total` - All incidents
- `sensor.abc_emergency_*_bushfires` - Bushfire incidents only
- `sensor.abc_emergency_*_floods` - Flood incidents only
- `sensor.abc_emergency_*_storms` - Storm incidents only
- `sensor.abc_emergency_*_emergency_warnings` - Emergency Warning level only
- `sensor.abc_emergency_*_watch_and_acts` - Watch and Act level only
- `sensor.abc_emergency_*_advices` - Advice level only

---

## Verifying It Works

### When There Are No Incidents

If there are no current emergency incidents (which is good news!), you'll see:
- An empty map centered on your configured location
- A badge showing "0" incidents
- Any configured entities (people, devices) displayed as markers

### When There Are Incidents

When incidents are active, you'll see:
- Colored polygons showing incident boundaries
- Colors matching the Australian Warning System (red = emergency, orange = watch and act, etc.)
- Pulse animations on new incidents
- A badge showing the incident count

### Troubleshooting

If the card doesn't appear:
1. **Clear your browser cache** (Ctrl+F5)
2. **Check the browser console** (F12) for errors
3. **Verify the resource is loaded** in Settings > Dashboards > Resources
4. **Ensure ABC Emergency Integration** is installed and working

See [Troubleshooting Guide](troubleshooting.md) for more help.

---

## Next Steps

Now that you have the card working:

- **[Configuration Reference](configuration.md)** - Explore all 40+ configuration options
- **[Features Guide](features.md)** - Learn about all card features
- **[Example Configurations](examples/)** - Copy-paste examples for common use cases
- **[Australian Warning System](australian-warning-system.md)** - Understand alert level colors

---

## Getting Help

- **Issues:** [GitHub Issues](https://github.com/troykelly/lovelace-abc-emergency-map/issues)
- **Discussions:** [GitHub Discussions](https://github.com/troykelly/lovelace-abc-emergency-map/discussions)
- **ABC Emergency Integration:** [Integration Repository](https://github.com/troykelly/homeassistant-abcemergency)
