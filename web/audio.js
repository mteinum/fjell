// Lyd i seilflyet. Vind, radio og skrogknirk er opptak laget med ElevenLabs og bearbeidet i tools/lyd.py;
// de ligger i lyd/ på nettstedet. Variometeret lages her, så det følger stigning og synk nøyaktig.
// Ingenting lastes eller spilles før brukeren trykker på lydknappen (nettleserne krever et trykk).
(() => {
  const toggle = document.getElementById('sound');
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!toggle || !AC) return;      // uten Web Audio blir knappen aldri vist (CSS viser den bare med .har-lyd)
  document.documentElement.classList.add('har-lyd');

  const FILES = ['vind', 'radio1', 'radio2', 'radio3', 'radio4', 'radio5', 'radio6', 'knirk1', 'knirk2', 'knirk3'];
  const WIND_PAD = 0.25, WIND_PERIOD = 18;      // sløyfa ligger inni fila, se tools/lyd.py
  const RADIO_FIRST = [14, 24], RADIO_GAP = [50, 85];   // sekunder til første melding, og mellom meldingene
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const between = ([a, b]) => a + Math.random() * (b - a);

  let ctx, master, windSrc, windGain, windFilter, varioBus, osc, oscGain, radioGain, creakGain;
  let buffers = null, loading = null, timer = 0;
  let on = false;            // brukeren har slått på lyd
  let flight = null;         // flyets tilstand mens man sitter på, ellers null
  let nextBeep = 0, beeping = false;
  let radioAt = 0, radioEnds = 0, queue = [];
  let lastBank = null, lastTick = 0, creakAt = 0;
  const live = new Set();    // radio og knirk som spiller nå

  function decode(data) {      // eldre Safari har bare varianten med tilbakekall
    return new Promise((ok, fail) => { const p = ctx.decodeAudioData(data, ok, fail); if (p && p.catch) p.catch(fail); });
  }
  function load() {
    if (loading) return loading;
    const v = toggle.dataset.v ? '?v=' + toggle.dataset.v : '';
    loading = Promise.all(FILES.map(name =>
      fetch(`../lyd/${name}.mp3${v}`).then(r => { if (!r.ok) throw new Error(name + ' ' + r.status); return r.arrayBuffer(); }).then(decode)
    )).then(list => { buffers = {}; FILES.forEach((name, i) => buffers[name] = list[i]); });
    loading.catch(() => { loading = null; });
    return loading;
  }
  function build() {
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = 0; master.connect(ctx.destination);
    windFilter = ctx.createBiquadFilter(); windFilter.type = 'lowpass'; windFilter.frequency.value = 1400; windFilter.Q.value = 0.4;
    windGain = ctx.createGain(); windGain.gain.value = 0.2;
    windFilter.connect(windGain).connect(master);
    varioBus = ctx.createGain(); varioBus.gain.value = 1; varioBus.connect(master);
    osc = ctx.createOscillator(); osc.type = 'triangle'; osc.frequency.value = 700;
    oscGain = ctx.createGain(); oscGain.gain.value = 0;
    osc.connect(oscGain).connect(varioBus); osc.start();
    radioGain = ctx.createGain(); radioGain.gain.value = 0.34; radioGain.connect(master);
    creakGain = ctx.createGain(); creakGain.gain.value = 0.2; creakGain.connect(master);
  }
  function startWind() {
    if (windSrc || !buffers) return;
    windSrc = ctx.createBufferSource(); windSrc.buffer = buffers.vind;
    windSrc.loop = true; windSrc.loopStart = WIND_PAD; windSrc.loopEnd = WIND_PAD + WIND_PERIOD;
    windSrc.connect(windFilter); windSrc.start(0, WIND_PAD + Math.random() * WIND_PERIOD * 0.9);
  }
  function play(name, dest, rate = 1) {
    const src = ctx.createBufferSource(); src.buffer = buffers[name]; src.playbackRate.value = rate;
    src.connect(dest); src.start();
    live.add(src); src.onended = () => live.delete(src);
    return src.buffer.duration / rate;
  }

  function vario(now, climb) {
    const up = climb > 0.35, down = climb < -2;
    if (up) {
      // Stigning: pip som blir lysere og tettere jo bedre det stiger
      const k = clamp(climb / 7, 0, 1);
      osc.frequency.setTargetAtTime(620 + 620 * k, now, 0.05);
      if (!beeping) { beeping = true; oscGain.gain.cancelScheduledValues(now); oscGain.gain.setTargetAtTime(0, now, 0.01); nextBeep = now + 0.03; }
      if (now >= nextBeep) {
        const gap = 0.52 - 0.36 * k, len = gap * 0.5, amp = 0.05 + 0.03 * k;
        const g = oscGain.gain;
        g.cancelScheduledValues(now); g.setValueAtTime(0, now);
        g.linearRampToValueAtTime(amp, now + 0.012); g.setValueAtTime(amp, now + len); g.linearRampToValueAtTime(0, now + len + 0.02);
        nextBeep = now + gap;
      }
    } else {
      if (beeping) { beeping = false; oscGain.gain.cancelScheduledValues(now); }
      // Synk: lav, jevn tone som faller med synket. I rolig luft er variometeret stille.
      const k = clamp((-climb - 2) / 6, 0, 1);
      if (down) osc.frequency.setTargetAtTime(330 - 110 * k, now, 0.15);
      oscGain.gain.setTargetAtTime(down ? 0.022 + 0.02 * k : 0, now, 0.12);
    }
  }
  function radio(now) {
    if (now < radioAt || now < creakAt - 6) return;
    if (!queue.length) {       // alle meldingene i tilfeldig rekkefølge før noen kommer igjen
      queue = [1, 2, 3, 4, 5, 6].sort(() => Math.random() - 0.5);
    }
    const len = play('radio' + queue.pop(), radioGain);
    radioEnds = now + len;
    radioAt = radioEnds + between(RADIO_GAP);
    // Variometeret tier mens radioen snakker
    varioBus.gain.cancelScheduledValues(now);
    varioBus.gain.setTargetAtTime(0, now, 0.03);
    varioBus.gain.setTargetAtTime(1, radioEnds + 0.25, 0.2);
  }
  function creak(now, dt) {
    const bank = flight.r[1];                       // høyre vingetupp opp eller ned
    const rate = lastBank === null ? 0 : Math.abs(bank - lastBank) / dt;
    lastBank = bank;
    if (rate < 0.08 || now < creakAt || now < radioEnds + 1.5) return;
    play('knirk' + (1 + Math.floor(Math.random() * 3)), creakGain, 0.85 + Math.random() * 0.3);
    creakAt = now + 14 + Math.random() * 16;
  }
  function tick() {
    if (!on || !buffers) return;
    const now = ctx.currentTime, dt = Math.max(0.02, now - lastTick); lastTick = now;
    if (!flight) return;
    const k = clamp(((flight.speed || 0) - 60) / 75, 0, 1);        // flyet holder omtrent 60–135 km/t
    windGain.gain.setTargetAtTime(0.13 + 0.3 * k, now, 0.5);
    windFilter.frequency.setTargetAtTime(750 + 2600 * k, now, 0.5);
    windSrc.playbackRate.setTargetAtTime(0.88 + 0.3 * k, now, 0.5);
    vario(now, flight.climb || 0);
    creak(now, dt);
    radio(now);
  }

  function show() {
    toggle.setAttribute('aria-pressed', on);
    toggle.removeAttribute('aria-busy');
  }
  async function start() {
    if (!ctx) build();
    on = true; toggle.setAttribute('aria-pressed', 'true');
    ctx.resume();                                   // må skje i selve trykket
    if (!buffers) {
      toggle.setAttribute('aria-busy', 'true');
      try { await load(); } catch (err) { console.warn('Lyden lot seg ikke laste:', err); on = false; show(); return; }
      if (!on) { show(); return; }                  // slått av igjen mens lyden lastet
    }
    show();
    startWind();
    const now = ctx.currentTime;
    lastTick = now; lastBank = null; beeping = false;
    radioAt = now + between(RADIO_FIRST); creakAt = now + 5;
    varioBus.gain.cancelScheduledValues(now); varioBus.gain.setValueAtTime(1, now);
    master.gain.cancelScheduledValues(now); master.gain.setTargetAtTime(0.8, now, 0.4);
    clearInterval(timer); timer = setInterval(tick, 100);
  }
  function stop() {
    on = false; clearInterval(timer); show();
    if (!ctx) return;
    const now = ctx.currentTime;
    master.gain.cancelScheduledValues(now); master.gain.setTargetAtTime(0, now, 0.08);
    oscGain.gain.cancelScheduledValues(now); oscGain.gain.setTargetAtTime(0, now, 0.03);
    setTimeout(() => {         // etter uttoningen: en halv radiomelding skal ikke fortsette neste gang
      if (on) return;
      for (const src of live) { try { src.stop(); } catch (err) { /* allerede ferdig */ } }
      live.clear(); radioEnds = 0;
      if (ctx.state === 'running') ctx.suspend();
    }, 500);
  }
  toggle.addEventListener('click', () => on ? stop() : start());
  document.addEventListener('visibilitychange', () => {
    if (!ctx || !on) return;
    if (document.hidden) ctx.suspend(); else ctx.resume();
  });
  // app.js melder flyets tilstand for hvert bilde, og sier fra når brukeren går tilbake til kartet
  window.flightAudio = {
    update(state, mode) { flight = mode && state ? state : null; },
    stop,
    get on() { return on; },
    get state() { return ctx ? ctx.state : 'none'; },
  };
})();

// Rolig musikk på fjellsidene (samme stil som reelen, men lengre og roligere). Av til brukeren trykker på en av
// knappene: den ved tidslinja, eller den i seilflyet. Fila hentes først da, og går i sløyfe.
// Musikken spiller litt lavere mens cockpitlyden er på, så vind, variometer og radio høres.
(() => {
  const btns = ['musikk', 'musikk-fly'].map(id => document.getElementById(id)).filter(Boolean);
  if (!btns.length) return;
  if (typeof Audio === 'undefined') { btns.forEach(b => b.hidden = true); return; }
  const LEVEL = 0.55, UNDER = 0.3;
  let el = null, on = false, timer = 0, level = 0;
  function fade(to, then) {          // iOS lar ikke sider styre volumet; der blir det bare av og på
    clearInterval(fade.t); level = to;
    fade.t = setInterval(() => {
      const v = el.volume + Math.sign(to - el.volume) * 0.03;
      if (Math.abs(to - v) < 0.03) { el.volume = to; clearInterval(fade.t); if (then) then(); } else el.volume = v;
    }, 40);
  }
  const wanted = () => window.flightAudio && window.flightAudio.on ? UNDER : LEVEL;
  function set(state) {
    on = state; btns.forEach(b => b.setAttribute('aria-pressed', on));
    clearInterval(timer);
    if (on) {
      const v = btns[0].dataset.v;
      if (!el) { el = new Audio('../lyd/musikk.mp3' + (v ? '?v=' + v : '')); el.loop = true; el.volume = 0; }
      el.play().then(() => fade(wanted())).catch(err => { console.warn('Musikken lot seg ikke spille:', err); set(false); });
      timer = setInterval(() => { if (level !== wanted()) fade(wanted()); }, 300);
    } else if (el) { fade(0, () => el.pause()); }
  }
  btns.forEach(b => b.addEventListener('click', () => set(!on)));
  window.fjellMusikk = { get on() { return on; }, get playing() { return !!el && !el.paused; }, get volume() { return el ? el.volume : 0; } };
})();
