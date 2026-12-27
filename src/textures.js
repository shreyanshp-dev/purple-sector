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

// Quadrants: top-left broad leaves, top-right needles, bottom-left bark, bottom-right small leaves.
// Drawn on a canvas, then copied on the GPU with leaf colour spread under the transparent parts, so no dark fringes appear at a distance.
export function foliageAtlas(renderer) {
  const r = rng(11);
  const src = canvas(2048, 2048, x => {
    const spray = (ox, oy, len, wid, hue, twigs, per) => { const cx = ox + 512, cy = oy + 512;
      x.save(); x.beginPath(); x.rect(ox + 8, oy + 8, 1008, 1008); x.clip(); x.lineCap = 'round';
      const leaf = (px, py, a, k, L) => { const l = len * k, w = wid * k * (.55 + r() * .5); x.save(); x.translate(px, py); x.rotate(a); x.fillStyle = `hsl(${hue + r() * 20},${22 + r() * 17}%,${L}%)`;
        x.beginPath(); x.moveTo(0, 0); x.quadraticCurveTo(l * .45, -w, l, 0); x.quadraticCurveTo(l * .45, w, 0, 0); x.fill(); x.fillStyle = `hsla(${hue + 6},28%,${L + 9}%,.5)`; x.beginPath(); x.moveTo(0, 0); x.quadraticCurveTo(l * .45, -w, l, 0); x.fill(); x.restore(); };
      for (let layer = 0; layer < 3; layer++) for (let b = 0; b < twigs; b++) {
        const a0 = (b + r() * .8) / twigs * 6.283 + layer, R = (170 + r() * 330) * (1 - layer * .05), bend = (r() - .5) * 2, q0 = r() * 150; let px = cx + Math.cos(a0 + 1) * q0, py = cy + Math.sin(a0 + 1) * q0, a = a0; const n = 12, st = R / n;
        for (let i = 0; i < n; i++) { const qx = px + Math.cos(a) * st, qy = py + Math.sin(a) * st; if (layer < 2) { x.strokeStyle = '#40382a'; x.lineWidth = 5 * (1 - i / n) + 1; x.beginPath(); x.moveTo(px, py); x.lineTo(qx, qy); x.stroke(); }
          for (let k = 0; k < per; k++) { const sd = k % 2 ? 1 : -1, t = r(), off = r() * r() * 46; leaf(px + (qx - px) * t + Math.cos(a + sd * 1.3) * off, py + (qy - py) * t + Math.sin(a + sd * 1.3) * off, a + sd * (.5 + r() * .9), .7 + r() * .6, 9 + layer * 8 + r() * 17); }
          px = qx; py = qy; a += bend / n + (r() - .5) * .22; }
      }
      x.restore();
    };
    spray(0, 0, 34, 12, 72, 9, 3);
    spray(1024, 1024, 25, 10, 64, 10, 4);
    // Needles: one hanging bough, stem at the left edge, with drooping side shoots
    x.save(); x.beginPath(); x.rect(1032, 8, 1008, 1008); x.clip(); x.lineCap = 'round';
    const shoot = (px, py, a, len, w, L) => { let cx = px, cy = py; const n = Math.max(4, len / 26 | 0), st = len / n; for (let i = 0; i < n; i++) { const t = i / n, ex = cx + Math.cos(a) * st, ey = cy + Math.sin(a) * st; x.strokeStyle = '#463a2b'; x.lineWidth = w * (1 - t * .7); x.beginPath(); x.moveTo(cx, cy); x.lineTo(ex, ey); x.stroke();
        for (let k = 0; k < st / 2.4; k++) { const u = r(), q = a + (k % 2 ? 1 : -1) * (.45 + r() * .75), l = (17 + r() * 15) * (1 - t * .35); x.strokeStyle = `hsl(${76 + r() * 30},${15 + r() * 15}%,${L + r() * 16}%)`; x.lineWidth = 2.6; const sx = cx + (ex - cx) * u, sy = cy + (ey - cy) * u; x.beginPath(); x.moveTo(sx, sy); x.lineTo(sx + Math.cos(q) * l, sy + Math.sin(q) * l); x.stroke(); } cx = ex; cy = ey; a += (r() - .5) * .2; } };
    for (let l = 0; l < 2; l++) for (let i = 0; i < 24; i++) { const t = (i + r()) / 24, sg = i % 2 ? 1 : -1; shoot(1040 + t * 860, 512 + (r() - .5) * 30, sg * (.55 + r() * .65), Math.sin(Math.min(1, t * 2.2 + .25) * 1.57) * (1 - t * .72) * 440 * (.55 + r() * .6), 5, 10 + l * 8); }
    shoot(1036, 512, 0, 960, 10, 17); x.restore();
    x.fillStyle = '#4b443b'; x.fillRect(0, 1024, 1024, 1024);
    for (let i = 0; i < 2600; i++) { const L = 14 + r() * 32; x.fillStyle = `hsla(${28 + r() * 12},${6 + r() * 9}%,${L}%,.55)`; x.fillRect(r() * 1010, 1032 + r() * 880, 4 + r() * 9, 28 + r() * 120); }
    x.clearRect(0, 1016, 1024, 8); x.clearRect(1016, 1024, 8, 1024);
  }, renderer);
  src.generateMipmaps = false; src.minFilter = THREE.LinearFilter;
  const out = bake(renderer, 2048, 2048, 'uniform sampler2D t; void main(){ vec4 c = texture2D(t, vUv); vec3 base = vUv.x > .5 && vUv.y > .5 ? vec3(.052, .062, .03) : vec3(.075, .092, .034); gl_FragColor = vec4(sqrt(mix(base, c.rgb, smoothstep(.2, .8, c.a))), c.a); }', { uniforms: { t: { value: src } } });
  src.dispose(); return out;
}

// Invented sponsors. None is meant to be a real company.
const ADS = [['KORVANE', '#0b1f3a', '#f3f4f1', '800'], ['OSTREL TYRES', '#e9b50b', '#141210', '900'], ['ZEPHYRA AIR', '#f1f0ea', '#0f4c8a', '600'], ['TARN & PELL', '#143d2c', '#e8dfc6', '500'], ['GLIMMERWICK', '#101014', '#62e0b8', '800'], ['BRASKO', '#b3161f', '#ffffff', '900'], ['QUILLONNE', '#ececec', '#17171b', '400'], ['TOLVERRAN', '#d9480f', '#fff6ea', '800'],
  ['PURPLE SECTOR', '#5a14a0', '#ffffff', '900'], ['MIRREN VALE', '#f3efe6', '#7a1230', '600'], ['NORDELVE', '#123c52', '#f2c14e', '700'], ['OKKENDRY', '#1b1b1f', '#ff5a36', '800'], ['ISOLDENE', '#faf7f0', '#c08a1e', '400'], ['DRAYCOTT RAIL', '#2b2f36', '#ffffff', '700'], ['HARROWMERE', '#0a6c8c', '#ffffff', '800'], ['PURPLE SECTOR', '#f4f2f6', '#5a14a0', '900']];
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
// 8 x 4 people, each 1.2 x 2.4 m, feet at the bottom of the cell. Little 3D figures are posed and drawn once.
// Cells come in pairs (2k, 2k + 1): the same person with the arms moved. 0-19 sit, 20-31 stand.
// normal: x, y, shade, coverage (z follows, since every surface faces the viewer). mask: r top, g skin, b trousers, none of them hair.
export function peopleAtlas(renderer) {
  const V = (x, y, z) => new THREE.Vector3(x, y, z), TOP = [1, 0, 0], SKIN = [0, 1, 0], LEG = [0, 0, 1], HAIR = [0, 0, 0];
  function figure(seed, sit, arms) {
    const r = rng(seed * 77 + 5), pos = [], nor = [], col = [], X = V(), Y = V(), D = V();
    const part = (a, b, ra, rb, c, flat = 1) => { D.copy(b).sub(a); const len = D.length() || .001; D.normalize(); X.set(D.y, -D.x, .001).normalize(); if (Math.abs(D.y) > .7) X.set(1, 0, 0).addScaledVector(D, -D.x).normalize(); Y.crossVectors(D, X); const rows = [[-.9, .35], [-.5, .85], [0, 1], [1, 1], [1.5, .85], [1.9, .35]], S = 10, g = [];
      for (const [t, k] of rows) { const u = Math.min(1, Math.max(0, t)), R = ra + (rb - ra) * u, off = t < 0 ? t * ra : t > 1 ? len + (t - 1) * rb : len * t, line = []; for (let i = 0; i <= S; i++) { const an = i / S * 6.2832, n = X.clone().multiplyScalar(Math.cos(an)).addScaledVector(Y, Math.sin(an) * flat), p = a.clone().addScaledVector(D, off).addScaledVector(n, R * k); line.push([p, n.clone().multiplyScalar(k).addScaledVector(D, t < 0 ? -(1 - k * .8) : t > 1 ? 1 - k * .8 : 0).normalize()]); } g.push(line); }
      for (let q = 0; q < rows.length - 1; q++) for (let i = 0; i < S; i++) for (const [m, n] of [[q, i], [q, i + 1], [q + 1, i + 1], [q, i], [q + 1, i + 1], [q + 1, i]]) { const [p, w] = g[m][n]; pos.push(p.x, p.y, p.z); nor.push(w.x, w.y, w.z); col.push(...c); } };
    const f = .94 + r() * .12, wide = .9 + r() * .35, hip = sit ? .47 : .92, lean = sit ? r() * .28 - .04 : (r() - .5) * .08, tw = (r() - .5) * .12, neck = V(tw * .4, hip + .54, lean), sh = .2 * wide, skirt = r() < .3;
    for (const e of [-1, 1]) { const h = V(e * .1, hip, 0), sp = .08 + r() * .1; if (sit) { const k = V(e * (.1 + sp * .7), .5, .42), a = V(e * (.09 + sp * .5), .08, .36 + r() * .1); part(h, k, .095 * wide, .075, LEG); part(k, a, .07, .05, skirt ? SKIN : LEG); part(a, V(a.x, .05, a.z + .14), .05, .045, HAIR); } else { const k = V(e * (.09 + sp * .3), .5, .02 + r() * .05), a = V(e * (.09 + sp * .5), .09, -.02); part(h, k, .1 * wide, .07, LEG); part(k, a, .065, .048, skirt ? SKIN : LEG); part(a, V(a.x, .05, a.z + .15), .05, .045, HAIR); } }
    part(V(0, hip + .04, 0), V(0, hip + .24, lean * .4), .15 * wide, .15 * wide, TOP, .75); part(V(0, hip + .24, lean * .4), V(0, hip + .43, lean * .9), .165 * wide, .15 * wide, TOP, .7); part(V(-sh * .75, hip + .49, lean), V(sh * .75, hip + .49, lean), .075, .075, TOP);
    const mode = r() * 6 | 0; for (const e of [-1, 1]) { const s = V(e * sh, hip + .49, lean); let el, ha; const up = arms && mode < 5;
      if (up && mode === 0) { el = V(e * (sh + .12), hip + .74, lean + .05); ha = V(e * (sh + .03), hip + 1.02, lean + .06); }                    // cheer
      else if (mode === 1) { el = V(e * (sh + .08), hip + .3, lean + .16); ha = V(e * (arms ? .035 : .12), hip + .42, lean + .33); }                // clap
      else if (mode === 2 && e > 0) { el = V(e * (sh + .06), hip + .36, lean + .2); ha = V(e * .08, hip + (arms ? .66 : .5), lean + .32); }          // phone
      else if (up && mode === 3 && e > 0) { el = V(e * (sh + .16), hip + .68, lean + .03); ha = V(e * (sh + .2), hip + .95, lean + .08); }           // wave
      else if (sit) { el = V(e * (sh + .07), hip + .24, lean + .1); ha = V(e * (.1 + (arms ? .05 : 0)), hip + .1, lean + .32); }
      else if (mode === 4) { el = V(e * (sh + .1), hip + .22, lean + .06); ha = V(-e * (.06), hip + (arms ? .3 : .26), lean + .2); }                 // folded
      else { el = V(e * (sh + .07), hip + .2, lean - .02); ha = V(e * (sh + .06), hip - .04, lean + .08); }
      const bare = r() < .6; part(s, el, .057, .048, TOP); part(el, ha, .043, .034, bare ? SKIN : TOP); part(ha, ha.clone().add(V(0, .03, .03)), .042, .035, SKIN); if (mode === 2 && e > 0) part(ha.clone().add(V(-.02, .05, .04)), ha.clone().add(V(-.02, .13, .04)), .03, .03, HAIR); }
    const hd = V(neck.x + (r() - .5) * .05, neck.y + .17, neck.z + .02); part(neck.clone().add(V(0, -.02, 0)), hd, .05, .05, SKIN); part(hd.clone().add(V(0, -.045, .012)), hd.clone().add(V(0, .045, 0)), .078, .09, SKIN);
    const hat = r(); if (hat < .34) { part(hd.clone().add(V(0, .065, -.005)), hd.clone().add(V(0, .08, -.005)), .1, .088, TOP); part(hd.clone().add(V(-.04, .06, .1)), hd.clone().add(V(.04, .06, .1)), .035, .035, TOP); } else { part(hd.clone().add(V(0, .035, -.028)), hd.clone().add(V(0, .078, .012)), .1, .094, HAIR); for (const e of [-1, 1]) part(hd.clone().add(V(e * .07, .05, .01)), hd.clone().add(V(e * .072, hat > .5 ? -.05 : .01, -.005)), .034, .03, HAIR); if (hat > .66) part(hd.clone().add(V(0, .02, -.05)), hd.clone().add(V(0, -.17, -.06)), .09, .07, HAIR); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.scale(f, f, f); g.rotateY((r() - .5) * (sit ? .8 : 1.7)); return g;
  }
  const scene = new THREE.Scene(), cells = []; for (let i = 0; i < 32; i++) { const m = new THREE.Mesh(figure(i >> 1, i < 20, i % 2)); m.position.set((i % 8) * 1.2 + .6, (3 - (i >> 3)) * 2.4 + .02, 0); m.frustumCulled = false; scene.add(m); cells.push(m); }
  const ortho = new THREE.OrthographicCamera(0, 9.6, 9.6, 0, -5, 5), out = [0, 1].map(mode => { const mat = new THREE.ShaderMaterial({ side: THREE.DoubleSide, toneMapped: false, vertexShader: 'attribute vec3 color; varying vec3 n, c, p; void main(){ n = normal; c = color; p = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `varying vec3 n, c, p; void main(){ gl_FragColor = vec4(${mode ? 'c' : 'normalize(n).xy * .5 + .5, mix(.45, 1., smoothstep(-.12, .3, p.z)) * mix(.55, 1., smoothstep(0., .8, p.y))'}, 1.); }` }); cells.forEach(m => m.material = mat); const t = snapshot(renderer, scene, ortho, 1024, 1024); mat.dispose(); return t; });
  cells.forEach(m => m.geometry.dispose()); return { normal: out[0], mask: out[1] };
}
// Draw a scene with 4x antialiasing, then keep only a plain mip-mapped copy with colours spread past the outline
function snapshot(renderer, scene, camera, w, h) {
  const ms = new THREE.WebGLRenderTarget(w, h, { samples: 4, generateMipmaps: false, minFilter: THREE.LinearFilter }), old = renderer.getRenderTarget(), cc = renderer.getClearColor(new THREE.Color()).clone(), ca = renderer.getClearAlpha(), ac = renderer.autoClear, su = renderer.shadowMap.autoUpdate;
  renderer.shadowMap.autoUpdate = false; renderer.autoClear = false; renderer.setClearColor(0, 0); renderer.setRenderTarget(ms); renderer.clear(); renderer.render(scene, camera);
  renderer.setRenderTarget(old); renderer.setClearColor(cc, ca); renderer.autoClear = ac; renderer.shadowMap.autoUpdate = su;
  const t = bake(renderer, w, h, `uniform sampler2D t; void main(){ vec2 px = 1. / vec2(textureSize(t, 0)); vec4 a = texture2D(t, vUv), c = a;
    if (a.a < .99) { vec4 s = a; for (int i = 0; i < 12; i++) { float g = float(i) * 2.399, q = 1.2 + float(i) * .55; vec4 b = texture2D(t, vUv + vec2(cos(g), sin(g)) * q * px); s += vec4(b.rgb, b.a); } c = vec4(s.a > .001 ? s.rgb / s.a : vec3(.5, .55, .5), a.a); }
    gl_FragColor = c; }`, { uniforms: { t: { value: ms.texture } } });
  ms.dispose(); return t;
}
export function fenceTexture(renderer) {
  return canvas(256, 256, x => { x.clearRect(0, 0, 256, 256); x.strokeStyle = 'rgba(150,152,150,.95)'; x.lineWidth = 3.2; for (let i = -4; i < 9; i++) { x.beginPath(); x.moveTo(i * 64, 0); x.lineTo(i * 64 + 256, 256); x.moveTo(i * 64, 256); x.lineTo(i * 64 + 256, 0); x.stroke(); } }, renderer, { repeat: true });
}
// Garage numbers 1 to 60, white on dark
export function numberAtlas(renderer) {
  return canvas(512, 512, x => { x.fillStyle = '#17181b'; x.fillRect(0, 0, 512, 512); x.fillStyle = '#f2f1ec'; x.font = '800 42px Arial,sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; for (let i = 0; i < 64; i++) x.fillText(i + 1, (i % 8) * 64 + 32, (i >> 3) * 64 + 35); }, renderer);
}
