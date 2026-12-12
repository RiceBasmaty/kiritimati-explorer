"""
Place-local projection: lon/lat → game units. Mirrored exactly by
src/world/projection.ts (a test compares both through fixtures baked into
each island file), so terrain, landmarks, chart and geocheck always agree.

1. Local equirectangular projection centred on the place anchor (metres,
   +x east, +z south, matching the game's −z = north).
2. Radial lens around the anchor: uniform `scale` (game units per metre) out
   to `r0` metres (the walkable zone, shapes exact), then a smooth monotonic
   exponential compression that lands `rext` metres at `rmax(bearing)` game
   units. The lens is C1-continuous at r0. `rmax` may vary with bearing so a
   large island can spread into open ocean but stay clear of its neighbours.
   Where the place fits at the uniform scale the lens is off (k = 0).

The per-bearing parameters are tabulated every degree (361 entries, the last
repeats the first) and linearly interpolated; both implementations read the
same baked tables.
"""
from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np

EARTH_R = 6371008.8  # mean Earth radius, metres
DEG = math.pi / 180.0


def solve_k(scale: float, r0: float, rext: float, rmax: float) -> float:
    if rext <= r0 or scale * rext <= rmax:
        return 0.0
    a = rmax - scale * r0
    if a <= 0:
        raise ValueError("maxRadius is smaller than the walkable zone at islandScale")
    c = scale * (rext - r0) / a  # need k / (1 - e^-k) = c
    lo, hi = 1e-9, 200.0
    for _ in range(200):
        mid = 0.5 * (lo + hi)
        if mid / (1 - math.exp(-mid)) < c:
            lo = mid
        else:
            hi = mid
    return 0.5 * (lo + hi)


def rmax_table(max_radius) -> np.ndarray:
    """Scalar, or [[bearingDeg, radius], ...] control points (cosine-interpolated, periodic)."""
    if isinstance(max_radius, (int, float)):
        return np.full(361, float(max_radius))
    pts = sorted((b % 360, r) for b, r in max_radius)
    out = np.zeros(361)
    for deg in range(361):
        d = deg % 360
        for i in range(len(pts)):
            b0, r0 = pts[i - 1]
            b1, r1 = pts[i]
            span = (b1 - b0) % 360 or 360
            off = (d - b0) % 360
            if off <= span:
                t = off / span
                t = (1 - math.cos(math.pi * t)) / 2
                out[deg] = r0 + (r1 - r0) * t
                break
    return out


@dataclass
class Projection:
    lon0: float  # anchor longitude, 0–360
    lat0: float
    scale: float  # game units per metre inside r0
    r0: float  # metres
    rext: float  # metres
    rmax: np.ndarray  # 361 game-unit radii by bearing
    k: np.ndarray  # 361 lens shapes by bearing (0 = off)

    @staticmethod
    def create(lon0: float, lat0: float, scale: float, r0: float, rext: float, max_radius) -> "Projection":
        rm = rmax_table(max_radius)
        k = np.array([solve_k(scale, r0, rext, r) for r in rm])
        return Projection(lon0, lat0, scale, r0, rext, rm, k)

    @property
    def lens(self) -> bool:
        return bool(np.any(self.k > 0))

    def to_dict(self) -> dict:
        d = {"lon0": self.lon0, "lat0": self.lat0, "scale": self.scale, "r0": self.r0, "rext": self.rext}
        if self.lens:
            d["rmax"] = [round(float(v), 4) for v in self.rmax]
            d["k"] = [round(float(v), 6) for v in self.k]
        return d

    # --- tables ---------------------------------------------------------------
    def _params(self, x: np.ndarray, z: np.ndarray):
        bearing = np.mod(np.degrees(np.arctan2(x, -z)), 360.0)
        i = np.floor(bearing).astype(int)
        t = bearing - i
        k = self.k[i] + (self.k[i + 1] - self.k[i]) * t
        rm = self.rmax[i] + (self.rmax[i + 1] - self.rmax[i]) * t
        return k, rm

    # --- forward ----------------------------------------------------------------
    def to_metres(self, lon: np.ndarray, lat: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        x = (np.asarray(lon) - self.lon0) * DEG * math.cos(self.lat0 * DEG) * EARTH_R
        z = -(np.asarray(lat) - self.lat0) * DEG * EARTH_R
        return x, z

    def _radial(self, r, k, rm):
        a = rm - self.scale * self.r0
        t = (r - self.r0) / (self.rext - self.r0) if self.rext > self.r0 else r * 0
        ks = np.where(k > 1e-9, k, 1.0)
        outer = self.scale * self.r0 + a * (1 - np.exp(-ks * t)) / (1 - np.exp(-ks))
        return np.where((r <= self.r0) | (k <= 1e-9), r * self.scale, outer)

    def metres_to_game(self, x: np.ndarray, z: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        x = np.asarray(x, dtype=np.float64)
        z = np.asarray(z, dtype=np.float64)
        r = np.hypot(x, z)
        k, rm = self._params(x, z)
        g = self._radial(r, k, rm)
        f = np.where(r > 1e-9, g / np.maximum(r, 1e-9), self.scale)
        return x * f, z * f

    def local_scale(self, x: np.ndarray, z: np.ndarray) -> np.ndarray:
        """Tangential scale g(r)/r, used for vertical scaling so relief keeps proportion."""
        x = np.asarray(x, dtype=np.float64)
        z = np.asarray(z, dtype=np.float64)
        r = np.hypot(x, z)
        k, rm = self._params(x, z)
        return np.where(r > 1e-9, self._radial(r, k, rm) / np.maximum(r, 1e-9), self.scale)

    def lonlat_to_game(self, lon: np.ndarray, lat: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        return self.metres_to_game(*self.to_metres(lon, lat))

    # --- inverse ----------------------------------------------------------------
    def game_to_lonlat(self, gx: np.ndarray, gz: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        gx = np.asarray(gx, dtype=np.float64)
        gz = np.asarray(gz, dtype=np.float64)
        g = np.hypot(gx, gz)
        k, rm = self._params(gx, gz)  # bearing is preserved by the radial map
        a = rm - self.scale * self.r0
        ks = np.where(k > 1e-9, k, 1.0)
        e = 1 - np.exp(-ks)
        arg = np.clip(1 - (g - self.scale * self.r0) * e / np.maximum(a, 1e-9), 1e-12, None)
        r_outer = self.r0 + (-np.log(arg) / ks) * (self.rext - self.r0)
        r = np.where((g <= self.scale * self.r0) | (k <= 1e-9), g / self.scale, r_outer)
        f = np.where(g > 1e-9, r / np.maximum(g, 1e-9), 1 / self.scale)
        x, z = gx * f, gz * f
        lon = self.lon0 + x / (EARTH_R * math.cos(self.lat0 * DEG)) / DEG
        lat = self.lat0 - z / EARTH_R / DEG
        return lon, lat
