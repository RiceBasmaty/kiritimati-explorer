# tools/geo: offline geodata pipeline

Builds every real island in the game from open data. It runs offline on a
developer machine; its output is committed, and the game never calls a map API.

```
src/data/places.json ──► build.py ──► public/world/<id>.bin   (terrain, classes, coast, reef, buildings, trees)
  (bbox, islandScale,                  public/world/chart.json (coastlines for the navigation chart)
   walkableZone, geo{})                tools/geo/reference/<id>.json (fine outlines for npm run geocheck)
                                       tools/geo/REPORT.md     (real vs game size, overlap check)
```

## Setup (once)

```bash
cd tools/geo
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
```

## Run

```bash
npm run geo:build            # all places with a geo block
npm run geo:build -- au nf   # selected places
npm run geocheck             # top-down renders with the OSM outline in red → shots/geocheck/
```

Downloads are cached in `tools/geo/.cache/` (git-ignored, ~100 MB). Delete it
to refetch. The Overture release is pinned in `sources.py`
(`OVERTURE_RELEASE`, override with the environment variable of the same name).

## Sources

* **Overture Maps** GeoParquet on S3 (`overturemaps-us-west-2`, anonymous):
  `base/land`, `base/water`, `base/land_use`, `base/land_cover`,
  `buildings/building`. Only rows whose bbox intersects the place are read
  (column projection + bbox filter pushed down by pyarrow). Buildings are
  filtered to OpenStreetMap-sourced rows.
* **Copernicus DEM** GLO-30 / GLO-90 COG tiles (AWS open data). Missing tiles
  (open ocean) are cached as `.missing`.

Licences and the required attribution: [`ATTRIBUTION.md`](../../ATTRIBUTION.md).

## Per-place parameters (`places.json`)

| Field | Meaning |
| ----- | ------- |
| `islandScale` | Game units per metre inside the walkable zone. Atolls and small islands are scaled up, large islands down. |
| `walkableZone` | `[w, s, e, n]` (lon 0–360): full-detail area (fine grid, buildings). The lens is uniform out to its farthest corner. |
| `geo.bbox` | `[w, s, e, n]`: everything that is baked. |
| `geo.maxRadius` | Game radius the bbox edge is squeezed into (number, or `[[bearingDeg, radius], …]`). Beyond the walkable zone, distances are compressed exponentially (C¹-continuous) so large islands keep their whole outline without overlapping neighbours. |
| `geo.simplifyM` | Douglas–Peucker tolerance in metres. |
| `geo.verticalExaggeration`, `geo.dem`, `geo.demOpen` | Terrain: DEM product, exaggeration, grey-opening radius (m) that strips buildings/canopy from the surface model. |
| `geo.terrain: "profile"` | For atolls: synthetic height profile instead of the DEM. |
| `geo.lagoon` (`close`/`hull`), `passWidth`, `hullRatio`, `reefMaxWidth`, `lagoonDepth` | Lagoon detection and reef shaping. |
| `geo.buildings`, `treePoints`, `heroExclude` | Sydney: OSM buildings and trees; skip footprints near hand-modelled landmarks. |
| `geo.core`, `coreFadeM` | City core crop: every building (all Overture sources) inside `walkableZone`, thinning out over `coreFadeM`; urban land beyond becomes bush. Without it, OSM buildings only (full in the walkable zone, massing along the shore). |
| `geo.demSmooth` | Gaussian sigma (DEM cells) applied after `demOpen`, to remove the terraces opening leaves. |
| `geo.roads` | Overture road segments as tile layers `roads.meta` (points, class) / `roads.coords`: major roads on all land, minor roads in the core; bridges and tunnels left out. |
| `geo.dock` | Real lon/lat of the dock marker. |

See `DEFAULTS` in `build.py` for every option.

## File format (PPW1)

`'PPW1'` · u32 header length · JSON header · pad to 8 · typed arrays. The header
lists each layer's dtype, offset and count; the reader is
`src/world/worldData.ts`, the projection mirror `src/world/projection.ts`
(checked against fixtures baked into every file by `projection.test.ts`).

## Validation

* Islands must not overlap at their approved `gamePos` (20-unit margin):
  the build fails otherwise.
* `REPORT.md` lists real size, game size, inner scale and lens per place.
* `npm run geocheck` renders each place from above with the OSM outline drawn
  over it; review the images.
