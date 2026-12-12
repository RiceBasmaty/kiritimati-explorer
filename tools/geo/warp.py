"""
World warp: one mapping between real geography (lon360, lat) and the game plane (metres, +x east, +z south).

Every place has an exact *local map* inside its zone (its land, reef and lagoon plus a margin):

  - 1:1 places: real metres east/north of the anchor → game metres (x = e, z = −n).
  - Big islands (Grande Terre, Viti Levu, `farScale` < 1): the whole island is a uniform similarity
    (scale `farScale`, so its real shape is kept), except a 1:1 port zone around the anchor that is
    blended back into the similarity with a C1 radial profile of compact support (see `PortProfile`).

The anchor (place lon/lat) lands exactly on gamePos × WORLD_STRETCH. Between the zones the ocean, and the
low-detail Australian east coast backdrop, take whatever a smooth thin-plate (biharmonic) field gives
on a regular game grid with every zone node fixed to its local map. The solve is checked for folds
(the Jacobian keeps its sign everywhere) and shipped as public/world/warp.bin for src/geo/warp.ts.
"""
from __future__ import annotations

import json
import math
import struct
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import scipy.sparse as sp
import scipy.sparse.linalg as spla
import shapely

ROOT = Path(__file__).resolve().parents[2]
PLACES = ROOT / "src" / "data" / "places.json"

WORLD_STRETCH = float(json.loads(PLACES.read_text())["world"]["stretch"])  # game metres per approved gamePos unit (places.json)
GRID_M = 2000.0            # ocean field resolution (game metres)
ZONE_MARGIN_M = 3000.0  # exact local map continues this far past land/reef, rounding sharp corners so the free sea cannot fold
DOMAIN_PAD_M = 160000.0    # grid extends this far beyond every zone and the Australian backdrop
TENSION = 0.5              # membrane term (grid units) added to the bending energy
POLY_TOL_M = 150.0         # zone polygons in warp.bin simplified to this (the exact map extends 3 km past them)
FRAME_RING = 2             # outer node rings pinned to the anchors' affine ocean map
KY = 110574.0              # metres per degree of latitude (WGS84 mean, adequate at island scale)
KX0 = 111320.0             # metres per degree of longitude at the equator


def kx(lat: float) -> float:
    return KX0 * math.cos(math.radians(lat))


@dataclass
class PortProfile:
    """Radial profile ρ(r) (real metres → game metres) for a 1:1 port zone inside a similarity of scale f.

    ρ' = f + (1 − f)·a(r) − E·b(r):  a = 1 on [0, r1] falling smoothly to 0 at r2 (the 1:1 zone and its
    soft edge); b is a C1 bump on [r2, r3] with unit integral that pays back the extra length E, so
    ρ(r) = f·r exactly for r ≥ r3 (the rest of the island is an undistorted similarity) and ρ' > 0."""
    f: float
    r1: float
    r2: float
    r3: float

    @property
    def debt(self) -> float:
        return (1 - self.f) * (self.r1 + 0.5 * (self.r2 - self.r1))

    def d_rho(self, r):
        r = np.asarray(r, float)
        t = np.clip((r - self.r1) / (self.r2 - self.r1), 0, 1)
        a = 1 - t * t * (3 - 2 * t)
        L = self.r3 - self.r2
        u = np.clip((r - self.r2) / L, 0, 1)
        b = 30.0 / L * u * u * (1 - u) * (1 - u)
        return self.f + (1 - self.f) * a - self.debt * b

    def rho(self, r):
        """Closed form of ∫ρ' (smoothstep and the quartic bump integrate exactly)."""
        r = np.asarray(r, float)
        f, r1, r2, r3 = self.f, self.r1, self.r2, self.r3
        t = np.clip((r - r1) / (r2 - r1), 0, 1)
        int_a = np.minimum(r, r1) + (r2 - r1) * (t - (t ** 3 - t ** 4 / 2))  # ∫0^r a
        L = r3 - r2
        u = np.clip((r - r2) / L, 0, 1)
        int_b = 30.0 * (u ** 3 / 3 - u ** 4 / 2 + u ** 5 / 5)  # ∫ b, 1 at u = 1
        return f * r + (1 - f) * int_a - self.debt * int_b

    def min_slope(self) -> float:
        rr = np.linspace(0, self.r3 * 1.05, 4000)
        return float(self.d_rho(rr).min())

    def inverse(self, rho):
        rho = np.asarray(rho, float)
        lo, hi = np.zeros_like(rho), np.maximum(rho / self.f, rho) * 1.01 + 1.0
        for _ in range(60):  # ρ is strictly increasing: bisection is exact enough (2^-60)
            mid = 0.5 * (lo + hi)
            below = self.rho(mid) < rho
            lo, hi = np.where(below, mid, lo), np.where(below, hi, mid)
        return 0.5 * (lo + hi)


@dataclass
class Zone:
    id: str
    name: str
    lon0: float
    lat0: float
    gx: float   # anchor in game metres
    gz: float
    far_scale: float = 1.0
    port: PortProfile | None = None
    footprint_real: shapely.Geometry | None = None   # local real metres (east, north)
    polygon: shapely.Geometry | None = None          # game metres (x, z)
    land_real: shapely.Geometry | None = None
    extra: dict = field(default_factory=dict)

    # local real metres ↔ lon/lat
    def to_local(self, lon, lat):
        return (np.asarray(lon) - self.lon0) * kx(self.lat0), (np.asarray(lat) - self.lat0) * KY

    def from_local(self, e, n):
        return self.lon0 + np.asarray(e) / kx(self.lat0), self.lat0 + np.asarray(n) / KY

    # local real metres ↔ game metres
    def local_to_game(self, e, n):
        e, n = np.asarray(e, float), np.asarray(n, float)
        if self.port is None:
            s = self.far_scale
            return self.gx + s * e, self.gz - s * n
        r = np.hypot(e, n)
        k = np.where(r > 1e-9, self.port.rho(r) / np.maximum(r, 1e-9), 1.0)
        return self.gx + k * e, self.gz - k * n

    def game_to_local(self, x, z):
        dx, dn = np.asarray(x, float) - self.gx, self.gz - np.asarray(z, float)
        if self.port is None:
            return dx / self.far_scale, dn / self.far_scale
        rho = np.hypot(dx, dn)
        r = self.port.inverse(rho)
        k = np.where(rho > 1e-9, r / np.maximum(rho, 1e-9), 1.0)
        return k * dx, k * dn

    def real_to_game(self, lon, lat):
        return self.local_to_game(*self.to_local(lon, lat))

    def game_to_real(self, x, z):
        return self.from_local(*self.game_to_local(x, z))


def load_zones(places: list[dict]) -> list[Zone]:
    zones = []
    for p in places:
        w = p["world"]
        z = Zone(p["id"], p["name"], p["lon360"], p["lat"], p["gamePos"][0] * WORLD_STRETCH, p["gamePos"][1] * WORLD_STRETCH,
                 far_scale=w.get("farScale", 1.0))
        if z.far_scale < 1.0:
            r1, r2, r3 = w["portZoneM"]
            z.port = PortProfile(z.far_scale, r1, r2, r3)
            assert z.port.min_slope() > 0, f"{z.id}: port profile folds (min ρ' {z.port.min_slope():.3f})"
        zones.append(z)
    return zones


# ---------------------------------------------------------------------------------------------
# Thin-plate solve on the game grid
# ---------------------------------------------------------------------------------------------

@dataclass
class Field:
    x0: float
    z0: float
    step: float
    nx: int
    nz: int
    lon: np.ndarray   # (nz, nx) float64
    lat: np.ndarray
    zone_idx: np.ndarray | None = None  # (nz, nx) uint8: 0 free ocean, k+1 fixed to zone k's exact map

    def xs(self):
        return self.x0 + np.arange(self.nx) * self.step

    def zs(self):
        return self.z0 + np.arange(self.nz) * self.step


def laplacian(nx: int, nz: int) -> sp.csr_matrix:
    """5-point Laplacian with mirrored (Neumann) edges; its square is the thin-plate bending energy."""
    def lap1(n):
        main = -2.0 * np.ones(n); main[0] = main[-1] = -1.0
        return sp.diags([np.ones(n - 1), main, np.ones(n - 1)], [-1, 0, 1])
    return (sp.kron(sp.identity(nz), lap1(nx)) + sp.kron(lap1(nz), sp.identity(nx))).tocsr()


def solve_field(zones: list[Zone], extra_bounds: tuple[float, float, float, float] | None = None) -> Field:
    polys = [z.polygon for z in zones]
    b = shapely.union_all(polys).bounds
    if extra_bounds:
        b = (min(b[0], extra_bounds[0]), min(b[1], extra_bounds[1]), max(b[2], extra_bounds[2]), max(b[3], extra_bounds[3]))
    step = GRID_M
    x0 = math.floor((b[0] - DOMAIN_PAD_M) / step) * step
    z0 = math.floor((b[1] - DOMAIN_PAD_M) / step) * step
    nx = int(math.ceil((b[2] + DOMAIN_PAD_M - x0) / step)) + 1
    nz = int(math.ceil((b[3] + DOMAIN_PAD_M - z0) / step)) + 1
    X, Z = np.meshgrid(x0 + np.arange(nx) * step, z0 + np.arange(nz) * step)
    lon = np.zeros(X.shape); lat = np.zeros(X.shape); fixed = np.zeros(X.shape, bool)
    zone_idx = np.zeros(X.shape, np.uint8)
    for k, zn in enumerate(zones):
        inside = shapely.contains_xy(zn.polygon, X, Z)
        zone_idx[inside] = k + 1
        lo, la = zn.game_to_real(X[inside], Z[inside])
        lon[inside], lat[inside] = lo, la
        fixed |= inside
    # Far frame: the outermost ring of nodes takes the ocean compression of an affine fit through the anchors.
    # Everything between the zones and the frame is free: the thin-plate field spreads the compression smoothly
    # (no local target to fight, so magnified islands cannot fold the sea around them).
    anc = np.array([[z.gx, z.gz, 1.0] for z in zones])
    aff = np.linalg.lstsq(anc, np.array([[z.lon0, z.lat0] for z in zones]), rcond=None)[0]
    frame = np.zeros(X.shape, bool)
    frame[:FRAME_RING, :] = frame[-FRAME_RING:, :] = frame[:, :FRAME_RING] = frame[:, -FRAME_RING:] = True
    frame &= ~fixed
    G = np.column_stack([X[frame], Z[frame], np.ones(frame.sum())]) @ aff
    lon[frame], lat[frame] = G[:, 0], G[:, 1]
    fixed |= frame
    L = laplacian(nx, nz)
    Q = (L.T @ L - TENSION * L).tocsr()  # thin plate + a little membrane tension
    f_idx = np.flatnonzero(~fixed.ravel()); c_idx = np.flatnonzero(fixed.ravel())
    Qff = Q[f_idx][:, f_idx].tocsc(); Qfc = Q[f_idx][:, c_idx]
    lu = spla.splu(Qff)
    for arr in (lon, lat):
        flat = arr.ravel(); flat[f_idx] = lu.solve(-Qfc @ flat[c_idx]); arr[:] = flat.reshape(arr.shape)
    fl = Field(x0, z0, step, nx, nz, lon, lat)
    fl.zone_idx = zone_idx
    print(f"  untangle rounds: {untangle(fl, fixed)}", flush=True)
    return fl


def untangle(fl: Field, fixed: np.ndarray, reach: int = 4, rounds: int = 6) -> int:
    """The thin-plate field can overshoot just outside a sharp, magnified zone corner (scale 1 → 1/15 within a
    cell). Around each fold, re-place the free nodes by a small optimisation: keep the patch as smooth as possible
    (bending energy against its own neighbours) while every cell keeps a minimum positive area. Returns the
    number of rounds used, or −1 if folds remain."""
    from scipy.ndimage import binary_dilation, label
    from scipy.optimize import minimize
    for k in range(rounds):
        bad = jacobian_dets(fl) >= 0
        if not bad.any():
            return k
        cells = np.zeros(fl.lon.shape, bool)
        cells[:-1, :-1] |= bad; cells[1:, :-1] |= bad; cells[:-1, 1:] |= bad; cells[1:, 1:] |= bad
        region = binary_dilation(cells, iterations=reach + k)
        lab, nlab = label(region)
        for r in range(1, nlab + 1):
            js, is_ = np.nonzero(lab == r)
            j0, j1 = max(js.min() - 2, 0), min(js.max() + 3, fl.nz)
            i0, i1 = max(is_.min() - 2, 0), min(is_.max() + 3, fl.nx)
            lon = fl.lon[j0:j1, i0:i1].copy(); lat = fl.lat[j0:j1, i0:i1].copy()
            free = (lab[j0:j1, i0:i1] == r) & ~fixed[j0:j1, i0:i1]
            free[0, :] = free[-1, :] = free[:, 0] = free[:, -1] = False
            if not free.any():
                continue
            lat_c = float(lat.mean()); lon_c = float(lon.mean()); kxl = KX0 * math.cos(math.radians(lat_c))
            E = (lon - lon_c) * kxl; N = (lat - lat_c) * KY
            dets0 = _dets_en(E, N)
            eps = 0.2 * float(np.median(np.abs(dets0)))
            # bending target: the free nodes' current Laplacian is the overshoot; damp it, do not invent a new shape
            fi = np.flatnonzero(free.ravel())

            def unpack(v):
                e = E.ravel().copy(); n = N.ravel().copy(); e[fi] = v[: fi.size]; n[fi] = v[fi.size:]
                return e.reshape(E.shape), n.reshape(N.shape)

            def energy(v):
                e, n = unpack(v)
                lap = lambda a: a[:-2, 1:-1] + a[2:, 1:-1] + a[1:-1, :-2] + a[1:-1, 2:] - 4 * a[1:-1, 1:-1]
                d = _dets_en(e, n)
                pen = np.maximum(0.0, eps + d) / eps  # d must be ≤ −eps
                return float((lap(e) ** 2).sum() + (lap(n) ** 2).sum()) / eps + 1e3 * float((pen ** 2).sum())

            v0 = np.concatenate([E.ravel()[fi], N.ravel()[fi]])
            res = minimize(energy, v0, method="L-BFGS-B", options={"maxiter": 4000, "maxfun": 400000})
            e, n = unpack(res.x)
            fl.lon[j0:j1, i0:i1] = lon_c + e / kxl
            fl.lat[j0:j1, i0:i1] = lat_c + n / KY
    return -1 if (jacobian_dets(fl) >= 0).any() else rounds


def _dets_en(E: np.ndarray, N: np.ndarray) -> np.ndarray:
    de_dx = (E[:-1, 1:] - E[:-1, :-1] + E[1:, 1:] - E[1:, :-1]) * 0.5
    de_dz = (E[1:, :-1] - E[:-1, :-1] + E[1:, 1:] - E[:-1, 1:]) * 0.5
    dn_dx = (N[:-1, 1:] - N[:-1, :-1] + N[1:, 1:] - N[1:, :-1]) * 0.5
    dn_dz = (N[1:, :-1] - N[:-1, :-1] + N[1:, 1:] - N[:-1, 1:]) * 0.5
    return de_dx * dn_dz - de_dz * dn_dx


def jacobian_dets(fl: Field) -> np.ndarray:
    """det d(e, n)/d(x, z) in local metres per game metre, per cell (negative = orientation kept, since z points south)."""
    lat_c = 0.5 * (fl.lat[:-1, :-1] + fl.lat[1:, 1:])
    k = KX0 * np.cos(np.radians(lat_c))
    de_dx = (fl.lon[:-1, 1:] - fl.lon[:-1, :-1] + fl.lon[1:, 1:] - fl.lon[1:, :-1]) * 0.5 * k / fl.step
    de_dz = (fl.lon[1:, :-1] - fl.lon[:-1, :-1] + fl.lon[1:, 1:] - fl.lon[:-1, 1:]) * 0.5 * k / fl.step
    dn_dx = (fl.lat[:-1, 1:] - fl.lat[:-1, :-1] + fl.lat[1:, 1:] - fl.lat[1:, :-1]) * 0.5 * KY / fl.step
    dn_dz = (fl.lat[1:, :-1] - fl.lat[:-1, :-1] + fl.lat[1:, 1:] - fl.lat[:-1, 1:]) * 0.5 * KY / fl.step
    return de_dx * dn_dz - de_dz * dn_dx


class Inverse:
    """real → game outside the zones, by linear interpolation over the grid's own triangles mapped to real space."""

    def __init__(self, fl: Field):
        from scipy.interpolate import LinearNDInterpolator
        X, Z = np.meshgrid(fl.xs(), fl.zs())
        pts = np.column_stack([fl.lon.ravel(), fl.lat.ravel()])
        self.fn = LinearNDInterpolator(pts, np.column_stack([X.ravel(), Z.ravel()]))

    def __call__(self, lon, lat):
        out = self.fn(np.column_stack([np.ravel(lon), np.ravel(lat)]))
        return out[:, 0], out[:, 1]


def write_bin(path: Path, fl: Field, zones: list[Zone], meta: dict) -> int:
    """PPW1 container: JSON header + int16 lon/lat residuals (× quantumDeg) from the header's affine fit."""
    X, Z = np.meshgrid(fl.xs(), fl.zs())
    A = np.column_stack([X.ravel(), Z.ravel(), np.ones(X.size)])
    c_lon = np.linalg.lstsq(A, fl.lon.ravel(), rcond=None)[0]
    c_lat = np.linalg.lstsq(A, fl.lat.ravel(), rcond=None)[0]
    # int16 residuals; the quantum is the smallest that fits (≈ 6e-4° ≈ 65 m real ≈ 4 m game in open sea, where
    # only the chart and HUD read it; zones use their exact analytic maps)
    r_lon = fl.lon.ravel() - A @ c_lon; r_lat = fl.lat.ravel() - A @ c_lat
    q = float(np.ceil(max(np.abs(r_lon).max(), np.abs(r_lat).max()) / 32000 * 1e6) / 1e6)
    r_lon = np.round(r_lon / q); r_lat = np.round(r_lat / q)
    r_lon = r_lon.astype(np.int16); r_lat = r_lat.astype(np.int16)
    header = {
        "format": 2, "kind": "warp", "quantumDeg": q, "stretch": WORLD_STRETCH,
        "grid": {"x0": fl.x0, "z0": fl.z0, "step": fl.step, "nx": fl.nx, "nz": fl.nz},
        "affineLon": list(map(float, c_lon)), "affineLat": list(map(float, c_lat)),
        "zones": [{
            "id": z.id, "lon0": z.lon0, "lat0": z.lat0, "gx": z.gx, "gz": z.gz, "farScale": z.far_scale,
            "port": None if z.port is None else [z.port.r1, z.port.r2, z.port.r3],
            "polygon": [[round(v) for v in np.asarray(r.coords).ravel()] for r in rings(shapely.simplify(z.polygon, POLY_TOL_M))],
        } for z in zones],
        "arrays": {"residualLon": [0, r_lon.size], "residualLat": [r_lon.nbytes, r_lat.size],
                   "zoneIndex": [r_lon.nbytes + r_lat.nbytes, int(fl.zone_idx.size)]},
        **meta,
    }
    hb = json.dumps(header, separators=(",", ":")).encode()
    hb += b" " * (-(len(hb) + 8) % 4)
    with open(path, "wb") as f:
        f.write(b"PPW1"); f.write(struct.pack("<I", len(hb))); f.write(hb); f.write(r_lon.tobytes()); f.write(r_lat.tobytes()); f.write(fl.zone_idx.astype(np.uint8).tobytes())
    return path.stat().st_size


def rings(g) -> list:
    out = []
    for p in shapely.get_parts(g):
        if p.geom_type == "Polygon":
            out.append(p.exterior)
    return out
