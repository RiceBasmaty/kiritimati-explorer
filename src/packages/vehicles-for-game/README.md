# Vehicles for the game

Seven low-poly vehicles for three.js (tested with 0.180): the island moped, the 4x4, hatchback, sedan and taxi, ute, surf van and city bus. No textures. Version 2 replaces the earlier `vehicles-for-game`.

**Everything is life size: 1 unit = 1 metre. Do not rescale the vehicles.**

| File | What it is |
|---|---|
| `vehicles/vehicles.js` | Loads the models, animates them, runs traffic |
| `vehicles/manifest.json` | Per vehicle: name, sizes, triangles, colours, parts, wheels, rider position, collision box |
| `vehicles/models/Moped.glb` | The moped. Enough on its own for the islands |
| `vehicles/models/Jeep_4x4.glb` | The 4x4 |
| `vehicles/models/Sydney_Vehicles.glb` | The five city vehicles |
| `vehicles/sydney-traffic.js` | Routes for the Sydney city layout |
| `example/` | Working page. Serve this folder over http and open `/example/` |

## Set up

```js
import { loadVehicles } from './vehicles/vehicles.js'
const fleet = await loadVehicles({ mopedUrl, jeepUrl, fleetUrl, patch: hazeIn, lights: false }) // leave out any file you do not need
const moped = fleet.spawn('Moped', 'red'); scene.add(moped.object)
```

- `lights: false` creates no real lights. `setLights(true)` still makes the lamps glow. You can also set it for one vehicle: `spawn('Van', 'sky', { lights: false })`.
- `patch` is optional: the game's shader patch for haze.

## Animate only: the game moves the vehicle

```js
moped.animate(dt, { speed, steer, acceleration, sideForce })
moped.updateDetail(camera)
```

| Input | Meaning |
|---|---|
| `speed` | m/s along the vehicle, minus is reverse |
| `steer` | Angle of the front wheels in **radians**, plus is left |
| `acceleration` | m/s² along the vehicle, minus is braking |
| `sideForce` | m/s², plus towards the vehicle's left, as in a left bend. Usually `speed * turnRate` |
| `brake` | Optional true or false for the brake light. Without it, hard slowing turns it on |

`animate` never changes `object.position` or `object.rotation`, and it never changes the speed you give it. Cars lean out of a bend, the moped leans into it.

`update(dt, { throttle, steer, brake })` is the alternative where the package drives on a flat plane. There `steer` runs from -1 to 1. Use one or the other, not both. The old `update(dt, { move: false })` still works and no longer changes the speed.

## Distant models

| | Close | Middle | Far |
|---|---|---|---|
| Moped | 2,526 | 428 from 22 m | 78 from 60 m |
| 4x4 | 2,582 | 680 from 35 m | 92 from 95 m |
| City vehicles | 1,680 to 2,054 | none | 44 to 56 from 60 m |

Triangles without optional parts. `updateDetail(camera, [middle, far])` picks one, and the distances can be changed. `setDetail(0, 1 or 2)` sets it by hand. Paint, lamps and large parts carry over.

## Collision

`car.collision` is a box as a `BufferGeometry`. The same box is in `car.info.collision` as `{ shape, centre, size }`, ready for a physics engine. It covers the painted body, not mirrors, roof load or rider, and starts 16 to 37 cm above the ground so that bumps pass under it. It is never added to the scene. If you load a GLB without `vehicles.js`, hide the nodes ending in `_Collision`, `_Mid` and `_Far`.

## Moped

- 1.81 m long, 0.72 m wide over the mirrors, 1.21 m high.
- Parts: `Basket` starts on. `Rider`, `Crate` (coconuts) and `Surfboard` start off.
- **Your own character:** attach it to `moped.chassis`, so it leans with the bike. Use `info.rider`: `seat`, `feet`, `hands`, `passengerSeat`, `passengerFeet`, in metres with left first. The same points are empty nodes: `Rider_Seat`, `Rider_Foot_L` and `_R`, `Grip_L` and `_R`, `Passenger_Seat`, `Passenger_Foot_L` and `_R`. The grips turn with the bars.
- `setPart('Rider', true)` shows a simple rider whose hands follow the bars.
- `setParked(true)` puts it on its side stand. Set it to false before riding.
- Suggested top speed is 15 m/s, or 54 km/h, in `info.drive`.

## Other calls

| Call | Effect |
|---|---|
| `setPaint(name)` | Names in `car.paints`, or `['#body', '#second']` |
| `setPart(name, on)`, `hasPart(name)` | Names in `car.parts` |
| `setLights(on)` | Lamps, and the light beam unless `lights: false` |
| `car.info` | Sizes, axles, track, wheel width, parts, drive. All seven vehicles have the same fields |

`length`, `width` and `height` are the whole vehicle with mirrors and its starting parts. `bodyLength`, `bodyWidth` and `bodyHeight` are the painted body only.

## Traffic

```js
import { sydneyTraffic } from './vehicles/sydney-traffic.js'
const traffic = fleet.traffic(sydneyTraffic({ cityScale })); scene.add(traffic.group)
traffic.update(dt, camera, { night, avoid: [playerPosition] }) // after camera.updateMatrixWorld()
```

- `cityScale` is how much the game enlarges the Sydney kit. At 9.1 the lanes fit life-size vehicles.
- For other roads: `fleet.traffic({ paths, parked, ground })`. A path is `{ loop, points, speed, cars: [[type, paint, parts]] }`. `speed: 1` is about 31 to 41 km/h on straights, 26 for buses.
- All seven types can be traffic, each type one draw call. For mopeds, list `'Rider'` in the parts.
- Keeps left. Vehicles slow for bends, for the one ahead and for every point in `avoid`. Routes that cross need your own give-way rules.
- `traffic.boxes(position)` returns nearby vehicles as `{ x, z, w, d, c, s }`: centre, half sizes, cosine and sine of the heading.
- Remove the placeholder cars from the city: `layout.city.filter(b => !['car', 'van', 'bus'].includes(b.type))`.

## Facts

- Front faces +Z, left is +X, origin on the ground.
- `track` in `info` is from the centre line to the wheel centre, so half the full track.
- Windows are opaque, so the cars have no interior.
- Ground height and tilt, and collisions, are the game's job.

## Changes in version 2

- New: moped, `animate`, `lights: false`, distant 4x4 models, collision boxes, manifest.
- The 4x4 now has `track`, `frontAxle`, `rearAxle`, `wheelWidth`, `parts` and `drive`.
- Corrected sizes. 4x4: 4.82 x 2.16 x 2.32 m. The other five also left out mirrors and roof loads, and are now measured the same way.
- Traffic is in metres. `SYDNEY_TRAFFIC` is now `sydneyTraffic({ cityScale })`, and `fleet.traffic` starts at `scale: 1, ground: 0`.
- The visible close models are unchanged.

## Prompt for Claude Code

> Replace our vehicles package with version 2. Read README.md and `vehicles/manifest.json` first. Keep life size. Load with `lights: false`. Use `animate()` with our own physics values each frame, note that its `steer` is in radians, and call `updateDetail(camera)`. Build colliders from `info.collision`. Add the moped as the main vehicle on the Kiribati islands, with our character attached to `moped.chassis` at `info.rider.seat`. Update the Sydney traffic import to `sydneyTraffic({ cityScale })`.
