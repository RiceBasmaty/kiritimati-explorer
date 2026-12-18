# Pacific game plan

Status: 17 December 2026. Read this with `MAP-SPEC.md` (map rules) and `world.json` (map data).

## The game
A browser game. You sail a wooden boat from Sydney to Kiribati, land on real Pacific islands, walk or drive around them and collect passport stamps. Stylised low poly, soft and light, accurate geography, fast on a normal laptop.

**Two halves:** free ocean exploration by boat, and free off-road exploration on land in the relaxed spirit of Over the Hill. No races, no timers.

**The goal for every place:** a player can tell where they are without reading a label, and wants to keep walking.

## Decisions
| Topic | Decision |
|---|---|
| World size | 43 × 34 km, 46 places, 133 stops ("Standard" on the map) |
| Land | Real outlines, each place shrunk by its own factor. Big places shrink more |
| People, boats, vehicles, buildings | Life size, in metres, everywhere |
| Pace | Sydney to Uluru about 2 min by car, NZ South Island about 20 min, small islands 3 to 8 min |
| Movement | Go anywhere on sea and land. Roads and tracks are optional |
| Vehicles | The boat is home. Bigger islands have a 4x4 waiting at the harbour, small islands are explored on foot or by moped |
| OpenStreetMap | A reference for street shape, building types and land use. Not copied whole |
| Variety | 12 landscape types, about 7 building kits, one signature card per place |
| Surfaces | Colour blends and small props. Models stay texture-free. Terrain may use small tiling detail textures, 1 MB in total, generated in the repo or CC0, each listed in `CREDITS.md` (Dmitry, 18 Dec 2026). Terrain colours per landscape type live in `src/palettes/<type>.json` |
| Hosting | Static site, progress saved in the browser, no backend |

This replaces the earlier plan of 1:1 land in a 313 × 389 km world.

## Who does what
| | Claude Code | Claude chat: models | Claude chat: map and design | Dmitry |
|---|---|---|---|---|
| **Owns** | Engine and technical support | All 3D objects | Map, signature cards, walking routes | Final decisions |
| **Makes** | Terrain, streaming, water, weather, movement, collisions, placement, saving, interface, performance, bug fixes | Buildings, landmarks, vehicles, boats, plants, rocks, props, people, animals | `world.json`, the cards, the list of models each place needs | Approvals at each gate |
| **Does not** | Model final objects. Uses labelled placeholder shapes until the real ones arrive | Change engine code | Write game code | |

**How work moves:** card → model order → model package → Claude Code places it from data → screenshots → Dmitry approves.

If Claude Code finds a problem in a model, it reports the file, the problem and the fix needed. It does not edit the model. If the models chat needs an engine feature, it says so in the package README.

## Rules for every model package
1. Units are metres. Y is up, the front faces +Z, the origin is on the ground at the centre.
2. It works at any position and rotation in the world. No code may assume it sits at the world origin.
3. GLB files with no image textures. Colour comes from vertex colours or the shared palette. The approved models set the colour direction; terrain and plants are tuned to match them.
4. Two or three detail levels, plus simple collision shapes.
5. No own sky, sea, sun, fog or lamps. The engine provides them. Lamps only glow.
   Animation can run without movement: the engine gives speed, steering and tilt.
6. A manifest listing each object's name, size, triangle count, colour options and landscape types.
7. A short README and a small working example.

Targets: house 150 to 400 triangles, tower 300 to 700, distant building 12 to 40. Up to 150,000 triangles and 60 draw calls for a city view. These need testing on a real phone.

## What already exists
| Item | State | Needs |
|---|---|---|
| World map | Version 2 done | Real mountain shapes, checked stop positions |
| Sydney package | Models approved. Built at about 1 unit to 10 m, with north as +Z, fixed at the world origin, with its own sea, sky and lights | A version 2 that follows the rules above |
| Vehicles | Complete (`vehicles-for-game.zip`, version 2): 4x4, moped, hatchback, sedan, ute, van and bus. Life size, with distant versions, collision boxes and a manifest | Use with the repo's driving physics. Uneven ground and surface grip |
| Player boat | Complete (`boat-for-game.zip`, version 2): wooden gaff-rigged boat, hull 8.6 m, moving sails, wake, swappable colours, distant versions, collision shape | Use it in phase 1 with the engine's own movement and waves. Landing and stepping ashore |
| Sailing physics | Done in the repo | Fitting to the new map |
| Walking | Does not exist yet | Part of phase 1 |

## Variety: 12 landscape types
Each type has 4 to 5 ground surfaces, 6 to 8 plants, 2 to 3 rocks, and its own water colour, light and sounds.

| Type | Used for, for example |
|---|---|
| Harbour city and eucalyptus coast | Sydney, Melbourne, Gold Coast |
| Red desert | Uluru, Coober Pedy, Alice Springs |
| Tropical rainforest coast | Cairns, Kakadu |
| Alps, lakes and fjords | NZ South Island, Tasmania's mountains |
| Green hills, volcanoes and hot springs | NZ North Island |
| Pine and cliff island | Norfolk, Lord Howe |
| Red earth and dry scrub | Grande Terre |
| Steep jungle volcano | Tahiti, Samoa, Fiji, Vanuatu |
| Raised coral limestone | Niue, Nauru, Banaba, Lifou |
| Atoll | Tarawa, Kiritimati, Funafuti |
| Windy grassland | Rapa Nui, Macquarie, Campbell |
| Ice | Ross Sea |

**Building kits:** Sydney, Australian country town, NZ town, colonial stone and weatherboard, Pacific village, tropical town, polar station. Each place adds its own colours and at least one landmark.

**Signature card:** one view, plant, colour, building, sound and activity found nowhere else in the game, plus the walking route and its moments.

## What makes walking interesting
- Something new every 30 to 45 seconds. On foot that is every 150 to 200 m.
- Always something ahead to walk towards: a tower, a peak, smoke, a lone tree.
- Contrast along the path: dense then open, narrow then wide, shade then light.
- Life: birds, crabs, laundry, fishing, boats coming in.
- The best things are off the road: a hidden beach, a wreck, a waterfall, a ridge with a view. At least half of all finds are away from roads and tracks.
- Gentle goals, so freedom does not become aimless: follow smoke, reach a summit, photograph an animal, find a wreck.
- A reason to look closely: journal finds, photo spots, passport stamps.
- People are shown through everyday activities, never as caricatures. Uncertain facts are marked `// VERIFY`.

## What makes the ocean interesting
- Any beach can be a landing place. Reefs and shallows make you read the water colour.
- Clouds, birds and swell hint at islands before you see them.
- Things to find at sea: whales, dolphins, canoes, reefs, wrecks, tiny islets, squalls.
- Weather and time of day change the same crossing.

## Build order
Each phase ends with a stop for approval.

| Phase | Claude Code | Claude chat | Gate |
|---|---|---|---|
| **1. Foundation** | Load the map, build plain terrain, tracks and a few roads, sail, walk and drive off-road | Sydney version 2. Cards for Norfolk and Tarawa | The test routes match their target times, and driving off-road across the South Island is fun with no scenery at all |
| **2. Two finished islands** | Landscape system, placement from data, life and sound | Plants, rocks and props for the pine island and atoll types, then their buildings | 10 unlabelled screenshots of each: a friend can tell them apart. The walk is not boring |
| **3. Sydney and the Uluru road** | City, driving, long distances | Desert and eucalyptus types, country town kit, Uluru | Smooth on a laptop and a real phone |
| **4. The main route** | Passport, journal, ending | New Caledonia, Vanuatu, Fiji, Tuvalu, Kiritimati | Sydney to Kiritimati playable from start to finish |
| **5. Everything else** | Add places as data | By landscape type, New Zealand first, Antarctica last | Same test as phase 2 |

Do not start phase 3 until phase 2 is fun. Ten places people remember are better than 46 that feel the same.

## Still open
- Solomon Islands: recommended, not decided. They would fill the gap between Vanuatu and Nauru.
- Which phone and laptop are the performance targets.

## First request for the models chat
```text
Make version 2 of the Sydney package and keep the approved look. Changes:
1. Units in metres: a person is about 1.7 m tall. The current scale is about 9-10 m per
   unit; match the 4x4, which fits today's city at scale 0.11.
2. Turn it so north is -Z and east is +X.
3. It must work at any position and rotation in the world. Today culling, detail levels
   and shaders need it at the world origin.
4. Make its sea, sky, lights and fog optional and off by default.
5. Add an outline file of the whole footprint (land and harbour edge), so the game
   can join it to the Australian coast. Everything must fit within 880 m of Circular
   Quay, and the harbour must open to the sea in the east. Tell me first if it does not fit.
   The Opera House stays life size. The bridge may be shortened to fit.
6. Add dispose() and building collision shapes.
7. Update the README, the example and collision.json to match.
```
