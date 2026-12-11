#!/usr/bin/env python3
"""Henter Kartverkets laserbaserte terrengmodell (NHM DTM, EPSG:25833) for et
utsnitt rundt et fjell og lagrer det som data/<navn>.npy (float32, meter).

Bruk:  .venv/bin/python tools/fetch_terrain.py [--lat 68.1653 --lon 16.5939]
"""
import argparse, io, math, os, sys, time, urllib.parse, urllib.request
import numpy as np
from PIL import Image

WCS = "https://wcs.geonorge.no/skwms1/wcs.hoyde-dtm-nhm-25833"
COVERAGE = "nhm_dtm_topo_25833"


def latlon_to_utm33(lat, lon):
    """WGS84/ETRS89 -> UTM sone 33N (EPSG:25833)."""
    a, f, k0, lon0 = 6378137.0, 1 / 298.257222101, 0.9996, math.radians(15.0)
    e2 = f * (2 - f)
    ep2 = e2 / (1 - e2)
    phi, lam = math.radians(lat), math.radians(lon)
    N = a / math.sqrt(1 - e2 * math.sin(phi) ** 2)
    T = math.tan(phi) ** 2
    C = ep2 * math.cos(phi) ** 2
    A = (lam - lon0) * math.cos(phi)
    M = a * ((1 - e2 / 4 - 3 * e2**2 / 64 - 5 * e2**3 / 256) * phi
             - (3 * e2 / 8 + 3 * e2**2 / 32 + 45 * e2**3 / 1024) * math.sin(2 * phi)
             + (15 * e2**2 / 256 + 45 * e2**3 / 1024) * math.sin(4 * phi)
             - (35 * e2**3 / 3072) * math.sin(6 * phi))
    x = 500000 + k0 * N * (A + (1 - T + C) * A**3 / 6
                           + (5 - 18 * T + T**2 + 72 * C - 58 * ep2) * A**5 / 120)
    y = k0 * (M + N * math.tan(phi) * (A**2 / 2 + (5 - T + 9 * C + 4 * C**2) * A**4 / 24
                                       + (61 - 58 * T + T**2 + 600 * C - 330 * ep2) * A**6 / 720))
    return x, y


def decode_tiff(raw):
    """Flislagt float32-GeoTIFF. Kartverket utelater fliser uten data (hav),
    noe Pillow leser som søppel – så flisene dekodes for hånd. Uten data -> NaN."""
    img = Image.open(io.BytesIO(raw))
    w, h = img.size
    tw, th = img.tag_v2[322], img.tag_v2[323]
    offs, cnts = img.tag_v2[324], img.tag_v2[325]
    cols, rows = -(-w // tw), -(-h // th)
    out = np.full((rows * th, cols * tw), np.nan, np.float32)
    for i, (o, c) in enumerate(zip(offs, cnts)):
        if o and c == tw * th * 4:
            r, q = divmod(i, cols)
            out[r * th:(r + 1) * th, q * tw:(q + 1) * tw] = \
                np.frombuffer(raw, "<f4", tw * th, o).reshape(th, tw)
    out = out[:h, :w].copy()
    out[(out < -100) | (out > 3000)] = np.nan
    return out


def get_tile(x0, y0, x1, y1, w, h):
    q = urllib.parse.urlencode({
        "SERVICE": "WCS", "VERSION": "1.0.0", "REQUEST": "GetCoverage",
        "COVERAGE": COVERAGE, "FORMAT": "GeoTIFF", "CRS": "EPSG:25833",
        "BBOX": f"{x0},{y0},{x1},{y1}", "WIDTH": w, "HEIGHT": h,
    })
    for attempt in range(4):
        try:
            req = urllib.request.Request(f"{WCS}?{q}", headers={"User-Agent": "terrain-fetch/1.0"})
            raw = urllib.request.urlopen(req, timeout=120).read()
            arr = decode_tiff(raw)
            if arr.shape != (h, w):
                raise ValueError(f"uventet størrelse {arr.shape}")
            return arr
        except Exception as e:  # noqa: BLE001
            print(f"  forsøk {attempt + 1} feilet: {e}", file=sys.stderr)
            time.sleep(2 + 3 * attempt)
    raise SystemExit("Klarte ikke å hente data fra Kartverket")


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--name", default="stetind")
    p.add_argument("--lat", type=float, default=68.1653)   # Stetind, Narvik
    p.add_argument("--lon", type=float, default=16.5939)
    p.add_argument("--width-m", type=float, default=8000)   # øst-vest
    p.add_argument("--height-m", type=float, default=6000)  # nord-sør
    p.add_argument("--res", type=float, default=4.0, help="meter per piksel")
    p.add_argument("--dx", type=float, default=0, help="flytt utsnittet østover (m)")
    p.add_argument("--dy", type=float, default=0, help="flytt utsnittet nordover (m)")
    a = p.parse_args()

    cx, cy = latlon_to_utm33(a.lat, a.lon)
    cx, cy = round(cx + a.dx), round(cy + a.dy)
    W, H = int(a.width_m / a.res), int(a.height_m / a.res)
    x0, y1 = cx - a.width_m / 2, cy + a.height_m / 2
    print(f"Senter UTM33: {cx}, {cy}  ->  {W}x{H} px à {a.res} m")

    out = np.zeros((H, W), np.float32)
    T = 1000
    for ty in range(0, H, T):
        for tx in range(0, W, T):
            w, h = min(T, W - tx), min(T, H - ty)
            bx0, by1 = x0 + tx * a.res, y1 - ty * a.res
            print(f"  flis {tx},{ty} ({w}x{h})")
            out[ty:ty + h, tx:tx + w] = get_tile(bx0, by1 - h * a.res, bx0 + w * a.res, by1, w, h)

    os.makedirs("data", exist_ok=True)
    np.save(f"data/{a.name}.npy", out)
    with open(f"data/{a.name}.txt", "w") as f:
        f.write(f"center_utm33={cx},{cy}\nres={a.res}\nsize={W}x{H}\n")
    iy, ix = np.unravel_index(np.nanargmax(out), out.shape)
    print(f"uten data (hav): {np.isnan(out).mean() * 100:.1f} %")
    print(f"min {np.nanmin(out):.1f} m, maks {out.max():.1f} m ved px ({ix},{iy}) "
          f"= {(ix - W / 2) * a.res:+.0f} m øst, {(H / 2 - iy) * a.res:+.0f} m nord for senter")


if __name__ == "__main__":
    main()
