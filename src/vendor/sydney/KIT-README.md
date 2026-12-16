# Sydney for the sailing game

Low-poly Sydney harbour for three.js: Opera House, Harbour Bridge, Sydney Tower, a modular city, plants, water, sky, and day, sunset and night light. Built and tested with three.js 0.180.

## Files

| File | What it is |
|---|---|
| `sydney/index.js` | Start here. `createSydney()` loads and runs everything |
| `sydney/sydney-scene.js` | Opera House, terrain, water, sky, lights, haze, the three looks |
| `sydney/sydney-kit.js` | Building kit: palettes, recipes, instancing, level of detail, plants, grass |
| `sydney/layout.json` | Every building, plant and lamp as data. Edit this to change the city |
| `sydney/collision.json` | Solid quay, wharf and pylon outlines for the boat |
| `sydney/models/*.glb` | Four models, all required |
| `example/` | Smallest working page. Compare against it if something looks wrong |

## Integrate

```js
import { createSydney } from './sydney/index.js'
renderer.toneMapping = THREE.NeutralToneMapping
renderer.shadowMap.enabled = true
renderer.shadowMap.type = THREE.PCFShadowMap
const sydney = await createSydney({ base: '/sydney/', mobile: isPhone })
scene.add(sydney.group); scene.fog = sydney.fog
// every frame, after moving the camera
sydney.update(dt, camera)
```

Copy `layout.json` and `models/` to the game's static assets folder and point `base` at it.

## Rules that matter

1. **Keep Sydney at the world origin, unrotated and unscaled.** Culling, level of detail and shaders use world positions. Place the rest of the ocean relative to it.
2. **Call `sydney.update(dt, camera)` every frame.** Without it the city, trees and grass stay invisible or at the wrong detail.
3. **Run only one sea, one sky and one set of lights.** This package brings its own. Near Sydney, hide the game's versions, or hide these with `sydney.harbour.water` (array), `sydney.harbour.sky` and `sydney.harbour.lights` (array). Hidden lights mean the game must light the city.
4. **`layout.json` axes are three.js axes:** `at` is `[x, y, z]`, Y is up, `turn` is degrees. North, towards the open harbour, is +Z. Plants and grass are `[type, x, y, z, turn, scale, palette]`.
5. **The GLB files use `KHR_mesh_quantization`.** The three.js GLTFLoader reads it without setup. Do not re-export or optimise them in a way that drops the `_KIT` attribute, because it drives all colours.
6. **Colours come from shaders.** Kit models opened alone show default colours; that is expected.

## Scale and boat

- About 1 unit = 10 metres. Houses are about 30% larger than real and towers about 30% shorter. Match the boat and walking character to this scale: a person in the city is about 0.2 units tall.
- The water surface is at y = -0.35 with waves of up to about 0.12. Quays are at y = 0.42.
- The bridge deck is about 4 units above the ground datum; the underside is near y = 3.6. A taller mast will clip.
- `collision.json` has solid outlines as `[x, z]` polygons. For the beach, headland and hills, raycast down on the mesh named `Terrain`.
- Suggested arrival: start near (62, -0.35, 33) beyond the bridge, sail under it, and finish beside the Opera House.
- To give the boat the same haze: `boatMaterial.onBeforeCompile = s => { sydney.hazeIn(s) }`.

## Known limits

- No collision, walking paths or building interiors are wired up.
- Cars, trams and people do not move.
- Frame rate has not been measured on a real phone. Pass `mobile: true` there, which lowers shadow size and drawing distances.
- If it is slow, try in this order: lower the grass `limit` in `index.js`, lower `shadowSize`, cap the pixel ratio at 1.5.
- There is no `dispose()`. If the game unloads Sydney when far out at sea, add one, or set `sydney.group.visible = false` and stop calling `update`.
