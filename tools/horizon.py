"""Hent et 40 × 40 km bakgrunnsterreng fra Kartverket for flyvisning."""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from fetch_terrain import get_tile, latlon_to_utm33

ROOT = Path(__file__).resolve().parents[1]


def fetch(m):
    x, y = latlon_to_utm33(m['lat'], m['lon'])
    x, y = round(x + m.get('dx', 0)), round(y + m.get('dy', 0))
    h = get_tile(x-20000, y-20000, x+20000, y+20000, 625, 625)
    if not np.isfinite(h).any() or np.nanmax(h) < 10:
        raise ValueError('Mangler høyder for ' + m['slug'])
    # To byte per høyde og bilineær filtrering i WebGL. Hav lagres som null.
    dm = np.rint(np.maximum(np.nan_to_num(h), 0) * 10).astype(np.uint16)
    pixels = np.stack([dm >> 8, dm & 255, np.zeros_like(dm)], axis=-1)
    dest = ROOT / 'site' / m['slug'] / 'horizon.png'
    Image.fromarray(pixels.astype(np.uint8)).save(dest, optimize=True)
    print(m['slug'], dest.stat().st_size, 'bytes', flush=True)


if __name__ == '__main__':
    for mountain in json.loads((ROOT / 'fjell.json').read_text()):
        if not sys.argv[1:] or mountain['slug'] in sys.argv[1:]:
            fetch(mountain)
