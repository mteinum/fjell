"""Gjør råopptakene fra ElevenLabs (lyd/raa/, ikke sjekket inn) om til de små filene siden serverer (web/lyd/).

  .venv/bin/python tools/lyd.py

Radio: tale gjennom et smalt VHF-bånd, hardt komprimert, med svak støy og squelch foran og bak.
Vind: gjort periodisk, så den kan gå i sløyfe uten skjøt. Knirk: klippet til selve lyden.
Musikk: rolig stykke fra ElevenLabs Music i samme stil som reelen, kortet inn og kodet lettere.
"""
import os, subprocess
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW, OUT = os.path.join(ROOT, "lyd", "raa"), os.path.join(ROOT, "web", "lyd")
WIND_PERIOD, WIND_PAD = 18.0, 0.25      # må stemme med web/audio.js


def load(name, sr):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", os.path.join(RAW, name + ".mp3"), "-ac", "1", "-ar", str(sr),
                          "-f", "f32le", "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).astype(np.float64)


def save(x, name, sr, kbps):
    x = np.clip(x, -1, 1).astype(np.float32)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(sr), "-ac", "1", "-i", "-",
                    "-c:a", "libmp3lame", "-b:a", f"{kbps}k", "-map_metadata", "-1", "-fflags", "+bitexact",
                    "-flags:a", "+bitexact", "-id3v2_version", "0", os.path.join(OUT, name + ".mp3")],
                   input=x.tobytes(), check=True)


def band(x, sr, lo, hi, soft=120.0):
    """Båndpass i frekvensplanet, med myke kanter."""
    f = np.fft.rfftfreq(len(x), 1 / sr)
    g = np.clip((f - lo) / soft + 0.5, 0, 1) * np.clip((hi - f) / (soft * 3) + 0.5, 0, 1)
    return np.fft.irfft(np.fft.rfft(x) * g, len(x))


def trim(x, sr, level=0.02, pad=0.03):
    env = np.abs(x) > level * np.abs(x).max()
    i = np.flatnonzero(env)
    a, b = max(0, i[0] - int(pad * sr)), min(len(x), i[-1] + int(pad * sr))
    return x[a:b]


def fade(x, sr, t_in, t_out):
    x = x.copy(); a, b = int(t_in * sr), int(t_out * sr)
    x[:a] *= np.linspace(0, 1, a); x[-b:] *= np.linspace(1, 0, b)
    return x


def radio(names, sr=22050, seed=1):
    rng = np.random.default_rng(seed)
    noise = lambda n: band(rng.standard_normal(n), sr, 500, 3200)
    parts = []
    for k, name in enumerate(names):
        v = band(trim(load(name, sr), sr), sr, 380, 2900)
        v = v / np.sqrt(np.mean(v ** 2))
        v = np.tanh(v * 0.55) / np.tanh(1.6)                    # hard kompresjon, lett forvrengt
        v = fade(v + noise(len(v)) * 0.035, sr, 0.008, 0.02)   # svak støy under talen
        key = fade(noise(int(0.045 * sr)) * 0.16, sr, 0.004, 0.01)          # senderen nøkles
        tail = noise(int(0.16 * sr)) * 0.3                                   # squelch-hale
        tail = fade(tail * np.linspace(1, 0.75, len(tail)), sr, 0.006, 0.012)
        parts += [key, v, tail]
        if k < len(names) - 1: parts.append(np.zeros(int(0.55 * sr)))
    x = np.concatenate(parts)
    return x / np.abs(x).max() * 0.7


def wind(sr=32000):
    x = load("wind", sr)[int(0.5 * sr):]
    x = band(x, sr, 40, 9000)
    # jevn ut langsomme nivåsvingninger: farten styrer styrken, ikke opptaket
    w = int(1.5 * sr); env = np.sqrt(np.convolve(x ** 2, np.ones(w) / w, "same")) + 1e-6
    x = x / env
    P, F = int(WIND_PERIOD * sr), int(2.0 * sr)
    y = x[:P].copy(); t = np.linspace(0, np.pi / 2, F)
    y[:F] = x[:F] * np.sin(t) + x[P:P + F] * np.cos(t)          # periodisk med periode P
    pad = int(WIND_PAD * sr)
    y = np.concatenate([y[-pad:], y, y[:pad]])                   # luft i begge ender: sløyfa ligger inni fila
    return y / np.abs(y).max() * 0.8


def creak(name, sr=22050, length=0.9):
    x = band(load(name, sr), sr, 90, 6000)
    w = int(0.05 * sr); e = np.convolve(x ** 2, np.ones(w) / w, "same")
    c = int(np.argmax(e)); a = max(0, c - int(0.25 * sr))
    x = fade(x[a:a + int(length * sr)], sr, 0.04, 0.3)
    return x / np.abs(x).max() * 0.7


def main():
    os.makedirs(OUT, exist_ok=True)
    for i, names in enumerate([["r1"], ["r2"], ["r3"], ["r4"], ["r5a", "r5b"], ["r6"]], 1):
        save(radio(names, seed=i), f"radio{i}", 22050, 40)
    save(wind(), "vind", 32000, 56)
    for i in (1, 2, 3):
        save(creak(f"creak{i}"), f"knirk{i}", 22050, 48)
    # Musikken til fjellsidene: stillheten foran og bak klippes bort, så sløyfa toner ut og begynner rolig på nytt
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", "11.9", "-t", "102.6", "-i", os.path.join(RAW, "musikk-lang.mp3"),
                    "-af", "afade=t=in:d=0.05,afade=t=out:st=100.6:d=2", "-c:a", "libmp3lame", "-b:a", "80k", "-map_metadata", "-1", "-fflags", "+bitexact", "-flags:a", "+bitexact",
                    "-id3v2_version", "0", os.path.join(OUT, "musikk.mp3")], check=True)


if __name__ == "__main__":
    main()
