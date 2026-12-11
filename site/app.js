(() => {
'use strict';

// Fjellet kommer fra siden: window.FJELL (laget av tools/build.py fra fjell.json)
const FJELL = window.FJELL;
const EN = document.documentElement.lang === 'en';
const STEPS = FJELL.steps[EN ? 'en' : 'nb'];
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
uniform float uHaze;          // 1 når kameraet sitter i flyet: dis mot horisonten
uniform float uDisp, uMap, uVeg, uRock, uSnow, uWater, uPeak, uLow, uTree, uSnowLine;
uniform vec3 uShadow;         // seilflyets skygge: uv.x, uv.y, styrke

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
  // Sett fra seilflyet er bakken så nær at høydedataene (noen meter per punkt) blir uskarpe. Da legges det
  // på finere, prosedyrisk struktur i farge og overflate, sterkest nær kameraet.
  float near = uHaze * (1.0 - smoothstep(0.4, 3.2, length(uEye - vWorld)));
  float d1 = 0.5, d2 = 0.5;
  vec2 dg = vec2(0.0);
  if (uHaze > 0.5) {      // styrt av en uniform, så de deriverte under er gyldige
    d1 = fbm(w * 170.0); d2 = noise(w * 760.0 + 5.0);
    // Helningen i støyen regnes fra nabopikslene i stedet for to ekstra støyoppslag per piksel
    mat2 J = mat2(dFdx(w), dFdy(w));
    if (abs(determinant(J)) > 1e-14) dg = transpose(inverse(J)) * vec2(dFdx(d1), dFdy(d1)) * 0.0015;
    dg = clamp(dg, vec2(-0.25), vec2(0.25));
  }
  float n1 = fbm(w * 1.3), n2 = fbm(w * 6.0 + 9.0), n3 = fbm(w * 28.0 + 3.0);
  float streak = fbm(vec2(w.x * 30.0 + w.y * 6.0, h * 0.02));

  // Grå plate, og høydekartet lagt på som gråtone
  vec3 col = vec3(0.60, 0.585, 0.56);
  // Gråtonen strekkes fra laveste til høyeste punkt i utsnittet, ellers blir høyfjell helt hvitt.
  // Høydekurver for hver 100 m gir kartet struktur før terrenget løftes.
  float g = pow(clamp((h - uLow) / max(uPeak - uLow, 1.0), 0.0, 1.0), 0.9);
  float hc = h / 100.0;
  float line = 1.0 - smoothstep(0.0, 1.5 * fwidth(hc), abs(fract(hc + 0.5) - 0.5));
  vec3 mapCol = (vec3(0.07) + vec3(0.88, 0.87, 0.85) * g) * (1.0 - 0.38 * line);
  col = mix(col, mapCol, uMap);

  // Vegetasjon etter høyde: bjørkeskog, lynghei, snaufjell
  float e = h + (n1 - 0.5) * 220.0 + (n2 - 0.5) * 90.0 + near * (d1 - 0.5) * 70.0;
  vec3 forest = mix(vec3(0.085, 0.16, 0.06), vec3(0.15, 0.24, 0.085), n3);
  vec3 heath  = mix(vec3(0.22, 0.27, 0.10), vec3(0.34, 0.34, 0.14), n2);
  vec3 alpine = mix(vec3(0.31, 0.31, 0.20), vec3(0.38, 0.36, 0.27), n3);
  vec3 veg = mix(forest, heath, smoothstep(uTree - 95.0, uTree + 95.0, e + slope * 250.0));
  veg = mix(veg, alpine, smoothstep(uTree + 235.0, uTree + 535.0, e));
  veg *= 0.82 + 0.36 * n3;
  col = mix(col, veg, revealSoft(uVeg, n2) * (1.0 - water));

  // Granitt der det er bratt eller høyt; mørke renner i stupene
  // På nært hold brytes grensen mellom berg og gress opp av fin støy og gjøres skarpere
  float rockX = slope + (n2 - 0.5) * 0.16 + smoothstep(uTree + 375.0, uTree + 925.0, e) * 0.22 + near * ((d1 - 0.5) * 0.20 + (d2 - 0.5) * 0.08);
  float rockAmt = mix(smoothstep(0.20, 0.40, rockX), smoothstep(0.27, 0.33, rockX), near);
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

  if (near > 0.01) {
    float land = near * (1.0 - water);
    n = normalize(n + vec3(-dg.x, 0.0, -dg.y) * 2.4 * land);
    col *= 1.0 + land * ((d1 - 0.5) * 0.60 + (d2 - 0.5) * 0.40);
  }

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
    rip = mix(rip, rip * 0.4 + (vec2(noise(w * 640.0 + 7.0), noise(w * 640.0 + 19.0)) - 0.5) * 0.9, near);   // finere krusninger på nært hold
    vec3 wn = normalize(vec3(rip.x * 0.10, 1.0, rip.y * 0.10));
    float fres = pow(1.0 - max(dot(wn, v), 0.0), 4.0);
    vec3 deep = mix(vec3(0.012, 0.050, 0.070), vec3(0.03, 0.11, 0.12), smoothstep(0.0, 1.0, n1));
    vec3 wcol = deep * (0.5 + 1.2 * sunVis) + vec3(0.40, 0.55, 0.72) * fres * 0.9;
    float spec = pow(max(dot(reflect(-uSun, wn), v), 0.0), 220.0);
    wcol += sunC * spec * 1.6 * sunVis;
    lit = mix(lit, wcol, wk);
  }

  float gsh = uShadow.z * sunVis * (1.0 - smoothstep(0.004, 0.017, length((vUV - uShadow.xy) * uExtent) / uExtent.x));
  lit *= 1.0 - 0.55 * gsh;

  vec3 shown = pow(aces(lit * 0.80), vec3(1.0 / 2.2));
  float haze = uHaze * (1.0 - exp(-length(uEye - vWorld) * 0.085));
  outColor = vec4(mix(shown, vec3(0.66, 0.76, 0.84), haze), 1.0);
}`;

// ---------- Små matriser ----------
function perspective(fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
  return [f / aspect,0,0,0, 0,f,0,0, 0,0,(far + near) * nf,-1, 0,0,2 * far * near * nf,0];
}
function lookAt(e, c, up) {
  let z = [e[0]-c[0], e[1]-c[1], e[2]-c[2]]; let l = Math.hypot(...z); z = z.map(v => v / l);
  let x = up ? [up[1]*z[2]-up[2]*z[1], up[2]*z[0]-up[0]*z[2], up[0]*z[1]-up[1]*z[0]] : [z[2], 0, -z[0]];   // opp = +y om ikke annet er gitt
  l = Math.hypot(...x); x = x.map(v => v / l);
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
if (!gl) { fail(EN ? 'This browser does not support WebGL 2, so the model cannot be drawn here.' : 'Nettleseren støtter ikke WebGL 2, så modellen kan ikke tegnes her.'); return; }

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
} catch (err) { console.error(err); fail(EN ? 'Could not start the graphics on this device.' : 'Kunne ikke starte grafikken på denne enheten.'); return; }
gl.useProgram(prog);
const U = {};
for (const n of ['uTerrain','uMask','uTexSize','uViewProj','uDisp','uExtent','uSun','uEye','uMap','uVeg','uRock','uSnow','uWater','uPeak','uLow','uTree','uSnowLine','uShadow','uHaze'])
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
const terrainVAO = gl.createVertexArray();
gl.bindVertexArray(terrainVAO);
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
      resolve([img.naturalWidth, img.naturalHeight, img]);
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
let capturing = false, captureRide = false, captureShift = 0;   // captureShift: flytt bildet ned (andel av halv høyde) for å gi plass til tekst
let t = reduced ? T_END : 0, playing = !reduced, last = 0, ready = false, dragging = false;

const ss = (a, b, x) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000 || 0); last = now;
  if (!ready || capturing) return;
  if (playing) { t = Math.min(T_END, t + dt); if (t >= T_END) setPlaying(false); syncUI(); }
  if (!dragging && !reduced) cam.drift += dt * 0.012;
  glider.t = (t >= T_END && !reduced) ? glider.t + dt : 0;      // flyr bare over det ferdige fjellet

  draw();
}
function draw() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const wpx = Math.round(canvas.clientWidth * dpr), hpx = Math.round(canvas.clientHeight * dpr);
  if (canvas.width !== wpx || canvas.height !== hpx) { canvas.width = wpx; canvas.height = hpx; }
  gl.viewport(0, 0, wpx, hpx);
  const gs = gliderState();
  const inside = (capturing ? captureRide : riding) && gs;                  // kameraet sitter i seilflyet
  if (riding && !gs) setRiding(false);                         // flyet er borte (tidslinja er flyttet tilbake)
  gl.clearColor(...(inside ? SKY : [0.027, 0.035, 0.043]), 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST);

  const aspect = wpx / hpx;
  const fit = aspect < 1.25 ? 1.25 / aspect : 1;                 // trekk kamera ut på smale skjermer
  const diag = Math.hypot(EXTENT[0], EXTENT[1]);
  const dolly = diag * (1.52 - 0.2 * ss(0, T_END, t));                    // sakte inn, som i forelegget
  const d = dolly * cam.dist * Math.pow(fit, 0.85), az = cam.az + cam.drift;
  const off = capturing ? 0 : diag * 0.12;                  // i opptak: midtstilt, uten plass til kontroller
  const target = [Math.sin(az) * off, capturing ? 0.15 : 0.3, Math.cos(az) * off];   // litt foran midten, så modellen står over kontrollene
  let eye = [target[0] + d * Math.cos(cam.el) * Math.sin(az), target[1] + d * Math.sin(cam.el), target[2] + d * Math.cos(cam.el) * Math.cos(az)];
  let vp = mul(perspective(30 * Math.PI / 180, aspect, 0.1, 80), lookAt(eye, target));
  if (inside) {
    // Fra cockpit: se framover langs flyretningen, litt ned og litt inn mot midten av kartet, og kreng med flyet.
    const { p, f, u, r } = gs;
    const inward = (-p[0] * r[0] - p[2] * r[2]) > 0 ? 1 : -1;
    const yaw = ride.yaw + 0.30 * inward, pitch = ride.pitch;
    const cy = Math.cos(yaw) * Math.cos(pitch), sy = Math.sin(yaw) * Math.cos(pitch), sp = Math.sin(pitch);
    const dir = [f[0] * cy + r[0] * sy + u[0] * sp, f[1] * cy + r[1] * sy + u[1] * sp, f[2] * cy + r[2] * sy + u[2] * sp];
    eye = [p[0] + u[0] * 0.01, p[1] + u[1] * 0.01, p[2] + u[2] * 0.01];
    vp = mul(perspective((aspect < 1 ? 82 : 62) * Math.PI / 180, aspect, 0.004, 80), lookAt(eye, [eye[0] + dir[0], eye[1] + dir[1], eye[2] + dir[2]], [u[0] * 0.45, u[1] * 0.45 + 0.55, u[2] * 0.45]));   // halv krengning: nok til å kjenne svingen
  }

  if (capturing && captureShift) for (let c = 0; c < 4; c++) vp[c * 4 + 1] -= captureShift * vp[c * 4 + 3];
  placeLabels(vp, eye, ss(4.2, 9.2, t));
  gl.useProgram(prog); gl.bindVertexArray(terrainVAO);
  gl.uniform3fv(U.uShadow, gs ? gs.shadow : [0, 0, 0]);
  gl.uniformMatrix4fv(U.uViewProj, false, vp);
  gl.uniform3fv(U.uEye, eye);
  gl.uniform1f(U.uHaze, inside ? 1 : 0);
  gl.uniform1f(U.uMap, ss(0.9, 2.2, t) * (1 - ss(5.8, 8.6, t)));
  gl.uniform1f(U.uDisp, ss(3.4, 9.2, t));
  gl.uniform1f(U.uVeg, ss(8.4, 13.8, t));
  gl.uniform1f(U.uRock, ss(14.0, 16.4, t));
  gl.uniform1f(U.uSnow, ss(16.8, 18.8, t));
  gl.uniform1f(U.uWater, ss(17.2, 19.4, t));
  gl.drawElements(gl.TRIANGLES, idx.length, gl.UNSIGNED_INT, 0);
  if (gs && !inside) {
    gl.useProgram(glider.prog); gl.bindVertexArray(glider.vao);
    gl.uniformMatrix4fv(glider.U.vp, false, vp); gl.uniformMatrix4fv(glider.U.model, false, gs.model); gl.uniform3fv(glider.U.sun, SUN);
    gl.drawArrays(gl.TRIANGLES, 0, glider.count);
    gl.useProgram(glider.lprog);
    gl.uniformMatrix4fv(glider.LU.uViewProj, false, vp); gl.uniformMatrix4fv(glider.LU.uModel, false, gs.model);
    gl.uniform1f(glider.LU.uSize, Math.max(3, canvas.height * 0.007)); gl.uniform1f(glider.LU.uGlow, lightGlow(glider.t) * ss(1.0, 1.8, glider.t));
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.depthMask(false);
    for (const [pos, col] of LIGHTS) { gl.uniform3fv(glider.LU.uPos, pos); gl.uniform3fv(glider.LU.uCol, col); gl.drawArrays(gl.POINTS, 0, 1); }
    gl.depthMask(true); gl.disable(gl.BLEND);
  }
}

// ---------- Seilfly ----------
// Når fjellet er ferdig bygget, glir et lite seilfly sakte rundt i kartet. Det er tegnet rundt
// 20 ganger for stort (ellers ville det vært knapt en piksel), og kaster skygge på terrenget.
const G_VERT = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aCol;
uniform mat4 uViewProj, uModel;
out vec3 vCol; out vec3 vW;
void main() { vec4 w = uModel * vec4(aPos, 1.0); vW = w.xyz; vCol = aCol; gl_Position = uViewProj * w; }`;
const G_FRAG = `#version 300 es
precision highp float;
in vec3 vCol; in vec3 vW;
uniform vec3 uSun;
out vec4 outColor;
void main() {
  vec3 n = normalize(cross(dFdx(vW), dFdy(vW)));
  float l = 0.45 + 0.75 * abs(dot(n, uSun));
  outColor = vec4(pow(vCol * l, vec3(1.0 / 2.2)), 1.0);
}`;
// Lanterner på vingetuppene: rød på venstre, grønn på høyre, som pulserer rolig. De tegnes som små
// lyspunkter additivt oppå flyet, og gjør det lettere å få øye på når det er lite på skjermen.
const L_VERT = `#version 300 es
precision highp float;
uniform mat4 uViewProj, uModel;
uniform vec3 uPos; uniform float uSize;
void main() { gl_Position = uViewProj * uModel * vec4(uPos, 1.0); gl_PointSize = uSize; }`;
const L_FRAG = `#version 300 es
precision highp float;
uniform vec3 uCol; uniform float uGlow;
out vec4 outColor;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float g = exp(-d * d * 14.0) + pow(max(0.0, 1.0 - d), 3.0) * 0.35;      // kjerne og myk glorie
  outColor = vec4(uCol * g * uGlow, 1.0);
}`;
const LIGHTS = [[[-0.505, 0.046, 0.015], [1.0, 0.10, 0.08]], [[0.505, 0.046, 0.015], [0.10, 1.0, 0.30]]];
function lightGlow(time) {                         // svak hele tiden, med en myk puls hvert 1,8 sekund
  const ph = time % 1.8;
  return 0.55 + (ph < 0.6 ? 1.15 * Math.pow(Math.sin(ph / 0.6 * Math.PI), 2) : 0);
}
const glider = { ok: false, t: 0, heights: null, gw: 0, gh: 0, path: null };
const G_LAP = 110, G_SPAN = FJELL.extent[0] * 0.046, G_N = 720;   // sekunder per runde, vingespenn i km, punkter i banen
try {
  glider.prog = gl.createProgram();
  gl.attachShader(glider.prog, shader(gl.VERTEX_SHADER, G_VERT));
  gl.attachShader(glider.prog, shader(gl.FRAGMENT_SHADER, G_FRAG));
  gl.linkProgram(glider.prog);
  if (!gl.getProgramParameter(glider.prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(glider.prog));
  glider.U = { vp: gl.getUniformLocation(glider.prog, 'uViewProj'), model: gl.getUniformLocation(glider.prog, 'uModel'), sun: gl.getUniformLocation(glider.prog, 'uSun') };
  // Seilfly i enheter av vingespennet, nesen mot -z: lange, smale vinger, slank kropp og T-hale.
  const W = [0.90, 0.91, 0.93], W2 = [0.80, 0.82, 0.86], C = [0.04, 0.06, 0.09], A = [0.62, 0.03, 0.04];   // hvit, hvit i skygge, kabinglass, rød
  const tris = [];
  const tri = (a, b, c, col) => tris.push(...a, ...col, ...b, ...col, ...c, ...col);
  const quad = (a, b, c, d, col) => { tri(a, b, c, col); tri(a, c, d, col); };
  for (const sx of [-1, 1]) {
    // Vinge: bred ved roten, smal ytterst, litt V-form. Ytterst en liten rød winglet.
    const rl = [sx * 0.015, 0.012, -0.030], rt = [sx * 0.015, 0.012, 0.042];
    const ml = [sx * 0.30, 0.022, -0.012], mt = [sx * 0.30, 0.022, 0.036];
    const tl = [sx * 0.50, 0.040, 0.004], tt = [sx * 0.50, 0.040, 0.026];
    quad(rl, ml, mt, rt, W); quad(ml, tl, tt, mt, W);
    tri(tl, tt, [sx * 0.512, 0.068, 0.024], A);
    // Høyderor oppå finnen (T-hale)
    quad([0, 0.082, 0.250], [sx * 0.085, 0.082, 0.262], [sx * 0.085, 0.082, 0.284], [0, 0.082, 0.288], W);
  }
  // Kropp: fire sider mellom tverrsnitt som smalner mot halebommen
  const ring = (z, w, h, y) => [[0, y + h, z], [w, y, z], [0, y - h, z], [-w, y, z]];
  const rings = [ring(-0.085, 0.020, 0.024, 0.0), ring(-0.01, 0.021, 0.026, 0.0), ring(0.09, 0.010, 0.012, 0.004), ring(0.285, 0.005, 0.007, 0.010)];
  const noseTip = [0, -0.006, -0.155];
  for (let k = 0; k < 4; k++) {
    const n = (k + 1) % 4, top = k === 0 || k === 3;
    tri(noseTip, rings[0][k], rings[0][n], top ? C : W2);                      // nesen: glass oppe, hvit under
    for (let r = 0; r < 3; r++) quad(rings[r][k], rings[r + 1][k], rings[r + 1][n], rings[r][n], r === 0 && top ? C : (top ? W : W2));
  }
  // Halefinne, med rødt ror bakerst
  quad([0, 0.012, 0.215], [0, 0.082, 0.250], [0, 0.082, 0.272], [0, 0.012, 0.262], W);
  quad([0, 0.012, 0.262], [0, 0.082, 0.272], [0, 0.082, 0.288], [0, 0.012, 0.288], A);
  glider.lprog = gl.createProgram();
  gl.attachShader(glider.lprog, shader(gl.VERTEX_SHADER, L_VERT));
  gl.attachShader(glider.lprog, shader(gl.FRAGMENT_SHADER, L_FRAG));
  gl.linkProgram(glider.lprog);
  if (!gl.getProgramParameter(glider.lprog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(glider.lprog));
  glider.LU = Object.fromEntries(['uViewProj', 'uModel', 'uPos', 'uSize', 'uCol', 'uGlow'].map(n => [n, gl.getUniformLocation(glider.lprog, n)]));
  glider.count = tris.length / 6;
  glider.vao = gl.createVertexArray();
  gl.bindVertexArray(glider.vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(tris), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
  glider.ok = true;
} catch (err) { console.warn('Seilflyet ble ikke med:', err); }
gl.useProgram(prog);

// Terrenghøyde i meter på et punkt (km fra midten), fra et grovt rutenett lest ut av høydeteksturen.
function groundAt(x, z) {
  const u = x / FJELL.extent[0] + 0.5, v = z / FJELL.extent[1] + 0.5;
  if (u < 0 || u > 1 || v < 0 || v > 1) return -1;
  const i = Math.min(glider.gw - 1, Math.floor(u * glider.gw)), j = Math.min(glider.gh - 1, Math.floor(v * glider.gh));
  return glider.heights[j * glider.gw + i];
}
function groundSmooth(x, z) {       // som groundAt, men bilineært mellom rutene, så skyggen ikke hopper fra rute til rute
  const u = x / FJELL.extent[0] + 0.5, v = z / FJELL.extent[1] + 0.5;
  if (u < 0 || u > 1 || v < 0 || v > 1) return -1;
  const fx = Math.max(0, Math.min(glider.gw - 1.001, u * glider.gw - 0.5)), fy = Math.max(0, Math.min(glider.gh - 1.001, v * glider.gh - 0.5));
  const i = Math.floor(fx), j = Math.floor(fy), kx = fx - i, ky = fy - j, H = glider.heights, o = j * glider.gw + i;
  return (H[o] * (1 - kx) + H[o + 1] * kx) * (1 - ky) + (H[o + glider.gw] * (1 - kx) + H[o + glider.gw + 1] * kx) * ky;
}
function initGlider(img) {
  if (!glider.ok) return;
  const cv = document.createElement('canvas'); cv.width = img.naturalWidth; cv.height = img.naturalHeight;
  const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(img, 0, 0);
  const px = cx.getImageData(0, 0, cv.width, cv.height).data, S = 8;      // hver 8. piksel holder for flyhøyden
  glider.gw = Math.floor(cv.width / S); glider.gh = Math.floor(cv.height / S);
  glider.heights = new Float32Array(glider.gw * glider.gh);
  for (let j = 0; j < glider.gh; j++) for (let i = 0; i < glider.gw; i++) {
    const k = ((j * S + 4) * cv.width + i * S + 4) * 4;
    glider.heights[j * glider.gw + i] = (px[k] * 256 + px[k + 1]) / 20;
  }
  // Banen: en myk sløyfe rundt midten av kartet. Høyden følger terrenget med god klaring og glattes,
  // så glideren stiger rolig over rygger i stedet for å hoppe.
  const rx = FJELL.extent[0] * 0.31, rz = FJELL.extent[1] * 0.31, xs = [], zs = [], raw = [];
  for (let n = 0; n < G_N; n++) {
    const a = n / G_N * Math.PI * 2;
    xs.push(rx * (Math.cos(a) + 0.16 * Math.cos(2 * a + 1.0))); zs.push(rz * (Math.sin(a) + 0.16 * Math.sin(3 * a)));
    let h = 0;
    for (const [dx, dz] of [[0, 0], [0.12, 0], [-0.12, 0], [0, 0.12], [0, -0.12]]) h = Math.max(h, groundAt(xs[n] + dx, zs[n] + dz));
    raw.push(h);
  }
  let alt = raw.map((_, n) => { let m = 0; for (let k = -14; k <= 14; k++) m = Math.max(m, raw[(n + k + G_N) % G_N]); return m + 220; });
  for (let pass = 0; pass < 3; pass++)
    alt = alt.map((_, n) => { let s = 0; for (let k = -22; k <= 22; k++) s += alt[(n + k + G_N) % G_N]; return s / 45; });
  glider.path = { xs, zs, rx, rz, alt: alt.map((a, n) => Math.max(a, raw[n] + 60) / 1000) };
}
function gliderPoint(a) {                              // posisjon i km ved vinkel a (0..1 rundt banen)
  // Sløyfa regnes ut direkte, og høyden glattes med en kubisk kurve gjennom punktene. Rette biter mellom
  // punktene ga små knekk i retningen 720 ganger per runde, og det merkes som hakking fra cockpit.
  const p = glider.path, ang = a * Math.PI * 2;
  const f = ((a % 1) + 1) % 1 * G_N, n = Math.floor(f), k = f - n, at = i => p.alt[((n + i) % G_N + G_N) % G_N];
  const a0 = at(-1), a1 = at(0), a2 = at(1), a3 = at(2);
  const alt = a1 + 0.5 * k * (a2 - a0 + k * (2 * a0 - 5 * a1 + 4 * a2 - a3 + k * (3 * (a1 - a2) + a3 - a0)));
  return [p.rx * (Math.cos(ang) + 0.16 * Math.cos(2 * ang + 1.0)), alt, p.rz * (Math.sin(ang) + 0.16 * Math.sin(3 * ang))];
}
// Regner ut hvor glideren er nå: modellmatrise og hvor skyggen treffer bakken. null når den ikke vises.
function gliderState() {
  if (!glider.ok || !glider.path || glider.t <= 0) return null;
  const a = 0.62 + glider.t / G_LAP, e = 0.004;
  const p = gliderPoint(a), q0 = gliderPoint(a - e), q1 = gliderPoint(a + e);
  let f = [q1[0] - q0[0], q1[1] - q0[1], q1[2] - q0[2]]; const fl = Math.hypot(...f); f = f.map(v => v / fl);
  let r0 = [-f[2], 0, f[0]]; const rl = Math.hypot(...r0); r0 = r0.map(v => v / rl);              // høyre = f × opp
  const u0 = [r0[1] * f[2] - r0[2] * f[1], r0[2] * f[0] - r0[0] * f[2], r0[0] * f[1] - r0[1] * f[0]];
  const acc = [q1[0] - 2 * p[0] + q0[0], 0, q1[2] - 2 * p[2] + q0[2]];
  const curve = (acc[0] * r0[0] + acc[2] * r0[2]) / (fl * fl / 4);                                 // krumning, + = høyresving
  const bank = Math.max(-0.6, Math.min(0.6, curve * 1.4));                                         // legg seg inn i svingen
  let u = [u0[0] + r0[0] * bank, u0[1] + r0[1] * bank, u0[2] + r0[2] * bank]; const ul = Math.hypot(...u); u = u.map(v => v / ul);
  const r = [f[1] * u[2] - f[2] * u[1], f[2] * u[0] - f[0] * u[2], f[0] * u[1] - f[1] * u[0]];
  const s = G_SPAN * ss(0, 1.4, glider.t);                                                         // vokser fram
  const model = [r[0] * s, r[1] * s, r[2] * s, 0, u[0] * s, u[1] * s, u[2] * s, 0, -f[0] * s, -f[1] * s, -f[2] * s, 0, p[0], p[1], p[2], 1];
  // Skygge: gå fra glideren bort fra sola til vi treffer bakken
  let shadow = [0, 0, 0];
  const under = d => {            // hvor langt siktlinja mot sola ligger under bakken (meter); null utenfor kartet
    const g = groundSmooth(p[0] - SUN[0] * d, p[2] - SUN[2] * d);
    return g < 0 ? null : g - (p[1] - SUN[1] * d) * 1000;
  };
  for (let d = 0.02; d < 9; d += 0.02) {
    const b = under(d);
    if (b === null) break;
    if (b >= 0) {
      let lo = d - 0.02, hi = d;      // finn treffpunktet nøyaktig, ellers flytter skyggen seg i 20-meters rykk
      for (let k = 0; k < 8; k++) { const mid = (lo + hi) / 2, m = under(mid); if (m !== null && m >= 0) hi = mid; else lo = mid; }
      shadow = [(p[0] - SUN[0] * hi) / FJELL.extent[0] + 0.5, (p[2] - SUN[2] * hi) / FJELL.extent[1] + 0.5, ss(0, 1.4, glider.t)];
      break;
    }
  }
  return { model, shadow, p, f, u, r };
}

// ---------- Sitt på i seilflyet ----------
const SKY = [0.66, 0.76, 0.84];
const ride = { yaw: 0, pitch: -0.30 };
let riding = false;
const rideBtn = document.getElementById('sitt');
function setRiding(on) {
  riding = on; ride.yaw = 0; ride.pitch = -0.30;
  if (rideBtn) rideBtn.setAttribute('aria-pressed', on);
  document.documentElement.classList.toggle('flyr', on);
}
if (rideBtn && FJELL.ride && glider.ok && !reduced) {
  rideBtn.hidden = false;
  rideBtn.addEventListener('click', () => {
    if (!riding && t < T_END) { t = T_END; setPlaying(false); syncUI(); }   // flyet kommer først når fjellet er ferdig
    setRiding(!riding);
  });
  addEventListener('keydown', e => { if (e.key === 'Escape' && riding) setRiding(false); });
}

// ---------- Navn på vann ----------
// Små navnelapper på de største innsjøene (navn og plassering fra NVE), så modellen kan sammenlignes
// med et kart. De kommer fram sammen med vannet, og skjules når vannet ligger bak en fjellrygg.
const labelBox = document.createElement('div'); labelBox.className = 'vann'; labelBox.setAttribute('aria-hidden', 'true');
canvas.after(labelBox);
const labels = (FJELL.labels || []).map(l => {
  const el = document.createElement('span'); el.textContent = l.n; labelBox.appendChild(el);
  return { el, p: [l.x, l.h / 1000, l.z], shown: -1 };
});
// Av som standard; valget huskes i nettleseren, så det følger med fra fjell til fjell.
let showNames = false;
try { showNames = localStorage.getItem('navn') === '1'; } catch (err) { /* uten lagring: av */ }
const nameBtn = document.getElementById('navn');
if (nameBtn && labels.length) {
  nameBtn.hidden = false; nameBtn.setAttribute('aria-pressed', showNames);
  nameBtn.addEventListener('click', () => {
    showNames = !showNames; nameBtn.setAttribute('aria-pressed', showNames);
    try { localStorage.setItem('navn', showNames ? '1' : '0'); } catch (err) { /* valget gjelder bare denne siden */ }
  });
}
function placeLabels(vp, eye, disp) {
  const fade = capturing || !showNames ? 0 : ss(17.6, 19.4, t), w = canvas.clientWidth, h = canvas.clientHeight;
  for (const L of labels) {
    let o = fade;
    const x = L.p[0], y = L.p[1] * disp + 0.004, z = L.p[2];
    const cw = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];
    if (o > 0 && cw > 0.1) {
      const sx = ((vp[0] * x + vp[4] * y + vp[8] * z + vp[12]) / cw * 0.5 + 0.5) * w;
      const sy = (0.5 - (vp[1] * x + vp[5] * y + vp[9] * z + vp[13]) / cw * 0.5) * h;
      // Sikt fra kamera til vannet: er terrenget høyere enn siktlinja underveis, ligger vannet skjult
      if (glider.heights) for (let k = 1; k < 40; k++) {
        const f = k / 40, gx = x + (eye[0] - x) * f, gz = z + (eye[2] - z) * f, g = groundAt(gx, gz);
        if (g < 0) break;
        if (g > (y + (eye[1] - y) * f) * 1000 + 25) { o = 0; break; }
      }
      if (o > 0) L.el.style.transform = 'translate(' + sx.toFixed(1) + 'px,' + sy.toFixed(1) + 'px) translate(-50%,-50%)';
    } else o = 0;
    const q = Math.round(o * 20) / 20;
    if (q !== L.shown) { L.el.style.opacity = q; L.shown = q; }
  }
}

// ---------- Kontroller ----------
const stepsEl = document.getElementById('steps'), captionEl = document.getElementById('caption');
const playBtn = document.getElementById('play'), scrub = document.getElementById('scrub');
const ICON = { play: '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M3 1.5v11l9-5.5z"/></svg>',
               pause: '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M2.5 1.5h3v11h-3zM8.5 1.5h3v11h-3z"/></svg>' };
STEPS.forEach((s, i) => {
  const li = document.createElement('li'), b = document.createElement('button');
  b.type = 'button'; b.id = 'step-' + (i + 1);
  b.innerHTML = '<i>' + (i + 1) + '</i><span>' + s.name + '</span>';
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
  playBtn.setAttribute('aria-label', p ? 'Pause' : (t >= T_END ? (EN ? 'Play from the start' : 'Spill av fra start') : (EN ? 'Play' : 'Spill av')));
}
playBtn.addEventListener('click', () => { if (!playing && t >= T_END) t = 0; setPlaying(!playing); syncUI(); });
scrub.addEventListener('input', () => { t = scrub.value / 1000 * T_END; setPlaying(false); syncUI(); });

// Én finger (eller mus) roterer, to fingre zoomer ved å knipe.
const zoom = f => { cam.dist = Math.min(1.8, Math.max(0.25, cam.dist * f)); };
const fingers = new Map();
let px = 0, py = 0, pinch = 0;
const spread = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
canvas.addEventListener('pointerdown', e => {
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  dragging = true; px = e.clientX; py = e.clientY; canvas.setPointerCapture(e.pointerId);
  if (fingers.size === 2) pinch = spread();
});
canvas.addEventListener('pointermove', e => {
  if (!fingers.has(e.pointerId)) return;
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (fingers.size >= 2) {
    const d = spread();
    if (pinch > 0 && d > 0) zoom(pinch / d);
    pinch = d; return;
  }
  if (riding) {          // i flyet: dra for å se deg rundt
    ride.yaw = Math.max(-2.4, Math.min(2.4, ride.yaw - (e.clientX - px) * 0.004)); ride.pitch = Math.max(-1.2, Math.min(0.5, ride.pitch + (e.clientY - py) * 0.004));
  } else { cam.az -= (e.clientX - px) * 0.005; cam.el = Math.min(1.5, Math.max(0.12, cam.el + (e.clientY - py) * 0.004)); }
  px = e.clientX; py = e.clientY;
});
const endDrag = e => {
  fingers.delete(e.pointerId); pinch = 0; dragging = fingers.size > 0;
  if (fingers.size === 1) { const f = [...fingers.values()][0]; px = f.x; py = f.y; }   // fortsett rotasjonen uten hopp
};
canvas.addEventListener('pointerup', endDrag); canvas.addEventListener('pointercancel', endDrag);
for (const g of ['gesturestart', 'gesturechange']) canvas.addEventListener(g, e => e.preventDefault());   // Safari: ikke zoom hele siden
canvas.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(e.deltaY * 0.0012)); }, { passive: false });

if (location.hash === '#ferdig') { t = T_END; playing = false; }
setPlaying(playing); syncUI();

const ver = FJELL.v ? '?v=' + FJELL.v : '';   // sjekksum fra build.py, så Cloudflare aldri gir gamle teksturer
Promise.all([loadTexture('terrain.png' + ver, 0, gl.NEAREST), loadTexture('mask.png' + ver, 1, gl.LINEAR)]).then(([size]) => {
  gl.uniform1i(U.uTerrain, 0); gl.uniform1i(U.uMask, 1);
  gl.uniform2f(U.uTexSize, size[0], size[1]);
  gl.uniform2f(U.uExtent, EXTENT[0], EXTENT[1]);
  gl.uniform3fv(U.uSun, SUN);
  gl.uniform1f(U.uPeak, FJELL.peak); gl.uniform1f(U.uLow, FJELL.low || 0);
  gl.uniform1f(U.uTree, FJELL.treeline); gl.uniform1f(U.uSnowLine, FJELL.snowline);
  try { initGlider(size[2]); gl.useProgram(prog); gl.bindVertexArray(terrainVAO); } catch (err) { console.warn('Seilflyet ble ikke med:', err); glider.ok = false; }
  statusEl.hidden = true; ready = true;
}).catch(err => { console.error(err); fail(EN ? 'The terrain data could not be loaded. Open the page through a web server, not directly from a file.' : 'Terrengdataene lot seg ikke laste. Åpne siden via en webserver, ikke direkte fra fil.'); });
requestAnimationFrame(frame);

// Opptak (tools/record.mjs): tegner ett bestemt tidspunkt og returnerer bildet.
window.fjellOpptak = {
  get klar() { return ready; },
  lengde: T_END,
  bilde(tid, drift, dist = 1.25, flytid = null, ned = 0, inne = false) {      // inne: sett fra seilflyet
    capturing = true; cam.dist = dist; t = Math.min(T_END, Math.max(0, tid)); cam.drift = drift;
    glider.t = flytid ?? Math.max(0, tid - T_END); captureShift = inne ? 0 : ned; captureRide = inne;
    draw(); return canvas.toDataURL('image/jpeg', 0.97);
  },
};
})();
