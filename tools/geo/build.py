"""
Pacific Passage offline geodata pipeline (Phase 2: 1:1 world, tile pyramid).

    npm run geo:layout             # first: world layout and warp (public/world/warp.bin)
    npm run geo:build              # all places with a `geo` block
    npm run geo:build -- au nf     # selected places

For each place in src/data/places.json with a `geo` block, through its exact warp zone
(1:1 metres, or a similarity with a 1:1 port zone for Grande Terre and Viti Levu):

  fetch (cached) → clip to bbox and to the zone polygon → simplify (real metres)
  → overview grid of the whole zone (64/128 m)
  → L1 tiles: 2 048 m at 16 m wherever there is land, reef or shallows (+ buildings, trees)
  → L0 tiles: 512 m at 4 m inside the walkable zone
  → public/world/<id>/base.ppz and public/world/<id>/L{0,1}/<i>_<j>.ppz (gzip PPW1)

Then public/world/chart.json (world-space coastlines), tools/geo/reference/<id>.json
(near-raw outlines for `npm run geocheck`) and tools/geo/REPORT.md.
"""
from __future__ import annotations

import gzip
import json
import math
import struct
import sys
import time
from pathlib import Path

import numpy as np
import pyarrow.compute as pc
import rasterio
import rasterio.features
import shapely
import shapely.affinity
from rasterio.transform import Affine
from scipy import ndimage

from projection import EARTH_R, DEG
from sources import dem_tiles_for, overture

ROOT = Path(__file__).resolve().parents[2]
PLACES = ROOT / "src" / "data" / "places.json"
OUT = ROOT / "public" / "world"
REF = Path(__file__).parent / "reference"
FORMAT_VERSION = 2

# Land classes shared with src/world/worldData.ts (keep in sync).
SEA, SAND, GRASS, FOREST, URBAN, ROCK, SCRUB, PARK, LAKE, REEF, LAGOON, PASS = range(12)

LANDCOVER_CLASS = {"forest": FOREST, "mangrove": FOREST, "shrub": SCRUB, "grass": GRASS, "crop": GRASS, "wetland": GRASS,
                   "moss": GRASS, "urban": URBAN, "barren": ROCK, "snow": ROCK}
LANDUSE_URBAN = {"residential", "commercial", "industrial", "retail", "developed", "transportation", "education",
                 "medical", "military", "religious", "construction", "landfill", "pier", "airport"}
LANDUSE_PARK = {"park", "recreation", "golf", "cemetery", "garden", "grass", "protected", "playground", "pitch",
                "sports_centre", "recreation_ground", "village_green", "zoo", "camp_site", "dog_park", "nature_reserve"}
NATURAL_CLASS = {"forest": FOREST, "wood": FOREST, "tree_row": FOREST, "tree": FOREST, "scrub": SCRUB, "shrub": SCRUB,
                 "heath": SCRUB, "shrubbery": SCRUB, "sand": SAND, "beach": SAND, "dune": SAND, "bare_rock": ROCK,
                 "rock": ROCK, "stone": ROCK, "scree": ROCK, "shingle": SAND, "cliff": ROCK, "grass": GRASS,
                 "grassland": GRASS, "meadow": GRASS, "wetland": GRASS}

# Building styles (facades) and roofs, shared with src/islands/buildings.ts.
GLASS_TOWER, SANDSTONE, RES_BLOCK, TERRACE, WAREHOUSE = range(5)
ROOF_FLAT, ROOF_GABLED, ROOF_HIPPED = range(3)

DEFAULTS = {  # lengths in game metres (1:1 except Grande Terre / Viti Levu beyond their port zone), heights in metres
    "simplifyM": 8.0, "verticalExaggeration": 1.0, "terrain": "dem", "dem": "glo30", "beachWidth": 10.0,
    "coastFade": 25.0, "dropWidth": 150.0, "passWidth": 0.0, "lagoonDepth": 5.0, "demOpen": 0, "landCover": False,
    "buildings": False, "treePoints": False, "massingShoreM": 160.0, "maxMassing": 6000, "seaWaterKm2": 0.3,
    "minBuildingAreaM2": 30.0, "heroExclude": [], "chartTolerance": 40.0, "flora": "tropical", "lagoon": "close",
    "hullRatio": 0.25, "reefMaxWidth": 400.0, "colliderTol": 3.0,
    # City core crop: with "core" set, every building (all Overture sources) inside the walkable zone is kept,
    # buildings thin out over coreFadeM beyond it, and urban land further out turns to bush.
    "core": False, "coreFadeM": 400.0, "demSmooth": 0.0, "roads": False,
}

# Road classes shared with src/islands/roads.ts (keep in sync).
ROAD_CLASS = {"motorway": 0, "trunk": 1, "primary": 2, "secondary": 3, "tertiary": 4, "residential": 5, "unclassified": 5,
              "living_street": 5, "unknown": 5, "service": 6, "pedestrian": 7}
ROAD_MAJOR = 4  # classes up to tertiary are kept outside the core


def log(msg: str) -> None:
    print(msg, flush=True)


# ---------------------------------------------------------------------------
# geometry helpers
# ---------------------------------------------------------------------------

def to360(coords: np.ndarray) -> np.ndarray:
    out = coords.copy()
    out[:, 0] = np.mod(out[:, 0], 360.0)
    return out


def bbox_polygon(b: list[float]) -> shapely.Polygon:
    return shapely.box(b[0], b[1], b[2], b[3])


def lonlat_geoms(table, kinds=("Polygon", "MultiPolygon")) -> list:
    geoms = shapely.from_wkb(table["geometry"].to_numpy(zero_copy_only=False))
    out = []
    for g in geoms:
        if g is None or g.is_empty or g.geom_type not in kinds:
            continue
        g = shapely.transform(g, to360)
        out.append(g if g.is_valid else shapely.make_valid(g))
    return out


def polygons_only(g) -> shapely.Geometry:
    if g.is_empty:
        return g
    if g.geom_type in ("Polygon", "MultiPolygon"):
        return g
    parts = [p for p in shapely.get_parts(g) if p.geom_type in ("Polygon", "MultiPolygon")]
    return shapely.union_all(parts) if parts else shapely.Polygon()


class ZoneProj:
    """Island-local projection through the place's exact warp zone (tools/geo/warp.py): metres east/south of
    the anchor → game metres relative to the anchor. 1:1 for most places; a similarity with a 1:1 port zone
    for Grande Terre and Viti Levu. Same interface the bake used before Phase 2."""

    def __init__(self, zone):
        self.z = zone

    def to_metres(self, lon, lat):
        e, n = self.z.to_local(lon, lat)
        return e, -n

    def metres_to_game(self, x, zs):
        gx, gz = self.z.local_to_game(x, -np.asarray(zs, float))
        return gx - self.z.gx, gz - self.z.gz

    def lonlat_to_game(self, lon, lat):
        return self.metres_to_game(*self.to_metres(lon, lat))

    def game_to_lonlat(self, x, z):
        return self.z.game_to_real(np.asarray(x, float) + self.z.gx, np.asarray(z, float) + self.z.gz)

    def local_scale(self, x, zs):
        """Game metres per real metre (geometric mean of radial and tangential scale): sizes heights and buildings."""
        if self.z.port is None:
            return np.full(np.shape(x), self.z.far_scale)
        r = np.maximum(np.hypot(x, zs), 1e-6)
        return np.sqrt(self.z.port.rho(r) / r * self.z.port.d_rho(r))

    def to_dict(self) -> dict:
        z = self.z
        return {"lon0": z.lon0, "lat0": z.lat0, "gx": z.gx, "gz": z.gz, "farScale": z.far_scale,
                "port": None if z.port is None else [z.port.r1, z.port.r2, z.port.r3]}


def warp_zones() -> dict:
    """Zone maps (from places.json) plus their polygons as solved by `npm run geo:layout` (public/world/warp.bin)."""
    from warp import load_zones
    path = OUT / "warp.bin"
    if not path.exists():
        raise SystemExit("public/world/warp.bin missing: run `npm run geo:layout` first")
    b = path.read_bytes()
    n = struct.unpack("<I", b[4:8])[0]
    header = json.loads(b[8:8 + n])
    polys = {zz["id"]: shapely.union_all([shapely.Polygon(np.array(r).reshape(-1, 2)) for r in zz["polygon"]]) for zz in header["zones"]}
    zones = {z.id: z for z in load_zones(json.loads(PLACES.read_text())["places"])}
    for zid, z in zones.items():
        z.polygon = polys[zid]
    return zones


class Place:
    def __init__(self, raw: dict, zone=None):
        self.raw = raw
        self.id: str = raw["id"]
        self.cfg = {**DEFAULTS, **raw["geo"]}
        self.bbox: list[float] = self.cfg["bbox"]
        self.walk: list[float] = raw["walkableZone"]
        self.zone = zone
        self.proj = ZoneProj(zone) if zone is not None else None
        # Zone polygon in island-local game metres: nothing outside it belongs to this place.
        self.zone_poly = None if zone is None else shapely.affinity.translate(zone.polygon, -zone.gx, -zone.gz)

    # lon/lat geometry → metres → simplified → island-local game metres
    def to_game(self, g, simplify_m: float | None = None):
        if g.is_empty:
            return g
        g = shapely.segmentize(g, 0.002)  # keep long edges curved through a port profile
        g = shapely.transform(g, lambda c: np.column_stack(self.proj.to_metres(c[:, 0], c[:, 1])))
        tol = self.cfg["simplifyM"] if simplify_m is None else simplify_m
        if tol > 0:
            g = shapely.simplify(g, tol, preserve_topology=True)
        g = shapely.transform(g, lambda c: np.column_stack(self.proj.metres_to_game(c[:, 0], c[:, 1])))
        return g if g.is_valid else shapely.make_valid(g)


# ---------------------------------------------------------------------------
# DEM
# ---------------------------------------------------------------------------

class Dem:
    def __init__(self, place: Place):
        self.tiles = []
        if place.cfg["terrain"] != "dem":
            return
        for path, _lat, _lon in dem_tiles_for(place.bbox, place.cfg["dem"]):
            with rasterio.open(path) as src:
                data = src.read(1).astype(np.float32)
                tr = src.transform
            data[~np.isfinite(data)] = 0
            n = int(place.cfg["demOpen"])
            if n > 1:
                # Copernicus is a surface model: open (erode then dilate) to strip buildings and canopy.
                data = ndimage.grey_opening(data, size=(n, n))
            if place.cfg["demSmooth"] > 0:
                data = ndimage.gaussian_filter(data, place.cfg["demSmooth"])
            self.tiles.append((data, tr))

    def sample(self, lon360: np.ndarray, lat: np.ndarray) -> np.ndarray:
        out = np.zeros(lon360.shape, dtype=np.float32)
        lon = ((lon360 + 180) % 360) - 180
        for data, tr in self.tiles:
            inv = ~tr
            col, row = inv * (lon, lat)
            col = col - 0.5
            row = row - 0.5
            m = (col >= 0) & (row >= 0) & (col <= data.shape[1] - 1) & (row <= data.shape[0] - 1)
            if m.any():
                out[m] = ndimage.map_coordinates(data, [row[m], col[m]], order=1, mode="nearest")
        return out


# ---------------------------------------------------------------------------
# grids
# ---------------------------------------------------------------------------

def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def value_noise(x: np.ndarray, z: np.ndarray, freq: float, seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    lattice = rng.random((257, 257))
    fx, fz = x * freq, z * freq
    ix, iz = np.floor(fx).astype(int), np.floor(fz).astype(int)
    tx, tz = fx - ix, fz - iz
    tx, tz = tx * tx * (3 - 2 * tx), tz * tz * (3 - 2 * tz)
    l = lambda i, j: lattice[np.mod(i, 256), np.mod(j, 256)]
    a = l(ix, iz) + (l(ix + 1, iz) - l(ix, iz)) * tx
    b = l(ix, iz + 1) + (l(ix + 1, iz + 1) - l(ix, iz + 1)) * tx
    return a + (b - a) * tz


class Grid:
    def __init__(self, x0: float, z0: float, cell: float, w: int, h: int):
        self.x0, self.z0, self.cell, self.w, self.h = x0, z0, cell, w, h
        self.transform = Affine(cell, 0, x0, 0, cell, z0)
        xs = x0 + (np.arange(w) + 0.5) * cell
        zs = z0 + (np.arange(h) + 0.5) * cell
        self.X, self.Z = np.meshgrid(xs, zs)

    @staticmethod
    def covering(bounds, cell: float, pad: float) -> "Grid":
        minx, minz, maxx, maxz = bounds
        minx, minz, maxx, maxz = minx - pad, minz - pad, maxx + pad, maxz + pad
        w = int(math.ceil((maxx - minx) / cell))
        h = int(math.ceil((maxz - minz) / cell))
        return Grid(minx, minz, cell, w, h)

    def raster(self, geoms, value=1, out=None, dtype=np.uint8):
        shapes = [(g, value) for g in geoms if g is not None and not g.is_empty]
        if out is None:
            out = np.zeros((self.h, self.w), dtype=dtype)
        if shapes:
            rasterio.features.rasterize(shapes, out=out, transform=self.transform, all_touched=False)
        return out

    def crop(self, other: "Grid") -> tuple[slice, slice]:
        """Slice of this (padded) grid that corresponds to `other` (same cell size)."""
        c0 = int(round((other.x0 - self.x0) / self.cell))
        r0 = int(round((other.z0 - self.z0) / self.cell))
        return slice(r0, r0 + other.h), slice(c0, c0 + other.w)


def node_grid(x0: float, z0: float, cell: float, n: int) -> Grid:
    """n × n samples exactly at x0 + i·cell (cell centres of a Grid offset by half a cell), so neighbouring
    tiles share their edge samples and meshes meet without seams."""
    return Grid(x0 - cell / 2, z0 - cell / 2, cell, n, n)


class Overview:
    """Whole-place classes at overview resolution, sampled by tiles for things a tile cannot see on its own
    (which water is lagoon or pass, which reef is the wide inner flat)."""

    def __init__(self, grid: Grid, cls: np.ndarray):
        self.grid, self.cls = grid, cls

    def sample(self, X: np.ndarray, Z: np.ndarray) -> np.ndarray:
        g = self.grid
        i = np.clip(np.floor((X - g.x0) / g.cell).astype(int), 0, g.w - 1)
        j = np.clip(np.floor((Z - g.z0) / g.cell).astype(int), 0, g.h - 1)
        return self.cls[j, i]


def bake_grid(place: Place, grid: Grid, layers: dict, dem: Dem, seed: int, overview: Overview | None = None,
              pad_cells: int = 0) -> tuple[np.ndarray, np.ndarray]:
    """Height (game metres) and land class at every sample of `grid`. With `overview`, lagoon/pass/reef-flat
    decisions come from the whole-place overview (a tile cannot close an atoll ring on its own). `pad_cells`
    extra samples on each side give correct distances at the edges; they are cropped from the result."""
    cfg = place.cfg
    if pad_cells:
        grid = Grid(grid.x0 - pad_cells * grid.cell, grid.z0 - pad_cells * grid.cell, grid.cell, grid.w + 2 * pad_cells, grid.h + 2 * pad_cells)
    land = grid.raster(layers["land"])
    reef = grid.raster(layers["reef"]) & (land == 0)
    lake = grid.raster(layers["lakes"]) & land
    cell = grid.cell
    outside = ~shapely.contains_xy(place.zone_poly, grid.X, grid.Z)
    land[outside] = 0
    reef[outside] = 0

    if overview is None:
        # Some OSM reef polygons cover a whole lagoon: keep reef only in a band along the outer edge.
        filled_solid = ndimage.binary_fill_holes((land | reef).astype(bool))
        if layers.get("hull") is not None:
            filled_solid |= grid.raster([layers["hull"]]).astype(bool)
        d_ext = ndimage.distance_transform_edt(filled_solid) * cell
        reef = (reef & ~((reef == 1) & (d_ext > cfg["reefMaxWidth"]))).astype(np.uint8)
        lagoon = np.zeros_like(land, dtype=bool)
        passes = np.zeros_like(land, dtype=bool)
        rad = max(1, int(round(cfg["passWidth"] / cell))) if cfg["passWidth"] > 0 else 0
        if cfg["lagoon"] == "hull" and layers.get("hull") is not None:
            solid = (land | reef).astype(bool)
            inside = grid.raster([layers["hull"]]).astype(bool) & ~outside
            lagoon = inside & ~solid
            if rad:
                yy, xx = np.ogrid[-rad:rad + 1, -rad:rad + 1]
                closed = ndimage.binary_closing(solid, structure=xx * xx + yy * yy <= rad * rad, border_value=0)
                rim = inside & ~ndimage.binary_erosion(inside, iterations=max(1, int(round(cfg["passWidth"] / cell))))
                passes = rim & ~solid & ~closed
                lagoon &= ~passes
        elif rad:
            solid = (land | reef).astype(bool)
            yy, xx = np.ogrid[-rad:rad + 1, -rad:rad + 1]
            closed = ndimage.binary_closing(solid, structure=xx * xx + yy * yy <= rad * rad, iterations=1, border_value=0)
            filled = ndimage.binary_fill_holes(closed)
            lagoon = filled & ~closed
            passes = closed & ~solid & filled
    else:
        ov = overview.sample(grid.X, grid.Z)
        reef = (reef & (ov != LAGOON)).astype(np.uint8)
        lagoon = (ov == LAGOON) & (land == 0) & (reef == 0)
        passes = (ov == PASS) & (land == 0) & (reef == 0)
    d_in = ndimage.distance_transform_edt(land) * cell
    d_out = ndimage.distance_transform_edt(1 - land) * cell

    # --- land height (game metres; heights scale with the local map so shapes keep their slopes)
    lon, lat = place.proj.game_to_lonlat(grid.X, grid.Z)
    mx, mz = place.proj.to_metres(lon, lat)
    local = place.proj.local_scale(mx, mz)
    if cfg["terrain"] == "dem":
        dem_m = np.maximum(dem.sample(lon, lat), 0)
        dem_g = dem_m * local * cfg["verticalExaggeration"]
        base = 0.3 + 0.6 * smoothstep(0, cfg["beachWidth"], d_in)
        h_land = base + np.maximum(0, dem_g - base) * smoothstep(0, cfg["coastFade"], d_in)
        h_land = ndimage.gaussian_filter(h_land, 0.6)
    else:  # atoll / low cay: a beach ridge rising a few metres, with gentle noise
        n = value_noise(grid.X, grid.Z, 0.012, seed)
        h_land = 0.4 + np.minimum(d_in * 0.12, 1.6 + 1.6 * n) * cfg["verticalExaggeration"]
    h_land = np.where(lake == 1, -0.8, h_land)

    # --- sea depth (metres below sea level; only the shallows matter for the water colour)
    noise = value_noise(grid.X, grid.Z, 0.02, seed + 1)
    dep = 0.5 + 11.5 * smoothstep(0, cfg["dropWidth"], d_out)
    dep = np.where(lagoon, np.minimum(dep, cfg["lagoonDepth"] * (0.75 + 0.5 * noise)), dep)
    dep = np.where(passes, np.minimum(dep, 6.5), dep)
    reef_d = ndimage.distance_transform_edt(1 - reef) * cell
    dep = np.where(reef == 1, 0.35 + 0.25 * noise, np.minimum(dep, 0.35 + reef_d * 0.25))
    dep = np.where(outside & (land == 0), np.maximum(dep, 12.0), dep)
    h = np.where(land == 1, h_land, -dep)

    # --- classes
    cls = np.full(land.shape, SEA, dtype=np.uint8)
    cls[land == 1] = GRASS if cfg["landCover"] is False else SCRUB
    for name in ("cover", "natural"):
        for value, geoms in layers[name].items():
            grid.raster(geoms, value, out=cls)
    grid.raster(layers["urban"], URBAN, out=cls)
    grid.raster(layers["park"], PARK, out=cls)
    for value, geoms in layers["natural_top"].items():
        grid.raster(geoms, value, out=cls)
    cls[land == 0] = SEA
    gy, gx = np.gradient(h, cell)
    slope = np.hypot(gx, gy)
    cls[(land == 1) & (slope > 1.1) & (h > 2.0)] = ROCK
    if cfg["flora"] in ("tropical", "atoll"):
        beach = (land == 1) & (d_in < cfg["beachWidth"]) & (h < 3.0) & (cls != URBAN)
        cls[beach] = SAND
    cls[lake == 1] = LAKE
    cls[reef == 1] = REEF
    cls[lagoon & (land == 0) & (reef == 0)] = LAGOON
    cls[passes] = PASS
    if pad_cells:
        p = pad_cells
        h, cls = h[p:-p, p:-p], cls[p:-p, p:-p]
    return h.astype(np.float32), cls


# ---------------------------------------------------------------------------
# buildings and trees
# ---------------------------------------------------------------------------

def building_style(cls: str | None, subtype: str | None, height_m: float) -> int:
    c = (cls or "").lower()
    s = (subtype or "").lower()
    if height_m >= 45 or (c in ("office", "commercial", "hotel") and height_m >= 28):
        return GLASS_TOWER
    if c in ("church", "cathedral", "chapel", "civic", "government", "public", "museum", "train_station", "transportation",
             "courthouse", "townhall", "university") or s in ("civic", "religious"):
        return SANDSTONE
    if c in ("house", "terrace", "detached", "semidetached_house", "bungalow", "cabin", "hut") or (s == "residential" and height_m < 11):
        return TERRACE
    if c in ("apartments", "residential", "dormitory") or s == "residential":
        return RES_BLOCK
    if c in ("warehouse", "industrial", "garage", "garages", "shed", "service", "roof", "shelter", "retail", "storage_tank",
             "boathouse", "hangar", "kiosk", "parking") or s in ("industrial", "outbuilding", "service", "transportation"):
        return WAREHOUSE
    return RES_BLOCK if height_m >= 12 else TERRACE


def default_height(cls: str | None, subtype: str | None) -> float:
    c = (cls or "").lower()
    return {"house": 7, "terrace": 8, "detached": 7, "semidetached_house": 7.5, "apartments": 15, "residential": 9,
            "commercial": 12, "office": 24, "retail": 6, "garage": 3, "garages": 3, "shed": 3, "roof": 4, "shelter": 3.5,
            "service": 4, "church": 15, "warehouse": 8, "industrial": 9, "hotel": 30, "school": 10,
            "university": 14}.get(c, 7.5 if subtype == "residential" else 9)


def bake_buildings(place: Place, coast_m, table) -> dict:
    cfg = place.cfg
    walk = bbox_polygon(place.walk)
    clip = bbox_polygon(place.bbox)
    hero = [(lon, lat, r) for lon, lat, r in cfg["heroExclude"]]
    pts, meta = [], []
    stats = {"full": 0, "massing": 0, "skipped": 0}
    core = cfg["core"]
    core_m = shapely.transform(walk, lambda cc: np.column_stack(place.proj.to_metres(cc[:, 0], cc[:, 1]))) if core else None
    geoms = shapely.from_wkb(table["geometry"].to_numpy(zero_copy_only=False))
    cols = {k: table[k].to_pylist() for k in ("height", "num_floors", "class", "subtype", "roof_shape", "sources", "is_underground")}
    for i, g in enumerate(geoms):
        src = cols["sources"][i]
        if not src or (not core and src[0]["dataset"] != "OpenStreetMap") or cols["is_underground"][i]:
            stats["skipped"] += 1
            continue
        if g is None or g.is_empty:
            continue
        g = shapely.transform(g, to360)
        if g.geom_type == "MultiPolygon":
            g = max(shapely.get_parts(g), key=lambda p: p.area)
        if g.geom_type != "Polygon" or not clip.contains(g.centroid):
            continue
        c = g.centroid
        if any(math.hypot((c.x - lon) * DEG * math.cos(lat * DEG) * EARTH_R, (c.y - lat) * DEG * EARTH_R) < r for lon, lat, r in hero):
            continue
        poly_m = shapely.transform(shapely.Polygon(g.exterior), lambda cc: np.column_stack(place.proj.to_metres(cc[:, 0], cc[:, 1])))
        if poly_m.area < cfg["minBuildingAreaM2"]:
            continue
        full = walk.contains(c)
        if core and not full:
            # Thin out with distance beyond the core (a stable per-building hash, not a random draw).
            d = core_m.distance(poly_m.centroid)
            if d > cfg["coreFadeM"] or ((i * 2654435761) % 1000) / 1000 < d / cfg["coreFadeM"]:
                stats["skipped"] += 1
                continue
        elif not full:
            if coast_m.distance(poly_m.centroid) > cfg["massingShoreM"]:
                stats["skipped"] += 1
                continue
        hm = cols["height"][i] or ((cols["num_floors"][i] or 0) * 3.2) or default_height(cols["class"][i], cols["subtype"][i])
        style = building_style(cols["class"][i], cols["subtype"][i], hm)
        rect = poly_m.minimum_rotated_rectangle
        rectangular = poly_m.area / max(rect.area, 1e-6) > 0.82
        roof = ROOF_FLAT
        shape = (cols["roof_shape"][i] or "").lower()
        if style in (TERRACE, SANDSTONE) and hm < 25 and rectangular:
            roof = ROOF_HIPPED if shape in ("hipped", "pyramidal") or (style == TERRACE and (i % 3 == 0)) else ROOF_GABLED
        if (not full and not core) or roof != ROOF_FLAT:
            poly_m = rect
        else:
            poly_m = shapely.simplify(poly_m, 0.8, preserve_topology=True)
            if poly_m.geom_type != "Polygon" or len(poly_m.exterior.coords) > 25:
                poly_m = shapely.convex_hull(poly_m) if len(poly_m.exterior.coords) <= 60 else rect
        ring = np.asarray(poly_m.exterior.coords)[:-1]
        if len(ring) < 3:
            continue
        gx, gz = place.proj.metres_to_game(ring[:, 0], ring[:, 1])
        cx, cz = poly_m.centroid.x, poly_m.centroid.y
        hg = hm * float(place.proj.local_scale(np.array(cx), np.array(cz)))
        pts.append(np.column_stack([gx, gz]))
        meta.append((len(ring), min(65535, int(round(hg * 20))), style, roof, 1 if (full or core) else 0))
        stats["full" if full else "massing"] += 1
    # Keep the massing buildings nearest the anchor if over budget.
    full_idx = [i for i, m in enumerate(meta) if m[4] == 1]
    mass_idx = [i for i, m in enumerate(meta) if m[4] == 0]
    if len(mass_idx) > cfg["maxMassing"]:
        mass_idx.sort(key=lambda i: float(np.hypot(*pts[i].mean(axis=0))))
        stats["skipped"] += len(mass_idx) - cfg["maxMassing"]
        mass_idx = mass_idx[: cfg["maxMassing"]]
        stats["massing"] = len(mass_idx)
    keep = full_idx + mass_idx
    return {"pts": [pts[i] for i in keep], "meta": [meta[i] for i in keep], "stats": stats}


def _road_spans(flags, length: float) -> list[tuple[float, float]]:
    """Parts of a segment (fractions 0–1) that are neither bridge nor tunnel: those are not draped on the ground."""
    cut = []
    for f in flags or []:
        if {"is_bridge", "is_tunnel"} & set(f.get("values") or []):
            b = f.get("between")
            cut.append((b[0], b[1]) if b else (0.0, 1.0))
    spans, t = [], 0.0
    for a, b in sorted(cut):
        if a > t:
            spans.append((t, a))
        t = max(t, b)
    if t < 1.0:
        spans.append((t, 1.0))
    return [(a, b) for a, b in spans if (b - a) * length > 4]


def bake_roads(place: Place, land_ll) -> list[tuple[np.ndarray, int]]:
    """Road centrelines on land, in island-local game metres, cut into pieces of at most ~240 m.
    Minor roads only in the core (and its fade band); bridges and tunnels are left out."""
    import shapely.ops
    cfg = place.cfg
    t = overture(place.id, "transportation", "segment", place.bbox, ["subtype", "class", "road_flags", "geometry"],
                 pc.field("subtype") == "road", ".roads")
    keep = shapely.buffer(bbox_polygon(place.walk), cfg["coreFadeM"] / (DEG * EARTH_R), join_style="mitre")
    land = shapely.prepare(land_ll) or land_ll
    out = []
    geoms = shapely.from_wkb(t["geometry"].to_numpy(zero_copy_only=False))
    for cl, flags, g in zip(t["class"].to_pylist(), t["road_flags"].to_pylist(), geoms):
        code = ROAD_CLASS.get(cl or "")
        if code is None or g is None or g.geom_type != "LineString":
            continue
        g = shapely.transform(g, to360)
        if code > ROAD_MAJOR and not shapely.intersects(keep, g):
            continue
        for a, b in _road_spans(flags, g.length * DEG * EARTH_R):
            piece = shapely.ops.substring(g, a, b, normalized=True)
            piece = shapely.intersection(piece, land_ll)
            if code > ROAD_MAJOR:
                piece = shapely.intersection(piece, keep)
            for part in shapely.get_parts(piece):
                if part.geom_type != "LineString" or part.is_empty:
                    continue
                gpart = place.to_game(part, 0.6)
                for line in shapely.get_parts(gpart):
                    if line.geom_type != "LineString" or line.length < 3:
                        continue
                    n = max(1, int(math.ceil(line.length / 240)))
                    for k in range(n):
                        sub = shapely.ops.substring(line, k / n, (k + 1) / n, normalized=True)
                        c = np.asarray(sub.coords)
                        if len(c) >= 2:
                            out.append((c, code))
    return out


# ---------------------------------------------------------------------------
# binary container
# ---------------------------------------------------------------------------

class Writer:
    """PPW1: 'PPW1' | u32 header length | JSON header | padding | aligned typed arrays."""

    def __init__(self):
        self.blobs: list[bytes] = []
        self.offset = 0
        self.layers: dict = {}

    def add(self, name: str, arr: np.ndarray, **info):
        b = np.ascontiguousarray(arr).tobytes()
        pad = (-self.offset) % 8
        if pad:
            self.blobs.append(b"\0" * pad)
            self.offset += pad
        self.layers[name] = {"offset": self.offset, "bytes": len(b), "dtype": str(arr.dtype), "count": int(arr.size), **info}
        self.blobs.append(b)
        self.offset += len(b)

    def rings(self, name: str, geoms, dtype=np.float32):
        counts, coords = [], []
        for g in geoms:
            for poly in shapely.get_parts(g):
                if poly.geom_type != "Polygon" or poly.is_empty:
                    continue
                for ring in [poly.exterior]:
                    c = np.asarray(ring.coords)[:-1]
                    if len(c) >= 3:
                        counts.append(len(c))
                        coords.append(c)
        self.add(name + ".counts", np.array(counts, dtype=np.uint32))
        self.add(name + ".coords", (np.concatenate(coords) if coords else np.zeros((0, 2))).astype(dtype))
        return sum(counts)

    def write(self, path: Path, meta: dict):
        header = json.dumps({"format": FORMAT_VERSION, **meta, "layers": self.layers}, separators=(",", ":")).encode()
        head = b"PPW1" + struct.pack("<I", len(header)) + header
        head += b"\0" * ((-len(head)) % 8)
        data = head + b"".join(self.blobs)
        if path is not None:
            path.write_bytes(data)
        return data


# ---------------------------------------------------------------------------
# per place
# ---------------------------------------------------------------------------

def collect_layers(place: Place):
    cfg, b, pid = place.cfg, place.bbox, place.id
    raw_lat = place.raw["lat"]
    clip = bbox_polygon(b)
    for ex in cfg.get("exclude", []):  # other islands inside the box that are not this place (e.g. Loyalty Islands)
        clip = shapely.difference(clip, bbox_polygon(ex["bbox"]))
    not_tree = pc.field("class") != "tree"
    land_t = overture(pid, "base", "land", b, ["subtype", "class", "geometry"], None if cfg["treePoints"] else not_tree)
    sub, cl = land_t["subtype"].to_pylist(), land_t["class"].to_pylist()
    geoms = shapely.from_wkb(land_t["geometry"].to_numpy(zero_copy_only=False))

    def pick(pred, kinds=("Polygon", "MultiPolygon")):
        out = []
        for s, c, g in zip(sub, cl, geoms):
            if g is not None and g.geom_type in kinds and pred(s, c):
                g = shapely.transform(g, to360)
                g = g if g.is_valid else shapely.make_valid(g)
                g = polygons_only(shapely.intersection(g, clip))
                if not g.is_empty:
                    out.append(g)
        return out

    land_ll = shapely.union_all(pick(lambda s, c: s == "land"))
    reef_ll = shapely.union_all(pick(lambda s, c: s == "reef"))
    reef_ll = polygons_only(shapely.difference(reef_ll, land_ll))
    natural: dict[int, list] = {}
    natural_top: dict[int, list] = {}
    for s, c, g in zip(sub, cl, geoms):
        code = NATURAL_CLASS.get(c or "")
        if code is None or s in ("land", "reef") or g is None or g.geom_type not in ("Polygon", "MultiPolygon"):
            continue
        g = polygons_only(shapely.intersection(shapely.make_valid(shapely.transform(g, to360)), clip))
        if g.is_empty:
            continue
        (natural_top if code in (SAND, ROCK) else natural).setdefault(code, []).append(g)
    trees_ll = []
    if cfg["treePoints"]:
        for s, c, g in zip(sub, cl, geoms):
            if c == "tree" and g is not None and g.geom_type == "Point":
                p = shapely.transform(g, to360)
                if clip.contains(p):
                    trees_ll.append(p)

    lu = overture(pid, "base", "land_use", b, ["subtype", "class", "geometry"])
    urban, park = [], []
    for s, c, g in zip(lu["subtype"].to_pylist(), lu["class"].to_pylist(), shapely.from_wkb(lu["geometry"].to_numpy(zero_copy_only=False))):
        if g is None or g.geom_type not in ("Polygon", "MultiPolygon"):
            continue
        tgt = park if (s in LANDUSE_PARK or c in LANDUSE_PARK) else urban if (s in LANDUSE_URBAN or c in LANDUSE_URBAN) else None
        if tgt is not None:
            g = polygons_only(shapely.intersection(shapely.make_valid(shapely.transform(g, to360)), clip))
            if not g.is_empty:
                tgt.append(g)

    if cfg["core"]:
        # Outside the city core the suburbs give way to bush.
        f = cfg["coreFadeM"] / (DEG * EARTH_R)
        keep = shapely.buffer(bbox_polygon(place.walk), f, join_style="mitre")
        bush = [polygons_only(shapely.difference(g, keep)) for g in urban]
        urban = [x for x in (polygons_only(shapely.intersection(g, keep)) for g in urban) if not x.is_empty]
        natural.setdefault(SCRUB, []).extend(x for x in bush if not x.is_empty)

    wt = overture(pid, "base", "water", b, ["subtype", "class", "geometry"])
    lakes, ocean = [], []
    for s, c, g in zip(wt["subtype"].to_pylist(), wt["class"].to_pylist(), shapely.from_wkb(wt["geometry"].to_numpy(zero_copy_only=False))):
        if g is None or g.geom_type not in ("Polygon", "MultiPolygon"):
            continue
        g = polygons_only(shapely.intersection(shapely.make_valid(shapely.transform(g, to360)), clip))
        if g.is_empty:
            continue
        km2 = g.area * (DEG * EARTH_R / 1000) ** 2 * math.cos(raw_lat * DEG)
        # Harbours, lagoons and estuaries are often natural=water inside the OSM coastline: big ones are sea.
        if s == "ocean" or (s in ("water", "lagoon", "river", "bay") and km2 >= cfg["seaWaterKm2"]):
            ocean.append(g)
        elif s in ("lake", "pond", "reservoir", "water", "lagoon"):
            lakes.append(g)
    # Overture land tiles can include harbours that its ocean polygons cover (e.g. Port Jackson): sea wins.
    if ocean:
        land_ll = polygons_only(shapely.difference(land_ll, shapely.union_all(ocean)))
        reef_ll = polygons_only(shapely.difference(reef_ll, land_ll))

    cover: dict[int, list] = {}
    if cfg["landCover"]:
        lc = overture(pid, "base", "land_cover", b, ["subtype", "geometry"])
        for s, g in zip(lc["subtype"].to_pylist(), shapely.from_wkb(lc["geometry"].to_numpy(zero_copy_only=False))):
            code = LANDCOVER_CLASS.get(s or "")
            if code is not None and g is not None and g.geom_type in ("Polygon", "MultiPolygon"):
                g = polygons_only(shapely.intersection(shapely.make_valid(shapely.transform(g, to360)), clip))
                if not g.is_empty:
                    cover.setdefault(code, []).append(g)
    return land_ll, reef_ll, natural, natural_top, urban, park, lakes, cover, trees_ll


# ---------------------------------------------------------------------------
# tile pyramid
# ---------------------------------------------------------------------------

N_NODES = 129                       # samples per tile side (128 cells): one mesh vertex per sample at LOD0
LEVELS = {"L1": (2048.0, 16.0),     # every tile with land, reef or shallows: 2 km at 16 m
          "L0": (512.0, 4.0)}       # walkable zone only: 512 m at 4 m
HEIGHT_Q = 0.05                     # metres per int16 step


def clip_layers(layers: dict, box) -> dict:
    """Layers cut to a tile's padded box (rasterising a whole island per tile would be far too slow)."""
    cut = lambda g: polygons_only(shapely.intersection(g, box)) if g is not None and not g.is_empty else g
    out = {}
    for k, v in layers.items():
        if v is None:
            out[k] = None
        elif isinstance(v, dict):
            out[k] = {c: [x for x in (cut(g) for g in gs) if not x.is_empty] for c, gs in v.items()}
        elif isinstance(v, list):
            out[k] = [x for x in (cut(g) for g in v) if not x.is_empty]
        else:
            out[k] = cut(v)
    return out


def grid_arrays(w: Writer, prefix: str, grid: Grid, h: np.ndarray, cls: np.ndarray):
    """Heights as int16 steps, delta-encoded along x (rows compress far better), plus classes."""
    hq = np.clip(np.round(h / HEIGHT_Q), -32768, 32767).astype(np.int32)
    d = np.concatenate([hq[:, :1], np.diff(hq, axis=1)], axis=1)
    info = {"x0": grid.x0 + grid.cell / 2, "z0": grid.z0 + grid.cell / 2, "cell": grid.cell, "w": grid.w, "h": grid.h}
    w.add(prefix + "height", np.clip(d, -32768, 32767).astype(np.int16), quantum=HEIGHT_Q, encoding="deltaX", **info)
    w.add(prefix + "class", cls.astype(np.uint8), **info)


def write_ppz(path: Path, w: Writer, meta: dict) -> int:
    """PPW1 file, gzip-compressed (served as an opaque .ppz and inflated with DecompressionStream)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    raw = w.write(None, meta)
    data = gzip.compress(raw, 9, mtime=0)
    path.write_bytes(data)
    return len(data)


def tile_range(bounds, size: float):
    i0, j0 = math.floor(bounds[0] / size), math.floor(bounds[1] / size)
    i1, j1 = math.floor(bounds[2] / size), math.floor(bounds[3] / size)
    return [(i, j) for j in range(j0, j1 + 1) for i in range(i0, i1 + 1)]


def process(raw: dict, zone) -> dict:
    place = Place(raw, zone)
    cfg, proj = place.cfg, place.proj
    t0 = time.time()
    seed = sum(ord(c) * 31 ** k for k, c in enumerate(place.id)) % 997
    land_ll, reef_ll, natural, natural_top, urban, park, lakes, cover, trees_ll = collect_layers(place)
    if land_ll.is_empty:
        raise SystemExit(f"[{place.id}] no land found in bbox {place.bbox}")
    zp = place.zone_poly
    inz = lambda g: polygons_only(shapely.intersection(g, zp)) if not g.is_empty else g
    land_g = inz(place.to_game(land_ll))
    reef_g = inz(polygons_only(shapely.difference(place.to_game(reef_ll), land_g)))
    gg = lambda lst: [x for x in (inz(place.to_game(g)) for g in lst) if not x.is_empty]
    hull = None
    if cfg["lagoon"] == "hull":
        pts = shapely.MultiPoint(shapely.get_coordinates(shapely.union_all([land_g, reef_g])))
        hull = inz(shapely.concave_hull(pts, ratio=cfg["hullRatio"]))
    layers = {
        "hull": hull, "land": [land_g], "reef": [reef_g], "lakes": gg(lakes), "urban": gg(urban), "park": gg(park),
        "cover": {k: gg(v) for k, v in cover.items()}, "natural": {k: gg(v) for k, v in natural.items()},
        "natural_top": {k: gg(v) for k, v in natural_top.items()},
    }
    dem = Dem(place)
    t1 = LEVELS["L1"][0]

    # --- overview: the whole zone, aligned with the L1 tile lattice
    zb = zp.bounds
    extent = max(zb[2] - zb[0], zb[3] - zb[1])
    oc = 64.0 if extent < 60000 else 128.0
    ox0, oz0 = math.floor(zb[0] / t1) * t1, math.floor(zb[1] / t1) * t1
    ow, oh = int(math.ceil((zb[2] - ox0) / oc)) + 1, int(math.ceil((zb[3] - oz0) / oc)) + 1
    og = Grid(ox0 - oc / 2, oz0 - oc / 2, oc, ow, oh)
    h_o, c_o = bake_grid(place, og, layers, dem, seed)
    overview = Overview(og, c_o)
    log(f"[{place.id}] overview {ow}x{oh} @ {oc:.0f} m ({time.time() - t0:.0f}s)")

    # --- buildings and trees (island-local game metres), assigned to L1 tiles by centroid
    stats: dict = {}
    bpts, bmeta = [], []
    if cfg["buildings"]:
        bt = overture(place.id, "buildings", "building", place.bbox,
                      ["height", "num_floors", "class", "subtype", "roof_shape", "sources", "is_underground", "geometry"])
        coast_m = shapely.transform(land_ll.boundary, lambda c: np.column_stack(proj.to_metres(c[:, 0], c[:, 1])))
        bd = bake_buildings(place, coast_m, bt)
        keep = [k for k, pt in enumerate(bd["pts"]) if zp.contains(shapely.Point(*pt.mean(axis=0)))]
        bpts, bmeta = [bd["pts"][k] for k in keep], [bd["meta"][k] for k in keep]
        stats["buildings"] = {**bd["stats"], "kept": len(keep)}
    tpts = np.zeros((0, 2))
    if trees_ll:
        tx, tz = proj.lonlat_to_game(np.array([p.x for p in trees_ll]), np.array([p.y for p in trees_ll]))
        tpts = np.column_stack([tx, tz])
        stats["trees"] = len(tpts)
    bcent = np.array([p.mean(axis=0) for p in bpts]) if bpts else np.zeros((0, 2))
    roads = bake_roads(place, land_ll) if cfg["roads"] else []
    if roads:
        stats["roads"] = {"pieces": len(roads), "km": round(sum(float(np.sum(np.hypot(*np.diff(c, axis=0).T))) for c, _ in roads) / 1000, 1)}
    rcent = np.array([c[len(c) // 2] for c, _ in roads]) if roads else np.zeros((0, 2))

    # --- tiles
    pdir = OUT / place.id
    if pdir.exists():
        for f in pdir.rglob("*.ppz"):
            f.unlink()
    shallow = shapely.buffer(shapely.union_all([land_g, reef_g] + ([hull] if hull is not None else [])), cfg["dropWidth"])
    walk_g = inz(place.to_game(bbox_polygon(place.walk), 0))
    index: dict = {}
    sizes: dict = {}
    for level, (size, cell) in LEVELS.items():
        area = shallow if level == "L1" else shapely.intersection(shallow, walk_g)
        if area.is_empty:
            index[level] = {"size": size, "cell": cell, "n": N_NODES, "tiles": []}
            continue
        prepared = shapely.prepare(area) or area
        pad_cells = int(min(40, math.ceil((cfg["dropWidth"] + 2 * cell) / cell)))
        tiles, total = [], 0
        for i, j in tile_range(area.bounds, size):
            box = shapely.box(i * size, j * size, (i + 1) * size, (j + 1) * size)
            if not shapely.intersects(area, box):
                continue
            grid = node_grid(i * size, j * size, cell, N_NODES)
            sub = clip_layers(layers, shapely.buffer(box, (pad_cells + 2) * cell, join_style="mitre"))
            h, cls = bake_grid(place, grid, sub, dem, seed, overview, pad_cells)
            w = Writer()
            grid_arrays(w, "", grid, h, cls)
            meta = {"id": place.id, "level": level, "i": i, "j": j}
            if level == "L1":
                cx, cz = (i + 0.5) * size, (j + 0.5) * size
                if len(bcent):
                    sel = np.flatnonzero((np.floor(bcent[:, 0] / size) == i) & (np.floor(bcent[:, 1] / size) == j))
                    if len(sel):
                        w.add("buildings.meta", np.array([bmeta[k] for k in sel], dtype=np.uint16))
                        rel = np.concatenate([bpts[k] for k in sel]) - [cx, cz]
                        w.add("buildings.coords", np.clip(np.round(rel / 0.05), -32768, 32767).astype(np.int16), quantum=0.05)
                if len(rcent):
                    sel = np.flatnonzero((np.floor(rcent[:, 0] / size) == i) & (np.floor(rcent[:, 1] / size) == j))
                    if len(sel):
                        w.add("roads.meta", np.array([(len(roads[k][0]), roads[k][1]) for k in sel], dtype=np.uint16))
                        rel = np.concatenate([roads[k][0] for k in sel]) - [cx, cz]
                        w.add("roads.coords", np.clip(np.round(rel / 0.05), -32768, 32767).astype(np.int16), quantum=0.05)
                if len(tpts):
                    sel = (np.floor(tpts[:, 0] / size) == i) & (np.floor(tpts[:, 1] / size) == j)
                    if sel.any():
                        w.add("trees.coords", np.clip(np.round((tpts[sel] - [cx, cz]) / 0.05), -32768, 32767).astype(np.int16), quantum=0.05)
            n = write_ppz(pdir / level / f"{i}_{j}.ppz", w, meta)
            tiles.append([i, j, n])
            total += n
        index[level] = {"size": size, "cell": cell, "n": N_NODES, "tiles": tiles}
        sizes[level] = (len(tiles), total)
        log(f"[{place.id}] {level}: {len(tiles)} tiles, {total / 1e6:.2f} MB ({time.time() - t0:.0f}s)")

    # --- base file: overview, coast and reef outlines (colliders, chart), tile index
    w = Writer()
    grid_arrays(w, "overview.", og, h_o, c_o)
    coll_tol = cfg["colliderTol"]
    n_coast = w.rings("coast", [shapely.simplify(land_g, coll_tol)])
    n_reef = w.rings("reef", [shapely.simplify(reef_g, coll_tol)])
    dock = cfg.get("dock")
    dock_g = None
    if dock:
        dx, dz = proj.lonlat_to_game(np.array([dock[0]]), np.array([dock[1]]))
        dock_g = [round(float(dx[0]), 2), round(float(dz[0]), 2)]
    content = shapely.union_all([land_g, reef_g])
    wb = walk_g.bounds if not walk_g.is_empty else None
    meta = {
        "id": place.id, "zone": proj.to_dict(), "flora": cfg["flora"], "bbox": place.bbox,
        "walkableZone": place.walk, "walkBounds": None if wb is None else [round(v, 1) for v in wb],
        "bounds": [round(v, 1) for v in content.bounds], "dock": dock_g, "tiles": index,
        "stats": {"coastPoints": n_coast, "reefPoints": n_reef, **stats},
    }
    base_bytes = write_ppz(pdir / "base.ppz", w, meta)

    # Near-raw outline for geocheck (independent of the simplify tolerance used in game).
    ref_tol = min(2.0, cfg["simplifyM"] / 4)
    REF.mkdir(parents=True, exist_ok=True)
    ref = {"id": place.id, "land": rings_list(inz(place.to_game(land_ll, ref_tol)), 1),
           "reef": rings_list(inz(place.to_game(reef_ll, ref_tol)), 1)}
    (REF / f"{place.id}.json").write_text(json.dumps(ref, separators=(",", ":")))

    lb = land_ll.bounds
    real_w = (lb[2] - lb[0]) * DEG * math.cos(raw["lat"] * DEG) * EARTH_R / 1000
    real_h = (lb[3] - lb[1]) * DEG * EARTH_R / 1000
    gb = land_g.bounds
    log(f"[{place.id}] base {base_bytes / 1024:.0f} KB, {n_coast} coast pts, {n_reef} reef pts, {stats} ({time.time() - t0:.0f}s)")
    tol = cfg["chartTolerance"]
    world = lambda g: shapely.affinity.translate(g, zone.gx, zone.gz)
    small = lambda g: shapely.union_all([q for q in shapely.get_parts(shapely.simplify(g, tol)) if q.area > tol * tol * 8] or [shapely.Polygon()])
    return {
        "id": place.id, "place": raw,
        "chart": {"coast": rings_list(world(small(land_g)), 0), "reef": rings_list(world(small(reef_g)), 0)},
        "report": {"real_km": (real_w, real_h), "game_km": ((gb[2] - gb[0]) / 1000, (gb[3] - gb[1]) / 1000), "base": base_bytes,
                   "levels": sizes, "radius": float(max(abs(v) for v in content.bounds)), "overview": (ow, oh, oc)},
    }


def rings_list(g, ndigits: int) -> list:
    out = []
    for poly in shapely.get_parts(g):
        if poly.geom_type != "Polygon" or poly.is_empty:
            continue
        c = np.round(np.asarray(poly.exterior.coords)[:-1], ndigits)
        if len(c) >= 3:
            out.append([float(v) if ndigits else int(v) for v in c.flatten()])
    return out


def main(argv: list[str]) -> int:
    data = json.loads(PLACES.read_text())
    places = [p for p in data["places"] if "geo" in p]
    selected = set(argv) if argv else {p["id"] for p in places}
    zones = warp_zones()
    results = [process(p, zones[p["id"]]) for p in places if p["id"] in selected]
    if selected != {p["id"] for p in places}:
        log("(partial build: chart.json keeps the existing entries of the other places)")

    chart_path = OUT / "chart.json"
    chart = json.loads(chart_path.read_text()) if chart_path.exists() else {"places": {}}
    if chart.get("format") != FORMAT_VERSION:
        chart = {"places": {}}
    for r in results:
        chart["places"][r["id"]] = {**r["chart"], "radius": round(r["report"]["radius"])}
    chart["format"] = FORMAT_VERSION
    chart_path.write_text(json.dumps(chart, separators=(",", ":")))
    for old in OUT.glob("*.bin"):
        if old.name != "warp.bin":
            old.unlink()  # Phase 1 single-file islands

    lines = ["# Geodata report", "", "Generated by tools/geo/build.py (Phase 2 tile pyramid, game metres; see LAYOUT.md for the world layout).", "",
             "| Place | Real land extent (km) | Game land extent (km) | Overview | L1 tiles (2 km @ 16 m) | L0 tiles (512 m @ 4 m) | Base |",
             "|---|---|---|---|---|---|---|"]
    for r in results:
        rw, rh = r["report"]["real_km"]
        gw, gh = r["report"]["game_km"]
        ow, oh, oc = r["report"]["overview"]
        lv = r["report"]["levels"]
        f = lambda k: f"{lv[k][0]} · {lv[k][1] / 1e6:.1f} MB" if k in lv else "—"
        lines.append(f"| {r['id']} | {rw:.1f} × {rh:.1f} | {gw:.1f} × {gh:.1f} | {ow}×{oh} @ {oc:.0f} m | {f('L1')} | {f('L0')} | {r['report']['base'] / 1024:.0f} KB |")
    (Path(__file__).parent / "REPORT.md").write_text("\n".join(lines) + "\n")
    log("\n".join(lines))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
