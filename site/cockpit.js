// Instrumentene tegnes i samme koordinatsystem uansett skjermoppløsning.
// Alt som ikke endrer seg (karm, spaker, panel, skalaer og skruer) tegnes én gang til to mellomlagre og kopieres
// inn i hvert bilde. Bare visere, tall, horisont, kompass og lys tegnes på nytt. Det sparer flere millisekunder per bilde.
const cockpitCache = { frame: null, frameKey: '', panel: null, panelKey: '', label: 0 };
function drawCockpit(canvas, flight, view, fov, dpr, en, terrain, ground, time, sun, lightTint, sunshine) {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  const width = Math.round(w * dpr), height = Math.round(h * dpr);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const screen = canvas.getContext('2d');
  let c = screen;                     // hjelpefunksjonene tegner dit c peker: skjermen eller et mellomlager
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, w, h);
  const dotSun = axis => axis.reduce((s, v, i) => s + v * sun[i], 0);
  const sideLight = dotSun(flight.r), overhead = dotSun(flight.u);
  const toSun = dotSun(flight.f);
  const evening = lightTint[0] * lightTint[1];
  const daylight = sunshine * Math.max(0, Math.min(1, overhead * 1.6 + .15));
  const metal = (y, end, ...colors) => {
    const g = c.createLinearGradient(0, y, 0, end);
    colors.forEach((col, i) => g.addColorStop(i / (colors.length - 1), col));
    return g;
  };
  function shape(path, fill, stroke, size = 1) {
    const p = new Path2D(path);
    c.fillStyle = fill; c.fill(p);
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = size; c.stroke(p); }
  }
  function disk(x, y, radius, color) {
    c.beginPath(); c.arc(x, y, radius, 0, 2 * Math.PI);
    c.fillStyle = color; c.fill();
  }
  function text(value, x, y, size, color = '#f2f4ed') {
    c.font = 'bold ' + size + 'px monospace';
    c.textBaseline = 'middle'; c.textAlign = 'center'; c.fillStyle = color;
    c.fillText(value, x, y);
  }
  const { p, f, speed, climb, rate } = flight;
  const altitude = Math.round(p[1] * 1000);
  const track = (Math.round(Math.atan2(f[0], -f[2]) * 180 / Math.PI) + 360) % 360;
  const course = String(track).padStart(3, '0') + '°';
  const focal = h / (2 * Math.tan(fov / 2));
  const scale = Math.min(w / 960, h / 1260, 1.65);
  const offset = Math.sin(view.yaw) * focal;
  const base = h + Math.max(0, view.pitch + .08) * focal;
  const top = base - 490 * scale;
  // Solslør i pleksiglasset, projisert med samme synsfelt som kameraet.
  const forward = toSun * Math.cos(view.yaw) + sideLight * Math.sin(view.yaw);
  const depth = forward * Math.cos(view.pitch) + overhead * Math.sin(view.pitch);
  if (depth > .28) {
    const x = w/2 + focal * (sideLight * Math.cos(view.yaw) - toSun * Math.sin(view.yaw)) / depth;
    const y = h/2 - focal * (overhead * Math.cos(view.pitch) - forward * Math.sin(view.pitch)) / depth;
    const glare = c.createRadialGradient(x,y,0,x,y,h*.83);
    glare.addColorStop(0, `rgba(255,${244-37*evening},${214-81*evening},.35)`); glare.addColorStop(.26,'#ffe8c31a'); glare.addColorStop(1,'#e0eaff00');
    c.globalAlpha = sunshine; c.fillStyle = glare; c.fillRect(0,0,w,h); c.globalAlpha = 1;
  }
  // Spakene ligger parallelt med karmen. Samme mål på begge sider,
  // men teksten må leses riktig vei også når venstre side speilvendes.
  function handle(side) {
    const red = side > 0;
    rect(-79, -18, 158, 43, 14, '#01030799');
    rect(-78, -21, 156, 42, 13, metal(-21, 21, '#718293', '#212e3b', '#080e15'), '#03070b');
    rect(-76, -19, 152, 38, 11, metal(-19, 19, '#303f4d', '#19232d', '#101923'));
    screw(-68, 0, 3.4); screw(68, 0, 3.4);

    // Merking, retningspil og innfelt føringsskinne.
    c.save(); c.translate(-40, 0); c.scale(side, 1);
    text(red ? 'CANOPY' : 'AIRBRAKE', 0, -4, 8.5, '#e3e7e6');
    c.scale(side, 1);
    shape('M-16 6 L-9 2 L-9 5 H13 V7 H-9 V10Z', red ? '#ff7962' : '#7dbbff');
    c.restore();
    rect(-14, -9, 73, 19, 9, metal(-9, 10, '#05090e', '#657485'));
    rect(-13, -8, 71, 16, 8, '#02060b');
    rect(-9, -2, 51, 6, 3, metal(-2, 4, '#586675', '#e9f2f3', '#495664', '#131f28'));
    for (let i = 0; i <= 8; i++) {
      c.fillStyle = i % 4 === 0 ? '#b8c3cc' : '#758290';
      c.fillRect(-5 + i * 7, -12, 1, i % 4 === 0 ? -4 : -2);
    }

    // Gummigrep med lysrefleks, riller og metallkrage.
    rect(9, -8, 50, 26, 12, '#0008');
    rect(8, -8, 15, 16, 4, metal(-8, 8, '#41525f', '#f1f5fa', '#77858e', '#18202a'));
    rect(13, -10, 10, 20, 4, metal(-10, 10, '#788390', '#171e24', '#05090d'));
    const grip = red
      ? metal(-12, 12, '#ffac83', '#eb462b', '#bd2116', '#750e0a', '#420b0c')
      : metal(-12, 12, '#99d2ff', '#357fd9', '#1854ac', '#0d3373', '#0b1a3e');
    rect(16, -12, 41, 24, 9, grip, '#060a1088');
    rect(21, -10, 29, 3, 1.5, '#ffffff38');
    for (let x = 24; x <= 44; x += 4) {
      rect(x, -8, 1.5, 17, .75, '#140f1b4d');
      rect(x + 1.5, -8, .8, 16, .4, '#ffffff30');
    }
  }

  // Karm, gummipakning og polstret sidevegg følger én felles kurve.
  function sideDetail(side, lightOnly) {
    const u = Math.min(1.65, w / 1570, h / 900);
    const P = [[.16 * w, 0], [.48 * w, -.05 * h], [.51 * w, -.31 * h]];
    const at = (t, inset = 0) => {
      const k = 1 - t, x = k*k*P[0][0] + 2*k*t*P[1][0] + t*t*P[2][0], y = k*k*P[0][1] + 2*k*t*P[1][1] + t*t*P[2][1];
      const dx = 2*k*(P[1][0]-P[0][0]) + 2*t*(P[2][0]-P[1][0]), dy = 2*k*(P[1][1]-P[0][1]) + 2*t*(P[2][1]-P[1][1]), l = Math.hypot(dx, dy);
      return [x - dy / l * inset * u, y + dx / l * inset * u, Math.atan2(dy, dx)];
    };
    c.save(); c.translate(w / 2, h); c.scale(side, 1);
    c.save();
    c.beginPath(); c.moveTo(...P[0]); c.quadraticCurveTo(...P[1], ...P[2]);
    c.lineTo(.53 * w, 0); c.closePath(); c.clip();
    if (lightOnly) {                  // sollyset på sideveggen skifter med kursen og tegnes i hvert bilde
      const light = daylight * (.5 + .5 * sideLight * side);
      c.fillStyle = metal(-.23 * h, 0, 'rgba(255,236,200,' + .14 * light + ')', '#03081718', '#02061155');
      c.fillRect(0, -.35 * h, .53 * w, .35 * h);
      c.restore(); c.restore();
      return;
    }
    c.fillStyle = metal(-.3 * h, 0, '#344859', '#182532', '#070e17');
    c.fillRect(0, -.35 * h, .53 * w, .35 * h);
    // Flere strøk langs samme kant gir et avrundet tverrsnitt.
    const edge = new Path2D();
    edge.moveTo(...P[0]); edge.quadraticCurveTo(...P[1], ...P[2]);
    function band(depth, color) {
      c.lineWidth = 2 * depth * u; c.strokeStyle = color; c.stroke(edge);
    }
    band(87, '#05090e');
    band(84, '#2c3d4d');
    band(82, metal(-.23 * h, 0, '#304355', '#111d29', '#0a131d'));
    band(33, '#080f18');
    band(31, '#465668');
    band(29, '#233241');
    band(26, '#080d14');
    band(22, '#627589');
    band(21, metal(-.25 * h, 0, '#52687b', '#263847', '#172432'));
    band(8, '#0b1118');
    band(5, '#26333f');
    band(3, '#99acba');
    band(1, '#d2e2eb');
    for (let t = .22; t < .99; t += .087) {
      const [x, y] = at(t, 14);
      c.save(); c.translate(x, y); c.scale(u, u);
      screw(0, 0, 3.2);
      c.restore();
    }
    // På smale skjermer dekker instrumentpanelet sidekonsollene.
    if (w > h && u > .34) {
      const [x, y, angle] = at(.55, 53);
      c.save(); c.translate(x, y); c.rotate(angle); c.scale(u, u);
      handle(side);
      c.restore();
    }
    c.restore();
    // Lufteluke i pleksiglasset på venstre side
    if (side < 0) {
      const x = .405 * w, y = -.50 * h, ww = Math.max(34, .075 * w), hh = ww * .62;
      c.beginPath(); c.roundRect(x, y, ww, hh, hh * .28);
      c.fillStyle = '#ffffff0a'; c.fill(); c.strokeStyle = '#e4f3ff55'; c.lineWidth = 1.6 * u; c.stroke();
      c.beginPath(); c.roundRect(x + 2.5 * u, y + 2.5 * u, ww - 5 * u, hh - 5 * u, hh * .24); c.strokeStyle = '#0a182433'; c.lineWidth = u; c.stroke();
      disk(x + ww * .16, y + hh * .5, 3 * u, '#1b2732'); disk(x + ww * .16 - u, y + hh * .5 - u, 1.2 * u, '#9db0bd');
    }
    c.restore();
  }
  // Svake speilinger og skrogkant i pleksiglasset.
  const frameKey = width + ',' + height + ',' + dpr;
  if (cockpitCache.frameKey !== frameKey) {
    const layer = cockpitCache.frame ??= document.createElement('canvas');
    layer.width = width; layer.height = height;
    c = layer.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (const side of [-1, 1]) {
      c.save(); c.translate(w / 2, h); c.scale(side * w, h);
      shape('M .43 -.03 Q .495 -.15 .505 -.65 Q .51 -.17 .43 -.03', '#d5efff30');
      c.restore();
      sideDetail(side);
    }
    c = screen; cockpitCache.frameKey = frameKey;
  }
  c.setTransform(1, 0, 0, 1, 0, 0); c.drawImage(cockpitCache.frame, 0, 0); c.setTransform(dpr, 0, 0, dpr, 0, 0);
  for (const side of [-1, 1]) sideDetail(side, true);
  if (Math.abs(view.yaw) > Math.PI / 2) return;
  // Panelet ligger i et eget mellomlager og flyttes hele piksler, så tekst og streker holder seg skarpe.
  const k = scale * dpr, X0 = -545, Y0 = -30;
  const panelKey = k + '';
  const still = cockpitCache.panelKey !== panelKey;        // true: tegn det faste til mellomlageret nå
  if (still) {
    const layer = cockpitCache.panel ??= document.createElement('canvas');
    layer.width = Math.ceil(1090 * k); layer.height = Math.ceil(548 * k);
    c = layer.getContext('2d'); c.setTransform(k, 0, 0, k, -X0 * k, -Y0 * k);
    panelParts(true);
    c = screen; cockpitCache.panelKey = panelKey;
  }
  const ox = Math.round((w / 2 - offset) * dpr + X0 * k), oy = Math.round(top * dpr + Y0 * k);
  c.setTransform(1, 0, 0, 1, 0, 0); c.drawImage(cockpitCache.panel, ox, oy);
  c.setTransform(k, 0, 0, k, ox - X0 * k, oy - Y0 * k);
  panelParts(false);
  if (time - cockpitCache.label > 1 || time < cockpitCache.label) {       // skjermlesere trenger ikke 60 oppdateringer i sekundet
    cockpitCache.label = time;
    const label = en ? 'Ground speed, altitude, vertical speed, track' : 'Bakkefart, høyde, vertikalhastighet, kurs';
    canvas.setAttribute('aria-label', label + ': ' + Math.round(speed) + ' km/h, ' + altitude + ' m, ' + climb.toFixed(1) + ' m/s, ' + track + '°');
  }
  function rect(x, y, width, height, radius, fill, stroke) {
    c.beginPath(); c.roundRect(x, y, width, height, radius);
    c.fillStyle = fill; c.fill();
    if (stroke) { c.lineWidth = 1.5; c.strokeStyle = stroke; c.stroke(); }
  }
  function screw(x, y, size = 6) {
    c.save(); c.translate(x, y);
    disk(0, 1, size + 1, '#04080c');
    disk(0, 0, size, metal(-size, size, '#97aabb', '#253240', '#070e14', '#40505b'));
    c.rotate(Math.sin(x + y) * 3);
    c.fillStyle = '#060d15'; c.fillRect(-size * .64, -1, size * 1.28, 2);
    c.restore();
  }
  function knob(x, y, size) {
    c.save(); c.translate(x, y);
    disk(1, 3, size + 2, '#060b13');
    disk(0, 0, size, metal(-size, size, '#748596', '#0b111c', '#152331'));
    for (let i = 0; i < 20; i++) {
      c.rotate(Math.PI / 10); c.fillStyle = '#070c12'; c.fillRect(-1, -size, 2, 5);
    }
    disk(0, 0, size * .73, '#1b2530');
    c.fillStyle = '#c7d8d9'; c.fillRect(-1, -size * .72, 2, 6);
    c.restore();
  }

  // fixed = true: bare det som aldri endrer seg (til mellomlageret). false: bare det som beveger seg, oppå kopien.
  function panelParts(fixed) {
  const moving = !fixed;
  const hood = 'M-477 510 C-426 288 -325 63 -168 23 Q-99 4 0 6 Q99 4 168 23 C325 63 426 288 477 510Z';
  const face = 'M-447 510 C-397 293 -299 89 -156 53 Q0 14 156 53 C299 89 397 293 447 510Z';
  if (moving) {
  // Ulltråden er en visuell effekt. Flybanen har ingen vindmodell.
  const sway = 5 * Math.sin(time * 4) + 2 * Math.sin(time * 11);
  c.beginPath(); c.moveTo(0, -73); c.quadraticCurveTo(-sway, -116, sway, -181);
  c.strokeStyle = '#561c1c'; c.lineWidth = 4; c.stroke();
  c.strokeStyle = '#f15134'; c.lineWidth = 2; c.stroke();
  rect(-9, -78, 18, 10, 2, '#d8e4dfaa', '#454a4b88');
  }
  if (fixed) {
  // Polstret skjerm, innfelt frontplate og utsparinger til beina.
  shape(hood, metal(4, 70, '#8498ac', '#26384b', '#070f1b'), '#526579', 3);
  const surface = c.createRadialGradient(-120, 290, 10, 0, 270, 365);
  surface.addColorStop(0, '#526679'); surface.addColorStop(.74, '#324657'); surface.addColorStop(1, '#142434');
  c.save(); c.clip(new Path2D(face)); shape(face, surface);
  c.shadowColor = '#020811'; c.shadowBlur = 28 * scale * dpr;
  c.strokeStyle = '#061222'; c.lineWidth = 13; c.stroke(new Path2D(face));
  c.restore();
  for (const side of [-1, 1]) {
    c.save(); c.scale(side, 1);
    shape('M94 510 Q101 391 238 392 Q360 385 482 489 L482 510Z', '#030810', '#273747', 4);
    shape('M134 510 Q221 350 495 466 L536 510Z', metal(409, 490, '#202c3b', '#091426', '#040912'));
    c.save(); c.clip(new Path2D('M134 510 Q221 350 495 466 L536 510Z'));
    for (let i = 1; i < 6; i++) {         // polstrede ribber i knepanelet
      const d = i * 17;
      c.beginPath(); c.moveTo(134 + d * .2, 510 + d); c.quadraticCurveTo(221, 350 + d * 1.5, 495, 466 + d);
      c.strokeStyle = '#33465a'; c.lineWidth = 1.5; c.stroke();
      c.beginPath(); c.moveTo(134 + d * .2, 513 + d); c.quadraticCurveTo(221, 353 + d * 1.5, 495, 469 + d);
      c.strokeStyle = '#02060b'; c.lineWidth = 2; c.stroke();
    }
    c.restore();
    screw(370, 365, 8); screw(440, 452, 6);
    c.restore();
  }
  }

  function instrument(x, y, radius, light = false) {
    c.save(); c.translate(x, y); c.scale(radius / 85, radius / 85);
    if (moving) return;
    for (const dx of [-74, 74]) for (const dy of [-74, 74]) screw(dx, dy, 7);
    disk(0, 3, 89, '#09111b');
    disk(0, 0, 87, metal(-87, 87, '#748296', '#0b1320', '#020812', '#728293'));
    disk(0, 0, 83, '#030711'); disk(0, 0, 78, '#475060');
    disk(0, 0, 76, light ? '#eceddc' : '#0c131e');
  }
  function glass() {
    c.save(); c.beginPath(); c.arc(0, 0, 76, 0, 2 * Math.PI); c.clip();
    c.rotate(-.36 + sideLight * .62);
    const glint = c.createRadialGradient(60*sideLight,-46,0,60*sideLight,-46,66);
    glint.addColorStop(0, 'rgba(255,242,209,' + (.08 + daylight*.18) + ')');
    glint.addColorStop(1, '#fffffe00');
    disk(0,0,76,glint);
    shape('M-90 -80 H90 V-28 Q0 -5 -90 -18Z', metal(-76, -12, '#d5f2ff0c', '#c4e6ff33'));
    const g = c.createRadialGradient(0, 5, 50, 0, 5, 81);
    g.addColorStop(0, '#00000000'); g.addColorStop(1, '#000919a6');
    disk(0, 0, 82, g);
    c.restore(); c.restore();
  }
  const done = () => fixed ? c.restore() : glass();        // det faste har ikke glass: det ligger over viserne
  function hand(a, length, color, size) {
    c.save(); c.rotate(a);
    c.shadowColor = '#0009'; c.shadowBlur = 3; c.shadowOffsetY = 2;
    shape('M-17 -' + size + ' L' + length + ' -1 l5 1 -5 1 L-17 ' + size + 'Z', color);
    c.restore();
  }
  function gauge(x, y, radius, title, unit, value, min, max, divisions, light = false) {
    instrument(x, y, radius, light);
    const ink = light ? '#182637' : '#f4f7f0';
    const alt = title === 'ALT';
    const angle = v => Math.PI * (alt ? -0.5 + v / 5 : -1.30 + 1.60 * (v - min) / (max - min));
    if (fixed) {
    if (title === 'GS') {
      for (const [start, end, color] of [[0,60,'#eceee5'], [60,180,'#34bd93'], [180,260,'#e7bc48'], [260,300,'#e56e4c']]) {
        c.beginPath(); c.arc(0, 0, 74, angle(start), angle(end));
        c.lineWidth = 4; c.strokeStyle = color; c.stroke();
      }
    }
    const ticks = divisions * (alt ? 10 : 5);
    for (let i = 0; i <= ticks; i++) {
      if (alt && i === ticks) break;
      const v = min + i * (max - min) / ticks;
      const a = angle(v), major = i % (ticks / divisions) === 0;
      c.save(); c.rotate(a); c.fillStyle = ink;
      c.fillRect(major ? 60 : 66, -1, major ? 11 : 5, major ? 3 : 1.4);
      c.restore();
      if (major) text(Math.round(v), 49 * Math.cos(a), 49 * Math.sin(a), alt ? 18 : 14, ink);
    }
    text(title, 0, -22, 12, ink); text(unit, 0, 19, 11, ink);
    return c.restore();
    }
    if (alt) hand(angle(altitude / 1000), 32, '#ebeee7', 6);
    hand(angle(alt ? altitude / 100 : Math.max(min, Math.min(max, value))), 65, ink, 3.5);
    disk(0, 0, 8, '#141b24'); disk(0, 0, 4, '#79868e');
    glass();
  }
  gauge(-92, 326, 84, 'GS', 'km/h', speed, 0, 300, 6);
  gauge(92, 326, 84, 'ALT', '×100 m', altitude, 0, 10, 10);
  gauge(-184, 165, 62, 'VARIO', 'm/s', climb, -20, 20, 8, true);

  // Kunstig horisont fra flyets lokale akser.
  instrument(184, 165, 62);
  if (fixed) c.restore(); else {
  c.save(); c.beginPath(); c.arc(0, 0, 74, 0, 2 * Math.PI); c.clip();
  c.rotate(Math.atan2(-flight.r[1], flight.u[1]));
  c.translate(0, Math.asin(f[1]) * 106);
  c.fillStyle = '#4380aa'; c.fillRect(-140, -210, 280, 210);
  c.fillStyle = '#825639'; c.fillRect(-140, 0, 280, 210);
  c.fillStyle = '#ffffff'; c.fillRect(-120, -1, 240, 2);
  for (let i = -4; i <= 4; i++) if (i) c.fillRect(-14, i * 18.5, 28, 1.5);
  c.restore();
  shape('M-62 -3H-19L-12 7H-17L-23 2H-62Z M62 -3H19L12 7H17L23 2H62Z', '#ffb53d', '#28221b');
  disk(0, 0, 4, '#ffc655'); glass();
  }

  // Nordvendt navigasjonsskjerm med flyets faktiske posisjon.
  if (fixed) {
  rect(-104, 64, 208, 163, 12, '#0b1523', '#536271');
  rect(-88, 79, 176, 121, 4, '#03070c');
  c.drawImage(navigationMap(terrain), -82, 84, 164, 106);
  for (const x of [-90, 90]) { knob(x, 211, 11); screw(x, 73, 4); }
  for (let i = -2; i <= 2; i++) rect(i * 29 - 10, 205, 20, 10, 3, '#334254', '#030812');
  } else {
  c.save(); c.beginPath(); c.rect(-82, 84, 164, 106); c.clip();
  c.translate(p[0] * 164 / FJELL.extent[0], 137 + p[2] * 106 / FJELL.extent[1]);
  c.rotate(track * Math.PI / 180);
  shape('M0 -12 L9 8 0 4 -9 8Z', '#fff', '#421d1c', 2); c.restore();
  rect(-82, 177, 164, 18, 0, '#09131de6');
  text('TRK ' + course + '   ' + altitude + ' m', 0, 186, 13, '#cff3d8');
  }

  // Kompass over kartet, med fast kursstrek.
  if (fixed) {
  rect(-76, -21, 152, 64, 9, metal(-21, 43, '#607385', '#131c27', '#030a13'), '#192b3c');
  rect(-61, -12, 122, 44, 6, '#09121b');
  for (const x of [-68, 68]) screw(x, 10, 5);
  } else {
  c.beginPath(); c.roundRect(-61, -12, 122, 44, 6);
  c.save(); c.clip();
  for (let i = -30; i <= 30; i++) {
    const heading = (track + i + 360) % 360;
    if (heading % 5) continue;
    c.fillStyle = '#e4eee7'; c.fillRect(i * 2.4, 20, 1.5, heading % 10 ? 5 : 10);
    if (!(heading % 10)) text(({0:'N',90:'E',180:'S',270:'W'})[heading] || heading / 10, i * 2.4, 7, 12);
  }
  c.restore(); c.fillStyle = '#ff703b'; c.fillRect(-1, -11, 2, 42);
  }

  for (const side of [-1, 1]) {
    const x = side * 259;
    instrument(x, 315, 58);
    if (fixed) {
      text(side < 0 ? 'GROUND SPEED' : 'CLEARANCE', 0, -39, 12);
      rect(-61, -25, 122, 43, 4, side < 0 ? '#bbd0c3' : '#82c095');
      knob(-31, 45, 10); knob(31, 45, 10);
    } else {
      text(side < 0 ? Math.round(speed) + ' km/h' : Math.round(altitude - ground) + ' m', 0, -3, 23, '#132920');
      text(side < 0 ? 'SIM ×' + rate : 'AGL', 0, 36, 14);
    }
    done();
    if (fixed) for (const dx of [-16,16]) {
      const tx = x + dx + 11 * side;
      disk(tx, 225, 10, '#070d14'); disk(tx, 225, 8, '#b99251');
      rect(tx - 3, 207, 6, 20, 3, '#c8d2d1', '#526172');
    }
  }
  if (fixed) {
    rect(-89, 424, 178, 77, 18, '#0b1521', '#536272');
    rect(-57, 435, 114, 33, 4, '#18292d');
    knob(-72, 451, 10); knob(72, 451, 10);
    return;
  }
  text('V/S ' + climb.toFixed(1), 0, 452, 18, '#c0ecbf');
  // Lys fra siden og skygge fra instrumenthetten.
  c.save(); c.clip(new Path2D(face));
  const lighting = c.createLinearGradient(-360,0,360,0);
  const tint = side => 'rgba(6,17,33,' + (.22 - .16*daylight - .06*side*sideLight) + ')';
  lighting.addColorStop(0, tint(-1)); lighting.addColorStop(1, tint(1));
  c.fillStyle = lighting; c.fillRect(-470,0,940,500);
  const sx = sideLight * 330;
  const beam = c.createRadialGradient(sx,255,12,sx,255,390);
  const reflected = `255,${223-58*evening},${175-97*evening}`;
  beam.addColorStop(0, 'rgba(' + reflected + ',' + (daylight * (.16 - .08*toSun + .32*evening)) + ')');
  beam.addColorStop(1, '#ffe5c400'); c.fillStyle = beam; c.fillRect(-470,0,940,500);
  c.restore();
  }
}

// Tegn terrengskygge og sløyfe én gang per fjell.
function navigationMap(terrain) {
  if (terrain.map) return terrain.map;
  const { gw, gh, heights, path } = terrain;
  const map = document.createElement('canvas');
  map.width = gw; map.height = gh;
  const c = map.getContext('2d'), img = c.createImageData(gw, gh);
  for (let i = 0; i < heights.length; i++) {
    const h = heights[i], z = h / FJELL.peak;
    const shade = Math.min(1.3, Math.max(.48, .94 + (h - (heights[i - gw] ?? h)) / 95));
    const rgb = h < 1 ? [46, 94, 119] : [68 + z * 133, 112 + z * 72, 66 + z * 96];
    for (let k = 0; k < 3; k++) img.data[4*i+k] = rgb[k] * shade;
    img.data[4*i+3] = 255;
  }
  c.putImageData(img, 0, 0);
  c.strokeStyle = '#ffbe56'; c.lineWidth = 2; c.beginPath();
  path.xs.forEach((x, i) => c.lineTo(gw * (.5 + x / FJELL.extent[0]), gh * (.5 + path.zs[i] / FJELL.extent[1])));
  c.closePath(); c.stroke();
  terrain.map = map;
  return map;
}
