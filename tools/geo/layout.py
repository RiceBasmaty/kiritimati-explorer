"""
World layout: solve the warp, check it, and report.

    npm run geo:layout

Reads src/data/places.json (anchors, gamePos, `world` block) and the cached Overture outlines, then:
  - builds every place's zone (land + reef + lagoon + margin) under its exact local map,
  - solves the ocean field between them (warp.py) and checks it never folds,
  - maps the Australian east coast backdrop (Jervis Bay → Cape York) through the ocean field,
  - writes public/world/warp.bin, tools/geo/LAYOUT.md and images in shots/layout/.
Exit code 1 if a check fails (overlap, gap < 12 km, fold, size ranking).
"""
from __future__ import annotations

import json
import math
import subprocess
import sys
from pathlib import Path

import numpy as np
import pyarrow.compute as pc
import shapely
import shapely.affinity

from build import Place, collect_layers, polygons_only, to360
from sources import overture
from warp import (WORLD_STRETCH, KY, PLACES, ROOT, ZONE_MARGIN_M, Inverse, Zone, jacobian_dets, kx, load_zones, solve_field, write_bin)

OUT_BIN = ROOT / "public" / "world" / "warp.bin"
OUT_MD = Path(__file__).parent / "LAYOUT.md"
SHOTS = ROOT / "shots" / "layout"
MIN_GAP_M = 12000.0
ATOLLS = {"tv", "ki", "ki-kiritimati"}
# Real land-area ranking the game must keep (official figures, km²; VERIFY):
# Grande Terre 16,350 · Viti Levu 10,388 · Efate 899.5 · Kiritimati 388.4 · Norfolk 34.6 · Tarawa ~31 · Funafuti 2.4.
RANKING = ["nc", "fj", "vu", "ki-kiritimati", "nf", "ki", "tv"]
# Australian east coast backdrop: Jervis Bay to Cape York.
AU_STRIPS = {"s1": [149.5, -35.3, 154.0, -28.0], "s2": [148.0, -28.0, 154.0, -22.0],
             "s3": [144.5, -22.0, 151.5, -16.0], "s4": [141.5, -16.0, 146.5, -10.5]}
AU_LAT = (-35.2, -10.6)          # Jervis Bay (south head ≈ −35.15) to Cape York (−10.69)
AU_INLAND_KM = 120.0             # depth of the backdrop strip behind the coast (real)
GBR_BOX = (142.5, -24.5, 153.5, -10.6)  # reserved for a later reef side zone: report its game scale


def write_land_radius(radius: dict) -> None:
    """places.json world.landRadiusM: inside it the game is exactly 1:1 (whole zone, or the port zone)."""
    data = json.loads(PLACES.read_text())
    for p in data["places"]:
        p["world"]["landRadiusM"] = int(round(radius[p["id"]] / 100) * 100)
    PLACES.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")


SHORE_CELL = 500.0     # shore-distance field resolution (game metres); time-lapse only needs it beyond ~0.5 km


def write_shore(land, fl) -> None:
    """Distance from every point of the world to the nearest land (game metres), for the continuous time-lapse.
    Rasterised at 125 m, measured exactly on that raster, stored every 500 m as uint8 × 100 m up to 25.5 km (gzip PPW1)."""
    import gzip, struct
    import rasterio.features
    from rasterio.transform import Affine
    from scipy.ndimage import distance_transform_edt
    fine = SHORE_CELL / 4
    x0, z0 = fl.x0, fl.z0
    w = int((fl.nx - 1) * fl.step / fine) + 1
    h = int((fl.nz - 1) * fl.step / fine) + 1
    mask = rasterio.features.rasterize([(g, 1) for g in shapely.get_parts(land) if not g.is_empty], out_shape=(h, w),
                                       transform=Affine(fine, 0, x0 - fine / 2, 0, fine, z0 - fine / 2), dtype=np.uint8)
    d = distance_transform_edt(mask == 0) * fine
    d = d[::4, ::4]
    # uint8 × 100 m, clipped at 25.5 km: the time-lapse curve saturates well before that
    q = np.clip(np.round(d / 100.0), 0, 255).astype(np.uint8)
    header = {"format": 2, "kind": "shore", "x0": x0, "z0": z0, "cell": SHORE_CELL, "w": int(q.shape[1]), "h": int(q.shape[0]), "quantum": 100.0, "maxM": 25500.0}
    hb = json.dumps(header, separators=(",", ":")).encode()
    hb += b" " * (-(len(hb) + 8) % 4)
    data = b"PPW1" + struct.pack("<I", len(hb)) + hb + q.tobytes()
    (ROOT / "public" / "world" / "shore.ppz").write_bytes(gzip.compress(data, 9, mtime=0))
    print(f"  shore field {q.shape[1]}x{q.shape[0]} @ {SHORE_CELL:.0f} m", flush=True)


def write_backdrop(band, coast) -> None:
    """Australian east coast backdrop in game metres: land band polygons and the coastline (for beaches/cliffs)."""
    import gzip
    band = shapely.simplify(band, 60.0)
    rings = [[round(v) for v in np.asarray(r.coords)[:-1].ravel()] for q in shapely.get_parts(band) if q.geom_type == "Polygon" for r in [q.exterior, *q.interiors]]
    holes = [0 if i == 0 else 1 for q in shapely.get_parts(band) if q.geom_type == "Polygon" for i in range(1 + len(q.interiors))]
    lines = [[round(v) for v in np.asarray(l.coords).ravel()] for l in shapely.get_parts(shapely.simplify(coast, 40.0)) if l.geom_type == "LineString"]
    doc = {"format": 2, "kind": "backdrop", "rings": rings, "hole": holes, "coast": lines}
    (ROOT / "public" / "world" / "backdrop.ppz").write_bytes(gzip.compress(json.dumps(doc, separators=(",", ":")).encode(), 9, mtime=0))
    print(f"  backdrop: {len(rings)} rings, {sum(len(r) for r in rings) // 2} points; coast {sum(len(l) for l in lines) // 2} points", flush=True)


def footprint(z: Zone, p: Place) -> tuple[shapely.Geometry, shapely.Geometry]:
    """(land, land + reef + lagoon) in local real metres."""
    land_ll, reef_ll, *_rest = collect_layers(p)
    to_m = lambda g: shapely.transform(g, lambda c: np.column_stack(z.to_local(c[:, 0], c[:, 1])))
    land, reef = to_m(land_ll), to_m(reef_ll)
    fp = shapely.union_all([land, reef])
    # The lagoon, bays and inner waters belong to the place: wrap the parts in a concave hull, then fill holes.
    fp = shapely.union_all([fp, shapely.concave_hull(fp, ratio=0.25 if z.id in ATOLLS else 0.15)])
    fp = polygons_only(shapely.make_valid(fp))
    fp = shapely.union_all([shapely.Polygon(q.exterior) for q in shapely.get_parts(fp) if q.geom_type == "Polygon"])
    return land, fp


def sydney_ellipse(z: Zone, cfg: dict) -> shapely.Geometry:
    (clon, clat), (a, b) = cfg["center"], cfg["semiAxesM"]
    ce, cn = z.to_local(clon, clat)
    return shapely.affinity.scale(shapely.Point(float(ce), float(cn)).buffer(1.0, 64), a, b)


def to_game(z: Zone, g):
    return shapely.make_valid(shapely.transform(shapely.segmentize(g, 300.0), lambda c: np.column_stack(z.local_to_game(c[:, 0], c[:, 1]))))


def au_mainland() -> shapely.Geometry:
    parts = []
    for k, b in AU_STRIPS.items():
        t = overture("aucoast-" + k, "base", "land", b, ["subtype", "class", "geometry", "bbox"], pc.field("subtype") == "land")
        for g in shapely.from_wkb(t["geometry"].to_numpy(zero_copy_only=False)):
            if g is not None and g.geom_type in ("Polygon", "MultiPolygon"):
                g = shapely.make_valid(shapely.transform(g, to360))
                parts.append(shapely.intersection(g, shapely.box(*b)))
    land = shapely.union_all(parts)
    land = shapely.simplify(land, 0.002)  # ≈ 200 m real: a backdrop
    return polygons_only(shapely.intersection(land, shapely.box(140.0, AU_LAT[0], 155.0, AU_LAT[1])))


def coast_band(land: shapely.Geometry) -> tuple[shapely.Geometry, shapely.Geometry]:
    """The seaward coastline (without the straight edges of the download strips) and land behind it."""
    biggest = max(shapely.get_parts(land), key=lambda g: g.area)
    cuts = shapely.union_all([shapely.box(*b).boundary for b in AU_STRIPS.values()] + [shapely.box(140.0, AU_LAT[0], 155.0, AU_LAT[1]).boundary])
    coast = shapely.difference(biggest.exterior, shapely.buffer(cuts, 0.01))
    band = shapely.intersection(land, shapely.buffer(coast, AU_INLAND_KM / 111.0, quad_segs=4))
    return coast, polygons_only(shapely.make_valid(band))


def main() -> int:
    places = json.load(open(PLACES))["places"]
    zones = load_zones(places)
    ok = True
    report: list[str] = []
    lands: dict[str, shapely.Geometry] = {}
    real_fp: dict[str, shapely.Geometry] = {}
    for zn, raw in zip(zones, places):
        p = Place(raw)
        land, fp = footprint(zn, p)
        if zn.id == "au":  # only the harbour ellipse is 1:1; the rest of the bake becomes backdrop
            ell = sydney_ellipse(zn, raw["world"]["portZoneEllipse"])
            land, fp = shapely.intersection(land, ell), ell
        lands[zn.id] = land; real_fp[zn.id] = fp
        zn.land_real, zn.footprint_real = land, fp
        zp = shapely.buffer(to_game(zn, fp), ZONE_MARGIN_M, quad_segs=8) if ZONE_MARGIN_M > 0 else to_game(zn, fp)
        zn.polygon = shapely.union_all([shapely.Polygon(q.exterior) for q in shapely.get_parts(zp) if q.geom_type == "Polygon"])
        print(f"  zone {zn.id}: {zn.polygon.area / 1e6:,.0f} km² game", flush=True)

    # 1. zones must not overlap; open sea between places (land + reef + lagoon) ≥ 12 km
    game_fp = {z.id: to_game(z, z.footprint_real) for z in zones}
    gaps = []
    for i, a in enumerate(zones):
        for b in zones[i + 1:]:
            gaps.append((game_fp[a.id].distance(game_fp[b.id]), a.id, b.id))
    gaps.sort()
    if gaps[0][0] < MIN_GAP_M:
        ok = False

    # 2. Australian backdrop: first guess of its game extent from an affine fit of anchors
    print("  loading Australian east coast …", flush=True)
    main_ll = au_mainland()
    coast_ll, band_ll = coast_band(main_ll)
    anc = np.array([[z.lon0, z.lat0, z.gx, z.gz] for z in zones])
    A = np.column_stack([anc[:, 0], anc[:, 1], np.ones(len(anc))])
    cx = np.linalg.lstsq(A, anc[:, 2], rcond=None)[0]; cz = np.linalg.lstsq(A, anc[:, 3], rcond=None)[0]
    bx = [c[0] * cx[0] + c[1] * cx[1] + cx[2] for c in ((141, -36), (155, -36), (141, -10), (155, -10))]
    bz = [c[0] * cz[0] + c[1] * cz[1] + cz[2] for c in ((141, -36), (155, -36), (141, -10), (155, -10))]
    print("  solving the ocean field …", flush=True)
    fl = solve_field(zones, (min(bx), min(bz), max(bx), max(bz)))
    det = jacobian_dets(fl)
    folds = int((det >= 0).sum())
    if folds:
        ok = False
    inv = Inverse(fl)
    print(f"  field {fl.nx}x{fl.nz}, game x {fl.x0/1e3:.0f}..{(fl.x0+(fl.nx-1)*fl.step)/1e3:.0f} km, z {fl.z0/1e3:.0f}..{(fl.z0+(fl.nz-1)*fl.step)/1e3:.0f} km; real lon {fl.lon.min():.1f}..{fl.lon.max():.1f}, lat {fl.lat.min():.1f}..{fl.lat.max():.1f}", flush=True)
    for (lo, la) in ((150.7, -35.1), (153.4, -28.0), (146.8, -19.3), (142.5, -10.7)):
        print("   probe", lo, la, inv(np.array([lo]), np.array([la])), flush=True)
    np.savez('/tmp/claude-0/s/082358346817/scratchpad/layout/field.npz', lon=fl.lon, lat=fl.lat, x0=fl.x0, z0=fl.z0, step=fl.step)

    def ll_to_game(g):
        g = shapely.segmentize(g, 0.01)
        def f(c):
            x, z = inv(c[:, 0], c[:, 1])
            return np.column_stack([x, z])
        return shapely.make_valid(shapely.transform(g, f))

    au = next(z for z in zones if z.id == "au")
    au_ell_ll = shapely.transform(au.footprint_real, lambda c: np.column_stack(au.from_local(c[:, 0], c[:, 1])))
    band_ll = shapely.difference(band_ll, au_ell_ll)
    coast_ll = shapely.difference(coast_ll, au_ell_ll)
    band_g = ll_to_game(band_ll)
    coast_g = ll_to_game(coast_ll)
    coast_real_km = sum(
        float(np.sum(np.hypot(np.diff(np.asarray(l.coords)[:, 0]) * kx(float(np.mean(np.asarray(l.coords)[:, 1]))), np.diff(np.asarray(l.coords)[:, 1]) * KY)))
        for l in shapely.get_parts(coast_ll)) / 1000
    coast_game_km = coast_g.length / 1000
    bd_gap = min((band_g.distance(game_fp[z.id]), z.id) for z in zones if z.id != "au")
    if bd_gap[0] < MIN_GAP_M:
        ok = False

    # 3. local scale of the ocean field: game metres per real metre (√|det|⁻¹), over sea and over the GBR box
    sc = 1 / np.sqrt(np.abs(det))
    cxs, czs = np.meshgrid(fl.xs()[:-1] + fl.step / 2, fl.zs()[:-1] + fl.step / 2)
    lon_c = 0.25 * (fl.lon[:-1, :-1] + fl.lon[1:, :-1] + fl.lon[:-1, 1:] + fl.lon[1:, 1:])
    lat_c = 0.25 * (fl.lat[:-1, :-1] + fl.lat[1:, :-1] + fl.lat[:-1, 1:] + fl.lat[1:, 1:])
    zone_any = shapely.union_all([z.polygon for z in zones])
    sea = ~shapely.contains_xy(zone_any, cxs, czs)
    gbr = sea & (lon_c > GBR_BOX[0]) & (lon_c < GBR_BOX[2]) & (lat_c > GBR_BOX[1]) & (lat_c < GBR_BOX[3]) & ~shapely.contains_xy(main_ll, lon_c, lat_c)

    # 4. sizes and ranking
    rows = []
    for zn, raw in zip(zones, places):
        land_real_km2 = lands[zn.id].area / 1e6
        land_game = to_game(zn, lands[zn.id])
        rb, gb = real_fp[zn.id].bounds, game_fp[zn.id].bounds
        rows.append({"id": zn.id, "name": raw["name"], "realExt": ((rb[2] - rb[0]) / 1e3, (rb[3] - rb[1]) / 1e3),
                     "gameExt": ((gb[2] - gb[0]) / 1e3, (gb[3] - gb[1]) / 1e3), "realLand": land_real_km2,
                     "gameLand": land_game.area / 1e6, "farScale": zn.far_scale,
                     "landRadius": zn.port.r1 if zn.port is not None else float(max(math.hypot(x - zn.gx, z_ - zn.gz) for x, z_ in shapely.get_coordinates(game_fp[zn.id]))),
                     "nearest": min(((d, b if a == zn.id else a) for d, a, b in gaps if zn.id in (a, b)))})
    by = {r["id"]: r for r in rows}
    ranking_ok = all(by[a]["gameLand"] > by[b]["gameLand"] for a, b in zip(RANKING, RANKING[1:]))
    ok &= ranking_ok

    # 5. write warp.bin and the report
    size = write_bin(OUT_BIN, fl, zones, {"backdrop": {"coastRealKm": coast_real_km, "coastGameKm": coast_game_km}})
    lines = ["# World layout (generated by tools/geo/layout.py)", "",
             f"Ocean stretch {WORLD_STRETCH:.0f}× the approved positions (1 old unit = {WORLD_STRETCH:.0f} m). Zone margin {ZONE_MARGIN_M/1000:.1f} km. Ocean field grid {fl.step/1000:.1f} km, {fl.nx}×{fl.nz} nodes, warp.bin {size/1024:.0f} KB.", "",
             "| Place | Real extent km | Game extent km | Real land km² | Game land km² | Scale | Nearest (open sea) |",
             "|---|---|---|---|---|---|---|"]
    for r in rows:
        zn = next(z for z in zones if z.id == r["id"])
        scale = "1:1 (harbour ellipse); mainland = backdrop" if r["id"] == "au" else (
            "1:1" if r["farScale"] == 1 else f"{r['farScale']} similarity; 1:1 port zone {zn.port.r1/1000:.1f} km, blended by {zn.port.r3/1000:.0f} km")
        lines.append(f"| {r['name']} | {r['realExt'][0]:.1f} × {r['realExt'][1]:.1f} | {r['gameExt'][0]:.1f} × {r['gameExt'][1]:.1f} | {r['realLand']:,.1f} | {r['gameLand']:,.1f} | {scale} | {r['nearest'][0]/1000:.0f} km ({by[r['nearest'][1]]['name']}) |")
    lines += ["", f"Closest pairs: " + ", ".join(f"{by[a]['name']}–{by[b]['name']} {d/1000:.1f} km" for d, a, b in gaps[:4]),
              f"Minimum open sea between places: {gaps[0][0]/1000:.1f} km (required ≥ {MIN_GAP_M/1000:.0f}) — {'OK' if gaps[0][0] >= MIN_GAP_M else 'FAIL'}",
              f"Size ranking {' > '.join(by[i]['name'] for i in RANKING)}: {'OK' if ranking_ok else 'FAIL'}",
              f"Fold check: {folds} folded cells of {det.size} — {'OK' if not folds else 'FAIL'}",
              f"Ocean scale (game m per real m) outside zones: median {np.median(sc[sea]):.4f}, 5–95% {np.percentile(sc[sea], 5):.4f}–{np.percentile(sc[sea], 95):.4f}",
              f"Australian backdrop coast Jervis Bay → Cape York: {coast_real_km:,.0f} km real → {coast_game_km:,.0f} km game; nearest place {by[bd_gap[1]]['name']} at {bd_gap[0]/1000:.0f} km; inside the field bounds: {'yes' if band_g.within(shapely.box(fl.x0, fl.z0, fl.x0 + (fl.nx-1)*fl.step, fl.z0 + (fl.nz-1)*fl.step)) else 'NO'}",
              f"Reserved Great Barrier Reef box {GBR_BOX}: {int(gbr.sum())} sea cells, game scale median {np.median(sc[gbr]):.4f} (min {sc[gbr].min():.4f})" if gbr.any() else "GBR box: no sea cells"]
    OUT_MD.write_text("\n".join(lines) + "\n")
    print("\n".join(lines))
    SHOTS.mkdir(parents=True, exist_ok=True)
    json.dump({"landRadius": {r["id"]: round(r["landRadius"]) for r in rows}}, open(SHOTS / "layout-meta.json", "w"))
    write_land_radius({r["id"]: r["landRadius"] for r in rows})
    land_all = shapely.union_all([to_game(z, lands[z.id]) for z in zones] + [band_g])
    write_shore(land_all, fl)
    write_backdrop(band_g, coast_g)

    # 6. pictures
    SHOTS.mkdir(parents=True, exist_ok=True)
    draw_layout(zones, game_fp, {z.id: to_game(z, lands[z.id]) for z in zones}, band_g, coast_g, fl, places)
    for zid in ("nc", "fj"):
        draw_normalised(next(z for z in zones if z.id == zid), lands[zid], to_game(next(z for z in zones if z.id == zid), lands[zid]))
    return 0 if ok else 1


# ---------------------------------------------------------------------------------------------

def svg_path(g, tf, simplify=0.0) -> str:
    out = []
    if simplify:
        g = shapely.simplify(g, simplify)
    for poly in shapely.get_parts(g):
        if poly.geom_type == "Polygon":
            rs = [poly.exterior, *poly.interiors]
        elif poly.geom_type in ("LineString", "LinearRing"):
            rs = [poly]
        else:
            continue
        for ring in rs:
            c = np.asarray(ring.coords)
            if len(c) < 2:
                continue
            out.append("M" + "L".join(f"{a:.1f},{b:.1f}" for a, b in tf(c)) + ("Z" if poly.geom_type == "Polygon" else ""))
    return "".join(out)


def render(svg: str, png: Path, w: int, h: int) -> None:
    tmp = png.with_suffix(".svg"); tmp.write_text(svg)
    js = ("const fs=require('fs');const {chromium}=require('playwright');(async()=>{"
          f"const s=fs.readFileSync('{tmp}');const b=await chromium.launch({{args:['--disable-gpu']}});"
          f"const p=await b.newPage({{viewport:{{width:{w},height:{h}}},deviceScaleFactor:2}});"
          "await p.setContent('<body style=margin:0><img src=\"data:image/svg+xml;base64,'+s.toString('base64')+'\" style=display:block>');"
          f"await p.waitForTimeout(800);await p.screenshot({{path:'{png}',timeout:120000}});await b.close()}})()")
    subprocess.run(["node", "-e", js], check=True, cwd=ROOT, timeout=300)


def draw_layout(zones, fp, land, band, coast, fl, places):
    allg = shapely.union_all([*fp.values(), band])
    b = allg.bounds
    pad = 15000
    x0, z0, x1, z1 = b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad
    W = 1300; s = W / (x1 - x0); H = int((z1 - z0) * s) + 70
    tf = lambda c: np.column_stack([(c[:, 0] - x0) * s, (c[:, 1] - z0) * s])
    o = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" style="background:#eadfc6;font-family:Helvetica,Arial,sans-serif">']
    for gx in range(int(x0 // 50000) * 50000, int(x1) + 1, 50000):
        o.append(f'<line x1="{(gx-x0)*s:.0f}" y1="0" x2="{(gx-x0)*s:.0f}" y2="{H-70}" stroke="#d3c5a3"/>')
    for gz in range(int(z0 // 50000) * 50000, int(z1) + 1, 50000):
        o.append(f'<line x1="0" y1="{(gz-z0)*s:.0f}" x2="{W}" y2="{(gz-z0)*s:.0f}" stroke="#d3c5a3"/>')
    o.append(f'<path d="{svg_path(band, tf, 300)}" fill="#a7b38a" stroke="none" fill-rule="evenodd"/>')
    o.append(f'<path d="{svg_path(coast, tf, 300)}" fill="none" stroke="#4f5f3a" stroke-width="0.8"/>')
    for z in zones:
        o.append(f'<path d="{svg_path(z.polygon, tf, 200)}" fill="none" stroke="#8a7a55" stroke-width="0.6" stroke-dasharray="3 3"/>')
        o.append(f'<path d="{svg_path(fp[z.id], tf, 100)}" fill="#a9d3cf" stroke="#3d8f8a" stroke-width="0.5" fill-rule="evenodd"/>')
        o.append(f'<path d="{svg_path(land[z.id], tf, 100)}" fill="#5f8f4e" stroke="#2f4f27" stroke-width="0.4" fill-rule="evenodd"/>')
        bb = fp[z.id].bounds
        name = next(p["name"] for p in places if p["id"] == z.id)
        o.append(f'<text x="{((bb[0]+bb[2])/2-x0)*s:.0f}" y="{(bb[3]-z0)*s+22:.0f}" text-anchor="middle" font-size="15" fill="#3a2f1d" stroke="#ebdfc5" stroke-width="4" paint-order="stroke">{name}</text>')
    lb = band.bounds
    o.append(f'<text x="{(lb[0]-x0)*s+4:.0f}" y="{(lb[1]-z0)*s-6:.0f}" font-size="14" fill="#4f5f3a">Australian east coast backdrop (ocean scale)</text>')
    o.append(f'<text x="12" y="{H-40}" font-size="14" fill="#3a2f1d">Game layout: approved positions × {WORLD_STRETCH:.0f}. Dark green land and teal reef/lagoon at their exact local maps (1:1, or similarity for Grande Terre and Viti Levu); dashed: zone edge (+{ZONE_MARGIN_M/1000:.1f} km).</text>')
    o.append(f'<text x="12" y="{H-18}" font-size="14" fill="#3a2f1d">Olive: Australian coast from Jervis Bay to Cape York through the ocean warp (not explorable). Grid 50 km. World {(x1-x0)/1000:.0f} × {(z1-z0)/1000:.0f} km.</text></svg>')
    render("\n".join(o), SHOTS / "layout.png", W, H)


def draw_normalised(z: Zone, land_real, land_game):
    """Real outline (red) vs game outline (green), each scaled to unit area about its own centroid."""
    def norm(g, flip):
        c = g.centroid; k = 1 / math.sqrt(g.area)
        g = shapely.affinity.translate(g, -c.x, -c.y)
        return shapely.affinity.scale(g, k, -k if flip else k, origin=(0, 0))
    big = lambda g: max(shapely.get_parts(g), key=lambda q: q.area)
    r = norm(big(land_real), True)     # north up: flip real y
    g = norm(big(land_game), False)    # game z points south = screen down
    b = shapely.union_all([r, g]).bounds
    W, H = 1000, 1000
    s = 0.9 * min(W / (b[2] - b[0]), (H - 60) / (b[3] - b[1]))
    tf = lambda c: np.column_stack([(c[:, 0] - b[0]) * s + 0.05 * W, (c[:, 1] - b[1]) * s + 0.05 * H])
    iou = r.intersection(g).area / r.union(g).area
    o = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" style="background:#f4efe3;font-family:Helvetica,Arial,sans-serif">',
         f'<path d="{svg_path(g, tf)}" fill="#5f8f4e" fill-opacity="0.55" stroke="#2f4f27" stroke-width="1"/>',
         f'<path d="{svg_path(r, tf)}" fill="none" stroke="#d0302a" stroke-width="1.6"/>']
    pe, pn = 0.0, 0.0  # port (anchor) marker in the game outline
    gb = big(land_game).centroid
    px = (z.gx - gb.x) / math.sqrt(big(land_game).area)
    pz = (z.gz - gb.y) / math.sqrt(big(land_game).area)
    pp = tf(np.array([[px, pz]]))[0]
    o.append(f'<circle cx="{pp[0]:.0f}" cy="{pp[1]:.0f}" r="6" fill="none" stroke="#1d3d8f" stroke-width="2"/>')
    o.append(f'<text x="16" y="{H-36}" font-size="17" fill="#222">{z.name}: red = real coastline, green = game, both normalised to equal area about their centroids.</text>')
    o.append(f'<text x="16" y="{H-14}" font-size="17" fill="#222">Shape overlap (IoU) {iou:.3f}. Blue ring: 1:1 port zone. Far scale {z.far_scale}.</text></svg>')
    render("\n".join(o), SHOTS / f"normalised-{z.id}.png", W, H)
    print(f"  {z.id}: normalised outline IoU {iou:.3f}")


if __name__ == "__main__":
    sys.exit(main())
