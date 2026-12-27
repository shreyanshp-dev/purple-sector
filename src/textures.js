// Procedural texture baking. Everything is generated at start-up, on the GPU where possible. No image files.
import * as THREE from 'three';

export const NOISE = /* glsl */`
float h11(float p){ p = fract(p * .1031); p *= p + 33.33; return fract(p * (p + p)); }
float h21(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 h22(vec2 p){ vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
// Value noise that repeats every "n" cells
float tn(vec2 p, float n){ vec2 i = floor(p), f = fract(p); f = f*f*f*(f*(f*6.-15.)+10.);
  vec2 a = mod(i, n), b = mod(i + 1., n);
  return mix(mix(h21(a), h21(vec2(b.x, a.y)), f.x), mix(h21(vec2(a.x, b.y)), h21(b), f.x), f.y); }
float tfbm(vec2 uv, float n, int oct){ float s = 0., a = .5, t = 0.; for (int i = 0; i < 9; i++) { if (i >= oct) break; s += a * tn(uv * n + float(i) * 7., n); t += a; a *= .5; n *= 2.; } return s / t; }
// Repeating Voronoi: x = nearest distance, y = second nearest, z = random id of nearest cell
vec3 tv(vec2 uv, float n){ vec2 p = uv * n, i = floor(p), f = fract(p); float a = 9., b = 9., id = 0.;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(x, y), c = mod(i + g, n), o = h22(c + n) * .86 + .07; float d = length(g + o - f);
    if (d < a) { b = a; a = d; id = h21(c + 3.7 * n); } else if (d < b) b = d; }
  return vec3(a, b, id); }
`;

const VERT = 'varying vec2 vUv; void main(){ vUv = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }';
const tri = new THREE.BufferGeometry();
tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

export function fullscreen(renderer, material, target) {
  const mesh = new THREE.Mesh(tri, material), old = renderer.getRenderTarget(), sm = renderer.shadowMap.autoUpdate;
  mesh.frustumCulled = false; renderer.shadowMap.autoUpdate = false;
  renderer.setRenderTarget(target); renderer.render(mesh, cam); renderer.setRenderTarget(old);
  renderer.shadowMap.autoUpdate = sm;
}

export function bake(renderer, w, h, frag, { type = THREE.UnsignedByteType, mips = true, uniforms = {}, wrap = THREE.RepeatWrapping, wrapT = wrap } = {}) {
  const rt = new THREE.WebGLRenderTarget(w, h, { type, depthBuffer: false, generateMipmaps: mips, minFilter: mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter, magFilter: THREE.LinearFilter, wrapS: wrap, wrapT });
  rt.texture.anisotropy = mips ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : 1;
  const m = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: 'varying vec2 vUv;\n' + NOISE + frag, uniforms, depthTest: false, depthWrite: false, toneMapped: false });
  fullscreen(renderer, m, rt);
  m.dispose();
  rt.texture.userData.target = rt;
  return rt.texture;
}

// Surface textures share one layout: RG = normal xy, B = brightness, A = second channel (roughness or hue)
const surface = (body, bump) => body + `
void main(){ float e = 1. / RES; vec2 bc, t; float h = H(vUv, bc); float hx = H(vUv + vec2(e, 0.), t), hy = H(vUv + vec2(0., e), t);
  vec3 n = normalize(vec3((h - hx) * ${bump}, (h - hy) * ${bump}, 1.)); gl_FragColor = vec4(n.xy * .5 + .5, bc); }`;

export function surfaceTextures(renderer, quality) {
  const R = quality === 'low' ? 1024 : 2048, res = r => `#define RES ${r}.\n`;
  // 2 m tile. Bound aggregate: big stones, chippings, sand, open pores.
  const asphalt = bake(renderer, R, R, res(R) + surface(`
float H(vec2 uv, out vec2 bc){
  vec2 q = uv + (vec2(tn(uv * 40., 40.), tn(uv * 40. + 9., 40.)) - .5) * .006;
  vec3 a = tv(q, 130.), b = tv(q + .37, 260.), c = tv(q + .71, 460.);
  float big = smoothstep(.52, .12, a.x) * step(.42, a.z), mid = smoothstep(.55, .1, b.x) * step(.3, b.z), sm = smoothstep(.6, .1, c.x);
  float wear = tfbm(uv, 6., 5);
  float pore = smoothstep(.62, .82, tfbm(uv + .3, 70., 4));
  float h = max(max(big * (.75 + .25 * a.z), mid * (.5 + .35 * b.z)), sm * .42) - pore * .55;
  float tone = big > .35 ? mix(.45, 1., fract(a.z * 7.3)) : mid > .3 ? mix(.38, .8, fract(b.z * 9.1)) : .34 + .16 * c.z;
  bc.x = clamp(tone * (.55 + .45 * clamp(h + .3, 0., 1.)) * (.85 + .3 * wear) - pore * .2, 0., 1.);
  bc.y = clamp(.92 - .22 * big * a.z + .1 * pore - .1 * wear, 0., 1.);
  return h; }`, '1.5'));
  // 2.2 m tile. Matted turf seen from above: many short strokes at random angles.
  const grass = bake(renderer, R, R, res(R) + surface(`
float lay(vec2 uv, float n, float k, inout float hue){ vec2 p = uv * n, i = floor(p), f = fract(p); float m = 0.;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(x, y), c = mod(i + g, n); vec2 r = h22(c + k); float an = h21(c + k * 3.1) * 6.283;
    vec2 d = f - g - r, dir = vec2(cos(an), sin(an)); float u = dot(d, dir), v = dot(d, vec2(-dir.y, dir.x)) + u * u * .35;
    float w = .085 * (1. - smoothstep(-.1, .8, u)) + .001; float s = (1. - smoothstep(w * .15, w, abs(v))) * smoothstep(-.75, -.4, u) * (1. - smoothstep(.5, .85, u));
    float hh = s * (.45 + .55 * h21(c + k * 5.7)) * (.6 + .4 * u); if (hh > m) { m = hh; hue = h21(c + k * 9.); } }
  return m; }
float H(vec2 uv, out vec2 bc){ float hue = .5, h = 0.;
  for (int k = 0; k < 5; k++) { float hu = .5; float l = lay(uv, 34. + float(k) * 7., float(k) * 11. + 2., hu) * (.6 + float(k) * .1); if (l > h) { h = l; hue = hu; } }
  float c = tfbm(uv, 7., 5); bc = vec2(clamp(.12 + h * .95 + (c - .5) * .35, 0., 1.), clamp(hue * .6 + c * .4, 0., 1.)); return h * .8 + c * .3; }`, '2.6'));
  // 1.6 m tile. Rounded pebbles, several sizes.
  const gravel = bake(renderer, R / 2, R / 2, res(R / 2) + surface(`
float dome(float d, float r){ return sqrt(max(0., 1. - d * d / (r * r))); }
float H(vec2 uv, out vec2 bc){ vec2 q = uv + (vec2(tn(uv * 30., 30.), tn(uv * 30. + 5., 30.)) - .5) * .02; vec3 a = tv(q, 42.), b = tv(q + .4, 78.), c = tv(q + .8, 150.);
  float A = dome(a.x, .56) * step(.35, a.z), B = dome(b.x, .56) * .62, C = dome(c.x, .6) * .32;
  float h = max(A, max(B, C)); float id = A >= h ? a.z : B >= h ? b.z : c.z; bc = vec2(clamp((.35 + .65 * fract(id * 13.7)) * (.35 + .65 * smoothstep(0., .6, h)), 0., 1.), fract(id * 5.3)); return h; }`, '3.2'));
  // General purpose noise: R large blotches, G independent blotches, B fine wear, A streaks
  const macro = bake(renderer, 1024, 1024, `void main(){ gl_FragColor = vec4(tfbm(vUv, 5., 8), tfbm(vUv + .37, 9., 7), tfbm(vUv + .11, 48., 5), tfbm(vUv, 24., 4)); }`);
  // 8 m tile. R = cracks, G = crack bands, B = scattered dark specks (rubber marbles, stones), A = scratches
  const wear = bake(renderer, 1024, 1024, `void main(){ vec2 w = vUv + (vec2(tfbm(vUv, 8., 6), tfbm(vUv + .5, 8., 6)) - .5) * .16; vec3 v = tv(w, 5.), u = tv(w + .3, 17.);
    float gate = smoothstep(.45, .62, tfbm(vUv + .21, 4., 4)); float c1 = 1. - smoothstep(.0, .022, v.y - v.x), c2 = (1. - smoothstep(.0, .05, u.y - u.x)) * smoothstep(.55, .7, tfbm(vUv + .77, 6., 4));
    vec3 s = tv(vUv, 150.); float sp = (1. - smoothstep(.1, .22, s.x)) * step(.8, s.z);
    vec2 q = vec2(vUv.x * 6., vUv.y * 190.); gl_FragColor = vec4(max(c1, c2 * .7) * gate, 1. - smoothstep(.0, .05, v.y - v.x), sp, pow(tn(q, 190.), 3.)); }`);
  return { asphalt, grass, gravel, macro, wear };
}

export function rng(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function canvas(w, h, draw, renderer, o = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  if (o.repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}

// Quadrants: top-left broad leaves, top-right needles, bottom-left bark, bottom-right small leaves
export function foliageAtlas(renderer) {
  const r = rng(11);
  return canvas(1024, 1024, x => {
    const leafy = (ox, oy, n, len, wid, hue) => {
      x.save(); x.beginPath(); x.rect(ox + 6, oy + 6, 500, 500); x.clip();
      for (let b = 0; b < 9; b++) { x.strokeStyle = '#4a3b28'; x.lineWidth = 3; x.beginPath(); x.moveTo(ox + 256, oy + 256); const a = b / 9 * 6.283 + r(); x.quadraticCurveTo(ox + 256 + Math.cos(a) * 90, oy + 256 + Math.sin(a) * 90, ox + 256 + Math.cos(a + .3) * 200, oy + 256 + Math.sin(a + .3) * 200); x.stroke(); }
      for (let i = 0; i < n; i++) {
        const a = r() * 6.283, d = Math.pow(r(), .62) * 226 * (.72 + .28 * Math.sin(a * 5 + ox)), s = .65 + r() * .7;
        x.save(); x.translate(ox + 256 + Math.cos(a) * d, oy + 256 + Math.sin(a) * d); x.rotate(a + (r() - .5) * 2.2); x.scale(1, .55 + r() * .6);
        const L = 20 + i / n * 24 + r() * 9; x.fillStyle = `hsl(${hue + r() * 22},${24 + r() * 16}%,${L * .82}%)`;
        x.beginPath(); x.moveTo(-len * s, 0); x.quadraticCurveTo(0, -wid * s, len * s, 0); x.quadraticCurveTo(0, wid * s, -len * s, 0); x.fill();
        x.strokeStyle = `hsla(${hue + 5},35%,${L + 12}%,.7)`; x.lineWidth = 1; x.beginPath(); x.moveTo(-len * s, 0); x.lineTo(len * s, 0); x.stroke(); x.restore();
      }
      x.restore();
    };
    leafy(0, 0, 1150, 11.5, 7, 72);
    leafy(512, 512, 1100, 9.5, 6.5, 64);
    x.save(); x.beginPath(); x.rect(518, 6, 500, 500); x.clip();
    const twig = (px, py, a, len, w) => {
      const ex = px + Math.cos(a) * len, ey = py + Math.sin(a) * len; x.strokeStyle = '#4b3a28'; x.lineWidth = w; x.beginPath(); x.moveTo(px, py); x.lineTo(ex, ey); x.stroke();
      for (let i = 0; i < len / 1.5; i++) { const t = i / (len / 1.5), q = a + (i % 2 ? 1 : -1) * (.65 + r() * .5), l = (13 + r() * 9) * (1 - t * .45);
        x.strokeStyle = `hsl(${78 + r() * 30},${18 + r() * 14}%,${13 + r() * 19}%)`; x.lineWidth = 1.7; const sx = px + (ex - px) * t, sy = py + (ey - py) * t; x.beginPath(); x.moveTo(sx, sy); x.lineTo(sx + Math.cos(q) * l, sy + Math.sin(q) * l); x.stroke(); }
    };
    for (let i = 0; i < 26; i++) { const t = i / 26, sgn = i % 2 ? 1 : -1; twig(526 + t * 430, 256, sgn * (.75 + r() * .3), (1 - t * .75) * 235 * (.75 + r() * .3), 3); }
    twig(520, 256, 0, 480, 6); x.restore();
    x.fillStyle = '#4b443b'; x.fillRect(0, 512, 512, 512);
    for (let i = 0; i < 2600; i++) { const L = 14 + r() * 32; x.fillStyle = `hsla(${28 + r() * 12},${6 + r() * 9}%,${L}%,.55)`; x.fillRect(r() * 505, 516 + r() * 440, 2 + r() * 5, 14 + r() * 60); }
    x.clearRect(0, 506, 512, 6); x.clearRect(508, 512, 4, 512);
  }, renderer);
}

// Invented sponsors. None is meant to be a real company.
const ADS = [['KORVANE', '#0b1f3a', '#f3f4f1', '800'], ['OSTREL TYRES', '#e9b50b', '#141210', '900'], ['ZEPHYRA AIR', '#f1f0ea', '#0f4c8a', '600'], ['TARN & PELL', '#143d2c', '#e8dfc6', '500'], ['LUMIVOLT', '#101014', '#62e0b8', '800'], ['BRASKO', '#b3161f', '#ffffff', '900'], ['QUILLONNE', '#ececec', '#17171b', '400'], ['VANTRO FUEL', '#d9480f', '#fff6ea', '800'],
  ['PURPLE SECTOR', '#5a14a0', '#ffffff', '900'], ['MIRREN VALE', '#f3efe6', '#7a1230', '600'], ['NORDELVE', '#123c52', '#f2c14e', '700'], ['HEXAPLY', '#1b1b1f', '#ff5a36', '800'], ['SOLENNE', '#faf7f0', '#c08a1e', '400'], ['DRAYCOTT RAIL', '#2b2f36', '#ffffff', '700'], ['AQUIFOR', '#0a6c8c', '#ffffff', '800'], ['PURPLE SECTOR', '#f4f2f6', '#5a14a0', '900']];
export function adAtlas(renderer) {
  const r = rng(5);
  return canvas(2048, 1024, x => {
    ADS.forEach(([t, bg, fg, w], i) => {
      const X = (i % 2) * 1024, Y = (i >> 1) * 128; x.fillStyle = bg; x.fillRect(X, Y, 1024, 128); x.save(); x.beginPath(); x.rect(X, Y, 1024, 128); x.clip();
      x.fillStyle = fg; const k = i % 4;
      if (k === 0) for (let j = 0; j < 3; j++) { x.beginPath(); x.moveTo(X + 60 + j * 26, Y + 100); x.lineTo(X + 88 + j * 26, Y + 28); x.lineTo(X + 104 + j * 26, Y + 28); x.lineTo(X + 76 + j * 26, Y + 100); x.fill(); }
      if (k === 1) { x.beginPath(); x.arc(X + 100, Y + 64, 38, 0, 7); x.arc(X + 100, Y + 64, 20, 0, 7, true); x.fill('evenodd'); }
      if (k === 2) { x.beginPath(); x.moveTo(X + 55, Y + 92); x.lineTo(X + 105, Y + 26); x.lineTo(X + 155, Y + 92); x.lineTo(X + 105, Y + 70); x.fill(); }
      if (k === 3) { x.fillRect(X + 62, Y + 38, 80, 12); x.fillRect(X + 62, Y + 58, 56, 12); x.fillRect(X + 62, Y + 78, 80, 12); }
      x.font = `${i % 3 === 1 ? 'italic ' : ''}${w} 84px "Arial Narrow","Helvetica Neue",Arial,sans-serif`; x.textBaseline = 'middle'; x.textAlign = 'center'; if ('letterSpacing' in x) x.letterSpacing = '7px'; x.fillText(t, X + 570, Y + 69, 780);
      for (let j = 0; j < 240; j++) { x.fillStyle = `rgba(${r() < .6 ? '40,34,28' : '230,225,215'},${r() * .1})`; x.fillRect(X + r() * 1024, Y + r() * 128, 2 + r() * 60, 1 + r() * 4); }
      const g = x.createLinearGradient(0, Y, 0, Y + 128); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(.75, 'rgba(50,40,30,.05)'); g.addColorStop(1, 'rgba(50,40,30,.42)'); x.fillStyle = g; x.fillRect(X, Y, 1024, 128); x.restore();
    });
  }, renderer);
}
export function boardAtlas(renderer) {
  return canvas(512, 128, x => { ['200', '150', '100', '50'].forEach((t, i) => { x.fillStyle = '#f4f3ee'; x.fillRect(i * 128, 0, 128, 128); x.strokeStyle = '#15151a'; x.lineWidth = 8; x.strokeRect(i * 128 + 6, 6, 116, 116); x.fillStyle = '#15151a'; x.font = '900 58px Arial,sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(t, i * 128 + 64, 68); }); }, renderer);
}
// 8 x 4 people, 128 x 256 px each, feet at the bottom of the cell
export function crowdAtlas(renderer) {
  const r = rng(23), skin = ['#f0c8a4', '#dba982', '#b97f57', '#8a5a3b', '#5c3a26'], cloth = ['#c9c6be', '#8f2c30', '#27385a', '#23262b', '#b98a35', '#4a2a6e', '#d6d6d6', '#34503f', '#6d757d', '#2c2f35', '#93a7b5', '#3a2f2a', '#54504a', '#1b1c20'], hair = ['#1c1512', '#3b2718', '#7a5632', '#b99a66', '#8b8580'];
  return canvas(1024, 1024, x => {
    for (let i = 0; i < 32; i++) {
      const pick = a => a[r() * a.length | 0], c = pick(cloth), s = pick(skin), lean = (r() - .5) * 10; x.lineCap = 'round';
      x.save(); x.translate((i % 8) * 128 + 64, (i >> 3) * 256 + 250);
      x.strokeStyle = pick(['#26303f', '#3b3a38', '#8b7d68']); x.lineWidth = 23; x.beginPath(); x.moveTo(-15, -92); x.lineTo(-19, -10); x.moveTo(15, -92); x.lineTo(19, -10); x.stroke();
      x.fillStyle = c; x.beginPath(); x.moveTo(-31, -178); x.quadraticCurveTo(lean, -192, 31, -178); x.lineTo(27, -86); x.lineTo(-27, -86); x.fill();
      const up = r(); x.strokeStyle = c; x.lineWidth = 15; x.beginPath(); x.moveTo(-28, -170); if (up > .82) x.lineTo(-44, -214); else x.lineTo(-36, -122); x.moveTo(28, -170); if (up > .72) x.lineTo(42, -212); else x.lineTo(35, -122); x.stroke();
      x.strokeStyle = s; x.lineWidth = 11; x.beginPath(); if (up <= .82) { x.moveTo(-36, -122); x.lineTo(-18, -104); } else { x.moveTo(-44, -214); x.lineTo(-42, -226); } if (up <= .72) { x.moveTo(35, -122); x.lineTo(16, -106); } else { x.moveTo(42, -212); x.lineTo(40, -226); } x.stroke();
      x.fillStyle = s; x.fillRect(lean - 7, -196, 14, 16); x.beginPath(); x.ellipse(lean, -211, 15, 19, 0, 0, 7); x.fill(); x.fillStyle = r() < .42 ? pick(cloth) : pick(hair); x.beginPath(); x.ellipse(lean, -218, 16.5, 15, 0, 3.14, 6.283); x.fill(); if (r() < .3) x.fillRect(lean - 19, -220, 38, 5);
      const sh = x.createLinearGradient(-44, 0, 44, 0); sh.addColorStop(0, 'rgba(255,255,255,.12)'); sh.addColorStop(1, 'rgba(0,0,0,.4)'); x.globalCompositeOperation = 'source-atop'; x.fillStyle = sh; x.fillRect(-50, -236, 100, 230);
      x.restore();
    }
  }, renderer);
}
export function fenceTexture(renderer) {
  return canvas(256, 256, x => { x.clearRect(0, 0, 256, 256); x.strokeStyle = 'rgba(150,152,150,.95)'; x.lineWidth = 3.2; for (let i = -4; i < 9; i++) { x.beginPath(); x.moveTo(i * 64, 0); x.lineTo(i * 64 + 256, 256); x.moveTo(i * 64, 256); x.lineTo(i * 64 + 256, 0); x.stroke(); } }, renderer, { repeat: true });
}
