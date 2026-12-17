# Wooden sailing boat

A low-poly gaff cutter for the player, for three.js (tested with 0.180). No textures. Version 2 replaces the earlier `boat-for-game`.

**Life size: 1 unit = 1 metre. Do not rescale it.**

| File | What it is |
|---|---|
| `boat/Sailing_Boat.glb` | The model: close, middle and far versions, and the collision shape |
| `boat/boat.js` | Animates the boat, and can also sail it |
| `boat/manifest.json` | Name, sizes, triangles, colours, parts, collision shape |
| `example/` | Working page. Serve this folder over http and open `/example/` |

## Set up

```js
import { createBoat } from './boat/boat.js'
const boat = await createBoat({ url: '/boat/Sailing_Boat.glb', patch: hazeIn, lights: false })
scene.add(boat.object, boat.wake) // the wake is a separate object in world space
```

- `lights: false` creates no real light. `setLantern(0..1)` still makes the lantern glow.
- `patch` is optional: the game's shader patch for haze.

## Animate only: the game moves the boat

```js
boat.animate(dt, { speed, steer, acceleration, sideForce, sails, wind: { angle, strength }, height })
boat.updateDetail(camera)
```

| Input | Meaning |
|---|---|
| `speed` | m/s forward. Drives the wake |
| `steer` | Rudder, -1 to 1, plus turns left (port) |
| `acceleration` | m/s² along the boat. Lifts or dips the bow |
| `sideForce` | m/s², plus pushes towards port. The boat leans that way; 5 is full lean, 17 degrees. Leave it out and the boat leans with the wind |
| `sails` | 0 lowered to 1 raised. The change is animated |
| `wind.angle` | Direction the wind blows **towards**, in radians around Y, 0 = +Z |
| `wind.strength` | About 0.5 to 1.3 |
| `height(x, z)` | Water surface height, used to lay the wake |
| `ride: true` | The hull also follows `height`. Leave it out if the game already floats and tilts the boat |

`animate` never changes `object.position` or `object.rotation`, and it never changes the speed you give it. Lean and bobbing happen on a group inside, so they add to whatever the game sets.

`update(dt, { rudder, sails, wind, height })` is the alternative where the package sails the boat by wind. Use one or the other, not both. The old `update(dt, { move: false })` still works and no longer changes the speed.

**`height` must be the same wave function as the visible sea**, including how its mesh is divided, or the wake sinks under or floats above it. For the Sydney harbour water: `waterSampler(sydney.harbour.water[0], air.uTime, cityScale)`, where `cityScale` is how much the game enlarges the Sydney scene.

## Distant models

| | Triangles | Used from |
|---|---|---|
| Close | 2,421 | 0 m |
| Middle | 259 | 70 m |
| Far | 92 | 220 m |

Without optional parts. `updateDetail(camera, [middle, far])` picks one, and the distances can be changed. `setDetail(0, 1 or 2)` sets it by hand. Sails still swing, lower and change colour in all three. The skipper and dinghy show in the middle version.

## Collision

`boat.collision` is a convex hull as a `BufferGeometry`: 44 points, 84 triangles. The points are also in `boat.info.collision.points`, ready for a physics engine's convex hull. It follows the hull to within 7 cm, from keel to rail. Mast, sails and bowsprit are left out, so the bowsprit can pass over a quay. It is never added to the scene. If you load the GLB without `boat.js`, hide `Boat_Collision`, `Boat_Mid` and `Boat_Far`.

## Calls

| Call | Effect |
|---|---|
| `setHull('navy')` | cream, teal, navy, coral, sunny, sage, sky, or `['#hull', '#trim']` |
| `setSails('tanbark')` | classic, tanbark, sunrise, ocean, rose, plain, or `['#cloth', '#stripe']` |
| `setPart('Dinghy', false)` | Skipper, Cargo, Dinghy, Awning, Fenders. The last two start off |
| `setLantern(0..1)` | Stern lantern |
| `setFoam('#ffd9d2')` | Wake colour. Tint it at sunset and night |
| `clearWake()` | Call after teleporting the boat |
| `speed`, `power`, `heel`, `sails`, `luffing`, `detail` | Live values. `luffing` is true when pointing too close to the wind |

## Model facts

- Bow faces +Z, port is +X, waterline at y = 0.
- 10.9 m long with bowsprit and rudder, 8.6 m hull, 2.89 m wide, 0.97 m draft, mast top 9.15 m above the water.
- The close sails carry a `_BELLY` attribute that the code needs. Do not strip it when optimising.
- If fine stripes show on the sails, raise the sun shadow `normalBias` to about 0.12.

## Changes in version 2

- New: `animate`, `lights: false`, two distant models, collision shape, manifest.
- Corrected sizes: length 10.9 m (was 10.6), width 2.89 (was 2.8), draft 0.97 (was 0.9).
- `waterSampler` takes the scene's enlargement as a third value.
- The visible close model and its sailing are unchanged.

## Prompt for Claude Code

> Replace our boat package with version 2. Read README.md and `boat/manifest.json` first. Keep life size. Load with `lights: false`. Use `animate()` with our own sailing values each frame, and call `updateDetail(camera)`. Build the hull collider from `boat.info.collision.points`.
