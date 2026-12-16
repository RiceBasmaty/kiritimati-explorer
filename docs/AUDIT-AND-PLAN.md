# Audit and development plan (December 2026)

Audit of branch `claude/dazzling-rubin-ib5a8u` at `e589a3b` (Phase 1.7 / 2-0 WIP),
plus the four play-test screenshots from Sydney Harbour and the chart.

Goal restated: **a real-scale, low-poly, adventurous sail from Sydney to
Kiritimati where no stretch feels boring, with islands built from OSM and a
library of real regional architecture: a light "GTA of the Pacific".**

---

## 1. What is solid (keep)

| Area | Verdict |
|---|---|
| Code base | Strict TypeScript, one composition root, pure sim modules, 76 passing tests, tunables in `config.ts`. Easy to extend. |
| Geodata pipeline | `tools/geo` bakes OSM/Overture + Copernicus DEM into streamed, gzip tile pyramids. This is the hard part and it works. |
| Scale engine | 1:1 port zones, floating origin, continuous warp to real lon/lat. Every world point already knows its real coordinates. |
| Rendering base | Toon material, palette, post FX, adaptive quality, photo-mode presets and headless shots. |
| Bundle | ≈ 220 KB gzip JS. Static build, no backend. |

## 2. Findings

### 2.1 Pacing: "it takes ages to sail" (critical)

Measured with the real `TimeLapse`, `warp.bin` and `shore.ppz`, cruising
anchor to anchor at `CRUISE_SPEED` (12 m/s):

| Leg | Real km | Game km | Minutes | of which at ≤ 2× |
|---|---|---|---|---|
| Sydney → Norfolk | 1,674 | 80 | 14.0 | 9.8 |
| Norfolk → New Caledonia | 768 | 59 | 17.9 | 16.6 |
| New Caledonia → Vanuatu | 541 | 64 | 22.6 | 21.3 |
| Vanuatu → Fiji | 1,071 | 83 | 49.8 | 47.6 |
| Fiji → Tuvalu | 1,073 | 83 | 14.2 | 13.0 |
| Tuvalu → Tarawa | 1,294 | 89 | 4.3 | 1.9 |
| Tarawa → Kiritimati | 3,293 | 110 | 35.1 | 33.2 |
| **Total** | | | **≈ 158 min** | **≈ 143 min** |

Plus 5–6 min from Circular Quay to the Heads (`timeLapse.test.ts`).

Root causes:

1. **The time-lapse is keyed on distance to shore, and the islands are huge
   at 1:1.** 90 % of the time is spent within a few km of land at ~1×:
   threading Vanuatu (48 km), Fiji (55 km), Kiritimati (44 km), Tarawa
   (30 km) at 43 km/h. The open sea, which barely registers, is not the
   problem.
2. **1× is the only speed of interest.** Near land you get the real world at
   real speed whether or not there is anything to look at.
3. **When it does speed up, nothing happens.** The open ocean has no events,
   no decisions and no rewards. It is just a bigger number in the HUD.
4. **The speed readout is dishonest and feels slow.** `KNOTS_PER_UNIT 0.55`
   shows 7 kn for a boat doing ≈ 25 kn, so the HUD shows a crawl.
5. **Nothing to do yet.** There is no docking, passport, on-foot play or
   objectives (roadmap Phase 2), so sailing is the whole game.

### 2.2 The map doesn't reflect the real world (high)

- The chart draws the **game** world: islands at 1:1 next to an ocean
  compressed ≈ 1:15. Islands look 15× too big, the graticule bends, and
  Australia is reduced to the Sydney harbour ellipse.
- Gaps on the route: Lord Howe, the Solomons, Tonga, Wallis & Futuna,
  Banaba, the Phoenix and Line Islands don't exist. The Tarawa → Kiritimati
  leg (3,300 km) is empty ocean.
- Only part of some groups exists (Vanuatu = Efate's zone; Fiji = Viti Levu
  ×0.33 plus a port zone).
- The warp already maps every game point to real lon/lat, so a true chart
  is cheap to build (see Phase 2).

### 2.3 Buildings are ugly and unrealistic (high)

`src/islands/buildings.ts` extrudes footprints with **5 generic styles**
(glass tower, sandstone, res block, terrace, warehouse) and 3 roofs.

- **Windows are full-width horizontal bands.** That gives the striped,
  moiré look of the towers in screenshot 4. There are no window openings,
  mullions, doors, balconies, awnings, parapets or roof clutter.
- **Every tower is identical.** There's no setback, podium, crown or
  material variety. Sydney's CBD reads as stacked blue boxes.
- **There is no regional architecture.** `places.json → architecture`
  (bure, maneaba, nakamal, grande case…) is validated but never used. Suva
  would be built like Sydney.
- **The pipeline drops the useful tags.** It reads Overture `height,
  num_floors, class, subtype, roof_shape` only. It ignores `facade_material,
  facade_color, roof_material, roof_color` and OSM tags such as
  `amenity=place_of_worship`, `historic`, `building:levels`, `shop`, and road
  adjacency, which says which side is the street front.
- **The Opera House shells are malformed** when seen from behind
  (screenshot 1): crumpled paper, the sails don't read.
- **Everything is meshed on the main thread.** There are no workers, so a
  richer kit will cause hitches.

### 2.4 Engineering / ops (medium)

- `main` is empty; all work lives on an unmerged Claude branch. There's no
  CI.
- About 38 MB of baked world data is committed to git. A regional building
  library will multiply that. Move it to R2/CDN with content-hashed,
  immutable paths, or to Git LFS.
- Static hosting keeps the attack surface tiny (good for DDoS). Any future
  saves or leaderboards should go on Workers + D1 behind rate limits and
  Turnstile.

---

## 3. Design direction

### 3.1 Pacing model: "three speeds, always something happening"

Keep the 1:1 world and the warp. Change **when** time runs fast, and fill
the fast parts with play.

| Speed | Where | Feel | Budget |
|---|---|---|---|
| **Harbour (1×)** | Port zones, landmarks, anchorages | Hand-sailing, real scale, GTA-lite on land | 2–4 min per arrival/departure |
| **Coastal run (5–40×)** | Along coasts with nothing specific to see | Camera lifts a little, coastline slides by, POIs pop out | < 2 min per island |
| **Passage (voyage clock)** | Open sea | Days pass: sunsets, night stars, weather; encounters on the horizon | 4–8 min per leg |

- Replace the shore-distance field with an **interest field**, baked from
  POIs: landmarks, harbours, reef passes, wrecks, anchorages. Inside a POI
  radius you're at 1×. On a featureless coast the boat runs at 5–40×.
- **Passage mode** works on a voyage clock (≈ 1 real minute ≈ 4–6 hours at
  sea). You still steer, trim and pick tacks against a visible weather
  layer. Contacts appear on the horizon: whales, dolphins, a squall line,
  a cargo ship, a fishing fleet, a drifting buoy, frigatebirds pointing to
  land, flying fish, bioluminescence at night, a wreck. Steering into one
  drops you to a 1× encounter for 30–90 s. (FTL / Sunless Sea / Wind Waker
  pattern.)
- **Pacing contract**, enforced by an automated test and a debug metric:
  **no more than 90 s without a decision, an event or a reward**, every leg
  6–12 min, and the full route ≈ 90 min of sailing plus island time.
- **Speed you earn:** surfing swells, riding gusts (visible cat's paws on
  the water), a good trim and boat upgrades all shorten passages. "It takes
  ages" becomes a progression curve.
- **Honest HUD:** real knots and a "×40 · day 3, 14:00" voyage clock.

### 3.2 Chart: real geography, game overlay

- Draw a true projection (Mercator) of real coastlines: Natural Earth 10 m
  for the region and OSM for the islands. Plot the boat, trail and waypoints
  at their **real** lon/lat through the warp.
- Island insets / zoom levels show the 1:1 detail; the overview looks like
  an actual Pacific chart.
- Add the missing neighbours as sighting-only backdrop islands first
  (cheap, like `Backdrop.ts`). Some can become optional detours later:
  Tonga, Lord Howe, Kanton, Tabuaeran.

### 3.3 Building library (the core of "GTA-lite")

A data-driven **archetype system**: the OSM footprint is the *where*, the
regional archetype is the *what*.

```
tools/geo  ─ footprint + tags + context ─► classifier ─► archetype id + params (baked)
src/buildings/
  kit/          primitives: extrude, openings strip, roofs (flat-parapet, gable, hip,
                pyramid, skillion, mansard, sawtooth, thatch-hip with overhang,
                corrugated iron), veranda/awning, balcony, stairs, tanks, AC, signage
  archetypes/   au/, nf/, nc/, vu/, fj/, tv/, ki/, kx/ — one parametric builder each
  heroes/       hand-modelled landmarks (TS or low-poly glTF + meshopt)
  gallery       ?gallery=<region>: every archetype on sample footprints beside photo refs
```

- **Classifier** (Python, at bake time): rules over Overture/OSM tags,
  footprint size and shape, land use, distance to road and the street-front
  edge, district (CBD / suburb / village), plus a per-district **style mix
  table** for untagged buildings. Most Pacific footprints have no height or
  tags, so context does the work.
- **LOD chain:** near = real window insets and verandas; mid = merged
  vertex-colour facade; far = massing block. Optional impostors for skylines.
  This also fixes the moiré.
- **No textures:** windows and doors are flat-colour insets and blocks,
  with colour and silhouette doing the work (see §3.5).
- **Mesh in a Web Worker** and transfer buffers; instance repeated modules
  (tanks, AC units, palms).
- **Reference discipline:** each archetype has a reference board (Wikimedia
  Commons photos, licence noted), and the gallery plus `npm run shots`
  produce side-by-side comparisons for review.

Starting archetype list per place (facts marked VERIFY are checked before
building):

| Place | Archetypes | Hero landmarks |
|---|---|---|
| Sydney | Victorian terrace with cast-iron lace balconies; Federation red-brick bungalow with terracotta roof; sandstone civic; CBD glass tower and 70s/80s precast tower (podium, setbacks, crowns); Art Deco flats; Walsh Bay finger-wharf sheds | Opera House (rebuild shells), Bridge, Customs House, Sydney Tower, Fort Denison, Luna Park |
| Norfolk | Georgian convict-era stone (Kingston/KAVHA), timber homestead | Kingston precinct, pier, Norfolk pines |
| Nouméa | French colonial veranda villa, 60s–70s apartment block, Kanak grande case | Tjibaou Cultural Centre (Renzo Piano), cathedral (VERIFY) |
| Port Vila | Colonial shopfront, block house with corrugated iron, nakamal | Parliament (VERIFY), market house |
| Suva | Colonial civic, Indo-Fijian two-storey shopfront with balcony and signage, bure, block house | Government Buildings, Grand Pacific Hotel, Sacred Heart Cathedral, municipal market (VERIFY all) |
| Funafuti | Concrete house with tin roof, open-sided maneaba, thatched fale | Airstrip across Fongafale, government building (VERIFY) |
| South Tarawa | Maneaba, block house, causeways | WWII guns at Betio, Parliament at Ambo (VERIFY) |
| Kiritimati | Village house, lagoon shacks | London village, Captain Cook Hotel, bird islands (VERIFY) |

### 3.4 "GTA-lite" scope (intentionally small)

In scope: docking, on-foot controller, OSM roads with sidewalks, low-poly
traffic and pedestrians on splines (correct side of the road per country,
VERIFY), a dinghy or scooter on islands, markets and NPCs, short quests,
passport stamps, photo objectives. Out of scope: interiors, combat, police.

---

### 3.5 Art direction: cosy, light, colourful (approved direction)

References: Caravan SandWitch (main), Dredge, a low-poly rally game in autumn
fields, a stylised river scene. The target is **mood over detail**: nice
colours, good light, cosiness. It is not high geometric fidelity.

| Pillar | What it means in the engine |
|---|---|
| **High-key pastel palette** | Cream sand and whitewash, mint-turquoise shallows, soft sky blue, coral/red accent plants, sunny yellow and teal props. Shadows are lavender-blue and never black. |
| **Soft shading, not hard toon** | A smooth terminator with one soft step. Large surfaces carry a gentle vertical gradient (darker at the base, lighter at the top) instead of per-face noise. |
| **Smooth, readable water** | No faceted plates. A broad shallow → deep gradient, crisp white foam bands at shores and around anything in the water, sparse stylised ripple lines and sparkles. |
| **Aerial perspective** | Distance fades strongly into the pale horizon colour. Far islands are flat, pale silhouettes (as in Dredge and SandWitch). |
| **Chunky, simple shapes** | Bevelled, rounded silhouettes, few parts, big readable masses. Buildings are simple volumes with dark window *blocks*, overhangs, verandas and colour; no texture atlas. |
| **Accent vegetation** | Dense colour clumps (coral grasses, yellow/orange crowns, blue flower dots) that sway. Colour does the work, not leaf count. |
| **Warm light sources** | Lanterns, lighthouse beams and window glow at dusk; one hero sun with long soft shadows. |
| **Browser-first** | Free browser game: fast first load, no installs, runs on integrated laptop GPUs. The look should come from palette, lighting and shaders, not polygons or textures. |

This replaces decision 2 in §5: **no facade texture atlas.** Windows are
flat-colour insets, which fits the references better and costs nothing.

## 4. Development plan

Each phase ends with measurable exit criteria and a screenshot review.

| # | Phase | Main work | Exit criteria |
|---|---|---|---|
| 0a | **Look-dev pass** | Palette, softer shading, smooth water, haze, daylight preset, grading toward the references (§3.5) | Side-by-side shots vs references approved |
| 0 | **Foundations** | Merge to `main`; GitHub Actions (typecheck, test, build, shots smoke); world data to R2 or LFS; Web Worker meshing; pacing telemetry ("seconds since last event") in the debug panel | CI green; no frame > 50 ms while tiles stream |
| 1 | **Pacing & sailing feel** | Interest field replaces shore field; coastal-run camera; Passage mode with voyage clock and 10–15 encounter types; honest knots; gust/swell speed boosts; shorter Sydney exit (spawn near Bradleys Head or a tow option) | Simulated route: every leg 6–12 min, no gap > 90 s, total ≈ 90 min; playtest says "not boring" |
| 2 | **True chart** | Real-projection chart, regional coastlines, warp-plotted boat, insets, backdrop neighbour islands, sighting log | Chart overlays Natural Earth within tolerance (`geocheck`) |
| 3 | **Building library v1 (Sydney)** | Tag enrichment in pipeline, classifier, kit, LOD chain, gallery, AU archetypes, Opera House rebuild, tower variety | 10 photo-matched Sydney viewpoints approved by you |
| 4 | **Vertical slice: Funafuti** | Small, distinctive, ≈ 1.5 k buildings already baked: TV archetypes, docking, on-foot, roads, people, 2–3 quests, passport stamp | Full loop (arrive → explore → quest → stamp → depart) in < 20 min, fun |
| 5 | **Style packs per island** | Suva → Nouméa → Port Vila → Tarawa → Norfolk → Kiritimati, each: archetypes, heroes, quests | Same review gate per island |
| 6 | **Progression & world life** | Boat upgrades (sails, hull, autopilot), weather and day–night, ambient traffic at sea, field-guide collection | Upgrades measurably shorten passages |
| 7 | **Finale & ship** | Kiritimati New Year sunrise ending, save system, touch/gamepad, perf passes, CDN deploy | 60 fps on a mid laptop; < 5 MB initial; Lighthouse pass |

Rough order of effort: Phases 0–2 are a few focused weeks; 3–4 are the
biggest (≈ 4–6 weeks together); each extra island pack is ≈ 1–2 weeks.

## 5. Decisions needed

1. Passage mode (voyage clock + encounters) instead of a pure continuous
   time-lapse over open sea?
2. ~~Facade texture atlas~~: dropped, flat-colour windows (see §3.5).
3. Funafuti as the first full vertical slice, with a quick Sydney
   building fix before it?
4. Network access for the pipeline: OSM extracts (`download.geofabrik.de`)
   or Overpass would need allowing in the cloud environment; Overture (S3)
   already works.

## 6. Expanded world (agreed December 2026)

### 6.1 Region

From **Uluru to Kiritimati and Antarctica, possibly Easter Island**:
- eastern Australia (Queensland, New South Wales, Victoria, Tasmania), Lord Howe and Norfolk Islands;
- New Zealand, with its sub-Antarctic islands and Macquarie Island;
- Melanesia (eastern Papua New Guinea, Solomon Islands, Vanuatu, New Caledonia, Fiji);
- Polynesia (Tonga, Samoa, Niue, Wallis and Futuna, Tokelau, Tuvalu, Cook Islands);
- Micronesia (Nauru, all of Kiribati);
- the Antarctic coast from Adélie Land to the Ross Sea.

Uluru sits about 1,000 km inland: a 4x4 trip, shown respectfully (no climbing).
Tahiti is on the eastern edge: in or out to be decided.

### 6.2 Scale: true space, compressed time

- **Space is 1:1 everywhere.** Objects, terrain, reefs, coastlines *and the
  distances between them* are real. The boat is never bigger than the Opera
  House, and the chart is a true map.
- **Travel time is compressed**, not distance. The time-lapse multiplier
  (`world/timeLapse.ts`) drops to 1× near anything interesting and rises over
  empty stretches. A voyage clock and the time of day advance with it ("Day 4
  at sea"). On land the cap is gentler (5–20× on highways and flat outback)
  because the ground is close.
- The current ocean warp (squeezing the sea between island groups along one
  route) is retired. Squeezing space cannot work for a whole region:
  archipelagos would overlap and the map would be distorted.
- Long distances need the Earth's curve: a local tangent projection that
  re-centres with the floating origin.

Target play times (tuning targets):

| Trip | Real | Boat | Jet |
|---|---|---|---|
| Sydney → Auckland | ≈ 2,150 km | 8–10 min | < 1 min |
| Sydney → Fiji | ≈ 3,200 km | 10–12 min | ≈ 1 min |
| Fiji → Kiritimati | ≈ 3,700 km | 10–12 min | ≈ 1–2 min |
| Sydney/Hobart → Ross Sea | ≈ 3,500–4,500 km | ≈ 15 min | ≈ 2 min |
| Sydney → Easter Island | ≈ 11,500 km | 35–40 min | 3–5 min |
| Coast → Uluru (4x4) | > 1,000 km | – | ≈ 10 min by 4x4 |
| New Zealand end to end (4x4) | ≈ 1,600 km | – | 20–25 min on highways |

Rule: never more than ≈ 90 s without something happening.

### 6.2a Revised: dense 1:1 city cores, compressed land between (December 2026)

Testing Sydney showed that true space everywhere leaves too much ground
between the interesting parts. The revised model, like Euro Truck Simulator
or GTA's Los Santos:

| Layer | Scale | Example |
|---|---|---|
| Objects (buildings, vehicles, landmarks, Uluru) | 1:1 | The boat is never bigger than the Opera House |
| City cores | 1:1 **crop**, not shrunk | Sydney: CBD, The Rocks, Opera House, Botanic Gardens, Kirribilli, North Sydney (≈ 3.5 × 4.7 km) with every footprint, real roads and parks; buildings thin out over 400 m beyond it and suburbs give way to bush |
| Land between places | ≈ 1:100, real route, set-piece stops | Sydney → Uluru road ≈ 28 km, 12–15 min at 120 km/h: Blue Mountains, Dubbo, Broken Hill, Coober Pedy, Uluru |
| Ocean | ≈ 1:200–1:500 | Crossings of 5–10 min by boat; jet for the long hops |

Cities are cropped, never scaled: halving a city would halve its streets
while the buildings keep their real size. Outside the cores the world map is
a stylised chart, not true latitude and longitude.

Why Sydney looked empty before: the bake kept only OSM buildings in a
2 × 1.8 km zone plus a shoreline strip (6,914 of 59,836 Overture footprints),
and the surface model (Copernicus GLO-30 is a DSM) still held building and
tree heights, so the ground rose through buildings. Now: all sources in the
core (10,244 buildings), a 390 m grey opening plus smoothing of the DSM,
buildings stand on the lowest ground under them, and 572 km of roads.

### 6.3 Vehicles

Every vehicle shares the same 1:1 world and the time-lapse; each has its own
cap so trips feel right:
- **Boat** (current).
- **4x4**, Over the Hill style: off-road physics on the height field,
  finer ground near the vehicle. New Zealand first, then the Australian
  outback and Uluru.
- **Jet** for long hops (Sydney → Easter Island in 3–5 min). Later
  possibly a light plane or seaplane for island hopping.

### 6.4 Building kits

Each kit is a parts library like the Sydney kit (`src/vendor/sydney`):
building types, palettes, and the area's landmarks at real size. Map
footprints become kit buildings through a classifier (`buildings/kitLayout.ts`).

| # | Kit | Covers | Typical buildings | Landmarks (examples) |
|---|---|---|---|---|
| 1 | Sydney / NSW metro (**have**) | Sydney, Newcastle, Wollongong | terraces, flats, towers, wharves, pubs | Opera House, Harbour Bridge, Sydney Tower |
| 2 | Queensland and the coast | Brisbane, Gold Coast, Cairns | stilt houses with verandahs, beach shacks, surf clubs, high-rises, sugar mills | Q1, Story Bridge |
| 3 | Melbourne / Victoria | Melbourne, Geelong, Great Ocean Road | bluestone terraces, laneways, Victorian villas, trams | Flinders Street Station |
| 4 | Colonial heritage | Tasmania, Norfolk Island, Lord Howe Island | sandstone Georgian buildings, convict ruins, cottages | Port Arthur, Kingston |
| 5 | Outback and rural Australia | inland, Uluru trip | homesteads, iron sheds, roadhouses, tanks, windmills | Uluru cultural centre |
| 6 | New Zealand towns | Auckland, Wellington, Christchurch | timber villas, bungalows, state houses, wooden churches | Sky Tower, the Beehive |
| 7 | New Zealand back country | the 4x4 world | farmhouses, woolsheds, huts, bridges, petrol stations | swing bridges, alpine huts |
| 8 | Māori (with guidance) | marae across NZ | meeting houses, storehouses, carved gateways | Waitangi Treaty Grounds |
| 9 | Melanesia | Papua New Guinea, Solomons, Vanuatu | stilt and leaf houses, meeting houses, markets | Tjibaou Cultural Centre |
| 10 | New Caledonia and Fiji towns | Nouméa, Suva, Levuka | French and tropical colonial buildings, Kanak houses, bure | Levuka |
| 11 | Polynesia | Tonga, Samoa, Niue, Cook Islands, Tuvalu, Tokelau, Wallis and Futuna | fale, large churches | Royal Palace (Nukuʻalofa), Mulivai Cathedral |
| 12 | Micronesian atolls | Kiribati, Nauru, Kiritimati | meeting houses, raised platforms, WWII relics, phosphate works | Betio guns |
| 13 | Pacific utilities (shared by 9–12) | every island | wharves, airstrips, stores, schools, tanks, solar, containers | – |
| 14 | Antarctic and sub-Antarctic | Antarctica, Macquarie Island | research stations, fuel tanks, radomes, field huts | Scott Base, McMurdo, Mawson's Huts |

Shared non-building kits: **vessels** (ferries, fishing boats, cargo ships,
outrigger and voyaging canoes) and **street life** (cars, utes, buses,
people). **Nature kits** for driving and coasts: eucalypt bush, outback,
tropical rainforest, coral atoll, NZ native bush, tussock and alpine,
farmland, volcanic, glaciers and fiords, ice and icebergs.

Cautions: sacred places (Māori, Kanak, Melanesian) with community guidance
or kept generic; no Hobbiton or Lord of the Rings locations; a performance
budget per kit set from the Sydney measurements.

### 6.5 Order

1. Sydney core at real size with the kit: done (city core crop, roads, landmarks). Next: the first stretch of the compressed Sydney → Uluru road.
2. World data to a CDN; true 1:1 positions everywhere with time-lapse pacing.
3. The current sailing route with kits 11–13.
4. New Zealand by 4x4 (driving physics, kits 6–7, nature kits).
5. Australian coast and outback (kits 2–5), jet travel.
6. Antarctica (kit 14), Easter Island.
