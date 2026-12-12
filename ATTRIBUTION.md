# Data attribution and licences

The islands, coastlines, reefs, terrain, parks, trees and city buildings in
Pacific Passage are built from open geographic data by the offline pipeline in
[`tools/geo/`](tools/geo/README.md). The baked files are committed to
`public/world/` and nothing is fetched from these services at runtime.

The same attribution is shown in game (title screen → *Credits & data
sources*, and on the navigation chart).

## Sources

| Data | Used for | Source | Licence | Required attribution |
| ---- | -------- | ------ | ------- | -------------------- |
| OpenStreetMap: coastline (land), water bodies, reefs, land use, parks, natural areas, trees, buildings (footprints, `height`, `building:levels`, roof shape) | Coastlines, reefs, lagoons, land classes, Sydney buildings and trees, chart | [Overture Maps Foundation](https://overturemaps.org) release `2026-11-18.0` (themes `base`, `buildings`; OSM-sourced rows only) | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) | "© OpenStreetMap contributors" |
| ESA WorldCover 2021 (10 m land cover) | Forest / grass / scrub / urban classes on the Pacific islands | Overture `base/land_cover` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | "© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium" |
| Copernicus DEM GLO-30 and GLO-90 | Terrain heights | [AWS Open Data: copernicus-dem-30m / -90m](https://registry.opendata.aws/copernicus-dem/) | [Copernicus DEM licence](https://spacedata.copernicus.eu/documents/20123/121286/CSCDA_ESA_Mission-specific+Annex.pdf) (free, worldwide, with attribution) | "© DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved" |
| Overture Maps schema and packaging | Distribution of the above | Overture Maps Foundation | CDLA Permissive 2.0 for Overture's own contributions | "Overture Maps Foundation" (courtesy) |

Not used: Microsoft ML building footprints (also in Overture; filtered out at
bake time), Esri/Google imagery, GEBCO bathymetry (sea depth is synthesised
from distance to the coast).

## What was done to the data

Clipped to a bounding box per place, simplified (`simplifyM` metres), projected
to local metres, then through a radial "lens" (true scale in the walkable zone,
compressed toward the edge) and rescaled (`islandScale`); rasterised to height
and land-class grids; building heights from tags, else levels × 3.2 m, else a
default per building type. See `tools/geo/build.py`.

## Licence obligations (free, non-commercial, open game)

Pacific Passage is free and open to everyone, which keeps this simple. What
still applies to any public release, paid or not:

1. **Attribution must stay visible.** "© OpenStreetMap contributors" (ODbL),
   the Copernicus DEM notice and ESA WorldCover credit are shown on the
   in-game Credits screen and on the chart. Keep them there.
2. **ODbL share-alike for the baked data.** `public/world/*.bin`,
   `public/world/chart.json` and `tools/geo/reference/*.json` are derived
   databases of OpenStreetMap and stay under the ODbL. Publishing this
   repository (data plus the pipeline that rebuilds it) satisfies this. The
   game's code can keep its own licence.
3. **Copernicus DEM:** free use with the attribution above; don't imply
   ESA/EU endorsement.
4. **Landmarks.** The Opera House, Bridge, Sydney Tower and the fairground
   gateway are stylised interpretations made in code. In-game use is fine for
   a free game; if you ever use them in promotional art, check the Sydney
   Opera House Trust's image guidelines. The gateway deliberately has no face
   or lettering (Luna Park's are trademarks).
5. **Flags** (passport phase) will need their own sources listed in
   `CREDITS.md`.
