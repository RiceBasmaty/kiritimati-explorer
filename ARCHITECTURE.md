# Architecture

This document explains how Pacific Passage is put together and the rules that
keep it maintainable. Update it whenever a structural decision changes.

## Principles

1. **Data-driven content.** `places.json` is the single source of truth for
   places. Engine code never names a specific island (except the optional
   per-island scene module).
2. **Pure simulation, thin rendering.** Physics, wind, waves, geo and quality
   logic are plain TypeScript with no three.js or DOM, so they are unit-tested.
   Rendering classes read that state and draw it.
3. **One composition root.** `core/Game.ts` creates and wires every system.
   Systems don't import each other; they talk through the typed event bus or
   through data passed in by `Game`.
4. **Tunables in one place.** Every feel/gameplay number is in `src/config.ts`.
5. **Fail loudly in development, degrade gracefully in production.** Invalid
   content throws with a readable list of errors; a failing island module logs
   and is skipped; a throwing event listener can't break the others; missing
   WebGL 2 shows a friendly message.

## Directory map

```
src/
  main.ts              Boot: WebGL check, create Game, fatal-error UI
  config.ts            All tunables (sim rate, wind, boat, camera, world)
  core/
    Game.ts            Composition root: owns systems, runs fixedUpdate/render
    Loop.ts            Fixed-timestep loop with render interpolation
    Input.ts           Action-based input (axes/buttons) + KeyboardSource
    EventBus.ts        Typed pub/sub; events.ts lists every event
    StateMachine.ts    SAILING / DOCKING / ON_FOOT / UI_OPEN + legal transitions
    Quality.ts         Adaptive quality levels (pixel ratio, waves, grid, MSAA,
                       shadows, bloom, cloud layers, seabed map size)
    math.ts            Angles, damping, seeded RNG, noise
  world/
    Ocean.ts           Displaced grid following the boat; oceanShader.ts is the GLSL
    waves.ts           Gerstner wave set + CPU height sampling (shared maths)
    SeabedMap.ts       Top-down height render of terrain → water depth texture
    Sky.ts             Gradient sky, HDR sun disc, drifting toon cloud layers, fog
    Birds.ts           Seabirds circling islands or the boat
    Wind.ts            Deterministic trade-wind field
    colliders.ts       Circle and polygon colliders (2D x/z)
    IslandLoader.ts    Streams island modules in/out by distance (from each island's chart radius)
    worldData.ts       Reader for baked island files (PPW1) and the chart index
    projection.ts      Per-island lens projection (mirror of tools/geo/projection.py)
    chartGeo.ts        Approximate world ↔ lon/lat for the chart (affine + residuals)
    geo.ts             0–360 longitude maths, great-circle distance, heading convention
  boat/
    BoatPhysics.ts     Pure arcade sailing model (tested)
    Boat.ts            Entity: physics state, interpolation, buoyancy, visuals
    BoatModel.ts       Planked hull, mast, boom, cambered cross-cut sail, pennant
    WakeTrail.ts       Foam ribbon behind the stern (one draw call)
  camera/
    ChaseCamera.ts     Chase camera: lag, roll share, speed zoom, scripted override
  islands/
    types.ts           IslandInstance / IslandBuilder contract
    real.ts            Island from baked data: terrain, classes, vegetation, colliders, dock
    vegetation.ts      Instanced plants per land class and flora
    buildings.ts       OSM footprints → facades, roofs, massing (chunked)
    au.ts              Sydney: hero landmarks at real positions (module file name = place id)
    placeholder.ts     Sand cay + buoy for places without data yet
  style/               Art direction (the only place colours and looks are defined)
    palette.ts         16 named colour tokens; nothing else may introduce a colour
    timeOfDay.ts       Lighting presets (golden hour) driving sun, sky, fog, tint
    materials.ts       Shared toon material (+ cloth variant), paint(), sway
    grading.ts         Procedural 3D grading LUT
  render/
    Lighting.ts        Sun with camera-following shadow box + hemisphere fill
    PostFX.ts          pmndrs/postprocessing: bloom, ACES, LUT, vignette
    DetailCuller.ts    Distance culling of vegetation/city chunks, scaled by quality
  kit/
    batch.ts           Paint + merge static parts into spatial chunks
    terrain.ts         Heightfield terrain (chunked) and radial island profiles
    land.ts            Polygon helpers: rotate, inside test, signed distance
    props.ts           Palms, trees, rocks, houses, towers, flags, buoys
  dev/
    photoMode.ts       ?shot=<preset> camera presets for screenshots
  ui/                  HUD, title screen, debug panel, chart (M) + minimap, credits (plain DOM + CSS)
  data/
    places.json        Content
    places.ts          Types, validation, VERIFY handling
  player/, save/       Reserved for Phase 2
  styles/main.css      Design tokens + UI components
public/world/          Baked island data (<id>.bin) and chart.json, built by tools/geo
tools/geo/             Offline Python pipeline (Overture/OSM + Copernicus DEM → public/world)
scripts/               shots.mjs (photo presets), geocheck.mjs (outline overlay check)
```

## Frame lifecycle

```
requestAnimationFrame
 └─ Loop.tick
     ├─ fixedUpdate(1/60) × n      ← deterministic simulation
     │    ├─ Wind.sample(time, boat position)
     │    └─ stepBoat(state, input, wind, colliders)
     └─ render(alpha, frameDt)    ← once per display frame
          ├─ AdaptiveQuality.sample(frameDt) → maybe change level
          ├─ swell damping in sheltered water
          ├─ Ocean.update (wave phases, follow boat)
          ├─ Boat.render (interpolate prev→current by alpha, buoyancy, sail, wake)
          ├─ ChaseCamera.update, Sky.update
          ├─ IslandLoader.update (stream in/out, per-island animation)
          ├─ globalUniforms (time, wind) · Lighting.follow · SeabedMap.update
          ├─ PostFX.render (scene → bloom → tone map → LUT → vignette)
          └─ HUD / debug panel, then Input.endFrame()
```

Simulation runs at a fixed 60 Hz so the boat behaves identically on 60 Hz,
144 Hz and throttled displays. Rendering interpolates between the last two
simulation states, so motion stays smooth at any refresh rate.

## Conventions

- **World axes:** +x east, −z north, +y up. 1 unit ≈ 1 m.
- **Headings:** radians, 0 = north (−z), increasing clockwise (π/2 = east).
  Vector = `(sin h, −cos h)`. three.js `rotation.y = −heading`.
- **Wind:** `from` is a meteorological bearing (where it blows *from*).
  `trueWindAngle` is signed: + means wind over the starboard side.
- **Longitude:** stored and computed in 0–360 (`lon360`). Convert to ±180
  only for display (`toLon180`). The route crosses the antimeridian.
- **`gamePos`** in `places.json` is `[x, z]` in world units. The map is
  compressed and hand-placed; a unit test checks every leg is 30–90 s at
  `BOAT.CRUISE_SPEED`.

## Key systems

### Sailing model (`boat/BoatPhysics.ts`)

Arcade, not a simulator. Per step: rudder sets a target yaw rate (authority
grows with speed but never reaches zero, so you can always turn out of irons);
sail drive = sail setting × polar efficiency(true wind angle) × wind strength;
forward speed eases toward `MAX_SPEED × drive` (fast up, slower coast-down =
inertia); sideways velocity decays quickly (keel) plus a little leeway;
turning bleeds speed. The polar curve is a table in `config.ts`.

### Ocean (`world/Ocean.ts`, `world/waves.ts`, `world/oceanShader.ts`)

Four Gerstner waves summed in the vertex shader. The CPU evaluates the exact
same function (including the distance LOD) for buoyancy, so the boat sits on
the water you see. Wave phases are computed on the CPU in double precision and
wrapped to 2π, so float32 precision never degrades in long sessions. The grid
is warped to put most vertices near the boat and is snapped to its centre cell
size as it follows, so vertices don't "swim". Faceted normals come from
screen-space derivatives (flat look without duplicated vertices), plus a
smooth analytic normal for the sun glint.

Water colour comes from real depth: `SeabedMap` renders every terrain mesh
(layer 1) top-down into a height texture around the camera focus, re-rendered
only when islands change or the focus moves far. The shader turns depth into
deep → shallow → sand colour, shore foam (animated), reef-crest foam and wash.
The ocean receives sun shadows (palm and boat shadows fall on the water).
Islands still contribute calm "sheltered" regions.

### Islands (`world/IslandLoader.ts`, `islands/`)

The loader finds modules with `import.meta.glob('../islands/*.ts')`; Vite
code-splits each into its own chunk, downloaded only when the boat comes within
`WORLD.ISLAND_LOAD_RADIUS`. An island returns an `IslandInstance`: a scene
group (terrain on layer 1 so it feeds the seabed map), world-space colliders, sheltered regions, an optional spawn
point and an optional `update`. Async loads are token-guarded, so an island
unloaded mid-load is discarded cleanly. Static geometry is merged per material
via `kit/batch.ts` into spatial chunks; baked islands use `islands/real.ts`
(see below). Islands may also return one-shot `triggers` (Sydney's tutorial
goal at the Heads), which `Game` turns into a toast and a `trigger:entered`
event.

### Real geography (`tools/geo/`, `world/worldData.ts`, `islands/real.ts`)

Offline, `tools/geo/build.py` clips OSM/Overture layers and the Copernicus
DEM to each place's bbox, projects to local metres and through a radial lens
(uniform `islandScale` out to the walkable zone's far corner, then an
exponential, C¹-continuous squeeze to `maxRadius`, optionally per bearing),
then rasterises a coarse grid (whole island) and a fine grid (walkable zone)
of int16 heights and uint8 land classes, plus coast/reef rings, building
footprints and tree points, into one PPW1 file per place (≈ 50–900 KB). It
also writes `chart.json` (simplified world-space coastlines, loaded at boot
for the chart and for streaming radii) and validates that no two islands
overlap at their approved positions.

At runtime `IslandData` reads the file without copying (typed-array views),
`real.ts` builds a coarse terrain mesh plus a fine mesh snapped to it
(midpoints stitched, no cracks), colours by class, scatters instanced
vegetation by flora (temperate, tropical, atoll, Norfolk), adds coastline
polygon colliders and a dock marker. Place modules add hero content through
`decorate`: Sydney places its landmarks with `projection.toGame(lon, lat)`,
so they sit exactly on the baked coast. `projection.test.ts` checks the TS
lens against fixtures computed by the Python one.

### Navigation chart (`ui/Chart.ts`)

A 2D canvas drawn from `chart.json`: paper, shallow-water tint bands (wide
strokes under the land fill), ink coastline, dashed reef, graticule, compass
rose, route, wake trail (recorded by `Game`), boat, wind and waypoint. The
world layout has no single projection, so `ChartGeo` fits lon from x and lat
from z by least squares and spreads the per-place residuals (Shepard 1/d²):
exact at every place, smooth between. Waypoint distances use great-circle
distance through that mapping. The chart does not pause the game; the
minimap reuses the renderer at ~8 Hz.

### Adaptive quality (`core/Quality.ts`)

Exponential moving average of frame time. Sustained slow frames (> 22 ms for
2 s) step down one level; sustained fast frames (< 12.5 ms for 8 s) step up,
never above a level that has already proven too slow. A settle period after
each change ignores shader-recompile spikes. Levels change pixel ratio, wave
count, ocean grid density, MSAA, shadow map size, bloom, cloud layers and
seabed map resolution. Locking a level from the debug panel disables it.

### Input (`core/Input.ts`)

Gameplay reads actions (`steer`, `sail`, `interact`…), never keys. Devices are
`InputSource`s that are summed and clamped. Touch and gamepad are new sources,
not rewrites. Keys clear on window blur to prevent stuck keys.

### Art direction (`style/`, `render/`)

- **Palette:** `style/palette.ts` holds 16 tokens. Geometry colours, lights,
  sky, water and CSS (`--p-*` variables) all derive from them. Variations use
  `shade(token, k, mixToken, t)`, never new hex values.
- **Materials:** one `MeshToonMaterial` patched with `onBeforeCompile` (shared
  program): 4-band ramp, cool shadow tint, warm rim light, vertex colours,
  and wind sway from a per-vertex `sway` attribute. `clothMaterial` adds
  back-lit translucency (sails, flags, palm fronds). Geometry is painted with
  `paint()` (flat-shaded, colour jitter, baked AO) and merged by `Batch` into
  spatial chunks so frustum culling still works.
- **Lighting:** a `TimeOfDay` preset sets sun direction/colour, hemisphere
  fill, sky colours, fog and shadow tint in one place. The shadow box follows
  the camera focus, snapped to texels.
- **Post:** HDR render target; bloom threshold 1.25 so only the sun disc, sun
  glints and foam (deliberately > 1) glow; ACES filmic; a procedural grading
  LUT; vignette. AO is baked into vertex colours (no SSAO pass, for budget).
- **Photo mode:** `?shot=<preset>&quality=<level>` places the boat and camera
  deterministically and sets `window.__shotReady` with frame stats.
  `npm run shots` drives it with Playwright and writes `shots/*.png` plus
  `shots/report.json`.

## Testing

`npm test` runs Vitest on the pure modules: sailing physics (polar, inertia,
turning, collisions), wind (direction bands, determinism), waves (inversion
accuracy, LOD), geo (antimeridian cases), content validation (schema, leg
timings, VERIFY handling), event bus, state machine and adaptive quality.
Rendering is checked manually (see the phase notes) and with headless
Playwright screenshots during development.

## Performance budget notes

- Production JS: three.js ≈ 143 KB gzip (own, long-cacheable chunk), game ≈ 25 KB
  gzip, Sydney chunk ≈ 2 KB gzip. Well under the 5 MB initial budget.
- No textures, so GPU memory is tiny; cost is fill-rate (ocean shader, post)
  and vertex count (ocean grid), both governed by the quality levels.
- `low` turns off shadows, bloom and MSAA and uses one cloud layer, three
  waves and a 128² ocean grid; the adaptive controller drops to it
  automatically on slow GPUs.
