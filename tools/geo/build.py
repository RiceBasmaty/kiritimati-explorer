"""
Pacific Passage offline geodata pipeline.

    npm run geo:build              # all places with a `geo` block
    npm run geo:build -- au nf     # selected places

For each place in src/data/places.json that has `islandScale`,
`walkableZone` and a `geo` block:

  fetch (cached) → clip to bbox → simplify (metres) → project + lens
  → rasterise coarse + fine grids (height, land class) → buildings / trees
  → write public/world/<id>.bin

Then: public/world/chart.json (coastlines for the navigation chart),
tools/geo/reference/<id>.json (near-raw outlines for `npm run geocheck`),
an overlap check at the approved world positions, and a real-vs-game size
report (tools/geo/REPORT.md). Exit code 1 if validation fails.
"""
from __future__ import annotations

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

from projection import EARTH_R, DEG, Projection
from sources import dem_tiles_for, overture

ROOT = Path(__file__).resolve().parents[2]
PLACES = ROOT / "src" / "data" / "places.json"
OUT = ROOT / "public" / "world"
REF = Path(__file__).parent / "reference"
FORMAT_VERSION = 1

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

DEFAULTS = {
    "simplifyM": 8.0, "maxRadius": 1e9, "verticalExaggeration": 1.0, "terrain": "dem", "dem": "glo30",
    "beachWidth": 3.0, "coastFade": 2.0, "dropWidth": 25.0, "passWidth": 0.0, "lagoonDepth": 3.0,
    "coarseCell": 0.0, "fineCell": 1.5, "demOpen": 0, "landCover": False, "buildings": False, "treePoints": False,
    "massingShoreM": 160.0, "maxMassing": 6000, "seaWaterKm2": 0.3, "minBuildingAreaM2": 30.0, "heroExclude": [], "chartTolerance": 0.8, "flora": "tropical", "lagoon": "close", "hullRatio": 0.25, "reefMaxWidth": 25.0,
}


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


class Place:
    def __init__(self, raw: dict):
        self.raw = raw
        self.id: str = raw["id"]
        self.cfg = {**DEFAULTS, **raw["geo"]}
        self.bbox: list[float] = self.cfg["bbox"]
        self.walk: list[float] = raw["walkableZone"]
        lon0, lat0 = raw["lon360"], raw["lat"]
        tmp = Projection.create(lon0, lat0, raw["islandScale"], 1, 2, 1e9)
        corners = lambda b: (np.array([b[0], b[2], b[0], b[2]]), np.array([b[1], b[1], b[3], b[3]]))
        r0 = float(np.max(np.hypot(*tmp.to_metres(*corners(self.walk)))))
        rext = float(np.max(np.hypot(*tmp.to_metres(*corners(self.bbox)))))
        self.proj = Projection.create(lon0, lat0, raw["islandScale"], r0, rext, self.cfg["maxRadius"])

    # lon/lat geometry → metres → simplified → game-local
    def to_game(self, g, simplify_m: float | None = None):
        if g.is_empty:
            return g
        g = shapely.segmentize(g, 0.002)  # keep long edges curved through the lens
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


def bake_grid(place: Place, grid: Grid, layers: dict, dem: Dem, seed: int) -> tuple[np.ndarray, np.ndarray]:
    cfg = place.cfg
    land = grid.raster(layers["land"])
    reef = grid.raster(layers["reef"]) & (land == 0)
    lake = grid.raster(layers["lakes"]) & land
    cell = grid.cell

    # Some OSM reef polygons cover a whole lagoon: keep reef only in a band along the outer edge.
    filled_solid = ndimage.binary_fill_holes((land | reef).astype(bool))
    if layers.get("hull") is not None:
        filled_solid |= grid.raster([layers["hull"]]).astype(bool)
    d_ext = ndimage.distance_transform_edt(filled_solid) * cell
    wide_reef = (reef == 1) & (d_ext > cfg["reefMaxWidth"])
    reef = (reef & ~wide_reef).astype(np.uint8)
    d_in = ndimage.distance_transform_edt(land) * cell
    d_out = ndimage.distance_transform_edt(1 - land) * cell
    lagoon = np.zeros_like(land, dtype=bool)
    passes = np.zeros_like(land, dtype=bool)
    if cfg["lagoon"] == "hull" and layers.get("hull") is not None:
        solid = (land | reef).astype(bool)
        inside = grid.raster([layers["hull"]]).astype(bool)
        solid = (land | reef).astype(bool)
        lagoon = inside & ~solid
        rad = max(1, int(round(cfg["passWidth"] / cell)))
        yy, xx = np.ogrid[-rad:rad + 1, -rad:rad + 1]
        closed = ndimage.binary_closing(solid, structure=xx * xx + yy * yy <= rad * rad, border_value=0)
        rim = inside & ~ndimage.binary_erosion(inside, iterations=max(1, int(round(4 / cell))))
        passes = rim & ~solid & ~closed
        lagoon &= ~passes
    elif cfg["passWidth"] > 0:
        solid = (land | reef).astype(bool)
        rad = max(1, int(round(cfg["passWidth"] / cell)))
        yy, xx = np.ogrid[-rad:rad + 1, -rad:rad + 1]
        disk = xx * xx + yy * yy <= rad * rad
        closed = ndimage.binary_closing(solid, structure=disk, iterations=1, border_value=0)
        filled = ndimage.binary_fill_holes(closed)
        lagoon = filled & ~closed
        passes = closed & ~solid & filled

    # --- land height (game units)
    lon, lat = place.proj.game_to_lonlat(grid.X, grid.Z)
    mx, mz = place.proj.to_metres(lon, lat)
    local = place.proj.local_scale(mx, mz)
    if cfg["terrain"] == "dem":
        dem_m = np.maximum(dem.sample(lon, lat), 0)
        dem_g = dem_m * local * cfg["verticalExaggeration"]
        base = 0.3 + 0.6 * smoothstep(0, cfg["beachWidth"], d_in)
        h_land = base + np.maximum(0, dem_g - base) * smoothstep(0, cfg["coastFade"], d_in)
        h_land = ndimage.gaussian_filter(h_land, 0.6)
    else:  # atoll / low cay profile
        n = value_noise(grid.X, grid.Z, 0.05, seed)
        h_land = 0.3 + np.minimum(d_in * 0.16, 1.4 + 0.8 * n) * cfg["verticalExaggeration"]
    h_land = np.where(lake == 1, -0.8, h_land)

    # --- sea depth
    noise = value_noise(grid.X, grid.Z, 0.08, seed + 1)
    dep = 0.5 + 11.5 * smoothstep(0, cfg["dropWidth"], d_out)
    dep = np.where(lagoon, np.minimum(dep, cfg["lagoonDepth"] * (0.75 + 0.5 * noise)), dep)
    dep = np.where(passes, np.minimum(dep, 6.5), dep)
    reef_d = ndimage.distance_transform_edt(1 - reef) * cell
    dep = np.where(reef == 1, 0.35 + 0.25 * noise, np.minimum(dep, 0.35 + reef_d * 0.9))
    h = np.where(land == 1, h_land, -dep)

    # --- classes
    cls = np.full(land.shape, SEA, dtype=np.uint8)
    cls[land == 1] = GRASS if cfg["landCover"] is False else SCRUB
    for name, code in (("cover", None), ("natural", None)):
        for value, geoms in layers[name].items():
            grid.raster(geoms, value, out=cls)
    grid.raster(layers["urban"], URBAN, out=cls)
    grid.raster(layers["park"], PARK, out=cls)
    for value, geoms in layers["natural_top"].items():
        grid.raster(geoms, value, out=cls)
    cls[land == 0] = SEA
    gy, gx = np.gradient(h, cell)
    slope = np.hypot(gx, gy)
    cls[(land == 1) & (slope > 1.1) & (h > 1.0)] = ROCK
    if cfg["flora"] in ("tropical", "atoll"):
        beach = (land == 1) & (d_in < cfg["beachWidth"]) & (h < 1.3) & (cls != URBAN)
        cls[beach] = SAND
    cls[lake == 1] = LAKE
    cls[reef == 1] = REEF
    cls[lagoon & (land == 0) & (reef == 0)] = LAGOON
    cls[passes] = PASS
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
    geoms = shapely.from_wkb(table["geometry"].to_numpy(zero_copy_only=False))
    cols = {k: table[k].to_pylist() for k in ("height", "num_floors", "class", "subtype", "roof_shape", "sources", "is_underground")}
    for i, g in enumerate(geoms):
        src = cols["sources"][i]
        if not src or src[0]["dataset"] != "OpenStreetMap" or cols["is_underground"][i]:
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
        if not full:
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
        if not full or roof != ROOF_FLAT:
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
        meta.append((len(ring), min(65535, int(round(hg * 20))), style, roof, 1 if full else 0))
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
        path.write_bytes(head + b"".join(self.blobs))


def grid_layers(w: Writer, prefix: str, grid: Grid, h: np.ndarray, cls: np.ndarray):
    hq = np.clip(np.round(h * 50), -32768, 32767).astype(np.int16)  # 0.02 unit steps
    info = {"x0": grid.x0, "z0": grid.z0, "cell": grid.cell, "w": grid.w, "h": grid.h}
    w.add(prefix + ".height", hq, quantum=0.02, **info)
    w.add(prefix + ".class", cls.astype(np.uint8), **info)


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


def process(raw: dict) -> dict:
    place = Place(raw)
    cfg, proj = place.cfg, place.proj
    log(f"[{place.id}] scale {proj.scale} u/m, r0 {proj.r0 / 1000:.1f} km, rext {proj.rext / 1000:.1f} km, lens {proj.lens}")
    t0 = time.time()
    land_ll, reef_ll, natural, natural_top, urban, park, lakes, cover, trees_ll = collect_layers(place)
    if land_ll.is_empty:
        raise SystemExit(f"[{place.id}] no land found in bbox {place.bbox}")

    land_g = place.to_game(land_ll)
    reef_g = place.to_game(reef_ll)
    gg = lambda lst: [place.to_game(g) for g in lst]
    hull = None
    if cfg["lagoon"] == "hull":
        pts = shapely.MultiPoint(shapely.get_coordinates(shapely.union_all([land_g, reef_g])))
        hull = shapely.concave_hull(pts, ratio=cfg["hullRatio"])
    layers = {
        "hull": hull, "land": [land_g], "reef": [reef_g], "lakes": gg(lakes), "urban": gg(urban), "park": gg(park),
        "cover": {k: gg(v) for k, v in cover.items()}, "natural": {k: gg(v) for k, v in natural.items()},
        "natural_top": {k: gg(v) for k, v in natural_top.items()},
    }

    # Grids: coarse over everything, fine over the walkable zone (padded so distances are right at its edges).
    content = shapely.union_all([land_g, reef_g])
    pad = cfg["dropWidth"] + 6
    bounds = content.bounds
    extent = max(bounds[2] - bounds[0], bounds[3] - bounds[1]) + 2 * pad
    coarse_cell = cfg["coarseCell"] or max(2.0, round(extent / 420, 1))
    coarse = Grid.covering(bounds, coarse_cell, pad)
    wz = place.to_game(bbox_polygon(place.walk), 0).bounds
    fine = Grid.covering(wz, cfg["fineCell"], 0)
    fine_pad = Grid.covering(wz, cfg["fineCell"], pad + 10)
    dem = Dem(place)
    h_c, c_c = bake_grid(place, coarse, layers, dem, 7)
    h_fp, c_fp = bake_grid(place, fine_pad, layers, dem, 7)
    sl = fine_pad.crop(fine)
    h_f, c_f = h_fp[sl], c_fp[sl]

    w = Writer()
    grid_layers(w, "coarse", coarse, h_c, c_c)
    grid_layers(w, "fine", fine, h_f, c_f)
    n_coast = w.rings("coast", [land_g])
    n_reef = w.rings("reef", [reef_g])

    stats: dict = {}
    if cfg["buildings"]:
        bt = overture(place.id, "buildings", "building", place.bbox,
                      ["height", "num_floors", "class", "subtype", "roof_shape", "sources", "is_underground", "geometry"])
        coast_m = shapely.transform(land_ll.boundary, lambda c: np.column_stack(proj.to_metres(c[:, 0], c[:, 1])))
        bd = bake_buildings(place, coast_m, bt)
        stats["buildings"] = bd["stats"]
        if bd["meta"]:
            w.add("buildings.meta", np.array(bd["meta"], dtype=np.uint16))
            w.add("buildings.coords", np.clip(np.round(np.concatenate(bd["pts"]) * 20), -32768, 32767).astype(np.int16), quantum=0.05)
    if trees_ll:
        tx, tz = proj.lonlat_to_game(np.array([p.x for p in trees_ll]), np.array([p.y for p in trees_ll]))
        w.add("trees.coords", np.clip(np.round(np.column_stack([tx, tz]) * 20), -32768, 32767).astype(np.int16), quantum=0.05)
        stats["trees"] = len(trees_ll)

    # Fixtures let the TypeScript projection prove it matches this one.
    fl = np.array([place.walk[0], place.walk[2], place.bbox[0], place.bbox[2], raw["lon360"]])
    fa = np.array([place.walk[1], place.walk[3], place.bbox[3], place.bbox[1], raw["lat"]])
    fx, fz = proj.lonlat_to_game(fl, fa)
    dock = cfg.get("dock")
    dock_g = None
    if dock:
        dx, dz = proj.lonlat_to_game(np.array([dock[0]]), np.array([dock[1]]))
        dock_g = [round(float(dx[0]), 2), round(float(dz[0]), 2)]
    meta = {
        "id": place.id, "projection": proj.to_dict(), "flora": cfg["flora"], "bbox": place.bbox, "walkableZone": place.walk,
        "bounds": [round(v, 2) for v in content.bounds], "dock": dock_g,
        "fixtures": [[float(a), float(b), float(c), float(d)] for a, b, c, d in zip(fl, fa, fx, fz)],
        "stats": {"coastPoints": n_coast, "reefPoints": n_reef, **stats},
    }
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / f"{place.id}.bin"
    w.write(path, meta)

    # Near-raw outline for geocheck (independent of the simplify tolerance used in game).
    ref_tol = min(2.0, cfg["simplifyM"] / 4)
    REF.mkdir(parents=True, exist_ok=True)
    ref = {"id": place.id, "land": rings_list(place.to_game(land_ll, ref_tol), 2), "reef": rings_list(place.to_game(reef_ll, ref_tol), 2)}
    (REF / f"{place.id}.json").write_text(json.dumps(ref, separators=(",", ":")))

    # Real vs game sizes.
    lb = land_ll.bounds
    real_w = (lb[2] - lb[0]) * DEG * math.cos(raw["lat"] * DEG) * EARTH_R / 1000
    real_h = (lb[3] - lb[1]) * DEG * EARTH_R / 1000
    gb = land_g.bounds
    log(f"[{place.id}] {path.stat().st_size / 1024:.0f} KB, coarse {coarse.w}x{coarse.h}@{coarse.cell}, fine {fine.w}x{fine.h}@{fine.cell}, "
        f"{n_coast} coast pts, {n_reef} reef pts, {stats} ({time.time() - t0:.0f}s)")
    chart_tol = cfg["chartTolerance"]
    ox, oz = raw["gamePos"]
    return {
        "id": place.id, "place": raw, "proj": proj, "content_world": shapely.affinity.translate(content, ox, oz),
        "chart": {"coast": rings_list(shapely.affinity.translate(shapely.simplify(land_g, chart_tol), ox, oz), 1),
                  "reef": rings_list(shapely.affinity.translate(shapely.simplify(reef_g, chart_tol), ox, oz), 1)},
        "report": {"real_km": (real_w, real_h), "game_units": (gb[2] - gb[0], gb[3] - gb[1]), "bytes": path.stat().st_size,
                   "radius": float(max(abs(v) for v in content.bounds))},
    }


def rings_list(g, ndigits: int) -> list:
    out = []
    for poly in shapely.get_parts(g):
        if poly.geom_type != "Polygon" or poly.is_empty:
            continue
        c = np.round(np.asarray(poly.exterior.coords)[:-1], ndigits)
        if len(c) >= 3:
            out.append(c.flatten().tolist())
    return out


def main(argv: list[str]) -> int:
    data = json.loads(PLACES.read_text())
    places = [p for p in data["places"] if "geo" in p]
    selected = set(argv) if argv else {p["id"] for p in places}
    results = []
    for p in places:
        if p["id"] in selected:
            results.append(process(p))
    if selected != {p["id"] for p in places}:
        log("(partial build: chart.json and overlap check only cover the rebuilt places plus existing chart entries)")

    # chart.json: merge with existing entries so partial rebuilds keep the others.
    chart_path = OUT / "chart.json"
    chart = json.loads(chart_path.read_text()) if chart_path.exists() else {"places": {}}
    for r in results:
        chart["places"][r["id"]] = {**r["chart"], "radius": round(r["report"]["radius"], 1)}
    chart["format"] = FORMAT_VERSION
    chart_path.write_text(json.dumps(chart, separators=(",", ":")))

    # Overlap check at approved world positions (with a little open water between islands).
    ok = True
    margin = 20.0
    world = {}
    for pid, c in chart["places"].items():
        polys = [shapely.Polygon(np.array(r).reshape(-1, 2)).buffer(0) for r in c["coast"] + c["reef"]]
        world[pid] = shapely.union_all(polys).buffer(margin / 2)
    ids = sorted(world)
    for i, a in enumerate(ids):
        for b in ids[i + 1:]:
            if world[a].intersects(world[b]):
                log(f"OVERLAP: {a} and {b} come within {margin} units of each other")
                ok = False

    # Report.
    lines = ["# Geodata report", "", f"Generated by tools/geo/build.py. World map scale for reference: "
             "Sydney→Norfolk is 725 game units for ~1,500 km (≈0.5 units/km).", "",
             "| Place | Real land extent (km) | Game extent (units) | Inner scale (units/km) | Lens | Radius (units) | File |",
             "|---|---|---|---|---|---|---|"]
    for r in results:
        p = r["proj"]
        rw, rh = r["report"]["real_km"]
        gw, gh = r["report"]["game_units"]
        lens = (f"yes: {p.r0 / 1000:.1f} km true scale, then {p.rext / 1000:.0f} km → {p.rmax.min():.0f}–{p.rmax.max():.0f} u"
                if p.lens else "no (uniform)")
        lines.append(f"| {r['id']} | {rw:.1f} × {rh:.1f} | {gw:.0f} × {gh:.0f} | {p.scale * 1000:.1f} | {lens} | "
                     f"{r['report']['radius']:.0f} | {r['report']['bytes'] / 1024:.0f} KB |")
    lines += ["", f"Overlap check: {'PASS' if ok else 'FAIL'}"]
    (Path(__file__).parent / "REPORT.md").write_text("\n".join(lines) + "\n")
    log("\n".join(lines))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
