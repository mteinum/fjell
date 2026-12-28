#!/usr/bin/env node
// Tar opp byggeanimasjonen eller flyturen som MP4, bilde for bilde.
// Bruk:  node tools/record.mjs [ut.mp4] [--web site --page stetind/] [--size 1080] [--fps 30] [--hold 3]
//        node tools/record.mjs --web site --page stetind/ --still thumb.jpg   (ett stillbilde av sluttilstanden)
// --season summer|winter velger og kontrollerer årstid både på kartet og i flyet.
// Krever Google Chrome og ffmpeg. Ingen npm-pakker.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf('--' + name); return i >= 0 ? Number(args.splice(i, 2)[1]) : def; };
const SIZE = opt('size', 1080), FPS = opt('fps', 30), HOLD = opt('hold', 3);
// --width/--height: annet format enn kvadrat (f.eks. 2160 x 3840 for stående 4K)
// --speed: hvor mange ganger raskere byggingen spilles av   --orbit: kameraets rotasjon i rad/s
// --dist: kameraavstand (1 = som på nettsiden)               --lead: sekunder med flatt kart først
const W = opt('width', SIZE), H = opt('height', SIZE), SPEED = opt('speed', 1), ORBIT = opt('orbit', 0.012);
const DIST = opt('dist', null), LEAD = opt('lead', 0.6), CRF = opt('crf', 17), SHIFT = opt('shift', 0);   // --shift: flytt modellen ned i bildet
const str = (name, def) => { const i = args.indexOf('--' + name); return i >= 0 ? args.splice(i, 2)[1] : def; };
const webDir = path.resolve(str('web', path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../site')));
// --flight pilot|follow: bare flyging over det ferdige fjellet (cockpit eller følgekamera), fra --from sekunder ut i runden,
// i --dur sekunder. --pan: blikket går sakte så mange radianer til siden og tilbake. --log: flydata per bilde (til lydsporet).
const FLIGHT = str('flight', null), LOG = str('log', null);
const FROM = opt('from', 8), DUR = opt('dur', 6), PAN = opt('pan', 0), DPR = opt('dpr', 1);
const RIDE = opt('ride', 0);   // --ride: sekunder fra cockpiten i seilflyet til slutt, etter --hold
const PAGE = str('page', 'stetind/'), STILL = str('still', null), AT = opt('at', 0);   // --at: sekunder etter at fjellet er ferdig
const SEASON = str('season', null);
if (SEASON !== null && !['summer', 'winter'].includes(SEASON)) throw new Error('Bruk --season summer eller --season winter');
const out = path.resolve(args[0] ?? 'fjell.mp4');
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const TYPES = { '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.webp': 'image/webp' };

const server = createServer(async (req, res) => {
  try {
    let name = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '');
    if (name === '' || name.endsWith('/')) name += 'index.html';
    const file = path.join(webDir, name);
    if (!file.startsWith(webDir + path.sep)) throw new Error('utenfor');
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[path.extname(name)] ?? 'application/octet-stream' }).end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const profile = await mkdtemp(path.join(tmpdir(), 'fjell-opptak-'));
const chrome = spawn(CHROME, ['--headless=new', '--use-angle=metal', '--enable-gpu', '--hide-scrollbars',
  '--remote-debugging-port=0', `--user-data-dir=${profile}`, `--window-size=${W},${H}`,
  '--force-device-scale-factor=1', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const wsBase = await new Promise((resolve, reject) => {
  let buf = '';
  chrome.stderr.on('data', d => { buf += d; const m = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/); if (m) resolve(m[1]); });
  chrome.on('exit', () => reject(new Error('Chrome startet ikke')));
});
const debugPort = new URL(wsBase).port;
const pageURL = new URL(`http://127.0.0.1:${port}/${PAGE}`);
if (SEASON) pageURL.hash = SEASON;
const target = await (await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(pageURL.href)}`, { method: 'PUT' })).json();

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let seq = 0; const pending = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const send = (method, params) => { const id = ++seq; return new Promise(r => { pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); }); };
const evaluate = async expression => {
  const m = await send('Runtime.evaluate', { expression, returnByValue: true });
  if (m.error || m.result.exceptionDetails) throw new Error(JSON.stringify(m.error ?? m.result.exceptionDetails));
  return m.result.result.value;
};
// Vindusstørrelsen inkluderer rammer; lås selve visningsflaten til nøyaktig SIZE x SIZE.
await send('Emulation.setDeviceMetricsOverride', { width: W / DPR, height: H / DPR, deviceScaleFactor: DPR, mobile: false });

let ffmpeg;
try {
  for (let i = 0; ; i++) {
    if (await evaluate('!!(window.fjellOpptak && window.fjellOpptak.klar)').catch(() => false)) break;
    if (i > 150) throw new Error('Siden ble ikke klar (mangler terrain.png/mask.png?)');
    await new Promise(r => setTimeout(r, 200));
  }
  if (SEASON) {
    const actual = await evaluate('window.fjellOpptak.aarstid');
    if (actual !== SEASON) throw new Error(`Ba om ${SEASON}, men fikk ${actual}. Sjekk ${PAGE}${SEASON}.webp`);
  }
  await evaluate(`document.querySelector('.hud').hidden = true; document.documentElement.style.overflow = 'hidden';
    document.getElementById('gl').style.cssText = 'position:fixed;left:0;top:0;width:${W / DPR}px;height:${H / DPR}px'; 0`);
  const length = await evaluate('window.fjellOpptak.lengde');
  const writeOut = async (file, url) => (await import('node:fs/promises')).writeFile(path.resolve(file), Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
  if (FLIGHT || (RIDE > 0 && !STILL)) {
    // Varm opp flyvisningen også når opptaket starter med kartet.
    await evaluate(`window.fjellOpptak.bilde(${length}, 0, 1, 1, 0, 'pilot'); 0`);
    for (let i = 0; !(await evaluate('window.fjellOpptak.horisont')); i++) {
      if (i > 300) throw new Error('Fjernterrenget ble ikke lastet');
      await new Promise(r => setTimeout(r, 200));
    }
    if (SEASON && !(await evaluate('window.fjellOpptak.panorama'))) {
      throw new Error(`Mangler fjernterreng eller satellittbilde for ${SEASON} i ${PAGE}`);
    }
  }
  if (FLIGHT) {
    const shot = (time, total) => `window.fjellOpptak.bilde(${length}, 0, 1, ${FROM + time}, 0, '${FLIGHT}', ${PAN ? PAN * Math.sin(Math.PI * time / total) ** 2 : 0})`;
    if (STILL) { await writeOut(STILL, await evaluate(shot(0, DUR))); console.log(`skrev ${path.resolve(STILL)}`); }
    else {
      const frames = Math.round(DUR * FPS), log = [];
      ffmpeg = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(FPS), '-i', '-',
        '-c:v', 'libx264', '-preset', 'medium', '-crf', String(CRF), '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out],
        { stdio: ['pipe', 'inherit', 'inherit'] });
      const done = new Promise((r, j) => ffmpeg.on('exit', c => c === 0 ? r() : j(new Error('ffmpeg feilet'))));
      for (let f = 0; f < frames; f++) {
        const url = await evaluate(shot(f / FPS, DUR));
        if (LOG) log.push(await evaluate('window.fjellOpptak.fly'));
        const jpg = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
        if (!ffmpeg.stdin.write(jpg)) await new Promise(r => ffmpeg.stdin.once('drain', r));
      }
      ffmpeg.stdin.end(); await done;
      if (LOG) await (await import('node:fs/promises')).writeFile(path.resolve(LOG), JSON.stringify(log));
      console.log(`skrev ${out}  (${frames} bilder, ${FLIGHT})`);
    }
  } else if (STILL) {
    const url = await evaluate(`window.fjellOpptak.bilde(${length + AT}, 0.1, ${DIST ?? (AT ? 0.8 : 1.12)}, null, ${SHIFT})`);
    const { writeFile } = await import('node:fs/promises');
    await writeFile(path.resolve(STILL), Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
    console.log(`skrev ${path.resolve(STILL)}`);
  } else {
  const build = length / SPEED, frames = Math.round((LEAD + build + HOLD + RIDE) * FPS);

  ffmpeg = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(FPS), '-i', '-',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', String(CRF), '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out],
    { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise((r, j) => ffmpeg.on('exit', c => c === 0 ? r() : j(new Error('ffmpeg feilet'))));

  for (let f = 0; f < frames; f++) {
    const time = f / FPS;
    const url = await evaluate(`window.fjellOpptak.bilde(${(time - LEAD) * SPEED}, ${time * ORBIT}, ${DIST ?? 1.25}, ${Math.max(0, time - LEAD - build)}, ${SHIFT}, ${RIDE > 0 && time >= LEAD + build + HOLD})`);
    const jpg = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
    if (!ffmpeg.stdin.write(jpg)) await new Promise(r => ffmpeg.stdin.once('drain', r));
    if (f % 60 === 0) process.stdout.write(`\r${f}/${frames} bilder`);
  }
  ffmpeg.stdin.end(); await done;
  console.log(`\rskrev ${out}  (${frames} bilder, ${(frames / FPS).toFixed(1)} s, ${W}x${H})`);
  }
} finally {
  ws.close(); chrome.kill(); server.close();
  await new Promise(r => setTimeout(r, 300)); await rm(profile, { recursive: true, force: true }).catch(() => {});
}
