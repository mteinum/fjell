# Fjell

**Norwegian mountains from laser data.** An interactive 3D atlas that builds each mountain layer by layer from the Norwegian Mapping Authority's 1 m laser scans, then lets you fly around it in a glider.

**Live: [fjell.teinum.no](https://fjell.teinum.no/)**

[![Stetind as a 3D model](docs/model.jpg)](https://fjell.teinum.no/stetind/)

| Cockpit | Chase camera |
|---|---|
| ![Glider cockpit over Stetind](docs/cockpit.jpg) | ![Glider seen from the chase camera](docs/chase.jpg) |

## What it does

- **True-scale models.** Each page starts as a flat map, lifts the terrain from the height data, and adds vegetation, rock, snow and water in turn.
- **Summer and winter.** Sentinel-2 satellite imagery can be draped over the model for either season.
- **Glider flight.** A sailplane circles the finished mountain. You can ride in the cockpit with working instruments or follow it from a chase camera, with distant terrain out to about 65 km, clouds, forest, wind sound and radio chatter.
- **No dependencies in the browser.** The site is plain HTML, CSS and JavaScript on WebGL 2. There is no framework, bundler or npm package.
- **Adapts to the machine.** The renderer measures frame time and steps down antialiasing, resolution and geometry when a device cannot keep up. Add `?fps` to any mountain URL to see the meter.
- **Norwegian and English.** The language follows the browser and can be switched on the page.

## Mountains

Stetind, Trollveggen, Segla, Reine, Slogen, Store Skagastølstind, Innerdalstårnet, Kjerag, Otertind, Hornelen, Ersfjordtraversen, Hamperokken, Jiehkkevárri, Store Venjetind, Sørvær, Falketind, Rondslottet and Andotten.

The list lives in [`fjell.json`](fjell.json).

## How it works

```
fjell.json ──► tools/fetch_terrain.py ──► tools/bake.py ──► site/<slug>/terrain.png, mask.png
                  (Kartverket WCS)          (height, sun shadow, water, ambient light)

data/satellite.json ──► tools/satellite.py ──► site/<slug>/summer.webp, winter.webp
                          (Sentinel-2 L2A)

tools/horizon.py, tools/panorama.py ──► distant terrain and regional imagery for the flight view

tools/build.py ──► site/<slug>/index.html, thumbnails, share images, front page
```

- **Height in a texture.** The terrain is resampled to a grid 2000 pixels wide and stored as a 16-bit height in the red and green channels of a PNG, in 5 cm steps. The blue channel holds a baked sun shadow. The vertex shader displaces a flat grid from this texture, so the page downloads images and no mesh.
- **Procedural surface.** Vegetation, rock, scree and snow are chosen in the fragment shader from height, slope and concavity, with noise breaking up the boundaries.
- **Three shader builds.** The terrain shader is compiled in separate variants for the map, the near terrain in flight and the distant terrain. A single combined program pushed graphics drivers into a slow path.
- **Procedural glider.** The sailplane is generated in code from a handful of cross-sections. The cockpit instruments are drawn on a 2D canvas on top of the WebGL view.

## Repository layout

| Path | Contents |
|---|---|
| `web/` | Source for the site: `app.js` (renderer), `cockpit.js` (instruments), `audio.js`, `style.css`, sounds |
| `site/` | The built site, checked in and deployed as is |
| `tools/` | Python and Node scripts that fetch data, bake textures, build pages and record video |
| `data/` | Per-mountain metadata produced by the build, and the Sentinel-2 scene selection |
| `fjell.json` | The mountains: position, extent, sun, tree line, snow line and texts |
| `deploy/`, `.github/` | Deployment over SSH and rsync from GitHub Actions |

Code comments and commit messages are in Norwegian.

## Running it locally

The built site is in the repository, so any static web server will do:

```sh
cd site && python3 -m http.server 8000
```

Then open <http://127.0.0.1:8000/>. The pages must be served over HTTP; opening the files directly does not work.

## Building

You need Python 3 with `numpy` and `Pillow`, Node.js, Google Chrome and `ffmpeg`. The satellite and panorama steps also need `rasterio`.

```sh
python3 -m venv .venv && .venv/bin/pip install numpy pillow

.venv/bin/python tools/build.py              # everything; only fetches data that is missing
.venv/bin/python tools/build.py segla reine  # just these mountains, plus the front page
.venv/bin/python tools/build.py --pages      # HTML only
```

After editing anything in `web/`, run `tools/build.py --pages` and commit `site/` too. CI fails if `site/` is out of date.

### Adding a mountain

1. Add an entry to `fjell.json` with a slug, name, position, extent in kilometres, sun direction, tree line and snow line.
2. Add the same slug to `data/satellite.json` with its centre in UTM 33 and one summer and one winter Sentinel-2 scene ID.
3. Build the satellite textures, then the mountain, then the flight data:

```sh
uv run --python 3.12 --with rasterio --with numpy --with pillow tools/satellite.py <slug>
.venv/bin/python tools/build.py <slug>
.venv/bin/python tools/horizon.py <slug>
uv run --python 3.12 --with rasterio --with numpy --with pillow tools/panorama.py <slug>
.venv/bin/python tools/build.py <slug> --thumbs
```

### Recording video

`tools/record.mjs` drives headless Chrome frame by frame and pipes the frames to `ffmpeg`:

```sh
node tools/record.mjs out.mp4 --web site --page stetind/ --size 1080
node tools/record.mjs --web site --page stetind/ --flight pilot --still cockpit.jpg
node tools/record.mjs --page trollveggen/ --season winter --flight follow --from 98 --width 1280 --height 720 --still winter.jpg
```

Use `--season summer` or `--season winter` for repeatable captures. The recorder checks the selected satellite image and waits for the matching panorama when filming a flight. If required imagery is missing, recording stops with an error. Omit `--season` to allow the site's usual fallback.

## Data and credits

- **Elevation:** NHM DTM 1 m, © [Kartverket](https://hoydedata.no/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- **Lakes and lake names:** [NVE](https://www.nve.no/), the Norwegian Water Resources and Energy Directorate.
- **Satellite imagery:** contains modified Copernicus Sentinel data. The scenes used for each mountain are listed in `site/<slug>/sources.txt`.
- **Sound and music:** generated with ElevenLabs and processed by `tools/lyd.py`.
- **Fonts:** Bricolage Grotesque, IBM Plex Sans and IBM Plex Mono, loaded from Google Fonts.

## License

The code is released under the [MIT License](LICENSE).

The MIT License covers the source code only. The baked terrain and satellite textures in `site/` are derived from the sources above and remain under their terms, which require attribution. The audio files in `web/lyd/` were made for this site; check ElevenLabs' terms before reusing them elsewhere.

Made by [Morten Teinum](https://fjell.teinum.no/).
