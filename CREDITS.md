# Credits

Every asset in the game is listed here with its source and licence.

## Code libraries

| Library                              | Use                       | Licence |
| ------------------------------------ | ------------------------- | ------- |
| [three.js](https://threejs.org) r187 | 3D rendering              | MIT     |
| `BufferGeometryUtils` (three.js)     | Merging static geometry   | MIT     |
| [postprocessing](https://github.com/pmndrs/postprocessing) 6.39 | Bloom, tone mapping, LUT, vignette | Zlib |

Dev-only tooling (not shipped): Vite (MIT), TypeScript (Apache-2.0), Vitest (MIT),
Playwright (Apache-2.0, screenshot script only). Geodata pipeline (Python,
`tools/geo/`): shapely (BSD), NumPy (BSD), SciPy (BSD), rasterio (BSD), pyproj
(MIT), pyarrow (Apache-2.0).

## 3D models

All models are generated procedurally in code (`src/boat/`, `src/kit/`,
`src/islands/`). No external meshes are used.

| Asset                         | Source                  | Licence             |
| ----------------------------- | ----------------------- | ------------------- |
| Sailing boat                  | `src/boat/BoatModel.ts` | Project code (own)  |
| Opera House, Harbour Bridge, Sydney Tower, Customs House, Fort Denison, fairground gateway, Hornby Light | `src/islands/au.ts` | Project code (own); stylised interpretations, not replicas. The fairground gateway is generic (no face, no lettering). |
| City buildings (Sydney)       | `src/islands/buildings.ts` from OSM footprints | Geometry: project code; footprints and heights © OpenStreetMap contributors (ODbL) |
| Trees, palms, rocks, houses, towers, flags, buoys | `src/kit/props.ts` | Project code (own) |
| Terrain, coastlines, reefs, land cover | `public/world/*.bin` built by `tools/geo/` | © OpenStreetMap contributors (ODbL) via Overture Maps; ESA WorldCover (CC BY 4.0); Copernicus DEM (see [ATTRIBUTION.md](ATTRIBUTION.md)) |
| Seabirds                      | `src/world/Birds.ts`    | Project code (own)  |

No third-party model packs (Kenney, Quaternius, etc.) are used: every mesh is
hand-shaped in code and painted with the palette in `src/style/palette.ts`.

## Textures, fonts, audio

Models carry no image textures. The sky, clouds, water and wake are procedural shaders; the
colour-grading LUT and toon ramp are generated in code (`src/style/`).

Terrain detail textures (budget: 1 MB in total, see the GAME-PLAN decisions table):

| Texture | Size | Source | Licence |
| ------- | ---- | ------ | ------- |
| Terrain detail noise (grain, grass streaks, pebbles, blotches), 256 × 256 RGBA, tileable | 0 bytes downloaded; 256 KB on the GPU | Generated at start-up by `detailTexture()` in `src/render/terrainMaterial.ts` | Project code (own) | No audio yet. UI text uses the device's system fonts (no web fonts are downloaded).

## Flags

Not yet added (Phase 4). Each flag will be listed here with its source
(public domain / CC0 where possible) when added to `public/flags/`.

## Content

Place facts in `src/data/places.json` were written for this project. Facts
marked `// VERIFY` await human fact-checking.
