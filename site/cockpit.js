// Instrumentene tegnes i samme koordinatsystem uansett skjermoppløsning.
function drawCockpit(canvas, flight, view, fov, dpr, en, terrain, ground, time, sun) {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  const width = Math.round(w * dpr), height = Math.round(h * dpr);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const c = canvas.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, w, h);
  const dotSun = axis => axis.reduce((s, v, i) => s + v * sun[i], 0);
  const sideLight = dotSun(flight.r), overhead = dotSun(flight.u);
  const toSun = dotSun(flight.f);
  const daylight = Math.max(0, Math.min(1, overhead * 1.6 + .15));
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
    glare.addColorStop(0,'#fff4d659'); glare.addColorStop(.26,'#ffe8c31a'); glare.addColorStop(1,'#e0eaff00');
    c.fillStyle = glare; c.fillRect(0,0,w,h);
  }
  // Detaljer langs hettekarmen på hver side: karmlist med nagler, polstret sidevegg med søm,
  // et håndtak og et skilt. Karmen følger samme kurve som skrogkanten under.
  function sideDetail(side) {
    const u = Math.max(.6, Math.min(1.6, Math.min(w, h) / 800));
    const P = [[.16 * w, 0], [.48 * w, -.05 * h], [.51 * w, -.31 * h]];
    const at = (t, inset = 0) => {          // punkt på karmkurven, flyttet «inset» piksler inn i cockpiten
      const k = 1 - t, x = k*k*P[0][0] + 2*k*t*P[1][0] + t*t*P[2][0], y = k*k*P[0][1] + 2*k*t*P[1][1] + t*t*P[2][1];
      const dx = 2*k*(P[1][0]-P[0][0]) + 2*t*(P[2][0]-P[1][0]), dy = 2*k*(P[1][1]-P[0][1]) + 2*t*(P[2][1]-P[1][1]), l = Math.hypot(dx, dy);
      return [x - dy / l * inset, y + dx / l * inset, Math.atan2(dy, dx)];
    };
    const line = (inset, from = 0, to = 1) => {
      c.beginPath();
      for (let i = 0; i <= 28; i++) { const [x, y] = at(from + (to - from) * i / 28, inset); i ? c.lineTo(x, y) : c.moveTo(x, y); }
    };
    c.save(); c.translate(w / 2, h); c.scale(side, 1);
    c.lineCap = 'round';
    // Sideveggen: lysere oppe ved karmen der dagslyset faller inn
    c.save();
    c.beginPath(); c.moveTo(P[0][0], 0); c.quadraticCurveTo(P[1][0], P[1][1], P[2][0], P[2][1]); c.lineTo(.53 * w, 0); c.closePath(); c.clip();
    const wall = c.createLinearGradient(0, -.3 * h, 0, 0);
    wall.addColorStop(0, '#22364a'); wall.addColorStop(.55, '#122131'); wall.addColorStop(1, '#070e17');
    c.fillStyle = wall; c.fillRect(0, -.35 * h, .53 * w, .35 * h);
    // Karmlist med tetningslist
    line(13 * u); c.strokeStyle = '#2b3f52'; c.lineWidth = 15 * u; c.stroke();
    line(1.5 * u); c.strokeStyle = '#8ba3b3'; c.lineWidth = 4 * u; c.stroke();      // lys kant mot pleksiglasset
    line(6 * u); c.strokeStyle = '#0a1420'; c.lineWidth = 2.5 * u; c.stroke();
    line(20.5 * u); c.strokeStyle = '#4c6377'; c.lineWidth = 1.2 * u; c.stroke();
    line(22 * u); c.strokeStyle = '#04090f'; c.lineWidth = 2 * u; c.stroke();
    // Polstring: to sømmer med sting
    c.setLineDash([5 * u, 4 * u]);
    line(38 * u); c.strokeStyle = '#51687c'; c.lineWidth = 1.1 * u; c.stroke();
    line(78 * u, .25); c.strokeStyle = '#3a4f62'; c.stroke();
    c.setLineDash([]);
    line(41 * u); c.strokeStyle = '#03070c88'; c.lineWidth = 2.5 * u; c.stroke();
    // Nagler i karmlista
    for (let t = .2; t < .99; t += .075) {
      const [x, y] = at(t, 13 * u);
      disk(x + .6 * u, y + .8 * u, 3.4 * u, '#04080d');
      disk(x, y, 2.8 * u, '#6f8496'); disk(x - .7 * u, y - .7 * u, 1.2 * u, '#c3d3df');
    }
    // Håndtak: rødt hettenødutløs på høyre side, blått luftbremshåndtak på venstre
    const [hx, hy, ha] = at(.64, 56 * u);
    c.save(); c.translate(hx, hy); c.rotate(ha);
    c.fillStyle = '#04080d'; c.beginPath(); c.roundRect(-34 * u, -5 * u, 68 * u, 13 * u, 6 * u); c.fill();       // spor
    c.fillStyle = '#7d8b96'; c.fillRect(-26 * u, -1.5 * u, 30 * u, 4 * u);                                          // stang
    const grip = c.createLinearGradient(0, -8 * u, 0, 9 * u);
    if (side > 0) { grip.addColorStop(0, '#f0705c'); grip.addColorStop(.5, '#c5281f'); grip.addColorStop(1, '#6d0f0c'); }
    else { grip.addColorStop(0, '#6aa3e6'); grip.addColorStop(.5, '#2460ad'); grip.addColorStop(1, '#0f2c57'); }
    c.fillStyle = grip; c.beginPath(); c.roundRect(2 * u, -8 * u, 30 * u, 17 * u, 7 * u); c.fill();
    c.strokeStyle = '#ffffff40'; c.lineWidth = u; c.beginPath(); c.moveTo(8 * u, -5 * u); c.lineTo(26 * u, -5 * u); c.stroke();
    c.restore();
    // Skilt ved håndtaket (for lite til å leses, som i et ekte fly sett herfra)
    const [sx, sy, sa] = at(.46, 60 * u);
    c.save(); c.translate(sx, sy); c.rotate(sa);
    c.fillStyle = side > 0 ? '#b8382e' : '#d9dfd6'; c.beginPath(); c.roundRect(-22 * u, -8 * u, 44 * u, 16 * u, 2 * u); c.fill();
    c.fillStyle = side > 0 ? '#f6e9e2' : '#1a2630';
    for (const [x, y, l] of [[-17, -4, 34], [-17, 0, 26], [-17, 4, 30]]) c.fillRect(x * u, (y - .8) * u, l * u, 1.6 * u);
    disk(-19.5 * u, -5.5 * u, 1 * u, '#0008'); disk(19.5 * u, 5.5 * u, 1 * u, '#0008');
    c.restore();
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
  for (const side of [-1, 1]) {
    c.save(); c.translate(w / 2, h); c.scale(side * w, h);
    shape('M .16 0 Q .48 -.05 .51 -.31 L .52 0Z', '#0c1823');
    shape('M .16 0 Q .48 -.05 .51 -.31 Q .48 -.02 .23 0Z', '#819bab');
    shape('M .43 -.03 Q .495 -.15 .505 -.65 Q .51 -.17 .43 -.03', '#d5efff30');
    c.restore();
    sideDetail(side);
  }
  if (Math.abs(view.yaw) > Math.PI / 2) return;
  c.translate(w / 2 - offset, top);
  c.scale(scale, scale);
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

  // Ulltråden er en visuell effekt. Flybanen har ingen vindmodell.
  const sway = 5 * Math.sin(time * 4) + 2 * Math.sin(time * 11);
  c.beginPath(); c.moveTo(0, -73); c.quadraticCurveTo(-sway, -116, sway, -181);
  c.strokeStyle = '#561c1c'; c.lineWidth = 4; c.stroke();
  c.strokeStyle = '#f15134'; c.lineWidth = 2; c.stroke();
  rect(-9, -78, 18, 10, 2, '#d8e4dfaa', '#454a4b88');

  // Polstret skjerm, innfelt frontplate og utsparinger til beina.
  const hood = 'M-477 510 C-426 288 -325 63 -168 23 Q-99 4 0 6 Q99 4 168 23 C325 63 426 288 477 510Z';
  shape(hood, metal(4, 70, '#8498ac', '#26384b', '#070f1b'), '#526579', 3);
  const face = 'M-447 510 C-397 293 -299 89 -156 53 Q0 14 156 53 C299 89 397 293 447 510Z';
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

  function instrument(x, y, radius, light = false) {
    c.save(); c.translate(x, y); c.scale(radius / 85, radius / 85);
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

  // Nordvendt navigasjonsskjerm med flyets faktiske posisjon.
  rect(-104, 64, 208, 163, 12, '#0b1523', '#536271');
  rect(-88, 79, 176, 121, 4, '#03070c');
  const map = navigationMap(terrain);
  c.drawImage(map, -82, 84, 164, 106);
  c.save(); c.translate(p[0] * 164 / FJELL.extent[0], 137 + p[2] * 106 / FJELL.extent[1]);
  c.rotate(track * Math.PI / 180);
  shape('M0 -12 L9 8 0 4 -9 8Z', '#fff', '#421d1c', 2); c.restore();
  rect(-82, 177, 164, 18, 0, '#09131de6');
  text('TRK ' + course + '   ' + altitude + ' m', 0, 186, 13, '#cff3d8');
  for (const x of [-90, 90]) { knob(x, 211, 11); screw(x, 73, 4); }
  for (let i = -2; i <= 2; i++) rect(i * 29 - 10, 205, 20, 10, 3, '#334254', '#030812');

  // Kompass over kartet, med fast kursstrek.
  rect(-76, -21, 152, 64, 9, metal(-21, 43, '#607385', '#131c27', '#030a13'), '#192b3c');
  rect(-61, -12, 122, 44, 6, '#09121b');
  c.save(); c.clip();
  for (let i = -30; i <= 30; i++) {
    const heading = (track + i + 360) % 360;
    if (heading % 5) continue;
    c.fillStyle = '#e4eee7'; c.fillRect(i * 2.4, 20, 1.5, heading % 10 ? 5 : 10);
    if (!(heading % 10)) text(({0:'N',90:'E',180:'S',270:'W'})[heading] || heading / 10, i * 2.4, 7, 12);
  }
  c.restore(); c.fillStyle = '#ff703b'; c.fillRect(-1, -11, 2, 42);
  for (const x of [-68, 68]) screw(x, 10, 5);

  for (const side of [-1, 1]) {
    const x = side * 259;
    instrument(x, 315, 58);
    text(side < 0 ? 'GROUND SPEED' : 'CLEARANCE', 0, -39, 12);
    rect(-61, -25, 122, 43, 4, side < 0 ? '#bbd0c3' : '#82c095');
    text(side < 0 ? Math.round(speed) + ' km/h' : Math.round(altitude - ground) + ' m', 0, -3, 23, '#132920');
    text(side < 0 ? 'SIM ×' + rate : 'AGL', 0, 36, 14);
    knob(-31, 45, 10); knob(31, 45, 10); glass();
    for (const dx of [-16,16]) {
      const tx = x + dx + 11 * side;
      disk(tx, 225, 10, '#070d14'); disk(tx, 225, 8, '#b99251');
      rect(tx - 3, 207, 6, 20, 3, '#c8d2d1', '#526172');
    }
  }
  rect(-89, 424, 178, 77, 18, '#0b1521', '#536272');
  rect(-57, 435, 114, 33, 4, '#18292d');
  text('V/S ' + climb.toFixed(1), 0, 452, 18, '#c0ecbf');
  knob(-72, 451, 10); knob(72, 451, 10);
  // Lys fra siden og skygge fra instrumenthetten.
  c.save(); c.clip(new Path2D(face));
  const lighting = c.createLinearGradient(-360,0,360,0);
  const tint = side => 'rgba(6,17,33,' + (.22 - .16*daylight - .06*side*sideLight) + ')';
  lighting.addColorStop(0, tint(-1)); lighting.addColorStop(1, tint(1));
  c.fillStyle = lighting; c.fillRect(-470,0,940,500);
  const sx = sideLight * 330;
  const beam = c.createRadialGradient(sx,255,12,sx,255,390);
  beam.addColorStop(0, 'rgba(255,223,175,' + (daylight * (.16 - .08*toSun)) + ')');
  beam.addColorStop(1, '#ffe5c400'); c.fillStyle = beam; c.fillRect(-470,0,940,500);
  c.restore();
  const label = en ? 'Ground speed, altitude, vertical speed, track' : 'Bakkefart, høyde, vertikalhastighet, kurs';
  canvas.setAttribute('aria-label', label + ': ' + Math.round(speed) + ' km/h, ' + altitude + ' m, ' + climb.toFixed(1) + ' m/s, ' + track + '°');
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
