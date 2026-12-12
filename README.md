# Pacific Passage

A stylised browser sailing and exploration game. Sail a small wooden boat from
Sydney Harbour across the Pacific to Kiritimati (Kiribati), the first inhabited
place on Earth to see the new year, collecting passport stamps along the way.

Built with Vite, strict TypeScript and Three.js. No UI framework, no backend:
the build is static and deploys to Cloudflare Pages.

> **Status: Phase 1.7** (real-world geography, real Sydney, navigation chart).
> See [Roadmap](#roadmap).

## Quick start

Requires Node 20+.

```bash
npm install
npm run dev          # http://localhost:5173
```

| Script              | What it does                                      |
| ------------------- | ------------------------------------------------- |
| `npm run dev`       | Dev server with hot reload                        |
| `npm run build`     | Type-check, then production build into `dist/`    |
| `npm run preview`   | Serve the production build locally                |
| `npm test`          | Unit tests (physics, wind, geo, content, core)    |
| `npm run typecheck` | `tsc --noEmit` in strict mode                     |
| `npm run check`     | Type-check and tests together (use before commit) |
| `npm run shots`     | Render every photo-mode preset (incl. a top-down of each island) to `shots/*.png` |
| `npm run geocheck`  | Top-down render of each island with the real OSM coastline overlaid in red → `shots/geocheck/` |
| `npm run geo:build` | Rebuild the island data from OpenStreetMap/Overture + Copernicus DEM (Python; see [tools/geo](tools/geo/README.md)) |

## Controls

| Input             | Action                  |
| ----------------- | ----------------------- |
| `W` / `↑`         | Raise sail (hold)       |
| `S` / `↓`         | Lower sail (hold)       |
| `A` `D` / `←` `→` | Steer                   |
| Mouse drag        | Look around (recentres); invert in title screen or debug panel |
| Wheel or `+` `-`  | Zoom                    |
| `M`               | Navigation chart (click: waypoint · right-click / long-press: clear · wheel, drag, pinch: zoom and pan · `Esc` closes) |
| `` ` ``           | Toggle debug panel      |

Keys are bound by physical position (`KeyboardEvent.code`), so AZERTY and
other layouts work without remapping.

## Sailing in 20 seconds

The trade wind blows from the **south-east** below the equator and from the
**north-east** above it. The compass shows where the wind is blowing with a
teal arrow, and the next destination with a coral notch.

- You **cannot** sail straight into the wind ("in irons"). Sail across it.
- **Beam reach** (wind from the side) is fastest; running downwind is a bit slower.
- To get somewhere upwind, **zig-zag** (tack).
- The boat has momentum: it glides when you lower the sail and loses speed in hard turns.

## Debugging

- Open with `?debug` (e.g. `http://localhost:5173/?debug`) or press `` ` `` for
  the debug panel: FPS, quality level, draw calls, boat and wind state, and
  buttons to lock the quality level.
- In dev builds the game instance is on `window.game`. For example:
  `game.boat.place(560, -330, Math.PI / 2)` teleports the boat.
- Every event on the bus is logged to the console when `?debug` is set.
- Facts flagged `// VERIFY` in `places.json` are listed in the console at startup.
- `?quality=low|medium|high` locks a quality level.
- `?shot=<preset>` opens photo mode (presets: `sydney-harbour-wide`,
  `circular-quay-wide`, `opera-bridge-water`, `heads-exit`, `nav-chart`,
  `boat-chase`, `coast-top-down`, `ocean-horizon`, `island-approach`, and
  `topdown-<placeId>` for any place).
  `npm run shots` renders all of them headlessly with Playwright and writes
  frame time and draw calls to `shots/report.json`. Options:
  `npm run shots -- --only=boat-chase --quality=low`.

## Real geography

Islands are built from open data by an offline pipeline
([`tools/geo/`](tools/geo/README.md)): OpenStreetMap coastlines, reefs, land
use, parks, trees and buildings (via Overture Maps) and the Copernicus DEM.
The results are committed as compact binary files in `public/world/` and
lazy-loaded per island; the game never calls a map API. Each island keeps its
real shape at its own scale (`islandScale` in `places.json`): atolls are
scaled up, big islands down, with full detail inside a `walkableZone` and a
compressed outer ring so large coastlines fit between neighbours. Distances
*between* islands are the game's own (approved `gamePos`). Attribution and
licence notes: [ATTRIBUTION.md](ATTRIBUTION.md).

## Art direction

Every colour comes from 16 named tokens in
[`src/style/palette.ts`](src/style/palette.ts); lighting, sky and fog come from
one time-of-day preset in [`src/style/timeOfDay.ts`](src/style/timeOfDay.ts).
To restyle the game, change those two files.

## Adding content

All places live in [`src/data/places.json`](src/data/places.json); it is
validated at load time and by the test suite. To add a place, add an entry.
That's it: until it has data, it appears as a placeholder sand cay with a
buoy in its stamp colour. Give it `islandScale`, `walkableZone` and a `geo`
block and run `npm run geo:build -- <id>` to build it from real data. For hero
content on top (landmarks), add `src/islands/<id>.ts` exporting `build` (see
`src/islands/au.ts`); it is discovered and lazy-loaded automatically.

Facts you are unsure of: prefix the string with `// VERIFY `. The prefix is
stripped in game and listed in the dev console.

See [ARCHITECTURE.md](ARCHITECTURE.md) for how everything fits together.

## Roadmap

1. Scaffold, ocean, boat, wind, Sydney placeholder (done)
1.5. Art direction and visual foundation (done)
1.7. **Real-world geography, real Sydney, navigation chart** (in review)
2. Docking, on-foot controller, state machine wiring, save system, passport UI
3. Fiji as a full hero island using the building kit
4. Remaining harbour scenes, fact cards, minimap, fast travel, flags
5. Kiritimati ending sunrise, polish and performance passes, Cloudflare Pages config

## Credits

See [CREDITS.md](CREDITS.md) and [ATTRIBUTION.md](ATTRIBUTION.md). All 3D
content is procedural; geography © OpenStreetMap contributors (ODbL) and
Copernicus DEM.
