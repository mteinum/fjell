#!/usr/bin/env python3
"""Baker data/<navn>.npy til teksturene nettsiden bruker:

  web/terrain.png  R,G = høyde (16 bit, 5 cm trinn)   B = solskygge
  web/mask.png     R = vann (fjord + innsjøer)  G = omgivelseslys  B = konkavitet

Bruk:  .venv/bin/python tools/bake.py [--name stetind --sun-az 290 --sun-el 20]
"""
import argparse
import os
import numpy as np
from PIL import Image

HEIGHT_SCALE = 20.0  # 16-bit verdi per meter (maks 3276 m – holder for hele Norge)


def box_blur(a, r):
    """Boksfilter med radius r piksler (kantene speiles)."""
    p = np.pad(a, r, mode="edge").astype(np.float64)
    c = np.cumsum(p, axis=0)
    c = np.vstack([np.zeros((1, c.shape[1])), c])
    p = (c[2 * r + 1:] - c[:-2 * r - 1]) / (2 * r + 1)
    c = np.cumsum(p, axis=1)
    c = np.hstack([np.zeros((c.shape[0], 1)), c])
    return ((c[:, 2 * r + 1:] - c[:, :-2 * r - 1]) / (2 * r + 1)).astype(np.float32)


def shifted(a, dx, dy, fill):
    """a forskjøvet slik at resultat[y, x] = a[y + dy, x + dx]."""
    H, W = a.shape
    out = np.full_like(a, fill)
    ys0, ys1 = max(0, -dy), min(H, H - dy)
    xs0, xs1 = max(0, -dx), min(W, W - dx)
    if ys0 < ys1 and xs0 < xs1:
        out[ys0:ys1, xs0:xs1] = a[ys0 + dy:ys1 + dy, xs0 + dx:xs1 + dx]
    return out


def sun_shadow(h, res, az_deg, el_deg):
    """1 = sol, 0 = skygge. Marsjerer mot sola og ser om terrenget stikker opp."""
    az, tan_el = np.radians(az_deg), np.tan(np.radians(el_deg))
    sx, sy = np.sin(az), -np.cos(az)          # piksel-retning mot sola (y peker sør)
    reach = int((h.max() - h.min()) / tan_el / res) + 2
    ds = list(range(1, 120)) + list(range(120, 400, 2)) + list(range(400, reach, 4))
    over = np.full_like(h, -1e9)
    for d in ds:
        if d > reach:
            break
        s = shifted(h, int(round(sx * d)), int(round(sy * d)), -1e9)
        np.maximum(over, s - d * res * tan_el - h, out=over)
    soft = np.clip(1.0 - (over + 2.0) / 10.0, 0.0, 1.0)   # myk kant over ~10 m
    return box_blur(soft, 1)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--name", default="stetind")
    p.add_argument("--res", type=float, default=4.0)
    p.add_argument("--data", default="data", help="mappe med <navn>.npy")
    p.add_argument("--out", default="web", help="mappe for terrain.png og mask.png")
    p.add_argument("--sun-az", type=float, default=290.0, help="kompassretning mot sola")
    p.add_argument("--sun-el", type=float, default=20.0, help="solhøyde i grader")
    a = p.parse_args()

    h = np.load(f"{a.data}/{a.name}.npy")
    sea = ~np.isfinite(h) | (h <= 0.02)
    h = np.where(np.isfinite(h), h, 0.0).astype(np.float32)
    h = np.maximum(h, 0.0)

    # Innsjøer er helt flate i terrengmodellen: ingen høydeforskjell i et 7x7-vindu.
    mx, mn = h.copy(), h.copy()
    for d in range(1, 4):
        for dx, dy in ((d, 0), (-d, 0), (0, d), (0, -d), (d, d), (-d, -d), (d, -d), (-d, d)):
            np.maximum(mx, shifted(h, dx, dy, -1e9), out=mx)
            np.minimum(mn, shifted(h, dx, dy, 1e9), out=mn)
    lake = (mx - mn) < 0.012
    # Fjern småflekker (myr, flate sletter): krev at mesteparten av nabolaget er flatt.
    solid = box_blur((sea | lake).astype(np.float32), 8) > 0.6
    water = box_blur(((sea | lake) & solid).astype(np.float32), 2)
    print(f"vann: {water.mean() * 100:.1f} %  (hav {sea.mean() * 100:.1f} %)")

    shadow = sun_shadow(h, a.res, a.sun_az, a.sun_el)
    print(f"i skygge: {(shadow < 0.5).mean() * 100:.1f} %")

    # Konkavitet i to skalaer: hvor mye lavere punktet ligger enn omgivelsene.
    c_small = (box_blur(h, 6) - h) / (6 * a.res)
    c_large = (box_blur(h, 40) - h) / (40 * a.res)
    ao = 1.0 - np.clip(c_small * 1.6 + c_large * 1.4, 0.0, 0.75)
    conc = np.clip(0.5 + c_small * 2.0 + c_large * 1.0, 0, 1)

    os.makedirs(a.out, exist_ok=True)
    h16 = np.clip(np.round(h * HEIGHT_SCALE), 0, 65535).astype(np.uint16)
    u8 = lambda x: np.clip(np.round(x * 255), 0, 255).astype(np.uint8)  # noqa: E731
    Image.fromarray(np.dstack([(h16 >> 8).astype(np.uint8), (h16 & 255).astype(np.uint8), u8(shadow)]),
                    "RGB").save(f"{a.out}/terrain.png", optimize=True)
    # Masken er myk og leses med lineær filtrering, så halv oppløsning holder.
    mask = Image.fromarray(np.dstack([u8(water), u8(ao), u8(conc)]), "RGB")
    mask.resize((h.shape[1] // 2, h.shape[0] // 2), Image.LANCZOS).save(f"{a.out}/mask.png", optimize=True)
    print(f"skrev {a.out}/terrain.png og mask.png  ({h.shape[1]}x{h.shape[0]}, maks {h.max():.0f} m)")
    print(f"PEAK={h.max():.0f}")


if __name__ == "__main__":
    main()
