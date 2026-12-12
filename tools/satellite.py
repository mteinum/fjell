"""Build the seasonal WebP textures from the public Sentinel-2 L2A COGs.

Install numpy, Pillow and rasterio, then run python tools/satellite.py [slug ...].
The scene IDs in data/satellite.json are also used for the on-screen credits.
"""
import json
import sys
from pathlib import Path

import numpy as np
import rasterio
from PIL import Image
from rasterio.transform import from_bounds
from rasterio.warp import reproject, Resampling, transform_bounds
from rasterio.windows import Window

ROOT = Path(__file__).resolve().parents[1]
ARCHIVE = 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs'
CRS = 'EPSG:32633'  # Terrain grid in UTM zone 33N


def crop(center, extent, scene, band):
    _, tile, date, *_ = scene.split('_')
    url = f'{ARCHIVE}/{tile[:2]}/{tile[2]}/{tile[3:]}/{date[:4]}/{int(date[4:6])}/{scene}/{band}.tif'
    # Use the baked terrain's center, which can differ from the summit.
    x, y = center
    w, h = [round(km * 1000) for km in extent]
    bounds = x - w/2, y - h/2, x + w/2, y + h/2
    with rasterio.open(url) as src:
        # Read only tiles around the requested area, including an interpolation margin.
        box = src.window(*transform_bounds(CRS, src.crs, *bounds))
        win = Window(int(box.col_off)-2, int(box.row_off)-2, int(box.width)+5, int(box.height)+5)
        pixels = src.read(window=win, boundless=True, fill_value=0)
        out = np.zeros((src.count, h//10, w//10), pixels.dtype)
        reproject(pixels, out, src_transform=src.window_transform(win), src_crs=src.crs,
                  dst_transform=from_bounds(*bounds, w//10, h//10), dst_crs=CRS,
                  resampling=Resampling.bilinear)
        return out


def render(m, sources, season):
    scene = sources[season]
    bands = ['TCI'] if season == 'summer' else ['B04', 'B03', 'B02']
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', GDAL_HTTP_TIMEOUT='35'):
        rgb = np.concatenate([crop(sources['center_utm33'], m['extent'], scene, b)
                              for b in bands]).transpose(1, 2, 0)
    if not rgb.any(axis=2).all():
        raise ValueError(f"Incomplete coverage of {m['slug']} in {scene}")
    if season == 'winter':
        # Preserve differences in bright snow lost in the true colour preview.
        rgb = np.uint8(255 * np.clip(rgb / 15500, 0, 1) ** .54)
    return Image.fromarray(rgb)


if __name__ == '__main__':
    scenes = json.loads((ROOT / 'data/satellite.json').read_text())
    for mountain in json.loads((ROOT / 'fjell.json').read_text()):
        slug = mountain['slug']
        if len(sys.argv) > 1 and slug not in sys.argv[1:]:
            continue
        folder = ROOT / 'site' / slug
        folder.mkdir(parents=True, exist_ok=True)
        for key in ('summer', 'winter'):
            print(slug, key, scenes[slug][key], flush=True)
            render(mountain, scenes[slug], key).save(folder / f'{key}.webp', quality=94)
