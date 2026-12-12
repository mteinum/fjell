#!/usr/bin/env python3
"""Rolig reel med seilflyet: fjellet bygges, så følgekamera og cockpit, med musikken fra fjellsidene
og cockpitlyden (vind, variometer, radio) under cockpitbildene.

  .venv/bin/python tools/reel_fly.py ut.mp4 [--size 2160x3840 | 1920x1920 | 3840x2160] [--scale 0.25]

Bildene tas opp med tools/record.mjs fra site/. Lyden mikses her: musikken ligger under hele filmen,
og cockpitlyden regnes ut fra flyets fart og stigning i de samme bildene, slik web/audio.js gjør på siden.
Krever lyd/raa/musikk-lang.mp3 (se tools/lyd.py) og at site/ er bygget.
"""
import json, os, subprocess, sys, tempfile
import numpy as np
from PIL import Image, ImageDraw
from reel import ROOT, FPS, GRANITE, LICHEN, FJORD, NIGHT, font, stripe, title_card, run

X = 0.9            # sekunder kryssovergang mellom bildene
SR = 48000
# (fjell, type, sekunder, …): bygg = (oppbygging, hold); fly = (modus, start i runden, blikk til siden, radiomelding eller None)
SHOTS = [
    ("reine", "bygg", 10.0, 7.0, 2.5),
    ("reine", "fly", 7.5, "follow", 56, 0, None),
    ("reine", "fly", 9.5, "pilot", 88, 0.18, "radio3"),
    ("kjerag", "bygg", 7.5, 5.0, 2.0),
    ("kjerag", "fly", 8.5, "pilot", 9, -0.15, "radio4"),
    ("kjerag", "fly", 8.5, "follow", 19.5, 0, None),
]
END = 4.0
TAGS = {"follow": "Følgekamera", "pilot": "Cockpit · med lyd"}


def label_card(m, tag, W, H, path):
    """Liten merkelapp øverst til venstre under flygingen: navn og kameratype, uten å dekke utsikten."""
    k = min(W, H * 0.7) / 2160
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    x, y = round(150 * k), round((380 if H > W else 170) * k)
    f1, f2 = font("Heavy", round(120 * k)), font("Demi Bold", round(64 * k))
    w1, w2 = d.textlength(m["name"], font=f1), d.textlength(tag, font=f2)
    pad = round(44 * k)
    d.rounded_rectangle([x - pad, y - pad * 0.7, x + max(w1, w2 + round(70 * k)) + pad, y + round(330 * k)], radius=round(28 * k), fill=NIGHT + (150,))
    d.text((x, y), m["name"], font=f1, fill=GRANITE)
    y += round(170 * k)
    d.rounded_rectangle([x, y, x + w2 + round(70 * k), y + round(112 * k)], radius=round(56 * k), outline=FJORD + (255,), width=max(1, round(3 * k)))
    d.text((x + round(35 * k), y + round(14 * k)), tag, font=f2, fill=FJORD)
    im.save(path)


def end_card(n, W, H, path):
    k = min(W, H * 0.7) / 2160
    im = Image.new("RGB", (W, H), NIGHT); d = ImageDraw.Draw(im)
    lines = [("Norske fjell", "Heavy", 250, GRANITE, 290), ("fra laserdata", "Heavy", 250, GRANITE, 330), (None, None, 20, None, 90),
             (f"{n} fjell i 3D fra Kartverkets åpne høydedata.", "Medium", 84, LICHEN, 118),
             ("Sitt på i seilflyet: cockpit, følgekamera,", "Medium", 84, LICHEN, 118), ("lyd og rolig musikk.", "Medium", 84, LICHEN, 210),
             ("fjell.teinum.no", "Heavy", 190, FJORD, 230)]
    x, y = round(150 * k), round((H - sum(l[4] for l in lines) * k) / 2)
    for text, style, size, col, step in lines:
        if text is None: stripe(d, x, y, round(760 * k), round(size * k))
        else: d.text((x, y), text, font=font(style, round(size * k)), fill=col)
        y += round(step * k)
    im.save(path)


# ---------- lyd ----------
def load(path, start=0.0, dur=None, ch=1):
    cmd = ["ffmpeg", "-v", "error", "-ss", str(start)] + (["-t", str(dur)] if dur else []) + ["-i", path, "-ac", str(ch), "-ar", str(SR), "-f", "f32le", "-"]
    x = np.frombuffer(subprocess.run(cmd, capture_output=True, check=True).stdout, np.float32).astype(np.float64)
    return x.reshape(-1, ch) if ch > 1 else x


def lowpass(x, hz):
    f = np.fft.rfftfreq(len(x), 1 / SR)
    return np.fft.irfft(np.fft.rfft(x) / (1 + (f / hz) ** 4), len(x))


def ramp(n, t_in, t_out):
    e = np.ones(n); a, b = int(t_in * SR), int(t_out * SR)
    e[:a] = np.linspace(0, 1, a) ** 2; e[-b:] *= np.linspace(1, 0, b) ** 2
    return e


def cockpit_sound(log, dur, mode, radio):
    """Samme regler som web/audio.js: vinden følger farten, variometeret stigning og synk, og tier under radioen."""
    n = int(dur * SR); t = np.arange(n) / SR
    frames = np.arange(len(log)) / FPS
    speed = np.interp(t, frames, [f["speed"] for f in log]); climb = np.interp(t, frames, [f["climb"] for f in log])
    k = np.clip((speed - 60) / 75, 0, 1)
    wind = load(os.path.join(ROOT, "web", "lyd", "vind.mp3"), 0.25, 18)
    wind = lowpass(np.resize(wind, n), 2400 if mode == "pilot" else 1100)
    out = wind * (0.13 + 0.3 * k) * (1.0 if mode == "pilot" else 0.55)
    if mode == "pilot":
        up, down = climb > 0.35, climb < -2
        ku, kd = np.clip(climb / 7, 0, 1), np.clip((-climb - 2) / 6, 0, 1)
        freq = np.where(up, 620 + 620 * ku, 330 - 110 * kd)
        phase = np.cumsum(freq) / SR
        tri = 2 * np.abs(2 * (phase % 1) - 1) - 1
        gap = 0.52 - 0.36 * ku
        beat = np.cumsum(1 / gap) / SR % 1                       # pip: på i første halvdel av hvert slag
        env = np.where(up, (beat < 0.5) * (0.05 + 0.03 * ku), np.where(down, 0.022 + 0.02 * kd, 0))
        w = int(0.012 * SR); env = np.convolve(env, np.ones(w) / w, "same")
        duck = np.ones(n)
        if radio:
            r = load(os.path.join(ROOT, "web", "lyd", radio + ".mp3")); a = int(2.6 * SR); r = r[:n - a]
            out[a:a + len(r)] += r * 0.34
            duck[max(0, a - int(0.1 * SR)):a + len(r) + int(0.4 * SR)] = 0
            duck = np.convolve(duck, np.ones(int(0.2 * SR)) / int(0.2 * SR), "same")
        out += tri * env * duck * 0.8                              # litt lavere enn på siden: filmen skal være rolig
        c = load(os.path.join(ROOT, "web", "lyd", "knirk2.mp3")); a = int(1.1 * SR); out[a:a + len(c)] += c[:n - a] * 0.2
    return out * ramp(n, X, X)


def main():
    args = sys.argv[1:]
    def opt(name, default):
        if "--" + name in args:
            i = args.index("--" + name); v = args[i + 1]; del args[i:i + 2]; return v
        return default
    scale = float(opt("scale", 1))
    bw, bh = (int(v) for v in opt("size", "2160x3840").split("x"))
    W, H = int(bw * scale) // 4 * 4, int(bh * scale) // 4 * 4
    out = os.path.abspath(args[0] if args else "reel-fly.mp4")
    dist, shift = (0.68, 0.12) if bh > bw else (1.0, 0.16) if bh == bw else (0.78, 0.1)
    allm = {m["slug"]: m for m in json.load(open(os.path.join(ROOT, "fjell.json")))}
    TO_YUV = "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p"
    enc = ["-c:v", "libx264", "-preset", "medium", "-crf", "17", "-r", FPS, "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"]
    rec = ["node", "tools/record.mjs"]
    common = ["--web", "site", "--width", W, "--height", H, "--dpr", 2, "--fps", FPS, "--crf", 12]

    with tempfile.TemporaryDirectory(prefix="fjell-reel-") as tmp:
        clips, starts, t0 = [], [], 0.0
        total = sum(s[2] for s in SHOTS) + END - X * len(SHOTS)
        audio = np.zeros(int(total * SR))
        for i, shot in enumerate(SHOTS):
            slug, kind, dur = shot[:3]; m = allm[slug]
            raw, card = f"{tmp}/{i}-raw.mp4", f"{tmp}/{i}.png"
            print(f"[{i + 1}/{len(SHOTS)}] {m['name']} {kind} …", flush=True)
            if kind == "bygg":
                build, hold = shot[3:]
                run(*rec, raw, *common, "--page", slug + "/", "--speed", 20.5 / build, "--hold", dur - build - 0.5, "--lead", 0.5,
                    "--orbit", 0.03, "--dist", dist, "--shift", shift)
                title_card(m, W, H, card)
            else:
                mode, start, pan, radio = shot[3:]
                log = f"{tmp}/{i}.json"
                run(*rec, raw, *common, "--page", slug + "/", "--flight", mode, "--from", start, "--dur", dur, "--pan", pan, "--log", log)
                label_card(m, TAGS[mode], W, H, card)
                snd = cockpit_sound(json.load(open(log)), dur, mode, radio)
                a = int(t0 * SR); audio[a:a + len(snd)] += snd[:len(audio) - a]
            clips.append((raw, card, dur)); starts.append(t0); t0 += dur - X
        card = f"{tmp}/slutt.png"; end_card(len(allm), W, H, card)

        # Bilde: merkelapp over hvert opptak, så myke overganger mellom dem og til sluttplakaten
        inputs, flt = [], []
        for i, (raw, card_i, dur) in enumerate(clips):
            inputs += ["-i", raw, "-loop", "1", "-framerate", FPS, "-t", dur, "-i", card_i]
            flt.append(f"[{2 * i + 1}:v]format=rgba,fade=t=in:st={X + 0.2}:d=0.8:alpha=1,fade=t=out:st={dur - X - 0.9}:d=0.7:alpha=1[o{i}];"
                       f"[{2 * i}:v]format=gbrp,fps={FPS}[b{i}];[b{i}][o{i}]overlay=shortest=1:format=gbrp,settb=AVTB[v{i}]")
        n = len(clips)
        inputs += ["-loop", "1", "-framerate", FPS, "-t", END, "-i", card]
        flt.append(f"[{2 * n}:v]format=gbrp,fps={FPS},settb=AVTB[v{n}]")
        prev = "v0"
        for i in range(1, n + 1):
            flt.append(f"[{prev}][v{i}]xfade=transition=fade:duration={X}:offset={starts[i] if i < n else t0:.3f}[x{i}]"); prev = f"x{i}"
        flt.append(f"[{prev}]fade=t=in:st=0:d=0.8,fade=t=out:st={total - 0.8}:d=0.8,{TO_YUV}[v]")

        # Lyd: musikken under alt, cockpitlyden oppå
        music = load(os.path.join(ROOT, "lyd", "raa", "musikk-lang.mp3"), 11.9, total, ch=2)[:len(audio)]
        music = music * ramp(len(music), 0.05, 4.0)[:, None] * 0.9
        mix = music + audio[:len(music), None] * 0.85
        mix = np.clip(mix / max(1.0, np.abs(mix).max() / 0.97), -1, 1).astype(np.float32)
        wav = f"{tmp}/lyd.f32"; mix.tofile(wav)
        run("ffmpeg", "-v", "error", "-y", *inputs, "-f", "f32le", "-ar", SR, "-ac", 2, "-i", wav, "-filter_complex", ";".join(flt),
            "-map", "[v]", "-map", f"{2 * n + 1}:a", *enc, "-c:a", "aac", "-b:a", "192k", "-t", total, "-movflags", "+faststart", out)
    print(f"skrev {out}  ({W}x{H}, {total:.1f} s)")


if __name__ == "__main__":
    main()
