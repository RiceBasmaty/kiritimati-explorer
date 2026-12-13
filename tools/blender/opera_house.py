"""
Sydney Opera House (Jørn Utzon, 1973) for Pacific Passage, modelled in Blender
by script and exported to tools/blender/out/opera-house.raw.glb; `npm run models`
quantizes that into public/models/au/opera-house.glb, which the game loads.

    tools/blender/.venv/bin/python tools/blender/opera_house.py [--blend out.blend]

Run it through `npm run models` (which also compresses the GLB). Open the
optional .blend to tweak by hand; the script stays the source of truth.

Style: chunky, smooth, cosy low poly (docs/AUDIT-AND-PLAN.md §3.5). Colours
are palette tokens from src/style/palette.ts, baked into a vertex colour
attribute (linear), so the game draws the model with its shared stylised
material and lighting.

Geometry (metres; Blender X = east, Y = north, Z = up; origin at broadwalk level
on the podium centre line):
  - Shells follow Utzon's spherical solution: each half is a patch of one
    sphere radius, the two halves meet on the ridge circle where the mirrored
    spheres intersect, and the free edges are great-circle arcs (pointed arches).
    Solidify gives them thickness and a warm rim.
  - Per hall, from the harbour (north) inward: a low shell over the northern
    foyer, a higher one, the tallest, then one facing south (Concert Hall
    west, Joan Sutherland Theatre east, slightly smaller); the Bennelong
    restaurant's pair at the south-west corner.
  - Podium with stepped, glazed foyer prows under each hall, the
    Monumental Steps on the south side and the broadwalk round the point.
Sizes follow published dimensions (site ≈ 183 × 120 m, highest shell
≈ 67 m above sea level) and photographs; individual shells are estimates.
"""
from __future__ import annotations

import math
import re
import sys
from pathlib import Path

import bpy  # noqa: I001  (bpy must load before bmesh)
import bmesh
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "tools" / "blender" / "out" / "opera-house.raw.glb"

# ---------------------------------------------------------------------------
# Palette (src/style/palette.ts) → linear RGB, mixed like `shade()` in the game
# ---------------------------------------------------------------------------

_PAL = {m.group(1): int(m.group(2), 16) for m in re.finditer(r"^\s+(\w+): 0x([0-9a-fA-F]{6}),", (ROOT / "src/style/palette.ts").read_text(), re.M)}


def _lin(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def tok(name: str, k: float = 1.0, mix: str | None = None, t: float = 0.0) -> tuple[float, float, float]:
    """Same as shade(token, k, mix, t): lerp in linear space, then scale."""
    def rgb(n: str) -> list[float]:
        h = _PAL[n]
        return [_lin(((h >> s) & 255) / 255) for s in (16, 8, 0)]
    a = rgb(name)
    if mix:
        b = rgb(mix)
        a = [x + (y - x) * t for x, y in zip(a, b)]
    return tuple(min(1.0, x * k) for x in a)  # type: ignore[return-value]


# Colour table. Shell indices are laid out for the solidify material offsets:
# outer 0/1, inner (+2) 2/3, rim (+4) 4/5.
COLORS = [
    tok("whitewash", 1.0),  # 0 tile (gloss)
    tok("whitewash", 0.96, "sand", 0.14),  # 1 tile (matt chevrons)
    tok("sand", 0.86, "rock", 0.3),  # 2 ribbed underside
    tok("sand", 0.8, "rock", 0.35),  # 3 ribbed underside, darker
    tok("sand", 0.9, "timber", 0.32),  # 4 rim
    tok("sand", 0.9, "timber", 0.32),  # 5 rim
    tok("glass", 0.62, "ink", 0.3),  # 6 glass
    tok("glass", 0.8, "whitewash", 0.2),  # 7 glass, lit
    tok("timber", 0.62, "sand", 0.35),  # 8 mullion (bronze)
    tok("sand", 0.8, "timber", 0.3),  # 9 podium wall (granite)
    tok("sand", 0.96, "timber", 0.12),  # 10 paving
    tok("sand", 0.9, "whitewash", 0.35),  # 11 fascia / slab edge
    tok("sand", 0.8, "rock", 0.3),  # 12 hall walls under the shells
    tok("whitewash", 0.86, "rock", 0.3),  # 13 sea wall
    tok("sand", 0.98, "whitewash", 0.3),  # 14 steps
]
TILE, TILE2, RIB, RIB2, RIM, _, GLASS, GLASS2, MULLION, WALL, PAVING, FASCIA, HALL, SEAWALL, STEPS = range(15)

SPHERE_R = 75.2  # Utzon's sphere radius, metres. // VERIFY
PODIUM = 9.0  # podium top above the broadwalk


# ---------------------------------------------------------------------------
# Mesh helpers
# ---------------------------------------------------------------------------

def face(bm: bmesh.types.BMesh, pts: list[Vector], col: int, outward: Vector | None = None) -> None:
    vs = [bm.verts.new(p) for p in pts]
    f = bm.faces.new(vs)
    f.material_index = col
    f.normal_update()
    if outward is not None and f.normal.dot(outward) < 0:
        f.normal_flip()


def prism(bm: bmesh.types.BMesh, ring: list[tuple[float, float]], z0: float, z1: float, side: int, top: int | None) -> None:
    """Extrude a ring (any winding) from z0 to z1; sides outward, top up."""
    area = sum(ring[i][0] * ring[(i + 1) % len(ring)][1] - ring[(i + 1) % len(ring)][0] * ring[i][1] for i in range(len(ring)))
    if area < 0:
        ring = ring[::-1]  # counter-clockwise from above
    for i in range(len(ring)):
        (ax, ay), (bx, by) = ring[i], ring[(i + 1) % len(ring)]
        face(bm, [Vector((ax, ay, z0)), Vector((bx, by, z0)), Vector((bx, by, z1)), Vector((ax, ay, z1))], side)
    if top is not None:
        face(bm, [Vector((x, y, z1)) for x, y in ring], top)


def box(bm: bmesh.types.BMesh, cx: float, cy: float, z0: float, sx: float, sy: float, h: float, side: int, top: int | None = None) -> None:
    prism(bm, [(cx - sx / 2, cy - sy / 2), (cx + sx / 2, cy - sy / 2), (cx + sx / 2, cy + sy / 2), (cx - sx / 2, cy + sy / 2)], z0, z0 + h, side, side if top is None else top)


def inset_north(ring: list[tuple[float, float]], y_from: float, d: float, dx: float = 0.0) -> list[tuple[float, float]]:
    """Pull the north part of a ring (y > y_from) back by d (and in by dx at the chamfers)."""
    xs = [x for x, _ in ring]
    cx = (min(xs) + max(xs)) / 2
    out = []
    for x, y in ring:
        if y > y_from + 0.01:
            y -= d
            x += -dx if x > cx else dx
        out.append((x, y))
    return out


# ---------------------------------------------------------------------------
# Shells
# ---------------------------------------------------------------------------

def sphere_through(a: Vector, b: Vector, c: Vector, R: float, inside: Vector) -> tuple[Vector, float]:
    ab, ac = b - a, c - a
    n = ab.cross(ac)
    cc = a + (n.cross(ab) * ac.length_squared + ac.cross(n) * ab.length_squared) / (2 * n.length_squared)
    rc = (cc - a).length
    r = max(R, rc * 1.08)
    off = math.sqrt(r * r - rc * rc)
    n.normalize()
    o1, o2 = cc + n * off, cc - n * off
    return (o1 if (o1 - inside).length < (o2 - inside).length else o2), r


def slerp_on(o: Vector, r: float, p: Vector, q: Vector, t: float) -> Vector:
    a, b = (p - o).normalized(), (q - o).normalized()
    ang = a.angle(b)
    if ang < 1e-6:
        return p.copy()
    s = math.sin(ang)
    return o + (a * (math.sin((1 - t) * ang) / s) + b * (math.sin(t * ang) / s)) * r


def shell(shells: bmesh.types.BMesh, solid: bmesh.types.BMesh, x0: float, y_tip: float, h: float, y_ped: float, hw: float, y_back: float, z0: float = PODIUM, glass: bool = True) -> None:
    """One shell: both halves sharing the ridge, plus the glass wall in its mouth (in `solid`)."""
    NT, NS = 22, 10
    A = Vector((x0, y_back, z0))
    B = Vector((x0, y_tip, z0 + h))
    facing = 1.0 if y_tip > y_back else -1.0  # +1: mouth to the north
    halves = []
    for side in (-1.0, 1.0):
        C = Vector((x0 + side * hw, y_ped, z0))
        inside = Vector((x0 + side * hw * 0.25, (y_back + y_ped) / 2, z0 + 1))
        o, r = sphere_through(A, B, C, SPHERE_R, inside)
        halves.append((side, C, o, r))
    # Ridge: circle where the half-spheres meet, in the plane x = x0 (same for both halves).
    _, _, o, r = halves[0]
    q = Vector((x0, o.y, o.z))
    rho = math.sqrt(max(r * r - (o.x - x0) ** 2, 1e-6))
    ang_a = math.atan2(A.z - q.z, A.y - q.y)
    ang_b = math.atan2(B.z - q.z, B.y - q.y)
    while ang_b - ang_a > math.pi:
        ang_b -= 2 * math.pi
    while ang_a - ang_b > math.pi:
        ang_b += 2 * math.pi
    ridge = [Vector((x0, q.y + math.cos(ang_a + (ang_b - ang_a) * i / NT) * rho, q.z + math.sin(ang_a + (ang_b - ang_a) * i / NT) * rho)) for i in range(NT + 1)]
    ridge_v = [shells.verts.new(p) for p in ridge]
    for side, C, o, r in halves:
        grid = [[ridge_v[i]] + [shells.verts.new(slerp_on(o, r, ridge[i], C, j / NS)) for j in range(1, NS)] for i in range(NT + 1)]
        cv = shells.verts.new(C)
        for row in grid:
            row.append(cv)
        for i in range(NT):
            col = TILE2 if (i // 2) % 2 else TILE
            for j in range(NS):
                vs = [grid[i][j], grid[i + 1][j], grid[i + 1][j + 1]] + ([grid[i][j + 1]] if j < NS - 1 else [])
                f = shells.faces.new(vs)
                f.material_index = col
                f.normal_update()
                cen = sum((v.co for v in vs), Vector()) / len(vs)
                if f.normal.dot(cen - o) < 0:
                    f.normal_flip()
        # Glass wall hanging in the mouth, recessed under the rim, folded back to the podium.
        if glass:
            edge = [grid[NT][j].co.copy() for j in range(NS + 1)]
            rec = [p - (p - o).normalized() * 1.8 for p in edge]
            setback = [1.5 + 11.0 * (1 - j / NS) ** 1.3 for j in range(NS + 1)]
            bottom = [Vector((p.x, p.y - facing * s, z0)) for p, s in zip(rec, setback)]
            out = Vector((0, facing, 0.2))
            for j in range(NS):
                face(solid, [rec[j], rec[j + 1], bottom[j + 1], bottom[j]], GLASS if j % 2 else GLASS2, out)
                # Mullion down each fold, standing slightly proud of the glass.
                m0, m1 = rec[j], bottom[j]
                w = Vector((side * 0.18, 0, 0))
                face(solid, [m0 - w + out * 0.15, m0 + w + out * 0.15, m1 + w + out * 0.15, m1 - w + out * 0.15], MULLION, out)
            # Transom halfway up.
            for j in range(NS):
                a = rec[j].lerp(bottom[j], 0.5) + out * 0.12
                b = rec[j + 1].lerp(bottom[j + 1], 0.5) + out * 0.12
                face(solid, [a, b, b + Vector((0, 0, 0.35)), a + Vector((0, 0, 0.35))], MULLION, out)


# ---------------------------------------------------------------------------
# Build
# ---------------------------------------------------------------------------

def build() -> tuple[bpy.types.Object, bpy.types.Object]:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    shells = bmesh.new()
    solid = bmesh.new()

    # Broadwalk round the point: paving on a sea wall, rounded at the north end.
    walk = [(-70.0, -100.0), (68.0, -100.0), (68.0, 34.0)]
    for k in range(1, 24):
        a = math.pi * k / 24
        walk.append((-1 + 69 * math.cos(a), 34 + 44 * math.sin(a)))
    walk.append((-70.0, 34.0))
    prism(solid, walk, -3.0, 0.0, SEAWALL, PAVING)

    # Podium: granite walls with a window band and an overhanging fascia slab.
    pod = [(-58.0, -95.0), (56.0, -95.0), (56.0, 30.0), (-58.0, 30.0)]
    prism(solid, pod, 0.0, PODIUM - 0.8, WALL, None)
    for y0, y1 in ((-90, -40), (-30, 25)):
        box(solid, -58.2, (y0 + y1) / 2, 4.2, 0.4, y1 - y0, 1.6, GLASS)
        box(solid, 56.2, (y0 + y1) / 2, 4.2, 0.4, y1 - y0, 1.6, GLASS)
    prism(solid, [(-59.0, -96.0), (57.0, -96.0), (57.0, 30.0), (-59.0, 30.0)], PODIUM - 0.8, PODIUM, FASCIA, PAVING)

    # Glazed foyer prows under each hall's front shell, stepping back in three tiers.
    prows = [
        [(-48.0, 30.0), (-4.0, 30.0), (-4.0, 54.0), (-15.0, 68.0), (-37.0, 68.0), (-48.0, 54.0)],
        [(4.0, 30.0), (46.0, 30.0), (46.0, 52.0), (36.0, 65.0), (14.0, 65.0), (4.0, 52.0)],
    ]
    for ring in prows:
        for k in range(3):
            r = inset_north(ring, 30, 3.2 * k, 1.5 * k)
            z = 3.0 * k
            prism(solid, inset_north(r, 30, 0.7, 0.4), z, z + 2.3, GLASS, None)
            prism(solid, r, z + 2.3, z + 3.0, FASCIA, PAVING)
            # Mullions on the tier glass: short posts along the north faces.
            for i in range(len(r) - 1):
                (ax, ay), (bx, by) = r[i], r[i + 1]
                if ay > 30.5 or by > 30.5:
                    n = max(1, int(math.hypot(bx - ax, by - ay) / 3.0))
                    for t in range(1, n):
                        px, py = ax + (bx - ax) * t / n, ay + (by - ay) * t / n
                        box(solid, px, py, z, 0.3, 0.3, 2.3, MULLION)

    # Halls under the shells (close the gaps between the arched shell bases and the podium).
    box(solid, -26, -6, PODIUM, 26, 66, 10, HALL)
    box(solid, 25, -6, PODIUM, 23, 62, 9, HALL)
    box(solid, -43, -86, PODIUM, 11, 12, 3, WALL)

    # The Monumental Steps down to the forecourt (south), east of the restaurant.
    n = 15
    for k in range(n):
        top = PODIUM * (1 - (k + 1) / n) + 0.01
        box(solid, 14, -95 - 2.0 * k - 1.0, 0.0, 84, 2.0, max(top, 0.05), STEPS)
    box(solid, 0, -137, 0.0, 140, 24, 0.05, PAVING)

    # Concert Hall (west).
    shell(shells, solid, -26, 58, 28, 48, 19, 26)
    shell(shells, solid, -26, 40, 42, 29, 21, 2)
    shell(shells, solid, -26, 18, 55, 5, 22, -28)
    shell(shells, solid, -26, -56, 40, -45, 20, -18)
    # Joan Sutherland Theatre (east).
    shell(shells, solid, 25, 54, 25, 45, 17, 24)
    shell(shells, solid, 25, 37, 38, 27, 19, 1)
    shell(shells, solid, 25, 16, 50, 4, 20, -27)
    shell(shells, solid, 25, -53, 36, -43, 18, -18)
    # Bennelong restaurant (south-west).
    shell(shells, solid, -43, -71, 14, -77, 10, -93)
    shell(shells, solid, -43, -104, 11, -99, 9, -84)

    mats = []
    for i, c in enumerate(COLORS):
        m = bpy.data.materials.new(f"c{i}")
        m.diffuse_color = (*c, 1.0)
        mats.append(m)

    def obj(name: str, bm: bmesh.types.BMesh) -> bpy.types.Object:
        me = bpy.data.meshes.new(name)
        bm.to_mesh(me)
        bm.free()
        for m in mats:
            me.materials.append(m)
        o = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(o)
        return o

    o_shells = obj("shells", shells)
    sol = o_shells.modifiers.new("thickness", "SOLIDIFY")
    sol.thickness = 1.5
    sol.offset = -1.0
    sol.use_rim = True
    sol.use_even_offset = True
    sol.material_offset = 2
    sol.material_offset_rim = 4
    o_solid = obj("podium", solid)
    # Centre the footprint on the origin (the game places the model on the OSM centroid).
    xs = [v.co.x for v in o_solid.data.vertices]
    ys = [v.co.y for v in o_solid.data.vertices]
    shift = Vector((-(min(xs) + max(xs)) / 2, -(min(ys) + max(ys)) / 2, 0))
    for o in (o_shells, o_solid):
        o.data.transform(Matrix.Translation(shift))
    return o_shells, o_solid


def bake(o: bpy.types.Object, smooth_angle: float | None) -> None:
    """Apply modifiers, turn material indices into a linear vertex colour attribute, drop materials."""
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(o.evaluated_get(dg))
    o.modifiers.clear()
    o.data = me
    attr = me.color_attributes.new("Col", "FLOAT_COLOR", "CORNER")
    for p in me.polygons:
        c = (*COLORS[min(p.material_index, len(COLORS) - 1)], 1.0)
        for li in p.loop_indices:
            attr.data[li].color = c
    me.color_attributes.active_color = attr
    me.materials.clear()
    if smooth_angle is None:
        me.shade_flat()
    else:
        me.shade_smooth()
        me.set_sharp_from_angle(angle=smooth_angle)


def main() -> None:
    o_shells, o_solid = build()
    bake(o_shells, math.radians(40))
    bake(o_solid, None)
    tris = sum(len(p.vertices) - 2 for o in (o_shells, o_solid) for p in o.data.polygons)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(OUT),
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_materials="NONE",
        export_vertex_color="ACTIVE",
        export_texcoords=False,
    )
    if "--blend" in sys.argv:
        bpy.ops.wm.save_as_mainfile(filepath=sys.argv[sys.argv.index("--blend") + 1])
    print(f"opera-house: {tris:,} triangles → {OUT.relative_to(ROOT)} ({OUT.stat().st_size / 1024:.0f} KB)")


if __name__ == "__main__":
    main()
