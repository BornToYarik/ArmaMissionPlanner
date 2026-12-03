# Changelog

All notable changes to **WOG Arma 3 Mission Planner & Validator** on the `feature/optimization-and-bugfixes` branch are documented in this file.

## [Unreleased] - `feature/optimization-and-bugfixes`

### Added
- **2D Map Base-Layer Switcher & Procedural Arma Contour Map (`arma-planner-ui/src/App.tsx`, `ArmaMissionPlanner.Api/Program.cs`)**:
  - Added single-active base-layer switching (`Topographic OCAP`, `Topo + Relief`, `Dark Topo`, `Color Relief`, `Arma WRP Contour Map`, and `Satellite`) with matching canvas backgrounds and tile buffering.
  - Added automatic `map.json` generation in `companion/configs.py` and client-side contour/hillshade map rendering from WRP heightmaps when opening missions on modded islands without pre-rendered OCAP tiles.
- **Map Location Names & Vanilla Map Symbols on 2D and 3D Maps (`companion/configs.py`, `ArmaMissionPlanner.Api/Program.cs`, `App.tsx`, `scene.mjs`, `ArmaMissionPlannerData/maps/*/locations.json`)**:
  - Extracted localized `CfgWorlds >> Names` (capitals, cities, villages, rivers/bays, hills/mounts, airfields) via XML & CSV stringtables and binary `OPRW` `.wrp` `MapInfos` POIs (bunkers, fuel stations, churches, chapels, crosses, water towers, radio transmitters, hospitals, lighthouses, view towers, ruins, stacks, quays, bus stops, power plants) across 119 installed terrains.
  - Added zoom-responsive collision-decluttered rendering and layer visibility toggles on both the 2D Leaflet map and the 3D Three.js planner.
- **Full Planner Session Save/Load & Google Sheets / CSV Roster Import/Export (`arma-planner-ui/src/App.tsx`, `Planning3D.tsx`, `app.mjs`, `planning-sync.ts`)**:
  - Added full session export/import (`.json`, format `wog-planner-session-v1`) and automatic per-mission `localStorage` persistence covering slot assignments, SWT tactical markers, 2D/3D range circles, 3D unit positions, vehicle embarkations, multi-stage routes, viewshed observations, and map display preferences while keeping standalone SWT array import/export intact.
  - Added one-click **Copy for Google Sheets (TSV)**, **Export CSV** (UTF-8 BOM), and **Import CSV / Paste from Google Sheets** modal for squad and per-slot roster assignments.
- **3D HUD Compass, Multi-Segment Azimuth Ruler & Radius Circle Tool (`interactions.mjs`, `scene.mjs`, `app.mjs`, `index.html`, `planner.css`, `App.tsx`)**:
  - Added a live rotating 3D HUD compass rose + digital azimuth readout (`000°–359°`) in both free-camera and first-person Eye/Optics views, with click-to-orient-North.
  - Upgraded both 2D and 3D rulers to multi-segment polyline measurement (Google Maps style) displaying per-segment distance, compass bearing (`000°–359°`), 3D elevation delta (`Δh`), and cumulative total distance (`RMB`/`Backspace` undo, `Enter`/double-click lock, `Esc` reset).
  - Added interactive radius circle measurement/drawing (mouse drag or exact meter input) synced between 2D and 3D maps.
- **GF_Deformer & HideTerrainObjects Support in 3D (`MissionModel.cs`, `MissionExtractor.cs`, `scene.mjs`)**:
  - Added extraction of compressed (`x[[...]]`) and uncompressed `GF_deformString` terrain height overrides, SQF `setTerrainHeight` arrays, and `ModuleHideTerrainObjects_F` areas (position, rectangle/ellipse bounds, rotation, category bitmask), wiring them into coarse/high-res 3D terrain meshes, ground snapping, and GPU viewshed raycasting.
- **Supply Crate 2D Map Symbol & Loadout Capacity Badges (`unit-map-icons.ts`, `crate.svg`, `Planning2D.tsx`, `App.tsx`)**:
  - Added dedicated `crate` icon for cargo-bearing supply boxes/containers and real `used / maxLoad` capacity indicators in the Unit Loadout inspector.

### Fixed
- **2D Satellite Bleed-Through on Fast Zoom (`arma-planner-ui/src/App.tsx`)**:
  - Removed simultaneous rendering of the satellite `imageOverlay` beneath white/beige OCAP topographic PNG tiles so zooming never flashes satellite imagery underneath the topographic map.
- **Inventory Capacity & Mass Dumps (`companion/configs.py`, `companion/vendor/mission_parser.py`, `ArmaCapacityCatalog.cs`, `ArmaMissionPlannerData/inventory.json`)**:
  - Added RAP `EntryType.ArraySpec` (`+=`), `ValueType.Expression`, and `ValueType.Int64`, CP1251 fallback, local `#include` expansion, Arma `""` quote escaping, URL-safe comment stripping, and Steam `!Workshop` junction traversal (`followlinks=True`), reducing addon parse errors across 2,391 PBOs from 170 to 2 and expanding `inventory.json` to 31,794 verified classes.
  - Preserved parent fields on non-empty `WeaponSlotsInfo`/`ItemInfo` patches and tracked explicit zero-capacity containers (`maximumLoad = 0` on WOG LR radios such as `tf_rt1523g_rhs`, `tf_bussole`, `av_r159`, parachutes, and `Supply0` vests) so they no longer receive `140` / `200` fallback stubs.
- **Non-Vehicle Props Appearing as Cars on 2D/3D Maps (`MissionExtractor.cs`, `MissionValidator.cs`, `Planning2D.tsx`, `terrain-overlays.mjs`, `scene.mjs`)**:
  - Excluded non-interactive props without cargo (`Barrel*`, `ACE_ConcertinaWire*`, `ACE_Wheel`, `Banner_*`, `Flag*`, `BloodPool*`, `BluntRock*`, `Apex_*`, `*Wreck*`, etc.) from `mission.Vehicles` and RTS vehicle selection while retaining them in `mission.PlanningScene` for 3D scenery.
- **3D Model Converter Batch Aborts & Companion Socket Traceback (`companion/converter/Program.cs`, `companion/configs.py`, `companion/planner_worker.py`, `companion/vendor/local_studio.py`)**:
  - Prevented standalone `CamoNet` / shelter `.p3d` models from having their geometry stripped, added unbinarized `MLOD` `.p3d` export support, and removed fatal batch `check=True` aborts in `prepare_mission`.
  - Silenced harmless client-side `ConnectionAbortedError` (`[WinError 10053]`) tracebacks in the local HTTP proxy worker.
- **Portable Companion Cache Location, Incremental Mission Asset Prep & Disk-Space Protection (`Launcher.cs`, `planner_worker.py`, `configs.py`, `native_assets.py`, `Program.cs`, `PlanningAssets.cs`, `ArmaCapacityCatalog.cs`)**:
  - Moved the default companion data/cache folder out of `C:\Users\<user>\AppData\Local\WOG-Planner` into `<WOG-Planner folder>\WOG-Planner-Data` alongside the executable, added a cache-directory picker with live free-space display and persistent `planner-settings.json` in the launcher, and added free-disk-space guards (`>= 512 MB`) plus immediate temporary JSON cleanup after each conversion batch.
  - Stopped unconditionally running the heavy 2,000+ model full-island WRP environment replacement (`studio.upgrade`) after mission preparation (moved behind an explicit opt-in checkbox in `Launcher.cs`).
  - Made `prepare_mission` incremental via `cache-manifest.json` and added automatic `sync_cached_mission` on `.pbo` open so cached addon configs, optics, map locations, and previously exported 3D models attach immediately across launches and missions without re-running preparation.
- **3D Vehicle 180° Orientation & Client Thermal Shader Mod Filter (`companion/configs.py`)**:
  - Fixed 180° yaw inversion on mission-native 3D vehicles, static weapons, and fortifications by preserving `Program.cs`'s right-handed `forward-negative-z` (`+X` right, `+Y` up, `-Z` forward) coordinate frame instead of applying `environment=True`'s `(-1, 1, -1)` WRP sign flip.
  - Filtered out client-side thermal/sound wrapper mods (`better_ti_*`, `bti0*`, `jsrs_*`, `blastcore*`) during PBO discovery and `CfgVehicles >> model` resolution so vehicles always export their genuine addon `.p3d` geometry and textures.
- **Nested 3DEN `Category*` CustomAttributes for `GF_Deformer` & 3D Terrain Patch Alignment (`MissionExtractor.cs`, `scene.mjs`, `app.mjs`, `index.html`)**:
  - Updated `ReadAllCustomAttributes` to recursively traverse nested `CustomAttributes >> Category0..N` classes used by 3DEN scenario attributes (`GF_deformMission >> GF_deformString`), restoring all deformed terrain vertices across WOG missions (e.g. 1,144 vertices on `WOG 160 Iron Hell 1.0`).
  - Preloaded `terrain/<world>/index.json` metadata before constructing `terrainOverrides` so grid-cell spacing always matches `TerrainDetail`, centered orbital high-res terrain patches on `controls.target`, and added an optional 3D sidebar toggle (`Подсветить рельеф Deformer`) to highlight deformed areas on large maps.
- **High-Resolution On-Demand Satellite & Multi-Zoom WRP Topographic Maps (`SatelliteTileServer.cs`, `Launcher.cs`, `planner_worker.py`, `App.tsx`, `scene.mjs`)**:
  - Added a persistent `BIS.PAA` `--sat-worker` tile renderer (`SatelliteTileServer.cs`) with automatic Terrain Builder seam-overlap calibration and mipmap selection, streaming crisp native `.paa` (`s_XXX_YYY_lco.paa`) satellite tiles on demand to both the 2D Leaflet map (`/api/maps/<world>/sat/{z}/{x}/{y}.jpg`) and close-up 3D `TerrainDetail` patches (`/api/maps/<world>/sat-patch.jpg`).
  - Upgraded the 2D procedural `ArmaContour` fallback from a single static `imageOverlay` to a multi-zoom `L.GridLayer` (`z = 0..9`) sampling native `terrain/<world>/<tx>-<ty>.bin.gz` WRP float32 elevations, 50m/10m/2.5m screen-space contours, bathymetry/shorelines, and high-res `maps/roads/<world>` road tiles.
- **Modded World Location Name Isolation (`companion/configs.py`, `ArmaMissionPlanner.Api/Program.cs`, `ArmaMissionPlannerData/maps/*/locations.json`)**:
  - Added `_build_world_table` so modded islands inheriting from template worlds (e.g. `rof_mok : Altis`) never merge parent `Altis` city/village names into their own `CfgWorlds >> Names` table, and regenerated clean `locations.json` files across all terrains.
- **Fortification, Sandbag & Trench Orientation via `CfgVehicles >> reversed` (`companion/configs.py`, `companion/vendor/native_assets.py`)**:
  - Extracted Arma 3's engine `CfgVehicles >> reversed` flag (`1` for `AllVehicles`/`Bag_Base` vs `0` for `Static`/`Building`/`Thing` fortifications, sandbags, trenches, walls, and crates) so vehicles/static weapons (`(1, 1, 1)`) and static fortifications (`(-1, 1, -1)`) both render at their exact 3DEN headings simultaneously.
- **3D Terrain-Conforming & Extruded Range Circles + Single Asset-Loader Badge (`zone-tint.mjs`, `scene.mjs`, `browser_loader.js`)**:
  - Rendered 3D range circles simultaneously in the `ZoneTint` terrain fragment shader (`fwidth` anti-aliased ground ring + subtle fill) and as an elevated `RouteLine` with a translucent 3D terrain curtain so circles never sink into hills or ridges.
  - Restricted `browser_loader.js` polling and status UI to `window.top` (repositioned to bottom-right) to eliminate duplicate overlapping `"Загрузка ресурсов"` banners inside the 3D iframe.
