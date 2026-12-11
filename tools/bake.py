#!/usr/bin/env python3
"""Baker data/<navn>.npy til teksturene nettsiden bruker:

  web/terrain.png  R,G = høyde (16 bit, 5 cm trinn)   B = solskygge
  web/mask.png     R = vann (fjord + innsjøer)  G = omgivelseslys  B = konkavitet

Bruk:  .venv/bin/python tools/bake.py [--name stetind --sun-az 290 --sun-el 20]
"""
import argparse
import json
import os
import urllib.parse
import urllib.request
import numpy as np
from PIL import Image, ImageDraw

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


def grow(h, seeds, tol, level=None, below=None):
    """Fyller utover fra frøene til alle sammenhengende piksler som ligger innen tol meter fra
    vannspeilet til frøet de ble nådd fra. Returnerer masken og vannspeilet per piksel."""
    water = seeds.copy()
    level = np.where(seeds, h, 0.0).astype(np.float32) if level is None else level.astype(np.float32)
    while True:
        added = 0
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            lv = shifted(level, dx, dy, 0.0)
            new = shifted(water, dx, dy, False) & ~water & (h - lv <= tol) & (lv - h <= (tol if below is None else below))
            n = int(new.sum())
            if n:
                water |= new; level = np.where(new, lv, level); added += n
        if not added:
            return water, level


NVE = "https://kart.nve.no/enterprise/rest/services/Innsjodatabase2/MapServer/5/query"


def nve_lakes(data, name, shape, res):
    """Innsjøene i utsnittet fra NVEs innsjødatabase, som liste av (navn, maske). Hentes én gang og
    lagres i data/<navn>.lakes.json. Krever data/<navn>.txt fra fetch_terrain.py; ellers tom liste."""
    meta, cache = f"{data}/{name}.txt", f"{data}/{name}.lakes.json"
    if not os.path.exists(meta):
        return []
    cx, cy = (float(v) for v in open(meta).readline().split("=")[1].split(","))
    H, W = shape
    x0, y1 = cx - W * res / 2, cy + H * res / 2
    if not os.path.exists(cache):
        q = urllib.parse.urlencode({"geometry": f"{x0},{y1 - H * res},{x0 + W * res},{y1}", "geometryType": "esriGeometryEnvelope",
                                    "inSR": 25833, "outSR": 25833, "spatialRel": "esriSpatialRelIntersects",
                                    "outFields": "navn,hoyde,areal_km2", "f": "json"})
        req = urllib.request.Request(f"{NVE}?{q}", headers={"User-Agent": "terrain-fetch/1.0"})
        d = json.loads(urllib.request.urlopen(req, timeout=60).read())
        if "features" not in d:
            raise SystemExit(f"NVE svarte ikke med innsjøer: {str(d)[:200]}")
        json.dump([{"navn": f["attributes"].get("navn"), "rings": f["geometry"]["rings"]} for f in d["features"]], open(cache, "w"))
    out = []
    for f in json.load(open(cache)):
        m = np.zeros(shape, bool)
        for ring in f["rings"]:   # annenhver-regel: ringer inni ringer er holmer
            im = Image.new("1", (W, H), 0)
            ImageDraw.Draw(im).polygon([((x - x0) / res, (y1 - y) / res) for x, y in ring], fill=1)
            m ^= np.asarray(im, bool)
        if m.any():
            out.append((f["navn"] or "uten navn", m))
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
    p.add_argument("--no-nve", action="store_true", help="ikke hent innsjøomriss fra NVE")
    p.add_argument("--lake", action="append", default=[], metavar="ØST,NORD",
                   help="punkt i en innsjø (meter fra kartets midte) som ikke er helt flat i dataene; kan gjentas")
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
    # Mange fjellvann er bare delvis flate i modellen (laseren treffer bølger, is eller bunn), så bare
    # flekker av dem blir funnet over. Solide flekker brukes som frø, og vannet fylles utover derfra så
    # lenge høyden holder seg nær vannspeilet. Vann uten noen flat flekk pekes ut med --lake.
    seeds = lake & (box_blur(lake.astype(np.float32), 4) > 0.9)
    grown, level = grow(h, seeds, 0.6)
    for spec in a.lake:
        east, north = (float(v) for v in spec.split(","))
        H, W = h.shape
        sx, sy = round(W / 2 + east / a.res), round(H / 2 - north / a.res)
        seed = np.zeros(h.shape, bool); seed[sy, sx] = True
        lv = np.full_like(h, float(np.median(h[sy - 3:sy + 4, sx - 3:sx + 4])))
        fill, _ = grow(h, seed, 3.0, lv, below=1.5)   # lite slingringsmonn nedover, så det ikke renner ut i utløpet
        level = np.where(fill & ~grown, lv, level)
        print(f"innsjø ved {spec}: {lv[sy, sx]:.1f} moh., {fill.sum() * a.res * a.res / 1e6:.2f} km²")
        grown |= fill
    # NVEs innsjødatabase har omrisset av alle innsjøer, også dem som ikke er flate i høydemodellen.
    # Omrisset er grovt, så det brukes sammen med høyden: alt innenfor omrisset som ikke stikker opp, og
    # en smal sone utenfor som ligger ved vannspeilet. Vannspeilet er medianhøyden innenfor omrisset.
    labels = []
    if not a.no_nve:
        for navn, m in nve_lakes(a.data, a.name, h.shape, a.res):
            lv = float(np.median(h[m]))
            if lv <= 0.5:
                continue   # ligger i havnivå; håndteres som hav
            near_m = box_blur(m.astype(np.float32), max(2, round(40 / a.res))) > 0.001
            cand = (m & (h <= lv + 4.0)) | (near_m & (np.abs(h - lv) <= 1.0))
            level = np.where(cand & ~grown, lv, level); grown |= cand
            print(f"innsjø (NVE) {navn}: {lv:.1f} moh., {cand.sum() * a.res * a.res / 1e6:.2f} km²")
            if navn != "uten navn":
                # Navnelappen settes på det punktet i vannet som ligger nærmest tyngdepunktet
                ys, xs = np.nonzero(m)
                k = int(np.argmin((ys - ys.mean()) ** 2 + (xs - xs.mean()) ** 2))
                H, W = h.shape
                labels.append({"n": navn, "x": round((xs[k] + 0.5 - W / 2) * a.res / 1000, 3), "z": round((ys[k] + 0.5 - H / 2) * a.res / 1000, 3),
                               "h": round(lv), "a": round(float(m.sum()) * a.res * a.res / 1e6, 3)})
    # Tett igjen feil i dataene midt i vannet (grøfter og hakk under vannspeilet), og gjør vannet helt
    # flatt, så det ikke står igjen kanter i geometrien.
    R = 60
    near = box_blur(grown.astype(np.float32), R)
    closed = box_blur((near > 0.001).astype(np.float32), R) > 0.999
    lv_near = box_blur(np.where(grown, level, 0.0).astype(np.float32), R) / np.maximum(near, 1e-6)
    patch = closed & ~grown & (near > 0.001) & (h <= lv_near + 3.0) & (h >= lv_near - 20.0)
    level = np.where(patch, lv_near, level); grown |= patch
    # Flekker som er helt omsluttet av vann og stikker under fem meter opp, er også feil i dataene (ekte
    # holmer er høyere): finn alt land som henger sammen med kartkanten, resten er hull.
    edge = np.zeros(h.shape, bool); edge[0, :] = edge[-1, :] = edge[:, 0] = edge[:, -1] = True
    wall = np.where(grown, 100.0, 0.0).astype(np.float32)
    outside, _ = grow(wall, edge & ~grown, 1.0, np.zeros_like(wall))
    near = box_blur(grown.astype(np.float32), R)
    lv_near = box_blur(np.where(grown, level, 0.0).astype(np.float32), R) / np.maximum(near, 1e-6)
    hole = ~grown & ~outside & (near > 0.001) & (h <= lv_near + 5.0)
    level = np.where(hole, lv_near, level); grown |= hole
    h = np.where(grown, level, h).astype(np.float32)
    lake |= grown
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
    print("LABELS=" + json.dumps(labels, ensure_ascii=False))
    print(f"LOW={max(0, int(h.min()))} PEAK={h.max():.0f}")


if __name__ == "__main__":
    main()
