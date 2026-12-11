#!/usr/bin/env python3
"""Lager delingsbildene (og:image), 1200 × 630: site/<slug>/og.jpg per fjell og site/og.jpg for forsiden.

  .venv/bin/python tools/og.py            # alle
  .venv/bin/python tools/og.py sorvaer    # bare disse (forsiden lages alltid)

Modellen tegnes av tools/record.mjs; navn, flaggstripe og adresse legges oppå her.
"""
import json, os, subprocess, sys, tempfile
from PIL import Image, ImageDraw
from reel import ROOT, NIGHT, GRANITE, LICHEN, FJORD, font, stripe

W, H = 1200, 630


def card(slug, title, meta, out):
    with tempfile.TemporaryDirectory() as tmp:
        raw = os.path.join(tmp, "raw.jpg")
        r = subprocess.run(["node", "tools/record.mjs", "--web", "site", "--page", f"{slug}/", "--still", raw,
                            "--width", str(W), "--height", str(H), "--dist", "0.92", "--shift", "0.34"],
                           cwd=ROOT, capture_output=True, text=True)
        if r.returncode:
            sys.exit(f"FEIL: {slug}\n{r.stdout}\n{r.stderr}")
        im = Image.open(raw).convert("RGB")
    # Mørk toning øverst til venstre, så teksten kan leses over fjellet
    shade = Image.linear_gradient("L").resize((W, 400)).point(lambda v: round(min(255, (255 - v) * 1.5) * 0.92))
    im.paste(Image.new("RGB", shade.size, NIGHT), (0, 0), shade)
    low = Image.linear_gradient("L").resize((W, 150)).point(lambda v: round(v * 0.75))
    im.paste(Image.new("RGB", low.size, NIGHT), (0, H - 150), low)
    d = ImageDraw.Draw(im)
    x, y, size = 56, 44, 92
    while d.textlength(title, font=font("Heavy", size)) > W - 2 * x:
        size -= 2
    d.text((x, y), title, font=font("Heavy", size), fill=GRANITE)
    y += round(size * 1.24)
    stripe(d, x, y, 240, 7)
    d.text((x, y + 24), meta, font=font("Medium", 30), fill=LICHEN)
    d.text((x, H - 70), "fjell.teinum.no", font=font("Demi Bold", 32), fill=FJORD)
    im.save(out, quality=88, optimize=True)
    print(f"skrev {os.path.relpath(out, ROOT)}", flush=True)


def main():
    ms = json.load(open(os.path.join(ROOT, "fjell.json")))
    only = sys.argv[1:]
    for m in ms:
        if not only or m["slug"] in only:
            card(m["slug"], m["name"], f"{m['height']} moh.  ·  {m['place']}", os.path.join(ROOT, "site", m["slug"], "og.jpg"))
    card(ms[0]["slug"], "Norske fjell fra laserdata", f"{len(ms)} fjell i 3D, bygget fra Kartverkets høydedata", os.path.join(ROOT, "site", "og.jpg"))


if __name__ == "__main__":
    main()
