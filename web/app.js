(() => {
'use strict';

// Fjellet kommer fra siden: window.FJELL (laget av tools/build.py fra fjell.json)
const FJELL = window.FJELL;
const EN = document.documentElement.lang === 'en';
const STEPS = FJELL.steps[EN ? 'en' : 'nb'];
const T_END = 20.5;

// ---------- Shadere ----------
// Grovmodellen bruker 64 m ruter, med høyde i desimeter i R og G.
// Begge modellene får samme lys og dis i overlappsonen.
const DISTANCE = `
uniform sampler2D uFarMap;
uniform bool uFarPass, uExtended, uWide;
uniform float uCoarse;      // 2 = fjernterrenget tegnes med annethvert punkt (lett modus)
// Punktene står tettere rundt flyet. Avstandene følger tools/panorama.py.
vec2 gridKm(vec2 p) {
  vec2 a = abs(p);
  return sign(p) * (.032*a + .032*max(a-256.,0.) + .064*max(a-384.,0.) + .128*max(a-512.,0.));
}
vec2 gridUV(vec2 km) {
  vec2 a = abs(km) / 8.192;
  vec2 p = 256.*a - 128.*max(a-1.,0.) - 64.*max(a-2.,0.) - 32.*max(a-4.,0.);
  return .5 + sign(km)*p/1281.;
}
float outerHeight(vec2 xz) {
  // Vid modell: panorama.png ligger på det ujevne rutenettet over. Ellers horizon.png, jevnt over 40 km.
  return dot(textureLod(uFarMap, uWide ? gridUV(xz) : xz/40. + .5, 0.).rg, vec2(65280.,255.)) * .0001;
}
float edgeDistance(vec2 xz, vec2 extent) {
  vec2 margin = extent * .5 - abs(xz);
  return min(margin.x,margin.y);
}
`;

// Hjørnene under trær og steiner må ha nøyaktig samme høyde som i terrengnettet.
const HEIGHT = `
uniform sampler2D uTerrain;
uniform vec2 uTexSize;
float hAt(ivec2 p) {
  vec4 t = texelFetch(uTerrain, clamp(p, ivec2(0), ivec2(uTexSize) - 1), 0);
  return (t.r * 65280.0 + t.g * 255.0) / 20.0;
}
float height(vec2 uv) {
  vec2 x = uv * uTexSize - 0.5; ivec2 i = ivec2(floor(x)); vec2 f = fract(x);
  return mix(mix(hAt(i), hAt(i + ivec2(1,0)), f.x), mix(hAt(i + ivec2(0,1)), hAt(i + ivec2(1,1)), f.x), f.y);
}`;

const VERT = `#version 300 es
precision highp float;
precision highp sampler2D;
layout(location=0) in vec2 aUV;
uniform mat4 uViewProj;
uniform float uDisp;
uniform vec2 uExtent;
${HEIGHT}
${DISTANCE}
out vec2 vUV;
out vec3 vWorld;
void main() {
  if (uFarPass) {
    // Én trekantstripe per rad, uten ekstra indeks- eller vertexbuffer.
    vec2 grid = vec2(gl_VertexID/2, gl_InstanceID + gl_VertexID%2);
    grid *= uCoarse;
    vec2 xz = uWide ? gridKm((grid - 320.) * 2.) : (grid - 312.) * .064;
    float overlap = edgeDistance(xz,uExtent);
    float y = outerHeight(xz) - .065*smoothstep(.0,.12,overlap);
    // Jordkrumning over lange avstander. Behold lokal høyde for vannmasken.
    vWorld = vec3(xz.x,y,xz.y);
    vUV = xz/uExtent + .5;
    vec3 projected = vWorld;
    if (uWide) projected.y -= dot(xz,xz)/12742.;
    gl_Position = uViewProj * vec4(projected,1.);
    return;
  }
  vUV = aUV;
  float h = height(aUV);
  vec3 p = vec3((aUV.x - 0.5) * uExtent.x, h * 0.001 * uDisp, (aUV.y - 0.5) * uExtent.y);
  if (uExtended) {
    float blend = 1.-smoothstep(.035,.30,edgeDistance(p.xz,uExtent));
    p.y = mix(p.y,outerHeight(p.xz),blend);
  }
  vWorld = p;
  gl_Position = uViewProj * vec4(p, 1.0);
}`;

const WEATHER = `float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1,0)), f.x), mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), f.x), f.y);
}
float fbm(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 5; i++) { s += a * noise(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return s;
}
float weather(vec2 km) {
  vec2 p = km * vec2(.21,.32);
  return fbm(p + .32 * noise(p * 1.9)) + .035*noise(p*41.);
}`;

const TREE_FADE = `
uniform float uTreeRange;
float treeFade(float km) {
  return 1.-smoothstep(.48,1.,km/uTreeRange);
}`;

// Samme fargeprøve avgjør hvor snøen dekker bakken og små objekter.
const SNOW_SIGNAL = `
float snowSignal(vec3 rgb, float mottling) {
  float white = smoothstep(.40,.82,min(rgb.r,rgb.b)+mottling);
  float shaded = smoothstep(.24,.56,rgb.b+mottling) * smoothstep(.02,.16,rgb.b-rgb.r);
  return max(white,shaded);
}`;

// Felles solfarge og horisont i himmelen, fjorden og fjellene.
const ATMOSPHERE = `
uniform float uWideExtent;
uniform vec2 uLight;   // styrke på lav sol og andel kveld
vec3 directTint() {
  return mix(vec3(1.), mix(vec3(1.,.84,.74), vec3(1.22,.65,.30), uLight.y), uLight.x);
}
vec3 horizonTint(float glow) {
  vec3 low = mix(vec3(.91,.80,.77),vec3(1.,.70,.43),uLight.y);
  return mix(vec3(.82,.89,.94),low,uLight.x*(.42+.58*glow));
}
`;

// Terrengshaderen bygges i tre utgaver. Samlet i ett program ble den så stor at grafikkdriveren
// gikk over i en treg modus (2-3 ganger tregere, også på kartet der flykoden aldri kjører):
//   kart  – bare kartvisningen, uten flykode
//   naer  – den lokale modellen sett fra flyet (dis, detaljer, skygger)
//   fjern – fjernterrenget rundt (distantColor)
const FRAG = mode => `#version 300 es
#define FAR ${mode === 'fjern' ? 1 : 0}
#define BAKE ${mode === 'skygge' ? 1 : 0}
#define FLYING ${mode === 'kart' ? 'false' : 'true'}
#define WIDE ${mode === 'kart' ? 'false' : 'uWide'}
#define EXTENDED ${mode === 'kart' ? 'false' : 'uExtended'}
precision highp float;
precision highp sampler2D;
in vec2 vUV;
in vec3 vWorld;
out vec4 outColor;
uniform sampler2D uTerrain;   // RG = høyde, B = solskygge
uniform sampler2D uShade;     // skygge fra ryggene rundt for solas stilling nå, regnet ut av programmet «skygge»
uniform sampler2D uSatellite, uRegion;
uniform bool uHasRegion;
${ATMOSPHERE}
uniform int uSeason;
uniform sampler2D uDetail, uStone;
uniform sampler2D uHabitat, uCrowns;
${TREE_FADE}
${SNOW_SIGNAL}
uniform sampler2D uMask;      // R = vann, G = omgivelseslys, B = konkavitet
uniform vec2 uTexSize;
uniform vec2 uExtent;
${DISTANCE}
uniform vec3 uSun, uMapSun;
uniform vec3 uEye;
uniform float uHaze;          // 1 når kameraet sitter i flyet: dis mot horisonten
uniform float uDisp, uMap, uVeg, uRock, uSnow, uWater, uPeak, uLow, uTree, uSnowLine;
uniform vec3 uShadow;         // seilflyets skygge: uv.x, uv.y, styrke

vec2 terrain(vec2 uv) {   // bilineær prøve: (høyde i meter, sol 0..1)
  // Høyden er lineær i R og G, så grafikkortets egen filtrering av de to kanalene gir samme svar som fire oppslag.
  vec4 t = texture(uTerrain, uv);
  return vec2((t.r * 65280.0 + t.g * 255.0) / 20.0, t.b);
}
${WEATHER}
float revealSoft(float k, float n) { return smoothstep(0.0, 0.85, k * 1.0 - n * 0.15) * step(0.0001, k); }   // bred, myk overgang
float reveal(float k, float n) { return smoothstep(0.0, 0.25, k * 1.25 - n * 0.25 - 0.0001) * step(0.0001, k); }
// RG angir helningen i hvert av de tre projeksjonsplanene.
vec3 surfaceTilt(vec3 weights, vec4 top, vec4 east, vec4 north) {
  return weights.y * vec3(top.r-.5, 0., top.g-.5)
       + weights.x * vec3(0., east.g-.5, east.r-.5)
       + weights.z * vec3(north.r-.5, north.g-.5, 0.);
}
// Juster bare delvis snødekte partier. En hel snøflate eller helt bart
// berg forblir uendret, også når teksturen skifter detaljnivå.
float snowEdge(float cover, float ledge, float strength) {
  if (!FLYING) return cover;
  float edge = 4. * cover * (1.-cover);
  return mix(cover, smoothstep(.15, .85, cover + edge * ledge), strength);
}
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }

// Finn skygge fra ryggene mellom punktet og sola. Nærmest brukes
// laserdataene, så det grovere kartet når strålen går ut av utsnittet.
float visibility(vec3 world, bool local) {
  float blocked = 0.;
  float km = local ? .012 : .085;
  for (int i=0; i<17; i++) {
    vec2 pos = world.xz + km*uSun.xz;
    float height;
    if (local && km < .35 && edgeDistance(pos,uExtent) > .3)
      height = terrain(pos/uExtent+.5).x * .001;
    else height = outerHeight(pos);
    float gap = height - world.y - km*uSun.y;
    float penumbra = .005 + km*.014;
    blocked = max(blocked,smoothstep(-penumbra,penumbra,gap-.004));
    km *= 1.55;
    if (blocked > .995 || km > 18. || world.y + km*uSun.y > 2.1) break;
  }
  return 1.-blocked;
}
vec3 aerial(vec3 surface, vec3 world) {
  vec3 ray = world-uEye;
  float km = length(ray);
  float glow = pow(max(dot(normalize(ray),uSun),0.),6.);
  float valley = exp(-max(world.y,0.)*1.5);
  float density = (.036+.026*valley+.016*glow)*(1.+uLight.x*.18);
  float haze = 1.-exp(-km*density);
  vec3 air = mix(vec3(.42,.58,.77),vec3(.72,.81,.92),smoothstep(1.,23.,km));
  vec3 mist = mix(vec3(.76,.73,.84),vec3(1.,.68,.41),uLight.y);
  air = mix(air,mist,uLight.x*(.16+.7*glow+.10*valley));
  air += glow*vec3(.21,.14,.06);
  vec3 horizon = horizonTint(glow) + vec3(1.,.81,.56)*glow*.18;
  return mix(mix(surface,air,haze),horizon,smoothstep(26.,62.,km));
}

vec3 distantColor(vec3 world) {
  vec2 xz = world.xz;
  float radius = max(abs(xz.x),abs(xz.y));
  vec2 dx = vec2(WIDE ? clamp(.030+max(0.,radius-6.)*.005,.03,.256) : .064,0.);
  float h = outerHeight(xz);
  vec3 n = normalize(vec3(outerHeight(xz-dx)-outerHeight(xz+dx), 2.*dx.x,
                          outerHeight(xz-dx.yx)-outerHeight(xz+dx.yx)));
  float grain = fbm(xz*19.);
  float detail = fbm(xz*56. + vec2(h*6.,-h*9.));
  float elevation = h*1000. + 240.*(grain-.5) + 130.*(detail-.5);
  vec3 land = mix(vec3(.135,.235,.145),vec3(.36,.38,.255),
                  smoothstep(uTree-150.,uTree+150.,elevation));
  float rock = max(1.-smoothstep(.45,.85,n.y),smoothstep(uTree+260.,uTree+700.,elevation));
  land = mix(land,vec3(.41,.407,.40),rock);
  float snow = smoothstep(uSnowLine-45.,uSnowLine+70.,elevation)*smoothstep(.49,.81,n.y);
  float nearWeight = 1.-smoothstep(3.,10.,length(world-uEye));
  land *= 1. + nearWeight * (.55*(grain-.5) + .78*(detail-.5));
  if (uSeason == 2) {
    land *= vec3(.64,.59,.86);
    snow = smoothstep(.26,.77,n.y + .2*(detail-.5)) * smoothstep(-120.,260.,elevation);
  }
  land = mix(land,vec3(.86,.90,.96),snow);
  float light = max(dot(n,uSun) + nearWeight*(detail-.5)*.38,0.);
  // Ryggene foran solen stenger for direkte lys i dalbunnen.
  if (WIDE) {
    float vis = visibility(world,false);
    vec2 shadowUV = xz + uSun.xz * ((3.8-h)/max(.08,uSun.y));
    vis *= 1.-.35*smoothstep(.47,.66,weather(shadowUV));
    if (uHasRegion && radius < uWideExtent) {      // uWideExtent: halve bredden av satellittbildet i km
      vec3 rgb = texture(uRegion, xz/(2.*uWideExtent)+.5).rgb;
      float value = dot(rgb,vec3(.25,.6,.15));
      float snowMask = max(smoothstep(.4,.82,min(rgb.r,rgb.b)),
        smoothstep(.24,.56,rgb.b)*smoothstep(.02,.16,rgb.b-rgb.r));
      snowMask *= smoothstep(.31,.78,n.y + (detail-.5)*.17);
      vec3 albedo = rgb*(.24+.67*value) + vec3(.026,.032,.038);
      vec3 fallback = land*land*.85;
      albedo = mix(fallback,albedo,smoothstep(.015,.18,value)*mix(.27,.93,smoothstep(.32,.82,n.y)));
      albedo = mix(albedo,mix(vec3(.36,.47,.63),vec3(.87,.92,.97),value),snowMask);
      land = mix(land*land,albedo,1.-smoothstep(.75*uWideExtent,uWideExtent,radius));
    } else land *= land;
    land *= .78 + .44*detail;
    vec3 ambient = vec3(.25,.32,.43)*(.6+.4*n.y);
    vec3 lit = land*(ambient + vec3(1.48,1.35,1.17)*directTint()*light*vis);
    vec3 view = normalize(uEye-world);
    vec3 sea = mix(vec3(.012,.061,.087),vec3(.36,.50,.67),pow(1.-abs(view.y),4.));
    float glint = pow(max(dot(reflect(-uSun,vec3(0,1,0)),view),0.),105.);
    sea += directTint()*(glint*vis*(.47+grain));
    vec3 surface = mix(sea,lit,smoothstep(.0005,.008,h));
    return aerial(pow(aces(surface*.80),vec3(1./2.2)),world);
  }
  float blockage = 0.;
  for (int i = 0; i < 6; i++) {
    float km = .1 * exp2(float(i));
    float rise = outerHeight(xz + km*uSun.xz) - h;
    blockage = max(blockage,smoothstep(-.05,.09,rise/km-uSun.y));
  }
  light *= 1.-.87*blockage;
  land *= vec3(.51,.6,.73) + vec3(.98,.89,.76)*light;
  vec3 sea = vec3(.105,.303,.385) + .16*pow(1.-abs(normalize(world-uEye).y),4.);
  vec3 surface = mix(sea,land,smoothstep(.0005,.008,h));
  float distanceKm = length(world-uEye);
  float haze = 1.-exp(-.094*distanceKm);
  float sun = pow(max(dot(normalize(world-uEye),uSun),0.),8.);
  vec3 air = vec3(.64,.76,.86) + sun*vec3(.16,.12,.065);
  vec3 color = mix(surface,air,haze);
  return mix(color,vec3(.82,.89,.94) + sun*vec3(.15,.12,.08),smoothstep(13.,19.8,length(xz)));
}

void main() {
#if BAKE
  // Skyggekartet: ett punkt per rute i høydekartet, med samme høyde som terrenget tegnes med.
  vec2 xz = (vUV - .5) * uExtent;
  float y = terrain(vUV).x * .001;
  if (EXTENDED) y = mix(y, outerHeight(xz), 1.-smoothstep(.035,.30,edgeDistance(xz,uExtent)));
  outColor = vec4(visibility(vec3(xz.x,y,xz.y),true));
#elif FAR
  // Fjernterrenget tegnes først og går litt inn under den lokale modellen, som tones over det langs kanten.
  if (edgeDistance(vWorld.xz,uExtent) > .52) discard;
  outColor = vec4(distantColor(vWorld),1.);
#else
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
  // Meter per skjermpiksel. Ton ut strukturer før de blir mindre enn en piksel.
  mat2 J = mat2(dFdx(w), dFdy(w));
  float footprint = 1000.0 * max(length(J[0]), length(J[1]));
  float near = uVeg * (1.0 - smoothstep(1.5, 10.0, footprint));
  float d1 = noise(w * 118.0);
  float d2 = noise(w * 490.0 + 5.0);
  d2 = mix(d2, 0.5, smoothstep(0.45, 2.0, footprint));
  vec2 gradient = vec2(dFdx(d1), dFdy(d1));
  vec2 dg = vec2(0.0);
  if (near > 0.01 && abs(determinant(J)) > 1e-14) {
    dg = clamp(transpose(inverse(J)) * gradient * 0.0012, vec2(-0.2), vec2(0.2));
  }
  float n1 = fbm(w * 1.3), n2 = fbm(w * 6.0 + 9.0), n3 = fbm(w * 28.0 + 3.0);
  float streak = fbm(vec2(w.x * 30.0 + w.y * 6.0, h * 0.02));
  bool details = FLYING && uTreeRange>0.;
  vec4 habitat = details ? texture(uHabitat,vUV) : vec4(0.);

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
  vec3 forest = mix(vec3(0.028, 0.077, 0.045), vec3(0.102, 0.175, 0.080), n3);
  vec3 heath  = mix(vec3(0.135, 0.186, 0.074), vec3(0.28, 0.256, 0.105), n2);
  vec3 alpine = mix(vec3(0.31, 0.31, 0.20), vec3(0.38, 0.36, 0.27), n3);
  vec3 veg = mix(forest, heath, smoothstep(uTree - 95.0, uTree + 95.0, e + slope * 250.0));
  if (details) veg = mix(heath,forest,habitat.r);
  veg = mix(veg, alpine, smoothstep(uTree + 235.0, uTree + 535.0, e));
  veg *= (0.72 + 0.56 * n3) * mix(0.74, 1.08, ao);
  col = mix(col, veg, revealSoft(uVeg, n2) * (1.0 - water));

  // Granitt der det er bratt eller høyt; mørke renner i stupene
  // På nært hold brytes grensen mellom berg og gress opp av fin støy og gjøres skarpere
  float rockX = slope + (n2 - 0.5) * 0.16 + smoothstep(uTree + 375.0, uTree + 925.0, e) * 0.22 + near * ((d1 - 0.5) * 0.20 + (d2 - 0.5) * 0.08);
  float rockAmt = mix(smoothstep(0.20, 0.40, rockX), smoothstep(0.27, 0.33, rockX), near);
  vec3 rock = mix(vec3(0.36, 0.35, 0.34), vec3(0.50, 0.48, 0.45), n3);
  rock = mix(rock, vec3(0.23, 0.225, 0.235), smoothstep(0.45, 0.8, slope) * (0.35 + 0.65 * streak));
  // Lagdeling følger høyden også i nesten loddrette fjellvegger.
  float strata = h * 0.32 + dot(w, vec2(37.0, -26.0)) + 5.0 * n3;
  float bands = sin(strata) * (1.0 - smoothstep(0.5, 3.0, fwidth(strata)));
  rock *= (0.63 + 0.46 * n2 + 0.09 * bands) * mix(0.58, 1.04, ao);
  col = mix(col, rock, rockAmt * reveal(uRock, n1) * (1.0 - water));

  // Lys ur og grus i søkk og slake renner
  float scree = smoothstep(0.56, 0.70, conc + (n2 - 0.5) * 0.12) * (1.0 - smoothstep(0.10, 0.32, slope))
              * smoothstep(120.0, 380.0, e);
  if (details) scree = habitat.g;
  col = mix(col, vec3(0.60, 0.57, 0.49) * (0.85 + 0.3 * n3),
            scree * 0.7 * reveal(clamp(uRock * 2.0 - 1.0, 0.0, 1.0), n2) * (1.0 - water));

  // Fast fjellform før snøen legges på. Bruk meter i alle tre retninger
  // så også loddrette vegger får riktig målestokk og pikselfiltrering.
  vec3 bump = vec3(0.);
  float ledge = 0., bedrock = 0., rockTone = 0., grainTone = 0., fleck = 0.;
  if (FLYING) {
    vec3 pos = vWorld * 1000.;
    float span = max(length(dFdx(pos)), length(dFdy(pos)));
    vec3 weights = pow(abs(nTrue), vec3(4.));
    weights /= dot(weights, vec3(1.));
    // Ulike utsnitt av samme bruddmønster på sva og på de to veggplanene.
    vec3 p = pos + 36. * vec3(n2, n1, n2) + 6. * vec3(n3, streak, n1);
    p.xz += vec2(.23,-.16)*pos.y;
    p.y += dot(pos.xz,vec2(.19,-.13));
    vec4 top = texture(uStone, p.xz / 193.);
    vec4 east = texture(uStone, p.zy / vec2(181.,147.) + .31);
    vec4 north = texture(uStone, p.xy / vec2(203.,163.) + .65);
    vec4 face = weights.x*east + weights.y*top + weights.z*north;
    vec3 tilt = surfaceTilt(weights, top, east, north);
    tilt -= nTrue * dot(tilt,nTrue);
    float detail = (1.-water) * (1.-smoothstep(1.5,8.,span));
    bedrock = rockAmt * detail;
    float ridge = face.b-.5;
    float gap = face.a;
    // Blokkene stikker opp på den ene siden og samler snø på den andre.
    ledge = clamp(.85*tilt.y - .58*ridge + .23*gap, -.36, .36);
    rockTone = .78*ridge - .38*gap + .19*(streak-.5);
    bump = bedrock * tilt * 1.2;

    // Fin ruhet ligger allerede på bruddflatene. La den andre teksturen
    // følge bakken på slakere flater og bryte opp store fargefelt.
    vec4 grain = texture(uDetail, (pos.xz + vec2(.47,-.61)*pos.y) / 105.);
    vec4 fine = texture(uDetail, pos.xz / 27.);
    vec2 micro = (grain.rg-.5) + (fine.rg-.5)*.57;
    bump += detail * weights.y * vec3(micro.x, 0., micro.y);
    grainTone = detail * (.76*(grain.b-.5) + .72*(fine.b-.5)*weights.y + .38*(grain.a-.5));
    fleck = detail * (1.-rockAmt) * smoothstep(.48,.83,fine.b);
  }

  // Snøfonner: høyt, slakt, helst i søkk og på skyggesiden.
  // Bruk fast solretning for snøleiet selv om lyset endres under flyging.
  float shade = 1.0 - max(dot(nTrue, uMapSun), 0.0);
  float snowLine = h + (n1 - 0.5) * 260.0 + (n2 - 0.5) * 140.0 + (conc - 0.5) * 380.0 + shade * 110.0;
  float snow = smoothstep(uSnowLine - 45.0, uSnowLine + 45.0, snowLine) * (1.0 - smoothstep(0.34, 0.60, slope));
  float snowCover = snowEdge(snow, ledge, bedrock) * reveal(uSnow, n2) * (1.0 - water);
  if (uSeason == 0) col = mix(col, vec3(0.90, 0.94, 1.0), snowCover);
  // Sentinel-2 gir farge og snøutbredelse. Demp gamle slagskygger og
  // behold lokal steinstruktur på flater satellitten ser på skrå.
  float ice = 0.;
  if (uSeason != 0 && uSnow > 0.) {
    float layer = revealSoft(uSnow, n2);
    vec3 rgb = texture(uSatellite, vUV).rgb;
    float brightness = dot(rgb, vec3(.25,.6,.15));
    float winter = uSeason == 2 ? 1. : 0.;
    float mottling = (n3-.5)*.16 + (d1-.5)*.07*near;
    float steep = 1.-smoothstep(.37,.79,nTrue.y + mottling + .14*(conc-.5));
    float pack = snowSignal(rgb,mottling);
    // Fjorden er åpen, høytliggende tjern kan være snødekte.
    ice = layer * winter * water * smoothstep(15.,80.,h) * smoothstep(.24,.5,brightness);
    pack *= 1.-steep*(.76+.22*streak);
    snowCover = max(layer*snowEdge(pack, ledge, bedrock)*(1.-water),ice);
    vec3 albedo = rgb * (.24 + .67*brightness) + vec3(.026,.032,.038);
    vec3 base = mix(col, vec3(.12,.14,.16)*(.6+.72*n3), winter*.85);
    float confidence = smoothstep(.015,.17,brightness) * (1.-.93*steep);
    col = mix(col,mix(base,albedo,.84*confidence),layer);
    vec3 snowTint = mix(vec3(.36,.47,.63),vec3(.87,.92,.97),brightness);
    col = mix(col,snowTint*(.84+.20*n3)*mix(.76,1.,ao),snowCover);
  }

  if (near > 0.01) {
    float land = near * (1.0 - water) * (1.0 - 0.88 * snowCover);
    n = normalize(n + vec3(-dg.x, 0.0, -dg.y) * 2.4 * land);
    col *= 1.0 + land * ((d1 - 0.5) * 0.60 + (d2 - 0.5) * 0.40);
  }

  if (FLYING) {
    float bare = 1.-snowCover;
    n = normalize(n + bare*bump);
    col *= (1. + bare*bedrock*rockTone) * (1. + (1.-.84*snowCover)*grainTone);
    col += vec3(.009,.012,.003) * bare * fleck;

    // Små blokker og skygger i ura er synlige også mellom de store steinene.
    vec4 chips = texture(uStone, vWorld.xz/.052);
    float rubble = habitat.g * bare * (1.-water);
    col = mix(col, vec3(.265,.246,.224)*(.58+.74*n3), rubble*.62);
    col *= 1. + rubble * (1.3*(chips.b-.5)-.62*chips.a);
    n = normalize(n + vec3(chips.r-.5,0.,chips.g-.5)*rubble*1.65);
  }

  // Lys
  float sunVis = mix(1.0, c.y, smoothstep(0.0, 0.6, uDisp));
  if (WIDE) sunVis = texture(uShade,vUV).r;        // regnes om bare når sola flytter seg, se bakeShade()
  if (FLYING) {
    vec2 shadowUV = vWorld.xz + uSun.xz * ((3.8-vWorld.y)/max(.08,uSun.y));
    sunVis *= 1. - .35*smoothstep(.47,.66,weather(shadowUV));
  }
  float ndl = max(dot(n, uSun), 0.0);
  float amb = mix(1.0, ao, uDisp);
  vec3 sunC = vec3(1.0, 0.91, 0.79) * 1.48 * directTint();
  vec3 skyC = vec3(0.42, 0.54, 0.72) * 0.60;
  vec3 lit = col * (sunC * ndl * sunVis + skyC * amb * (0.6 + 0.4 * n.y)
           + vec3(0.30, 0.26, 0.20) * 0.10 * amb);

  if (details) {
    // Kronene fanger lys også på tvers av bakken. Bruk samme rekkevidde
    // som enkelttrærne og la det sammenhengende dekket overta gradvis.
    float trees = treeFade(length(vWorld-uEye));
    vec4 crown = texture(uCrowns,vWorld.xz/.256+vec2(n1,n2)*.15);
    float wood = habitat.r * (1.-water) * (1.-smoothstep(uTree-12.,uTree,h));
    if (uSeason!=2) wood *= 1.-snowCover;
    float canopy = wood * (1.-.76*trees*trees);
    vec3 leaves = mix(vec3(.026,.044,.037),vec3(.076,.102,.056),.45*habitat.a+.55*crown.a);
    float frost = max(snowCover,uSeason==2 ? .50 : 0.);
    leaves = mix(leaves,vec3(.34,.44,.55),frost*(.09+.53*crown.b));
    float light = clamp(.34+.26*nTrue.y+dot(crown.rg-.5,uSun.xz),0.,1.)*sunVis;
    vec3 tops = leaves*(vec3(.51,.61,.68)*amb+light*vec3(.85,.79,.61));
    tops *= .47+1.37*crown.b;
    lit = mix(lit,tops,canopy*.83);
  }

  // Vann: mørk fjord med himmelrefleks og solglitter
  float wk = water * uWater * (1.-ice);
  if (wk > 0.001) {
    vec3 v = normalize(uEye - vWorld);
    vec2 rip = vec2(noise(w * 90.0 + 3.0), noise(w * 90.0 + 41.0)) - 0.5;
    rip = mix(rip, rip * 0.4 + (vec2(noise(w * 640.0 + 7.0), noise(w * 640.0 + 19.0)) - 0.5) * 0.9, near);   // finere krusninger på nært hold
    vec3 wn = normalize(vec3(rip.x * 0.10, 1.0, rip.y * 0.10));
    float fres = pow(1.0 - max(dot(wn, v), 0.0), 4.0);
    vec3 deep = mix(vec3(0.006, 0.026, 0.046), vec3(0.015, 0.085, 0.097), smoothstep(0.0, 1.0, n1));
    // Bruk vannmasken rundt punktet for en smal, lysere strandsone.
    vec2 shore = 0.022 / uExtent;
    float coast = 1.0 - 0.25 * (texture(uMask, vUV + shore.xy).r + texture(uMask, vUV - shore.xy).r
                             + texture(uMask, vUV + vec2(shore.x, -shore.y)).r
                             + texture(uMask, vUV - vec2(shore.x, -shore.y)).r);
    deep += vec3(0.008, 0.058, 0.042) * coast * (0.5 + n2);
    vec3 wcol = deep * (0.5 + 1.2 * sunVis) + vec3(0.40, 0.55, 0.72) * fres * 0.9;
    // Lavfrekvent himmelrefleks. Små krusninger bryter opp skybildet.
    vec3 bounce = reflect(-v, wn);
    vec2 skyPoint = vWorld.xz + bounce.xz * ((3.8-vWorld.y)/max(.12,bounce.y));
    float overcast = FLYING ? smoothstep(.42,.65, weather(skyPoint)) : 0.;
    float glancing = 1. - smoothstep(.0,.72,bounce.y);
    wcol += uHaze * (vec3(.012,.033,.056) + overcast*vec3(.14,.14,.13)) * glancing;
    float spec = pow(max(dot(reflect(-uSun, wn), v), 0.0), 220.0);
    wcol += sunC * spec * 1.6 * sunVis;
    if (WIDE) {
      float glare = pow(max(dot(bounce,uSun),0.),32.);
      wcol += glare * glancing * directTint() * (.13+.16*uLight.x)*sunVis;
      wcol *= mix(vec3(1.),horizonTint(glare),fres*uLight.x);
    }
    lit = mix(lit, wcol, wk);
  }

  float gsh = uShadow.z * sunVis * (1.0 - smoothstep(0.004, 0.017, length((vUV - uShadow.xy) * uExtent) / mix(uExtent.x, 0.39, uHaze)));
  lit *= 1.0 - 0.55 * gsh;

  vec3 shown = pow(aces(lit * 0.80), vec3(1.0 / 2.2));
  float haze = uHaze * (1.0 - exp(-length(uEye - vWorld) * 0.085));
  vec3 air = vec3(.66,.76,.84);
  if (FLYING) {
    vec3 d = normalize(vWorld - uEye);
    float glow = pow(max(dot(d, uSun), 0.), 8.);
    air += glow * vec3(.19,.13,.08);
    float border = min(min(vUV.x,1.-vUV.x),min(vUV.y,1.-vUV.y));
    if (!EXTENDED) haze = mix(haze, .84, 1.-smoothstep(.0,.068,border));
  }
  vec3 result = WIDE ? aerial(shown,vWorld) : mix(shown, air, haze);
  // Langs kanten tones den lokale modellen ut mot fjernterrenget som allerede er tegnet under.
  float cover = EXTENDED ? smoothstep(.04,.48,edgeDistance(vWorld.xz,uExtent)) : 1.;
  outColor = vec4(result, cover);
#endif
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
// Kantutjevning (MSAA) er dyr: i flyet, der terrenget har flere trekanter enn skjermen har piksler, mer enn
// dobler den tegnetiden. På skjermer med høy pikseltetthet tegnes det allerede to piksler per punkt, så der
// er den av. På vanlige skjermer tegnes bildet til et eget utjevnet lerret, så den kan slås av underveis
// når maskinen ikke holder følge i flyet (se adapt()).
const gl = canvas.getContext('webgl2', { antialias: false, alpha: false });
const smooth = { wanted: (window.devicePixelRatio || 1) < 1.5, plain: false, on: false, fbo: null, w: 0, h: 0 };
function smoothTarget(w, h, on) {
  smooth.on = on;
  if (!on) return null;
  if (!smooth.fbo) { smooth.fbo = gl.createFramebuffer(); smooth.color = gl.createRenderbuffer(); smooth.depth = gl.createRenderbuffer(); }
  if (smooth.w !== w || smooth.h !== h) {
    const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES));
    gl.bindRenderbuffer(gl.RENDERBUFFER, smooth.color); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGB8, w, h);   // samme format som skjermen, ellers kan ikke bildet kopieres dit
    gl.bindRenderbuffer(gl.RENDERBUFFER, smooth.depth); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT24, w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, smooth.fbo);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, smooth.color);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, smooth.depth);
    smooth.w = w; smooth.h = h;
  }
  return smooth.fbo;
}
if (!gl) { fail(EN ? 'This browser does not support WebGL 2, so the model cannot be drawn here.' : 'Nettleseren støtter ikke WebGL 2, så modellen kan ikke tegnes her.'); return; }

function shader(type, src) {
  const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}
const UNIFORMS = ['uShade','uCoarse','uTerrain','uSatellite','uRegion','uHasRegion','uWide','uWideExtent','uLight','uSeason','uMask','uDetail','uStone','uHabitat','uCrowns','uTreeRange','uExtended','uFarMap','uFarPass','uTexSize','uViewProj','uDisp','uExtent','uSun','uMapSun','uEye','uMap','uVeg','uRock','uSnow','uWater','uPeak','uLow','uTree','uSnowLine','uShadow','uHaze'];
// Skyggekartet tegnes som én trekant over hele teksturen.
const SHADE_VERT = `#version 300 es
out vec2 vUV;
out vec3 vWorld;
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  vUV = p * .5 + .5; vWorld = vec3(0.);
  gl_Position = vec4(p, 0., 1.);
}`;
function terrainProgram(mode) {
  const prog = gl.createProgram(), U = {};
  gl.attachShader(prog, shader(gl.VERTEX_SHADER, mode === 'skygge' ? SHADE_VERT : VERT));
  gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FRAG(mode)));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  for (const n of UNIFORMS) U[n] = gl.getUniformLocation(prog, n);    // null der programmet ikke bruker verdien; da er uniform-kallet uten virkning
  return { prog, U };
}
const PROGS = {};
try {
  PROGS.kart = terrainProgram('kart');
} catch (err) { console.error(err); fail(EN ? 'Could not start the graphics on this device.' : 'Kunne ikke starte grafikken på denne enheten.'); return; }
const prog = PROGS.kart.prog;
gl.useProgram(prog);
// Faste verdier (teksturplasser, størrelser) må settes i hvert program; flyprogrammene lages første gang man flyr.
const fixed = [];
function everyProgram(set) {
  fixed.push(set);
  for (const P of Object.values(PROGS)) { gl.useProgram(P.prog); set(P.U); }
}
// Skyggene fra ryggene rundt er de samme fra bilde til bilde så lenge sola står stille. De regnes derfor ut én gang
// for hele høydekartet og legges i en tekstur, i stedet for 17 oppslag per piksel i hvert bilde.
const shade = { key: '', fbo: null, size: [0, 0] };
function bakeShade(wide, extended, frameUniforms) {
  const key = SUN.map(v => v.toFixed(2)).join() + wide + extended;
  if (key === shade.key) return false;
  shade.key = key;
  if (!shade.fbo) {
    gl.activeTexture(gl.TEXTURE9);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8, shade.size[0], shade.size[1]);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    shade.fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, shade.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, shade.fbo);
  gl.viewport(0, 0, shade.size[0], shade.size[1]);
  gl.disable(gl.DEPTH_TEST);
  gl.useProgram(PROGS.skygge.prog); gl.bindVertexArray(null);
  frameUniforms(PROGS.skygge.U, false);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.enable(gl.DEPTH_TEST);
  return true;              // den som kaller må sette tilbake lerret og utsnitt
}
function flightPrograms() {
  if (PROGS.naer) return;
  for (const mode of ['naer', 'fjern', 'skygge']) {
    PROGS[mode] = terrainProgram(mode);
    gl.useProgram(PROGS[mode].prog);
    for (const set of fixed) set(PROGS[mode].U);
  }
}

// Himmelretningen hentes fra samme projeksjon som fjellet, også ved krengning.
const SKY_VERT = `#version 300 es
uniform mat4 uVP;
out vec3 ray;
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  mat4 rows = transpose(uVP);
  vec3 x = rows[0].xyz, y = rows[1].xyz;
  ray = rows[3].xyz + x * (p.x / dot(x,x)) + y * (p.y / dot(y,y));
  gl_Position = vec4(p, 0.999999, 1.0);
}`;
const SKY_FRAG = `#version 300 es
precision highp float;
in vec3 ray;
out vec4 outColor;
uniform vec3 uEye, uSun;
${ATMOSPHERE}
${WEATHER}
// Skyene fyller et sjikt med varierende tetthet. Grove former følger
// skyggene i terrenget, mens 3D-støy bryter opp kantene.
uniform highp sampler3D uVolume;
uniform int uSamples;
float volume(vec3 p) {
  return textureLod(uVolume,p,0.).r;
}
vec3 clouds(vec3 sky, vec3 d, float sun) {
  if (d.y < .026) return sky;
  float base = max(3.1,uEye.y+.05);
  float depth = min(1.12, 2.1*d.y);
  float stepKm = depth / (float(uSamples)*d.y);
  vec3 point = uEye + d * ((base-uEye.y)/d.y + .5*stepKm);
  vec3 light = vec3(0.);
  float transmittance = 1.;
  float forward = pow(sun, 12.);
  float visibility = smoothstep(.04,.18,d.y);
  // Begrens detaljfrekvensen langs flate synslinjer for å unngå striper.
  vec3 middle = uEye + d * ((base + .5*depth - uEye.y)/d.y);
  float coverage = weather(middle.xz);
  float spread = smoothstep(.08,.55,d.y);
  for (int i=0; i<uSamples; ++i) {
    float z = (float(i)+.5)/float(uSamples);
    vec3 q = point * vec3(.028,.046,.034);
    float profile = .19*pow(abs(z*2.-1.), 2.) + .08*z;
    float mass = coverage*.52 + volume(q)*.48;
    float shape = mass - profile - .46;
    if (shape > -.06) {
      vec3 fine = mix(middle * vec3(.028,.046,.034),q,.32+.32*spread);
      float density = smoothstep(-.045,.15,shape + .17*(volume(fine*3.6)-.5) + .06*(volume(fine*9.)-.5));
      float occlusion = volume(q + uSun*.024) - volume(q);
      float direct = clamp(.56 + .47*z - .34*density - .74*occlusion,0.,1.);
      vec3 shade = mix(vec3(.50,.61,.75),vec3(1.,.995,.968),direct);
      shade += vec3(1.,.87,.70) * forward * (.14 + .34*(1.-density));
      float alpha = 1.-exp(-density*stepKm*3.5);
      vec3 dusk = mix(vec3(.48,.53,.68),vec3(1.,.72,.48),direct);
      shade = mix(shade,dusk,uLight.x*(.44+.48*uLight.y));
      light += shade * (transmittance*alpha);
      transmittance *= 1.-alpha;
      if (transmittance < .018) break;
    }
    point += d * stepKm;
  }
  return mix(sky, sky*transmittance + light, visibility);
}
void main() {
  vec3 d = normalize(ray);
  float elevation = max(d.y, 0.0);
  float sun = max(dot(d, uSun), 0.0);
  vec3 sky = mix(horizonTint(pow(sun,6.)), vec3(.095,.38,.67), 1.0-exp(-4.5*elevation));
  sky += uLight.x*vec3(.12,.015,.012)*exp(-8.*elevation);
  sky += uLight.x*pow(sun,18.)*vec3(.22,.065,-.06);
  sky = mix(sky, vec3(.045,.19,.42), elevation*elevation*.85);
  sky += vec3(1.,.81,.56) * (.18*pow(sun,6.) + .45*pow(sun,90.) + smoothstep(.99992,.99998,sun));
  sky = clouds(sky,d,sun);
  // Dis langt utenfor høydemodellen, uten oppdiktede fjell.
  sky = mix(sky, vec3(.34,.52,.63), smoothstep(.0,.45,-d.y));
  outColor = vec4(sky, 1.);
}`;

function createSky() {
  const program = gl.createProgram();
  gl.attachShader(program, shader(gl.VERTEX_SHADER, SKY_VERT));
  gl.attachShader(program, shader(gl.FRAGMENT_SHADER, SKY_FRAG));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  // En liten sømløs tekstur gir maskinvarefiltrert støy i alle tre akser.
  const size = 64, voxels = new Uint8Array(size**3);
  let seed = 391;
  for (let i = 0; i < voxels.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    voxels[i] = seed >>> 24;
  }
  gl.activeTexture(gl.TEXTURE4);
  gl.bindTexture(gl.TEXTURE_3D,gl.createTexture());
  gl.texImage3D(gl.TEXTURE_3D,0,gl.R8,size,size,size,0,gl.RED,gl.UNSIGNED_BYTE,voxels);
  gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  gl.useProgram(program);
  gl.uniform1i(gl.getUniformLocation(program, 'uVolume'),4);
  skySamples = () => { gl.useProgram(program); gl.uniform1i(gl.getUniformLocation(program, 'uSamples'), small || light ? 5 : 9); };
  skySamples();
  const uniforms = ['uVP','uEye','uSun','uLight'].map(name => gl.getUniformLocation(program, name));
  const vao = gl.createVertexArray();
  return (vp, eye) => {
    gl.useProgram(program); gl.bindVertexArray(vao);
    gl.uniformMatrix4fv(uniforms[0], false, vp);
    gl.uniform3fv(uniforms[1], eye); gl.uniform3fv(uniforms[2], SUN); gl.uniform2fv(uniforms[3], lightTint);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}

// Sømløs detaljtekstur. RG gir helningen, B høydevariasjon, A fine korn.
// Mipmap-filtrering demper flimring når kameraet beveger seg.
function createDetailTexture() {
  const size = 512, mask = size - 1;
  const data = new Uint8Array(size * size * 4);
  const field = new Float32Array(size * size);
  let seed = 853;
  const random = () => ((seed = Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  const mix = (a, b, t) => a + (b - a) * t;
  for (let step = 32; step >= 1; step /= 2) {
    const n = size / step;
    const samples = Float32Array.from({ length: n*n }, random);
    const gain = Math.pow(step, .32) * .095;
    for (let y = 0; y < size; y++) {
      const j = Math.floor(y/step), a = j*n, b = ((j+1)%n)*n;
      for (let x = 0; x < size; x++) {
        const i = Math.floor(x/step), k = (i+1)%n, t = (x%step)/step;
        const h = mix(mix(samples[a+i], samples[a+k], t), mix(samples[b+i], samples[b+k], t), (y%step)/step);
        field[y*size+x] += gain * (h-.5);
      }
    }
  }
  const at = (x,y) => field[(y & mask)*size + (x & mask)];
  const encode = v => Math.max(0, Math.min(255, 128 + v));
  for (let y = 0, i = 0; y < size; y++) for (let x = 0; x < size; x++) {
    data[i++] = encode(620*(at(x-1,y) - at(x+1,y)));
    data[i++] = encode(620*(at(x,y-1) - at(x,y+1)));
    data[i++] = encode(425*at(x,y));
    data[i++] = 255 * random();
  }
  function upload(unit, name) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.useProgram(PROGS.naer.prog);
    gl.uniform1i(PROGS.naer.U[name], unit);
  }
  upload(2, 'uDetail');

  // Legg to størrelser med bruddflater over hverandre. Hver blokk har
  // egen høyde og helning. Avstanden til neste blokk gir en smal fuge.
  const rock = new Float32Array(size * size);
  data.fill(0);
  function blocks(cols, rows, skew, gain) {
    const sites = Float32Array.from({ length: cols*rows*5 }, random);
    // Regn ut sentrum, høyde og helning én gang per blokk. To ekstra
    // rader på hver kant dekker både forskyvningen og søket etter naboer.
    const stride = 5*(cols+4), tiles = new Float64Array(stride*(rows+4));
    for (let j = -2, k = 0; j < rows+2; j++) for (let i = -2; i < cols+2; i++) {
      const a = 5 * (((j+rows)%rows)*cols + (i+cols)%cols);
      tiles[k++] = i+.15+.70*sites[a];
      tiles[k++] = j+.15+.70*sites[a+1];
      tiles[k++] = sites[a+2]-.5;
      tiles[k++] = sites[a+3]-.5;
      tiles[k++] = sites[a+4]-.5;
    }
    for (let y = 0, k = 0; y < size; y++) for (let x = 0; x < size; x++, k++) {
      const u = (x + 5*at(x,y)) * cols/size;
      const v = (y + 5*at(y,x+72)) * rows/size;
      const start = (Math.floor(v)+1)*stride + (Math.floor(u)+1)*5;
      let first = Infinity, second = Infinity, height = 0;
      for (let j = 0, b = start; j < 3; j++, b += stride) {
        for (let a = b; a < b+3*5; a += 5) {
          const dx = u-tiles[a], dy = v-tiles[a+1];
          const d = dx*dx + dy*dy + skew*dx*dy;
          if (d < first) {
            second = first; first = d;
            height = tiles[a+2] + dx*tiles[a+3] + dy*tiles[a+4];
          } else if (d < second) second = d;
        }
      }
      // La sprekkene dø ut underveis så de ikke tegner lukkede polygoner.
      const cut = Math.max(0, Math.min(1, .32 + 4*at(x+rows,y+cols)));
      const seam = Math.max(0, 1 - (second-first)*size/(3*cols)) * cut;
      rock[k] += gain*(height*(.56+.44*cut)-.28*seam);
      data[4*k+3] = Math.max(data[4*k+3], 255*seam);
    }
  }
  blocks(15, 6, .65, .58);
  blocks(27, 35, -.36, .23);
  for (let k = 0; k < field.length; k++) field[k] = rock[k] + .22*field[k];
  for (let y = 0, k = 0; y < size; y++) for (let x = 0; x < size; x++, k++) {
    data[4*k] = encode(520*(at(x-1,y)-at(x+1,y)));
    data[4*k+1] = encode(520*(at(x,y-1)-at(x,y+1)));
    data[4*k+2] = encode(255*field[k]);
  }
  upload(10, 'uStone');
}
let drawSky, horizonReady = false, wideReady = false, horizonLoading = false;
let rough = false, light = false, skySamples = () => {};      // grovt terreng og lett modus i flyet, se adapt()
async function loadHorizon() {
  if (FJELL.panorama) {
    try {
      await loadTexture('panorama.png?v=' + FJELL.panorama['panorama.png'], 3, gl.LINEAR);
      wideReady = horizonReady = true;
      return;
    } catch (err) { console.warn('Bruker kortere horisont:', err); }
  }
  if (!FJELL.horizon) return;
  try {
    await loadTexture('horizon.png?v=' + FJELL.horizon, 3, gl.LINEAR);
    horizonReady = true;
  } catch (err) { console.warn('Bruker lokal horisont:', err); }
}

// Lag to kart på skjermkortet ved første flytur. Det ene følger fjellet.
// Det andre er en sømløs rute med trekroner som kan filtreres på avstand.
const COVER_FRAG = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUV;
out vec4 outColor;
uniform sampler2D uTerrain, uMask;
uniform vec2 uExtent;
uniform float uTree;
uniform bool uTile;
${WEATHER}
float meters(vec2 uv) {
  return dot(texture(uTerrain,uv).rg,vec2(65280.,255.))*.05;
}
vec4 crowns(vec2 p, float period) {
  vec2 cell = floor(p), tilt = vec2(0.);
  float peak = 0., tone = .5;
  for (int i=-1; i<=1; i++) for (int j=-1; j<=1; j++) {
    vec2 offset = vec2(i,j);
    vec2 seed = mod(cell+offset,period);
    vec2 d = fract(p)-offset-.1-.8*vec2(hash(seed+8.),hash(seed+71.));
    d /= .42+.38*hash(seed+31.);
    float y = (1.-dot(d,d))*(.65+.35*hash(seed+41.));
    if (y>peak) { peak = y; tilt = d; tone = hash(seed+13.); }
  }
  return vec4(.5+.5*tilt,peak,tone);
}
void main() {
  if (uTile) {
    // Enkeltkroner på ca. 8 m og større grupper som fortsatt synes når
    // flere trær havner i samme piksel. RG = helning, B = høyde, A = fargetone.
    vec4 tree = crowns(vUV*32.,32.);
    vec4 group = crowns(vUV*11.+.23,11.);
    outColor = mix(tree,group,.33);
    return;
  }
  vec3 mask = texture(uMask,vUV).rgb;
  vec2 xz = (vUV-.5)*uExtent;
  float h = meters(vUV);
  vec2 dx = .008/uExtent;
  vec2 grad = vec2(meters(vUV+vec2(dx.x,0.))-meters(vUV-vec2(dx.x,0.)),
                   meters(vUV+vec2(0.,dx.y))-meters(vUV-vec2(0.,dx.y)))/16.;
  float slope = length(grad);
  // Ur under en bratt vegg, med størst tetthet i søkk. Sammenlign
  // stigningen i bakken her med høydeforskjellen lenger opp.
  vec2 up = grad/max(.01,slope)/uExtent;
  float rise = max((meters(vUV+.10*up)-h)/100., (meters(vUV+.25*up)-h)/250.);
  float hollow = smoothstep(.42,.79,mask.b);
  float cluster = noise(xz*24.);
  float scree = smoothstep(.39,.97,rise+.25*hollow) * smoothstep(.065,.32,slope)
              * (1.-smoothstep(.70,.98,slope)) * (.47+.53*hollow);
  scree = smoothstep(.08,.76,scree*(.44+1.27*cluster));
  float cover = .70*noise(xz*5.6)+.30*noise(xz*27.);
  float line = uTree-(1.-cover)*min(140.,uTree*.5);
  float forest = smoothstep(.19,.57,cover) * (1.-smoothstep(.47,.74,slope))
               * smoothstep(0.,min(65.,uTree*.5),line-h) * (1.-scree);
  // På de ytterste øyene er også trærne under tregrensen lave og spredte.
  forest *= mix(.32,1.,smoothstep(40.,235.,uTree));
  float scrub = smoothstep(.36,.69,noise(xz*13.)*.58+cluster*.42)
              * (1.-smoothstep(.47,.76,slope)) * (1.-smoothstep(uTree+105.,uTree+335.,h))
              * (1.-scree) * (1.-forest);
  float margin = min(uExtent.x*.5-abs(xz.x),uExtent.y*.5-abs(xz.y));
  float land = smoothstep(3.,9.,h)*(1.-smoothstep(.015,.27,mask.r))*smoothstep(.32,.56,margin);
  outColor = vec4(land*vec3(forest,scree,scrub),cover);
}`;

function detailProgram(vertex, fragment) {
  const program = gl.createProgram();
  for (const [type,src] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]) {
    const part = shader(type,src);
    gl.attachShader(program,part);
    gl.deleteShader(part);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const loc = name => gl.getUniformLocation(program,name);
  gl.uniform1i(loc('uTerrain'),0); gl.uniform1i(loc('uMask'),1);
  gl.uniform2fv(loc('uExtent'),EXTENT);
  gl.uniform1f(loc('uTree'),FJELL.treeline);
  return {program,loc};
}

function createCover() {
  const {program,loc} = detailProgram(SHADE_VERT,COVER_FRAG);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
  gl.bindVertexArray(null);
  gl.disable(gl.DEPTH_TEST);
  function bake(unit, w, h, tile) {
    gl.activeTexture(gl.TEXTURE0+unit);
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,texture);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,texture,0);
    gl.uniform1i(loc('uTile'),tile);
    gl.viewport(0,0,w,h);
    gl.drawArrays(gl.TRIANGLES,0,3);
    gl.generateMipmap(gl.TEXTURE_2D);
  }
  bake(11,shade.size[0]>>1,shade.size[1]>>1,false);
  bake(12,512,512,true);
  gl.enable(gl.DEPTH_TEST);
  gl.deleteFramebuffer(fbo);
  gl.deleteProgram(program);
  gl.useProgram(PROGS.naer.prog);
  gl.uniform1i(PROGS.naer.U.uHabitat,11);
  gl.uniform1i(PROGS.naer.U.uCrowns,12);
}

// Kandidatene ligger fast i verden. Avstanden til kameraet styrer bare
// hvor mange celler vi undersøker og hvor synlige objektene er.
const DETAIL_VERT = stone => `#version 300 es
#define STONE ${stone ? 1 : 0}
precision highp float;
precision highp sampler2D;
${HEIGHT}
${WEATHER}
${TREE_FADE}
${SNOW_SIGNAL}
uniform sampler2D uMask, uHabitat, uSunMask, uSatellite;
uniform vec2 uExtent, uGrid;
uniform vec3 uEye, uSun;
uniform float uTree, uSnowLine, uStep;
uniform mat4 uVP;
uniform int uCells, uSeason;
uniform bool uShadowPass, uSimple, uWide;
out vec2 local;
flat out vec4 traits;
#if STONE
out vec3 world;
// Én kantet blokk med avsmalnende, skrå topp. Nederste ring går ned i bakken.
const vec3 block[10] = vec3[10](
  vec3(-.95,-.58,-.47), vec3(.43,-.61,-.93), vec3(.96,-.57,-.06),
  vec3(.44,-.63,.86), vec3(-.87,-.61,.64),
  vec3(-.76,.49,-.46), vec3(.16,.91,-.68), vec3(.67,.57,.05),
  vec3(.26,.40,.69), vec3(-.58,.32,.53));
#endif

// Samme diagonal som i idx og lowBuffer, også i en eventuell kort siste rute.
float ground(vec2 uv, out vec2 slope) {
  vec2 lo = floor(uv*uGrid/uStep)*uStep;
  vec2 hi = min(lo+uStep,uGrid);
  vec2 f = (uv*uGrid-lo)/(hi-lo);
  bool lower = f.x+f.y <= 1.;
  vec2 start = (lower ? lo : hi)/uGrid;
  vec2 end = (lower ? hi : lo)/uGrid;
  float base = height(start);
  vec2 adjacent = vec2(height(vec2(end.x,start.y)),height(vec2(start.x,end.y)));
  slope = (adjacent-base)*.001/((end-start)*uExtent);
  return base*.001 + dot(slope,(uv-start)*uExtent);
}

float snowAt(vec2 uv, float h) {
  if (uSeason==0) {
    float hollow = textureLod(uMask,uv,0.).b-.5;
    vec2 w = uv*uExtent;
    float level = h + (fbm(w*1.3)-.5)*260. + (fbm(w*6.+9.)-.5)*140. + hollow*380.;
    return smoothstep(uSnowLine-155.,uSnowLine-65.,level);
  }
  return snowSignal(textureLod(uSatellite,uv,0.).rgb,.025);
}
void main() {
  gl_Position = vec4(2.,2.,2.,1.);
  const float spacing = .008;
  vec2 cell = floor(uEye.xz/spacing) + vec2(gl_InstanceID%uCells,gl_InstanceID/uCells) - float(uCells/2);
  vec2 xz = (cell + vec2(hash(cell+8.),hash(cell+71.))) * spacing;
  vec2 uv = xz/uExtent+.5;
  // Hele trekanten må ligge innenfor den lokale modellen, før høydene
  // blandes med fjernterrenget de siste 300 meterne.
  if (any(greaterThan(abs(xz),uExtent*.5-.30-uStep*uExtent/uGrid))) return;
  vec4 habitat = textureLod(uHabitat,uv,0.);
  float seed = hash(cell+17.);
  float variety = hash(cell+41.);
#if STONE
  if (seed >= habitat.g*.84 || (uSimple && variety<.62)) return;
#else
  // Én plass per rute. Steinen og treet kan aldri få samme fotpunkt.
  if (seed < habitat.g*.84) return;
  bool shrub = 1.-seed >= habitat.r;
  if (shrub && (uSimple || hash(cell+121.) >= habitat.b*.8)) return;
#endif
  vec4 terrain = textureLod(uTerrain,uv,0.);
  float meters = dot(terrain.rg,vec2(65280.,255.))*.05;
  vec4 clip = uVP*vec4(xz.x,meters*.001,xz.y,1.);
  if (clip.w < 0. || any(greaterThan(abs(clip.xy),vec2(clip.w+.095)))) return;
  float dist = length(vec3(xz,meters*.001)-uEye.xzy);
#if STONE
  float fade = 1.-smoothstep(.58,1.,dist/(float(uCells)*spacing*.48));
#else
  float fade = shrub ? 1.-smoothstep(.27,.55,dist) : treeFade(dist);
#endif
  if (fade < .02 || textureLod(uMask,uv,0.).r > .035) return;
  vec2 slope;
  float y = ground(uv,slope);
  float steep = length(slope);
  float light = uWide ? textureLod(uSunMask,uv,0.).r : terrain.b;
#if STONE
  if (steep > .95 || steep < .055) return;
  float snow = snowAt(uv,meters);
  float radius = (.001+.0034*variety*variety)*sqrt(fade)*(1.-smoothstep(.22,.77,snow));
  if (radius < .0003) return;
  traits = vec4(hash(cell+29.),variety,light,fade);
  if (uShadowPass) {
    local = vec2(float(gl_VertexID%2),float(gl_VertexID/2))*2.-1.;
    vec2 shadow = local*1.36*radius - uSun.xz*radius*.65;
    world = vec3(xz.x+shadow.x,y+dot(slope,shadow)+.00010,xz.y+shadow.y);
    gl_Position = uVP*vec4(world,1.);
    return;
  }
  vec3 p = block[gl_VertexID]*radius;
  float angle = 6.283*hash(cell+21.);
  float c = cos(angle), s = sin(angle);
  p.z *= .56+.57*hash(cell+55.);
  p.y *= .72+.83*hash(cell+31.);
  p.xz = mat2(c,s,-s,c)*p.xz;
  world = vec3(xz.x+p.x,y+p.y+.68*dot(slope,p.xz),xz.y+p.z);
  local = vec2(p.y/radius,snow);
  gl_Position = uVP*vec4(world,1.);
#else
  if (steep > .76 || (!shrub && max(meters,y*1000.) >= uTree)) return;
  float size;
  if (shrub) {
    size = (.00062+.00152*variety)*fade*(1.-smoothstep(.20,.78,snowAt(uv,meters)));
  } else {
    size = (.006+.010*variety) * (1.-.48*steep) * mix(.36,1.,smoothstep(40.,260.,uTree));
    size *= sqrt(fade)*smoothstep(0.,min(53.,uTree*.5),uTree-meters);
    if (uSeason!=2) size *= 1.-smoothstep(.3,.8,snowAt(uv,meters));
  }
  if (size < .00042) return;
  vec2 toEye = normalize(uEye.xz-xz+.000001);
  vec2 right = vec2(toEye.y,-toEye.x);
  local = vec2(float(gl_VertexID%2)*2.-1.,float(gl_VertexID/2));
  float width = shrub ? 1.12 : .42;
  vec2 offset = right * local.x * width * size;
  if (uShadowPass) {
    offset = size * (vec2(uSun.z,-uSun.x)*local.x*width - uSun.xz*local.y/max(.42,uSun.y));
    y += dot(slope,offset)+.00026;
  } else {
    float down = clamp((uEye.y-y)/dist,0.,1.);
    offset -= toEye*(local.y-.12)*down*size*.62;
    y += (local.y-.12)*size;
  }
  gl_Position = uVP*vec4(xz.x+offset.x,y,xz.y+offset.y,1.);
  float kind = shrub ? -variety-.01 : hash(cell+31.);
  traits = vec4(dot(right,uSun.xz),kind,light,fade);
#endif
}`;

const STONE_FRAG = `#version 300 es
precision highp float;
uniform vec3 uSun;
uniform bool uShadowPass;
in vec3 world;
in vec2 local;
flat in vec4 traits;
out vec4 outColor;
${ATMOSPHERE}
void main() {
  if (uShadowPass) {
    float shade = (1.-smoothstep(.23,1.,length(local)))*(.29+.38*traits.z);
    outColor = vec4(.02,.04,.06,shade*traits.w);
    return;
  }
  vec3 n = normalize(cross(dFdx(world),dFdy(world)));
  vec3 stone = mix(vec3(.21,.205,.19),vec3(.47,.443,.391),traits.x);
  stone = mix(stone,vec3(.73,.80,.87),local.y*smoothstep(.48,.93,n.y));
  vec3 light = vec3(.53,.59,.67) + .17*n.y + directTint()*.63*max(0.,dot(n,uSun))*traits.z;
  float contact = mix(.55,1.,smoothstep(-.21,.62,local.x));
  outColor = vec4(stone*light*contact+vec3(.037,.043,.052),1.);
}`;

const TREE_FRAG = `#version 300 es
precision highp float;
precision highp int;
uniform bool uShadowPass;
uniform int uSeason;
in vec2 local;
flat in vec4 traits;
out vec4 outColor;
${WEATHER}
void main() {
  float y = local.y, x = local.x;
  if (uShadowPass) {
    float radial = length(vec2(x,(y-.5)*2.));
    outColor = vec4(.02,.05,.065,(1.-smoothstep(.18,1.,radial))*.55*traits.w*traits.z);
    return;
  }
  float grain = noise(local*vec2(9.,21.)+traits.y*60.);
  if (traits.y < 0.) {
    float bush = 1.-smoothstep(.26,.65,traits.y+1.);
    float tips = mix(.40+.49*grain,.86+.22*(grain-.5),bush);
    if (y > tips*(1.-.78*x*x)) discard;
    vec3 tint = mix(vec3(.46,.39,.19),vec3(.18,.27,.116),bush);
    outColor = vec4(tint*(.52+.38*y+.41*traits.z)*(.72+.48*grain),1.);
    return;
  }
  float crown = length(vec2(x*1.12,(y-.59)*2.55));
  float fir = abs(x)*1.18 + y + .09*fract(6.*y);
  float edge = mix(fir,crown,smoothstep(.22,.47,traits.y));
  bool trunk = abs(x) < .045 && y < .34;
  if (!trunk && (edge+.39*(grain-.5) > .99 || y < .1)) discard;
  float sun = max(0.,.48+.57*x*traits.x+.32*y-.32*edge)*traits.z;
  vec3 leaf = mix(vec3(.104,.21,.16),vec3(.28,.38,.189),traits.y);
  leaf *= (.73+sun*.87)*(.72+grain*.56)*(.7+.42*y);
  if (uSeason == 2) leaf = mix(leaf*vec3(.72,.8,.96),vec3(.64,.73,.8),smoothstep(.64,1.24,y+.48*grain));
  if (trunk && y < .22) leaf = vec3(.14,.14,.105);
  outColor = vec4(mix(vec3(.215,.315,.23),leaf,.32+.68*traits.w),1.);
}`;

function treeCells() { return small || light ? 164 : 272; }
function treeRange() { return treeCells()*.008*.48; }

function createScenery() {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const faces = new Uint8Array([
    0,1,5, 5,1,6, 1,2,6, 6,2,7, 2,3,7, 7,3,8, 3,4,8, 8,4,9, 4,0,9, 9,0,5,
    5,6,9, 9,6,8, 6,7,8,
  ]);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,faces,gl.STATIC_DRAW);

  function objects(stone) {
    const {program,loc} = detailProgram(DETAIL_VERT(stone),stone ? STONE_FRAG : TREE_FRAG);
    gl.uniform1i(loc('uHabitat'),11);
    gl.uniform2fv(loc('uTexSize'),shade.size);
    gl.uniform2f(loc('uGrid'),GX,GY);
    gl.uniform1f(loc('uSnowLine'),FJELL.snowline);
    const U = {};
    for (const name of ['VP','Eye','Step','Cells','TreeRange','Sun','Light','SunMask','Wide','Satellite','Season','Simple','ShadowPass'])
      U[name] = loc('u'+name);
    return (vp,eye,wide) => {
      gl.useProgram(program);
      const cells = stone ? (small || light ? 124 : 196) : treeCells();
      gl.uniform1i(U.Cells,cells);
      gl.uniform1f(U.TreeRange,treeRange());
      gl.uniform1f(U.Step,rough ? 2 : 1);
      gl.uniform1i(U.Simple,light);
      gl.uniform3fv(U.Sun,SUN);
      gl.uniform2fv(U.Light,lightTint);
      gl.uniform1i(U.SunMask,wide ? 9 : 0);
      gl.uniform1i(U.Wide,wide);
      gl.uniformMatrix4fv(U.VP,false,vp);
      gl.uniform3fv(U.Eye,eye);
      gl.uniform1i(U.Season,season);
      gl.uniform1i(U.Satellite,season ? 4+season : 0);
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
      gl.uniform1i(U.ShadowPass,1);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,cells*cells);
      gl.disable(gl.BLEND); gl.depthMask(true);
      gl.uniform1i(U.ShadowPass,0);
      if (stone) {
        gl.drawElementsInstanced(gl.TRIANGLES,faces.length,gl.UNSIGNED_BYTE,0,cells*cells);
      } else {
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,cells*cells);
      }
    };
  }
  const trees = objects(false), stones = objects(true);
  return (vp,eye,wide) => {
    gl.bindVertexArray(vao);
    stones(vp,eye,wide);
    trees(vp,eye,wide);
  };
}
let drawScenery;

// Tettere terrengnett på store skjermer, begrens minnebruk på mobil.
const small = Math.min(window.innerWidth, window.innerHeight) < 500;
const GX = small ? 600 : 1024, GY = Math.round(GX * FJELL.extent[1] / FJELL.extent[0]);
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
const idxBuffer = gl.createBuffer();
gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuffer);
gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
// Lett modus: samme punkter, men annethvert i hver retning (en firedel av trekantene). Lages først når den trengs.
let lowBuf = null, lowCount = 0, coarseBound = false;
function lowBuffer() {
  if (lowBuf) return lowBuf;
  const low = [];
  for (let y = 0; y < GY; y += 2) for (let x = 0; x < GX; x += 2) {
    const x1 = Math.min(x + 2, GX), y1 = Math.min(y + 2, GY);
    const a = y * (GX + 1) + x, b = y * (GX + 1) + x1, c = y1 * (GX + 1) + x, d = y1 * (GX + 1) + x1;
    low.push(a, c, b, b, c, d);
  }
  lowCount = low.length;
  lowBuf = gl.createBuffer();
  gl.bindVertexArray(terrainVAO);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, lowBuf);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(low), gl.STATIC_DRAW);
  return lowBuf;
}

function loadTexture(src, unit, filter, mipmaps = false) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img);
      if (mipmaps) gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mipmaps ? gl.LINEAR_MIPMAP_LINEAR : filter);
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
const mapSun = [Math.sin(sa) * Math.cos(se), Math.sin(se), -Math.cos(sa) * Math.cos(se)];

let SUN = mapSun;
const lightTint = new Float32Array(2);
const daylightSelect = document.getElementById('sunlight');
const daylightModes = { morning: -1, day: 0, evening: 1 };
let daylightPosition = 1;
function updateLight(flying) {
  if (!daylightSelect || !flying) {
    SUN = mapSun;
    lightTint.fill(0);
    return;
  }
  // Et stilisert soldøgn fra øst over sør til vest.
  const k = daylightPosition;
  const az = (180 + 108*k) * Math.PI/180;
  const el = (36 - 26*k*k) * Math.PI/180;
  SUN = [Math.sin(az)*Math.cos(el), Math.sin(el), -Math.cos(az)*Math.cos(el)];
  lightTint[0] = k*k;
  lightTint[1] = ss(-.55,.55,k);
}
const regionReady = new Set();
const regionLoading = new Set();
function loadRegion(index) {
  if (!FJELL.panorama || !index || regionReady.has(index) || regionLoading.has(index)) return;
  const name = index === 2 ? 'panorama-winter.webp' : 'panorama-summer.webp';
  regionLoading.add(index);
  loadTexture(name + '?v=' + FJELL.panorama[name], 6 + index, gl.LINEAR, true)
    .then(() => regionReady.add(index))
    .catch(err => console.warn('Bruker beregnede farger i fjernterrenget:', err))
    .finally(() => regionLoading.delete(index));
}

const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const cam = { az: FJELL.camAz, el: 0.60, dist: 1, drift: 0 };    // az 0 = sett fra sør, pi = fra nord
let capturing = false, captureRide = false, captureShift = 0, captureFlight = null, captureCanvas = null;   // captureShift: flytt bildet ned (andel av halv høyde) for å gi plass til tekst
let t = reduced ? T_END : 0, playing = !reduced, last = 0, ready = false, dragging = false;

const ss = (a, b, x) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };

// Kvaliteten tilpasses maskinen: går bildene tregt over tid i flyet, tegnes terrenget først med færre trekanter,
// og så slås kantutjevningen av. Deretter tegnes færre piksler (ned til 60 %), og holder ikke det,
// forenkles også skog og skyer (lett modus).
// Kartet og flyvisningen måles hver for seg, og den går bare ned, så bildet ikke pumper mellom to nivåer.
const quality = { map: 1, fly: 1 };
const pace = { mode: '', times: [], skip: 0 };
function adapt(ms) {
  const mode = riding ? 'fly' : 'map';
  if (mode !== pace.mode || document.hidden) { pace.mode = mode; pace.times = []; pace.skip = 90; return; }   // nye teksturer og shadere lastes: ikke mål ennå
  if (riding && (!horizonReady || regionLoading.size)) { pace.times = []; pace.skip = 150; return; }   // fjernterreng og satellittbilde pakkes ut: hakkingen der sier ingenting om maskinen
  if (pace.skip > 0) { pace.skip--; return; }
  if (ms > 250) return;                                    // fanen har vært i bakgrunnen
  pace.times.push(ms);
  if (pace.times.length < 50) return;
  // På en 60 Hz-skjerm tar hvert bilde enten 17 eller 33 ms. Bra nok er når minst sju av ti bilder kommer i tide,
  // altså rundt 50 bilder i sekundet eller mer.
  const slow = pace.times.sort((a, b) => a - b)[35];
  pace.times = [];
  if (slow <= 26) return;
  // Terrenget med en firedel av trekantene: fargene og skyggene regnes per piksel og er uendret, bare omrisset blir
  // litt grovere. Det synes minst og tas derfor først.
  if (mode === 'fly' && !rough) { rough = true; pace.skip = 30; }
  else if (mode === 'fly' && smooth.wanted && !smooth.plain) { smooth.plain = true; pace.skip = 30; }
  else if (quality[mode] > 0.6) { quality[mode] = Math.max(0.6, quality[mode] * 0.82); pace.skip = 30; }
  else if (mode === 'fly' && !light) {
    // Færre piksler var ikke nok. Lett modus: færre trær og enklere skyer.
    light = true; skySamples(); pace.skip = 60;
  }
}
// Måler: legg ?fps til adressen for å se bilder per sekund, tegnet oppløsning og kvalitetsnivå.
const meter = new URLSearchParams(location.search).has('fps') ? document.body.appendChild(Object.assign(document.createElement('div'), { className: 'fps' })) : null;
// Linje 1: bilder per sekund, tegnetid per bilde (snitt og tregeste), tegnet oppløsning og kvalitetsnivå.
// Linje 2: grafikkort, pikseltetthet og om kantutjevning er på.
// Fps stopper på skjermens oppdateringsfrekvens. Tegnetiden viser hvor mye maskinen har å gå på: den måles
// ved å vente til grafikkortet er ferdig med bildet, noe som bare gjøres når måleren er på.
const tally = { frames: 0, since: 0, worst: 0, cost: 0, slowest: 0, count: 0, shape: 0 }, probe = new Uint8Array(4);
let probing = false;
const machine = () => {
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const gpu = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)).replace(/^ANGLE \((.*)\)$/, '$1');
  return `${gpu}\n${(window.devicePixelRatio || 1).toFixed(2).replace(/\.?0+$/, '')}× piksler · kantutjevning ${smooth.on ? 'på' : 'av'}`;
};
function showPace(now, ms, cost) {
  tally.frames++; tally.worst = Math.max(tally.worst, ms); tally.cost += cost; tally.slowest = Math.max(tally.slowest, cost);
  if (now - tally.since < 500) return;
  const fps = tally.frames * 1000 / (now - tally.since);
  meter.textContent = `${fps.toFixed(0)} fps · tegnetid ${(tally.cost / tally.frames).toFixed(1)} ms (tregeste ${tally.slowest.toFixed(0)}) · ${canvas.width}×${canvas.height} · ${Math.round(quality[riding ? 'fly' : 'map'] * 100)} %${riding && light ? ' · lett' : riding && rough ? ' · grovt terreng' : ''}\n${machine()} · geometri ${tally.shape.toFixed(1)} ms`;
  tally.frames = 0; tally.since = now; tally.worst = 0; tally.cost = 0; tally.slowest = 0;
}
function frame(now) {
  requestAnimationFrame(frame);
  const elapsed = now - last;
  const dt = Math.min(0.05, elapsed / 1000 || 0); last = now;
  if (!ready || capturing) return;
  adapt(elapsed);
  if (daylightSelect && riding) {
    const target = daylightModes[daylightSelect.value];
    daylightPosition += Math.sign(target-daylightPosition)*Math.min(Math.abs(target-daylightPosition), dt*.85);
  }
  if (playing) { t = Math.min(T_END, t + dt); if (t >= T_END) setPlaying(false); syncUI(); }
  if (!dragging && !reduced) cam.drift += dt * 0.012;        // fjellet dreier sakte hele tiden, også med sommer- eller vinterbilde
  glider.t = (t >= T_END && !reduced) ? glider.t + dt : 0;      // flyr bare over det ferdige fjellet

  if (!meter) { draw(); return; }
  // Hvert halvannet sekund tegnes bildet også i frimerkestørrelse. Det viser hvor mye av tiden som går til
  // trekanter (geometri) og hvor mye til piksler, og avgjør hva som bør forenkles på en treg maskin.
  if (++tally.count % 90 === 0) {
    const from = performance.now();
    probing = true; draw(); probing = false;
    gl.finish(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, probe);
    tally.shape = performance.now() - from;
  }
  const begun = performance.now();
  draw(); gl.finish(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, probe);   // å lese en piksel tvinger nettleseren til å vente på grafikkortet
  showPace(now, elapsed, performance.now() - begun);
}
function draw() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const res = dpr * (capturing ? 1 : quality[riding ? 'fly' : 'map']);      // færre piksler på maskiner som ikke holder følge
  const wpx = Math.round(canvas.clientWidth * res), hpx = Math.round(canvas.clientHeight * res);
  if (canvas.width !== wpx || canvas.height !== hpx) { canvas.width = wpx; canvas.height = hpx; }
  const mode = capturing ? captureRide : riding;                 // false, 'pilot' eller 'follow'
  const buffer = smoothTarget(wpx, hpx, smooth.wanted && (capturing || !mode || !smooth.plain));
  gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
  gl.viewport(0, 0, probing ? 32 : wpx, probing ? 32 : hpx);
  updateLight(capturing ? captureRide : riding);
  const gs = gliderState();
  if (window.flightAudio) window.flightAudio.update(gs, riding);
  const flying = mode && gs;
  const sunshine = flying && daylightSelect ? sunlightAt(gs.p) : 1;
  const chase = flying && mode === 'follow';
  if (capturing) { panel.hidden = !(flying && !chase); captureFlight = gs; }
  const inside = flying && !chase;                  // kameraet sitter i seilflyet
  if (riding && !gs) setRiding(false);                         // flyet er borte (tidslinja er flyttet tilbake)
  gl.clearColor(...(flying ? SKY : [0.027, 0.035, 0.043]), 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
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
  let cabin = null;                 // projeksjon for flyet sett fra pilotplassen
  if (flying) {
    if (!drawSky) {
      flightPrograms();
      horizonLoading = true;
      loadHorizon().finally(() => { horizonLoading = false; });
      loadRegion(season);
      createDetailTexture();
      drawSky = createSky();
      try {
        createCover();
        drawScenery = createScenery();
      }
      catch (err) { console.warn('Trær og steinblokker kunne ikke tegnes:',err); }
      gl.bindFramebuffer(gl.FRAMEBUFFER,buffer);
      gl.viewport(0,0,wpx,hpx);
      gl.enable(gl.DEPTH_TEST);
    }
    const { p, f, u, r } = gs;
    const fov = (aspect < 1 ? 82 : 62) * Math.PI / 180;
    const yaw = ride.yaw, pitch = ride.pitch;
    const dir = f.map((v, i) => (v * Math.cos(yaw) + r[i] * Math.sin(yaw)) * Math.cos(pitch) + u[i] * Math.sin(pitch));
    if (chase) {
      // Se fra venstre bak flyet. Hold avstanden stor nok til begge vingetippene.
      const distance = 0.0125 * ride.distance / (Math.min(1, aspect) * Math.tan(fov / 2));
      // Roter rundt flyet med konstant avstand, også når man drar mot siden.
      const azimuth = Math.atan2(f[0], -f[2]) + yaw + 0.51;
      const elevation = 0.28 - pitch;
      const back = 1.19 * distance * Math.cos(elevation);
      eye = [p[0] - Math.sin(azimuth) * back, p[1] + 1.19 * distance * Math.sin(elevation), p[2] + Math.cos(azimuth) * back];
      const aim = p.map((v, i) => v + distance * 0.14 * f[i]);
      vp = mul(perspective(fov, aspect, 0.001, 96), lookAt(eye, aim, [0, 1, 0]));
    } else {
      // Øynene sitter en meter over flyets akse og litt foran vingen, som i et virkelig seilfly.
      eye = p.map((v, i) => v + u[i] * 0.001 + f[i] * 0.0009);
      const look = lookAt(eye, eye.map((v, i) => v + dir[i]), u);
      vp = mul(perspective(fov, aspect, 0.001, 96), look);
      cabin = mul(perspective(fov, aspect, 0.0002, 0.06), look);      // egen dybde: sideveggen er en halv meter unna
      drawCockpit(panel, gs, ride, fov, dpr, EN, glider, groundSmooth(p[0], p[2]), glider.t, SUN, lightTint, sunshine);
    }
  }

  if (capturing && captureShift) for (let c = 0; c < 4; c++) vp[c * 4 + 1] -= captureShift * vp[c * 4 + 3];
  placeLabels(vp, eye, ss(4.2, 9.2, t));
  const wide = !!(flying && wideReady);
  const regional = wide && regionReady.has(season);
  const extended = !!(flying && horizonReady);
  const frameUniforms = (U, far) => {
    gl.uniform3fv(U.uShadow, gs ? gs.shadow : [0, 0, 0]);
    gl.uniformMatrix4fv(U.uViewProj, false, vp);
    gl.uniform3fv(U.uEye, eye);
    gl.uniform3fv(U.uSun, SUN);
    gl.uniform2fv(U.uLight, lightTint);
    gl.uniform1i(U.uWide, wide);
    gl.uniform1f(U.uWideExtent, (FJELL.panoramaRegion || 64) / 2);     // panoramaRegion: bildets bredde i km (tools/panorama.py)
    gl.uniform1i(U.uHasRegion, regional);
    gl.uniform1i(U.uRegion, regional ? 6 + season : 0);
    gl.uniform1i(U.uSeason, season);
    gl.uniform1f(U.uTreeRange,drawScenery ? treeRange() : 0);
    gl.uniform1i(U.uSatellite, season ? 4 + season : 0);
    gl.uniform1f(U.uHaze, flying ? 1 : 0);
    gl.uniform1i(U.uExtended, extended ? 1 : 0);
    gl.uniform1i(U.uFarMap, horizonReady ? 3 : 0);
    gl.uniform1i(U.uFarPass, far ? 1 : 0);
    gl.uniform1f(U.uMap, ss(0.9, 2.2, t) * (1 - ss(5.8, 8.6, t)));
    gl.uniform1f(U.uDisp, ss(3.4, 9.2, t));
    gl.uniform1f(U.uVeg, ss(8.4, 13.8, t));
    gl.uniform1f(U.uRock, ss(14.0, 16.4, t));
    gl.uniform1f(U.uSnow, ss(16.8, 18.8, t));
    gl.uniform1f(U.uWater, ss(17.2, 19.4, t));
  };
  if (wide && bakeShade(wide, extended, frameUniforms)) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.viewport(0, 0, probing ? 32 : wpx, probing ? 32 : hpx);
  }
  if (extended) {
    // Fjernterrenget først: den lokale modellen tones over det langs kanten
    gl.useProgram(PROGS.fjern.prog); gl.bindVertexArray(null);
    frameUniforms(PROGS.fjern.U, true);
    const rows = (wide ? 640 : 624) / (rough ? 2 : 1);
    gl.uniform1f(PROGS.fjern.U.uCoarse, rough ? 2 : 1);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 2*(rows+1), rows);
  }
  const local = flying ? PROGS.naer : PROGS.kart;
  gl.useProgram(local.prog); gl.bindVertexArray(terrainVAO);
  frameUniforms(local.U, false);
  if (extended) { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); }
  const coarse = flying && rough;
  if (coarse !== coarseBound) { gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, coarse ? lowBuffer() : idxBuffer); coarseBound = coarse; }
  gl.drawElements(gl.TRIANGLES, coarse ? lowCount : idx.length, gl.UNSIGNED_INT, 0);
  if (extended) gl.disable(gl.BLEND);
  if (flying) {
    drawSky(vp, eye);
    if (drawScenery) drawScenery(vp, eye, wide);
  }
  if (gs) {
    gl.useProgram(glider.prog); gl.bindVertexArray(glider.vao);
    gl.uniformMatrix4fv(glider.U.vp, false, cabin || vp); gl.uniformMatrix4fv(glider.U.model, false, gs.model); gl.uniform3fv(glider.U.sun, SUN); gl.uniform3fv(glider.U.eye, eye);
    gl.uniform2fv(glider.U.light, lightTint);
    gl.uniform1f(glider.U.sunshine, sunshine);
    // Fra pilotplassen: vinger, hale og sidevegger, tegnet foran alt annet. Utenfra: hele flyet uten innsiden.
    if (cabin) { gl.clear(gl.DEPTH_BUFFER_BIT); gl.drawArrays(gl.TRIANGLES, glider.aft, glider.count - glider.aft); }
    else gl.drawArrays(gl.TRIANGLES, 0, glider.outside);
  }
  if (gs && !inside) {
    gl.useProgram(glider.lprog);
    gl.uniformMatrix4fv(glider.LU.uViewProj, false, vp); gl.uniformMatrix4fv(glider.LU.uModel, false, gs.model);
    gl.uniform1f(glider.LU.uSize, Math.max(3, canvas.height * 0.007)); gl.uniform1f(glider.LU.uGlow, lightGlow(glider.t) * ss(1.0, 1.8, glider.t));
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.depthMask(false);
    for (const [pos, col] of LIGHTS) { gl.uniform3fv(glider.LU.uPos, pos); gl.uniform3fv(glider.LU.uCol, col); gl.drawArrays(gl.POINTS, 0, 1); }
    gl.depthMask(true); gl.disable(gl.BLEND);
  }
  if (buffer) {
    // Legg det utjevnede bildet over på skjermen.
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, buffer); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    gl.blitFramebuffer(0, 0, wpx, hpx, 0, 0, wpx, hpx, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    // Første gang: godtar ikke nettleseren kopieringen, tegnes det heretter rett til skjermen uten utjevning.
    if (!smooth.checked) { smooth.checked = true; if (gl.getError()) smooth.wanted = false; }
  }
}

// ---------- Seilfly ----------
// Når fjellet er ferdig bygget, glir et lite seilfly sakte rundt i kartet. Det er tegnet rundt
// 20 ganger for stort (ellers ville det vært knapt en piksel), og kaster skygge på terrenget.
const G_VERT = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aCol;
layout(location=2) in vec3 aNormal;
uniform mat4 uViewProj, uModel;
out vec3 vCol, vW, vNormal;
void main() {
  vec4 w = uModel * vec4(aPos, 1.0);
  vW = w.xyz;
  vNormal = mat3(uModel) * aNormal;
  vCol = aCol;
  gl_Position = uViewProj * w;
}`;
const G_FRAG = `#version 300 es
precision highp float;
in vec3 vCol, vW, vNormal;
uniform vec3 uSun, uEye;
uniform float uSunshine;
${ATMOSPHERE}
out vec4 outColor;
void main() {
  vec3 view = normalize(uEye - vW);
  vec3 n = normalize(vNormal);
  if (dot(n, view) < 0.0) n = -n;
  vec3 reflected = reflect(-view, n);
  float sky = smoothstep(-0.16, 0.28, reflected.y);
  float gloss = pow(max(dot(reflected, uSun), 0.0), 84.0);
  float rim = pow(1.0 - clamp(dot(n, view), 0.0, 1.0), 3.0);
  vec3 light = vec3(.34,.4,.49) * (.78 + .36*n.y) + vec3(.79,.74,.66)*directTint()*max(dot(n,uSun), 0.0)*uSunshine;
  gloss *= uSunshine;
  vec3 color = vCol * light + .38*gloss;
  if (vCol.r < .03) {
    vec3 environment = mix(vec3(.04,.08,.06), vec3(.45,.68,.92), sky);
    color = vCol + environment * (.24 + .62*rim) + gloss;
  }
  outColor = vec4(pow(color, vec3(1.0 / 2.2)), 1.0);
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
const LIGHTS = [[[-0.512, 0.068, 0.020], [1.0, 0.10, 0.08]], [[0.512, 0.068, 0.020], [0.10, 1.0, 0.30]]];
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
  glider.U = { light: gl.getUniformLocation(glider.prog, 'uLight'), sunshine: gl.getUniformLocation(glider.prog, 'uSunshine'),
    vp: gl.getUniformLocation(glider.prog, 'uViewProj'), model: gl.getUniformLocation(glider.prog, 'uModel'), sun: gl.getUniformLocation(glider.prog, 'uSun'), eye: gl.getUniformLocation(glider.prog, 'uEye') };
  // Modell i enheter av vingespennet. Alle profilene har samme lokale
  // koordinatsystem: nesen peker langs -Z, høyre vinge langs +X.
  const white = [0.9, 0.93, 0.97], red = [0.78, 0.016, 0.021];
  const glass = [0.018, 0.05, 0.078], seam = [0.35, 0.4, 0.44];
  const tris = [];
  // Lag et skall av lukkede tverrsnitt. Bruk nabopunkter på begge sider
  // for jevne normaler, også der en ring møtes og fargen skifter.
  function shell(rows, sides, point, paint) {
    const grid = Array.from({ length: rows + 1 }, (_, i) =>
      Array.from({ length: sides }, (_, j) => point(i / rows, j * 2 * Math.PI / sides)));
    const diff = (a, b) => a.map((v, k) => v - b[k]);
    const normals = grid.map((row, i) => row.map((_, j) => {
      const [x,y,z] = diff(row[(j+1) % sides], row[(j+sides-1) % sides]);
      const [a,b,d] = diff((grid[i+1] || row)[j], (grid[i-1] || row)[j]);
      const n = [y*d-z*b, z*a-x*d, x*b-y*a];
      return n.map(v => v / (Math.hypot(...n) || 1));
    }));
    const vertex = (i, j, color) => tris.push(...grid[i][j], ...color, ...normals[i][j]);
    for (let i = 0; i < rows; i++) for (let j = 0; j < sides; j++) {
      const k = (j + 1) % sides;
      const color = paint((i + .5) / rows, (j + .5) * 2 * Math.PI / sides, grid[i][j]);
      vertex(i,j,color); vertex(i,k,color); vertex(i+1,j,color);
      vertex(i,k,color); vertex(i+1,k,color); vertex(i+1,j,color);
    }
  }
  // Kubisk profil: lengdeposisjon, halv bredde, halv høyde, senterhøyde.
  const body = [
    [-.169,.0001,.0001,-.007], [-.166,.007,.008,-.007], [-.157,.013,.014,-.006],
    [-.14,.017,.02,-.004], [-.112,.020,.026,-.001], [-.078,.021,.03,.001],
    [-.041,.021,.031,.002], [-.013,.020,.029,.003], [.019,.018,.024,.004],
    [.053,.014,.018,.005], [.094,.009,.011,.006], [.15,.006,.007,.008],
    [.229,.0048,.0055,.01], [.281,.004,.0048,.011], [.291,.0001,.0001,.012]
  ];
  function profile(t) {
    const p = t * (body.length - 1), i = Math.min(body.length - 2, Math.floor(p)), k = p - i;
    return body[i].map((b, j) => {
      const a = (body[i-1] || body[i])[j], c = body[i+1][j], d = (body[i+2] || body[i+1])[j];
      return b + .5*k*(c-a + k*(2*a-5*b+4*c-d + k*(3*(b-c)+d-a)));
    });
  }
  shell(98, 56, (t, a) => {
    const [z, w, h, y] = profile(t);
    return [w * Math.cos(a), y + h * Math.sin(a), z];
  }, (t, a, point) => {
    const z = point[2], up = Math.sin(a);
    if (up > .11 && z > -.148 + .012 * up && z < .009 - .019 * up && Math.abs(z + .076) > .003) return glass;
    return z < .10 && up < -.10 && up > -.22 ? red : white;
  });

  // Symmetrisk vingeprofil med butt nese og tynn bakkant.
  function foil(a) {
    const x = (1 - Math.cos(a)) / 2;
    return [x, Math.sin(a) * (.085 - .066 * x)];
  }
  for (const side of [-1, 1]) {
    shell(48, 28, (t, a) => {
      const [x, thick] = foil(a), tip = Math.max(0, (t - .94) / .06);
      const chord = .068 - .027*t - .02*t*t - .014*tip;
      return [side * (.01 + .51*t - .008*tip*tip),
        .009 + .012*t + .02*t*t + .028*tip*tip + chord*thick,
        -.03 + .034*t + .013*tip + chord*x];
    }, (t, a) => t > .96 ? red : t > .25 && Math.abs(Math.cos(a) + .56) < .055 ? seam : white);
    shell(18, 20, (t, a) => {
      const [x, thick] = foil(a), chord = (.043 - .018*t) * (1 - .96*t**20);
      return [side*.093*t, .082 + chord*thick, .263 + .009*t + chord*(x - .43)];
    }, t => t > .94 ? red : white);
  }
  shell(22, 28, (t, a) => {
    const [x, thick] = foil(a), chord = .041 + .031*(1-t)**2;
    return [chord*thick, .009 + .074*t, .287 - chord*(1-x)];
  }, (t, a) => Math.cos(a) < -.35 ? red : white);
  // Cockpiten innenfra: sidevegger med polstret karm rundt setet, i samme mål som resten av flyet (1 m = 1/18).
  // Veggene begynner like foran piloten og faller mot fronten, så de ikke synes når man ser rett fram:
  // der skal bare instrumentpanelet stå. De kommer inn i bildet når blikket dreies til siden.
  // Tegnes bare fra pilotplassen, sammen med vingene, halen og bakkroppen (fra rad 60 i skroget).
  glider.outside = tris.length / 9; glider.aft = 60 * 56 * 6;
  // Farger som i et virkelig seilfly: blanksvart karm, mørk konsoll under den, lys glassfiber i veggen og blått setetrekk.
  const rim = [.036,.04,.048], edge = [.075,.085,.1], console = [.075,.08,.09], panel = [.4,.42,.45], floor = [.1,.105,.115], cloth = [.085,.12,.2];
  // Halv bredde i meter langs karet: full bredde nesten fra starten, butt ende bak hodet.
  const beam = [[0,0], [.05,.39], [.3,.42], [.82,.42], [.94,.36], [1,0]];
  shell(30, 42, (t, a) => {
    const i = Math.max(1, beam.findIndex(b => b[0] >= t)), [t0, w0] = beam[i-1], [t1, w1] = beam[i];
    const half = (w0 + (w1-w0) * (t-t0) / (t1-t0)) / 18;
    // 21 punkter ned langs innsiden og 21 tilbake langs utsiden, med karmen flat mellom dem.
    const j = Math.round(a * 21 / Math.PI), inner = j <= 20, angle = (inner ? j : j - 21) * Math.PI / 20;
    const front = Math.max(0, 1 - t / .4), sill = .0434 - .011 * front * front;
    const w = inner ? half : half * 1.17, depth = (sill - (inner ? .0129 : .0104)) * Math.min(1, half * 180);
    return [(inner ? -1 : 1) * w * Math.cos(angle), sill - depth * Math.sin(angle), -.071 + .060*t];
  }, (t, a) => {
    const k = Math.floor(a * 21 / Math.PI), down = Math.min(k, 19 - k);
    return k === 20 || k === 41 ? edge : k > 20 || down === 0 ? rim : down < 2 || t < .1 || t > .9 ? console : down < 6 ? panel : t > .5 ? cloth : floor;      // mørkt foran og bak, der karet lukkes
  });
  // Spaker og lommer langs veggene. rod: sylinder mellom to punkter, knob: kule, slab: flat plate mot veggen.
  const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
  const unit = v => v.map(x => x / Math.hypot(...v));
  const rod = (p, q, r, color) => {
    const d = unit(q.map((x, i) => x - p[i])), v = unit(cross(d, Math.abs(d[1]) > .9 ? [1,0,0] : [0,1,0])), u = cross(v, d);
    shell(1, 8, (t, a) => p.map((x, i) => x + (q[i]-x)*t + r*(Math.cos(a)*u[i] + Math.sin(a)*v[i])), () => color);
  };
  const knob = (c, r, color) => shell(6, 10, (t, a) => [c[0] + r*Math.sin(t*Math.PI)*Math.cos(a), c[1] + r*Math.sin(t*Math.PI)*Math.sin(a), c[2] - r*Math.cos(t*Math.PI)], () => color);
  const slab = (c, h, color) => shell(1, 4, (t, a) => [c[0] + h[0]*Math.sign(Math.cos(a + .785)), c[1] + h[1]*Math.sign(Math.sin(a + .785)), c[2] + h[2]*(2*t-1)], () => color);
  const metal = [.5,.52,.55], black = [.04,.042,.048], blue = [.04,.17,.72], green = [.07,.5,.16], yellow = [.86,.68,.05], pocket = [.06,.065,.078];
  // Venstre: luftbrems (blått håndtak på stang), trim (grønn), utløser for slepetau (gul) og kartlomme.
  rod([-.0218,.0385,-.062], [-.0218,.0385,-.030], .00045, metal);
  rod([-.0213,.0388,-.052], [-.0213,.0388,-.046], .0007, blue); knob([-.0213,.0388,-.052], .0007, blue); knob([-.0213,.0388,-.046], .0007, blue);
  rod([-.0222,.0345,-.040], [-.0208,.0345,-.040], .0004, metal); knob([-.0206,.0345,-.040], .0008, green);
  rod([-.0205,.026,-.060], [-.0195,.031,-.058], .0004, metal); knob([-.0195,.031,-.058], .0008, yellow);
  slab([-.0208,.031,-.028], [.0004,.004,.007], pocket);
  // Høyre: rødt håndtak for å åpne hetta, spak for understellet med svart kule, og en lomme.
  rod([.0218,.0392,-.058], [.0218,.0392,-.050], .0006, red); knob([.0218,.0392,-.058], .0006, red); knob([.0218,.0392,-.050], .0006, red);
  rod([.0216,.034,-.056], [.0216,.034,-.036], .0004, metal);
  rod([.0216,.034,-.044], [.0207,.0348,-.044], .0004, metal); knob([.0206,.0349,-.044], .0008, black);
  slab([.0208,.030,-.030], [.0004,.0045,.008], pocket);
  // Stikka midt foran setet.
  rod([0,.014,-.060], [0,.031,-.058], .0006, black); rod([0,.031,-.058], [0,.037,-.0575], .0011, black); knob([0,.037,-.0575], .0011, black);
  glider.lprog = gl.createProgram();
  gl.attachShader(glider.lprog, shader(gl.VERTEX_SHADER, L_VERT));
  gl.attachShader(glider.lprog, shader(gl.FRAGMENT_SHADER, L_FRAG));
  gl.linkProgram(glider.lprog);
  if (!gl.getProgramParameter(glider.lprog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(glider.lprog));
  glider.LU = Object.fromEntries(['uViewProj', 'uModel', 'uPos', 'uSize', 'uCol', 'uGlow'].map(n => [n, gl.getUniformLocation(glider.lprog, n)]));
  glider.count = tris.length / 9;
  glider.vao = gl.createVertexArray();
  gl.bindVertexArray(glider.vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(tris), gl.STATIC_DRAW);
  for (let i = 0; i < 3; i++) {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 36, i * 12);
  }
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
// Demp direkte sol i både cockpit og følgekamera når flyet passerer bak en rygg.
function sunlightAt(p) {
  let clearance = 1;
  for (let d = .015; d < 9; d += .015) {
    const ground = groundSmooth(p[0]+SUN[0]*d, p[2]+SUN[2]*d);
    if (ground < 0) break;
    clearance = Math.min(clearance, (p[1] + SUN[1]*d - ground*.001) / d);
    if (clearance < -.018) return 0;
  }
  return ss(-.018, .018, clearance);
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
  // Legg seg inn i svingen. Krengningen flater mykt ut mot 0,6 i stedet for å stanse brått der: med en hard
  // grense sto flyet låst i halve runden, og rykket til hver gang det gikk inn i eller ut av låsen.
  const bank = 0.6 * Math.tanh(curve * 1.4 / 0.6);
  let u = [u0[0] + r0[0] * bank, u0[1] + r0[1] * bank, u0[2] + r0[2] * bank]; const ul = Math.hypot(...u); u = u.map(v => v / ul);
  const r = [f[1] * u[2] - f[2] * u[1], f[2] * u[0] - f[0] * u[2], f[0] * u[1] - f[1] * u[0]];
  const s = (capturing ? captureRide : riding) ? 0.018 : G_SPAN * ss(0, 1.4, glider.t);                                                         // vokser fram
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
  // En runde er komprimert i tid. Instrumentene bruker simulert flytid.
  const rate = 5, seconds = 2 * e * G_LAP * rate;
  const speed = Math.hypot(q1[0] - q0[0], q1[2] - q0[2]) * 3600 / seconds;
  const climb = (q1[1] - q0[1]) * 1000 / seconds;
  return { model, shadow, p, f, u, r, speed, climb, rate };
}

// ---------- Sitt på i seilflyet ----------
const SKY = [0.66, 0.76, 0.84];
const ride = { yaw: 0, pitch: -0.08, distance: 1 };
let riding = false;
const rideBtn = document.getElementById('sitt');
const panel = document.getElementById('cockpit');
const views = document.getElementById('views');
function setRiding(mode) {
  riding = mode;
  if (mode && drawSky) loadRegion(season);
  ride.yaw = 0; ride.distance = 1;
  ride.pitch = mode === 'follow' ? -0.09 : -0.08;
  panel.hidden = mode !== 'pilot';
  views.hidden = !mode;
  if (seasons) document.querySelector(mode ? '#flight-tools' : '.name').append(seasons);
  document.documentElement.classList.toggle('flyr', !!mode);
  if (!mode && window.flightAudio) window.flightAudio.stop();
  rideBtn.setAttribute('aria-pressed', !!mode);
  for (const id of ['pilot', 'follow']) document.getElementById(id).setAttribute('aria-pressed', mode === id);
  (mode ? document.getElementById(mode) : rideBtn).focus({ preventScroll: true });
}
if (rideBtn && FJELL.ride && glider.ok && !reduced) {
  rideBtn.addEventListener('click', () => {
    t = T_END; setPlaying(false); syncUI();
    setRiding('pilot');
  });
  for (const id of ['pilot', 'follow']) document.getElementById(id).onclick = () => setRiding(id);
  document.getElementById('leave').onclick = () => setRiding(false);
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
// Når modellen er ferdig bygget, ryddes tidslinja bort: bare fjellet, seilflyet og noen få knapper står igjen.
// «Bygg opp på nytt» henter den tilbake.
function setPlaying(p) {
  playing = p; playBtn.innerHTML = p ? ICON.pause : ICON.play;
  document.documentElement.classList.toggle('ferdig', !p && t >= T_END);
  playBtn.setAttribute('aria-label', p ? 'Pause' : (t >= T_END ? (EN ? 'Play from the start' : 'Spill av fra start') : (EN ? 'Play' : 'Spill av')));
}
playBtn.addEventListener('click', () => { if (!playing && t >= T_END) t = 0; setPlaying(!playing); syncUI(); });
scrub.addEventListener('input', () => { t = scrub.value / 1000 * T_END; setPlaying(false); syncUI(); });
document.getElementById('igjen').addEventListener('click', () => { playBtn.click(); playBtn.focus({ preventScroll: true }); });

// Skjermsparer: etter noen sekunder uten bevegelse tones knapper og tekst bort, og kommer tilbake når man rører noe.
let idleTimer = 0;
function awake() {
  document.documentElement.classList.remove('rolig');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    const busy = document.activeElement && document.activeElement.matches('select, input');
    if (document.documentElement.classList.contains('ferdig') && !busy) document.documentElement.classList.add('rolig');
    else awake();
  }, 5000);
}
for (const type of ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart']) addEventListener(type, awake, { passive: true });
awake();

// Hent bare valgt årstid. Første gang bygges terrenget opp til sommerbildet.
const seasons = document.getElementById('seasons');
let season = 0, loadingSeason = false;
if (seasons) {
  const controls = [...seasons.querySelectorAll('button')];
  // Kildelinja for satellittbildet står sist i bunnteksten på kartet, og under årstidsvalget i flyet.
  const note = { set textContent(text) {
    document.getElementById('sat-note').textContent = text;
    for (const el of document.querySelectorAll('.credit .sat')) el.textContent = text ? ' · ' + text : '';
  } };
  const maps = new Map();
  const preference = 'fjell-season';
  let request = 0;
  function clearLink() {
    if (['#summer', '#winter', '#ferdig'].includes(location.hash)) {
      history.replaceState(history.state, '', location.pathname + location.search);
    }
  }
  async function showSeason(button, { skipIntro = true, remember = true } = {}) {
    const token = ++request;
    const { season: key, src, date } = button.dataset;
    const index = key === 'winter' ? 2 : 1;
    controls.forEach(b => b.setAttribute('aria-pressed', b === button));
    if (remember) {
      try { localStorage.setItem(preference, key); } catch { /* Kun denne siden. */ }
    }
    if (skipIntro) { t = T_END; setPlaying(false); syncUI(); }
    loadingSeason = true;
    note.textContent = EN ? 'Loading Sentinel-2…' : 'Henter Sentinel-2 …';
    try {
      if (!maps.has(index)) maps.set(index, loadTexture(src, 4 + index, gl.LINEAR, true));
      await maps.get(index);
      if (token !== request) return;
      const label = new Date(date).toLocaleDateString(EN ? 'en-GB' : 'nb-NO',
        { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
      season = index;
      if (riding || captureRide) loadRegion(season);
      note.textContent = 'Sentinel-2 · ' + label;      // hele kildeteksten fra Copernicus står i sources.txt, lenket som «Kilder»
    } catch {
      maps.delete(index);
      if (request !== token) return;
      season = 0;
      note.textContent = EN ? 'Satellite image unavailable. Try again.' : 'Satellittbildet er utilgjengelig. Prøv igjen.';
    } finally {
      if (request === token) loadingSeason = false;
    }
  }
  controls.forEach(button => button.addEventListener('click', () => {
    clearLink();
    showSeason(button);
  }));
  // Behold årstiden når tidslinjen spilles av på nytt.
  const reset = () => clearLink();
  stepsEl.addEventListener('click',reset);
  scrub.addEventListener('input',reset);
  playBtn.addEventListener('click',reset);
  const restoreSeason = () => {
    const linked = controls.find(b => b.dataset.season === location.hash.slice(1));
    let key;
    try { key = localStorage.getItem(preference); } catch { /* Bruk sommer. */ }
    const saved = controls.find(b => b.dataset.season === key);
    showSeason(linked || saved || controls[0], {
      skipIntro: !!linked || location.hash === '#ferdig',     // et lagret årstidsvalg skal ikke hoppe over byggingen; bare en lenke rett til resultatet gjør det
      remember: !!linked,
    });
  };
  addEventListener('hashchange', restoreSeason);
  restoreSeason();
}

// Én finger (eller mus) roterer, to fingre zoomer ved å knipe.
const zoom = f => {
  if (riding === 'follow') ride.distance = Math.min(2.2, Math.max(0.5, ride.distance * f));
  else if (!riding) cam.dist = Math.min(1.8, Math.max(0.25, cam.dist * f));
};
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
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(type, endDrag);   // mister vi pekeren uten «opp», skal ikke fjellet bli stående
for (const g of ['gesturestart', 'gesturechange']) canvas.addEventListener(g, e => e.preventDefault());   // Safari: ikke zoom hele siden
canvas.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(e.deltaY * 0.0012)); }, { passive: false });

setPlaying(playing); syncUI();

const ver = FJELL.v ? '?v=' + FJELL.v : '';   // sjekksum fra build.py, så Cloudflare aldri gir gamle teksturer
Promise.all([loadTexture('terrain.png' + ver, 0, gl.LINEAR), loadTexture('mask.png' + ver, 1, gl.LINEAR)]).then(([size]) => {
  everyProgram(U => {
    gl.uniform1i(U.uTerrain, 0); gl.uniform1i(U.uMask, 1); gl.uniform1i(U.uShade, 9);
    gl.uniform2f(U.uTexSize, size[0], size[1]); shade.size = [size[0], size[1]];
    gl.uniform2f(U.uExtent, EXTENT[0], EXTENT[1]);
    gl.uniform3fv(U.uMapSun, mapSun);
    gl.uniform1f(U.uPeak, FJELL.peak); gl.uniform1f(U.uLow, FJELL.low || 0);
    gl.uniform1f(U.uTree, FJELL.treeline); gl.uniform1f(U.uSnowLine, FJELL.snowline);
  });
  try { initGlider(size[2]); gl.useProgram(prog); gl.bindVertexArray(terrainVAO); } catch (err) { console.warn('Seilflyet ble ikke med:', err); glider.ok = false; }
  rideBtn.hidden = !(FJELL.ride && glider.ok && glider.path && !reduced);
  document.getElementById('sound').hidden = rideBtn.hidden;
  statusEl.hidden = true; ready = true;
}).catch(err => { console.error(err); fail(EN ? 'The terrain data could not be loaded. Open the page through a web server, not directly from a file.' : 'Terrengdataene lot seg ikke laste. Åpne siden via en webserver, ikke direkte fra fil.'); });
requestAnimationFrame(frame);

// Opptak (tools/record.mjs): tegner ett bestemt tidspunkt og returnerer bildet.
window.fjellOpptak = {
  get klar() { return ready && !loadingSeason; },
  get aarstid() { return ['uten satellitt', 'summer', 'winter'][season]; },
  lengde: T_END,
  // Vent til også et eventuelt reserveforsøk er avsluttet. Ved eksplisitt
  // årstid krever opptaksverktøyet i tillegg at riktig panorama er klart.
  get horisont() { return !!drawSky && !horizonLoading && !regionLoading.has(season); },
  get panorama() { return FJELL.panorama ? wideReady && regionReady.has(season) : !FJELL.horizon || horizonReady; },
  get fly() { const g = captureFlight; return g ? { speed: g.speed, climb: g.climb, bank: g.r[1] } : null; },
  // inne: sett fra seilflyet. true eller 'pilot' = cockpit med instrumenter, 'follow' = følgekamera. blikk: se til siden (rad)
  bilde(tid, drift, dist = 1.25, flytid = null, ned = 0, inne = false, blikk = 0) {
    capturing = true; cam.dist = dist; t = Math.min(T_END, Math.max(0, tid)); cam.drift = drift;
    captureRide = inne === true ? 'pilot' : inne;
    glider.t = flytid ?? Math.max(0, tid - T_END); captureShift = captureRide ? 0 : ned;
    ride.yaw = blikk; ride.distance = 1; ride.pitch = captureRide === 'follow' ? -0.09 : -0.08;
    draw();
    if (captureRide !== 'pilot' || !captureFlight) return canvas.toDataURL('image/jpeg', 0.97);
    // Cockpiten tegnes på et eget lerret over terrenget: legg de to sammen
    captureCanvas ??= document.createElement('canvas');
    captureCanvas.width = canvas.width; captureCanvas.height = canvas.height;
    const c = captureCanvas.getContext('2d');
    c.drawImage(canvas, 0, 0); c.drawImage(panel, 0, 0, canvas.width, canvas.height);
    return captureCanvas.toDataURL('image/jpeg', 0.97);
  },
};
})();
