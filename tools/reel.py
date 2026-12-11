#!/usr/bin/env python3
"""Lager en stående reel (2160 x 3840, 30 b/s) av utvalgte fjell fra site/.

  .venv/bin/python tools/reel.py [ut.mp4] [--fjell trollveggen,reine,...] [--scale 0.5] [--hold 1.6 --ride 6]

Hvert fjell: rask oppbygging, så noen sekunder med seilflyet, mens kameraet går sakte rundt.
Navn, høyde og nettadresse legges øverst, i feltet Facebook ikke dekker med knapper.
--scale 0.5 gir en rask prøve i halv størrelse. Krever at site/ er bygget (tools/build.py).
"""
import json, os, subprocess, sys, tempfile
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FPS, BUILD, HOLD, LEAD = 30, 4.6, 3.0, 0.5       # sekunder: oppbygging, seilfly, flatt kart først
END = 2.6                                        # sluttplakat
FONT = "/System/Library/Fonts/Avenir Next.ttc"
GRANITE, LICHEN, FJORD, NIGHT = (231, 227, 218), (176, 176, 166), (143, 203, 214), (7, 9, 11)
FLAG = [((186, 12, 47), 6), ((255, 255, 255), 1), ((0, 32, 91), 2), ((255, 255, 255), 1), ((186, 12, 47), 12)]


def font(style, size):
    for i in range(16):
        try:
            f = ImageFont.truetype(FONT, size, index=i)
        except OSError:
            break
        if f.getname()[1] == style:
            return f
    return ImageFont.truetype(FONT, size)


def stripe(d, x, y, w, h):
    total = sum(n for _, n in FLAG)
    for col, n in FLAG:
        seg = w * n / total
        d.rectangle([x, y, x + seg, y + h], fill=col)
        x += seg


def title_card(m, W, H, path, tag=None):
    k = W / 2160
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    # Mørk toning øverst, så teksten er lesbar også når en topp stikker opp bak den
    strength = 0.92 if tag else 0.6   # fra seilflyet er himmelen lys, så teksten trenger mørkere bakgrunn
    shade = Image.linear_gradient("L").resize((W, round(1250 * k))).point(lambda v: round(min(255, (255 - v) * 1.35) * strength))
    im.paste(Image.new("RGBA", shade.size, NIGHT + (255,)), (0, 0), shade)
    d = ImageDraw.Draw(im)
    x, size = round(150 * k), round(230 * k)
    while d.textlength(m["name"], font=font("Heavy", size)) > W - 2 * x:
        size -= 4
    y = round(380 * k)
    d.text((x, y), m["name"], font=font("Heavy", size), fill=GRANITE)
    y += round(size * 1.22)
    stripe(d, x, y, round(560 * k), round(16 * k))
    y += round(60 * k)
    d.text((x, y), f"{m['height']} moh.  ·  {m['place']}", font=font("Medium", round(78 * k)), fill=LICHEN)
    y += round(120 * k)
    d.text((x, y), "fjell.teinum.no", font=font("Demi Bold", round(84 * k)), fill=FJORD)
    if tag:   # liten merkelapp under, f.eks. når bildet er tatt fra seilflyet
        y += round(150 * k)
        tw = d.textlength(tag, font=font("Demi Bold", round(64 * k)))
        d.rounded_rectangle([x, y, x + tw + round(70 * k), y + round(112 * k)], radius=round(10 * k), fill=NIGHT + (215,), outline=FJORD + (255,), width=max(1, round(3 * k)))
        d.text((x + round(35 * k), y + round(14 * k)), tag, font=font("Demi Bold", round(64 * k)), fill=FJORD)
    im.save(path)


def end_card(n, W, H, path, ride=False):
    k = W / 2160
    im = Image.new("RGB", (W, H), NIGHT); d = ImageDraw.Draw(im)
    x, y = round(150 * k), round(1380 * k)
    for line in ("Norske fjell", "fra laserdata"):
        d.text((x, y), line, font=font("Heavy", round(250 * k)), fill=GRANITE); y += round(290 * k)
    y += round(40 * k); stripe(d, x, y, round(760 * k), round(20 * k)); y += round(90 * k)
    d.text((x, y), f"{n} fjell i 3D, bygget fra Kartverkets", font=font("Medium", round(88 * k)), fill=LICHEN); y += round(120 * k)
    last = "åpne høydedata. Nå kan du sitte på i seilflyet:" if ride else "åpne høydedata. Snu og vend på dem selv:"
    d.text((x, y), last, font=font("Medium", round(88 * k)), fill=LICHEN); y += round(210 * k)
    d.text((x, y), "fjell.teinum.no", font=font("Heavy", round(190 * k)), fill=FJORD)
    im.save(path)


def run(*cmd):
    r = subprocess.run([str(c) for c in cmd], cwd=ROOT, capture_output=True, text=True)
    if r.returncode:
        sys.exit(f"FEIL: {' '.join(map(str, cmd))}\n{r.stdout[-2000:]}\n{r.stderr[-3000:]}")


def main():
    args = sys.argv[1:]
    def opt(name, default):
        if "--" + name in args:
            i = args.index("--" + name); v = args[i + 1]; del args[i:i + 2]; return v
        return default
    slugs = opt("fjell", "trollveggen,reine,stetind,slogen,store-skagastolstind").split(",")
    scale = float(opt("scale", 1))
    ride = float(opt("ride", 0))       # sekunder fra cockpiten etter hvert fjell
    hold = float(opt("hold", HOLD))
    out = os.path.abspath(args[0] if args else "reel.mp4")
    W, H = int(2160 * scale) // 2 * 2, int(3840 * scale) // 2 * 2
    allm = json.load(open(os.path.join(ROOT, "fjell.json")))
    ms = [next(m for m in allm if m["slug"] == s) for s in slugs]
    # Alt regnes i RGB og gjøres om til samme fargeområde til slutt, ellers får sluttplakaten grå svartfarge
    TO_YUV = "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p"
    enc = ["-c:v", "libx264", "-preset", "medium", "-crf", "18", "-r", FPS, "-video_track_timescale", "15360",
           "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"]

    with tempfile.TemporaryDirectory(prefix="fjell-reel-") as tmp:
        parts, out_dur = [], LEAD + BUILD + hold
        dur = out_dur + ride
        for i, m in enumerate(ms):
            print(f"[{i + 1}/{len(ms)}] {m['name']}: tar opp …", flush=True)
            raw, card, seg = f"{tmp}/{m['slug']}-raw.mp4", f"{tmp}/{m['slug']}.png", f"{tmp}/{i:02d}.mp4"
            run("node", "tools/record.mjs", raw, "--web", "site", "--page", m["slug"] + "/", "--width", W, "--height", H,
                "--fps", FPS, "--speed", 20.5 / BUILD, "--hold", hold, "--ride", ride, "--lead", LEAD, "--orbit", 0.05, "--dist", 0.68, "--shift", 0.12, "--crf", 12)
            title_card(m, W, H, card)
            if ride:
                # Samme plakat med merkelapp tar over idet kameraet flytter inn i flyet
                card2 = f"{tmp}/{m['slug']}-fly.png"
                title_card(m, W, H, card2, "Sett fra seilflyet")
                run("ffmpeg", "-v", "error", "-y", "-i", raw, "-loop", "1", "-framerate", FPS, "-i", card, "-loop", "1", "-framerate", FPS, "-i", card2, "-filter_complex",
                    f"[1:v]format=rgba,fade=t=in:st=0.25:d=0.5:alpha=1,fade=t=out:st={out_dur - 0.15}:d=0.15:alpha=1[o1];"
                    f"[2:v]format=rgba,fade=t=in:st={out_dur}:d=0.2:alpha=1,fade=t=out:st={dur - 0.55}:d=0.4:alpha=1[o2];"
                    f"[0:v]format=gbrp[b];[b][o1]overlay=shortest=1:format=gbrp[c];[c][o2]overlay=shortest=1:format=gbrp,"
                    f"fade=t=in:st=0:d=0.25,fade=t=out:st={dur - 0.25}:d=0.25,{TO_YUV}", *enc, seg)
                parts.append(seg)
                continue
            run("ffmpeg", "-v", "error", "-y", "-i", raw, "-loop", "1", "-framerate", FPS, "-i", card, "-filter_complex",
                f"[1:v]format=rgba,fade=t=in:st=0.25:d=0.5:alpha=1,fade=t=out:st={dur - 0.55}:d=0.4:alpha=1[o];"
                f"[0:v]format=gbrp[b];[b][o]overlay=shortest=1:format=gbrp,fade=t=in:st=0:d=0.25,fade=t=out:st={dur - 0.25}:d=0.25,{TO_YUV}", *enc, seg)
            parts.append(seg)
        card, seg = f"{tmp}/slutt.png", f"{tmp}/99.mp4"
        end_card(len(allm), W, H, card, ride > 0)
        run("ffmpeg", "-v", "error", "-y", "-loop", "1", "-framerate", FPS, "-t", END, "-i", card,
            "-vf", f"format=gbrp,fade=t=in:st=0:d=0.4,fade=t=out:st={END - 0.4}:d=0.4,{TO_YUV}", *enc, seg)
        parts.append(seg)
        lst = f"{tmp}/liste.txt"
        open(lst, "w").write("".join(f"file '{p}'\n" for p in parts))
        # Stille lydspor: noen opplastere avviser video helt uten lyd
        run("ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", lst, "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo",
            "-c:v", "copy", "-c:a", "aac", "-b:a", "128k", "-shortest", "-movflags", "+faststart", out)
    print(f"skrev {out}  ({W}x{H}, ca. {len(ms) * dur + END:.0f} s)")


if __name__ == "__main__":
    main()
