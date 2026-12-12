# Credits

Every asset in the game is listed here with its source and licence.

## Code libraries

| Library                              | Use                       | Licence |
| ------------------------------------ | ------------------------- | ------- |
| [three.js](https://threejs.org) r187 | 3D rendering              | MIT     |
| `BufferGeometryUtils` (three.js)     | Merging static geometry   | MIT     |

Dev-only tooling (not shipped): Vite (MIT), TypeScript (Apache-2.0), Vitest (MIT).

## 3D models

All models are generated procedurally in code (`src/boat/`, `src/kit/`,
`src/islands/`). No external meshes are used.

| Asset                         | Source                  | Licence             |
| ----------------------------- | ----------------------- | ------------------- |
| Sailing boat                  | `src/boat/BoatModel.ts` | Project code (own)  |
| Opera House, Harbour Bridge   | `src/islands/au.ts`     | Project code (own); stylised interpretations, not replicas |
| Trees, palms, houses, towers  | `src/kit/props.ts`      | Project code (own)  |

## Textures, fonts, audio

None yet. UI text uses the device's system fonts (no web fonts are downloaded).

## Flags

Not yet added (Phase 4). Each flag will be listed here with its source
(public domain / CC0 where possible) when added to `public/flags/`.

## Content

Place facts in `src/data/places.json` were written for this project. Facts
marked `// VERIFY` await human fact-checking.
