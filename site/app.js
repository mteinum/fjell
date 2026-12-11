(() => {
'use strict';

// Fjellet kommer fra siden: window.FJELL (laget av tools/build.py fra fjell.json)
const FJELL = window.FJELL;
const STEPS = FJELL.steps;
const T_END = 20.5;

// ---------- Shadere ----------
const VERT = `#version 300 es
precision highp float;
precision highp sampler2D;
layout(location=0) in vec2 aUV;
uniform sampler2D uTerrain;
uniform vec2 uTexSize;
uniform mat4 uViewProj;
uniform float uDisp;
uniform vec2 uExtent;
out vec2 vUV;
out vec3 vWorld;

float hAt(ivec2 p) {
  vec4 t = texelFetch(uTerrain, clamp(p, ivec2(0), ivec2(uTexSize) - 1), 0);
  return (t.r * 65280.0 + t.g * 255.0) / 20.0;
}
float height(vec2 uv) {
  vec2 x = uv * uTexSize - 0.5; ivec2 i = ivec2(floor(x)); vec2 f = fract(x);
  return mix(mix(hAt(i), hAt(i + ivec2(1,0)), f.x), mix(hAt(i + ivec2(0,1)), hAt(i + ivec2(1,1)), f.x), f.y);
}
void main() {
  vUV = aUV;
  float h = height(aUV);
  vec3 p = vec3((aUV.x - 0.5) * uExtent.x, h * 0.001 * uDisp, (aUV.y - 0.5) * uExtent.y);
  vWorld = p;
  gl_Position = uViewProj * vec4(p, 1.0);
}`;

const FRAG = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUV;
in vec3 vWorld;
out vec4 outColor;
uniform sampler2D uTerrain;   // RG = høyde, B = solskygge
uniform sampler2D uMask;      // R = vann, G = omgivelseslys, B = konkavitet
uniform vec2 uTexSize;
uniform vec2 uExtent;
uniform vec3 uSun;
uniform vec3 uEye;
uniform float uDisp, uMap, uVeg, uRock, uSnow, uWater, uPeak, uTree, uSnowLine;

vec2 tAt(ivec2 p) {
  vec4 t = texelFetch(uTerrain, clamp(p, ivec2(0), ivec2(uTexSize) - 1), 0);
  return vec2((t.r * 65280.0 + t.g * 255.0) / 20.0, t.b);
}
vec2 terrain(vec2 uv) {   // bilineær prøve: (høyde i meter, sol 0..1)
  vec2 x = uv * uTexSize - 0.5; ivec2 i = ivec2(floor(x)); vec2 f = fract(x);
  return mix(mix(tAt(i), tAt(i + ivec2(1,0)), f.x), mix(tAt(i + ivec2(0,1)), tAt(i + ivec2(1,1)), f.x), f.y);
}
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1,0)), f.x), mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), f.x), f.y);
}
float fbm(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 5; i++) { s += a * noise(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return s;
}
float revealSoft(float k, float n) { return smoothstep(0.0, 0.85, k * 1.0 - n * 0.15) * step(0.0001, k); }   // bred, myk overgang
float reveal(float k, float n) { return smoothstep(0.0, 0.25, k * 1.25 - n * 0.25 - 0.0001) * step(0.0001, k); }
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }

void main() {
  vec2 px = 1.0 / uTexSize;
  vec2 c = terrain(vUV);
  float h = c.x;
  float hx = terrain(vUV + vec2(px.x, 0.0)).x - terrain(vUV - vec2(px.x, 0.0)).x;
  float hz = terrain(vUV + vec2(0.0, px.y)).x - terrain(vUV - vec2(0.0, px.y)).x;
  float cell = uExtent.x * 1000.0 / uTexSize.x;                 // meter per piksel
  vec3 nTrue = normalize(vec3(-hx, 2.0 * cell, -hz));           // virkelig terrengnormal
  vec3 n = normalize(vec3(-hx * uDisp, 2.0 * cell, -hz * uDisp)); // følger løftingen
  float slope = 1.0 - nTrue.y;

  vec3 m = texture(uMask, vUV).rgb;
  float water = smoothstep(0.35, 0.65, m.r);
  float ao = m.g, conc = m.b;

  vec2 w = vUV * uExtent;                    // km
  float n1 = fbm(w * 1.3), n2 = fbm(w * 6.0 + 9.0), n3 = fbm(w * 28.0 + 3.0);
  float streak = fbm(vec2(w.x * 30.0 + w.y * 6.0, h * 0.02));

  // Grå plate, og høydekartet lagt på som gråtone
  vec3 col = vec3(0.60, 0.585, 0.56);
  float g = pow(clamp(h / uPeak, 0.0, 1.0), 0.8);
  col = mix(col, vec3(0.10) + vec3(0.86, 0.85, 0.83) * g, uMap);

  // Vegetasjon etter høyde: bjørkeskog, lynghei, snaufjell
  float e = h + (n1 - 0.5) * 220.0 + (n2 - 0.5) * 90.0;
  vec3 forest = mix(vec3(0.085, 0.16, 0.06), vec3(0.15, 0.24, 0.085), n3);
  vec3 heath  = mix(vec3(0.22, 0.27, 0.10), vec3(0.34, 0.34, 0.14), n2);
  vec3 alpine = mix(vec3(0.31, 0.31, 0.20), vec3(0.38, 0.36, 0.27), n3);
  vec3 veg = mix(forest, heath, smoothstep(uTree - 95.0, uTree + 95.0, e + slope * 250.0));
  veg = mix(veg, alpine, smoothstep(uTree + 235.0, uTree + 535.0, e));
  veg *= 0.82 + 0.36 * n3;
  col = mix(col, veg, revealSoft(uVeg, n2) * (1.0 - water));

  // Granitt der det er bratt eller høyt; mørke renner i stupene
  float rockAmt = smoothstep(0.20, 0.40, slope + (n2 - 0.5) * 0.16 + smoothstep(uTree + 375.0, uTree + 925.0, e) * 0.22);
  vec3 rock = mix(vec3(0.36, 0.35, 0.34), vec3(0.50, 0.48, 0.45), n3);
  rock = mix(rock, vec3(0.23, 0.225, 0.235), smoothstep(0.45, 0.8, slope) * (0.35 + 0.65 * streak));
  rock *= 0.85 + 0.3 * n2;
  col = mix(col, rock, rockAmt * reveal(uRock, n1) * (1.0 - water));

  // Lys ur og grus i søkk og slake renner
  float scree = smoothstep(0.56, 0.70, conc + (n2 - 0.5) * 0.12) * (1.0 - smoothstep(0.10, 0.32, slope))
              * smoothstep(120.0, 380.0, e);
  col = mix(col, vec3(0.60, 0.57, 0.49) * (0.85 + 0.3 * n3),
            scree * 0.7 * reveal(clamp(uRock * 2.0 - 1.0, 0.0, 1.0), n2) * (1.0 - water));

  // Snøfonner: høyt, slakt, helst i søkk og på skyggesiden
  float shade = 1.0 - max(dot(nTrue, uSun), 0.0);
  float snowLine = h + (n1 - 0.5) * 260.0 + (n2 - 0.5) * 140.0 + (conc - 0.5) * 380.0 + shade * 110.0;
  float snow = smoothstep(uSnowLine - 45.0, uSnowLine + 45.0, snowLine) * (1.0 - smoothstep(0.34, 0.60, slope));
  col = mix(col, vec3(0.90, 0.94, 1.0), snow * reveal(uSnow, n2) * (1.0 - water));

  // Lys
  float sunVis = mix(1.0, c.y, smoothstep(0.0, 0.6, uDisp));
  float ndl = max(dot(n, uSun), 0.0);
  float amb = mix(1.0, ao, uDisp);
  vec3 sunC = vec3(1.0, 0.88, 0.72) * 1.9;
  vec3 skyC = vec3(0.40, 0.50, 0.70) * 0.50;
  vec3 lit = col * (sunC * ndl * sunVis + skyC * amb * (0.6 + 0.4 * n.y)
           + vec3(0.30, 0.26, 0.20) * 0.10 * amb);

  // Vann: mørk fjord med himmelrefleks og solglitter
  float wk = water * uWater;
  if (wk > 0.001) {
    vec3 v = normalize(uEye - vWorld);
    vec2 rip = vec2(noise(w * 90.0 + 3.0), noise(w * 90.0 + 41.0)) - 0.5;
    vec3 wn = normalize(vec3(rip.x * 0.10, 1.0, rip.y * 0.10));
    float fres = pow(1.0 - max(dot(wn, v), 0.0), 4.0);
    vec3 deep = mix(vec3(0.012, 0.050, 0.070), vec3(0.03, 0.11, 0.12), smoothstep(0.0, 1.0, n1));
    vec3 wcol = deep * (0.5 + 1.2 * sunVis) + vec3(0.40, 0.55, 0.72) * fres * 0.9;
    float spec = pow(max(dot(reflect(-uSun, wn), v), 0.0), 220.0);
    wcol += sunC * spec * 1.6 * sunVis;
    lit = mix(lit, wcol, wk);
  }

  outColor = vec4(pow(aces(lit * 0.80), vec3(1.0 / 2.2)), 1.0);
}`;

// ---------- Små matriser ----------
function perspective(fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
  return [f / aspect,0,0,0, 0,f,0,0, 0,0,(far + near) * nf,-1, 0,0,2 * far * near * nf,0];
}
function lookAt(e, c) {
  let z = [e[0]-c[0], e[1]-c[1], e[2]-c[2]]; let l = Math.hypot(...z); z = z.map(v => v / l);
  let x = [z[2], 0, -z[0]]; l = Math.hypot(...x); x = x.map(v => v / l);       // opp = +y
  const y = [z[1]*x[2]-z[2]*x[1], z[2]*x[0]-z[0]*x[2], z[0]*x[1]-z[1]*x[0]];
  const d = a => -(a[0]*e[0] + a[1]*e[1] + a[2]*e[2]);
  return [x[0],y[0],z[0],0, x[1],y[1],z[1],0, x[2],y[2],z[2],0, d(x),d(y),d(z),1];
}
function mul(a, b) {
  const o = new Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
    o[c*4+r] = a[r]*b[c*4] + a[4+r]*b[c*4+1] + a[8+r]*b[c*4+2] + a[12+r]*b[c*4+3];
  return o;
}

// ---------- Oppsett ----------
const canvas = document.getElementById('gl');
const statusEl = document.getElementById('status');
const fail = msg => { statusEl.textContent = msg; statusEl.hidden = false; };
const gl = canvas.getContext('webgl2', { antialias: true, alpha: false });
if (!gl) { fail('Nettleseren støtter ikke WebGL 2, så modellen kan ikke tegnes her.'); return; }

function shader(type, src) {
  const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}
let prog;
try {
  prog = gl.createProgram();
  gl.attachShader(prog, shader(gl.VERTEX_SHADER, VERT));
  gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
} catch (err) { console.error(err); fail('Kunne ikke starte grafikken på denne enheten.'); return; }
gl.useProgram(prog);
const U = {};
for (const n of ['uTerrain','uMask','uTexSize','uViewProj','uDisp','uExtent','uSun','uEye','uMap','uVeg','uRock','uSnow','uWater','uPeak','uTree','uSnowLine'])
  U[n] = gl.getUniformLocation(prog, n);

// Rutenett: én vertex per 10 m, løftes i vertex-shaderen
const small = Math.min(window.innerWidth, window.innerHeight) < 500;
const GX = small ? 480 : 800, GY = Math.round(GX * FJELL.extent[1] / FJELL.extent[0]);
const uv = new Float32Array((GX + 1) * (GY + 1) * 2);
for (let y = 0, k = 0; y <= GY; y++) for (let x = 0; x <= GX; x++) { uv[k++] = x / GX; uv[k++] = y / GY; }
const idx = new Uint32Array(GX * GY * 6);
for (let y = 0, k = 0; y < GY; y++) for (let x = 0; x < GX; x++) {
  const a = y * (GX + 1) + x, b = a + 1, c = a + GX + 1, d = c + 1;
  idx[k++] = a; idx[k++] = c; idx[k++] = b; idx[k++] = b; idx[k++] = c; idx[k++] = d;
}
gl.bindVertexArray(gl.createVertexArray());
gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
gl.bufferData(gl.ARRAY_BUFFER, uv, gl.STATIC_DRAW);
gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);

function loadTexture(src, unit, filter) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      resolve([img.naturalWidth, img.naturalHeight]);
    };
    img.onerror = () => reject(new Error('Fant ikke ' + src));
    img.src = src;
  });
}

// ---------- Kamera og tid ----------
const EXTENT = FJELL.extent;                       // km øst-vest, nord-sør
const SUN_AZ = FJELL.sunAz, SUN_EL = FJELL.sunEl;             // må stemme med bake.py
const sa = SUN_AZ * Math.PI / 180, se = SUN_EL * Math.PI / 180;
const SUN = [Math.sin(sa) * Math.cos(se), Math.sin(se), -Math.cos(sa) * Math.cos(se)];

const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const cam = { az: FJELL.camAz, el: 0.60, dist: 1, drift: 0 };    // az 0 = sett fra sør, pi = fra nord
let capturing = false;
let t = reduced ? T_END : 0, playing = !reduced, last = 0, ready = false, dragging = false;

const ss = (a, b, x) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000 || 0); last = now;
  if (!ready || capturing) return;
  if (playing) { t = Math.min(T_END, t + dt); if (t >= T_END) setPlaying(false); syncUI(); }
  if (!dragging && !reduced) cam.drift += dt * 0.012;

  draw();
}
function draw() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const wpx = Math.round(canvas.clientWidth * dpr), hpx = Math.round(canvas.clientHeight * dpr);
  if (canvas.width !== wpx || canvas.height !== hpx) { canvas.width = wpx; canvas.height = hpx; }
  gl.viewport(0, 0, wpx, hpx);
  gl.clearColor(0.027, 0.035, 0.043, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST);

  const aspect = wpx / hpx;
  const fit = aspect < 1.25 ? 1.25 / aspect : 1;                 // trekk kamera ut på smale skjermer
  const diag = Math.hypot(EXTENT[0], EXTENT[1]);
  const dolly = diag * (1.52 - 0.2 * ss(0, T_END, t));                    // sakte inn, som i forelegget
  const d = dolly * cam.dist * Math.pow(fit, 0.85), az = cam.az + cam.drift;
  const off = capturing ? 0 : diag * 0.12;                  // i opptak: midtstilt, uten plass til kontroller
  const target = [Math.sin(az) * off, capturing ? 0.15 : 0.3, Math.cos(az) * off];   // litt foran midten, så modellen står over kontrollene
  const eye = [target[0] + d * Math.cos(cam.el) * Math.sin(az), target[1] + d * Math.sin(cam.el), target[2] + d * Math.cos(cam.el) * Math.cos(az)];
  const vp = mul(perspective(30 * Math.PI / 180, aspect, 0.1, 80), lookAt(eye, target));

  gl.uniformMatrix4fv(U.uViewProj, false, vp);
  gl.uniform3fv(U.uEye, eye);
  gl.uniform1f(U.uMap, ss(1.6, 3.2, t) * (1 - ss(5.8, 8.6, t)));
  gl.uniform1f(U.uDisp, ss(4.2, 9.2, t));
  gl.uniform1f(U.uVeg, ss(8.4, 13.8, t));
  gl.uniform1f(U.uRock, ss(14.0, 16.4, t));
  gl.uniform1f(U.uSnow, ss(16.8, 18.8, t));
  gl.uniform1f(U.uWater, ss(17.2, 19.4, t));
  gl.drawElements(gl.TRIANGLES, idx.length, gl.UNSIGNED_INT, 0);
}

// ---------- Kontroller ----------
const stepsEl = document.getElementById('steps'), captionEl = document.getElementById('caption');
const playBtn = document.getElementById('play'), scrub = document.getElementById('scrub');
const ICON = { play: '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M3 1.5v11l9-5.5z"/></svg>',
               pause: '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M2.5 1.5h3v11h-3zM8.5 1.5h3v11h-3z"/></svg>' };
STEPS.forEach((s, i) => {
  const li = document.createElement('li'), b = document.createElement('button');
  b.type = 'button'; b.id = 'step-' + (i + 1);
  b.innerHTML = '<i>' + (i + 1) + '</i>' + s.name;
  b.addEventListener('click', () => { t = i + 1 < STEPS.length ? STEPS[i + 1].t - 0.01 : T_END; setPlaying(false); syncUI(); });
  li.appendChild(b); stepsEl.appendChild(li);
});
let shown = -1;
function syncUI() {
  scrub.value = Math.round(t / T_END * 1000);
  let cur = 0; STEPS.forEach((s, i) => { if (t >= s.t) cur = i; });
  if (cur === shown) return; shown = cur;
  [...stepsEl.querySelectorAll('button')].forEach((b, i) => i === cur ? b.setAttribute('aria-current', 'step') : b.removeAttribute('aria-current'));
  captionEl.innerHTML = '<b>' + STEPS[cur].name + '.</b>' + STEPS[cur].text;
}
function setPlaying(p) {
  playing = p; playBtn.innerHTML = p ? ICON.pause : ICON.play;
  playBtn.setAttribute('aria-label', p ? 'Pause' : (t >= T_END ? 'Spill av fra start' : 'Spill av'));
}
playBtn.addEventListener('click', () => { if (!playing && t >= T_END) t = 0; setPlaying(!playing); syncUI(); });
scrub.addEventListener('input', () => { t = scrub.value / 1000 * T_END; setPlaying(false); syncUI(); });

let px = 0, py = 0;
canvas.addEventListener('pointerdown', e => { dragging = true; px = e.clientX; py = e.clientY; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', e => {
  if (!dragging) return;
  cam.az -= (e.clientX - px) * 0.005; cam.el = Math.min(1.5, Math.max(0.12, cam.el + (e.clientY - py) * 0.004));
  px = e.clientX; py = e.clientY;
});
const endDrag = () => { dragging = false; };
canvas.addEventListener('pointerup', endDrag); canvas.addEventListener('pointercancel', endDrag);
canvas.addEventListener('wheel', e => { e.preventDefault(); cam.dist = Math.min(1.8, Math.max(0.25, cam.dist * Math.exp(e.deltaY * 0.0012))); }, { passive: false });

if (location.hash === '#ferdig') { t = T_END; playing = false; }
setPlaying(playing); syncUI();

const ver = FJELL.v ? '?v=' + FJELL.v : '';   // sjekksum fra build.py, så Cloudflare aldri gir gamle teksturer
Promise.all([loadTexture('terrain.png' + ver, 0, gl.NEAREST), loadTexture('mask.png' + ver, 1, gl.LINEAR)]).then(([size]) => {
  gl.uniform1i(U.uTerrain, 0); gl.uniform1i(U.uMask, 1);
  gl.uniform2f(U.uTexSize, size[0], size[1]);
  gl.uniform2f(U.uExtent, EXTENT[0], EXTENT[1]);
  gl.uniform3fv(U.uSun, SUN);
  gl.uniform1f(U.uPeak, FJELL.peak);
  gl.uniform1f(U.uTree, FJELL.treeline); gl.uniform1f(U.uSnowLine, FJELL.snowline);
  statusEl.hidden = true; ready = true;
}).catch(err => { console.error(err); fail('Terrengdataene lot seg ikke laste. Åpne siden via en webserver, ikke direkte fra fil.'); });
requestAnimationFrame(frame);

// Opptak (tools/record.mjs): tegner ett bestemt tidspunkt og returnerer bildet.
window.fjellOpptak = {
  get klar() { return ready; },
  lengde: T_END,
  bilde(tid, drift, dist = 1.25) {
    capturing = true; cam.dist = dist; t = Math.min(T_END, Math.max(0, tid)); cam.drift = drift;
    draw(); return canvas.toDataURL('image/jpeg', 0.97);
  },
};
})();
