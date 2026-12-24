#!/usr/bin/env python3
"""Bygger hele nettstedet i site/ fra fjell.json.

  .venv/bin/python tools/build.py              # alt (henter bare data som mangler)
  .venv/bin/python tools/build.py segla reine  # bare disse fjellene (+ forsiden)
  .venv/bin/python tools/build.py --pages      # bare HTML på nytt, ingen baking/bilder
  .venv/bin/python tools/build.py --thumbs     # HTML + forsidebilder, ingen baking

For hvert fjell: hent høydedata (hvis data/<slug>.npy mangler), bak teksturer,
skriv site/<slug>/index.html, ta et forsidebilde og lag delingsbildet (og.jpg). Til slutt skrives forsiden.
"""
import hashlib, html, json, math, os, re, shutil, subprocess, sys
from datetime import datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
with open(os.path.join(ROOT, "data", "satellite.json")) as source:
    SATELLITE = json.load(source)
PY = sys.executable
BASE_URL = "https://fjell.teinum.no"
FONTS = ('<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n'
         '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,500;12..96,700'
         '&family=IBM+Plex+Sans:wght@400;500&family=IBM+Plex+Mono:wght@400;500&display=swap">')
CREDIT = 'Høydedata: NHM DTM 1 m, © <a href="https://hoydedata.no">Kartverket</a> (CC BY 4.0)'
CREDIT_EN = 'Elevation data: NHM DTM 1 m, © <a href="https://hoydedata.no">Kartverket</a> (CC BY 4.0)'
SWITCH_NB = '<a href="?lang=en" hreflang="en">English</a>'
SWITCH_EN = '<a href="?lang=no" hreflang="nb">Norsk</a>'
# Språkvalg: ?lang=en|no (huskes), ellers første treff i nettleserens språkliste; norsk uten JavaScript.
# Tekst ligger dobbelt i HTML-en med lang="nb"/lang="en", og style.css skjuler den som ikke gjelder.
# Attributter (aria-label, alt, title) og <title> byttes fra data-en-* når språket er engelsk.
LANG_JS = """<script>(function(){var d=document,h=d.documentElement,l=null,q=/[?&]lang=(en|no|nb)/.exec(location.search);
if(q)l=q[1]==='en'?'en':'nb';
try{if(l)localStorage.setItem('lang',l);else l=localStorage.getItem('lang')}catch(e){}
if(l!=='en'&&l!=='nb'){l='en';var a=navigator.languages||[navigator.language||''];
for(var i=0;i<a.length;i++){var c=(a[i]||'').slice(0,2).toLowerCase();if(c==='nb'||c==='nn'||c==='no'){l='nb';break}if(c==='en')break}}
h.lang=l;if(l!=='en')return;
function sw(){var n=d.querySelectorAll('[data-en]');for(var i=0;i<n.length;i++){var at=n[i].attributes;
for(var j=at.length-1;j>=0;j--)if(at[j].name.indexOf('data-en-')===0){var k=at[j].name.slice(8);if(k==='text')n[i].textContent=at[j].value;else n[i].setAttribute(k,at[j].value)}}}
sw();d.addEventListener('DOMContentLoaded',sw)})();</script>"""
AUTHOR = 'Morten Teinum · <a href="mailto:morten@teinum.no">morten@teinum.no</a>'
e = html.escape


# Lydfilene til seilflyet (web/audio.js henter dem først når lyden slås på)
LYD = sorted(os.path.join("web", "lyd", f) for f in os.listdir(os.path.join(ROOT, "web", "lyd")) if f.endswith(".mp3"))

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


def both(nb, en, tag="span", cls=""):
    """Samme element på norsk og engelsk; style.css viser det som passer <html lang>."""
    c = f' class="{cls}"' if cls else ""
    return f'<{tag}{c} lang="nb">{nb}</{tag}><{tag}{c} lang="en">{en}</{tag}>'


def place_en(p):
    kommune, sep, fylke = p.partition(", ")   # fylkesnavn som «Møre og Romsdal» skal stå urørt
    return kommune.replace(" og ", " and ") + sep + fylke


def steps(m):
    w, h = m["extent"]
    snow = m["snowline"] < m["peak"]
    last = "Bytt mellom sommer og vinter. Dra for å rotere, eller velg Sitt på for å fly."
    last_en = "Switch between summer and winter. Drag to rotate or choose Ride along to fly."
    nb = [
        {"t": 0.0, "name": "Flatt kart", "text": f"Vi starter med en flat plate på {num(w)} × {num(h)} km."},
        {"t": 0.9, "name": "Laserdata", "text": "Kartverkets laserskannede høydemodell legges på platen. Lyst er høyt, mørkt er lavt, med en høydekurve for hver 100 meter."},
        {"t": 3.4, "name": "Relieff", "text": "Geometrien løftes etter høydeverdiene, uten overdrivelse. " + m["relief"]},
        {"t": 8.8, "name": "Vegetasjon", "text": "Første fargelag følger høyden: skog og gress nederst, lyng og rabber høyere opp."},
        {"t": 14.0, "name": "Berg og ur", "text": "Der det er bratt nok, tar berget over. Lys ur og grus samler seg i søkk og renner."},
        {"t": 16.8, "name": "Snø og vann" if snow else "Vann", "text": last},
    ]
    en = [
        {"t": 0.0, "name": "Flat map", "text": f"We start with a flat slab, {w} × {h} km."},
        {"t": 0.9, "name": "Laser data", "text": "The Norwegian Mapping Authority's laser-scanned elevation model is laid on the slab. Light is high, dark is low, with a contour line every 100 metres."},
        {"t": 3.4, "name": "Relief", "text": "The geometry is raised by the elevation values, with no exaggeration. " + m["en"]["relief"]},
        {"t": 8.8, "name": "Vegetation", "text": "The first colour layer follows elevation: forest and grass at the bottom, heather and bare ridges higher up."},
        {"t": 14.0, "name": "Rock and scree", "text": "Where it is steep enough, bare rock takes over. Pale scree and gravel gather in hollows and gullies."},
        {"t": 16.8, "name": "Snow and water" if snow else "Water", "text": last_en},
    ]
    return {"nb": nb, "en": en}


def season_controls(m):
    slug = m['slug']

    def button(key, nb, en):
        scene = SATELLITE[slug][key]
        date = datetime.strptime(scene.split('_')[2], '%Y%m%d').date()
        path = f'site/{slug}/{key}.webp'
        if not os.path.isfile(os.path.join(ROOT, path)):
            raise FileNotFoundError(f"Mangler {path}. Kjør tools/satellite.py {slug}")
        pressed = 'true' if key == 'summer' else 'false'
        return (f'<button type="button" aria-pressed="{pressed}" data-season="{key}" '
                f'data-src="{key}.webp?v={ver(path)}" data-date="{date}">{both(nb, en)}</button>')

    return f"""
      <div id="seasons">
        <div role="group" aria-label="Årstid" data-en data-en-aria-label="Season">
          {button('summer', 'Sommer', 'Summer')}
          {button('winter', 'Vinter', 'Winter')}
        </div>
        <small id="sat-note" role="status"></small>
      </div>"""


def mountain_page(m, prev, nxt):
    w, h = m["extent"]
    cfg = {"extent": m["extent"], "peak": m["peak"], "low": m["low"], "labels": m["labels"], "ride": bool(m.get("ride")), "sunAz": m["sunAz"], "sunEl": m["sunEl"],
           "treeline": m["treeline"], "snowline": m["snowline"],
           "horizon": ver(f"site/{m['slug']}/horizon.png") if os.path.exists(os.path.join(ROOT, "site", m["slug"], "horizon.png")) else None,
           "camAz": round(math.radians(180 - m["camFrom"]) % (2 * math.pi), 3),
           "v": ver(f"site/{m['slug']}/terrain.png", f"site/{m['slug']}/mask.png"), "steps": steps(m)}
    # Fjernterreng, satellittbilder og lysvelger i flyvisningen: bare når hele settet fra tools/panorama.py finnes.
    # Uten det flyr man som før, med horizon.png og fast lys.
    light_control = sources = ""
    files = ["panorama.png", "panorama-summer.webp", "panorama-winter.webp"]
    if all(os.path.isfile(os.path.join(ROOT, "site", m["slug"], name)) for name in files + ["sources.txt"]):
        cfg["panorama"] = {name: ver(f"site/{m['slug']}/" + name) for name in files}
        cfg["panoramaRegion"] = 64          # satellittbildets bredde i km; REGION_KM i tools/panorama.py
        sources = ' · <a href="sources.txt">' + both("Kilder", "Sources") + '</a>'
        light_control = """
    <label class="sunlight">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/></svg>
      <select id="sunlight" aria-label="Sollys" data-en data-en-aria-label="Sunlight">
        <option value="morning" data-en data-en-text="Morning">Morgen</option>
        <option value="day" data-en data-en-text="Day">Dag</option>
        <option value="evening" selected data-en data-en-text="Evening">Kveld</option>
      </select>
    </label>"""
    res = m["extent"][0] * 1000 / 2000
    return f"""<!doctype html>
<html lang="nb" data-en>
<head>
<meta charset="utf-8">
{LANG_JS}
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title data-en data-en-text="{e(m['name'])} from laser data">{e(m['name'])} fra laserdata</title>
<meta name="description" content="{e(m['blurb'])} 3D-modell bygget fra Kartverkets laserdata.">
<meta property="og:title" content="{e(m['name'])} fra laserdata">
<meta property="og:description" content="{e(m['blurb'])}">
<meta property="og:image" content="{BASE_URL}/{m['slug']}/og.jpg?v={ver(f"site/{m['slug']}/og.jpg")}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:type" content="website">
<meta name="twitter:card" content="summary_large_image">
<meta property="og:url" content="{BASE_URL}/{m['slug']}/">
<meta name="theme-color" content="#07090b">
{FONTS}
<link rel="stylesheet" href="../style.css?v={ver('web/style.css')}">
</head>
<body>
<canvas id="gl" aria-label="3D-modell av {e(m['name'])} bygget fra Kartverkets laserdata. Dra for å rotere, rull for å zoome." data-en data-en-aria-label="3D model of {e(m['name'])} built from the Norwegian Mapping Authority's laser data. Drag to rotate, scroll to zoom."></canvas>
<div id="status">{both('Laster terreng …', 'Loading terrain …')}</div>

<canvas id="cockpit" hidden></canvas>
<div id="flight-tools">
  <div id="views" hidden>
    <button id="pilot" type="button">Cockpit</button>
    <button id="follow" type="button">{both('Følgekamera', 'Chase cam')}</button>
    <button id="leave" type="button">{both('Til kartet', 'Exit flight')}</button>
  </div>
  <div id="flight-audio" role="group" aria-label="Flyvalg" data-en data-en-aria-label="Flight settings">{light_control}
    <button id="sound" type="button" aria-pressed="false" hidden data-v="{ver(*LYD)}" title="Lyd i cockpiten: vind, variometer og radio" data-en data-en-title="Cockpit sound: wind, variometer and radio">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9h4l5-4v14l-5-4H3z M16 8a6 6 0 0 1 0 8 M19 5a10 10 0 0 1 0 14"/></svg>
      {both('Lyd', 'Sound')}
    </button>
    <button id="musikk-fly" type="button" aria-pressed="false" title="Rolig musikk av/på" data-en data-en-title="Calm music on/off">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 17V6l11-2v11M9 10l11-2"/><ellipse cx="6" cy="17.5" rx="3" ry="2.5"/><ellipse cx="17" cy="15.5" rx="3" ry="2.5"/></svg>
      {both('Musikk', 'Music')}
    </button>
  </div>
</div>
<div class="hud">
  <header class="top">
    <div class="name">
      <h1>{e(m['name'])}</h1>
      <div class="flagg" aria-hidden="true"></div>
      {both(f"<span>{m['height']} moh.</span> · <span>{e(m['place'])}</span> · <span>{dms(m['lat'], m['lon'])}</span> · <span>utsnitt {num(w)} × {num(h)} km</span>",
            f"<span>{m['height']:,} m</span> · <span>{e(place_en(m['place']))}</span> · <span>{dms(m['lat'], m['lon'])[:-1]}E</span> · <span>area {w} × {h} km</span>", "p")}{season_controls(m)}
    </div>
    <nav class="nav" aria-label="Flere fjell" data-en data-en-aria-label="More mountains">
      <a href="../{prev['slug']}/" title="{e(prev['name'])}" aria-label="Forrige: {e(prev['name'])}" data-en data-en-aria-label="Previous: {e(prev['name'])}">←</a>
      <a href="../">{both('Alle fjell', 'All mountains')}</a>
      <a href="../{nxt['slug']}/" title="{e(nxt['name'])}" aria-label="Neste: {e(nxt['name'])}" data-en data-en-aria-label="Next: {e(nxt['name'])}">→</a>
    </nav>
  </header>

  <section class="build" aria-label="Byggingen av modellen" data-en data-en-aria-label="Building the model">
    <p class="caption" id="caption" aria-live="polite"></p>
    <ol class="steps" id="steps"></ol>
    <div class="transport">
      <button id="play" type="button" aria-label="Pause"></button>
      <input id="scrub" type="range" min="0" max="1000" value="0" aria-label="Tidslinje for byggingen" data-en data-en-aria-label="Build timeline">
      <button id="igjen" type="button" title="Vis hvordan modellen bygges opp" data-en data-en-title="Show how the model is built">{both('Bygg opp på nytt', 'Replay build')}</button>
      <button id="sitt" type="button" aria-pressed="false" hidden title="Se utsikten fra seilflyet" data-en data-en-title="See the view from the sailplane">{both('Sitt på', 'Ride along')}</button>
      <button id="musikk" type="button" aria-pressed="false" data-v="{ver('web/lyd/musikk.mp3')}" title="Rolig musikk av/på" data-en data-en-title="Calm music on/off"><span aria-hidden="true">♪</span><span class="tekst">{both(' Musikk', ' Music')}</span></button>
      <button id="navn" type="button" aria-pressed="false" hidden title="Vis navn på vann" data-en data-en-title="Show lake names">{both('Navn', 'Names')}</button>
    </div>
    {both(f"{CREDIT}<span class='ekstra'>, nedsamplet til {num(round(res, 1)).replace(',0', '')} m. Innsjøer: NVE. Dra for å rotere, rull for å zoome.</span><span class='kort'> ·</span> <span>{AUTHOR}</span> · {SWITCH_NB}{sources}<span class='sat'></span>",
          f"{CREDIT_EN}<span class='ekstra'>, downsampled to {str(round(res, 1)).replace('.0', '')} m. Lakes: NVE. Drag to rotate, scroll to zoom.</span><span class='kort'> ·</span> <span>{AUTHOR}</span> · {SWITCH_EN}{sources}<span class='sat'></span>", "p", "credit")}
  </section>
</div>

<script>window.FJELL = {json.dumps(cfg, ensure_ascii=False)};</script>
<script src="../cockpit.js?v={ver('web/cockpit.js')}"></script>
<script src="../audio.js?v={ver('web/audio.js')}"></script>
<script src="../app.js?v={ver('web/app.js')}"></script>
</body>
</html>
"""


def front_page(ms):
    cards = "\n".join(f"""    <li><a class="card" href="{m['slug']}/">
      <img src="{m['slug']}/thumb.jpg?v={ver(f"site/{m['slug']}/thumb.jpg")}" alt="3D-modell av {e(m['name'])}" data-en data-en-alt="3D model of {e(m['name'])}" width="900" height="900" loading="lazy">
      <div class="card-text">
        <h3>{e(m['name'])}</h3>
        {both(f"{m['height']} moh. · {e(m['place'])}", f"{m['height']:,} m · {e(place_en(m['place']))}", "p", "meta")}
        {both(e(m['blurb']), e(m['en']['blurb']), "p")}
      </div>
    </a></li>""" for m in ms)
    return f"""<!doctype html>
<html lang="nb" data-en>
<head>
<meta charset="utf-8">
{LANG_JS}
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title data-en data-en-text="Norwegian mountains from laser data">Norske fjell fra laserdata</title>
<meta name="description" content="{len(ms)} norske fjell som 3D-modeller, bygget steg for steg fra Kartverkets laserskannede høydedata.">
<meta property="og:title" content="Norske fjell fra laserdata">
<meta property="og:description" content="{len(ms)} norske fjell som 3D-modeller, bygget steg for steg fra Kartverkets laserskannede høydedata.">
<meta property="og:image" content="{BASE_URL}/og.jpg?v={ver("site/og.jpg")}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:type" content="website">
<meta name="twitter:card" content="summary_large_image">
<meta property="og:url" content="{BASE_URL}/">
<meta name="theme-color" content="#07090b">
{FONTS}
<link rel="stylesheet" href="style.css?v={ver('web/style.css')}">
</head>
<body class="forside">
<main class="wrap">
  <header class="mast">
    <strong><svg width="43" height="30" viewBox="0 0 43 30" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true">
      <path d="M2 26 17 4l6 9 4-6 14 19H2Zm12 0 9-13m-5 7 5 6m4-10 7 10"/>
    </svg> Fjell</strong>
    <div class="language"><svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" aria-hidden="true">
      <circle cx="10" cy="10" r="9"/><ellipse cx="10" cy="10" rx="4" ry="9"/><path d="M1 10h18"/>
    </svg>{both(SWITCH_NB, SWITCH_EN)}</div>
  </header>
  <section class="intro">
    <div class="copy">
      <div class="kicker">{both('Interaktivt 3D-atlas', 'Interactive 3D atlas')}</div>
      <h1>{both('Norske<br>fjell', 'Norwegian<br>mountains')}</h1>
      <div class="flagg" aria-hidden="true"></div>
      {both(f"{len(ms)} fjell i sann målestokk. Se hvordan Kartverkets laserdata blir til levende landskap, lag for lag.",
            f"Explore {len(ms)} mountains at true scale. Watch laser scans from the Norwegian Mapping Authority become landscapes, layer by layer.", "p")}
      <a class="launch" href="stetind/">{both('Utforsk Stetind', 'Explore Stetind')} <span aria-hidden="true">↗</span></a>
    </div>
    <a class="feature" href="stetind/">
      <img src="stetind/thumb.jpg?v={ver('site/stetind/thumb.jpg')}" alt="" width="1600" height="1600" fetchpriority="high">
      <span class="pin">Stetind <small>{both('1392 moh.', '1,392 m')}</small></span>
    </a>
  </section>
  <div class="collection">
    <h2>{both('Alle fjell', 'All mountains')} <sup>{len(ms):02}</sup></h2>
    <span aria-hidden="true">↓</span>
  </div>
  <ul class="grid">
{cards}
  </ul>
  <footer class="foot">{both(f"{CREDIT}. Innsjøer og navn på dem fra NVE. Grunnmodellen får farger fra høyde og helning. Velg sommer eller vinter for å se satellittbilder fra Sentinel-2.",
                              f"{CREDIT_EN}. Lakes and their names from NVE. The base colours follow elevation and slope. Choose summer or winter to see Sentinel-2 satellite imagery.", "p")}
    <p>{AUTHOR} · {both(SWITCH_NB, SWITCH_EN)}</p></footer>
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
    lows_file = os.path.join(ROOT, "data", "lows.json")
    lows = json.load(open(lows_file)) if os.path.exists(lows_file) else {}
    labels_file = os.path.join(ROOT, "data", "labels.json")
    labels = json.load(open(labels_file)) if os.path.exists(labels_file) else {}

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
            lakes = []   # "lakes": [[lat, lon], ...] i fjell.json: innsjøer som ikke er flate i dataene
            if m.get("lakes"):
                sys.path.insert(0, os.path.join(ROOT, "tools"))
                from fetch_terrain import latlon_to_utm33
                cx, cy = latlon_to_utm33(m["lat"], m["lon"])
                for la, lo in m["lakes"]:
                    x, y = latlon_to_utm33(la, lo)
                    lakes += ["--lake", f"{x - cx - m.get('dx', 0):.0f},{y - cy - m.get('dy', 0):.0f}"]
            o = run(PY, "tools/bake.py", "--name", slug, "--res", str(res), "--out", out,
                    "--sun-az", str(m["sunAz"]), "--sun-el", str(m["sunEl"]), *lakes)
            peaks[slug] = int(re.search(r"PEAK=(\d+)", o).group(1))
            lows[slug] = int(re.search(r"LOW=(\d+)", o).group(1))
            json.dump(lows, open(lows_file, "w"), indent=1)
            # Navn på de største vannene (fra NVE), til diskrete navnelapper i modellen
            best = {}
            for lab in json.loads(re.search(r"LABELS=(.*)", o).group(1)):
                if lab["a"] >= 0.02 and lab["a"] > best.get(lab["n"], {"a": 0})["a"]:
                    best[lab["n"]] = lab
            labels[slug] = [{k: lab[k] for k in "nxzh"} for lab in sorted(best.values(), key=lambda v: -v["a"])[:8]]
            json.dump(labels, open(labels_file, "w"), ensure_ascii=False, indent=1)
            json.dump(peaks, open(peaks_file, "w"), indent=1)
        m["peak"] = peaks.get(slug, m["height"])
        m["labels"] = labels.get(slug, [])
        m["low"] = lows.get(slug, 0)   # laveste punkt i utsnittet: bunnen av gråtoneskalaen i steg 2

    for f in ("app.js", "cockpit.js", "audio.js", "style.css", "contours.svg"):
        shutil.copy(os.path.join(ROOT, "web", f), os.path.join(ROOT, "site", f))
    os.makedirs(os.path.join(ROOT, "site", "lyd"), exist_ok=True)
    for f in LYD:   # cockpitlyd, laget med tools/lyd.py
        shutil.copy(os.path.join(ROOT, f), os.path.join(ROOT, "site", "lyd", os.path.basename(f)))
    shutil.copy(os.path.join(ROOT, "deploy", "htaccess"), os.path.join(ROOT, "site", ".htaccess"))

    def write_pages():
        for i, m in enumerate(ms):
            os.makedirs(os.path.join(ROOT, "site", m["slug"]), exist_ok=True)
            open(os.path.join(ROOT, "site", m["slug"], "index.html"), "w").write(mountain_page(m, ms[i - 1], ms[(i + 1) % len(ms)]))
        open(os.path.join(ROOT, "site", "index.html"), "w").write(front_page(ms))
        # Uten <lastmod>: CI bygger site/ på nytt og krever at filene er uendret
        urls = "".join(f"  <url><loc>{BASE_URL}/{p}</loc></url>\n" for p in [""] + [m["slug"] + "/" for m in ms])
        open(os.path.join(ROOT, "site", "sitemap.xml"), "w").write(
            '<?xml version="1.0" encoding="UTF-8"?>\n'
            f'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n{urls}</urlset>\n')
        open(os.path.join(ROOT, "site", "robots.txt"), "w").write(f"User-agent: *\nAllow: /\n\nSitemap: {BASE_URL}/sitemap.xml\n")

    write_pages()

    if not pages_only:
        for m in ms:
            if not args or m["slug"] in args:
                print(f"[{m['slug']}] forsidebilde …", flush=True)
                run("node", "tools/record.mjs", "--web", "site", "--page", f"{m['slug']}/", "--still", f"site/{m['slug']}/thumb.jpg", "--size", "1600" if m["slug"] == "stetind" else "900")
        print("delingsbilder …", flush=True)
        run(PY, "tools/og.py", *args)   # og.jpg per fjell + forsiden
        write_pages()   # sidene lenker til bildene med sjekksum
    print(f"ferdig: site/ ({len(ms)} fjell)")


if __name__ == "__main__":
    main()
