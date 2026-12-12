"""Debug preview: writes shots/geopreview/<id>.png (coarse grid classes shaded by height, coast in red)."""
from __future__ import annotations

import json
import struct
import sys
import zlib
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]

PAL = {0: (20, 85, 122), 1: (236, 214, 166), 2: (150, 193, 92), 3: (63, 122, 70), 4: (190, 180, 170), 5: (154, 148, 140),
       6: (120, 150, 80), 7: (120, 190, 100), 8: (127, 176, 200), 9: (240, 240, 240), 10: (63, 199, 192), 11: (40, 120, 160)}


def read(path: Path):
    b = path.read_bytes()
    n = struct.unpack("<I", b[4:8])[0]
    head = json.loads(b[8:8 + n])
    base = 8 + n + ((-(8 + n)) % 8)
    arr = lambda name: np.frombuffer(b, dtype=head["layers"][name]["dtype"], count=head["layers"][name]["count"], offset=base + head["layers"][name]["offset"])
    return head, arr


def png(path: Path, rgb: np.ndarray):
    h, w, _ = rgb.shape
    raw = b"".join(b"\0" + rgb[y].astype(np.uint8).tobytes() for y in range(h))
    chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b""))


def main(ids):
    out = ROOT / "shots" / "geopreview"
    out.mkdir(parents=True, exist_ok=True)
    for pid in ids:
        head, arr = read(ROOT / "public" / "world" / f"{pid}.bin")
        for g in ("coarse", "fine"):
            L = head["layers"][g + ".height"]
            hgt = arr(g + ".height").reshape(L["h"], L["w"]) * 0.02
            cls = arr(g + ".class").reshape(L["h"], L["w"])
            rgb = np.zeros((L["h"], L["w"], 3))
            for k, c in PAL.items():
                rgb[cls == k] = c
            shade = np.clip(0.75 + 0.04 * hgt, 0.4, 1.4)[..., None]
            rgb = np.clip(rgb * shade, 0, 255)
            png(out / f"{pid}.{g}.png", rgb)
        print(pid, head["stats"], head["bounds"])
    # Montage of coarse previews, each scaled to 280 px.
    tiles = []
    for pid in ids:
        head, arr = read(ROOT / "public" / "world" / f"{pid}.bin")
        L = head["layers"]["coarse.class"]
        cls = arr("coarse.class").reshape(L["h"], L["w"])
        hgt = arr("coarse.height").reshape(L["h"], L["w"]) * 0.02
        n = max(L["w"], L["h"])
        idx = (np.arange(280) * n / 280).astype(int)
        canvas = np.zeros((280, 280, 3))
        sub_c = np.zeros((n, n), dtype=np.uint8)
        sub_h = np.zeros((n, n))
        sub_c[:L["h"], :L["w"]] = cls
        sub_h[:L["h"], :L["w"]] = hgt
        c2, h2 = sub_c[np.ix_(idx, idx)], sub_h[np.ix_(idx, idx)]
        for k, col in PAL.items():
            canvas[c2 == k] = col
        canvas = np.clip(canvas * np.clip(0.75 + 0.04 * h2, 0.4, 1.4)[..., None], 0, 255)
        canvas[:, -2:] = 255
        tiles.append(canvas)
    rows = [np.concatenate(tiles[i:i + 4] + [np.zeros((280, 280, 3))] * (4 - len(tiles[i:i + 4])), axis=1) for i in range(0, len(tiles), 4)]
    png(out / "montage.png", np.concatenate(rows, axis=0))


if __name__ == "__main__":
    main(sys.argv[1:])
