# World map spec, version 2

Replaces the 1:1 land scale in 2-0. Use only with `world.json` where `meta.version` is 2.

Load `world.json` as the single source of truth for geography. Do not edit coordinates by hand.

## What changes
- Old: 1:1 land around each port, 313 × 389 km world.
- New: every place keeps its real outline at one uniform scale. World is 43 × 34 km. 46 places, 133 stops.
- Unchanged: people, boats, vehicles, plants and buildings stay life size. Two exceptions are listed under scale rules.

## Scale rules
- Land size in metres = 200 × L^0.4, where L = sqrt(real area in km²). Larger places stay larger. Atolls use the area inside the reef ring.
- Mountain height = real height in metres ^ 0.62 (Aoraki 3,724 m becomes 164 m). Each peak has its own `gameM` and `radius`: height = gameM × max(0, 1 − distance / radius)^1.5. Where peaks overlap, take the highest. This keeps slopes at about 35 degrees or less; 79% of New Zealand is at 25 degrees or less. Add cliffs, ridges and passes by design, not by raising peaks.
- Life size applies to people, vehicles, boats, plants and buildings. Two exceptions: natural landmarks are scaled to fit their stop (Uluru about 480 × 250 m and 46 m high), and very long structures may be shortened (the Harbour Bridge).
- Ocean positions are 1:300, then pushed apart so islands never sit closer than about 700 m.
- Atoll land is widened to at least about 52 m. `widen` gives the factor per place.
- Sydney: the outline in `world.json` is a stand-in, using `r_game = 880 * (r_real / 10800)^0.55` around Circular Quay. The approved Sydney package replaces it and decides its own harbour layout. The package must fit inside an 880 m radius around the Quay. Cut the map coast to the package's outline and blend the edge.

## Real coordinates
For a point belonging to a place, with longitudes in 0-360:
- `x = place.x + (lon - place.lon0) * cos(place.lat0) * 111195 / place.scale`
- `y = place.y - (lat - place.lat0) * 111195 / place.scale`

All longitudes in the file are 0-360. A stop's `x`, `y` is always the correct position; `movedM` is how far it is from where the formula puts its `lat`/`lon`. In open sea, interpolate between the surrounding places.

## OpenStreetMap
OSM is a reference, not the layout. At this scale real street networks do not fit. For each stop, copy one recognisable piece (waterfront, main street, village) at life size, cropped to the stop radius. Use OSM for its street shape, building types and land use.

## world.json
- `meta`: bounds, rules, speeds, attribution.
- `places[]`: `x, y` is the local origin in world metres (x east, y south, so z = y in Three.js). All other coordinates are relative to it.
  - `land`: list of polygons, each `[outer, hole, ...]`. `lakes`: list of polygons in the same form. Each ring is a flat `[x0, y0, x1, y1, ...]` and is not closed. Holes and lakes are both water.
  - `lagoon`: one flat ring of shallow water, atolls only. `ringAreaKm2`: the reef ring area that sets an atoll's size.
  - `roads`: suggested routes, never limits on movement. Treat them as dirt tracks, except those on a `testRoutes` path, which are main roads. `peaks`: position, height, radius.
  - `stops`: full-detail patches with radius `r`. Part of a coastal stop is sea on purpose.
  - `scale`: how many times smaller than reality. `mode`, `speed`: how you get around.
  - `crossings`: nearest places with sailing time.
- `testRoutes`: reference journeys with target times. `drawnLine`: the originally drawn region, at 1:300.

## Build rules
1. Inside a stop radius: full detail, hand-placed landmark plus kit buildings.
2. Main roads: flatten the terrain under them and keep gradients under about 12%. Tracks: follow the land, rough and winding, up to about 20 degrees.
3. Between stops: terrain, vegetation, road and one small thing to notice every 30–45 s. No towns.
4. Stream by place, then by 256 m tiles. Only the current place and its nearest neighbour are in memory.
5. Speeds in m/s: foot 5, moped 11, car 25, outback highway 35, snow tractor 25, boat 12 within 250 m of land. In open sea the boat reaches 40 at full sail; see below.
6. World edge: `meta.bounds`. Antarctica runs past it on purpose, so no cut edge is visible.

## Free exploration
The player can go anywhere on land and sea. There are no invisible walls except the world edge.
- Only real obstacles stop the player: cliffs, dense trees, deep water, buildings. Shallow rivers can be forded.
- Slope: up to 25 degrees is drivable, 25 to 35 is slow and slippery, above 35 is on foot or blocked. These are starting values to tune.
- Surface changes grip and speed: road, dirt, grass, sand, mud, snow, rock. The 4x4 does about 8 to 14 m/s off-road.
- The boat can land on any beach, not only at harbours.
- A stuck or flipped vehicle can always be recovered with one key.
- Mountains: use the peak shapes above as the base. Every major mountain needs at least one route to a viewpoint.

## Sailing speed
40 m/s is a travel speed, not how the boat should look. The boat keeps its normal motion and wake at about 12 m/s. In open sea, full sail speeds the journey up smoothly over about 5 seconds, with the camera pulling back.
- The player can drop to exploring speed at any time, and does so automatically near land or something worth seeing.
- Wind changes speed to about 75-100% of the limit. A headwind is slower but never stops the boat.

## Acceptance tests
- Off-road: on NZ South Island and Norfolk, at least 70% of the land is drivable or walkable, and all of that land is connected. Produce a map coloured by slope to prove it.
- Off-road: a test vehicle crosses the South Island from coast to coast without using a road.
- Sydney to Uluru by road: 2:08 ± 10 s.
- South Island loop, driving only: 5:48 ± 20 s.
- Sydney Harbour to Norfolk by boat, wind from the side: 4:41 ± 25 s.
- Around Norfolk on foot: 2:55 ± 10 s.
- Betio to Bonriki, Tarawa, by moped: 1:17 ± 8 s.
- No two places overlap, and every gap is at least 690 m. Size order matches real area for all places except atolls and Antarctica.

## Still to verify
- Peaks are approximate summits for placeholder terrain. Replace with Copernicus DEM, remapped by the same scale rules.
- Stop positions were entered by hand. Check each against OpenStreetMap, above all the small Kiribati villages.
- Roads are generated, not real roads.
- Coastlines: GSHHG (LGPL). Antarctica: OpenStreetMap (ODbL). Credit both in the game.
