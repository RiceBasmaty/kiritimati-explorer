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
    Quality.ts         Adaptive quality (pixel ratio, wave count, ocean grid)
    math.ts            Angles, damping, seeded RNG, noise
  world/
    Ocean.ts           Displaced grid following the boat; oceanShader.ts is the GLSL
    waves.ts           Gerstner wave set + CPU height sampling (shared maths)
    Sky.ts             Sky dome, sun, lights, fog
    Wind.ts            Deterministic trade-wind field
    colliders.ts       Circle and polygon colliders (2D x/z)
    IslandLoader.ts    Streams island modules in/out by distance
    geo.ts             0–360 longitude maths, great-circle distance, heading convention
  boat/
    BoatPhysics.ts     Pure arcade sailing model (tested)
    Boat.ts            Entity: physics state, interpolation, buoyancy, visuals
    BoatModel.ts       Procedural hull, mast, billowing sail, pennant
    Wake.ts            Instanced foam puffs
  camera/
    ChaseCamera.ts     Third-person sailing camera
  islands/
    types.ts           IslandInstance / IslandBuilder contract
    au.ts              Sydney Harbour (module file name = place id)
    placeholder.ts     Sand cay + buoy for places without a module yet
  kit/
    palette.ts         All colours
    materials.ts       Cached flat-shaded materials
    batch.ts           Merge many static parts into one mesh per material
    land.ts            Coastline polygon → extruded land mesh
    props.ts           Trees, palms, houses, towers, buoys
  ui/                  HUD, title screen, debug panel (plain DOM + CSS)
  data/
    places.json        Content
    places.ts          Types, validation, VERIFY handling
  player/, save/       Reserved for Phase 2
  styles/main.css      Design tokens + UI components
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
          ├─ renderer.render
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
screen-space derivatives (flat look without duplicated vertices). Islands
contribute turquoise "shallows" and calm "sheltered" regions.

### Islands (`world/IslandLoader.ts`, `islands/`)

The loader finds modules with `import.meta.glob('../islands/*.ts')`; Vite
code-splits each into its own chunk, downloaded only when the boat comes within
`WORLD.ISLAND_LOAD_RADIUS`. An island returns an `IslandInstance`: a scene
group, world-space colliders, shallows, sheltered regions, an optional spawn
point and an optional `update`. Async loads are token-guarded, so an island
unloaded mid-load is discarded cleanly. Static geometry is merged per material
via `kit/batch.ts` (Sydney is about 10 draw calls).

### Adaptive quality (`core/Quality.ts`)

Exponential moving average of frame time. Sustained slow frames (> 22 ms for
2 s) step down one level; sustained fast frames (< 12.5 ms for 8 s) step up,
never above a level that has already proven too slow. A settle period after
each change ignores shader-recompile spikes. Levels change pixel ratio, wave
count and ocean grid density. Locking a level from the debug panel disables it.

### Input (`core/Input.ts`)

Gameplay reads actions (`steer`, `sail`, `interact`…), never keys. Devices are
`InputSource`s that are summed and clamped. Touch and gamepad are new sources,
not rewrites. Keys clear on window blur to prevent stuck keys.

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
- No textures, so GPU memory is tiny; cost is fill-rate (ocean shader) and
  vertex count (ocean grid), both governed by the quality levels.
