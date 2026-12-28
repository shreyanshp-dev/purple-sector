// The circuit's world: sky, sun, shadows, haze, tarmac, scenery. Everything is generated in code.
import * as THREE from 'three';
import { bake, surfaceTextures, foliageAtlas, adAtlas, boardAtlas, peopleAtlas, numberAtlas, fenceTexture, rng, NOISE } from './textures.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), lerp = (a, b, t) => a + (b - a) * t, sstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const V3 = THREE.Vector3, C3 = THREE.Color, f3 = v => `vec3(${v.map(n => n.toFixed(5)).join(',')})`;

const Q = {
  low: { tyres: .5, tufts: 0, tuftR: 20, blades: 3, near: 0, s0: 1024, s1: 1024, s2: 2048, soft: 0, crowd: .45, trees: .6, sky: 2048 },
  medium: { tyres: 1, tufts: 20000, tuftR: 21, blades: 8, near: 45, s0: 2048, s1: 1024, s2: 4096, soft: 1, crowd: .8, trees: 1, sky: 4096 },
  high: { tyres: 1.6, tufts: 46000, tuftR: 26, blades: 8, near: 80, s0: 2048, s1: 2048, s2: 4096, soft: 1, crowd: 1, trees: 1, sky: 4096 },
};
// Low golden-hour sun. It sits ahead and left on the pit straight, so shadows rake across the road.
const SUN = new V3(.74, .315, -.6).normalize(), SUN_COL = [1, .72, .43], SUN_I = 19;

/* ---------- Sky: single scattering plus raymarched clouds, baked once ---------- */
const SKY_GLSL = /* glsl */`
uniform vec3 uSun; uniform float uSteps;
const float PI2 = 6.2831853, RP = 6360e3, RA = 6440e3;
const vec3 BR = vec3(5.8e-6, 13.5e-6, 33.1e-6), BO = vec3(.65e-6, 1.88e-6, .085e-6); const float BM = 5.5e-6;
float shell(vec3 o, vec3 d, float r){ float b = dot(o, d), c = dot(o, o) - r * r, h = b * b - c; return h < 0. ? -1. : -b + sqrt(h); }
vec3 od(vec3 p, vec3 d){ float L = shell(p, d, RA) / 6.; vec3 s = vec3(0.); for (int i = 0; i < 6; i++) { float h = max(0., length(p + d * L * (float(i) + .5)) - RP); s += vec3(exp(-h / 8e3), exp(-h / 1.3e3), max(0., 1. - abs(h - 25e3) / 15e3)) * L; } return s; }
vec3 trans(vec3 s){ return exp(-(BR * s.x + BM * 1.1 * s.y + BO * s.z)); }
vec3 atmosphere(vec3 d){ vec3 o = vec3(0., RP + 60., 0.); float L = shell(o, d, RA), t0 = 0.; vec3 acc = vec3(0.), sR = vec3(0.), sM = vec3(0.); float mu = dot(d, uSun);
  for (int i = 0; i < 28; i++) { float t1 = L * pow(float(i + 1) / 28., 2.), dt = t1 - t0; vec3 p = o + d * (t0 + dt * .5); t0 = t1; float h = length(p) - RP; vec3 den = vec3(exp(-h / 8e3), exp(-h / 1.3e3), max(0., 1. - abs(h - 25e3) / 15e3)) * dt; acc += den;
    vec3 T = trans(acc + od(p, uSun)), amb = trans(acc) * vec3(.22, .3, .42) * .09; sR += den.x * (T + amb); sM += den.y * (T + amb); }
  float g = .78, pr = .0597 * (1. + mu * mu), pm = .1194 * ((1. - g * g) * (1. + mu * mu)) / ((2. + g * g) * pow(1. + g * g - 2. * g * mu, 1.5));
  return 17. * (sR * BR * pr * 1.25 + sM * BM * min(pm, 2.2)); }
float n3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); float z = i.z * 37.; vec2 a = i.xy + z, b = a + 37.;
  return mix(mix(mix(h21(a), h21(a + vec2(1, 0)), f.x), mix(h21(a + vec2(0, 1)), h21(a + vec2(1, 1)), f.x), f.y), mix(mix(h21(b), h21(b + vec2(1, 0)), f.x), mix(h21(b + vec2(0, 1)), h21(b + vec2(1, 1)), f.x), f.y), f.z); }
const float C0 = 1500., C1 = 2700.;
float cloud(vec3 p, int oct){ float h = (length(p) - RP - C0) / (C1 - C0); if (h < 0. || h > 1.) return 0.; vec3 q = vec3(p.x, p.y - RP, p.z) / 2300. + 41.; float cov = n3(vec3(q.xz * .32, 3.)) * .6 + n3(vec3(q.xz * .9, 9.)) * .4;
  float n = 0., a = .5; for (int i = 0; i < 6; i++) { if (i >= oct) break; n += a * n3(q); q = q * 2.13 + 7.1; a *= .5; }
  float prof = smoothstep(0., .12, h) * smoothstep(1., .25, h); return clamp((n + cov * .55 - .74 - h * .1) * prof * 5., 0., 1.); }
`;
const SKY_BAKE = SKY_GLSL + /* glsl */`
void main(){ float az = vUv.x * PI2, el = vUv.y * vUv.y * PI2 * .25; vec3 d = vec3(cos(el) * cos(az), sin(el), cos(el) * sin(az));
  vec3 sky = atmosphere(d), o = vec3(0., RP + 60., 0.); float mu = dot(d, uSun);
  vec3 sunC = ${f3(SUN_COL)};
  // thin high streaks
  { float t = shell(o, d, RP + 7500.); vec3 p = o + d * t; vec2 q = p.xz / 9000.; q = mat2(.8, .6, -.6, .8) * q; q.y *= 3.4; float n = 0., a = .5; vec2 r = q + vec2(tn(q, 999.), tn(q + 5., 999.)) * .8; for (int i = 0; i < 6; i++) { n += a * tn(r, 9999.); r = r * 2.2 + 3.; a *= .52; }
    float c = smoothstep(.46, .86, n) * .5 * exp(-t / 90e3); sky = mix(sky, sky * .7 + sunC * (.34 + 1.3 * pow(max(mu, 0.), 6.)) , c); }
  float t0 = shell(o, d, RP + C0), t1 = min(shell(o, d, RP + C1), t0 + 9e3), dt = (t1 - t0) / uSteps, T = 1., wd = 0.; vec3 L = vec3(0.); float j = h21(gl_FragCoord.xy);
  float ph = mix(.55, 2.6, pow(max(mu, 0.), 5.)) + 5. * pow(max(mu, 0.), 40.);
  for (int i = 0; i < 64; i++) { if (float(i) >= uSteps || T < .02) break; float t = t0 + (float(i) + j) * dt; vec3 p = o + d * t; float c = cloud(p, 6);
    if (c > .005) { float ls = 0.; for (int k = 0; k < 5; k++) ls += cloud(p + uSun * (60. + float(k * k) * 75.), 4) * (45. + float(k) * 70.);
      float ex = c * .009, a = exp(-ls * .0085), h = (length(p) - RP - C0) / (C1 - C0); vec3 lit = sunC * 1.75 * ph * (a * .8 + .2 * exp(-ls * .002)) + mix(vec3(.10, .115, .15), vec3(.23, .29, .40), h) * 1.25;
      float s = exp(-ex * dt); L += lit * T * (1. - s); wd += t * T * (1. - s); T *= s; } }
  if (T < .995) { float D = wd / (1. - T), air = exp(-D / 21e3); L = mix(sky * (1. - T), L, air); }
  gl_FragColor = vec4(sky * T + L, 1.); }`;
const SKY_LOOK = 'vec3 skyAt(sampler2D t, vec3 d){ float v = sqrt(max(asin(clamp(d.y, 0., 1.)), 0.) / 1.5707963); return textureLod(t, vec2(fract(atan(d.z, d.x) / 6.2831853), clamp(v, .012, .998)), 0.).rgb; }\n';

/* ---------- Shared shader patches: one sun with three shadow maps, and sun-tinted haze ---------- */
const ORIGINAL = {};
function installChunks(fog) {
  const S = THREE.ShaderChunk; for (const k of ['lights_fragment_begin', 'shadowmap_pars_fragment', 'fog_pars_vertex', 'fog_vertex', 'fog_pars_fragment', 'fog_fragment']) ORIGINAL[k] ??= S[k];
  // The first three directional lights are one sun: light 0 gives the colour, all three give shadow detail at growing range.
  S.shadowmap_pars_fragment = ORIGINAL.shadowmap_pars_fragment + /* glsl */`
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 2
float pvS(sampler2D m, vec2 o, vec2 t, float z){ return step(z, unpackRGBAToDepth(textureLod(m, (o + .5) * t, 0.))); }
float pvMap(sampler2D m, DirectionalLightShadow s, vec3 c){ vec2 p = c.xy * s.shadowMapSize - .5, i = floor(p), f = p - i, t = 1. / s.shadowMapSize; float z = c.z + s.shadowBias;
  float r = 0.; if (s.shadowRadius < .5) r = 9. * mix(mix(pvS(m, i, t, z), pvS(m, i + vec2(1, 0), t, z), f.x), mix(pvS(m, i + vec2(0, 1), t, z), pvS(m, i + 1., t, z), f.x), f.y);
  else for (int y = -1; y <= 2; y++) { float wy = y == -1 ? 1. - f.y : y == 2 ? f.y : 1.; for (int x = -1; x <= 2; x++) { float wx = x == -1 ? 1. - f.x : x == 2 ? f.x : 1.; r += wx * wy * pvS(m, i + vec2(x, y), t, z); } } return r / 9.; }
float pvEdge(vec3 c){ vec2 e = abs(c.xy - .5) * 2.; return c.z > 1. ? 0. : 1. - smoothstep(.88, .985, max(e.x, e.y)); }
// Maps 0 and 1 hold cars and structures. Trees are only in map 2, whose coarse texels give the wide soft edge a tree 40 m away really has.
float pvSun(){ vec3 a = vDirectionalShadowCoord[0].xyz, c = vDirectionalShadowCoord[2].xyz; float u = pvEdge(c), s = 1.;
#ifndef PV_TREE
  float w = pvEdge(a); if (w > 0.) s = pvMap(directionalShadowMap[0], directionalLightShadows[0], a);
  if (w < 1.) { vec3 b = vDirectionalShadowCoord[1].xyz; float v = pvEdge(b); s = mix(v > 0. ? mix(1., pvMap(directionalShadowMap[1], directionalLightShadows[1], b), v) : 1., s, w); }
#endif
  float f = u > 0. && s > .01 ? mix(1., pvMap(directionalShadowMap[2], directionalLightShadows[2], c), u) : 1.; return min(s, f); }
#endif
`;
  const src = ORIGINAL.lights_fragment_begin, a = src.indexOf('#if ( NUM_DIR_LIGHTS > 0 )'), b = src.indexOf('#if ( NUM_RECT_AREA_LIGHTS > 0 )');
  const block = src.slice(a, b);
  S.lights_fragment_begin = src.slice(0, a) + /* glsl */`
#if ( NUM_DIR_LIGHTS > 2 ) && defined( RE_Direct ) && defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 2
	DirectionalLight directionalLight = directionalLights[ 0 ];
	getDirectionalLightInfo( directionalLight, directLight );
	#ifndef PV_SHADE
	#define PV_SHADE 1.
	#endif
	directLight.color *= ( receiveShadow ? pvSun() : 1. ) * ( PV_SHADE );
	RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
#else
${block}
#endif
` + src.slice(b);
  S.fog_pars_vertex = '#ifdef USE_FOG\n varying vec3 vFogRay;\n#endif';
  S.fog_vertex = '#ifdef USE_FOG\n vFogRay = transpose(mat3(viewMatrix)) * mvPosition.xyz;\n#endif';
  S.fog_pars_fragment = /* glsl */`
#ifdef USE_FOG
 varying vec3 vFogRay; uniform vec3 fogColor;
 #ifdef FOG_EXP2
 uniform float fogDensity;
 #else
 uniform float fogNear; uniform float fogFar;
 #endif
 vec4 pvFog(vec3 ray){ float d = length(ray); vec3 r = ray / max(d, .001);
 #ifdef FOG_EXP2
  float k = fogDensity;
 #else
  float k = .0007;
 #endif
  float x = clamp(ray.y / 85., -4., 8.), f = abs(x) < .01 ? 1. : (1. - exp(-x)) / x, amt = 1. - exp(-d * k * f * exp(-(cameraPosition.y + 6.) / 85.));
  float m = dot(normalize(r.xz + 1e-5), ${`vec2(${(SUN.x / Math.hypot(SUN.x, SUN.z)).toFixed(4)},${(SUN.z / Math.hypot(SUN.x, SUN.z)).toFixed(4)})`}), mu = max(dot(r, ${f3(SUN.toArray())}), 0.);
  vec3 c = m > 0. ? mix(${f3(fog.side)}, ${f3(fog.sun)}, m * m) : mix(${f3(fog.side)}, ${f3(fog.away)}, m * m);
  return vec4(c + ${f3(SUN_COL)} * pow(mu, 12.) * .28, amt); }
#endif`;
  S.fog_fragment = '#ifdef USE_FOG\n { vec4 pf = pvFog(vFogRay); gl_FragColor.rgb = mix(gl_FragColor.rgb, pf.rgb, pf.a); }\n#endif';
}
function patch(mat, key, { uniforms = {}, vp = '', fp = '', v = {}, f = {}, spec = false }) {
  if (spec) f = { ...f, lights_fragment_end: '#include <lights_fragment_end>\n reflectedLight.directSpecular *= pvS0; reflectedLight.indirectSpecular *= pvS0;' };
  mat.onBeforeCompile = s => {
    Object.assign(s.uniforms, uniforms);
    for (const k in v) s.vertexShader = s.vertexShader.replace(`#include <${k}>`, v[k]);
    for (const k in f) s.fragmentShader = s.fragmentShader.replace(`#include <${k}>`, f[k]);
    s.vertexShader = vp + '\n' + s.vertexShader; s.fragmentShader = fp + '\n' + s.fragmentShader;
  };
  mat.customProgramCacheKey = () => 'pv-' + key; return mat;
}
const HEIGHT = 'float pvH(vec2 p){ return 7. * sin(p.x / 95.) * cos(p.y / 115.) + 3. * sin((p.x + p.y) / 140.); }\n';
const SURF = /* glsl */`
uniform sampler2D tAsph, tGrass, tGravel, tMacro, tWear, tMap; varying vec3 vW;
vec3 pvN; float pvR, pvS0 = 1.;
vec4 mapAt(vec2 p){ return texture2D(tMap, (p + vec2(720., 460.)) / vec2(1440., 920.)); }
vec3 turfTint(vec2 w, vec4 m1, vec4 m2){ float dry = smoothstep(.42, .72, m1.r * .55 + m2.g * .45); return mix(vec3(.078, .112, .022), vec3(.235, .185, .07), dry * .4) * (.8 + .4 * m2.r); }
vec3 turf(vec2 w, float dist){ float farK = smoothstep(150., 700., dist); vec4 a = texture2D(tGrass, w / 2.2), b = texture2D(tGrass, mat2(.8, .6, -.6, .8) * w / 5.3), m1 = mix(texture2D(tMacro, w / 37.), texture2D(tMacro, mat2(.6, .8, -.8, .6) * w / 190.), farK), m2 = texture2D(tMacro, w / 331.);
  vec4 t = mix(a, b, .45); float l = mix(t.b, .42, smoothstep(60., 240., dist) * .5); pvN = vec3(t.x - .5, 0., t.y - .5) * 1.5 * (1. - smoothstep(20., 160., dist) * .7); pvR = .95; pvS0 = .16;
  vec3 c = turfTint(w, m1, m2) * (.25 + 1.75 * l); c = mix(c, c * vec3(1.5, 1.15, .75), (t.a - .4) * .7); return c * (.72 + .56 * m1.g); }
`;
const VW = { vp: 'varying vec3 vW;', worldpos: '#include <worldpos_vertex>\n vW = worldPosition.xyz;' };
const N_FIX = '#include <normal_fragment_maps>\n normal = normalize(mat3(viewMatrix) * (inverseTransformDirection(normal, viewMatrix) + pvN));';
const R_FIX = 'float roughnessFactor = clamp(pvR, .05, 1.);';

/* ---------- Track-side data ---------- */
function analyse(track) {
  const { N, DS, points: P } = track, ix = i => ((i % N) + N) % N;
  const box = (a, r, n = 2) => { for (; n--;) { const o = new Float32Array(N); let s = 0; for (let j = -r; j <= r; j++) s += a[ix(j)]; for (let i = 0; i < N; i++) { o[i] = s / (2 * r + 1); s += a[ix(i + r + 1)] - a[ix(i - r)]; } a = o; } return a; };
  // Racing line: straighten the path within the road, coarse steps first
  const line = new Float32Array(N), X = i => P[i].x + P[i].rx * line[i], Z = i => P[i].z + P[i].rz * line[i];
  for (const st of [24, 12, 6, 3, 1]) for (let it = 0; it < 220; it++) for (let i = 0; i < N; i++) { const a = ix(i - st), b = ix(i + st), mx = (X(a) + X(b)) / 2 - P[i].x, mz = (Z(a) + Z(b)) / 2 - P[i].z; line[i] = clamp(lerp(line[i], mx * P[i].rx + mz * P[i].rz, .35), -5.4, 5.4); }
  const ln = box(line, 2);
  const v = P.map(p => Math.min(90, Math.sqrt(34 / (Math.abs(p.k) * .8 + 1e-5)))), v0 = v.slice();
  for (let r = 0; r < 2; r++) for (let i = N - 1; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[ix(i + 1)] ** 2 + 2 * 38 * DS));
  let brake = new Float32Array(N); for (let i = 0; i < N; i++) brake[i] = v[i] < v0[i] - .5 && v[i] > v[ix(i + 1)] ? 1 : 0; brake = box(brake, 3);
  const mk = () => new Float32Array(N), kerb = [mk(), mk()], run = [mk(), mk()], grav = [mk(), mk()], tyre = [mk(), mk()], woodsOff = [mk(), mk()], fence = [mk(), mk()], ads = [mk(), mk()], conc = [mk(), mk()];
  for (let i = 0; i < N; i++) { const k = P[i].k; if (Math.abs(k) < .0042) continue; const out = k > 0 ? 1 : 0, inn = 1 - out;   // side 0 = left, 1 = right
    for (let j = -7; j <= 7; j++) kerb[inn][ix(i + j)] = 1; for (let j = -4; j <= 14; j++) kerb[out][ix(i + j)] = 1;
    if (Math.abs(k) > .0062) { for (let j = -12; j <= 16; j++) { run[out][ix(i + j)] = 3.4; grav[out][ix(i + j)] = 8; fence[out][ix(i + j)] = 1; ads[out][ix(i + j)] = 1; } for (let j = -5; j <= 9; j++) tyre[out][ix(i + j)] = 1; } }
  const near = (i, a, b) => { const q = i > N / 2 ? i - N : i; return q >= a && q <= b; };
  for (let i = 0; i < N; i++) { if (near(i, -42, 66)) { run[0][i] = 13; grav[0][i] = 0; conc[0][i] = fence[0][i] = ads[0][i] = 1; } if (near(i, -40, 62)) { conc[1][i] = fence[1][i] = ads[1][i] = 1; grav[1][i] = 0; } if (near(i, -46, 70)) woodsOff[0][i] = 95; if (near(i, -34, 40)) woodsOff[1][i] = 50; }
  for (let i = 525; i < 580; i++) ads[1][i] = 1;
  const stands = [{ i: -28, n: 11, side: 1, big: 1 }, { i: 214, n: 4, side: 1 }, { i: 452, n: 4, side: 1 }, { i: 1084, n: 4, side: 1 }];
  for (const s of stands.slice(1)) for (let j = -4; j < 34; j++) woodsOff[s.side][ix(s.i + j)] = 52;
  const sm = (p, r) => p.map(a => box(a, r));
  return { ix, line: ln, brake, kerb: sm(kerb, 1), run: sm(run, 4), grav: sm(grav, 5), tyre, woodsOff, fence, ads, conc, stands, v };
}

export function createWorld({ scene, renderer, track, quality = 'medium' }) {
  let q = Q[quality] || Q.medium;
  const { N, DS, LEN, HALF, KERB, WALL, points: P, height } = track, A = analyse(track), ix = A.ix, R = rng(77);
  const group = new THREE.Group(); group.name = 'world'; scene.add(group);
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;

  /* sky, fog, environment */
  const skyU = { uSun: { value: SUN }, uSteps: { value: quality === 'low' ? 26 : 48 } };
  const skyTex = bake(renderer, q.sky, q.sky / 4, SKY_BAKE, { type: THREE.HalfFloatType, mips: false, uniforms: skyU, wrapT: THREE.ClampToEdgeWrapping });
  const probe = bake(renderer, 32, 1, SKY_LOOK + 'uniform sampler2D t; void main(){ float a = vUv.x * 6.2831853; vec3 c = vec3(0.); for (int i = 0; i < 8; i++) { float e = .015 + float(i) * .012, b = a + (float(i) - 4.) * .03; c += skyAt(t, normalize(vec3(cos(b), e, sin(b)))); } gl_FragColor = vec4(c / 8., 1.); }', { type: THREE.FloatType, mips: false, uniforms: { t: { value: skyTex } } });
  const px = new Float32Array(128); renderer.readRenderTargetPixels(probe.userData.target, 0, 0, 32, 1, px); probe.userData.target.dispose();
  const horizon = a => { const i = (Math.floor(((a / 6.2831853) % 1 + 1) % 1 * 32) % 32) * 4; return [px[i], px[i + 1], px[i + 2]]; };
  const sa = Math.atan2(SUN.z, SUN.x), mixc = (a, b) => a.map((v, i) => (v + b[i]) / 2);
  const fog = { sun: horizon(sa), away: horizon(sa + Math.PI), side: mixc(horizon(sa + 1.57), horizon(sa - 1.57)) };
  installChunks(fog);
  scene.fog = new THREE.FogExp2(new C3().fromArray(fog.side), .00078);

  const uDrift = { value: 0 }; // clouds slide slowly round the sky, but not across the sun's own glow
  const domeG = new THREE.SphereGeometry(1, 48, 24), dome = new THREE.Mesh(domeG, new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, toneMapped: false, uniforms: { t: { value: skyTex }, uSun: { value: SUN }, uDrift },
    vertexShader: 'varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.); gl_Position = p.xyww; gl_Position.z *= .999999; }',
    fragmentShader: SKY_LOOK + `varying vec3 vD; uniform sampler2D t; uniform vec3 uSun; uniform float uDrift; void main(){ vec3 d = normalize(vD); float m = dot(d, uSun), da = uDrift * smoothstep(.02, .7, 1. - m), ca = cos(da), sb = sin(da); vec3 c = skyAt(t, vec3(d.x * ca - d.z * sb, d.y, d.x * sb + d.z * ca)); c += ${f3(SUN_COL)} * (smoothstep(.99988, .99994, m) * 160. + pow(max(m, 0.), 900.) * 5. + pow(max(m, 0.), 90.) * .55); gl_FragColor = vec4(min(c, vec3(160.)), 1.); }`,
  }));
  dome.frustumCulled = false; dome.renderOrder = 50; group.add(dome);

  // Environment for reflections and fill light: opaque dome only, with a dark treeline and sunlit ground below the horizon.
  const envScene = new THREE.Scene(), envMat = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, toneMapped: false, uniforms: { t: { value: skyTex }, uSun: { value: SUN } },
    vertexShader: 'varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: NOISE + SKY_LOOK + `varying vec3 vD; uniform sampler2D t; uniform vec3 uSun; void main(){ vec3 d = normalize(vD); float a = atan(d.z, d.x); vec3 c = skyAt(t, d); c = mix(c, vec3(dot(c, vec3(.3, .55, .15))) * vec3(1.07, 1., .94), .62); c += ${f3(SUN_COL)} * pow(max(dot(d, uSun), 0.), 60.) * 1.6;
      float tr = .05 + .07 * tn(vec2(a * 9. + 40., 1.), 999.) + .035 * tn(vec2(a * 40. + 200., 3.), 999.); float away = .5 - .5 * dot(normalize(d.xz + 1e-4), normalize(uSun.xz));
      vec3 wood = mix(vec3(.05, .045, .02), vec3(.17, .125, .04), away) + ${f3(fog.side)} * .13; vec3 gr = mix(vec3(.135, .115, .09), vec3(.15, .14, .07), smoothstep(-.5, -.1, d.y));
      c = mix(c, wood, 1. - smoothstep(tr - .008, tr + .008, d.y)); c = mix(c, gr, 1. - smoothstep(-.05, .0, d.y)); gl_FragColor = vec4(c, 1.); }` }), envDome = new THREE.Mesh(domeG, envMat);
  envDome.scale.setScalar(20); envScene.add(envDome);
  const pm = new THREE.PMREMGenerator(renderer), envMap = pm.fromScene(envScene, 0, .1, 100).texture; pm.dispose();
  scene.environment = envMap; scene.environmentIntensity = 1.6; scene.background = null;

  /* sun: three nested shadow maps */
  const suns = [0, 1, 2].map(i => { const l = new THREE.DirectionalLight(new C3(...SUN_COL), i ? 0 : SUN_I); l.castShadow = true; l.shadow.bias = [-.00006, -.0002, -.0004][i]; l.shadow.normalBias = [.018, .09, .3][i]; group.add(l, l.target); return l; });
  const HALFBOX = [22, 105, 0], shadowSetup = () => suns.forEach((l, i) => { const s = l.shadow; s.mapSize.setScalar([q.s0, q.s1, q.s2][i]); s.radius = q.soft; s.map?.dispose(); s.map = null; const c = s.camera, h = HALFBOX[i]; if (i < 2) Object.assign(c, { left: -h, right: h, top: h, bottom: -h, near: 1, far: 620 }); else Object.assign(c, { left: -720, right: 720, top: 330, bottom: -330, near: 1, far: 2400 }); c.updateProjectionMatrix(); });
  shadowSetup();
  group.add(new THREE.HemisphereLight(new C3(1, .84, .66), new C3(.5, .42, .3), 1.1)); // warm light bounced off haze, stands and ground, so shade is not cold
  suns[2].target.position.set(10, 0, -12); suns[2].position.copy(suns[2].target.position).addScaledVector(SUN, 1200); suns[2].shadow.autoUpdate = false;
  const sx = new V3().crossVectors(new V3(0, 1, 0), SUN).normalize(), sy = new V3().crossVectors(SUN, sx);
  const aim = (l, x, y, z, half, size) => { const c = new V3(x, y, z), t = 2 * half / size, a = Math.round(c.dot(sx) / t) * t, b = Math.round(c.dot(sy) / t) * t, d = c.dot(SUN); l.target.position.set(0, 0, 0).addScaledVector(sx, a).addScaledVector(sy, b).addScaledVector(SUN, d); l.position.copy(l.target.position).addScaledVector(SUN, 380); l.target.updateMatrixWorld(); l.updateMatrixWorld(); };

  /* textures and the ground map: R distance to the centre line, G how grassy, B wood floor */
  const tex = surfaceTextures(renderer, quality), MW = 1440, MH = 920, dist = new Float32Array(MW * MH).fill(120), turfA = new Uint8Array(MW * MH).fill(255), sideAt = new Int16Array(MW * MH).fill(-1);
  for (let i = 0; i < N * 6; i++) { const s = i * DS / 6; for (let d = -118; d <= 118; d += .7) { const p = track.place(s, d), x = Math.round(p.x + 720), z = Math.round(p.z + 460), a = Math.abs(d); if (x < 0 || z < 0 || x >= MW || z >= MH) continue; const o = z * MW + x; if (a < dist[o]) { dist[o] = a; const j = ix(Math.round(s / DS)), sd = d > 0 ? 1 : 0, run = HALF + KERB + A.run[sd][j]; sideAt[o] = j * 2 + sd; turfA[o] = a < run + .3 || (A.grav[sd][j] > .4 && a > run && a < run + A.grav[sd][j] + .4) || (A.conc[sd][j] && sd === 0 && a > WALL) ? 0 : 255; } } }
  for (let pass = 0; pass < 2; pass++) for (let o = MW + 1; o < MW * MH - MW - 1; o++) { if (dist[o] < 119.5) continue; let b = -1, m = 112; for (const k of [1, -1, MW, -MW, MW + 1, MW - 1, 1 - MW, -1 - MW]) if (dist[o + k] < m) { m = dist[o + k]; b = o + k; } if (b >= 0) { dist[o] = m; turfA[o] = turfA[b]; sideAt[o] = sideAt[b]; } }
  const mapData = new Uint8Array(MW * MH * 4); for (let o = 0; o < MW * MH; o++) { mapData[o * 4] = Math.min(255, dist[o] * 2.125); mapData[o * 4 + 1] = turfA[o]; mapData[o * 4 + 2] = 255 * sstep(24, 40, dist[o]); mapData[o * 4 + 3] = 255; }
  const tMap = new THREE.DataTexture(mapData, MW, MH); tMap.minFilter = tMap.magFilter = THREE.LinearFilter; tMap.needsUpdate = true;
  const distAt = (x, z) => { const a = Math.round(x + 720), b = Math.round(z + 460); return a < 0 || b < 0 || a >= MW || b >= MH ? 120 : dist[b * MW + a]; };
  const U = { tAsph: { value: tex.asphalt }, tGrass: { value: tex.grass }, tGravel: { value: tex.gravel }, tMacro: { value: tex.macro }, tWear: { value: tex.wear }, tMap: { value: tMap }, uTime: { value: 0 } };

  /* smooth track frame between points */
  const cr = (a, b, c, d, t) => .5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
  const frame = u => { const i = Math.floor(u), t = u - i, a = P[ix(i - 1)], b = P[ix(i)], c = P[ix(i + 1)], d = P[ix(i + 2)]; let tx = lerp(b.tx, c.tx, t), tz = lerp(b.tz, c.tz, t); const l = Math.hypot(tx, tz); tx /= l; tz /= l; return { x: cr(a.x, b.x, c.x, d.x, t), z: cr(a.z, b.z, c.z, d.z, t), tx, tz, rx: -tz, rz: tx, s: u * DS }; };
  const val = (a, u) => { const i = Math.floor(u), t = u - i; return lerp(a[ix(i)], a[ix(i + 1)], t); };
  const nrm = (x, z) => { const e = .5, a = (height(x + e, z) - height(x - e, z)), b = (height(x, z + e) - height(x, z - e)), l = Math.hypot(a, 1, b); return [-a / l, 1 / l, -b / l]; };
  const std = (o = {}) => new THREE.MeshStandardMaterial({ roughness: .8, metalness: 0, ...o });
  const CH = 36, chunks = []; for (let i = 0; i < N; i += CH) chunks.push([i, Math.min(N, i + CH)]);
  const add = (g, m, { cast = false, recv = true, order = 0 } = {}) => { g.computeBoundingSphere(); const o = new THREE.Mesh(g, m); o.castShadow = cast; o.receiveShadow = recv; o.renderOrder = order; o.matrixAutoUpdate = false; group.add(o); return o; };
  const geo = (attrs, idx) => { const g = new THREE.BufferGeometry(); for (const k in attrs) g.setAttribute(k, new THREE.Float32BufferAttribute(attrs[k][0], attrs[k][1])); if (idx) g.setIndex(idx); return g; };

  /* ---------- road and verge ribbon ---------- */
  const roadMat = patch(std(), 'road', { spec: true, uniforms: U,
    vp: VW.vp + 'attribute vec2 aTrk, aLine; attribute vec4 aSurf; varying vec2 vTrk, vLn; varying vec4 vSf;', v: { worldpos_vertex: VW.worldpos + ' vTrk = aTrk; vLn = aLine; vSf = aSurf;' },
    fp: NOISE + SURF + 'varying vec2 vTrk, vLn; varying vec4 vSf;', f: { roughnessmap_fragment: R_FIX, normal_fragment_maps: N_FIX, map_fragment: /* glsl */`
{ vec2 w = vW.xz; float s = vTrk.x, d = vTrk.y, a = abs(d), dist = length(vViewPosition), fw = max(fwidth(d), .0015), fs = max(fwidth(s), .002);
  vec4 m1 = texture2D(tMacro, w / 13.), m2 = texture2D(tMacro, w / 97.); float wob = (m1.r - .5) * 1.3 + (m1.b - .5) * .5;
  float runE = 8.4 + (d < 0. ? vSf.z : vSf.w), grW = d < 0. ? vSf.x : vSf.y, near = 1. - smoothstep(25., 110., dist);
  vec3 col; float asph = 1. - smoothstep(-.12, .12, a - (runE + wob * .22)), road = 1. - smoothstep(-fw, fw, a - 7.);
  if (asph < 1.) { col = turf(w, dist);
    col *= .9 + .2 * smoothstep(-.12, .12, sin(s * .5236)) * smoothstep(9., 10., a);
    col = mix(col, vec3(.13, .10, .062) * (.6 + .8 * m1.b), smoothstep(1.1, .0, a - runE + wob * .8) * .55 + smoothstep(19.6, 20.9, a) * .5 * step(a, 23.));
    float g = smoothstep(.6, 2., grW) * (1. - smoothstep(-.2, .2, abs(a - runE - grW * .5) - grW * .5 + wob * .5));
    if (g > 0.) { vec4 p = texture2D(tGravel, w / 1.6), p2 = texture2D(tGravel, mat2(.6, .8, -.8, .6) * w / 3.7); p = mix(p, p2, smoothstep(.4, .6, m1.g)); float rake = sin((a + m2.r * 1.5) * 15.) * near; vec3 gc = mix(vec3(.30, .225, .15), vec3(.42, .36, .28), p.a) * (.3 + 1.1 * p.b) * (.8 + .4 * m1.r) * (1. + rake * .05);
      col = mix(col, gc, g); pvN = mix(pvN, vec3(p.x - .5, 0., p.y - .5) * 2.2, g); } }
  if (asph > 0.) {
    vec4 x = texture2D(tAsph, w * .5), y = texture2D(tAsph, mat2(.8, .6, -.6, .8) * w * .41), t = mix(x, y, .25 + .5 * smoothstep(.38, .62, m1.g));
    vec4 str = texture2D(tMacro, vec2(s / 160., d / 11.)), str2 = texture2D(tMacro, vec2(s / 31., d / 2.6)), wr = texture2D(tWear, w / 8.);
    float lum = mix(t.b, .42, smoothstep(30., 140., dist)); vec3 c = vec3(.064, .069, .077) * (.5 + 1.15 * lum); pvR = t.a; vec3 n = vec3(t.x - .5, 0., t.y - .5) * mix(.25, .95, near);
    c *= .74 + .52 * mix(str.r, m2.r, .4); c *= .9 + .2 * str2.g; c = mix(c, c * vec3(1.05, 1.01, .95), smoothstep(.5, .7, m2.g));
    if (road < .99) c = mix(c * vec3(1.18, 1.14, 1.1), c, road);
    // repair patches with a sealed edge
    { float cell = floor(s / 43.), hs = h11(cell + 3.), hd = h11(cell + 71.); vec2 ctr = vec2((cell + .3 + .4 * hs) * 43., (hd - .5) * 9.), hf = vec2(2.5 + 7. * h11(cell + 19.), 1. + 1.2 * h11(cell + 33.)); vec2 e = abs(vec2(s, d) - ctr) - hf; float b = max(e.x, e.y); float on = step(.42, h11(cell + 7.)) * road; float in1 = 1. - smoothstep(-fw, fw, b); c = mix(c, c * mix(.62, 1.22, step(.6, hs)), in1 * on * .8); c *= 1. - .6 * on * (1. - smoothstep(.012, .03 + fw, abs(b + m1.b * .02))); }
    // paving joints
    { float j = min(abs(d - 2.35 + (str.g - .5) * .12), abs(d + 2.35 + (str.b - .5) * .12)); float seam = 1. - smoothstep(.006, .022 + fw, j); float sj = abs(mod(s + 30., 118.) - 59.); seam = max(seam, 1. - smoothstep(.01, .03 + fs, sj)); c *= 1. - .34 * seam * road * smoothstep(.25, .5, str2.r + .1); }
    float cr = wr.r * near * smoothstep(.45, .6, m2.b); c *= 1. - .6 * cr;
    // rubbered line: two dark, smoother bands under the tyres
    float o = d - vLn.x, wv = (str.b - .5) * .7, br = vLn.y; float band = exp(-pow((abs(o + wv) - .78) / .42, 2.)) * .8 + exp(-pow((o + wv) / 1.75, 2.)) * .62; band = clamp(band * (.72 + .5 * br) * (.55 + .9 * str2.r), 0., 1.) * road;
    float grain = mix(1., .62 + .76 * t.b, near); c = mix(c, vec3(.02, .0195, .0205) * grain * 1.5, band * .74); pvR = mix(pvR, .56 + .18 * m1.b, band * .8); n *= 1. - .5 * band;
    // clean, dusty, marble-strewn tarmac off line
    float off = smoothstep(2.4, 4.6, abs(o)) * road; c = mix(c, vec3(.112, .108, .102) * (.4 + .9 * lum), off * .26 * (.5 + m1.g)); c *= 1. - .75 * wr.b * off * near;
    // dirt creeping in from the edge, then white lines with wear
    float dirt = smoothstep(6.1, 7.2, a + wob * .5) * road; c = mix(c, vec3(.15, .115, .075) * (.5 + lum), dirt * .35);
    float ln = 1. - smoothstep(.09, .09 + fw * 1.2, abs(a - 6.8)); float worn = smoothstep(.24, .5, m1.b * .75 + t.b * .55 - (1. - near) * .02); float pt = ln * mix(.42, .96, worn); c = mix(c, vec3(.66, .645, .6) * (.78 + .3 * m1.r), pt * (1. - .35 * band)); pvR = mix(pvR, .55, pt); n *= 1. - .55 * pt;
    // painted run-off beyond the kerb
    float ro = asph * (1. - road); if (ro > 0.) { float sd = d < 0. ? vSf.z : vSf.w; float on = smoothstep(1.8, 3., sd) * step(sd, 5.); float stripe = smoothstep(-.04, .04, sin((s + a * 1.) * 1.05)); vec3 pc = mix(vec3(.05, .075, .2), vec3(.10, .15, .33), stripe); c = mix(c, pc * (.55 + .8 * lum), on * ro * smoothstep(.2, .42, m1.b * .7 + t.b * .5) * .8 * (1. - smoothstep(-.02, .02, a - 9.7))); }
    col = mix(col, c, asph); pvN = mix(pvN, n, asph); pvS0 = mix(pvS0, 1., asph); }
  diffuseColor.rgb = col; }` } });
  const LAT = [-39, -38, -31, -25, -21.5, -20, -17, -13.5, -11, -8.4, -7, -4.7, -2.4, 0, 2.4, 4.7, 7, 8.4, 11, 13.5, 17, 20, 21.5, 25, 31, 38, 39];
  for (const [i0, i1] of chunks) {
    const at = { position: [[], 3], normal: [[], 3], aTrk: [[], 2], aLine: [[], 2], aSurf: [[], 4] }, id = [], W = LAT.length;
    for (let k = 0; k <= (i1 - i0) * 2; k++) { const u = i0 + k / 2, f = frame(u); for (const d of LAT) { const x = f.x + f.rx * d, z = f.z + f.rz * d; at.position[0].push(x, height(x, z) - (Math.abs(d) > 38.5 ? 2.5 : 0), z); at.normal[0].push(...nrm(x, z)); at.aTrk[0].push(f.s, d); at.aLine[0].push(val(A.line, u), val(A.brake, u)); at.aSurf[0].push(val(A.grav[0], u), val(A.grav[1], u), val(A.run[0], u), val(A.run[1], u)); }
      if (k) for (let j = 0; j < W - 1; j++) { const b = k * W + j, a = b - W; id.push(a, a + 1, b, a + 1, b + 1, b); } }
    add(geo(at, id), roadMat);
  }

  /* ---------- extruded strips: kerbs, rails, walls ---------- */
  // prof: [distance from centre, height] pairs. Vertices are split at each face so edges stay crisp.
  // Pass several profiles to draw them as one piece.
  function strip(prof, side, from, to, mat, { step = 1, yOf = null, cast = true, closed = true, order = 0 } = {}) {
    const sg = side ? 1 : -1, segs = (Array.isArray(prof[0][0]) ? prof : [prof]).flatMap(p => p.slice(1).map((b, j) => [p[j], b, !j]));
    for (let c0 = from; c0 < to; c0 += CH) { const c1 = Math.min(to, c0 + CH), pos = [], nor = [], uv = [], trk = [], id = [], M = segs.length; let v = 0;
      for (let u = c0; u <= c1 + 1e-6; u += step) { const f = frame(u), h = yOf ? yOf(u) : 1; let run = 0;
        for (let j = 0; j < M; j++) { const [a, b, first] = segs[j]; if (first) run = 0; const dx = (b[0] - a[0]) * sg, dy = (b[1] - a[1]) * h, l = Math.hypot(dx, dy) || 1; let nx = -dy / l, ny = dx / l; if (sg < 0) { nx = -nx; ny = -ny; }
          for (const p of [a, b]) { const d = p[0] * sg, x = f.x + f.rx * d, z = f.z + f.rz * d; pos.push(x, height(x, z) + p[1] * h, z); nor.push(f.rx * nx, ny, f.rz * nx); uv.push(f.s, p === a ? run : run + l); trk.push(f.s, d); } run += l; }
        if (u > c0) for (let j = 0; j < M; j++) { const b = v + j * 2, a = b - M * 2; sg > 0 ? id.push(a, a + 1, b, a + 1, b + 1, b) : id.push(a, b, a + 1, a + 1, b, b + 1); } v += M * 2; }
      add(geo({ position: [pos, 3], normal: [nor, 3], uv: [uv, 2], aTrk: [trk, 2] }, id), mat, { cast, order }); }
  }
  const runs = (a, min = 1) => { const o = []; let s = -1; for (let i = 0; i <= N; i++) { const on = i < N && a[i]; if (on && s < 0) s = i; if (!on && s >= 0) { if (i - s >= min) o.push([s, i]); s = -1; } } return o; };
  const inv = a => Array.from(a, v => v ? 0 : 1);

  const kerbMat = patch(std({ side: THREE.DoubleSide }), 'kerb', { uniforms: U, vp: VW.vp + 'attribute vec2 aTrk; attribute float aK; varying vec3 vTrk;', v: { worldpos_vertex: VW.worldpos + ' vTrk = vec3(aTrk, aK);' }, fp: SURF + 'varying vec3 vTrk;', f: { roughnessmap_fragment: R_FIX, normal_fragment_maps: N_FIX, map_fragment: /* glsl */`
{ float s = vTrk.x, a = abs(vTrk.y), dist = length(vViewPosition), near = 1. - smoothstep(18., 70., dist), fs = max(fwidth(s), .003); vec2 w = vW.xz; vec4 m = texture2D(tMacro, w / 5.), t = texture2D(tAsph, w * .9), m2 = texture2D(tMacro, w / 41.);
  float ph = fract(s / 2.6), r = smoothstep(-fs, fs, (ph - .5) * 2.6) - smoothstep(-fs, fs, (ph - 1.) * 2.6) ; float red = clamp(r + 1. - smoothstep(-fs, fs, ph * 2.6), 0., 1.);
  vec3 conc = vec3(.27, .25, .22) * (.55 + .8 * t.b), pc = mix(vec3(.72, .70, .66), vec3(.50, .028, .02), red) * (.72 + .45 * m.r);
  float on = smoothstep(.35, .65, vTrk.z), wearP = smoothstep(.2, .42, m.b * .7 + t.b * .5); vec3 c = mix(conc, pc, on * mix(.35, 1., wearP));
  float rib = sin(s * 17.95); c *= 1. - .22 * near * smoothstep(-.3, -1., rib);
  float rub = smoothstep(.42, .75, m2.r * .6 + texture2D(tMacro, vec2(s / 9., a / 3.)).a * .5) * (1. - smoothstep(7.2, 8.2, a)); c = mix(c, vec3(.03), rub * .72 * on); c = mix(c, vec3(.13, .10, .06), smoothstep(8.05, 8.4, a) * .6);
  pvN = vec3(t.x - .5, 0., t.y - .5) * .6 + vec3(0.); float sl = cos(s * 17.95) * near * .32; vec3 tg = normalize(vec3(dFdx(vW.x) * dFdy(s) - dFdy(vW.x) * dFdx(s), 0., dFdx(vW.z) * dFdy(s) - dFdy(vW.z) * dFdx(s)) + 1e-9); pvN += vec3(tg.z, 0., -tg.x) * sl * 0.;
  pvR = mix(.85, .5, on * wearP); diffuseColor.rgb = c; }` } });
  { const prof = [[6.98, 0], [7.12, .4], [7.5, .82], [7.95, 1], [8.2, .9], [8.4, .15], [8.46, -.6]];
    for (const [i0, i1] of chunks) { const pos = [], nor = [], trk = [], ak = [], id = [], W = prof.length, sub = 2; let v = 0;
      for (const side of [0, 1]) { const sg = side ? 1 : -1;
      for (let u = i0; u <= i1; u += 1 / sub) { const f = frame(u), k = val(A.kerb[side], u), h = .012 + .036 * k; prof.forEach(([d, y], j) => { const x = f.x + f.rx * d * sg, z = f.z + f.rz * d * sg; pos.push(x, height(x, z) + y * h + .002, z); const e = prof[Math.min(W - 1, j + 1)], b = prof[Math.max(0, j - 1)], sl = (e[1] - b[1]) * h / (e[0] - b[0]), l = Math.hypot(sl, 1), n = nrm(x, z); nor.push(n[0] - f.rx * sg * sl / l, n[1], n[2] - f.rz * sg * sl / l); trk.push(f.s, d * sg); ak.push(k); });
        if (u > i0) for (let j = 0; j < W - 1; j++) { const b = v + j, a = b - W; sg > 0 ? id.push(a, a + 1, b, a + 1, b + 1, b) : id.push(a, b, a + 1, a + 1, b, b + 1); } v += W; } }
      add(geo({ position: [pos, 3], normal: [nor, 3], aTrk: [trk, 2], aK: [ak, 1] }, id), kerbMat); } }

  // Painted metal, concrete and similar: vertex or plain colour, weathered by world-space noise
  const weather = (o, key, amt = 1) => patch(std({ side: THREE.DoubleSide, ...o }), 'wx' + key, { uniforms: U, vp: VW.vp, v: { worldpos_vertex: VW.worldpos }, fp: SURF, f: { map_fragment: /* glsl */`
#include <map_fragment>
{ vec3 g = normalize(cross(dFdx(vW), dFdy(vW))); vec2 u = abs(g.y) > .7 ? vW.xz : vec2(vW.x + vW.z, vW.y); vec4 m = texture2D(tMacro, u / 6.), k = texture2D(tMacro, vec2(u.x / 2.2, u.y / 19.)), t = texture2D(tAsph, u * .7); diffuseColor.rgb *= mix(1., (.62 + .5 * m.r) * (.78 + .4 * k.b) * (.8 + .4 * t.b), ${amt.toFixed(2)}); pvR = roughness + (m.g - .5) * .3; }`, roughnessmap_fragment: R_FIX } });
  const concMat = weather({ color: '#a8a196' }, 'conc'), steel = weather({ color: '#a9adaf', metalness: .75, roughness: .42 }, 'steel', .7), matte = weather({ vertexColors: true, roughness: .75 }, 'matte', .7), metalV = weather({ vertexColors: true, metalness: .65, roughness: .42 }, 'metalv', .6);
  const beam = y => [[WALL + .02, y], [WALL - .03, y + .05], [WALL - .03, y + .1], [WALL + .04, y + .145], [WALL + .04, y + .165], [WALL - .03, y + .21], [WALL - .03, y + .26], [WALL + .02, y + .31]];
  for (const side of [0, 1]) {
    for (const [a, b] of runs(inv(A.conc[side]))) strip([.12, .46, .8].map(beam), side, a, b, steel);
    for (const [a, b] of runs(A.conc[side])) strip([[WALL, 0], [WALL + .04, 1.05], [WALL + .3, 1.05], [WALL + .34, 0]], side, a, b, concMat);
  }
  // Catch fence panels
  const fenceMat = new THREE.MeshStandardMaterial({ map: fenceTexture(renderer), transparent: true, depthWrite: false, side: THREE.DoubleSide, roughness: .5, metalness: .4 });
  for (const side of [0, 1]) for (const [a, b] of runs(A.fence[side], 3)) for (let c0 = a; c0 < b; c0 += CH) { const c1 = Math.min(b, c0 + CH), pos = [], nor = [], uv = [], id = [], sg = side ? 1 : -1; let v = 0;
    for (let u = c0; u <= c1; u++) { const f = frame(u); [[21.42, .9], [21.42, 3.3], [20.9, 3.95]].forEach(([d, y]) => { const x = f.x + f.rx * d * sg, z = f.z + f.rz * d * sg; pos.push(x, height(x, z) + y, z); nor.push(-f.rx * sg, 0, -f.rz * sg); uv.push(f.s * 2.6, y * 2.6); }); if (u > c0) for (let j = 0; j < 2; j++) { const q0 = v + j, p0 = q0 - 3; id.push(p0, p0 + 1, q0, p0 + 1, q0 + 1, q0); } v += 3; }
    add(geo({ position: [pos, 3], normal: [nor, 3], uv: [uv, 2] }, id), fenceMat, { recv: false, order: 3 }); }

  /* ---------- merged boxes ---------- */
  function boxes() { const pos = [], nor = [], col = [], c = new C3(); const F = [[0, 1, 2], [0, -1, 2], [1, 1, 0], [1, -1, 0], [2, 1, 1], [2, -1, 1]];
    return { n: 0, // centre, size, unit axes X (along) and Z (outward)
      add(o, s, X, Z, color, Y = [0, 1, 0]) { this.n++; c.set(color); const ax = [X, Y, Z]; for (const [a, sg] of F) { const b = (a + 1) % 3, d = (a + 2) % 3, cn = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]; for (const [p, r] of sg > 0 ? cn : cn.map(([p, r]) => [-p, r])) { for (let k = 0; k < 3; k++) pos.push(o[k] + ax[a][k] * sg * s[a] / 2 + ax[b][k] * p * s[b] / 2 + ax[d][k] * r * s[d] / 2); nor.push(ax[a][0] * sg, ax[a][1] * sg, ax[a][2] * sg); col.push(c.r, c.g, c.b); } } },
      mesh(m, o) { if (pos.length) return add(geo({ position: [pos, 3], normal: [nor, 3], color: [col, 3] }), m, o); } }; }
  // Local frame at lap index u: p(along, up, outward) for one side
  const local = (u, side, d) => { const f = frame(u), sg = side ? 1 : -1, X = [f.tx, 0, f.tz], Z = [f.rx * sg, 0, f.rz * sg], ox = f.x + Z[0] * d, oz = f.z + Z[2] * d, y = height(ox, oz); return { X, Z, y, p: (a, h, b) => [ox + X[0] * a + Z[0] * b, y + h, oz + X[2] * a + Z[2] * b] }; };

  // Rail and fence posts, by chunk
  for (const [i0, i1] of chunks) { const b = boxes(); for (let i = i0; i < i1; i++) for (const side of [0, 1]) { const L = local(i, side, 0); if (!A.conc[side][i]) b.add([L.p(0, 0, 21.13)[0], height(L.p(0, 0, 21.13)[0], L.p(0, 0, 21.13)[2]) + .55, L.p(0, 0, 21.13)[2]], [.1, 1.2, .15], L.X, L.Z, '#8d9092'); if (A.fence[side][i]) { const p = L.p(0, 0, 21.5), y = height(p[0], p[2]); b.add([p[0], y + 1.7, p[2]], [.09, 3.4, .09], L.X, L.Z, '#7f8486'); const t = L.p(0, 0, 21.2); b.add([t[0], y + 3.65, t[2]], [.07, .85, .07], L.X, L.Z, '#7f8486', [-L.Z[0] * .62, .78, -L.Z[2] * .62]); } } b.mesh(metalV, { cast: true }); }

  // Advertising boards
  const adTex = adAtlas(renderer), adMat = patch(std({ map: adTex, side: THREE.DoubleSide, roughness: .5 }), 'ads', { uniforms: U, vp: VW.vp, v: { worldpos_vertex: VW.worldpos }, fp: SURF, f: {} });
  const quadsOf = () => ({ pos: [], nor: [], uv: [], add(a, b, c, d, n, u) { for (const p of [a, b, c, a, c, d]) this.pos.push(...p); for (let i = 0; i < 6; i++) this.nor.push(...n); const [u0, v0, u1, v1] = u; this.uv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1); }, mesh(m, o) { if (this.pos.length) return add(geo({ position: [this.pos, 3], normal: [this.nor, 3], uv: [this.uv, 2] }), m, o); } });
  const adUV = n => { const c = n % 2, r = (n % 16) >> 1; return [c / 2, 1 - (r + 1) / 8, (c + 1) / 2, 1 - r / 8]; };
  let adN = 0;
  for (const [i0, i1] of chunks) { const g = quadsOf(); for (let i = i0; i < i1; i += 2) for (const side of [0, 1]) { if (!A.ads[side][i]) continue; if (i % 16 === 0) adN = (adN + 7) % 16; const sg = side ? 1 : -1, y0 = A.conc[side][i] ? .1 : 1.18, pt = (u, y) => { const f = frame(u), d = sg * 20.955, x = f.x + f.rx * d, z = f.z + f.rz * d; return [x, height(x, z) + y, z]; }, a = i + .06, b = Math.min(i + 1.94, i1), f = frame(i + 1); const L = side ? [a, b] : [b, a]; g.add(pt(L[1], y0), pt(L[0], y0), pt(L[0], y0 + .9), pt(L[1], y0 + .9), [-f.rx * sg, 0, -f.rz * sg], adUV(adN)); } g.mesh(adMat, { cast: false }); }

  /* tyre walls: stacks of four, bolted through, on the outside of quick corners. Three levels of detail, picked by size on screen */
  const tyreWalls = [], tyreG = [];
  { const prof = []; for (let k = 0; k < 4; k++) prof.push([.2, k * .27 + .01], [.31, k * .27 + .05], [.33, k * .27 + .135], [.31, k * .27 + .22], [.2, k * .27 + .26]); prof.push([.0, 1.0]);
    const mid = []; for (let k = 0; k < 4; k++) mid.push([.23, k * .27 + .01], [.33, k * .27 + .1], [.33, k * .27 + .18]); mid.push([.23, 1.07], [0, 1.0]);
    for (const [p, n] of [[prof, 10], [mid, 8], [[[.32, 0], [.32, 1.04], [0, 1.0]], 6]]) tyreG.push(new THREE.LatheGeometry(p.map(q => new THREE.Vector2(...q)), n));
    const tm = weather({ roughness: .82 }, 'tyre', .9), o = new THREE.Object3D(), c = new C3(); tm.side = THREE.DoubleSide;
    for (const side of [0, 1]) for (const [a, b] of runs(A.tyre[side])) for (let c0 = a; c0 < b; c0 += CH) { const c1 = Math.min(b, c0 + CH), list = []; for (let s = c0 * DS; s < c1 * DS; s += .66) for (let r = 0; r < 2; r++) list.push([s + r * .33, 20.62 - r * .58]);
      const m = new THREE.InstancedMesh(tyreG[1], tm, list.length); list.forEach(([s, d], k) => { const f = frame(s / DS), sg = side ? 1 : -1, x = f.x + f.rx * d * sg, z = f.z + f.rz * d * sg; o.position.set(x + (R() - .5) * .04, height(x, z), z + (R() - .5) * .04); o.rotation.y = R() * 6; o.updateMatrix(); m.setMatrixAt(k, o.matrix); const bl = Math.floor(s / 6) % 4; c.set(bl === 0 ? '#c9c5bb' : bl === 2 ? '#8e1a16' : '#1b1b1c'); m.setColorAt(k, c); }); m.castShadow = m.receiveShadow = true; m.computeBoundingSphere(); group.add(m); tyreWalls.push(m); } }

  /* ---------- road decals: skid marks, grid, start line ---------- */
  { const pos = [], col = [], id = []; let v = 0; const tape = (s0, s1, d0, d1, w, a0, rgb = [.012, .011, .012], y = .004) => { const n = Math.max(1, Math.ceil(Math.abs(s1 - s0) / 2.2)); for (let k = 0; k <= n; k++) { const t = k / n, f = frame((s0 + (s1 - s0) * t) / DS), d = typeof d0 === 'function' ? d0(t) : lerp(d0, d1, t), al = a0 * (rgb[0] > .1 ? 1 : sstep(0, .15, t) * sstep(1, .7, t) * (.7 + .3 * R())); for (const e of [-w / 2, w / 2]) { const x = f.x + f.rx * (d + e), z = f.z + f.rz * (d + e); pos.push(x, height(x, z) + y, z); col.push(...rgb, al); } if (k) id.push(v - 2, v - 1, v, v - 1, v + 1, v); v += 2; } };
    for (const [a, b] of runs(Array.from(A.brake, x => x > .5 ? 1 : 0), 4)) for (let k = 0; k < 9; k++) { const s = a * DS + (R() - .25) * (b - a) * DS * .8, l = 14 + R() * 55, off = (R() - .5) * 2.4, dr = (R() - .5) * .8, al = .12 + R() * .42, i = ix(Math.round(s / DS)), base = A.line[i], e = A.line[ix(Math.round((s + l) / DS))]; for (const w of R() < .7 ? [-.8, .8] : [R() < .5 ? -.8 : .8]) tape(s, s + l, clamp(base + off, -5.8, 5.8) + w, clamp(e + off + dr, -5.8, 5.8) + w, .3, al); }
    for (let k = 0; k < 40; k++) { const s = R() * LEN, i = ix(Math.round(s / DS)), l = 8 + R() * 30; tape(s, s + l, clamp(A.line[i] + (R() - .5) * 5, -6, 6), clamp(A.line[i] + (R() - .5) * 5, -6, 6), .28, .15 + R() * .3); }
    const W = [.62, .61, .57]; for (let k = 0; k < 22; k++) { const s = -14 - k * 8 + 2.9, d = k % 2 ? 3 : -3; tape(s, s + .16, d, d, 2.7, .9, W, .006); for (const e of [-1.28, 1.28]) tape(s - .7, s, d + e, d + e, .14, .9, W, .006); for (const w of [-.8, .8]) tape(s - 3, s + 9 + R() * 16, d + w, d + w, .3, .2 + R() * .25); }
    tape(-.35, .35, 0, 0, 13.3, .92, W, .006);
    const m = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: THREE.DoubleSide });
    // lit by a flat estimate so paint is not black in shade; marks are near black either way
    add(geo({ position: [pos, 3], color: [col, 4] }, id), m, { recv: false, order: 1 }); }

  const val2 = (x, z) => { const h = (a, b) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); }, i = Math.floor(x), j = Math.floor(z), f = sstep(0, 1, x - i), g = sstep(0, 1, z - j); return lerp(lerp(h(i, j), h(i + 1, j), f), lerp(h(i, j + 1), h(i + 1, j + 1), f), g); };
  const fb = (x, z) => val2(x, z) * .55 + val2(x * 2.1 + 9, z * 2.1) * .28 + val2(x * 4.3, z * 4.3 + 5) * .17;

  /* ---------- structures ---------- */
  const solid = boxes(), metal = boxes(), glassB = boxes(), lampPos = [], crowd = [], signs = quadsOf(), nums = quadsOf();
  const facing = (g, L, a, h, b, w, t, uv, back = false) => { const s = back ? -1 : 1, k = L.flip ? -1 : 1; g.add(L.p(a - w / 2 * s * k, h, b), L.p(a + w / 2 * s * k, h, b), L.p(a + w / 2 * s * k, h + t, b), L.p(a - w / 2 * s * k, h + t, b), [-L.Z[0] * s, 0, -L.Z[2] * s], uv); };
  // Pit building, stepped down the hill in bays
  // Paved pit lane behind the track wall, with its painted lines
  { const o = { cast: false, closed: false }, paint = weather({ color: '#d9d6cc' }, 'paint'); strip([21.36, 24, 27, 30, 33, 36, 38.5, 41].map(d => [d, .035]), 0, -36, 60, weather({ color: '#4b4945', roughness: .9 }, 'lane'), o); for (const d of [26.6, 34.2]) strip([[d, .05], [d + .16, .05]], 0, -36, 60, paint, o); }
  const lit = boxes(), numsG = quadsOf(); let gn = 0; // lit: things that glow by themselves (vertex colour is the light)
  for (let k = 0; k < 15; k++) { const L = local(-32 + k * 6, 0, 40), w = DS * 6, B = (g, a, h, b, x, y, z, c) => g.add(L.p(a, h, b), [x, y, z], L.X, L.Z, c); L.flip = false; const tower = k % 5 === 2;
    B(solid, 0, 1, 12, w, 6.4, 7, '#8f8b84'); B(solid, 0, 4.35, 7, w + .02, .5, 18, '#d8d4cb'); B(solid, 0, 6.1, 9.4, w, 3.2, 11.2, '#54565a'); B(solid, 0, 8, 7.4, w + .02, .42, 17.5, '#dedad2'); B(solid, 0, -.95, 4.6, w, 2, 8, '#6f6c66');
    // Garages: real rooms with ceiling strips, cabinets, screens, tyres and crew
    for (let j = 0; j < 4; j++) { const gw = w / 4, a = (j - 1.5) * gw, id = gn++, h = (id * 7919 % 97) / 97, wall = ['#83868a', '#77757d', '#85867f', '#6c727a'][k % 4], open = h < .8;
      B(solid, a + gw / 2, 2, 4.4, .3, 4.3, 8, '#b4b1aa'); B(metal, a + gw / 2, 2, .34, .5, 4.2, .4, '#c4c6c7'); B(solid, a, 3.74, .5, gw - .4, .75, .3, '#202226');
      { const e = 1.1, n = id % 60; numsG.add(L.p(a - .42, 3.42, .33), L.p(a + .42, 3.42, .33), L.p(a + .42, 4.04, .33), L.p(a - .42, 4.04, .33), [-L.Z[0], 0, -L.Z[2]], [(n % 8) / 8, 1 - ((n >> 3) + 1) / 8, (n % 8 + 1) / 8, 1 - (n >> 3) / 8]); }
      if (!open) { B(solid, a, 1.7, .5, gw - .5, 3.5, .1, '#585b60'); for (let y = 0; y < 8; y++) B(solid, a, .3 + y * .42, .44, gw - .5, .05, .04, '#43464a'); continue; }
      B(lit, a, 1.7, 8.36, gw - .3, 3.8, .1, wall); for (const e of [-1, 1]) B(lit, a + e * (gw / 2 - .17), 1.7, 4.4, .04, 3.8, 7.8, wall); B(lit, a, 3.98, 4.4, gw - .3, .06, 7.8, '#5a5c5f'); B(lit, a, .06, 4.6, gw - .3, .05, 7.6, '#4a4c50');
      for (const b of [1.8, 4.2, 6.6]) B(lit, a, 3.9, b, gw * .62, .07, .22, '#ffffff'); B(solid, a - gw * .3, .65, 7.7, gw * .3, 1.2, .8, id % 2 ? '#8a1f28' : '#23262b'); B(solid, a + gw * .27, .65, 7.7, gw * .34, 1.2, .8, '#2c3036'); B(lit, a + gw * .1, 2.35, 8.25, 1.5, .85, .08, '#1f4460'); B(lit, a - gw * .2, 2.35, 8.25, 1.5, .85, .08, h < .4 ? '#25563f' : '#4b2c57');
      for (let q = 0; q < 3; q++) for (let y = 0; y < 3; y++) B(solid, a - gw * .4 + .1, .3 + y * .4, 2.4 + q * .8, .7, .37, .7, '#17171a');
      if (h < .5) { B(solid, a, .42, 4, 1.5, .34, 3.9, '#5b1d9a'); B(solid, a, .62, 4.6, .6, .5, 1.9, '#5b1d9a'); B(solid, a, .8, 6, 1, .1, .35, '#17171a'); for (const [x, b] of [[-.8, 2.6], [.8, 2.6], [-.8, 5.4], [.8, 5.4]]) B(solid, a + x, .42, b, .34, .66, .66, '#131315'); }
      for (let q = 0; q < 1 + (h * 10 | 0) % 3; q++) crowd.push([...L.p(a + (R() - .5) * gw * .6, .08, .9 + R() * 1.6), L.Z, 3]); }
    // First floor: glazed lounge behind a balcony
    B(lit, 0, 6.2, 3.72, w * .96, 2.4, .08, k % 3 ? '#7a6a52' : '#5d6470'); for (let j = 0; j < 7; j++) B(lit, (j - 3) * w / 7, 7.42, 3.3, w / 11, .05, .3, '#ffe9c4');
    for (let j = 0; j < 7; j++) { const tl = ((k * 7 + j) * 37 % 11 - 5) * .004; glassB.add(L.p((j - 3) * w / 7, 6.2, 2.9), [w / 7 - .1, 2.5, .05], [L.X[0] + L.Z[0] * tl, 0, L.X[2] + L.Z[2] * tl], [L.Z[0] - L.X[0] * tl, tl * .6, L.Z[2] - L.X[2] * tl], '#ffffff'); }
    for (let j = -3; j <= 3; j++) B(metal, (j + .5) * w / 7, 6.2, 2.84, .09, 2.7, .16, '#3b3e42'); B(metal, 0, 4.95, 2.84, w, .12, .18, '#3b3e42'); B(metal, 0, 7.42, 2.84, w, .1, .18, '#3b3e42');
    B(metal, 0, 5.65, -1.7, w, .06, .06, '#d0d2d3'); glassB.add(L.p(0, 5.15, -1.7), [w - .1, .85, .03], L.X, L.Z, '#ffffff'); for (let j = 0; j < 8; j++) B(metal, (j - 3.5) * w / 8, 5.1, -1.7, .05, 1, .05, '#d0d2d3');
    for (let j = 0; j < 15; j++) if (R() < .7) crowd.push([...L.p((R() - .5) * w, 4.6, -1.35 + R() * R() * 3.4), L.Z, 1]);
    // Roof: parapet, plant, ducts, masts
    B(solid, 0, 8.4, -1.2, w + .02, .45, .16, '#c9c5bc'); B(metal, 0, 7.72, -1.36, w + .02, .16, .05, '#5a14a0'); for (let q = 0; q < 3; q++) { const a = (q - 1) * w * .3 + R() * 2; if (tower && q === 1) continue; B(metal, a, 8.85, 9 + R() * 3, 2.2, 1.2, 1.6, '#a3a7a8'); B(solid, a, 8.95, 8.15 + R(), 1.7, .75, .1, '#3a3d40'); B(metal, a + 2, 8.4, 11, 2.6, .4, .5, '#b7babb'); }
    if (k % 2) { B(metal, w * .42, 11, 5, .09, 5.6, .09, '#d5d7d8'); B(metal, w * .42, 12.6, 5, 1.1, .05, .05, '#d5d7d8'); }
    if (tower) { B(solid, 0, 9.7, 9.6, w * .8, 3, 7.8, '#5c5e62'); B(solid, 0, 11.35, 8, w * .9, .3, 13, '#dedad2'); B(lit, 0, 9.8, 5.6, w * .76, 1.9, .08, '#6a6252'); for (let j = 0; j < 6; j++) { glassB.add(L.p((j - 2.5) * w * .125, 9.8, 4.6), [w * .122, 2, .05], L.X, [L.Z[0], (j % 3 - 1) * .006, L.Z[2]], '#ffffff'); B(metal, (j - 3) * w * .125, 9.8, 4.55, .08, 2.1, .14, '#3b3e42'); } B(metal, w * .377, 9.8, 4.55, .08, 2.1, .14, '#3b3e42'); B(metal, 0, 14, 9, .14, 5, .14, '#d5d7d8'); B(solid, -3, 12.1, 9, 1.4, 1.2, 1.4, '#e2dfd8'); }
    B(solid, 0, 4.3, -2, w, 1, .1, '#1a1a1e'); facing(signs, L, 0, 3.92, -2.07, 9.5, .74, adUV(8 + (k % 2) * 7 + (k % 4 === 1 ? 2 : 0)));
    // Pit wall perches behind the track wall: canopy, desk, screens, two people
    if (k > 1 && k < 13 && k % 2 === 0) for (const e of [-w * .25, w * .25]) { const b = -15.6; B(solid, e, .75, b, 5, .12, 1.7, '#3a3d42'); B(solid, e, 1.5, b - .65, 5, .8, .12, '#24262c'); B(solid, e, 1.72, b - .72, 5, .16, .03, k % 4 ? '#5a14a0' : '#b98e3c'); for (const x of [-2.4, 2.4]) B(metal, e + x, 1.7, b + .5, .08, 3, .08, '#c9cbcc'); B(metal, e, 3.25, b, 5.4, .1, 2.3, '#d9dbdb'); B(solid, e, 3.05, b + 1.12, 5.4, .3, .05, '#5a14a0'); for (let q = 0; q < 4; q++) B(lit, e + (q - 1.5) * 1.15, 2.1, b - .5, .7, .42, .05, q % 2 ? '#122838' : '#172f27'); for (const x of [-1, .9]) crowd.push([...L.p(e + x, .8, b + .25), L.Z, 3]); } }
  // Grandstands
  for (const st of A.stands) for (let k = 0; k < st.n; k++) { const L = local(st.i + k * 6, st.side, st.big ? 27 : 28), w = DS * 6 - .5, rows = st.big ? 15 : 10; L.flip = true;
    solid.add(L.p(0, -.6, .1), [w, 4.4, .25], L.X, L.Z, '#b8b3a8'); facing(signs, L, 0, .55, -.06, 11, .95, adUV(k * 3 + st.i + 32));
    for (let r = 0; r < rows; r++) { solid.add(L.p(0, 1.4 + r * .46 - 1.2, .65 + r * .82), [w, 2.9, .82], L.X, L.Z, r % 2 ? '#a29d93' : '#958f86'); solid.add(L.p(0, 2.02 + r * .46, .92 + r * .82), [w - 1.4, .07, .36], L.X, L.Z, (k + (r >> 2)) % 3 ? '#4c5b78' : '#c9c6be'); for (let j = 0; j < 44; j++) { if (Math.abs(j - 22) < 1.5) continue; const full = fb(k * 3.1 + j / 9 + st.i, r / 3.5); if (R() > (st.big ? .3 : .12) + full * 1.15) continue; const up = R() < .07 + .3 * Math.max(0, full - .58); crowd.push([...L.p((j - 21.5) * .53 + (R() - .5) * .2, 1.62 + r * .46, (up ? .6 : .7) + r * .82), L.Z, up ? 4 : 0]); } }
    const D = rows * .82 + 1, Ht = rows * .46 + 5.4; for (const e of [-1, 1]) { metal.add(L.p(e * w / 2, Ht / 2, D), [.28, Ht, .28], L.X, L.Z, '#c4c6c6'); solid.add(L.p(e * (w / 2), 1 + rows * .2, D * .55), [.12, rows * .3 + 1, D * .8], L.X, L.Z, '#a7a297'); }
    metal.add(L.p(0, Ht, D * .47), [w + .5, .16, D * 1.12], L.X, L.Z, '#dcdedd'); for (const e of [-.5, -.17, .17, .5]) metal.add(L.p(e * w, Ht - .32, D * .47), [.14, .42, D * 1.08], L.X, L.Z, '#b4b7b8'); solid.add(L.p(0, Ht / 2 - .2, D + .2), [w, Ht, .14], L.X, L.Z, '#77746d'); facing(signs, L, 0, Ht - .52, -D * .09 - .1, 11, .95, adUV(k * 5 + 1)); }
  // Start gantry with five lights
  const lampMat = [0, 1, 2, 3, 4].map(() => new THREE.MeshStandardMaterial({ color: '#150303', emissive: '#ff0800', emissiveIntensity: 0, roughness: .3 }));
  { const L = local(1.5, 1, 0), g = L.p; for (const e of [-9.6, 9.6]) { for (const [a, b] of [[-.4, -.4], [.4, -.4], [-.4, .4], [.4, .4]]) metal.add(g(a, 3.3, e + b), [.11, 7.4, .11], L.X, L.Z, '#33363a'); for (let y = 0; y < 8; y++) metal.add(g(0, .4 + y * .85, e), [.9, .06, .9], L.X, L.Z, '#33363a'); solid.add(g(0, .2, e), [1.5, .7, 1.5], L.X, L.Z, '#a9a59b'); }
    for (const [a, y] of [[-.4, 6.2], [.4, 6.2], [-.4, 7.1], [.4, 7.1]]) metal.add(g(a, y, 0), [.12, .12, 19.6], L.X, L.Z, '#33363a'); for (let k = -11; k <= 11; k++) { metal.add(g(-.4, 6.65, k * .85), [.07, 1, .07], L.X, L.Z, '#33363a'); metal.add(g(0, 7.1, k * .85), [.85, .06, .06], L.X, L.Z, '#33363a'); }
    const bg = (b, w, h, t, u, a) => { const s = a < 0 ? 1 : -1; signs.add(g(a, h, b - w / 2 * s), g(a, h, b + w / 2 * s), g(a, h + t, b + w / 2 * s), g(a, h + t, b - w / 2 * s), [L.X[0] * -s, 0, L.X[2] * -s], u); }; for (const e of [-6.4, 6.4]) { bg(e, 6.2, 6.25, .78, adUV(8), -.5); bg(e, 6.2, 6.25, .78, adUV(15), .5); } solid.add(g(0, 6.63, -6.4), [.92, .84, 6.3], L.X, L.Z, '#1a1a1e'); solid.add(g(0, 6.63, 6.4), [.92, .84, 6.3], L.X, L.Z, '#1a1a1e');
    const ball = new THREE.SphereGeometry(.15, 16, 10); solid.add(g(-.42, 5.72, 0), [.16, 1.25, 4.6], L.X, L.Z, '#101012');
    for (let i = 0; i < 5; i++) for (const y of [5.42, 5.98]) { const m = new THREE.Mesh(ball, lampMat[i]); m.position.set(...g(-.52, y, (i - 2) * .88)); m.scale.set(1, 1, 1); group.add(m); const h = new THREE.Mesh(new THREE.CylinderGeometry(.21, .21, .2, 16, 1, true), matteBlack()); h.position.copy(m.position); h.quaternion.setFromUnitVectors(new V3(0, 1, 0), new V3(...L.X)); group.add(h); } }
  function matteBlack() { return matteBlack.m ??= std({ color: '#0c0c0e', side: THREE.DoubleSide }); }
  // Footbridge over the back straight
  { const L = local(556, 1, 0), g = L.p; for (const e of [-24, 24]) { solid.add(g(0, 3, e), [2.6, 7.6, 1.2], L.X, L.Z, '#aaa598'); solid.add(g(3, 1.7, e * 1.08), [5, 4.4, 2], L.X, L.Z, '#9c978b'); } solid.add(g(0, 6.9, 0), [3, .5, 50], L.X, L.Z, '#8f8b83'); for (const a of [-1.5, 1.5]) { solid.add(g(a, 7.75, 0), [.12, 1.3, 50], L.X, L.Z, '#1d1d22'); metal.add(g(a, 9.7, 0), [.12, .12, 50], L.X, L.Z, '#cfd1d2'); for (let b = -24; b <= 24; b += 4) metal.add(g(a, 9, b), [.1, 1.5, .1], L.X, L.Z, '#cfd1d2'); for (let k = -2; k <= 2; k++) { const s = a < 0 ? 1 : -1, x = a * 1.05; signs.add(g(x, 7.15, k * 9 - 4.4 * s), g(x, 7.15, k * 9 + 4.4 * s), g(x, 8.25, k * 9 + 4.4 * s), g(x, 8.25, k * 9 - 4.4 * s), [L.X[0] * -s, 0, L.X[2] * -s], adUV(k * 2 + 13)); } } }
  // Marshal posts and brake boards
  for (let i = 60; i < N; i += 97) { const side = A.run[1][i] > 1 ? 0 : 1, L = local(i, side, 23.4); solid.add(L.p(0, 1, 0), [2.6, 3, 2], L.X, L.Z, '#d6d1c4'); solid.add(L.p(0, 2.62, 0), [3.2, .14, 2.8], L.X, L.Z, '#e0670e'); glassB.add(L.p(0, 1.75, -1.02), [2, .8, .05], L.X, L.Z, '#20262c'); for (let k = 0; k < 3; k++) crowd.push([...L.p(-2.4 - k * .8, 0, -.6 + R() * .5), L.Z, 2]); }
  for (const [a] of runs(Array.from(A.brake, x => x > .5 ? 1 : 0), 6)) { let e = a; while (A.brake[ix(e)] > .4) e++; const side = P[ix(e + 8)].k > 0 ? 1 : 0; [[150, 1], [100, 2], [50, 3]].forEach(([m, n]) => { const L = local(ix(Math.round(e - m / DS)), side, 18.6), sg = side ? 1 : -1; metal.add(L.p(0, .7, 0), [.08, 1.8, .08], L.X, L.Z, '#777b7d'); const g = L.p, w = .62 * sg; nums.add(g(-.05, .95, -w), g(-.05, .95, w), g(-.05, 2.15, w), g(-.05, 2.15, -w), [-L.X[0], 0, -L.X[2]], [n / 4, 0, (n + 1) / 4, 1]); solid.add(g(.01, 1.55, 0), [.08, 1.26, 1.3], L.X, L.Z, '#dedbd2'); }); }
  solid.mesh(matte, { cast: true }); metal.mesh(metalV, { cast: true }); 
  // Glass: mirror-like at a slant, see-through square on. Lit rooms: vertex colour is emitted light.
  glassB.mesh(patch(std({ color: '#000000', roughness: .04, transparent: true, premultipliedAlpha: true, opacity: .45, depthWrite: false }), 'glass', { f: { lights_physical_fragment: '#include <lights_physical_fragment>\n material.specularColor = vec3(.17);', premultiplied_alpha_fragment: '' } }), { recv: false, order: 2 });
  lit.mesh(patch(std({ vertexColors: true, roughness: .9 }), 'lit', { f: { emissivemap_fragment: 'totalEmissiveRadiance += vColor * vColor * 3.4 * step(.95, min(vColor.r, vColor.g)) + vColor * .85;' } }));
  numsG.mesh(std({ map: numberAtlas(renderer), side: THREE.DoubleSide, roughness: .5 })); signs.mesh(adMat); nums.mesh(std({ map: boardAtlas(renderer), side: THREE.DoubleSide, roughness: .5 }));

  /* ---------- people ---------- */
  // Each entry: x, y, z, outward axis, type (0 seated, 1 standing guest, 2 marshal, 3 pit crew, 4 standing fan)
  let crowdMesh; { const n = crowd.length, ip = new Float32Array(n * 4), iv = new Float32Array(n * 4), order = crowd.map((_, i) => i).sort(() => R() - .5), still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches; order.forEach((s, i) => { const c = crowd[s], ty = c[4]; ip.set([c[0], c[1], c[2], .9 + R() * .18], i * 4); iv.set([ty ? 10 + Math.floor(R() * 6) : Math.floor(R() * 10), R(), ty, Math.atan2(-c[3][2], -c[3][0]) + (R() - .5) * (ty === 3 ? 5 : ty ? 1.1 : .5)], i * 4); });
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-.5, 0, 0, .5, 0, 0, .5, 1, 0, -.5, 1, 0], 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2)); g.setIndex([0, 1, 2, 0, 2, 3]); g.setAttribute('iP', new THREE.InstancedBufferAttribute(ip, 4)); g.setAttribute('iV', new THREE.InstancedBufferAttribute(iv, 4)); g.instanceCount = n * q.crowd | 0;
    const people = peopleAtlas(renderer), pal = (n, a) => `const vec3 ${n}[${a.length}] = vec3[](${a.map(h => { const c = new C3(h); return f3([c.r, c.g, c.b]); }).join(',')});\n`;
    const m = patch(std({ map: people.normal, alphaTest: .4, alphaToCoverage: true, side: THREE.DoubleSide, roughness: .9 }), 'crowd' + (still ? 0 : 1), { uniforms: { ...U, tMask: { value: people.mask } }, vp: pal('TOPS', ['#d8d5cc', '#a33238', '#2b3d63', '#24272c', '#b98e3c', '#5a2f86', '#e6e4de', '#3b5a48', '#7b838b', '#31353c', '#93a9b8', '#6b4a3a', '#5a14a0', '#c46a4a', '#454a52', '#9db39a']) + pal('SKINS', ['#eec4a0', '#d9a680', '#b67c55', '#8a5a3b', '#5c3a26']) + pal('LEGS', ['#2a3547', '#3d3c3a', '#8f8069', '#1e2024', '#5b6a80']) + pal('HAIRS', ['#1c1512', '#3b2718', '#7a5632', '#b99a66', '#8b8580']) + 'attribute vec4 iP, iV; uniform float uTime; varying vec3 vTop, vSkin, vLeg, vHair, vFw; varying float vFlip; float hs(float n){ return fract(sin(n * 91.7) * 4375.5); }',
      v: { uv_vertex: `float pr = iV.y * 100., ht = iV.z < .5 ? .7 : 1., beat = uTime * (.5 + 1.3 * hs(pr + 1.)) + hs(pr + 2.) * 9.; float mv = ${still ? '0.' : 'step(.45, hs(pr + 3.)) * step(.5, fract(beat)) * step(.35, fract(uTime * .07 + hs(pr + 4.)))'}; float cell = iV.x * 2. + mv; vFlip = hs(pr + 5.) > .5 ? 1. : -1.; vMapUv = (vec2(mod(cell, 8.), 3. - floor(cell / 8.)) + vec2(vFlip > 0. ? uv.x : 1. - uv.x, uv.y * ht)) / vec2(8., 4.);
 float ty = iV.z; vTop = ty == 2. ? vec3(.75, .16, .015) : ty == 3. ? mix(vec3(.02, .022, .027), vec3(.12, .02, .28), step(.5, fract(floor(iP.x / 12.) * .5))) : mix(vec3(.16), TOPS[int(hs(pr + 6.) * 15.99)], .72) * (.6 + .5 * hs(pr + 7.)); vLeg = ty == 2. ? vec3(.7, .15, .015) : ty == 3. ? vec3(.02) : LEGS[int(hs(pr + 8.) * 4.99)] * (.7 + .6 * hs(pr + 9.)); vSkin = SKINS[int(hs(pr + 10.) * 4.99)] * .85; vHair = ty > 1.5 && ty < 3.5 ? vec3(.5) : HAIRS[int(hs(pr + 12.) * 4.99)];`,
        beginnormal_vertex: 'vec3 fw = vec3(cos(iV.w), 0., sin(iV.w)); vFw = fw; vec3 objectNormal = fw;', begin_vertex: `vec3 rt = vec3(fw.z, 0., -fw.x); float bob = ${still ? '0.' : 'sin(uTime * (.6 + hs(pr + 13.)) + pr) * .02'}; vec3 transformed = iP.xyz + rt * (position.x * 1.2 * iP.w * (.92 + .2 * hs(pr + 14.)) + bob * position.y) + vec3(0., position.y * 2.4 * ht * iP.w, 0.);` },
      fp: 'uniform sampler2D tMask; varying vec3 vTop, vSkin, vLeg, vHair, vFw; varying float vFlip; vec3 pn2;', f: { map_fragment: 'vec4 pt = texture2D(map, vMapUv), mk = texture2D(tMask, vMapUv); vec3 k = mk.rgb; float hr = max(0., 1. - k.r - k.g - k.b); diffuseColor = vec4((vTop * k.r + vSkin * k.g + vLeg * k.b + vHair * hr) * pt.b, pt.a * (1. + .2 * log2(max(length(fwidth(vMapUv)) * 1024., 1.)))); vec2 nn = pt.xy * 2. - 1.; pn2 = vec3(nn.x * vFlip, nn.y, sqrt(max(0., 1. - dot(nn, nn))));', normal_fragment_begin: 'vec3 fwd = normalize(vFw); vec3 normal = normalize(mat3(viewMatrix) * (vec3(fwd.z, 0., -fwd.x) * pn2.x + vec3(0., pn2.y, 0.) + fwd * pn2.z)); vec3 nonPerturbedNormal = normal; float faceDirection = 1.;' } });
    crowdMesh = new THREE.Mesh(g, m); crowdMesh.frustumCulled = false; crowdMesh.receiveShadow = true; crowdMesh.userData.n = n; group.add(crowdMesh); }

  /* ---------- terrain ---------- */
  const land = (x, z) => { const ex = Math.max(0, Math.abs(x) - 640), ez = Math.max(0, Math.abs(z + 10) - 400), r = Math.hypot(ex, ez); return height(x, z) * (1 - sstep(300, 1500, r) * .6) + sstep(60, 1700, r) * (40 + 215 * fb(x / 780 + 3.3, z / 780 + 8.1)) + sstep(350, 1300, r) * 58 * (1 - Math.abs(2 * fb(x / 330 + 40, z / 330 + 7) - 1) * 1.6) - 5 * sstep(20, 200, r) * (1 - sstep(200, 500, r)); };
  const landMat = patch(std(), 'land', { spec: true, uniforms: U, vp: VW.vp, v: { worldpos_vertex: VW.worldpos }, fp: SURF, f: { roughnessmap_fragment: R_FIX, normal_fragment_maps: N_FIX, map_fragment: /* glsl */`
{ float dist = length(vViewPosition); vec2 w = vW.xz; vec3 c = turf(w, dist); vec4 k = texture2D(tMacro, w / 1150.), k2 = texture2D(tMacro, w / 210.); vec2 e = max(abs(w - vec2(0., -10.)) - vec2(640., 400.), 0.); float far = smoothstep(120., 420., length(e));
  float wood = smoothstep(.415, .435, k.r * .5 + k2.g * .34 + texture2D(tMacro, w / 71.).b * .1 + .03) * far; vec3 field = mix(c, mix(vec3(.17, .15, .055), vec3(.075, .105, .028), smoothstep(.40, .5, k.g)) * (.75 + .5 * k2.r), far * .7); vec4 cr = mix(texture2D(tMacro, w / 47.), texture2D(tMacro, mat2(.8, .6, -.6, .8) * w / 263.), smoothstep(200., 900., dist));
  c = mix(field, vec3(.026, .036, .013) * (.15 + 1.9 * cr.r * (.6 + .8 * k2.r)), wood); pvN += vec3(cr.r - .5, 0., cr.g - .5) * 2.4 * wood; float fl = mapAt(w).b * (1. - far); c = mix(c, vec3(.07, .055, .026) * (.5 + c.g * 7.), fl * .5); diffuseColor.rgb = c; }` } });
  { const gx = 230, gz = 190, warp = (t, inner, outer) => { const a = Math.abs(t), k = .72; return Math.sign(t) * (a < k ? a / k * inner : inner + (outer - inner) * Math.pow((a - k) / (1 - k), 2.1) + (a - k) * 100); }, pos = [], id = [];
    for (let j = 0; j <= gz; j++) for (let i = 0; i <= gx; i++) { const x = warp(i / gx * 2 - 1, 820, 2900), z = warp(j / gz * 2 - 1, 620, 2900) - 10, d = distAt(x, z); pos.push(x, land(x, z) - (1 - sstep(31, 45, d)) * 1.6, z); if (i && j) { const b = j * (gx + 1) + i, a = b - gx - 1; id.push(a - 1, b - 1, a, a, b - 1, b); } }
    const g = geo({ position: [pos, 3] }, id); g.computeVertexNormals(); add(g, landMat); }

  /* ---------- trees: real geometry near, baked pictures of that geometry further off ---------- */
  // 0 round, 1 tall, 2 spruce, 3 bush, 4 birch, 5 pine, 6 spreading, 7 young spruce
  const leafTex = foliageAtlas(renderer), KIND = [15, 19, 17, 4, 16, 18, 14, 13].map(size => ({ size })), KN = KIND.length;
  function treeGeo(kind) { const pos = [], nor = [], uv = [], col = [], r = rng(40 + kind * 9), S = KIND[kind].size, BROAD = [.005, .505], SMALL = [.505, .005], NEEDLE = [.505, .505], v = (x, y, z) => new V3(x, y, z);
    const quad = (p, n, u, c) => { for (const i of [0, 1, 2, 0, 2, 3]) { pos.push(p[i].x, p[i].y, p[i].z); nor.push(n[i].x, n[i].y, n[i].z); uv.push(...u[i]); col.push(...c[i]); } };
    const tube = (pts, rad, seg, c) => { let last = null; pts.forEach((p, i) => { const d = pts[Math.min(i + 1, pts.length - 1)].clone().sub(pts[Math.max(i - 1, 0)]).normalize(), X = v(d.y, -d.x, .01).normalize(), Y = v().crossVectors(d, X), ring = []; for (let k = 0; k <= seg; k++) { const a = k / seg * 6.2832, n = X.clone().multiplyScalar(Math.cos(a)).addScaledVector(Y, Math.sin(a)); ring.push([p.clone().addScaledVector(n, rad[i]), n, [.01 + k / seg * .46, .06 + (i % 2) * .4]]); }
        if (last) for (let k = 0; k < seg; k++) { const q = [last[k], last[k + 1], ring[k + 1], ring[k]]; quad(q.map(e => e[0]), q.map(e => e[1]), q.map(e => e[2]), [c, c, c, c]); } last = ring; }); };
    // Leaves: small sprays turned every way, lit as part of their clump and of the whole crown
    const clump = (c, rad, n, sz, u, ctr, R) => { const warm = r() - .5, lum = .84 + r() * .3; for (let i = 0; i < n; i++) { const d = v(r() * 2 - 1, r() * 1.8 - .8, r() * 2 - 1).normalize(), k = Math.pow(r(), .45), p = c.clone().add(d.clone().multiply(rad).multiplyScalar(k)), X = v(r() - .5, r() - .5, r() - .5).normalize(), Y = v().crossVectors(X, d).normalize(); X.crossVectors(d, Y).add(v(r() - .5, r() - .5, r() - .5).multiplyScalar(1.3)).normalize(); Y.addScaledVector(X, -X.dot(Y)).normalize();
        const out = p.clone().sub(ctr), depth = clamp(Math.hypot(out.x, out.z) / R, 0, 1), n2 = d.clone().multiplyScalar(.7).add(out.normalize().multiplyScalar(.55)).add(v(0, .12, 0)).normalize(), ao = clamp((.3 + .5 * k * (.6 + .4 * d.y) + .3 * depth + .32 * (p.y - ctr.y) / S) * lum, .12, 1.15) * (.7 + r() * .55), z = sz * (.7 + r() * .6) / 2, cs = [[-1, -1], [1, -1], [1, 1], [-1, 1]], cc = [ao * (1 + warm * .22), ao, ao * (1 - warm * .25)];
        quad(cs.map(([a, b]) => p.clone().addScaledVector(X, a * z).addScaledVector(Y, b * z)), cs.map(([a, b]) => n2.clone().addScaledVector(X, a * .3).addScaledVector(Y, b * .3).normalize()), cs.map(([a, b]) => [u[0] + (a + 1) * .245, u[1] + (b + 1) * .245]), [cc, cc, cc, cc]); } };
    // A bough: strips along a bent spine, one lying and one hanging, so it has body from every side
    const bough = (p0, o, rise, len, bend, wide, lum) => { const d1 = v(o.x, rise, o.z).normalize(), d2 = v(o.x, rise + bend, o.z).normalize(), p1 = p0.clone().addScaledVector(d1, len * .5), p2 = p1.clone().addScaledVector(d2, len * .5), roll = (r() - .5) * 1.5, tan = v(-o.z, 0, o.x), warm = 1 + (r() - .5) * .16;
      for (const [sv, k] of [[tan.clone().multiplyScalar(Math.cos(roll)).add(v(0, Math.sin(roll), 0)), 1], [v(0, 1, 0).addScaledVector(tan, (r() - .5) * .9).normalize(), .72]]) { const hw = len * wide * k; [[p0, p1, 0, .5], [p1, p2, .5, 1]].forEach(([a, b, u0, u1]) => { const pts = [[a, -1, u0], [b, -1, u1], [b, 1, u1], [a, 1, u0]]; quad(pts.map(([q, e]) => q.clone().addScaledVector(sv, e * hw)), pts.map(([, e, u]) => o.clone().multiplyScalar(.55 + u * .4).add(v(0, .5, 0)).addScaledVector(sv, e * .35).normalize()), pts.map(([, e, u]) => [NEEDLE[0] + u * .49, NEEDLE[1] + (e + 1) * .245]), pts.map(([, , u]) => { const q = lum * (.3 + .75 * u); return [q * warm, q, q * (2 - warm)]; })); }); } };
    const broad = { 0: { y0: .33, y1: .88, R: .33, n: 27, c: .115, per: 30, th: .55 }, 1: { y0: .22, y1: .92, R: .17, n: 27, c: .085, per: 25, th: .86 }, 4: { y0: .26, y1: .93, R: .16, n: 25, c: .07, per: 17, th: .9, u: SMALL, bark: [1.7, 1.68, 1.6] }, 6: { y0: .3, y1: .82, R: .38, n: 31, c: .11, per: 29, th: .45 } }[kind];
    if (broad) { const { y0, y1, R, n, c: cr0, per, th, u = BROAD, bark = [.72, .67, .62] } = broad, ph = r() * 6, tp = t => v(Math.sin(t * 3 + ph) * S * .02 * t, lerp(-.4, S * th, t), Math.cos(t * 2.3 + ph) * S * .02 * t), ctr = v(0, S * (y0 + y1) / 2, 0), rt = S * (kind === 4 ? .011 : .02);
      tube([0, .04, .25, .5, .75, 1].map(tp), [1.7, 1.15, .95, .8, .58, .25].map(k => k * rt), 8, bark);
      for (let i = 0; i < n; i++) { const t = (i + .5) / n, y = lerp(y0, y1, t), env = R * S * Math.pow(Math.sin(Math.PI * clamp(t * .74 + .17, 0, 1)), .75), a = i * 2.4 + r() * .8, rr = env * Math.sqrt(.12 + .95 * r()), c = v(Math.cos(a) * rr, S * y + (r() - .5) * S * .05, Math.sin(a) * rr), p0 = tp(clamp((y - rr / S * .95 - .05) / th, .3, .98)), m = p0.clone().lerp(c, .5).add(v((r() - .5) * S * .03, -S * .012, (r() - .5) * S * .03)), cr1 = S * cr0 * (.75 + r() * .55), rb = S * (kind === 4 ? .0035 : .0068);
        tube([p0, m, c], [rb, rb * .65, rb * .28], 5, bark); for (let k = 0; k < 3; k++) { const q = m.clone().lerp(c, .3 + k * .25), e = q.clone().add(v(r() - .5, r() * .7 - .1, r() - .5).normalize().multiplyScalar(cr1 * 1.1)); tube([q, e], [rb * .4, rb * .12], 3, bark); }
        clump(c, v(cr1 * 1.15, cr1 * (kind === 4 ? 1.25 : .8), cr1 * 1.15), per, S * cr0 * 1.02, u, ctr, R * S); } }
    else if (kind === 2 || kind === 7) { const L = kind === 2 ? 34 : 26, W = kind === 2 ? .2 : .165; tube([0, .05, .4, .97].map(t => v(Math.sin(t * 4) * .06, t ? S * t : -.4, 0)), [.02, .013, .009, .001].map(k => k * S), 7, [.8, .74, .68]);
      for (let l = 0; l < L; l++) { const t = (l + r() * .9) / L, y = S * lerp(.06, .96, Math.pow(t, .93)), n = Math.round(lerp(7, 4, t)); for (let k = 0; k < n; k++) { const a = k / n * 6.283 + l * 2.4 + r() * .9, len = (S * W * Math.pow(1 - t, .82) + .4) * (.6 + r() * .62); bough(v(0, y + (r() - .5) * S * .02, 0), v(Math.cos(a), 0, Math.sin(a)), lerp(-.3, .75, t * t) + (r() - .5) * .4, len, (r() - .62) * .5, .34, lerp(.62, 1.05, t) * (.72 + r() * .5)); } } }
    else if (kind === 5) { const tp = t => v(Math.sin(t * 3.4) * S * .025, t ? S * t * .93 : -.4, Math.sin(t * 2.2 + 1) * S * .02 * t), ctr = v(0, S * .62, 0); tube([0, .04, .3].map(tp), [.024, .017, .014].map(k => k * S), 8, [.95, .8, .68]); tube([.3, .55, .8, 1].map(tp), [.014, .011, .007, .002].map(k => k * S), 7, [1.3, .84, .56]);
      for (let i = 0; i < 24; i++) { const t = (i + r()) / 24, y = lerp(.46, .96, t), a = i * 2.4 + r(), rr = S * .2 * Math.pow(Math.sin(Math.PI * clamp(t * .72 + .24, 0, 1)), .7) * (.35 + r() * .75), p0 = tp(y - .06), c = v(p0.x + Math.cos(a) * rr, S * y * .95 + (r() - .3) * .4, p0.z + Math.sin(a) * rr); tube([p0, p0.clone().lerp(c, .55).add(v(0, -.15, 0)), c], [.0055, .004, .0015].map(k => k * S), 4, [1.1, .74, .5]);
        const lum = clamp(.6 + .5 * t + (r() - .5) * .35, .4, 1.1); for (let k = 0; k < 8; k++) { const b = k * .785 + r() * .6; bough(c.clone().add(v((r() - .5) * .5, (r() - .5) * .3, (r() - .5) * .5)), v(Math.cos(b), 0, Math.sin(b)), .15 + r() * .75, S * .075 * (.7 + r() * .6), .25, .42, lum); } } }
    else { const ctr = v(0, S * .18, 0); for (let i = 0; i < 8; i++) { const a = i * 2.4, q = i ? S * .23 * (.5 + r() * .5) : 0; clump(v(Math.cos(a) * q, S * (.14 + r() * .24), Math.sin(a) * q), v(S * .15, S * .17, S * .15), 15, S * .19, SMALL, ctr, S * .35); } }
    // Fit the picture cell
    let mr = 0, my = 0; for (let i = 0; i < pos.length; i += 3) { mr = Math.max(mr, Math.hypot(pos[i], pos[i + 2])); my = Math.max(my, pos[i + 1]); } const fr = Math.min(1, .485 * S / mr), fy = Math.min(1, .985 * S / my); for (let i = 0; i < pos.length; i += 3) { pos[i] *= fr; pos[i + 1] *= fy; pos[i + 2] *= fr; }
    return geo({ position: [pos, 3], normal: [nor, 3], uv: [uv, 2], color: [col, 3] }); }
  const treeG = KIND.map((_, k) => treeGeo(k));
  // Bake eight views of each kind: colour with coverage, then normals
  const AT = quality === 'low' ? 1536 : 2048, atlas = [0, 1].map(mode => { const rt = new THREE.WebGLRenderTarget(AT, AT, { samples: 4, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter }); rt.texture.anisotropy = 2;
    const m = new THREE.ShaderMaterial({ side: THREE.DoubleSide, toneMapped: false, uniforms: { map: { value: leafTex } }, vertexShader: 'varying vec2 vUv; varying vec3 vN, vC; attribute vec3 color; void main(){ vUv = uv; vN = normal; vC = color; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }', fragmentShader: `uniform sampler2D map; varying vec2 vUv; varying vec3 vN, vC; void main(){ vec4 t = texture2D(map, vUv); if (t.a < .45) discard; gl_FragColor = vec4(${mode ? 'normalize(vN) * .5 + .5' : 't.rgb * sqrt(vC)'}, 1.); }` });
    const sc = new THREE.Scene(), cam = new THREE.OrthographicCamera(-.5, .5, 1, 0, .1, 200), old = renderer.getRenderTarget(), cc = renderer.getClearColor(new C3()).clone(), ca = renderer.getClearAlpha(), ac = renderer.autoClear, su = renderer.shadowMap.autoUpdate; renderer.shadowMap.autoUpdate = false; renderer.autoClear = false; renderer.setRenderTarget(rt); renderer.setClearColor(mode ? new C3(.5, .75, .5) : new C3(.25, .27, .17), 0); renderer.clear();
    const cell = AT / 8; for (let k = 0; k < KN; k++) { const S = KIND[k].size, me = new THREE.Mesh(treeG[k], m); me.frustumCulled = false; sc.clear(); sc.add(me); Object.assign(cam, { left: -S / 2, right: S / 2, top: S, bottom: 0 }); cam.updateProjectionMatrix(); for (let v = 0; v < 8; v++) { const a = v / 8 * 6.28318; cam.position.set(Math.cos(a) * 80, 0, Math.sin(a) * 80); cam.lookAt(0, 0, 0); rt.viewport.set(v * cell, k * cell, cell, cell); rt.scissor.copy(rt.viewport); rt.scissorTest = true; renderer.setRenderTarget(rt); renderer.render(sc, cam); } }
    rt.scissorTest = false; rt.viewport.set(0, 0, AT, AT); renderer.setRenderTarget(old); renderer.setClearColor(cc, ca); renderer.autoClear = ac; renderer.shadowMap.autoUpdate = su; return rt.texture; });
  const TU = { tCol: { value: atlas[0] }, tNor: { value: atlas[1] }, uNear: { value: q.near }, uSun: { value: SUN }, uFace: { value: 0 }, ...U };
  const IGN = 'float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }\n';
  // Each tree gets its own width and its own shade of green, from its place and turn
  const TREE_VAR = 'float treeW(float a){ return .82 + .36 * fract(a * 7.31); }\nvec3 treeHue(vec2 p, float t){ float h = fract(sin(dot(floor(p * 4.), vec2(12.9898, 78.233))) * 4375.85), g = fract(h * 17.3); return mix(vec3(.66, .78, .66), vec3(1.22, .92, .52), t * t * .8 + .2 * h) * mix(vec3(1.), vec3(.86, 1.02, 1.1), g * .8) * (.8 + .42 * fract(h * 7.7)); }\n';
  const LEAF_BACK = /* glsl */`{ vec3 sd = normalize(mat3(viewMatrix) * uSunD); float bk = pow(max(dot(-geometryViewDir, sd), 0.), 3.); reflectedLight.directDiffuse += directLight.color * diffuseColor.rgb * vec3(1.1, .95, .42) * (bk * .42 + .035) * leafLit * leafy; reflectedLight.directSpecular *= .25; reflectedLight.indirectSpecular *= .25; }`;
  const treeV = { vp: TREE_VAR + 'attribute vec4 iP, iV; varying vec4 vT; varying vec3 vTint, vHue; varying vec2 vRot; uniform float uFace, uNear; uniform vec3 uSun;',
    begin: /* glsl */`vec3 toC = uFace > .5 ? uSun : cameraPosition - iP.xyz; float td = length(toC); toC = normalize(vec3(toC.x, 0., toC.z)); vec3 rt = vec3(toC.z, 0., -toC.x); vec3 transformed = iP.xyz + (rt * position.x * treeW(iV.y) + vec3(0., position.y, 0.)) * iP.w;
 float an = (atan(toC.z, toC.x) - iV.y) / 6.2831853 * 8.; float i0 = floor(an), fr = smoothstep(.25, .75, an - i0); vec2 cu = vec2(position.x + .5, position.y); vT = vec4((mod(i0, 8.) + cu.x) / 8., (mod(i0 + 1., 8.) + cu.x) / 8., (iV.x + clamp(cu.y, .004, .996)) / 8., fr); vTint = vec3(iV.z, iV.w, td); vHue = treeHue(iP.xz, iV.z); vRot = vec2(cos(iV.y), sin(iV.y));` };
  const impMat = patch(std({ alphaTest: .36, alphaToCoverage: true, shadowSide: THREE.DoubleSide, roughness: .9, envMapIntensity: .85 }), 'imp', { uniforms: { ...TU, uSunD: { value: SUN } }, vp: treeV.vp, v: { begin_vertex: treeV.begin, beginnormal_vertex: 'vec3 objectNormal = vec3(0., 1., 0.);' },
    fp: IGN + 'uniform sampler2D tCol, tNor; uniform float uNear; uniform vec3 uSunD; varying vec4 vT; varying vec3 vTint, vHue; varying vec2 vRot;\n#define PV_SHADE leafLit\nfloat leafLit = 1., leafy = 1.;', f: { map_fragment: /* glsl */`
 { if (uNear > 0. && vTint.z < uNear + 1.5) { if (smoothstep(uNear - 1.5, uNear + 1.5, vTint.z) <= ign(gl_FragCoord.xy)) discard; }
 vec4 c = mix(texture2D(tCol, vT.xz), texture2D(tCol, vT.yz), vT.w); float lod = log2(max(length(fwidth(vT.xz) * 2048.), 1.)); diffuseColor = vec4(c.rgb * c.rgb, c.a * (1. + lod * .22)); float hy = fract(vT.z * 8.); leafy = smoothstep(.93, .99, c.g / max(c.r, .001)); diffuseColor.rgb *= mix(vec3(1.), vHue, leafy); leafLit = mix(1., smoothstep(.1, .85, hy), vTint.y); diffuseColor.rgb *= mix(1., .45 + .55 * hy, vTint.y); }`,
      normal_fragment_begin: 'vec3 pn = normalize(mix(texture2D(tNor, vT.xz).rgb, texture2D(tNor, vT.yz).rgb, vT.w) * 2. - 1.); pn = vec3(pn.x * vRot.x - pn.z * vRot.y, pn.y, pn.x * vRot.y + pn.z * vRot.x); vec3 normal = normalize(mat3(viewMatrix) * pn); vec3 nonPerturbedNormal = normal; float faceDirection = 1.;', lights_fragment_end: '#include <lights_fragment_end>\n' + LEAF_BACK } });
  const impDepth = patch(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide }), 'impd', { uniforms: { ...TU, uFace: { value: 1 } }, vp: treeV.vp, v: { begin_vertex: treeV.begin }, fp: 'uniform sampler2D tCol; varying vec4 vT;', f: { map_fragment: 'diffuseColor.a = mix(texture2D(tCol, vT.xz).a, texture2D(tCol, vT.yz).a, vT.w);' } });
  // Planting
  const trees = [], cells = new Map(), CS = 150, pushT = (x, z, k, s, dens) => { const t = [x, land(x, z) - .15, z, k, s, R() * 6.28, clamp(R() * .75 + (fb(x / 160, z / 160) - .4) * .9, 0, 1), dens]; trees.push(t); const key = Math.floor(x / CS) + ',' + Math.floor(z / CS); (cells.get(key) || cells.set(key, []).get(key)).push(t); };
  const X0 = -1000, X1 = 1010, Z0 = -740, Z1 = 720, G = 6.6;
  for (let z = Z0; z < Z1; z += G) for (let x = X0; x < X1; x += G) { const a = x + R() * G * .95, b = z + R() * G * .95, o = Math.round(b + 460) * MW + Math.round(a + 720), inMap = a > -719 && a < 718 && b > -459 && b < 458, d = inMap ? dist[o] : 120, sd = inMap ? sideAt[o] : -1; let off = 25; if (sd >= 0) { const w = A.woodsOff[sd & 1][sd >> 1]; if (w) off = w; }
    if (sd >= 0 && d < 74) { const j = sd >> 1, pt = P[j], sg = sd & 1 ? 1 : -1, sunny = (pt.rx * SUN.x + pt.rz * SUN.z) * sg, st = j * DS; if (sunny > .25 && Math.sin(st / 13.7) + .8 * Math.sin(st / 37 + 1) > -.25) off = Math.max(off, 74); }
    const n = fb(a / 95 + 20, b / 95 + 3), edge = off + 9 * Math.max(0, .5 - n) * 3; if (d < off) continue; const far = Math.hypot(Math.max(0, Math.abs(a) - 640), Math.max(0, Math.abs(b + 10) - 400)); let p = d < edge ? .22 : n > .43 ? .95 : n > .35 ? .55 : .1; if (d > 66) p *= .5; if (far > 60) p *= .55; if (d > off && d < off + 9 && n > .44) { if (R() < .55) pushT(a, b, 3, .6 + R() * .7, .1); }
    if (R() < p) { const con = fb(a / 210 + 60, b / 210) > .52, h = R(), k = con ? (h < .52 ? 2 : h < .82 ? 7 : h < .92 ? 5 : 0) : fb(a / 120 + 9, b / 120 + 40) > .57 ? (h < .8 ? 4 : 0) : h < .32 ? 0 : h < .56 ? 6 : h < .8 ? 1 : h < .9 ? 4 : h < .96 ? 5 : 2; pushT(a, b, k, (d < off + 16 ? .92 : .68) + R() * .55, n > .5 && d > edge + 7 ? .85 : .25); } }
  const quadG = new THREE.Float32BufferAttribute([-.5, 0, 0, .5, 0, 0, .5, 1, 0, -.5, 1, 0], 3), treeMeshes = [];
  for (const list of cells.values()) { list.sort(() => R() - .5); const g = new THREE.InstancedBufferGeometry(), n = list.length, ip = new Float32Array(n * 4), iv = new Float32Array(n * 4), bb = new THREE.Box3(); list.forEach((t, i) => { ip.set([t[0], t[1], t[2], t[4] * KIND[t[3]].size], i * 4); iv.set([t[3], t[5], t[6], t[7]], i * 4); bb.expandByPoint(new V3(t[0], t[1], t[2])).expandByPoint(new V3(t[0], t[1] + 20, t[2])); }); bb.expandByScalar(9); g.setAttribute('position', quadG); g.setIndex([0, 1, 2, 0, 2, 3]); g.setAttribute('iP', new THREE.InstancedBufferAttribute(ip, 4)); g.setAttribute('iV', new THREE.InstancedBufferAttribute(iv, 4)); g.boundingSphere = bb.getBoundingSphere(new THREE.Sphere()); g.instanceCount = n * q.trees | 0;
    const m = new THREE.Mesh(g, impMat); m.customDepthMaterial = impDepth; m.castShadow = true; m.receiveShadow = false; m.userData.n = n; group.add(m); treeMeshes.push(m);
    m.onBeforeShadow = (_, o, cam, sc, g) => { if (sc !== suns[2].shadow.camera) { o.userData.c = g.instanceCount; g.instanceCount = 0; } }; m.onAfterShadow = (_, o, cam, sc, g) => { if (sc !== suns[2].shadow.camera) g.instanceCount = o.userData.c; }; }
  const nearMat = patch(std({ map: leafTex, alphaTest: .36, alphaToCoverage: true, vertexColors: true, side: THREE.DoubleSide, roughness: .85, envMapIntensity: .85 }), 'leaf', { uniforms: { ...TU, uSunD: { value: SUN } }, vp: TREE_VAR + 'attribute vec2 iTint; uniform float uTime; varying vec3 vTint, vHue;', v: { begin_vertex: '#include <begin_vertex>\n { vec3 o = instanceMatrix[3].xyz; float sw = position.y * .0035; transformed.x += sin(uTime * 1.3 + o.x + position.y * .4) * sw; transformed.z += cos(uTime * 1.1 + o.z + position.x) * sw; vTint = vec3(iTint, distance(cameraPosition, o)); vHue = treeHue(o.xz, iTint.x); }' },
    fp: IGN + '#define PV_TREE\nuniform float uNear; uniform vec3 uSunD; varying vec3 vTint, vHue;\nfloat leafLit = 1., leafy = 1.;', f: { map_fragment: 'vec4 lf = texture2D(map, vMapUv); float lod = log2(max(length(fwidth(vMapUv)) * 2048., 1.)); bool isLeaf = vMapUv.x > .5 || vMapUv.y > .5; diffuseColor.rgb *= lf.rgb * lf.rgb; diffuseColor.a = isLeaf ? lf.a * (1. + max(lod - 1., 0.) * .12) : 1.;\n if (vTint.z > uNear - 1.5) { if (smoothstep(uNear - 1.5, uNear + 1.5, vTint.z) > ign(gl_FragCoord.xy)) discard; } if (isLeaf) diffuseColor.rgb *= vHue; else leafy = 0.;', normal_fragment_begin: 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal; float faceDirection = 1.;', lights_fragment_end: '#include <lights_fragment_end>\n' + LEAF_BACK } });
  const nearMeshes = treeG.map((g, k) => { const gi = g.clone(), M = 130; gi.setAttribute('iTint', new THREE.InstancedBufferAttribute(new Float32Array(M * 2), 2)); const m = new THREE.InstancedMesh(gi, nearMat, M); m.count = 0; m.frustumCulled = false; m.receiveShadow = true; group.add(m); return m; });
  const lastTree = new V3(1e9, 0, 0), dummy = new THREE.Object3D();
  function updateNear(c) { if (q.near <= 0) { nearMeshes.forEach(m => m.count = 0); return; } if (lastTree.distanceToSquared(c) < 9) return; lastTree.copy(c); const rr = q.near + 10, found = []; nearMeshes.forEach(m => m.count = 0);
    for (let i = Math.floor((c.x - rr) / CS); i <= Math.floor((c.x + rr) / CS); i++) for (let j = Math.floor((c.z - rr) / CS); j <= Math.floor((c.z + rr) / CS); j++) { const l = cells.get(i + ',' + j); if (l) for (const t of l) { const dx = t[0] - c.x, dz = t[2] - c.z; const dd = dx * dx + dz * dz; if (dd < rr * rr) found.push([dd, t]); } }
    found.sort((a, b) => a[0] - b[0]); for (const [, t] of found) { const m = nearMeshes[t[3]]; if (m.count >= 130) continue; dummy.position.set(t[0], t[1], t[2]); dummy.rotation.y = -t[5]; { const w = t[4] * (.82 + .36 * (t[5] * 7.31 % 1)); dummy.scale.set(w, t[4], w); } dummy.updateMatrix(); m.setMatrixAt(m.count, dummy.matrix); m.geometry.attributes.iTint.setXY(m.count++, t[6], t[7]); }
    nearMeshes.forEach(m => { m.instanceMatrix.needsUpdate = true; m.geometry.attributes.iTint.needsUpdate = true; }); }

  /* ---------- grass blades around the camera ---------- */
  const GU = { ...U, uC: { value: new THREE.Vector2() }, uR: { value: q.tuftR } }; let tufts = null;
  const tuftMat = patch(std({ side: THREE.DoubleSide, roughness: .75 }), 'tuft', { uniforms: GU, vp: HEIGHT + 'attribute vec4 iO; attribute vec4 aB; uniform vec2 uC; uniform float uR, uTime; uniform sampler2D tMap, tMacro; varying vec3 vG; varying vec2 vGr;', v: { beginnormal_vertex: 'vec3 objectNormal = vec3(0., 1., 0.);', begin_vertex: /* glsl */`
 vec2 g = iO.xy * uR * 2.; g += floor((uC - g) / (uR * 2.) + .5) * uR * 2.; vec4 mp = textureLod(tMap, (g + vec2(720., 460.)) / vec2(1440., 920.), 0.); float dT = mp.r * 120.; vec4 m1 = textureLod(tMacro, g / 37., 2.), m2 = textureLod(tMacro, g / 331., 0.); float cd = distance(g, uC);
 float len = (.04 + .05 * iO.z) * (1. + 2.4 * smoothstep(19.5, 24., dT)) * (.6 + .9 * m1.g) * smoothstep(.55, .9, mp.g) * (1. - smoothstep(-.16, 0., cd / uR - .3 - .68 * sqrt(fract(iO.w * 37.)))); float an = iO.w * 6.2832; mat2 rm = mat2(cos(an), sin(an), -sin(an), cos(an)); vec3 bp = position; float t = aB.x;
 float eye = distance(cameraPosition.xz, g); bp.x *= max(1., eye * .17); bp.y *= len; bp.z = aB.y * t * t * len * .9; float ba = aB.z * 17. + iO.w * 9.; bp.xz = mat2(cos(ba), sin(ba), -sin(ba), cos(ba)) * bp.xz + rm * aB.zw; bp.xz += vec2(sin(uTime * 2.1 + g.x * .7), cos(uTime * 1.7 + g.y * .6)) * .12 * len * t * t;
 vec3 transformed = vec3(g.x, pvH(g), g.y) + bp; if (len < .012) transformed = vec3(0., -900., 0.); vG = turfTint(g, m1, m2) * mix(mix(.55, 1.2, t), .82, smoothstep(.25, .95, cd / uR)) * (.75 + .5 * iO.z); vGr = vec2(t, 0.);`.replace('turfTint(g, m1, m2)', 'tint(m1, m2)') },
    fp: 'varying vec3 vG; varying vec2 vGr;', f: { map_fragment: 'diffuseColor.rgb = vG;', normal_fragment_begin: 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal; float faceDirection = 1.;', lights_fragment_end: `#include <lights_fragment_end>\n { vec3 sd = normalize(mat3(viewMatrix) * ${f3(SUN.toArray())}); reflectedLight.directDiffuse += directLight.color * vG * vec3(1.05, 1., .5) * vGr.x * (.04 + .22 * pow(max(dot(-geometryViewDir, sd), 0.), 3.)); reflectedLight.directSpecular *= .12; reflectedLight.indirectSpecular *= .2; }` } });
  { const base = tuftMat.onBeforeCompile; tuftMat.onBeforeCompile = s => { base(s); s.vertexShader = 'vec3 tint(vec4 m1, vec4 m2){ float dry = smoothstep(.42, .72, m1.r * .55 + m2.g * .45); return mix(vec3(.078, .112, .022), vec3(.235, .185, .07), dry * .4) * (.8 + .4 * m2.r); }\n' + s.vertexShader; }; }
  function buildTufts() { if (tufts) { group.remove(tufts); tufts.geometry.dispose(); tufts = null; } if (!q.tufts) return; const r = rng(3), pos = [], ab = [], id = []; let v = 0; for (let b = 0; b < q.blades; b++) { const ox = (r() - .5) * .3, oz = (r() - .5) * .3, h = .65 + r() * .6, w = .0032 + r() * .002, ln = (r() - .3) * 1.3; for (const [e, t] of [[-1, 0], [1, 0], [-.75, .5], [.75, .5], [0, 1]]) { pos.push(e * w, t * h, 0); ab.push(t, ln, ox, oz); } id.push(v, v + 1, v + 2, v + 1, v + 3, v + 2, v + 2, v + 3, v + 4); v += 5; }
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => i % 3 === 1 ? 1 : 0), 3)); g.setAttribute('aB', new THREE.Float32BufferAttribute(ab, 4)); g.setIndex(id); const io = new Float32Array(q.tufts * 4); for (let i = 0; i < io.length; i++) io[i] = r(); g.setAttribute('iO', new THREE.InstancedBufferAttribute(io, 4)); g.instanceCount = q.tufts; tufts = new THREE.Mesh(g, tuftMat); tufts.frustumCulled = false; tufts.receiveShadow = true; group.add(tufts); }
  buildTufts();

  /* ---------- per frame ---------- */
  const focus = { x: P[0].x, y: P[0].y, z: P[0].z, h: P[0].h, speed: 0 }, camDir = new V3(); let time = 0, baked = false;
  function bakeFar() { const hidden = scene.children.filter(c => c !== group && c.visible && !c.isCamera); hidden.forEach(c => c.visible = false); const rt = new THREE.WebGLRenderTarget(4, 4), c = new THREE.PerspectiveCamera(50, 1, .1, 10), old = renderer.getRenderTarget(); c.position.set(0, 900, 0); c.lookAt(0, 2000, 1); const nm = nearMeshes.map(m => m.visible); scene.updateMatrixWorld(true); suns[2].shadow.needsUpdate = true; suns[0].shadow.autoUpdate = suns[1].shadow.autoUpdate = false; renderer.setRenderTarget(rt); renderer.render(scene, c); renderer.setRenderTarget(old); suns[0].shadow.autoUpdate = suns[1].shadow.autoUpdate = true; hidden.forEach(o => o.visible = true); nearMeshes.forEach((m, i) => m.visible = nm[i]); rt.dispose(); baked = true; }
  const api = {
    envMap, sunDirection: SUN.clone(), sunColor: new C3(...SUN_COL), focus, group, fog,
    update(dt, camera, f) { time += dt; U.uTime.value = time % 1000; uDrift.value = .25 * Math.sin(time * .003); if (f) Object.assign(focus, f); if (!baked) bakeFar();
      const s = Math.sin(focus.h), c = Math.cos(focus.h); aim(suns[0], focus.x + s * 9, focus.y, focus.z + c * 9, HALFBOX[0], q.s0); aim(suns[1], focus.x + s * 62, focus.y, focus.z + c * 62, HALFBOX[1], q.s1);
      camera.updateMatrixWorld(); const p = camera.matrixWorld.elements; camera.getWorldDirection(camDir); const cl = Math.hypot(camDir.x, camDir.z) || 1; GU.uC.value.set(p[12] + camDir.x / cl * q.tuftR * .72, p[14] + camDir.z / cl * q.tuftR * .72); updateNear(new V3(p[12], p[13], p[14]));
      const zoom = Math.tan(camera.fov * .00873) / .554 / q.tyres; for (const m of tyreWalls) { const b = m.boundingSphere, d = Math.max(0, Math.hypot(b.center.x - p[12], b.center.z - p[14]) - b.radius) * zoom; m.geometry = tyreG[d < 22 ? 0 : d < 75 ? 1 : 2]; } },
    setLights(n) { lampMat.forEach((m, i) => { m.emissiveIntensity = i < n ? 5 : 0; }); },
    setQuality(name) { if (!Q[name] || Q[name] === q) return; q = Q[name]; shadowSetup(); baked = false; TU.uNear.value = q.near; GU.uR.value = q.tuftR; buildTufts(); lastTree.set(1e9, 0, 0); crowdMesh.geometry.instanceCount = crowdMesh.userData.n * q.crowd | 0; treeMeshes.forEach(m => m.geometry.instanceCount = m.userData.n * q.trees | 0); },
    stats: { trees: trees.length, people: crowd.length },
  };
  group.traverse(o => { if (o.isMesh && !o.isInstancedMesh) o.updateMatrix(); });
  return api;
}
