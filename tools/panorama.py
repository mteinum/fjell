"""Bygger flyvisningens fjernterreng og satellittbilder for hvert fjell.

  uv run --python 3.12 --with rasterio --with numpy --with pillow tools/panorama.py [slug ...] [--select] [--cache DIR]

For hvert fjell lages tre filer i site/<slug>/ pluss en kildefil:

  panorama.png          høyder i desimeter (R = høy byte, G = lav byte) på et rutenett som er tettest
                        rundt flyet: 32 m ruter ut til 8,2 km fra midten, så 64 m til 16,4 km,
                        128 m til 32,8 km og 256 m til 65,5 km. 1281 x 1281 punkter, nord øverst.
                        web/app.js (gridKm/gridUV) bruker nøyaktig samme inndeling.
  panorama-summer.webp  Sentinel-2 over REGION_KM x REGION_KM km rundt midten, nord øverst.
  panorama-winter.webp  samme utsnitt om vinteren.
  sources.txt           kilder, med scene-ID og dato for hvert opptak.

Terreng: Kartverkets NHM DTM ut til 32,8 km fra midten. Utenfor det, og der Kartverket ikke har data
(over grensa og langt til havs), brukes Copernicus WorldDEM-90. Overgangen glattes over 6 km.

Satellitt: utsnittet krysser ofte grensene mellom Sentinel-2-ruter. Da settes naborutene fra samme
dag og satellitt sammen. Opptakene velges per fjell (--select): helst datoen det lokale bildet
(summer.webp/winter.webp) allerede bruker, ellers den dagen i sesongen med full dekning og minst
sky i utsnittet. Valget lagres i data/satellite.json under "region", så byggingen kan gjentas.
Mangler dekning i en eneste piksel, avbrytes det: hull fylles aldri med svart eller oppdiktede farger.
"""
import argparse
import fcntl
import json
import sys
import urllib.request
from pathlib import Path

import numpy as np
import rasterio
from PIL import Image
from rasterio.transform import from_bounds
from rasterio.vrt import WarpedVRT
from rasterio.features import rasterize
from rasterio.warp import Resampling, reproject, transform, transform_bounds

from fetch_terrain import get_tile
from satellite import CRS, ROOT, crop

SCENE_FILE = ROOT / 'data/satellite.json'
MOUNTAINS = json.loads((ROOT / 'fjell.json').read_text())
WORLDDEM = 'https://copernicus-dem-90m.s3.eu-central-1.amazonaws.com'
STAC = 'https://earth-search.aws.element84.com/v1/search'
ENV = dict(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', GDAL_HTTP_TIMEOUT='90', GDAL_HTTP_MAX_RETRY='4', GDAL_HTTP_RETRY_DELAY='3',
           AWS_NO_SIGN_REQUEST='YES', CPL_VSIL_CURL_ALLOWED_EXTENSIONS='.tif')

# Rutenettet i panorama.png. Må stemme med gridKm/gridUV i web/app.js.
STEPS = np.repeat([32, 64, 128, 256], [256, 128, 128, 128])
GRID = np.r_[-np.cumsum(STEPS)[::-1], 0, np.cumsum(STEPS)]        # meter fra midten, 1281 verdier
FAR = int(GRID[-1])                                               # 65 536 m: ytterkanten av fjernterrenget
NEAR = 32_768                                                     # Kartverket-data ut hit
REGION_KM = 64                                                    # satellittbildets bredde; FJELL.panoramaRegion på siden
REGION_PX = 2000
SEASONS = {'summer': ['visual'], 'winter': ['red', 'green', 'blue']}
WINDOWS = {'summer': [('06-25', '09-05')], 'winter': [('02-12', '04-05')]}
YEARS = {'summer': [2025, 2024, 2023], 'winter': [2026, 2025, 2024]}
CLOUDY = (3, 8, 9, 10)                                            # SCL: skyskygge, sky (middels/høy), cirrus


def box(center, half):
    x, y = center
    return x - half, y - half, x + half, y + half


# ---------- terreng ----------
def local_dem(center, cache):
    """Kartverkets DTM ut til NEAR, 32 m ruter. Hentes med 16 m og midles, så høydene ikke blir tilfeldige enkeltpunkter."""
    file = cache / 'dtm32.npy'
    if file.exists():
        return np.load(file)
    x, y = center
    tiles = [[get_tile(x + i * NEAR, y - (j + 1) * NEAR, x + (i + 1) * NEAR, y - j * NEAR, 2048, 2048) for i in (-1, 0)] for j in (-1, 0)]
    fine = np.block(tiles)                                            # 4096 x 4096, nord øverst
    with np.errstate(invalid='ignore'), __import__('warnings').catch_warnings():
        __import__('warnings').simplefilter('ignore')
        data = np.nanmean(fine.reshape(2048, 2, 2048, 2), axis=(1, 3)).astype(np.float32)   # NaN bare der alle fire mangler
    np.save(file, data)
    return data


def outer_dem(center, cache, size=1024):
    """Copernicus WorldDEM-90 over hele fjernterrenget. Ruter som bare er hav finnes ikke i arkivet: der er høyden 0."""
    file = cache / 'worlddem.npy'
    if file.exists():
        return np.load(file)
    bounds = box(center, FAR)
    west, south, east, north = transform_bounds(CRS, 'EPSG:4326', *bounds, densify_pts=21)
    target = np.zeros((size, size), np.float32)
    transform = from_bounds(*bounds, size, size)
    used = []
    with rasterio.Env(**ENV):
        for lat in range(int(np.floor(south)), int(np.floor(north)) + 1):
            for lon in range(int(np.floor(west)), int(np.floor(east)) + 1):
                ns, ew = ('N' if lat >= 0 else 'S'), ('E' if lon >= 0 else 'W')
                name = f'Copernicus_DSM_COG_30_{ns}{abs(lat):02d}_00_{ew}{abs(lon):03d}_00_DEM'
                try:
                    src = rasterio.open(f'{WORLDDEM}/{name}/{name}.tif')
                except rasterio.errors.RasterioIOError:
                    continue                                           # bare hav
                with src:
                    part = np.full((size, size), np.nan, np.float32)
                    reproject(rasterio.band(src, 1), part, dst_transform=transform, dst_crs=CRS, dst_nodata=np.nan,
                              resampling=Resampling.bilinear)
                target = np.where(np.isnan(part), target, part)
                used.append(name)
    if not used:
        raise SystemExit('Fant ingen WorldDEM-ruter')
    np.save(file, target)
    return target


def sample(grid, half, xs, ys):
    """Bilineær avlesning av et kvadratisk raster (nord øverst) som dekker ±half meter, i punktene (xs øst, ys sør)."""
    n = len(grid)
    def index(v):
        pos = np.clip((v + half) / (2 * half) * n - .5, 0, n - 1)
        i = np.minimum(pos.astype(int), n - 2)
        return i, (pos - i).astype(np.float32)
    (i, fx), (j, fy) = index(xs), index(ys)
    rows = grid[j] * (1 - fy[:, None]) + grid[j + 1] * fy[:, None]
    return rows[:, i] * (1 - fx) + rows[:, i + 1] * fx


def panorama_terrain(inner, outer):
    far = sample(outer, FAR, GRID, GRID)
    near = sample(np.where(np.isnan(inner), -1e6, inner), NEAR, GRID, GRID)     # NaN smitter ikke: punkter nær hull forkastes under
    margin = np.maximum(np.abs(GRID[:, None]), np.abs(GRID[None, :]))
    weight = np.clip((margin - (NEAR - 6_500)) / 6_000, 0, 1)                   # 0 = Kartverket, 1 = WorldDEM; ferdig 500 m før kanten
    weight = np.where(near < -500, 1, weight)                                   # uten Kartverket-data: WorldDEM
    h = np.where(weight >= 1, far, near * (1 - weight) + far * weight)
    dm = np.rint(np.clip(h, 0, 6000) * 10).astype(np.uint16)
    return Image.fromarray(np.stack([dm >> 8, dm & 255, np.zeros_like(dm)], axis=-1).astype(np.uint8)), float(h.max())


# ---------- satellitt ----------
def search(bounds, start, end):
    west, south, east, north = transform_bounds(CRS, 'EPSG:4326', *bounds, densify_pts=21)
    body = {'collections': ['sentinel-2-l2a'], 'bbox': [west, south, east, north], 'datetime': f'{start}T00:00:00Z/{end}T23:59:59Z', 'limit': 100}
    items, url = [], STAC
    while url:
        req = urllib.request.Request(url, json.dumps(body).encode(), {'Content-Type': 'application/json'})
        page = json.load(urllib.request.urlopen(req, timeout=90))
        items += page['features']
        nxt = next((l for l in page.get('links', []) if l['rel'] == 'next'), None)
        url, body = (nxt['href'], nxt.get('body', body)) if nxt else (None, body)
    return items


def item_by_id(scene):
    req = urllib.request.Request(STAC, json.dumps({'collections': ['sentinel-2-l2a'], 'ids': [scene]}).encode(), {'Content-Type': 'application/json'})
    found = json.load(urllib.request.urlopen(req, timeout=90))['features']
    if not found:
        raise SystemExit(f'Fant ikke {scene} i arkivet')
    return found[0]


def warp(item, asset, bounds, size, resampling):
    with rasterio.open(item['assets'][asset]['href']) as src, \
         WarpedVRT(src, crs=CRS, transform=from_bounds(*bounds, size, size), width=size, height=size,
                   resampling=resampling, src_nodata=0, nodata=0) as vrt:
        return vrt.read()


def day(item):
    return item['id'].split('_')[2]                                       # opptaksdato; to satellitter samme dag kan utfylle hverandre


def outline_share(items, bounds, n=96):
    """Hvor stor del av utsnittet omrissene til rutene dekker (fra katalogen, uten å lese bildedata)."""
    west, south, east, north = transform_bounds(CRS, 'EPSG:4326', *bounds, densify_pts=21)
    xs, ys = np.meshgrid(np.linspace(bounds[0], bounds[2], n), np.linspace(bounds[3], bounds[1], n))
    lon, lat = transform(CRS, 'EPSG:4326', xs.ravel(), ys.ravel())
    grid = from_bounds(west - .05, south - .05, east + .05, north + .05, 1024, 1024)
    inside = rasterize([i['geometry'] for i in items], out_shape=(1024, 1024), transform=grid, all_touched=False)
    col, row = ~grid * (np.array(lon), np.array(lat))
    return float(inside[np.clip(row.astype(int), 0, 1023), np.clip(col.astype(int), 0, 1023)].mean())


def footprints(items, bounds):
    """Leser Sentinels klassifisering (SCL) for hver rute: hvor ruta har data, og hvor det er sky.
    Rutene ordnes slik at den som dekker mest kommer først, og bare de som trengs tas med."""
    with rasterio.Env(**ENV):
        scl = {i['id']: warp(i, 'scl', bounds, REGION_PX, Resampling.nearest)[0] for i in items}
    items = sorted(items, key=lambda i: -(scl[i['id']] > 0).mean())
    used, masks, classes = [], [], np.zeros((REGION_PX, REGION_PX), np.uint8)
    for item in items:
        take = (classes == 0) & (scl[item['id']] > 0)
        if not take.any():
            continue
        used.append(item); masks.append(take)
        classes[take] = scl[item['id']][take]
        if classes.all():
            break
    return used, masks, int((classes == 0).sum()), float(np.isin(classes, CLOUDY).mean())


def select(mountain, source, season, bounds, limit, forced=None, listing=False):
    """Finn opptaksdagen: den lokale datoen hvis den holder, ellers den klareste dagen med full dekning."""
    groups = {}
    first = day({'id': source[season]})
    for year in YEARS[season]:
        for a, b in WINDOWS[season]:
            if season == 'winter' and mountain['lat'] > 66: a = '02-20'   # lenger nord står sola for lavt før det
            for item in search(bounds, f'{year}-{a}', f'{year}-{b}'):
                groups.setdefault(day(item), []).append(item)
    d = first
    if first not in groups:                                               # den lokale datoen ligger utenfor vinduet: ta den med likevel
        for item in search(bounds, f'{d[:4]}-{d[4:6]}-{d[6:]}', f'{d[:4]}-{d[4:6]}-{d[6:]}'):
            if day(item) == first: groups.setdefault(first, []).append(item)
    if forced:                                                            # dato valgt for hånd etter gjennomsyn
        if forced not in groups:
            groups[forced] = [i for i in search(bounds, f'{forced[:4]}-{forced[4:6]}-{forced[6:]}', f'{forced[:4]}-{forced[4:6]}-{forced[6:]}')]
        used, masks, cover, cloud = footprints(groups[forced], bounds)
        if cover:
            raise RuntimeError(f'{forced}: {cover} piksler uten data')
        return used, masks
    whole = [k for k in groups if outline_share(groups[k], bounds) > .9995]
    rank = lambda key: (key != first, np.mean([i['properties']['eo:cloud_cover'] for i in groups[key]]))
    print(f'    {len(whole)} av {len(groups)} dager dekker hele utsnittet', flush=True)
    best = None
    for n, key in enumerate(sorted(whole, key=rank)[:limit]):
        try:
            used, masks, cover, cloud = footprints(groups[key], bounds)
        except Exception as err:                                           # noqa: BLE001
            print(f'    {key}: kunne ikke leses ({err})'); continue
        print(f'    {key}: {len(used)} ruter, {cover} piksler uten data, sky {cloud:.3f}' + ('  (lokal dato)' if key == first else ''), flush=True)
        if cover or listing:
            continue
        # Om vinteren tar klassifiseringen ofte snø for sky, så den lokale datoen får stå med mindre den er tydelig dårlig
        if key == first and cloud <= (.03 if season == 'summer' else .35):
            return used, masks                                            # samme dag som det lokale bildet: ingen skjøt i snø og farger
        if best is None or cloud < best[2] - .004:
            best = (used, masks, cloud)
        if best[2] < .004 and n >= 2:
            break
    if best is None:
        raise RuntimeError(f"Ingen dag med full dekning for {mountain['slug']} {season}")
    return best[:2]


def regional_image(items, masks, season, bounds):
    """Setter rutene sammen. Hver rute bidrar bare der den selv har data; ingen piksler fylles uten kilde."""
    rgb = np.zeros((REGION_PX, REGION_PX, 3), np.float32)
    with rasterio.Env(**ENV):
        for item, mask in zip(items, masks):
            part = np.concatenate([warp(item, band, bounds, REGION_PX, Resampling.bilinear) for band in SEASONS[season]]).transpose(1, 2, 0)
            rgb[mask] = part[mask]
    covered = np.logical_or.reduce(masks)
    if not covered.all():
        raise RuntimeError(f'Ufullstendig dekning: {(~covered).sum()} piksler mangler')
    if season == 'winter':
        # Samme toning som det lokale vinterbildet (tools/satellite.py): behold forskjeller i lys snø
        return np.uint8(255 * np.clip(rgb / 15500, 0, 1) ** .54)
    return rgb.astype(np.uint8)


def local_image(mountain, center, scene, season):
    """Det lokale bildet (summer.webp/winter.webp) fra en ny scene, laget som i tools/satellite.py.
    Dekningen leses fra SCL: helt svarte piksler i dyp skygge er data, ikke hull."""
    with rasterio.Env(**ENV):
        if not crop(center, mountain['extent'], scene, 'SCL').all():
            return None
        bands = ['TCI'] if season == 'summer' else ['B04', 'B03', 'B02']
        rgb = np.concatenate([crop(center, mountain['extent'], scene, b) for b in bands]).transpose(1, 2, 0)
    if season == 'winter':
        rgb = np.uint8(255 * np.clip(rgb / 15500, 0, 1) ** .54)
    return Image.fromarray(rgb)


def sources_text(mountain, region):
    def line(season, label):
        ids = region[season]
        d = ids[0].split('_')[2]
        return f"{label} {d[:4]}-{d[4:6]}-{d[6:]}: " + ' · '.join(ids)
    years = sorted({i.split('_')[2][:4] for s in region.values() for i in s})
    return (
        f"{mountain['name']} · Terreng og satellittbilder / Terrain and satellite imagery\n\n"
        "Kartverket · NHM DTM 1 m · CC BY 4.0\nhttps://hoydedata.no/\n"
        "https://creativecommons.org/licenses/by/4.0/\n\n"
        f"Contains modified Copernicus Sentinel data {', '.join(years)}\nSentinel-2 L2A\n"
        f"{line('summer', 'Sommer / Summer')}\n{line('winter', 'Vinter / Winter')}\n"
        "https://registry.opendata.aws/sentinel-2-l2a-cogs/\n\n"
        "Distant terrain produced using Copernicus WorldDEM-90 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 "
        "provided under COPERNICUS by the European Union and ESA; all rights reserved\n"
        "https://registry.opendata.aws/copernicus-dem/\n")


def build(mountain, cache_root, reselect, limit, forced, listing):
    slug = mountain['slug']
    scenes = json.loads(SCENE_FILE.read_text())
    source = scenes[slug]
    center = source['center_utm33']
    cache = cache_root / slug
    cache.mkdir(parents=True, exist_ok=True)
    site = ROOT / 'site' / slug
    print(slug, flush=True)

    image, top = panorama_terrain(local_dem(center, cache), outer_dem(center, cache))
    image.save(site / 'panorama.png', optimize=True)
    print(f'  terreng: høyeste punkt {top:.0f} m', flush=True)

    bounds = box(center, REGION_KM * 500)
    region = source.get('region', {})
    for season in SEASONS:
        if listing:
            print(f'  {season}:', flush=True)
            try: select(mountain, source, season, bounds, limit, listing=True)
            except RuntimeError: pass
            continue
        if reselect or forced.get(season) or season not in region:
            print(f'  {season}: velger opptak', flush=True)
            items, masks = select(mountain, source, season, bounds, limit, forced.get(season))
        else:
            items, masks, cover, cloud = footprints([item_by_id(scene) for scene in region[season]], bounds)
        rgb = regional_image(items, masks, season, bounds)
        used = [item['id'] for item in items]
        region[season] = used
        Image.fromarray(rgb).save(site / f'panorama-{season}.webp', quality=86, method=6)
        print(f'  {season}: {" + ".join(used)}', flush=True)
        # Det lokale bildet skal være fra samme dag. Bytt scene og lag det på nytt hvis dagen er en annen.
        if day({'id': source[season]}) != day({'id': used[0]}):
            for scene in used:
                local = local_image(mountain, center, scene, season)
                if local is None:
                    continue
                local.save(site / f'{season}.webp', quality=94)
                print(f'  {season}: lokalt bilde byttet fra {source[season]} til {scene}', flush=True)
                source[season] = scene
                break
            else:
                print(f'  ADVARSEL {season}: ingen av rutene dekker det lokale utsnittet; lokalt bilde er fra en annen dag', flush=True)
    if listing:
        return
    source['region'] = region
    with open(SCENE_FILE, 'r+') as f:                                      # flere fjell kan bygges samtidig: lås mens fila skrives
        fcntl.flock(f, fcntl.LOCK_EX)
        scenes = json.load(f)
        scenes[slug] = source
        f.seek(0); f.truncate()
        f.write(json.dumps(scenes, indent=2, ensure_ascii=False) + '\n')
    (site / 'sources.txt').write_text(sources_text(mountain, region))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('mountains', nargs='*')
    parser.add_argument('--select', action='store_true', help='velg opptak på nytt, også der data/satellite.json har et valg')
    parser.add_argument('--limit', type=int, default=12, help='hvor mange dager som vurderes per sesong')
    parser.add_argument('--list', action='store_true', help='bare vis dekning og sky for dagene som vurderes')
    parser.add_argument('--summer', help='bruk denne datoen (ÅÅÅÅMMDD) for sommerbildet')
    parser.add_argument('--winter', help='bruk denne datoen (ÅÅÅÅMMDD) for vinterbildet')
    parser.add_argument('--cache', type=Path, default=ROOT / 'data' / 'panorama-cache')
    args = parser.parse_args()
    failed = []
    for mountain in MOUNTAINS:
        if args.mountains and mountain['slug'] not in args.mountains:
            continue
        try:
            build(mountain, args.cache, args.select, args.limit, {'summer': args.summer, 'winter': args.winter}, args.list)
        except (RuntimeError, OSError) as err:
            print(f"  FEIL {mountain['slug']}: {err}", flush=True)
            failed.append(mountain['slug'])
    if failed:
        sys.exit('Ikke fullført: ' + ', '.join(failed))
