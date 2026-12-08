# Issue 133 — discovery and Gate 1 candidate 2

Status: revised design only. No implementation changes or PR. Round 1 failed (8/10 UX, 7/10 accessibility). This candidate addresses the objections; it does not claim a Gate 1 pass. Two fresh visual reviewers must score candidate 2. HA-native semantic and live-behavior verification belongs to Gate 2.

## Evidence and product boundary

- Issue: https://github.com/troykelly/lovelace-abc-emergency-map/issues/133 . Read current issue body and both round-1 comments on 2026-12-08.
- Inspected repository HEAD ba98bd773342d2a3815d941c8d49fb6d2d6371c7. No implementation changed.
- HA API: https://contributors.home-assistant.io/frontend/custom-ui/card-editor/#suggest-your-card-for-an-entity . Hook on window.customCards, `(hass, entityId)`, returns null or `{config}` (including custom: type); label only for multiple variants. Community suggestions appear below built-ins. HA owns tile accessible name, noninteractive preview, picker, editor and Save. One suggestion needs no variant label.
- HA state meaning: https://www.home-assistant.io/integrations/geo_location/#geolocation-states . Geo-location state is distance, unknown means distance unknown, unavailable means unavailable. Eligibility must not equate distance state with compatibility.
- Actual card: src/entity-markers.ts:44-56 validates numeric in-range coordinates; :72-78 suppresses unavailable geo_location point markers, but not unknown points; :112-144 expands both list attributes and deduplicates. src/source-health.ts:27-35 distinguishes unknown geo_location from failed list sensors; :79-95 reports missing/unavailable sources; :99-167 reports unresolved members; :191-197 supplies actual empty/populated copy.
- src/abc-emergency-map-card.ts:1265-1269 retains the blank By card stub; :1283-1289 registers the named community card. This work proposes only the bounded suggestion hook, not renderer, source health, editor or Save changes.

## Revised visual and interaction contract

1. Normal suggestion: neutral tile border, no selection marker. A suggestion is not yet selected.
2. Keyboard focus: distinct outer ring, not the tile border. Focus alone does not select or activate. Ring in candidate is a visual requirement, not prescribed HA CSS.
3. Selection: tile activation opens the existing HA editor. Do not add a persistent selected-tile state, custom picker toolbar or extra Save. Candidate marks the chosen configuration in editor with an explicitly labeled design annotation, not proposed runtime UI.
4. Separate screens: step 1 contains only the picker and activation; step 2 contains editor, YAML preview, Cancel and Save. YAML illustrates the existing editor's YAML mode, not new fields.
5. Focus after activation must enter the editor dialog, not remain on a removed tile or jump to Save. Exact initial focus target uses HA's native contract and requires live verification.
6. Cancel/Escape must not save. If HA returns to the picker, focus must return to its invoking tile. If it dismisses to the dashboard, focus must return to Add card. These are route-dependent expectations, not a claim about an observed HA route. Gate 2 must record which route HA actually takes. If restoration fails, report the upstream/native issue; do not introduce a custom hook-managed dialog.
7. Gate 2 must verify accessible tile name/role, Enter/Space native activation, focus visibility and return, tab order, active By entity tab semantics, live preview, exact saved YAML, light/dark/mobile, and older HA fallback. Static HTML is not semantic proof.

## Decisions (explicit, for implementation after Gate 1)

- Direct incident: selected ID must match `^geo_location\\.[a-z0-9_]+$`, exist, and have number-valued finite latitude/longitude in [-90,90] / [-180,180]. No geometry, integration-name/source-string or numeric-distance requirement. The existing card supports compatible geo_location events from different integrations. Return `{config: {type: 'custom:abc-emergency-map-card', title: 'ABC Emergency Map', entities: [selectedId]}}`.
- Accept such an incident with `unknown` OR `unavailable` state. This does not promise a current marker: existing rendering omits unavailable point markers and reports source unavailable. Unknown distance with valid coordinates remains drawable. Do not change health/rendering policy to make a suggestion look populated.
- List source: selected ID must be valid `sensor.*` or `binary_sensor.*`; at least one of `entity_ids` / `containing_entity_ids` must be present. Every present attribute must be an array. Every item in every present array must be a string matching `^geo_location\\.[a-z0-9_]+$`. Reject the whole candidate on any invalid item, including a malformed second list when the first is valid. Absent differs from null/undefined values on a present malformed key. Both empty arrays are valid; duplicates are valid. No silent filtering.
- Return `{config: {type: 'custom:abc-emergency-map-card', title: 'ABC Emergency Map', geo_location_sources: [selectedId]}}` for a valid list source. Never snapshot IDs into entities. Member IDs need valid syntax/domain, not present state objects: feeds change and the existing card already reports missing/unresolved members.
- Match source structure, not a sensor's name, source string, state/count, coordinates, unit or guessed integration ownership. No arbitrary sensor suggestion. A valid explicit empty membership list is intentional evidence of the source contract, not an arbitrary count sensor.
- Keep eligibility state-independent for structurally valid list sources too: unavailable/unknown list sources stay selectable but existing source-health reports unavailable. Do not market them as healthy or empty.
- Lookup only `hass.states[selectedId]`; inspect that entity's attributes and list values. O(1 + members), no `Object.keys/values/entries(hass.states)`, inventory scan, or need to fetch every member state in the hook.
- Keep By card, existing stub/editor and manual YAML on HA versions without the hook. No API emulation.

## Test-case specification and state outcomes (design expectations, NOT executed implementation tests)

Common direct coordinates: latitude -33.86, longitude 151.21. D = entities:[selectedId]; S = geo_location_sources:[selectedId]. All configs include type/title above.

| Case | Selected input | Hook result | Existing preview / later state outcome |
|---|---|---|---|
| D1 | geo_location.fire, state 12.3, valid coords | D | Point; healthy if no other source issue |
| D2 | same, state unknown | D | Point; unknown distance is not failure |
| D3 | same, state unavailable | D | No current point; Source unavailable: geo_location.fire |
| D4 | latitude NaN / Infinity / string / 91, or missing longitude | null | No tile; no broken preview |
| D5 | valid geo_location coords, no geojson/geometry | D | Point-only remains supported |
| D6 | sensor.temperature with coords, or person.home | null | No tile for arbitrary sensor/person |
| D7 | missing selected state, malformed geo_location ID | null | Built-in picker behavior unchanged |
| S1 | sensor.incidents, entity_ids:[geo_location.fire] | S | Source expands live list, not snapshot |
| S2 | binary_sensor.zone, containing_entity_ids:[] | S | Healthy source: No incidents |
| S3 | sensor.incidents, entity_ids:[], containing_entity_ids:[] | S | Healthy source: No incidents |
| S4 | entity_ids:[geo_location.fire, sensor.temperature] | null | Entire mixed-domain list rejected |
| S5 | entity_ids:[geo_location.fire, 3/null/empty string] | null | Entire malformed list rejected |
| S6 | entity_ids:[geo_location.fire, geo_location.] | null | Invalid object ID rejected |
| S7 | entity_ids valid, containing_entity_ids is string/null | null | No salvage from first good list |
| S8 | entity_ids absent, containing_entity_ids valid | S | Supported second attribute alone |
| S9 | sensor.count, neither attribute present | null | Count/name does not imply incident source |
| S10 | sensor.incidents, valid list, state unknown/unavailable | S | Source unavailable, not No incidents |
| S11 | list:[geo_location.not_currently_present] | S | 1 incident unresolved if no other incidents draw |
| S12 | both lists valid, repeated geo_location.fire | S | Existing expansion deduplicates |
| S13 | valid list but selected domain light/group | null | Restricted source domains only |
| B1 | candidate lookup through proxy throwing on inventory enumeration | D/S/null per input | Hook must not enumerate inventory |
| B2 | source list later changes empty → populated | S unchanged | Preview/card follows source ID without config rewrite |
| B3 | HA without hook support | not called | By card, editor and manual YAML unchanged |

## Artifacts and verification

- design.html is the static component sheet; desktop.png is its 1280px render; mobile.png is its 390px render. Candidate 2 replaces prior scratch outputs. Full revised input decisions appear in these images and this brief.
- Illustrative map, not live HA or a proposed map redesign. Empty/unavailable cards use current source-health wording; unavailable illustration promises no current point marker, not suppression of all possible polygon geometry.
- Render audit: desktop 1280×2702, mobile 390×5372; scrollWidth equals viewport width in both, no horizontal overflow. Both PNGs opened with read_image and visually inspected. No implementation tests, build, live HA or Gate 2 pass is claimed.
- Main checkout's pre-existing untracked .devcontainer/devcontainer-lock.json and dist/zip/ remain untouched. Only the designated ignored scratch directory changes.
