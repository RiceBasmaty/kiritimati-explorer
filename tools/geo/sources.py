"""
Data sources, fetched once and cached in tools/geo/.cache (git-ignored).

- OpenStreetMap data via the Overture Maps Foundation's monthly GeoParquet
  release on AWS (public bucket, ODbL). Overture redistributes OSM coastlines
  (land), reefs, land use, water and building footprints; we read only rows
  whose bbox intersects the place, using Parquet row-group statistics.
- ESA WorldCover land cover, also via Overture (CC BY 4.0), for vegetation
  density on large islands where OSM tagging is sparse.
- Copernicus GLO-30 / GLO-90 DEM tiles from the public AWS Open Data bucket.

Nothing here runs in the game: the build output is committed to public/world/.
"""
from __future__ import annotations

import math
import os
import urllib.error
import urllib.request
from pathlib import Path

import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.dataset as ds
import pyarrow.fs as pfs
import pyarrow.parquet as pq

CACHE = Path(__file__).parent / ".cache"
OVERTURE_BUCKET = "overturemaps-us-west-2"
OVERTURE_RELEASE = os.environ.get("OVERTURE_RELEASE", "2026-11-18.0")


def _s3() -> pfs.S3FileSystem:
    kwargs: dict = {"anonymous": True, "region": "us-west-2"}
    proxy = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy")
    if proxy:
        kwargs["proxy_options"] = proxy
    ca = os.environ.get("SSL_CERT_FILE") or os.environ.get("REQUESTS_CA_BUNDLE")
    if ca and os.path.exists(ca):
        kwargs["tls_ca_file_path"] = ca
    return pfs.S3FileSystem(**kwargs)


def to180(lon: float) -> float:
    return ((lon + 180.0) % 360.0) - 180.0


def bbox180(bbox360: list[float]) -> list[tuple[float, float, float, float]]:
    """A 0–360 bbox as one or two ±180 boxes (split at the antimeridian)."""
    w, s, e, n = bbox360
    w180, e180 = to180(w), to180(e)
    if w180 <= e180:
        return [(w180, s, e180, n)]
    return [(w180, s, 180.0, n), (-180.0, s, e180, n)]


def overture(place_id: str, theme: str, typ: str, bbox360: list[float], columns: list[str], where=None, tag: str = "") -> pa.Table:
    """Rows of an Overture type whose bbox intersects the place bbox. Cached."""
    CACHE.mkdir(parents=True, exist_ok=True)
    path = CACHE / f"{place_id}.{OVERTURE_RELEASE}.{theme}.{typ}{tag}.parquet"
    if path.exists():
        return pq.read_table(path)
    dataset = ds.dataset(f"{OVERTURE_BUCKET}/release/{OVERTURE_RELEASE}/theme={theme}/type={typ}", filesystem=_s3(), format="parquet")
    tables = []
    for (w, s, e, n) in bbox180(bbox360):
        f = (pc.field("bbox", "xmin") < e) & (pc.field("bbox", "xmax") > w) & (pc.field("bbox", "ymin") < n) & (pc.field("bbox", "ymax") > s)
        if where is not None:
            f = f & where
        tables.append(dataset.to_table(columns=columns, filter=f))
    table = pa.concat_tables(tables)
    pq.write_table(table, path)
    print(f"  fetched {theme}/{typ}{tag}: {table.num_rows} rows")
    return table


def dem_tile(lat: int, lon180: int, product: str) -> Path | None:
    """Download one Copernicus DEM tile (SW corner lat/lon). None if it is all sea (no tile)."""
    arc = "10" if product == "glo30" else "30"
    bucket = "copernicus-dem-30m" if product == "glo30" else "copernicus-dem-90m"
    ns = f"{'N' if lat >= 0 else 'S'}{abs(lat):02d}_00"
    ew = f"{'E' if lon180 >= 0 else 'W'}{abs(lon180):03d}_00"
    name = f"Copernicus_DSM_COG_{arc}_{ns}_{ew}_DEM"
    path = CACHE / "dem" / f"{name}.tif"
    missing = path.with_suffix(".missing")
    if path.exists():
        return path
    if missing.exists():
        return None
    path.parent.mkdir(parents=True, exist_ok=True)
    url = f"https://{bucket}.s3.amazonaws.com/{name}/{name}.tif"
    try:
        with urllib.request.urlopen(url, timeout=120) as r, open(path.with_suffix(".part"), "wb") as f:
            while chunk := r.read(1 << 20):
                f.write(chunk)
        path.with_suffix(".part").rename(path)
        print(f"  downloaded {name}")
        return path
    except urllib.error.HTTPError as err:
        if err.code in (403, 404):  # the bucket answers 403/404 for sea-only tiles that do not exist
            missing.touch()
            return None
        raise


def dem_tiles_for(bbox360: list[float], product: str) -> list[tuple[Path, int, int]]:
    out = []
    w, s, e, n = bbox360
    for lat in range(math.floor(s), math.floor(n) + 1):
        lon = math.floor(w)
        while lon <= math.floor(e):
            lon180 = math.floor(to180(lon + 0.5))
            p = dem_tile(lat, lon180, product)
            if p:
                out.append((p, lat, lon180))
            lon += 1
    return out
