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

## Licence questions to settle before commercial release

These are flagged, not resolved. Get advice before selling the game.

1. **ODbL share-alike (the main one).** The baked `public/world/*.bin`,
   `public/world/chart.json` and `tools/geo/reference/*.json` are *derived
   databases* of OpenStreetMap. If they are publicly used (shipping the game
   counts), ODbL §4.4 requires offering the derived database, or the means to
   recreate it, under the ODbL. This repository already contains the pipeline
   and its parameters (`src/data/places.json`), which is likely sufficient, but
   confirm. The game itself is a *produced work* and can be under any licence;
   the attribution above must remain visible.
2. **Copernicus DEM.** Free for commercial use with the attribution above. The
   licence forbids implying ESA/EU endorsement. Confirm the current licence
   text at release time.
3. **ESA WorldCover (CC BY 4.0).** Commercial use allowed with attribution.
4. **Landmark designs.** The Opera House, Harbour Bridge, Sydney Tower and Luna
   Park are hand-modelled stylised interpretations. Some landmark owners assert
   rights over commercial depictions (the Sydney Opera House Trust has image
   use guidelines; Luna Park's face and name are trademarks, so the game's
   gateway is generic, with no face and no lettering). Check before using any
   landmark in marketing or store art.
5. **Flags** (planned for the passport phase) need their own sources and
   licences listed in `CREDITS.md`.
