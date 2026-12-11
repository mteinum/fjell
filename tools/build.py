#!/usr/bin/env python3
"""Bygger hele nettstedet i site/ fra fjell.json.

  .venv/bin/python tools/build.py              # alt (henter bare data som mangler)
  .venv/bin/python tools/build.py segla reine  # bare disse fjellene (+ forsiden)
  .venv/bin/python tools/build.py --pages      # bare HTML på nytt, ingen baking/bilder
  .venv/bin/python tools/build.py --thumbs     # HTML + forsidebilder, ingen baking

For hvert fjell: hent høydedata (hvis data/<slug>.npy mangler), bak teksturer,
skriv site/<slug>/index.html og ta et forsidebilde. Til slutt skrives forsiden.
"""
import hashlib, html, json, math, os, re, shutil, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PY = sys.executable
BASE_URL = "https://fjell.teinum.no"
FONTS = ('<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n'
         '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,500;12..96,700'
         '&family=IBM+Plex+Sans:wght@400;500&family=IBM+Plex+Mono:wght@400;500&display=swap">')
CREDIT = 'Høydedata: NHM DTM 1 m, © <a href="https://hoydedata.no">Kartverket</a> (CC BY 4.0)'
AUTHOR = 'Morten Teinum · <a href="mailto:morten@teinum.no">morten@teinum.no</a>'
e = html.escape


def ver(*paths):
    """Kort sjekksum av filene (relativt til prosjektroten); brukes som ?v= i lenker."""
    h = hashlib.sha256()
    for p in paths:
        p = os.path.join(ROOT, p)
        h.update(open(p, "rb").read() if os.path.exists(p) else b"")
    return h.hexdigest()[:10]


def run(*cmd):
    r = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True)
    if r.returncode:
        sys.exit(f"FEIL: {' '.join(map(str, cmd))}\n{r.stdout}\n{r.stderr}")
    return r.stdout


def dms(lat, lon):
    f = lambda v: f"{int(v)}°{round((v - int(v)) * 60):02d}′"  # noqa: E731
    return f"{f(lat)}N {f(lon)}Ø"


def num(v):
    return str(v).replace(".", ",")


def steps(m):
    w, h = m["extent"]
    snow = m["snowline"] < m["peak"]
    last = ("Til slutt snøfonner i høyden og vann i " if snow else "Til slutt vann i ") + m["water"] + \
        ". Alt er prosedyrisk, styrt av høyde og helning."
    return [
        {"t": 0.0, "name": "Flatt kart", "text": f"Vi starter med en flat plate på {num(w)} × {num(h)} km."},
        {"t": 1.6, "name": "Laserdata", "text": "Kartverkets laserskannede høydemodell legges på platen. Lyst er høyt, mørkt er lavt."},
        {"t": 4.2, "name": "Relieff", "text": "Geometrien løftes etter høydeverdiene, uten overdrivelse. " + m["relief"]},
        {"t": 8.8, "name": "Vegetasjon", "text": "Første fargelag følger høyden: skog og gress nederst, lyng og rabber høyere opp."},
        {"t": 14.0, "name": "Berg og ur", "text": "Der det er bratt nok, tar berget over. Lys ur og grus samler seg i søkk og renner."},
        {"t": 16.8, "name": "Snø og vann" if snow else "Vann", "text": last},
    ]


def mountain_page(m, prev, nxt):
    w, h = m["extent"]
    cfg = {"extent": m["extent"], "peak": m["peak"], "sunAz": m["sunAz"], "sunEl": m["sunEl"],
           "treeline": m["treeline"], "snowline": m["snowline"],
           "camAz": round(math.radians(180 - m["camFrom"]) % (2 * math.pi), 3),
           "v": ver(f"site/{m['slug']}/terrain.png", f"site/{m['slug']}/mask.png"), "steps": steps(m)}
    res = m["extent"][0] * 1000 / 2000
    return f"""<!doctype html>
<html lang="nb">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>{e(m['name'])} fra laserdata</title>
<meta name="description" content="{e(m['blurb'])} 3D-modell bygget fra Kartverkets laserdata.">
<meta property="og:title" content="{e(m['name'])} fra laserdata">
<meta property="og:description" content="{e(m['blurb'])}">
<meta property="og:image" content="{BASE_URL}/{m['slug']}/thumb.jpg">
<meta property="og:url" content="{BASE_URL}/{m['slug']}/">
<meta name="theme-color" content="#07090b">
{FONTS}
<link rel="stylesheet" href="../style.css?v={ver('web/style.css')}">
</head>
<body>
<canvas id="gl" aria-label="3D-modell av {e(m['name'])} bygget fra Kartverkets laserdata. Dra for å rotere, rull for å zoome."></canvas>
<div id="status">Laster terreng …</div>

<div class="hud">
  <header class="top">
    <div class="name">
      <h1>{e(m['name'])}</h1>
      <div class="flagg" aria-hidden="true"></div>
      <p><span>{m['height']} moh.</span> · <span>{e(m['place'])}</span> · <span>{dms(m['lat'], m['lon'])}</span> · <span>utsnitt {num(w)} × {num(h)} km</span></p>
    </div>
    <nav class="nav" aria-label="Flere fjell">
      <a href="../{prev['slug']}/" title="{e(prev['name'])}" aria-label="Forrige: {e(prev['name'])}">←</a>
      <a href="../">Alle fjell</a>
      <a href="../{nxt['slug']}/" title="{e(nxt['name'])}" aria-label="Neste: {e(nxt['name'])}">→</a>
    </nav>
  </header>

  <section class="build" aria-label="Byggingen av modellen">
    <p class="caption" id="caption" aria-live="polite"></p>
    <ol class="steps" id="steps"></ol>
    <div class="transport">
      <button id="play" type="button" aria-label="Pause"></button>
      <input id="scrub" type="range" min="0" max="1000" value="0" aria-label="Tidslinje for byggingen">
    </div>
    <p class="credit">{CREDIT}, nedsamplet til {num(round(res, 1)).replace(',0', '')} m. Dra for å rotere, rull for å zoome. <span>{AUTHOR}</span></p>
  </section>
</div>

<script>window.FJELL = {json.dumps(cfg, ensure_ascii=False)};</script>
<script src="../app.js?v={ver('web/app.js')}"></script>
</body>
</html>
"""


def front_page(ms):
    cards = "\n".join(f"""    <li><a class="card" href="{m['slug']}/">
      <img src="{m['slug']}/thumb.jpg?v={ver(f"site/{m['slug']}/thumb.jpg")}" alt="3D-modell av {e(m['name'])}" width="900" height="900" loading="lazy">
      <div class="card-text">
        <h2>{e(m['name'])}</h2>
        <p class="meta">{m['height']} moh. · {e(m['place'])}</p>
        <p>{e(m['blurb'])}</p>
      </div>
    </a></li>""" for m in ms)
    return f"""<!doctype html>
<html lang="nb">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Norske fjell fra laserdata</title>
<meta name="description" content="{len(ms)} norske fjell som 3D-modeller, bygget steg for steg fra Kartverkets laserskannede høydedata.">
<meta property="og:title" content="Norske fjell fra laserdata">
<meta property="og:image" content="{BASE_URL}/{ms[0]['slug']}/thumb.jpg">
<meta property="og:url" content="{BASE_URL}/">
<meta name="theme-color" content="#07090b">
{FONTS}
<link rel="stylesheet" href="style.css?v={ver('web/style.css')}">
</head>
<body class="forside">
<main class="wrap">
  <header class="intro">
    <h1>Norske fjell fra laserdata</h1>
    <div class="flagg" aria-hidden="true"></div>
    <p>{len(ms)} fjell i sann målestokk, bygget fra Kartverkets laserskannede høydemodell. Hver modell starter som et flatt kart og får relieff, vegetasjon, berg, snø og vann lagt på steg for steg. Velg et fjell, og dra for å se det fra alle kanter.</p>
  </header>
  <ul class="grid">
{cards}
  </ul>
  <footer class="foot"><p>{CREDIT}. Fargene er prosedyriske, beregnet fra høyde og helning, og er ikke flyfoto.</p>
    <p>{AUTHOR}</p></footer>
</main>
</body>
</html>
"""


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    pages_only = "--pages" in sys.argv
    thumbs_only = "--thumbs" in sys.argv   # sider + forsidebilder, uten ny baking
    ms = json.load(open(os.path.join(ROOT, "fjell.json")))
    os.makedirs(os.path.join(ROOT, "site"), exist_ok=True)
    peaks_file = os.path.join(ROOT, "data", "peaks.json")
    peaks = json.load(open(peaks_file)) if os.path.exists(peaks_file) else {}

    for m in ms:
        slug, out = m["slug"], f"site/{m['slug']}"
        todo = not pages_only and not thumbs_only and (not args or slug in args)
        if todo:
            w, h = m["extent"]
            res = w * 1000 / 2000
            if not os.path.exists(os.path.join(ROOT, f"data/{slug}.npy")):
                print(f"[{slug}] henter høydedata …", flush=True)
                print("  " + run(PY, "tools/fetch_terrain.py", "--name", slug, "--lat", str(m["lat"]), "--lon", str(m["lon"]),
                                 "--width-m", str(w * 1000), "--height-m", str(h * 1000), "--res", str(res),
                                 "--dx", str(m.get("dx", 0)), "--dy", str(m.get("dy", 0))).strip().splitlines()[-1])
            print(f"[{slug}] baker …", flush=True)
            o = run(PY, "tools/bake.py", "--name", slug, "--res", str(res), "--out", out,
                    "--sun-az", str(m["sunAz"]), "--sun-el", str(m["sunEl"]))
            peaks[slug] = int(re.search(r"PEAK=(\d+)", o).group(1))
            json.dump(peaks, open(peaks_file, "w"), indent=1)
        m["peak"] = peaks.get(slug, m["height"])

    for f in ("app.js", "style.css"):
        shutil.copy(os.path.join(ROOT, "web", f), os.path.join(ROOT, "site", f))
    shutil.copy(os.path.join(ROOT, "deploy", "htaccess"), os.path.join(ROOT, "site", ".htaccess"))

    def write_pages():
        for i, m in enumerate(ms):
            os.makedirs(os.path.join(ROOT, "site", m["slug"]), exist_ok=True)
            open(os.path.join(ROOT, "site", m["slug"], "index.html"), "w").write(mountain_page(m, ms[i - 1], ms[(i + 1) % len(ms)]))
        open(os.path.join(ROOT, "site", "index.html"), "w").write(front_page(ms))

    write_pages()

    if not pages_only:
        for m in ms:
            if not args or m["slug"] in args:
                print(f"[{m['slug']}] forsidebilde …", flush=True)
                run("node", "tools/record.mjs", "--web", "site", "--page", f"{m['slug']}/", "--still", f"site/{m['slug']}/thumb.jpg", "--size", "900")
        write_pages()   # forsiden lenker til bildene med sjekksum
    print(f"ferdig: site/ ({len(ms)} fjell)")


if __name__ == "__main__":
    main()
