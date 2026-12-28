// Procedural open-wheel car. Original design, no real team or sponsor marks.
// Origin on the ground at the centre of the wheelbase, nose along +z, so the car's left is +x.
// Static geometry and shared textures are built once and reused by every car; a car owns only materials and its decal sheet.
import * as THREE from 'three';

export const DIMENSIONS = { wheelbase: 3.6, frontAxle: 1.8, rearAxle: -1.8, width: 2.0, length: 5.63, height: 1.08, tyreRadius: .36,
  frontTyreWidth: .305, rearTyreWidth: .405, frontTrack: 1.695, rearTrack: 1.595 };
const FA = 1.8, RA = -1.8, TR = .36, WF = .305, WR = .405, XF = .8475, XR = .7975;
/** Metres at which each quality drops to the next LOD. Use 'high' for the player and 'medium' for rivals. */
export const LOD_DISTANCE = { high: [15, 60], medium: [7, 42], low: [4, 22] };

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const lin = (n, a = 0, b = 1) => Array.from({ length: n + 1 }, (_, i) => a + (b - a) * i / n);
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k], sub = (a, b) => add(a, b, -1);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => { const l = Math.hypot(...a); return l > 1e-14 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
const spow = (x, e) => Math.sign(x) * Math.pow(Math.abs(x), e);

/* ---------- Surface kinds, read by the shader ---------- */
const PAINT = 0, CARBON = 1, PLAIN = 2, RAIN = 3, BRAKE = 4, TYRE = 5, COVER = 6, ACCENT = 7, HELMET = 8, VISOR = 9, TRIM = 10;
const M = (kind, color = '#ffffff', rough = .4, metal = 0) => ({ kind, color: new THREE.Color(color).toArray(), rough, metal });
const MAT = {
  paint: M(PAINT), accent: M(ACCENT), trim: M(TRIM), carbon: M(CARBON), helmet: M(HELMET), visor: M(VISOR), tyre: M(TYRE), cover: M(COVER),
  brake: M(BRAKE, '#2a2624', .6, .4), rain: M(RAIN), dark: M(PLAIN, '#050506', .95), black: M(PLAIN, '#111214', .55), rubber: M(PLAIN, '#17171a', .85),
  metal: M(PLAIN, '#a9adb3', .28, 1), titan: M(PLAIN, '#6d655c', .4, 1), mirror: M(PLAIN, '#f2f5f7', .02, 1), suit: M(PLAIN, '#1c1f27', .88), glove: M(PLAIN, '#8f9094', .85), glove2: M(PLAIN, '#22252c', .8),
  foam: M(PLAIN, '#1a1b1e', .9), screen: M(PLAIN, '#08090b', .15), radiator: M(PLAIN, '#1d1e20', .6, .6), plank: M(PLAIN, '#5b4a36', .8),
  red: M(PLAIN, '#c31a1a', .4), green: M(PLAIN, '#18a35a', .4), blue: M(PLAIN, '#1e63d0', .4), yellow: M(PLAIN, '#e2b416', .4), white: M(PLAIN, '#e6e6e6', .4),
};

/* ---------- Mesh builder ---------- */
class Mesher {
  constructor(lod) { this.lod = lod; this.p = []; this.n = []; this.c = []; this.m = []; this.s = []; this.i = []; this.mat = MAT.carbon; this.sus = null; this.X = null; }
  use(m, sus = null) { this.mat = m; this.sus = sus; return this; }
  seg(n, min = 2) { return Math.max(min, Math.round(n * [.86, .46, .22][this.lod])); }
  push(P, N, I, mirror) {
    const X = this.X, Q = X && new THREE.Matrix3().getNormalMatrix(X), v = new THREE.Vector3(), mt = this.mat;
    for (const sx of mirror ? [1, -1] : [1]) {
      const base = this.p.length / 3;
      for (let k = 0; k < P.length; k++) {
        let a = P[k], b = N[k];
        if (X) { a = v.fromArray(a).applyMatrix4(X).toArray(); b = v.fromArray(b).applyMatrix3(Q).normalize().toArray(); }
        this.p.push(a[0] * sx, a[1], a[2]); this.n.push(b[0] * sx, b[1], b[2]);
        this.c.push(...mt.color); this.m.push(1, mt.rough, mt.metal, mt.kind);
        // sus = [corner for +x, weight fn]: corner index in the integer part, travel weight in the fraction
        this.s.push(this.sus ? this.sus[0] + (sx < 0 ? 1 : 0) + .98 * clamp(this.sus[1](a)) : -1);
      }
      for (let k = 0; k < I.length; k += 3) this.i.push(base + I[k], base + I[k + (sx > 0 ? 1 : 2)], base + I[k + (sx > 0 ? 2 : 1)]);
    }
  }
  normals(fn, us, vs) {
    const e = 1e-3, N = [], u0 = us[0], u1 = us[us.length - 1], v0 = vs[0], v1 = vs[vs.length - 1], eu = e * (u1 - u0), ev = e * (v1 - v0);
    for (const u of us) for (const v of vs) {
      const ua = Math.max(u0, u - eu), ub = Math.min(u1, u + eu), va = Math.max(v0, v - ev), vb = Math.min(v1, v + ev);
      let n = cross(sub(fn(ub, v), fn(ua, v)), sub(fn(u, vb), fn(u, va)));
      if (Math.hypot(...n) < 1e-13) { // pole: look slightly inside
        const uu = clamp(u, u0 + 20 * eu, u1 - 20 * eu), vv = clamp(v, v0 + 20 * ev, v1 - 20 * ev);
        n = cross(sub(fn(uu + eu, vv), fn(uu - eu, vv)), sub(fn(uu, vv + ev), fn(uu, vv - ev)));
      }
      N.push(norm(n));
    }
    return N;
  }
  // Faces along o.dir, or away from o.ref (default: centroid); o.raw keeps du x dv
  grid(fn, us, vs, o = {}) {
    if (!us.length) us = lin(us); if (!vs.length) vs = lin(vs);
    const P = [], I = [], nv = vs.length;
    for (const u of us) for (const v of vs) P.push(fn(u, v));
    const N = this.normals(fn, us, vs);
    let sgn = 0; if (o.raw) sgn = 1; else { const c = o.ref || P.reduce((s, p) => add(s, p), [0, 0, 0]).map(x => x / P.length); P.forEach((p, k) => { sgn += o.dir ? dot(N[k], o.dir) : dot(N[k], norm(sub(p, c))); }); }
    if (o.inside) sgn = -sgn;
    const f = sgn < 0; if (f) for (const n of N) { n[0] *= -1; n[1] *= -1; n[2] *= -1; }
    for (let a = 0; a < us.length - 1; a++) for (let b = 0; b < nv - 1; b++) {
      const A = a * nv + b, B = A + nv, C = A + 1, D = B + 1;
      for (const [x, y, z] of [[A, B, D], [A, D, C]]) { if (Math.hypot(...cross(sub(P[y], P[x]), sub(P[z], P[x]))) < 1e-10) continue; f ? I.push(x, z, y) : I.push(x, y, z); }
    }
    this.push(P, N, I, o.mirror); return this;
  }
  // Solid sheet of thickness th around a surface, with a sharp rim
  plate(fn, us, vs, th, o = {}) {
    if (!us.length) us = lin(us); if (!vs.length) vs = lin(vs);
    const P = [], nu = us.length, nv = vs.length; for (const u of us) for (const v of vs) P.push(fn(u, v));
    const N = this.normals(fn, us, vs), T = P.map((p, k) => add(p, N[k], th / 2)), B = P.map((p, k) => add(p, N[k], -th / 2)), I = [], J = [];
    for (let a = 0; a < nu - 1; a++) for (let b = 0; b < nv - 1; b++) { const A = a * nv + b, Q = A + nv; I.push(A, Q, Q + 1, A, Q + 1, A + 1); J.push(A, Q + 1, Q, A, A + 1, Q + 1); }
    this.push(T, N, I, o.mirror); this.push(B, N.map(n => n.map(x => -x)), J, o.mirror);
    if (this.lod > 1) return this;
    const loop = []; for (let a = 0; a < nu; a++) loop.push(a * nv); for (let b = 1; b < nv; b++) loop.push((nu - 1) * nv + b);
    for (let a = nu - 2; a >= 0; a--) loop.push(a * nv + nv - 1); for (let b = nv - 2; b >= 0; b--) loop.push(b);
    const RP = [], RN = [], RI = [];
    for (let k = 0; k < loop.length - 1; k++) { // the loop is counter-clockwise about N, so outward = edge x N
      const a = loop[k], b = loop[k + 1], n = norm(cross(sub(P[b], P[a]), N[a])), q = RP.length;
      RP.push(T[a], B[a], B[b], T[b]); RN.push(n, n, n, n); RI.push(q, q + 1, q + 2, q, q + 2, q + 3);
    }
    this.push(RP, RN, RI, o.mirror); return this;
  }
  // Lofted aerofoil along s in 0..1, camber inverted for downforce
  foil(o) {
    const { le, ch, an, cam = .07, th = .1 } = o, nc = this.seg(o.nc || 22, 5), ns = this.seg(o.n || 16, 1);
    const at = (s, c, side) => {
      const C = ch(s), A = an(s), L = le(s), yt = 5 * th * (.2969 * Math.sqrt(c) - .126 * c - .3516 * c * c + .2843 * c ** 3 - .1036 * c ** 4) * C;
      const y = -4 * cam * c * (1 - c) * C + side * (yt + .0008), x = c * C;
      return [L[0], L[1] + x * Math.sin(A) + y * Math.cos(A), L[2] - x * Math.cos(A) + y * Math.sin(A)];
    };
    const half = (side, m) => this.grid((u, v) => at(u, .5 - .5 * Math.cos(v * Math.PI), side), ns, m, { mirror: o.mirror, dir: [0, side, 0] });
    half(1, nc); half(-1, this.seg(o.nc ? o.nc * .7 : 14, 4));
    if (this.lod < 2) for (const s of [0, 1]) this.grid((u, v) => at(s, .5 + .5 * Math.cos(Math.PI * u), v < .5 ? 1 : -1), nc, 1, { mirror: o.mirror, dir: [Math.sign(le(s)[0] - le(1 - s)[0]) || 1, 0, 0] });
    return this;
  }
  // Tube along points; sec(t, angle) -> [sideways, up]
  sweep(pts, sec, o = {}) {
    const cv = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)), false, 'centripetal'), n = this.seg(o.n || 16, o.min || 1), m = this.seg(o.m || 12, o.mmin || 4), up = o.up || [0, 1, 0];
    const fr = new Map(), frame = t => { let f = fr.get(t); if (!f) { const p = cv.getPoint(t).toArray(), T = cv.getTangent(t).toArray(), S = norm(cross(T, up)); fr.set(t, f = [p, S, cross(S, T)]); } return f; };
    const f = (t, v) => { const [p, S, U] = frame(clamp(t)), q = sec(t, v * 2 * Math.PI); return add(add(p, S, q[0]), U, q[1]); };
    const a = f(.5, .1), out = dot(cross(sub(f(.505, .1), a), sub(f(.5, .11), a)), sub(a, frame(.5)[0])) > 0;
    this.grid(out ? f : (t, v) => f(t, 1 - v), n, m, { mirror: o.mirror, raw: true });
    if (o.caps && this.lod < 2) for (const t of [0, 1]) { const [p] = frame(t), d = cv.getTangent(t).toArray().map(x => x * (t ? 1 : -1)); this.grid((u, v) => { const q = f(t, v); return [lerp(p[0], q[0], u), lerp(p[1], q[1], u), lerp(p[2], q[2], u)]; }, 1, m, { mirror: o.mirror, dir: d }); }
    return this;
  }
  rod(a, b, w, h, o = {}) { return this.sweep([a, b], (t, q) => [w * Math.cos(q), h * Math.sin(q)], { n: 1, m: 10, ...o }); }
  // Rounded box
  box(c, s, r = .004, o = {}) {
    const h = s.map(x => x / 2); r = Math.min(r, ...h);
    const ax = k => this.lod ? [-h[k], h[k]] : [-h[k], -h[k] + r * .5, -h[k] + r, h[k] - r, h[k] - r * .5, h[k]].filter((x, i, a) => !i || x > a[i - 1] + 1e-7);
    for (let k = 0; k < 3; k++) for (const sg of [1, -1]) {
      const a = (k + 1) % 3, b = (k + 2) % 3, A = ax(a), B = ax(b), P = [], N = [], I = [];
      for (const x of A) for (const y of B) {
        const p = []; p[k] = sg * h[k]; p[a] = x; p[b] = y;
        if (this.lod) { const n = [0, 0, 0]; n[k] = sg; P.push(add(c, p)); N.push(n); continue; }
        const q = p.map((v, j) => clamp(v, -h[j] + r, h[j] - r)), d = norm(sub(p, q)); P.push(add(add(c, q), d, r)); N.push(d);
      }
      for (let i = 0; i < A.length - 1; i++) for (let j = 0; j < B.length - 1; j++) { const a0 = i * B.length + j, b0 = a0 + B.length; sg > 0 ? I.push(a0, b0, b0 + 1, a0, b0 + 1, a0 + 1) : I.push(a0, b0 + 1, b0, a0, a0 + 1, b0 + 1); }
      this.push(P, N, I, o.mirror);
    }
    return this;
  }
  // Surface of revolution about x; profile = [[x, r], ...]; crisp keeps an edge at every profile point
  lathe(prof, seg, o = {}) {
    const n = prof.length - 1, S = this.seg(seg, 12), opt = { ref: [0, 0, 0], ...o };
    const f = (u, v) => { const k = clamp(Math.floor(u), 0, n - 1), t = clamp(u, 0, n) - k, x = lerp(prof[k][0], prof[k + 1][0], t), r = lerp(prof[k][1], prof[k + 1][1], t), a = v * 2 * Math.PI; return [x, r * Math.sin(a), r * Math.cos(a)]; };
    if (o.crisp) { for (let k = 0; k < n; k++) this.grid((u, v) => f(k + clamp(u, 0, .99999), v), 1, S, opt); return this; }
    this.normals = (_, U, W) => { const N = []; for (const u of U) for (const w of W) { let n1 = cross(sub(f(u + .5, w), f(u - .5, w)), sub(f(Math.min(u, n - .05), w + 1e-3), f(Math.min(u, n - .05), w - 1e-3))); N.push(norm(n1)); } return N; };
    this.grid(f, lin(n, 0, n), S, opt); delete this.normals; return this;
  }
  geometry() {
    const g = new THREE.BufferGeometry(), A = (k, a, n) => g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(a), n));
    A('position', this.p, 3); A('normal', this.n, 3); A('color', this.c, 3); A('aM', this.m, 4); A('aS', this.s, 1);
    g.setIndex(new THREE.BufferAttribute(this.p.length / 3 > 65535 ? new Uint32Array(this.i) : new Uint16Array(this.i), 1));
    g.computeBoundingSphere(); g.computeBoundingBox(); return g;
  }
  get tris() { return this.i.length / 3; }
}

/* ---------- Cubic B-spline control cages (C2, so reflections flow) ---------- */
// rows[r] = { z, p: [[x, y], ...] } from the top centre to the bottom. Ends interpolate; the top mirrors across x = 0.
function cage(rows, symEnd = false) {
  const R = rows.length, C = rows[0].p.length, b = t => { const s = 1 - t; return [s * s * s / 6, (3 * t * t * t - 6 * t * t + 4) / 6, (-3 * t * t * t + 3 * t * t + 3 * t + 1) / 6, t * t * t / 6]; };
  const pt = (r, c) => {
    if (r < 0 || r >= R) { const e = r < 0 ? 0 : R - 1, a = pt(e, c), d = pt(r < 0 ? 1 : R - 2, c); return a.map((x, i) => 2 * x - d[i]); }
    const q = rows[r].p, e = c < 0 ? [-q[1][0], q[1][1]] : c < C ? q[c] : symEnd ? [-q[C - 2][0], q[C - 2][1]] : [2 * q[C - 1][0] - q[C - 2][0], 2 * q[C - 1][1] - q[C - 2][1]];
    return [e[0], e[1], rows[r].z];
  };
  const T = []; for (let r = -1; r <= R; r++) { const l = []; for (let c = -1; c <= C; c++) l.push(pt(r, c)); T.push(l); }
  const S = (u, v) => {
    const i = clamp(Math.floor(u), 0, R - 2), j = clamp(Math.floor(v), 0, C - 2), bu = b(u - i), bv = b(v - j); let x = 0, y = 0, z = 0;
    for (let a = 0; a < 4; a++) for (let d = 0; d < 4; d++) { const w = bu[a] * bv[d], q = T[i + a][j + d]; x += w * q[0]; y += w * q[1]; z += w * q[2]; }
    return [x, y, z];
  };
  const uAt = z => { let a = 0, c = R - 1; for (let k = 0; k < 30; k++) { const m = (a + c) / 2; S(m, 0)[2] > z ? a = m : c = m; } return (a + c) / 2; };
  const vAt = (u, x) => { let a = 0, c = 4; for (let k = 0; k < 26; k++) { const m = (a + c) / 2; S(u, m)[0] < x ? a = m : c = m; } return (a + c) / 2; };
  return { S, uAt, vAt, R: R - 1, C: C - 1 };
}

/* ---------- Bodywork cages ---------- */
// z, top, crown, top half-width, mid half-width, bottom, bottom half-width
const tub = cage([
  [3.045, .222, .004, .015, .02, .19, .012], [3.04, .236, .006, .06, .075, .172, .05], [3.0, .252, .008, .098, .122, .16, .09], [2.86, .286, .014, .112, .138, .165, .1], [2.6, .358, .022, .122, .15, .185, .108],
  [2.3, .447, .028, .134, .166, .215, .115], [2.0, .527, .032, .15, .186, .242, .122], [1.7, .59, .034, .17, .212, .25, .13], [1.4, .636, .034, .194, .246, .232, .142],
  [1.15, .664, .034, .222, .282, .2, .16], [.92, .684, .034, .25, .316, .16, .185], [.7, .698, .032, .275, .338, .12, .21], [.4, .706, .03, .292, .35, .09, .25],
  [.1, .71, .03, .296, .352, .08, .27], [-.2, .706, .03, .285, .34, .08, .27], [-.42, .69, .04, .25, .31, .08, .26]
].map(([z, yT, c, wT, wM, yB, wB]) => { const H = yT - yB; return { z, p: [[0, yT], [wT * .5, yT - c * .15], [wT * .94, yT - c * .55], [lerp(wT, wM, .55), yT - c - H * .045], [wM, yT - c - H * .22], [lerp(wM, wB, .3), yB + H * .36], [wB * 1.04, yB + .018], [wB * .6, yB], [0, yB]] }; }), true);
// Spine, airbox, engine cover and sidepod as one cage. Columns 0..4 are the spine, 4..9 the pod.
const cover = cage([
  { z: .46, p: [[0, .98], [.07, .978], [.125, .9], [.15, .76], [.2, .69], [.44, .672], [.665, .656], [.722, .59], [.62, .452], [.25, .425]] },
  { z: .34, p: [[0, .98], [.07, .978], [.125, .9], [.15, .76], [.2, .692], [.45, .674], [.685, .656], [.742, .582], [.625, .425], [.25, .392]] },
  { z: .08, p: [[0, .98], [.07, .978], [.125, .9], [.15, .76], [.2, .692], [.46, .668], [.7, .644], [.758, .56], [.625, .35], [.3, .27]] },
  { z: -.25, p: [[0, .985], [.072, .982], [.122, .9], [.142, .77], [.2, .678], [.46, .65], [.7, .612], [.752, .52], [.62, .27], [.42, .08]] },
  { z: -.6, p: [[0, .968], [.058, .964], [.098, .87], [.118, .745], [.18, .65], [.44, .612], [.675, .56], [.722, .465], [.61, .235], [.48, .075]] },
  { z: -1.0, p: [[0, .92], [.036, .914], [.07, .82], [.092, .7], [.15, .6], [.375, .535], [.585, .47], [.635, .385], [.56, .21], [.47, .075]] },
  { z: -1.4, p: [[0, .845], [.022, .838], [.048, .74], [.07, .63], [.115, .53], [.27, .44], [.43, .365], [.475, .295], [.44, .18], [.38, .075]] },
  { z: -1.8, p: [[0, .745], [.014, .738], [.032, .65], [.05, .56], [.082, .48], [.16, .39], [.25, .305], [.285, .25], [.275, .17], [.25, .09]] },
  { z: -2.12, p: [[0, .64], [.01, .634], [.022, .575], [.036, .52], [.062, .47], [.105, .42], [.135, .36], [.142, .31], [.135, .26], [.12, .22]] }]);
const range = (n, a, b, f = t => t) => Array.from({ length: n + 1 }, (_, i) => a + (b - a) * f(i / n));
const memo = f => { const m = new Map(); return x => { let y = m.get(x); if (y === undefined) m.set(x, y = f(x)); return y; }; };

/* ---------- Car assembly ---------- */
function buildTub(B) {
  const uF = tub.uAt(.72), vs = B.seg(30, 7), uE = tub.uAt(-.4);
  B.use(MAT.paint).grid((u, v) => tub.S(u, v * tub.C), [...range(B.seg(12, 3), 0, 3), ...range(B.seg(44, 5), 3, uF).slice(1)], vs, { mirror: true, ref: [0, .42, 1.9] });
  // Cockpit opening: the outer skin stops at the rim, then rolls into the well
  const half = z => .238 * Math.pow(1 - Math.pow(1 - clamp((.72 - z) / .42), 2.7), 1 / 2.3), vr = memo(u => tub.vAt(u, half(tub.S(u, 0)[2])));
  const us = range(B.seg(44, 6), uF + 1e-4, uE, t => t * t * .7 + t * .3);
  B.grid((u, v) => { const a = vr(u); return tub.S(u, a + (tub.C - a) * v); }, us, vs, { mirror: true, ref: [0, .42, .2] });
  if (B.lod < 2) {
    const rim = u => tub.S(u, vr(u)), prof = [[0, 0], [.004, .008], [.012, .012], [.02, .009], [.025, -.002], [.028, -.03], [.034, -.12], [.05, -.36]];
    const lip = k => (u, v) => { const p = rim(u), a = rim(Math.max(uF + 1e-4, u - .02)), b = rim(Math.min(uE, u + .02)), t = norm([b[0] - a[0], 0, b[2] - a[2]]), q = prof[k], r = prof[k + 1], i = lerp(q[0], r[0], v); return [Math.max(0, p[0] + t[2] * i), p[1] + lerp(q[1], r[1], v), p[2] - t[0] * i]; };
    for (let k = 0; k < prof.length - 1; k++) B.use(k < 4 ? MAT.carbon : MAT.dark).grid(lip(k), us, 1, { mirror: true, dir: k < 3 ? [0, 1, 0] : [-1, .1, 0] });
  }
  B.use(MAT.dark).grid((u, v) => [lerp(-.24, .24, u), .36, lerp(-.36, .72, v)], 1, 1, { dir: [0, 1, 0] });
  if (B.lod < 2) { // dash cowl between the rim and the steering wheel, with a small bulkhead hoop
    B.use(MAT.carbon).grid((u, v) => { const a = lerp(-1.35, 1.35, u), w = lerp(.2, .13, v); return [w * Math.sin(a), lerp(.655, .625, v) + .03 * Math.cos(a) - .06 * (1 - Math.cos(a)), lerp(.7 - .1 * (1 - Math.cos(a)), .53, v)]; }, B.seg(20, 6), B.seg(6, 2), { dir: [0, 1, 0] });
    B.sweep(lin(8, -1.35, 1.35).map(a => [.13 * Math.sin(a), .625 + .03 * Math.cos(a) - .06 * (1 - Math.cos(a)), .53]), (t, q) => [.006 * Math.cos(q), .006 * Math.sin(q)], { n: 20, m: 8, up: [0, 0, 1] });
  }
}
function buildCover(B) {
  const uA = cover.uAt(-.25), uE = cover.R, N = B.seg(30, 7), uFr = cover.uAt(.44);
  B.use(MAT.paint).grid((u, v) => cover.S(u, v * 4), range(B.seg(52, 7), uA, uE), B.seg(18, 5), { mirror: true, ref: [0, .6, -1] });
  B.grid((u, v) => cover.S(u, 4 + v * 5), range(B.seg(70, 9), uFr, uE), N, { mirror: true, ref: [.35, .42, -.4] });
  // Sidepod inlet: the lip rolls inwards to a dark duct with a radiator face
  const cIn = [.47, .545], O = memo(v => cover.S(uFr, 4 + v * 5)), pull = (v, k, dz) => { const p = O(v), d = Math.hypot(p[0] - cIn[0], p[1] - cIn[1]); return [p[0] + (cIn[0] - p[0]) / d * k, p[1] + (cIn[1] - p[1]) / d * k, p[2] + dz]; };
  B.grid((u, v) => pull(v, .008 * (1 - Math.cos(u * Math.PI)), .012 * Math.sin(u * Math.PI)), B.seg(6, 1), N, { mirror: true, dir: [0, 0, 1] });
  B.use(MAT.dark).grid((u, v) => pull(v, .016 + .02 * u, -.34 * u), 2, N, { mirror: true, inside: true, ref: [.47, .545, .3] });
  B.use(MAT.radiator).grid((u, v) => { const p = pull(v, .036, -.33); return [lerp(cIn[0], p[0], u), lerp(cIn[1], p[1], u), p[2]]; }, 1, N, { mirror: true, dir: [0, 0, 1] });
  B.use(MAT.dark).grid((u, v) => [lerp(.22, .3, v), lerp(.4, .66, u), lerp(.43, .1, v)], 1, 1, { mirror: true, dir: [1, 0, 0] });
  if (!B.lod) B.use(MAT.carbon).foil({ le: s => [lerp(.3, .73, s), .548, .425], ch: () => .12, an: () => -.05, cam: 0, th: .1, n: 1, nc: 8, mirror: true });
  // Airbox: the outer edge of the spine rolls into a rounded-triangle intake
  const oc = memo(v => { if (v < .8) return cover.S(uA, v / .8 * 3.6); const e = cover.S(uA, 3.6), t = (v - .8) / .2; return [e[0] * (1 - t), e[1] - .02 * Math.sin(t * 1.57), e[2]]; });
  const ic = v => { const a = v * Math.PI, s = Math.sin(a), c = Math.cos(a); return [.094 * (1 + .12 * c) * Math.pow(Math.abs(s), .8), .873 + .082 * spow(c, .85), 0]; }, nr = B.seg(26, 7);
  B.use(MAT.paint).grid((u, v) => { const a = oc(v), b = ic(v); return [lerp(a[0], b[0], u), lerp(a[1], b[1], u), -.25 + .045 * Math.sin(Math.min(1, u * 1.25) * 1.9)]; }, B.seg(8, 2), nr, { mirror: true, dir: [0, 0, 1] });
  B.use(MAT.dark).grid((u, v) => { const b = ic(v); return [b[0] * (1 - .15 * u), .873 + (b[1] - .873) * (1 - .15 * u), lerp(-.207, -.42, u)]; }, 2, nr, { mirror: true, inside: true, ref: [0, .873, -.3] });
  B.grid((u, v) => { const b = ic(v); return [b[0] * u, .873 + (b[1] - .873) * u, -.38]; }, 1, nr, { mirror: true, dir: [0, 0, 1] });
  // Shark fin along the spine
  B.use(MAT.paint).plate((u, v) => { const z = lerp(-.95, -2.1, u), y0 = cover.S(cover.uAt(z), 0)[1] - .012, h = .085 * smooth(0, .3, u) + .055 * u; return [0, y0 + h * v, z - .06 * v * u]; }, B.seg(18, 3), 1, .006);
  if (B.lod < 2) {
    B.use(MAT.dark); // cooling louvres on the pod shoulder
    if (!B.lod) for (let k = 0; k < 6; k++) { const z = -.62 - k * .085, u = cover.uAt(z); B.plate((a, b) => { const p = cover.S(u + a * .02 - .03 * (b - .5), 4.55 + b * .62); return [p[0], p[1] + .0035, p[2] - .026 * a]; }, 1, 6, .004, { mirror: true }); }
    B.use(MAT.titan).sweep([[0, .475, -2.02], [0, .487, -2.26]], (t, q) => [.062 * Math.cos(q), .062 * Math.sin(q)], { n: 1, m: 24 });
    B.use(MAT.dark).grid((u, v) => [.055 * u * Math.cos(v * 6.2832), .485 + .055 * u * Math.sin(v * 6.2832), -2.23], 1, B.seg(24, 8), { dir: [0, 0, -1] });
  }
  B.use(MAT.carbon).sweep([[0, .33, -1.95], [0, .325, -2.2], [0, .322, -2.5]], (t, q) => { const k = 1 - .35 * t; return [.075 * k * spow(Math.cos(q), .5), .06 * k * spow(Math.sin(q), .5)]; }, { n: 4, m: 20, caps: true });
  B.use(MAT.rain).box([0, .322, -2.506], [.066, .1, .012], .004);
  if (!B.lod) { B.use(MAT.dark); for (let k = 0; k < 3; k++) B.box([0, .29 + k * .032, -2.513], [.07, .003, .003], .001); }
}
function buildFloor(B) {
  const half = z => z > .95 ? lerp(.36, .42, smooth(1.25, .95, z)) : z > .35 ? lerp(.42, .775, smooth(.95, .45, z)) : z > -1.05 ? .775 : z > -1.42 ? lerp(.775, .565, smooth(-1.05, -1.4, z)) : .545;
  const y0 = z => z > .5 ? lerp(.075, .15, smooth(.5, 1.25, z)) : z > -1.35 ? .07 : lerp(.07, .3, Math.pow((-1.35 - z) / .95, 1.5)), mirror = true;
  B.use(MAT.carbon).plate((u, v) => { const z = lerp(1.25, -2.3, u), e = Math.pow(v, .8); return [half(z) * e, y0(z) + (z > -1.4 ? .012 * smooth(.85, 1, v) : 0), z]; }, B.seg(64, 14), B.seg(10, 3), .012, { mirror });
  if (B.lod < 2) {
    B.plate((u, v) => { const z = lerp(.52, -1.0, u); return [.752 + .062 * v + .01 * Math.sin(u * 9), .098 + .03 * v * v + .012 * Math.sin(u * 3.14), z]; }, B.seg(30, 6), B.seg(4, 1), .005, { mirror });
    for (let k = 0; k < (B.lod ? 0 : 9); k++) B.box([.772, .088, .4 - k * .17], [.004, .03, .05], .001, { mirror });
    for (let k = 0; k < 3; k++) B.plate((u, v) => { const z = lerp(1.22 - k * .05, .55, u); return [lerp(.2 + k * .08, .34 + k * .15, smooth(0, 1, u)), lerp(.035, y0(z), v), z]; }, B.seg(12, 3), 1, .006, { mirror });
    for (let k = 0; k < 3; k++) B.plate((u, v) => { const z = lerp(-1.6, -2.29, u); return [.17 + k * .15 + u * .02 * k, lerp(.05 + .1 * u * u, y0(z), v), z]; }, B.seg(8, 2), 1, .006, { mirror });
    B.plate((u, v) => { const z = lerp(-1.5, -2.3, u); return [.55, lerp(.05 + .06 * u, y0(z) + .015, v), z]; }, B.seg(10, 2), 1, .008, { mirror });
    if (!B.lod) B.use(MAT.metal).rod([.5, .3, -.95], [.7, .085, -1.0], .003, .003, { mirror, m: 6 });
  }
  B.use(MAT.plank).box([0, .042, -.25], [.3, .012, 2.6], .002);
}
function buildFrontWing(B) {
  const sw = x => -.2 * Math.pow(x, 1.7), wash = x => 1 - .42 * smooth(.45, .97, x), mirror = true;
  // LE z, LE y, chord, angle in degrees, camber, inner x, material
  [[3.115, .1, .25, 5, .06, 0, MAT.carbon], [2.888, .127, .175, 15, .09, .11, MAT.paint], [2.738, .172, .155, 25, .1, .125, MAT.paint], [2.612, .234, .14, 35, .1, .135, MAT.accent]].forEach(([z, y, c, a, cam, x0, m], k) => {
    const X = s => lerp(x0, .968, s), yy = x => (k ? lerp(.1, y, wash(x) * .75 + .25) : y + .055 * smooth(.42, .0, x)) + .012 * smooth(.6, .95, x);
    const o = { le: s => { const x = X(s); return [x, yy(x), z + sw(x) + (k ? .02 * k * smooth(.5, 1, x) : 0)]; }, ch: s => c * (k ? lerp(1, .92, X(s)) : 1), an: s => a * Math.PI / 180 * wash(X(s)), cam, th: k ? .075 : .1, n: 24, nc: 12, mirror };
    B.use(m).foil(o);
    if (!B.lod && k) { B.use(MAT.carbon); for (const s of [.18, .42, .66, .87]) { const L = o.le(s); B.box([L[0], L[1] + .008, L[2] + .004], [.004, .022, .05], .001, { mirror }); } }
  });
  // Endplate washed outwards, foot plate, dive plane
  B.use(MAT.paint).plate((u, v) => { const z = lerp(2.965, 2.36, u), h = lerp(.085, .245, smooth(0, .75, u)) - .03 * smooth(.8, 1, u); return [.972 + .03 * smooth(.3, 1, u) * (1 - .5 * v) - .035 * (1 - smooth(0, .3, u)) + .012 * v * v, .062 + h * v, z]; }, B.seg(20, 4), B.seg(6, 1), .009, { mirror });
  B.use(MAT.carbon).plate((u, v) => { const z = lerp(2.94, 2.38, u); return [.945 + .055 * v * smooth(-.05, .35, u) + .02 * smooth(.3, 1, u) * (1 - v), .06 + .008 * v * v, z]; }, B.seg(12, 2), 2, .007, { mirror });
  if (B.lod < 2) {
    B.plate((u, v) => [.985 + .035 * v * smooth(0, .4, u), .15 + .07 * u + .012 * v, lerp(2.74, 2.48, u)], B.seg(10, 2), 2, .004, { mirror });
    B.use(MAT.metal).rod([.44, .19, 2.68], [.44, .285, 2.5], .005, .005, { mirror, m: 8, caps: true });
    B.use(MAT.carbon).box([.44, .232, 2.592], [.012, .03, .1], .004, { mirror });
  }
}
function buildRearWing(B) {
  B.use(MAT.carbon).foil({ le: s => { const x = lerp(-.468, .468, s); return [x, .842 - .02 * (1 - (x / .47) ** 2), -2.03]; }, ch: () => .245, an: () => .21, cam: .1, th: .1, n: 18, nc: 18 });
  B.use(MAT.paint).foil({ le: s => { const x = lerp(-.466, .466, s); return [x, .884 - .012 * (1 - (x / .47) ** 2), -2.25]; }, ch: () => .16, an: () => .62, cam: .1, th: .08, n: 14, nc: 16 });
  for (const [z, h, c, a] of [[-2.09, .44, .13, .25], [-2.2, .475, .1, .55]]) B.use(MAT.carbon).foil({ le: s => { const x = lerp(-.47, .47, s); return [x, h + .02 * Math.abs(x), z]; }, ch: () => c, an: () => a, cam: .1, th: .1, n: 10, nc: 12 });
  // Endplates roll into the wing tips
  const pr = new THREE.CatmullRomCurve3([[.43, .968], [.468, .955], [.492, .92], [.5, .85], [.498, .72], [.488, .58], [.482, .44], [.49, .33], [.5, .25]].map(([x, y]) => new THREE.Vector3(x, y, 0))), ec = memo(v => pr.getPoint(clamp(v)));
  B.use(MAT.paint).plate((u, v) => { const p = ec(v), f = lerp(-1.985, -1.93, smooth(.1, .75, v)) - .03 * smooth(.2, 0, v), r = lerp(-2.43, -2.2, smooth(.2, .65, v)) - .06 * smooth(.75, 1, v); return [p.x, p.y - .09 * (1 - u) * smooth(.3, 0, v), lerp(f, r, u)]; }, B.seg(12, 3), B.seg(30, 6), .01, { mirror: true });
  if (B.lod < 2) { // swan-neck pylons and flap actuator
    B.use(MAT.carbon).sweep([[.045, .45, -1.98], [.045, .66, -1.93], [.045, .87, -1.95], [.045, .905, -2.06], [.045, .872, -2.14]], (t, q) => [.007 * Math.cos(q), .035 * (1 - .35 * t) * Math.sin(q)], { n: 18, m: 10, up: [1, 0, 0], mirror: true });
    B.sweep([[0, .885, -2.05], [0, .905, -2.14], [0, .93, -2.27]], (t, q) => { const k = Math.sin(clamp(t, .03, .97) * Math.PI) ** .5; return [.018 * k * Math.cos(q), .022 * k * Math.sin(q)]; }, { n: 12, m: 12 });
  }
}
function buildSuspension(B) {
  const w8 = a => (Math.abs(a[0]) - .18) / .46;
  const leg = (a, b, corner, w = .034, h = .0085) => B.use(MAT.carbon, [corner, w8]).sweep([a, b], (t, q) => { const c = Math.cos(q), s = Math.sin(q); return [w * (c > 0 ? c : c * 1.35), h * s * (1 - .25 * c)]; }, { n: 3, m: 14, mmin: 4, mirror: true });
  leg([.15, .505, 2.03], [.68, .515, 1.83], 0); leg([.2, .545, 1.45], [.68, .515, 1.79], 0); // upper wishbone
  leg([.13, .275, 2.02], [.68, .24, 1.83], 0, .036); leg([.17, .27, 1.4], [.68, .24, 1.79], 0, .036); // lower
  leg([.17, .51, 1.72], [.67, .26, 1.8], 0, .022, .011); leg([.14, .44, 2.1], [.68, .43, 1.93], 0, .026, .008); // push rod, track rod
  leg([.1, .47, -1.45], [.62, .5, -1.76], 2); leg([.08, .45, -2.0], [.62, .5, -1.84], 2);
  leg([.24, .2, -1.4], [.62, .2, -1.77], 2); leg([.12, .2, -2.05], [.62, .2, -1.84], 2);
  leg([.1, .37, -1.8], [.62, .36, -1.8], 2, .024, .022); leg([.2, .44, -1.5], [.62, .26, -1.78], 2, .02, .011); // drive shaft, pull rod
}
function buildHalo(B) {
  const P = [[.262, .665, -.27], [.272, .745, -.2], [.288, .845, -.05], [.296, .893, .15], [.281, .913, .38], [.225, .921, .57], [.12, .921, .7], [0, .92, .738]];
  const full = [...P, ...P.slice(0, -1).reverse().map(p => [-p[0], p[1], p[2]])];
  const sec = (t, q) => { const k = 1 + .12 * Math.cos(t * 2 * Math.PI), s = Math.sin(q); return [k * .031 * spow(Math.cos(q), .85), k * (s > 0 ? .023 : .021) * spow(s, .8)]; };
  B.use(MAT.carbon).sweep(full, sec, { n: 80, m: 22, mmin: 5, min: 14 });
  if (B.lod < 2) { // painted fairing over the outer top edge
    const cv = new THREE.CatmullRomCurve3(full.map(p => new THREE.Vector3(...p)), false, 'centripetal'), fr = memo(t => { const T = cv.getTangent(t).toArray(), S = norm(cross([0, 1, 0], T)); return [cv.getPoint(t).toArray(), S, cross(T, S)]; });
    B.use(MAT.accent).grid((u, v) => {
      const t = lerp(.1, .9, u), [p, S, U] = fr(t), a = lerp(-.55, 2.1, v), w = smooth(0, .06, u) * smooth(1, .94, u), k = 1.03 + .1 * w, s = sec(t, a);
      return add(add(p, S, s[0] * k * (1 + .25 * w * smooth(.9, -.2, a))), U, s[1] * k + .001 * w);
    }, B.seg(72, 12), B.seg(12, 3), { ref: [0, .87, .1] });
  }
  B.use(MAT.carbon).sweep([[0, .918, .735], [0, .86, .79], [0, .77, .872], [0, .67, .965]], (t, q) => { const f = 1 + 1.1 * Math.pow(Math.abs(t - .42) / .58, 3); return [.0125 * f * Math.cos(q), .034 * (1 + .5 * t * t) * Math.sin(q)]; }, { n: 18, m: 16, up: [0, .7, .7] });
}
function buildDetails(B) {
  const mx = .57, my = .762, mz = .69, mirror = true;
  B.use(MAT.paint).sweep([[mx - .108, my, mz], [mx + .108, my + .004, mz - .02]], (t, q) => { const c = Math.cos(q), e = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(2 * t - 1), 6)), .4); return [(c > 0 ? .055 * e : .022) * c, .033 * (.45 + .55 * e) * spow(Math.sin(q), .75)]; }, { n: 16, m: 20, caps: true, mirror, up: [0, 1, 0] });
  B.use(MAT.mirror).grid((u, v) => { const x = lerp(-.095, .095, u); return [mx + x, my + .002 + lerp(-.024, .024, v), mz - .034 - .09 * x]; }, B.seg(6, 1), 1, { mirror, dir: [0, 0, -1] });
  B.use(MAT.carbon).sweep([[.3, .655, .73], [.4, .7, .725], [mx - .02, my - .03, mz + .012]], (t, q) => [.024 * Math.cos(q), .005 * Math.sin(q)], { n: 8, m: 10, mirror });
  if (B.lod < 2) B.sweep([[mx + .07, my - .02, mz], [mx + .1, .7, mz - .1], [.68, .645, .42]], (t, q) => [.02 * Math.cos(q), .004 * Math.sin(q)], { n: 8, m: 8, mirror });
  // T-cam: stalk and cross housing
  B.use(MAT.carbon).sweep([[0, .97, -.5], [0, 1.045, -.52]], (t, q) => [.012 * Math.cos(q), (.05 - .008 * t) * Math.sin(q)], { n: 3, m: 14, up: [0, 0, 1] });
  B.use(MAT.trim).sweep([[-.115, 1.058, -.52], [.115, 1.058, -.52]], (t, q) => { const e = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(2 * t - 1), 8)), .5), c = Math.cos(q); return [(c > 0 ? .055 : .075) * e * c, .024 * e * Math.sin(q)]; }, { n: 18, m: 18, mmin: 6, min: 4 });
  if (B.lod) return;
  B.use(MAT.visor).box([.07, 1.06, -.462], [.022, .02, .014], .006, { mirror });
  B.use(MAT.carbon).sweep([[.128, .418, 2.22], [.205, .43, 2.2]], (t, q) => { const c = Math.cos(q); return [(c > 0 ? .05 : .07) * c * (1 - .3 * t), .015 * Math.sin(q)]; }, { n: 4, m: 14, caps: true, mirror }); // nose cameras
  B.sweep([[0, .642, 1.31], [0, .7, 1.3], [0, .732, 1.33]], (t, q) => [.0035 * Math.cos(q), .011 * (1 - .4 * t) * Math.sin(q)], { n: 6, m: 10, up: [0, 0, 1] }); // pitot
  B.use(MAT.metal).rod([0, .733, 1.31], [0, .735, 1.405], .0035, .0035, { m: 8, caps: true });
  B.use(MAT.black).sweep([[0, .585, 1.62], [0, .67, 1.6]], (t, q) => [.004 * Math.cos(q), .016 * (1 - .55 * t) * Math.sin(q)], { n: 3, m: 10, up: [0, 0, 1], caps: true });
  B.rod([.055, .97, -.62], [.055, 1.05, -.65], .0025, .0025, { m: 6, caps: true }); B.rod([-.045, .965, -.7], [-.045, 1.02, -.72], .004, .004, { m: 6, caps: true });
  B.use(MAT.carbon).plate((u, v) => { const a = lerp(-1, 1, u), r = .225; return [r * Math.sin(a) * 1.02, .69 + .032 * v * Math.cos(a * .95) - .012 * Math.sin(a) ** 2, .74 - r * .95 * (1 - Math.cos(a)) + .02 - .016 * v]; }, 30, 3, .003); // wind deflector
  B.use(MAT.titan); // flush fasteners
  const stud = (z, x) => { const u = tub.uAt(z), v = tub.vAt(u, x), p = tub.S(u, v), n = norm(cross(sub(tub.S(u, v + .02), p), sub(tub.S(u + .02, v), p))), N = n[1] < 0 ? n.map(k => -k) : n; B.sweep([add(p, N, -.002), add(p, N, .0016)], (t, g) => [.006 * Math.cos(g), .006 * Math.sin(g)], { n: 1, m: 10, up: [0, 0, 1], caps: true, mirror }); };
  for (const z of [1.98, 1.82, 1.52, 1.2]) stud(z, .115); for (const x of [.05, .12]) stud(2.27, x); stud(1.08, .15); stud(.94, .03); stud(1.0, .03);
}
function buildDriver(B) {
  const c = [[.2, .69, .4], [.207, .702, .28], [.21, .715, .1], [.198, .727, -.06], [.13, .735, -.165], [0, .738, -.19]], full = [...c, ...c.slice(0, -1).reverse().map(p => [-p[0], p[1], p[2]])];
  B.use(MAT.foam).sweep(full, (t, q) => { const e = Math.pow(Math.sin(clamp(t, .012, .988) * Math.PI), .18); return [.034 * e * spow(Math.cos(q), .6), .05 * e * spow(Math.sin(q), .6)]; }, { n: 46, m: 18, min: 8 });
  if (B.lod > 1) return;
  B.use(MAT.accent).sweep(full.slice(1, -1).map(p => [p[0] * 1.02, p[1] + .047, p[2]]), (t, q) => [.012 * Math.cos(q), .005 * Math.sin(q)], { n: 40, m: 8 });
  B.use(MAT.suit).sweep([[-.235, .52, .02], [-.13, .585, .03], [0, .6, .03], [.13, .585, .03], [.235, .52, .02]], (t, q) => { const e = Math.sin(clamp(t, .03, .97) * Math.PI) ** .4; return [.1 * e * Math.cos(q), .075 * e * Math.sin(q)]; }, { n: 20, m: 16 });
  B.use(MAT.accent).sweep([[.075, .67, -.04], [.085, .672, .06], [.075, .61, .14], [.05, .5, .17]], (t, q) => [.026 * Math.cos(q), .0035 * Math.sin(q)], { n: 14, m: 8, mirror: true });
  B.use(MAT.suit).sweep([[.225, .53, .02], [.245, .49, .1], [.24, .465, .19]], (t, q) => [(.056 - .01 * t) * Math.cos(q), (.056 - .01 * t) * Math.sin(q)], { n: 8, m: 14, mirror: true, caps: true });
  B.use(MAT.black).sweep([[0, .6, .06], [0, .66, .1]], (t, q) => [.062 * Math.cos(q), .066 * Math.sin(q)], { n: 2, m: 18, up: [0, 0, 1] });
}
const HEAD = [0, .757, .115]; // helmet has its own space, centred on the head
function buildHelmet(B) {
  const shape = (th, ph, k = 1) => { // th: 0 crown .. pi chin, ph: 0 front
    const s = Math.sin(th), c = Math.cos(th), f = Math.cos(ph), low = smooth(.1, -.9, c); let x = .122 * s * Math.sin(ph), y = .13 * c, z = .146 * s * f;
    if (f > 0) z += .024 * low * f * f * s; x *= 1 - .13 * low; if (y < -.09) y = -.09 - (-.09 - y) * .25; z -= .004 * smooth(.4, 1, c); return [x * k, y * k, z * k];
  };
  B.use(MAT.helmet).grid((u, v) => shape(u * 2.75 + .0001, v * 2 * Math.PI), B.seg(34, 7), B.seg(52, 9), { ref: [0, 0, 0] });
  B.use(MAT.visor).grid((u, v) => { const a = lerp(-1.45, 1.45, v), e = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(a) / 1.46, 5)), .5); return shape(1.585 + lerp(-.34, .27, u) * lerp(.35, 1, e), a, 1.022); }, B.seg(12, 2), B.seg(34, 5), { ref: [0, 0, 0] });
  if (B.lod) return;
  B.use(MAT.black).sweep(lin(16, -1.42, 1.42).map(a => shape(1.24, a, 1.024)), (t, q) => [.0022 * Math.cos(q), .004 * Math.sin(q)], { n: 40, m: 8 });
  B.X = new THREE.Matrix4().makeTranslation(.123, -.004, .024); B.use(MAT.titan).lathe([[-.006, .015], [.002, .015], [.004, .012], [.004, 0]], 18, { mirror: true, ref: [-.02, 0, 0] }); B.X = null;
  B.use(MAT.carbon).plate((u, v) => { const a = Math.PI + lerp(-.75, .75, u); return shape(lerp(.86, 1.02, v), a, 1.012 + .1 * v * Math.cos((u - .5) * Math.PI)); }, 24, 4, .003);
  B.use(MAT.dark); const q = shape(.42, 0); B.box([.032, q[1] - .002, q[2]], [.026, .009, .018], .004, { mirror: true });
}
const SW = [0, .628, .455], TILT = .38, ELBOW = [.24, .465, .19]; // steering wheel space: face towards -z, turns about z
function buildWheel(B) {
  const W = .142, mirror = true;
  B.use(MAT.carbon).box([0, 0, .004], [.19, .108, .02], .009).box([0, .05, .004], [.15, .03, .018], .008);
  B.use(MAT.screen).box([0, .012, -.008], [.118, .072, .008], .003);
  B.use(MAT.rubber).sweep([[W - .045, .062, .002], [W - .012, .066, 0], [W + .006, .04, -.004], [W + .004, 0, -.006], [W - .002, -.045, -.004], [W - .02, -.072, 0], [W - .05, -.066, .002]], (t, q) => [.0145 * Math.cos(q), .0165 * Math.sin(q)], { n: 22, m: 12, mirror, up: [0, 0, 1], caps: true });
  if (!B.lod) {
    const dial = (x, y, m, r = .0085) => { B.X = new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(x, y, -.006); B.use(m).lathe([[0, r], [.009, r * .95], [.011, r * .7], [.011, 0]], 14); B.X = null; };
    dial(-.074, .03, MAT.red); dial(.074, .03, MAT.green); dial(-.076, .006, MAT.yellow); dial(.076, .006, MAT.blue); dial(-.05, -.04, MAT.black, .013); dial(.05, -.04, MAT.black, .013); dial(0, -.042, MAT.metal, .012); dial(-.078, -.02, MAT.white, .007); dial(.078, -.02, MAT.white, .007);
    B.use(MAT.carbon).plate((u, v) => [lerp(.05, .115, u), lerp(-.02, .03, v), .032 + .008 * u], 2, 2, .003, { mirror });
  }
  B.use(MAT.black).sweep([[0, 0, .01], [0, -.004, .1]], (t, q) => [.03 * Math.cos(q), .03 * Math.sin(q)], { n: 1, m: 14 });
  // Gloves: palm, fingers round the grip, thumb
  B.use(MAT.glove).sweep([[W + .03, -.035, -.04], [W + .021, -.004, -.03], [W + .012, .03, -.012]], (t, q) => { const e = Math.sin(clamp(t, .04, .96) * Math.PI) ** .35; return [.024 * e * Math.cos(q), .037 * e * Math.sin(q)]; }, { n: 10, m: 14, mirror, up: [1, 0, 0] });
  const tip = (t, a) => t > a ? Math.sqrt(Math.max(0, 1 - ((t - a) / (1.005 - a)) ** 2)) : 1;
  if (!B.lod) for (let k = 0; k < 4; k++) { const y = .031 - k * .0195; B.use(k % 2 ? MAT.glove : MAT.glove2).sweep([[W + .022, y, -.022], [W + .031, y, .004], [W + .014, y - .001, .023], [W - .013, y - .002, .017]], (t, q) => [.0095 * tip(t, .85) * Math.cos(q), .0105 * tip(t, .85) * Math.sin(q)], { n: 10, m: 8, mirror, up: [0, 1, 0] }); }
  B.use(MAT.glove2).sweep([[W + .016, .012, -.03], [W - .004, .03, -.026], [W - .024, .04, -.015]], (t, q) => [.011 * tip(t, .8) * Math.cos(q), .011 * tip(t, .8) * Math.sin(q)], { n: 8, m: 8, mirror });
}
function buildForearm(B) { // elbow at 0, wrist at z = 1; scaled to length
  const r = (t, k) => .048 - .012 * t + .002 * Math.sin(t * 34 + k);
  B.use(MAT.suit).sweep([[0, 0, 0], [0, 0, .82]], (t, q) => [r(t, 0) * Math.cos(q), r(t, 1) * Math.sin(q)], { n: 18, m: 14, caps: true });
  B.use(MAT.glove).sweep([[0, 0, .74], [0, 0, 1.02]], (t, q) => [(.041 - .008 * t) * Math.cos(q), (.041 - .008 * t) * Math.sin(q)], { n: 3, m: 14, caps: true });
}
// One corner, built for the car's left (outer face +x); side -1 mirrors it. Rotation is done in the shader, so tyre and duct are one mesh.
function buildCorner(B, front, side) {
  const h = (front ? WF : WR) / 2, S = 64, p0 = B.p.length, i0 = B.i.length;
  const half = [[0, TR], [h * .45, TR - .0008], [h * .72, TR - .003], [h * .86, TR - .0075], [h * .945, TR - .017], [h * .99, TR - .032], [h * 1.005, TR - .052], [h * .995, TR - .078], [h * .965, TR - .1], [h * .925, TR - .116], [h * .9, .238]];
  const prof = [...half.slice(1).reverse().map(([x, r]) => [-x, r]), ...half], keep = B.lod === 2 ? [0, 6, 14, 20] : B.lod ? [0, 3, 5, 7, 10, 13, 15, 17, 20] : null;
  B.use(MAT.tyre).lathe(keep ? keep.map(i => prof[i]) : prof, S);
  if (B.lod < 2) B.use(MAT.metal).lathe([[h * .9, .2385], [h * .935, .2385], [h * .94, .234], [h * .93, .2295], [h * .87, .227]], S);
  B.use(MAT.cover).lathe(B.lod ? [[h * .9, .24], [h * .86, .13], [h * .76, 0]] : [[h * .87, .228], [h * .88, .19], [h * .86, .13], [h * .8, .075], [h * .76, .045], [h * .76, 0]], S, { dir: [1, 0, 0] });
  if (!B.lod) B.use(MAT.accent).lathe([[h * .76, .032], [h * .86, .031], [h * .88, .026], [h * .88, .014], [h * .82, .012], [h * .82, 0]], 6, { crisp: true });
  // Inner side: rim barrel, glowing disc gap, brake drum
  const y = -h * 1.18;
  if (B.lod < 2) { B.use(MAT.metal).lathe([[-h * .9, .2385], [-h * .94, .235], [-h * .93, .229], [-h * .6, .224]], S, { dir: [-1, 0, 0] }); B.use(MAT.brake).lathe([[-h * .62, .226], [-h * .62, .198]], S, { dir: [-1, 0, 0] }); }
  B.use(MAT.carbon).lathe(B.lod > 1 ? [[-h * .9, .24], [y, .17], [y, 0]] : [[-h * .6, .2], [-h * 1.0, .198], [-h * 1.12, .188], [-h * 1.16, .165], [y, .06], [y, 0]], S, { dir: [-1, 0, 0] });
  if (B.lod < 2) {
    const f = front ? 1 : .85;
    B.sweep([[y - .012, 0, .16 * f], [y - .02, .01, .06], [y + .01, .02, -.04]], (t, q) => { const k = 1 - .35 * t; return [.036 * k * spow(Math.cos(q), .6), .095 * k * spow(Math.sin(q), .6)]; }, { n: 8, m: 18 });
    B.use(MAT.dark).grid((u, v) => { const q = v * 6.2832; return [y - .012 + u * .03 * spow(Math.cos(q), .6), u * .085 * spow(Math.sin(q), .6), .15 * f]; }, 1, B.seg(18, 6), { dir: [0, 0, 1] });
    B.use(MAT.carbon);
    if (front) { // deflector arcing over the inner shoulder of the tyre
      B.plate((u, v) => { const a = lerp(.95, 2.45, u), r = TR + .03 + .012 * Math.sin(u * 3.14), w = Math.sin(clamp(u * 1.02 + .02) * Math.PI) ** .45; return [-h * .98 + .125 * v * w - .012, r * Math.sin(a) - .012 * v * v, r * Math.cos(a)]; }, B.seg(26, 6), B.seg(5, 1), .004);
      B.plate((u, v) => { const r = lerp(.17, TR + .032, v), a = lerp(1.32, 1.62, u) + .1 * v; return [lerp(y + .02, -h - .008, smooth(0, .5, v)) - .006, r * Math.sin(a), r * Math.cos(a)]; }, B.seg(3, 1), B.seg(10, 3), .005);
    } else if (!B.lod) for (let k = 0; k < 4; k++) B.foil({ le: s => [lerp(y - .075, y + .02, s), -.06 + k * .07, -.02 - .012 * k], ch: () => .11, an: () => .35, cam: .1, th: .09, n: 1, nc: 8 });
  }
  if (side < 0) { for (let k = p0; k < B.p.length; k += 3) { B.p[k] *= -1; B.n[k] *= -1; } for (let k = i0; k < B.i.length; k += 3) { const t = B.i[k + 1]; B.i[k + 1] = B.i[k + 2]; B.i[k + 2] = t; } }
}
const HUB = [[XF, TR, FA], [-XF, TR, FA], [XR, TR, RA], [-XR, TR, RA]];

/* ---------- Ambient occlusion baked into vertices by marching a voxel grid ---------- */
function bakeAO(solid, targets) {
  const C = .03, nx = 72, ny = 40, nz = 198, x0 = -1.08, z0 = -2.72, G = new Uint8Array(nx * ny * nz);
  const cell = (x, y, z) => { const i = Math.floor((x - x0) / C), j = Math.floor(y / C), k = Math.floor((z - z0) / C); return i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz ? -1 : (k * ny + j) * nx + i; };
  for (const { b, m } of solid) {
    const p = b.p.slice(); if (m) { const v = new THREE.Vector3(); for (let i = 0; i < p.length; i += 3) v.fromArray(p, i).applyMatrix4(m).toArray(p, i); }
    for (let t = 0; t < b.i.length; t += 3) {
      const a = b.i[t] * 3, c = b.i[t + 1] * 3, d = b.i[t + 2] * 3, D = (q, r) => Math.hypot(p[q] - p[r], p[q + 1] - p[r + 1], p[q + 2] - p[r + 2]), n = Math.max(1, Math.ceil(Math.max(D(a, c), D(a, d), D(c, d)) / .022));
      for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) { const u = i / n, w = j / n, q = 1 - u - w, k = cell(p[a] * q + p[c] * u + p[d] * w, p[a + 1] * q + p[c + 1] * u + p[d + 1] * w, p[a + 2] * q + p[c + 2] * u + p[d + 2] * w); if (k >= 0) G[k] = 1; }
    }
  }
  const dirs = []; for (let i = 0; i < 48; i++) { const y = 1 - 2 * (i + .5) / 48, r = Math.sqrt(1 - y * y), a = i * 2.39996; dirs.push([r * Math.cos(a), y, r * Math.sin(a)]); }
  const steps = [.05, .08, .115, .155, .205, .27, .35, .46, .6], v = new THREE.Vector3(), w = new THREE.Vector3();
  for (const { b, m, gain = 1 } of targets) for (let i = 0; i < b.p.length; i += 3) {
    v.fromArray(b.p, i); w.fromArray(b.n, i); if (m) { v.applyMatrix4(m); w.transformDirection(m); }
    let sum = 0, occ = 0; const ox = v.x + w.x * .032, oy = v.y + w.y * .032, oz = v.z + w.z * .032;
    for (const d of dirs) {
      const c = d[0] * w.x + d[1] * w.y + d[2] * w.z; if (c < .12) continue; sum += c;
      for (const t of steps) { const y = oy + d[1] * t; if (y < 0) { occ += c * (1 - t * .8); break; } const k = cell(ox + d[0] * t, y, oz + d[2] * t); if (k >= 0 && G[k]) { occ += c * (1 - t * 1.1); break; } }
    }
    b.m[i / 3 * 4] = clamp(1 - gain * occ / Math.max(sum, .01) * 1.12, .04, 1);
  }
}

let SHARED = null;
function shared() {
  if (SHARED) return SHARED;
  const T = (p, r = 0) => new THREE.Matrix4().makeRotationX(r).setPosition(...p), one = (l, f, ...a) => { const b = new Mesher(l); f(b, ...a); return b; };
  const lods = [0, 1, 2].map(l => {
    const body = new Mesher(l); for (const f of [buildTub, buildCover, buildFloor, buildFrontWing, buildRearWing, buildSuspension, buildHalo, buildDetails, buildDriver]) f(body);
    const parts = { body }, corner = l => HUB.map((_, i) => one(l, buildCorner, i < 2, i % 2 ? -1 : 1));
    if (!l) Object.assign(parts, { helmet: one(0, buildHelmet), steer: one(0, buildWheel), arm: one(0, buildForearm) });
    else { body.X = T(HEAD); buildHelmet(body); body.X = l === 1 ? T(SW, TILT) : null; if (l === 1) buildWheel(body); body.X = null; }
    if (l < 2) parts.corner = corner(l);
    else corner(2).forEach((b, i) => { const off = body.p.length / 3, p = HUB[i]; for (let k = 0; k < b.p.length; k += 3) { body.p.push(b.p[k] + p[0], b.p[k + 1] + p[1], b.p[k + 2] + p[2]); body.s.push(10 + i); } for (const k of ['n', 'c', 'm']) for (const x of b[k]) body[k].push(x); for (const k of b.i) body.i.push(k + off); });
    return parts;
  });
  const L0 = lods[0], corners = (l, gain) => lods[l].corner.map((b, i) => ({ b, m: T(HUB[i]), gain })), head = { b: L0.helmet, m: T(HEAD), gain: .8 };
  bakeAO([{ b: L0.body }, head, ...corners(0)], [{ b: L0.body }, head, { b: L0.steer, m: T(SW, TILT), gain: .8 }, ...corners(0, .85), { b: lods[1].body }, ...corners(1, .85), { b: lods[2].body }]);
  const calls = [10, 5, 1], stats = lods.map((p, l) => ({ triangles: Object.entries(p).reduce((s, [k, b]) => s + (Array.isArray(b) ? b.reduce((q, c) => q + c.tris, 0) : b.tris * (k === 'arm' ? 2 : 1)), 0) + (l ? 0 : 2), drawCalls: calls[l] }));
  const geo = lods.map(p => Object.fromEntries(Object.entries(p).map(([k, b]) => [k, Array.isArray(b) ? b.map(x => x.geometry()) : b.geometry()])));
  return SHARED = { geo, stats, tex: sharedTextures() };
}
/** Triangles and draw calls per LOD, without shadow passes or the one-quad contact shadow. */
export const getStats = () => shared().stats;

/* ---------- Textures ---------- */
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; };
const DW = 2048, DH = 1536, PX = DW / 2.6, SX = 1024 / 2.8, YB1 = 632, YB2 = 1000, YR = 1266; // decal sheet layout, mirrored by decalUV in the shader
function sharedTextures() {
  // Carbon 2x2 twill: rg = normal, b = tow brightness
  const n = 128, [c, g] = canvas(n, n), im = g.createImageData(n, n), t = 16;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const X = Math.floor(x / t), Y = Math.floor(y / t), warp = (X + Y) % 4 < 2, fx = (x % t + .5) / t * 2 - 1, fy = (y % t + .5) / t * 2 - 1, fib = Math.sin((warp ? x : y) * 2.6) * .1, i = (y * n + x) * 4;
    im.data[i] = 128 + 102 * (warp ? fx * .55 + fib : fx * .12); im.data[i + 1] = 128 + 102 * (warp ? fy * .12 : fy * .55 + fib); im.data[i + 2] = (warp ? 170 : 92) + 260 * fib - 100 * Math.max(Math.abs(warp ? fx : fy) - .72, 0); im.data[i + 3] = 255;
  }
  g.putImageData(im, 0, 0); const carbon = new THREE.CanvasTexture(c); carbon.wrapS = carbon.wrapT = THREE.RepeatWrapping; carbon.anisotropy = 4;
  // Tileable value noise: fine, medium, coarse
  const N = 256, [d, q] = canvas(N, N), id = q.createImageData(N, N); let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const o = [8, 16, 32, 64, 128, 256].map(f => { const a = Array.from({ length: f * f }, rnd); return (x, y) => { const u = x / N * f, v = y / N * f, i = Math.floor(u), j = Math.floor(v), s = smooth(0, 1, u - i), w = smooth(0, 1, v - j), A = (p, r) => a[(r % f) * f + p % f]; return lerp(lerp(A(i, j), A(i + 1, j), s), lerp(A(i, j + 1), A(i + 1, j + 1), s), w); }; });
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const i = (y * N + x) * 4, a = o.map(f => f(x, y)); id.data[i] = 127 * (a[4] + a[5]); id.data[i + 1] = 255 * (a[2] * .5 + a[3] * .3 + a[4] * .2); id.data[i + 2] = 255 * (a[0] * .55 + a[1] * .3 + a[2] * .15); id.data[i + 3] = 255; }
  q.putImageData(id, 0, 0); const noise = new THREE.CanvasTexture(d); noise.wrapS = noise.wrapT = THREE.RepeatWrapping;
  // Tyre sidewall ring: x = angle, y = radius .24 to .34
  const [e, s] = canvas(2048, 128); s.textBaseline = 'middle';
  for (const k of [0, 1]) {
    s.save(); s.translate(k * 1024, 0); s.fillStyle = '#e9c21c'; s.font = 'italic 900 74px "Arial Black", Arial, sans-serif'; s.letterSpacing = '14px'; s.fillText('VELOR', 60, 62);
    s.fillStyle = '#dcdcdc'; s.font = '700 30px Arial, sans-serif'; s.letterSpacing = '5px'; s.fillText('GRIPLINE  S3', 640, 48); s.fillStyle = '#8d8d8d'; s.font = '600 17px Arial, sans-serif'; s.letterSpacing = '2px'; s.fillText(k ? '305/720 R18  LOT 2214' : '18 IN  COMPETITION ONLY', 640, 82);
    s.fillStyle = '#e9c21c'; s.fillRect(40, 108, 430, 7); s.fillRect(640, 108, 330, 7); s.restore();
  }
  const tyre = new THREE.CanvasTexture(e); tyre.colorSpace = THREE.SRGBColorSpace; tyre.wrapS = THREE.RepeatWrapping; tyre.anisotropy = 8; tyre.premultiplyAlpha = true;
  // Panel lines and fasteners in the decal layout; white = flush
  const [f, l] = canvas(DW, DH); l.fillStyle = '#fff'; l.fillRect(0, 0, DW, DH); l.strokeStyle = '#000'; l.lineWidth = 2.6; l.lineJoin = 'round';
  const D = decalSpace(l), bolt = (x, y) => { l.fillStyle = '#777'; l.beginPath(); l.arc(x, y, 5, 0, 7); l.fill(); l.lineWidth = 1.6; l.stroke(); l.lineWidth = 2.6; };
  for (const k of [1, -1]) {
    D.pathTop([[k * .3, 2.3], [0, 2.3]]); D.pathTop([[k * .3, 1.12], [k * .15, 1.12], [k * .11, 1.18], [0, 1.18]]); D.pathTop([[0, 2.02], [k * .098, 2.02], [k * .112, 2.0], [k * .134, 1.56], [k * .12, 1.54], [0, 1.54]]);
    for (const x of [.03, .085]) bolt(...D.top(k * x, 2.335));
  }
  D.pathSide([[2.3, .1], [2.3, .7]]); D.pathSide([[1.12, .1], [1.12, .7]]); D.pathSide([[-.52, .98], [-.56, .72], [-.6, .62], [-.62, .3], [-.5, .1]]); D.pathSide([[-1.28, .95], [-1.3, .55], [-1.36, .1]]); D.pathSide([[.1, .62], [.06, .3]]); D.pathSide([[-.6, .705], [-1.3, .57], [-2.0, .42]]);
  for (const [z, y] of [[-.57, .8], [-.58, .7], [-.64, .5], [-.65, .4], [-1.27, .74], [-1.33, .45], [-.9, .675], [-1.1, .635], [-1.6, .54]]) D.side(z, y).forEach(p => bolt(...p));
  const panel = new THREE.CanvasTexture(f); panel.anisotropy = 8;
  return { carbon, noise, tyre, panel };
}
// Car metres to decal pixels. side() gives the left and right flank positions.
function decalSpace(g) {
  const top = (x, z) => [(z - .6) * PX, (x + .4) * PX];
  const side = (z, y) => z <= .4 ? [[(.4 - z) * SX, YB1 + (1 - y) * SX, 1], [1024 + (z + 2.4) * SX, YB1 + (1 - y) * SX, -1]] : [[(3.2 - z) * SX, YB2 + (.72 - y) * SX, 1], [1024 + (z - .4) * SX, YB2 + (.72 - y) * SX, -1]];
  const line = p => { g.beginPath(); p.forEach((a, i) => i ? g.lineTo(a[0], a[1]) : g.moveTo(a[0], a[1])); g.stroke(); };
  const text = (t, font, m, edge) => { g.save(); g.setTransform(...m); g.lineJoin = 'round'; g.font = font.replace('$', '100px'); g.textAlign = 'center'; g.textBaseline = 'middle'; if (edge) { g.strokeStyle = edge; g.lineWidth = 20; g.strokeText(t, 0, 4); } g.fillText(t, 0, 4); g.restore(); };
  return { top, side, pathTop: p => line(p.map(([x, z]) => top(x, z))), pathSide: p => { for (const k of [0, 1]) line(p.map(([z, y]) => side(z, y)[k])); },
    // pod = readable from behind, the way the camera looks; otherwise from the front
    textTop(t, x, z, h, font, pod, edge) { const [a, b] = top(x, z), k = h * PX / 100; text(t, font, pod ? [0, -k, -k, 0, a, b] : [0, k, k, 0, a, b], edge); },
    textSide(t, z, y, h, font, slant = 0) { for (const [a, b, s] of side(z, y)) { const k = h * SX / 100; text(t, font, [k, slant * k * s, 0, k, a, b]); } } };
}
const F1 = 'italic 900 $ "Arial Black", Arial, sans-serif', F2 = '700 $ "Segoe UI", Arial, sans-serif';
let sheet = null; // full-size scratch canvas, reused for the smaller rival sheets
function drawDecals(c, L) {
  const full = c.width === DW, [f, G] = full ? [c, c.getContext('2d')] : sheet || (sheet = canvas(DW, DH)), ink = L.ink || '#ffffff', [a, b, d] = L.sponsors, D = decalSpace(G);
  G.clearRect(0, 0, DW, DH); G.letterSpacing = '2px';
  G.fillStyle = L.noseInk || ink; D.textTop(String(L.number), 0, 2.56, .15, F1, false);
  G.fillStyle = ink; D.textTop(a, 0, 1.8, .056, F1, true, L.base); D.textTop(d, 0, 1.36, .036, F2, true, L.base); D.textTop(b, 0, 2.15, .034, F2, true, L.base);
  D.textSide(a, -.1, .515, .135, F1); D.textSide(b, -.98, .72, .075, F2, .12); D.textSide(d, .92, .5, .062, F2); D.textSide(b, 1.62, .435, .05, F2, .07); D.textSide(String(L.number), -1.52, .7, .1, F1, .2);
  G.fillStyle = L.wingInk || ink; D.textSide(d, -2.17, .74, .06, F2); D.textSide(d, 2.62, .17, .04, F2);
  G.save(); G.setTransform(1.7, 0, 0, 1, 1024, YR + 74); G.font = F1.replace('$', '92px'); G.textAlign = 'center'; G.textBaseline = 'middle'; G.letterSpacing = '26px'; G.fillText(a, 0, 4); G.restore();
  if (!full) { const g = c.getContext('2d'); g.clearRect(0, 0, c.width, c.height); g.imageSmoothingQuality = 'high'; g.drawImage(f, 0, 0, c.width, c.height); }
}

/* ---------- Liveries ---------- */
const LV = (name, base, accent, trim, helmet, number, pattern, finish, sponsors, x) => ({ name, base, accent, trim, helmet, number, pattern, finish, sponsors, ...x });
/** pattern: 0 blade, 1 twin stripe, 2 wave, 3 slashes, 4 halftone, 5 two-tone. finish: 0 gloss, 1 satin. */
export const LIVERIES = [
  LV('Violet Hour', '#3a1078', '#c9ff3d', '#f2f0fa', '#c9ff3d', 27, 0, 0, ['NORVANE', 'Quillon Labs', 'OSTREL'], { noseInk: '#1b0a38' }),
  LV('Ember Works', '#c4160f', '#f3efe6', '#1a1a1c', '#f3efe6', 8, 2, 0, ['TARRAGO', 'Fenwick Steel', 'HALCYTE'], { noseInk: '#1a1a1c' }),
  LV('Tidewater', '#0b5f6b', '#ff7a2f', '#eafcff', '#ff7a2f', 41, 3, 0, ['MARLUNE', 'Drift & Co', 'OSTREL']),
  LV('Paper Crane', '#eceae4', '#d5203a', '#17181c', '#d5203a', 5, 1, 0, ['KIRUNE', 'Northlight', 'HALCYTE'], { ink: '#17181c' }),
  LV('Night Ferry', '#0c1a3a', '#e8b53a', '#e8b53a', '#f4f4f4', 63, 0, 1, ['PELLAGRO', 'Harbour Nine', 'VANTREL'], { noseInk: '#0c1a3a' }),
  LV('Lime Kiln', '#17191d', '#a6e22a', '#f2f2f2', '#a6e22a', 19, 4, 1, ['VOLTRESK', 'Quillon Labs', 'HALCYTE']),
  LV('Coral Reef', '#ef5a4c', '#0d2f4f', '#ffd9c7', '#0d2f4f', 34, 5, 0, ['SOLVEIN', 'Drift & Co', 'MARLUNE']),
  LV('Glacier', '#9cc7dc', '#0f3d8c', '#ffffff', '#ffffff', 72, 2, 0, ['ISKALDE', 'Northlight', 'VANTREL'], { ink: '#0b2350', noseInk: '#ffffff' }),
  LV('Old Orchard', '#0d3b26', '#e9dcb5', '#c8862b', '#e9dcb5', 12, 1, 0, ['BRAMLEY', 'Fenwick Steel', 'OSTREL']),
  LV('Sodium Lamp', '#f08a00', '#101114', '#ffffff', '#101114', 50, 3, 0, ['LUMARIC', 'Harbour Nine', 'KIRUNE'], { ink: '#101114', noseInk: '#ffffff' }),
  LV('Signal Pink', '#e0218a', '#14e0c8', '#ffffff', '#14e0c8', 77, 5, 0, ['ZEPHYRA', 'Quillon Labs', 'SOLVEIN']),
  LV('Gunmetal', '#5b636d', '#ff3b1f', '#0f1012', '#ff3b1f', 90, 4, 1, ['FERROVAN', 'Northlight', 'PELLAGRO']),
];
const fillLivery = l => { const d = LIVERIES[0], number = l.number ?? d.number; return { trim: '#f2f2f2', pattern: (Math.abs(parseInt(number)) || 0) % 6, finish: 0, sponsors: d.sponsors, ink: M(0, l.base || d.base).color.reduce((s, x, i) => s + x * [.21, .72, .07][i], 0) > .4 ? '#17181c' : '#ffffff', ...l, base: l.base || d.base, accent: l.accent || d.accent, helmet: l.helmet || l.accent || d.helmet, number }; };

/* ---------- Shader ---------- */
const VERT_HEAD = '\nattribute vec4 aM; attribute float aS; varying vec3 vP; varying vec3 vNo; varying vec4 vMt; uniform vec4 uSus;\n';
const FRAG_HEAD = `
varying vec3 vP; varying vec3 vNo; varying vec4 vMt;
uniform mat3 normalMatrix; uniform vec3 uBase, uAcc, uTrim, uHelm; uniform vec4 uFx; uniform vec4 uSpin; uniform float uPat, uSatin;
uniform sampler2D tDecal, tPanel, tCarbon, tNoise, tTyre;
float gR, gM, gCC, gPx; vec3 gN, gE;
#ifdef FINE
#define TAPS 9
#else
#define TAPS 4
#endif
float aa(float d){ return clamp(.5 + d / gPx, 0., 1.); }
float hash(vec3 p){ p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
// Decal sheet lookup. Gradients come from the position, so projection changes leave no seams.
vec4 decalMap(sampler2D t, vec3 p, vec3 n){
  const float S = 1024. / 2.8, W = ${PX.toFixed(3)}; vec2 q, gx, gy; vec3 a = dFdx(p), b = dFdy(p); float s = p.x > 0. ? -S : S;
  if (n.y > .62 && p.z > .62) { q = vec2((p.z - .6) * W, (clamp(p.x, -.399, .399) + .4) * W); gx = a.zx * W; gy = b.zx * W; }
  else if (n.z < -.35 && p.z < -2.2 && p.y > .8) { q = vec2((.5 - p.x) * 2048., ${YR}. + (.99 - p.y) * 850.); vec2 k = vec2(-2048., -850.); gx = a.xy * k; gy = b.xy * k; }
  else { q = p.z < .4 ? vec2(p.x > 0. ? (.4 - p.z) * S : 1024. + (p.z + 2.4) * S, ${YB1}. + clamp((1. - p.y) * S, 1., 363.)) : vec2(p.x > 0. ? (3.2 - p.z) * S : 1024. + (p.z - .4) * S, ${YB2}. + clamp((.72 - p.y) * S, 1., 262.)); gx = a.zy * vec2(s, -S); gy = b.zy * vec2(s, -S); }
  vec2 z = vec2(1. / 2048., -1. / 1536.); return textureGrad(t, vec2(0., 1.) + q * z, gx * z, gy * z);
}
void carbonLook(vec3 p, vec3 n, out vec3 col, float gloss){
  vec3 a = abs(n), tx = vec3(1,0,0), ty = vec3(0,1,0); vec2 uv = p.xy;
  if (a.y > a.x && a.y > a.z) { uv = p.xz; ty = vec3(0,0,1); } else if (a.x > a.z) { uv = p.zy; tx = vec3(0,0,1); }
  #ifdef FINE
  vec3 w = texture2D(tCarbon, uv * 44.).rgb; vec2 b = w.rg * 2. - 1.; gN += (tx * b.x + ty * b.y) * .2 * smoothstep(.006, .001, gPx); col = mix(vec3(.0075), vec3(.032), w.b);
  #else
  col = vec3(.017);
  #endif
  gR = mix(.5, .36, gloss) + texture2D(tNoise, uv * 1.7).g * .12; gM = 0.; gCC = gloss * .7;
}
float pattern(vec3 p, vec3 n, out float pin){
  float ax = abs(p.x), a, tip = p.z - 2.42 - ax * 1.1, tail = -(p.z + .55 + (.72 - p.y) * 1.25); pin = -1.;
  if (uPat < .5) { float spear = p.z > .75 && n.y > .3 ? .022 + .03 * (p.z - .75) - ax : -1.; a = max(max(tip, tail), spear); pin = .014 - abs(tail + .07); }
  else if (uPat < 1.5) { float c = ax - .055; a = (n.y > .25 || p.z < -.4) && p.z < 2.9 ? min(c, .045 - c) : -1.; if (p.z < .5) a = max(a, min(.5 - p.y + .1 * p.z, p.y - .37 - .03 * p.z)); if (p.z > .5) pin = min(a + .02, -a - .008); }
  else if (uPat < 2.5) { float w = .43 + .075 * sin(p.z * 2.1 + .9) + .06 * min(p.z, 0.) - p.y; a = p.z > .8 ? tip : w; pin = p.z > .8 ? .012 - abs(tip + .06) : .008 - abs(w + .032); }
  else if (uPat < 3.5) { float q = p.z + (p.y - .5) * .9 - ax * .35, k = p.z > .8 ? smoothstep(1.7, 3., p.z) : smoothstep(-.1, -2.1, p.z); a = k < .02 ? -1. : (k * 1.15 - abs(fract(q * 2.6) - .5) * 2.) * .19; }
  else if (uPat < 4.5) { vec2 g = mat2(.866, .5, -.5, .866) * ((n.y > .62 ? p.zx : p.zy) * 26.); float k = p.z > .9 ? smoothstep(1.5, 3., p.z) : smoothstep(.2, -1.9, p.z); a = (k * .78 - length(fract(g) - .5)) / 26.; }
  else { a = p.z > .85 ? ax - (.05 + .055 * (3.05 - p.z)) : .565 + .11 * sin(p.z * 1.3 - .2) - p.y; pin = .006 - abs(a + .012); }
  return a;
}
vec3 paintLook(vec3 p, vec3 n, float kind){
  vec3 col = kind > 9.5 ? uTrim : uAcc; if (kind < .5) { float pin, a = pattern(p, n, pin); if (abs(p.x) > .165 && abs(p.x) < .93 && p.z > 2.25) { a = -1.; pin = -1.; } col = mix(mix(uBase, uAcc, aa(a)), uTrim, aa(pin)); }
  gCC = mix(1., .22, uSatin); gR = mix(.38, .5, uSatin); gM = .3;
  #ifdef FINE
  float fl = smoothstep(.0022, .0007, gPx); if (fl > 0.) { vec3 h = floor(p * 900.); gN += (vec3(hash(h), hash(h + 7.), hash(h + 13.)) - .5) * .15 * fl; } // metallic flake
  #endif
  if (kind < .5) { // bare carbon low down, decals, panel gaps
    float low = p.z > .9 ? .245 + .03 * sin(p.z * 3.) - .05 * smoothstep(2., 3., p.z) : (p.z > -1.9 ? .235 - .03 * p.z : abs(p.x) > .4 ? .5 + .25 * (p.z + 2.1) : -1.); if (abs(p.x) > .9) low = .085;
    if (abs(p.x) > .165 && p.z > 2.25) low = .085;
    float cm = aa(low - p.y); vec4 d = decalMap(tDecal, p, n); bool flank = !(n.y > .62 && p.z > .62) && !(n.z < -.35 && p.z < -2.2 && p.y > .8);
    if (flank && (n.x * p.x < 0. || (p.z < .45 && p.z > -.5 && abs(p.x) < .42) || (p.z < -1.95 && abs(p.x) < .4) || (p.z > 2.3 && abs(p.x) > .17 && abs(p.x) < .93))) d = vec4(0.); // not on inner faces, inside the ducts or on flap edges
    if (!flank && p.z > .62 && abs(p.x) > .17 && p.z > 2.25) d = vec4(0.); d.rgb = min(d.rgb / pow(max(d.a, .02), 2.2), vec3(1.)); col = mix(col, d.rgb, d.a); gM *= 1. - d.a;
    if (abs(p.x) < .8 && p.z > -2.1 && p.z < 2.7) { float g = 1. - decalMap(tPanel, p, n).r; col *= 1. - .82 * g; gCC *= 1. - g; gR = mix(gR, .8, g); }
    if (cm > 0.) { vec3 c2; float r = gR, m = gM, c = gCC; carbonLook(p, n, c2, .6); col = mix(col, c2, cm); gR = mix(r, gR, cm); gM = mix(m, gM, cm); gCC = mix(c, gCC, cm); }
  }
  return col;
}
void grime(vec3 p, vec3 n, inout vec3 col){ // rubber dust: low, on leading edges and behind the wheels
  vec2 uv = abs(n.y) > .6 ? p.xz : p.zy; vec3 t = texture2D(tNoise, uv * vec2(1.3, 1.9)).rgb; float f = texture2D(tNoise, uv * vec2(7., 11.)).r;
  float k = smoothstep(.5, .05, p.y) * .5 + smoothstep(.2, .9, n.z) * .16 + smoothstep(-1.2, -2.3, p.z) * .22 + .05; k *= smoothstep(.3, .75, t.b * .6 + t.g * .4) * (.55 + .45 * f);
  col = mix(col, vec3(.05, .043, .036), k * .75); gR = mix(gR, .85, k * .7) + (t.g - .5) * .06; gCC *= 1. - .75 * k;
}
void wheelLook(vec3 p, vec3 n, float kind, inout vec3 c){ // drawn unrotated: spin moves the angle, motion blur averages along it
  float r = length(p.yz), th = atan(p.y, p.z) - uSpin.x, dx = (p.z * dFdx(p.y) - p.y * dFdx(p.z)) / (r * r), dy = (p.z * dFdy(p.y) - p.y * dFdy(p.z)) / (r * r), blur = uSpin.y, sg = n.x > 0. ? 1. : -1.;
  if (kind < 5.5) {
    float tread = smoothstep(.335, .35, r); vec4 mk = vec4(0.);
    if (r < .342) { vec2 gx = vec2(dx / 6.28318, dFdx(r) * 10.), gy = vec2(dy / 6.28318, dFdy(r) * 10.); gx.x = max(abs(gx.x), blur * .16 / float(TAPS)) * (gx.x < 0. ? -1. : 1.); for (int i = 0; i < TAPS; i++) mk += textureGrad(tTyre, vec2(sg * (th + blur * (float(i) / float(TAPS - 1) - .5)) / 6.28318, (r - .24) / .1), gx, gy); mk /= float(TAPS); }
    float gr = texture2D(tNoise, vec2(p.x * 9., th * 1.2)).g, fn = texture2D(tNoise, vec2(p.x * 3., th * 9.)).r, ln = texture2D(tNoise, vec2(p.x * 14., .3)).r, keep = 1. / (1. + blur * 9.);
    vec3 tr = mix(vec3(.019), vec3(.05, .046, .042), mix(.5, gr, .3 + .7 * keep) * .6 + ln * .3) * mix(1., .8 + .4 * fn, keep); tr = mix(tr, vec3(.075, .068, .06), .5 * smoothstep(.45, .8, ln) * smoothstep(.16, .05, abs(p.x)));
    vec3 sw = vec3(.0155) * (.85 + .3 * texture2D(tNoise, vec2(th * 1.2, r * 4.)).g) * (1. - mk.a) + mk.rgb * .8; sw *= 1. - .35 * (1. - smoothstep(0., .0016, abs(r - .333)));
    c = mix(sw, tr, tread); gR = mix(.68, .92 - .16 * ln, tread);
  } else {
    float t = th / 6.28318, fw = max(abs(dx), abs(dy)) * .16 + 1e-5, b = blur * .16; // edges soften over the swept arc, then settle to the average
    float m = mix(clamp((abs(fract(t * 5. + (r - .1) * 1.6) - .5) * 2. - .8) * .1 / (fw + b) + .5, 0., 1.), .22, smoothstep(.1, .19, b)), v = mix(clamp((abs(fract(t * 20.) - .5) * 2. - .62) * .025 / (fw + b) + .5, 0., 1.), .38, smoothstep(.01, .04, b));
    m *= step(.085, r) * step(r, .182); v *= step(.196, r) * step(r, .212); vec3 cb; carbonLook(p, n, cb, .5); gN /= 1. + blur * 20.;
    c = mix(mix(cb, uAcc * .85, max(m, step(.2185, r) * step(r, .2225))), vec3(.002), v); gR = .4; gCC = .4 * (1. - v); gE = vec3(1., .16, .02) * uFx.y * uFx.y * 2.2 * v;
  }
}
void surface(inout vec3 c, out float rough, out float metal){
  vec3 p = vP, n = normalize(vNo); gPx = .7 * (length(dFdx(p)) + length(dFdy(p))) + 1e-5; float kind = floor(vMt.w + .5); gN = vec3(0); gE = vec3(0); gR = vMt.y; gM = vMt.z; gCC = 0.;
  if (kind < .5 || kind == 7. || kind == 10.) { c = paintLook(p, n, kind); grime(p, n, c); }
  else if (kind == 1.) { carbonLook(p, n, c, .55); grime(p, n, c); }
  else if (kind == 3.) { c = vec3(.09, .004, .006); gR = .2; gCC = 1.; gE = vec3(1., .03, .02) * uFx.x * (3. + 7. * smoothstep(.5, .1, length(fract(p.xy * 60.) - .5))); }
  else if (kind == 4.) gE = vec3(1., .16, .02) * uFx.y * uFx.y * 5. * smoothstep(.195, .21, length(p.yz));
  else if (kind == 5. || kind == 6.) wheelLook(p, n, kind, c);
  else if (kind == 8.) { // helmet, own space
    float y = p.y, ax = abs(p.x), w = y - .018 - .03 * cos(atan(p.x, p.z) * 2.); vec3 k = distance(uHelm, uBase) < .15 ? uTrim : uBase; c = mix(mix(uHelm, k, aa(-w - .012)), uTrim, aa(.0045 - abs(w)));
    c = mix(c, k, aa(min(min(ax - .012, .034 - ax), y - .05))); float ch = .012 - abs(fract((p.z + ax * .9) * 14.) / 14. - .036); c = mix(c, k, aa(min(min(ch, y - .045), min(-p.z - .01, ax - .042)))); gCC = 1.; gR = .35; gM = .12;
  }
  else if (kind == 9.) { float f = 1. - abs(dot(normalize(vNormal), normalize(vViewPosition))); c = mix(mix(vec3(.02, .025, .06), vec3(.35, .12, .02), smoothstep(0., .65, f)), vec3(.05, .16, .3), smoothstep(.55, 1., f)); gCC = 1.; gM = .85; gR = .08; }
  rough = clamp(gR, .02, 1.); metal = gM;
}
`;
function uber(u, fine) {
  const m = fine ? new THREE.MeshPhysicalMaterial({ clearcoat: 1, clearcoatRoughness: .035 }) : new THREE.MeshStandardMaterial();
  m.vertexColors = true; if (fine) m.defines.FINE = 1;
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>' + VERT_HEAD).replace('#include <begin_vertex>', `#include <begin_vertex>
      vP = position; vNo = normal; vMt = aM;
      if (aS >= 9.5) { int c = int(aS + .5) - 10; vec3 h = c < 2 ? vec3(${XF}, ${TR}, ${FA.toFixed(1)}) : vec3(${XR}, ${TR}, ${RA.toFixed(1)}); if (c == 1 || c == 3) h.x = -h.x; vP -= h; }
      else if (aS >= 0.) { int c = int(aS); transformed.y += uSus[c] * (aS - float(c)) * 1.02; }`);
    s.fragmentShader = s.fragmentShader.replace('#include <clipping_planes_pars_fragment>', '#include <clipping_planes_pars_fragment>' + FRAG_HEAD)
      .replace('#include <color_fragment>', '#include <color_fragment>\nfloat uR, uM; surface(diffuseColor.rgb, uR, uM);')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = uR;').replace('#include <metalnessmap_fragment>', 'float metalnessFactor = uM;')
      .replace('#include <normal_fragment_maps>', 'normal = normalize(normal + normalMatrix * gN);').replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += gE;')
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n#ifdef USE_CLEARCOAT\nmaterial.clearcoat *= gCC;\n#endif')
      .replace('#include <aomap_fragment>', `float ao = vMt.x, so = clamp(pow(clamp(dot(normal, normalize(vViewPosition)), 0., 1.) + ao, 1.6) - 1. + ao, 0., 1.), sd = smoothstep(0., .4, ao);
        reflectedLight.indirectDiffuse *= ao; reflectedLight.indirectSpecular *= so; reflectedLight.directDiffuse *= .55 + .45 * sd; reflectedLight.directSpecular *= sd;
        #ifdef USE_CLEARCOAT
        clearcoatSpecularIndirect *= so; clearcoatSpecularDirect *= sd;
        #endif`);
  };
  m.customProgramCacheKey = () => 'openwheel' + (fine ? 1 : 0);
  return m;
}
let GHOST = null; // one pair of materials for every ghost: depth pre-pass, then a rim-lit shell
function ghostMaterials() {
  if (GHOST) return GHOST;
  const pre = new THREE.MeshBasicMaterial({ colorWrite: false }), m = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false });
  m.onBeforeCompile = s => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 gN; varying vec3 gV;').replace('#include <project_vertex>', '#include <project_vertex>\ngN = normalMatrix * normal; gV = -mvPosition.xyz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 gN; varying vec3 gV;').replace('#include <color_fragment>', 'float r = pow(1. - abs(dot(normalize(gN), normalize(gV))), 2.4); diffuseColor = vec4(mix(vec3(.16, .42, .85), vec3(.75, .93, 1.), r) * (.7 + r), .13 + .62 * r);');
  };
  m.customProgramCacheKey = () => 'openwheel-ghost'; return GHOST = { pre, m };
}
let BLOB = null;
function contactShadow() {
  if (!BLOB) {
    const [c, g] = canvas(128, 256); g.filter = 'blur(9px)'; g.fillStyle = 'rgba(0,0,0,.9)'; for (const r of [[36, 40, 56, 172], [20, 60, 18, 34], [90, 60, 18, 34], [18, 182, 22, 34], [88, 182, 22, 34], [24, 22, 80, 14]]) g.fillRect(...r);
    BLOB = [new THREE.PlaneGeometry(2.7, 6.6), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, opacity: .75, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })];
  }
  const m = new THREE.Mesh(...BLOB); m.rotation.set(-Math.PI / 2, 0, Math.PI); m.position.set(0, .018, .2); m.renderOrder = 1; return m;
}

/* ---------- Public model ---------- */
// The renderer calls update(camera) on anything flagged isLOD (but not on a Group), so each car picks its own detail for every view.
class CarGroup extends THREE.Object3D { constructor() { super(); this.isLOD = true; this.autoUpdate = true; this.pick = null; } update(camera) { if (this.pick) this.pick(camera); } }
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), Z = new THREE.Vector3(0, 0, 1), ZERO = [0, 0, 0, 0];

export function createCarModel({ envMap = null, livery = LIVERIES[0], quality = 'high' } = {}) {
  const G = shared(), group = new CarGroup(), body = new THREE.Group(); group.add(body);
  const col = () => ({ value: new THREE.Color() }), decal = new THREE.CanvasTexture(canvas(4, 4)[0]); decal.colorSpace = THREE.SRGBColorSpace; decal.premultiplyAlpha = true;
  const u = { uBase: col(), uAcc: col(), uTrim: col(), uHelm: col(), uPat: { value: 0 }, uSatin: { value: 0 }, uFx: { value: new THREE.Vector4() }, uSus: { value: new THREE.Vector4() }, tDecal: { value: decal }, tPanel: { value: G.tex.panel }, tCarbon: { value: G.tex.carbon }, tNoise: { value: G.tex.noise }, tTyre: { value: G.tex.tyre } };
  const spin = HUB.map(() => ({ value: new THREE.Vector4() })), mk = fine => spin.map(s => { const m = uber({ ...u, uSpin: s }, fine); m.envMap = envMap; return m; }), mats = { fine: mk(true), std: mk(false) };
  const ghost = ghostMaterials(), g0 = G.geo[0]; let isGhost = false, q = quality, lod = -1, L = null;
  const mesh = (g, i = 0, p = body) => { const o = new THREE.Mesh(g, mats.fine[i]); o.userData.slot = i; p.add(o); return o; };
  const main = mesh(g0.body), corners = HUB.map((p, i) => { const o = mesh(g0.corner[i], i); o.position.set(...p); return o; }), head = mesh(g0.helmet); head.position.set(...HEAD); head.rotation.order = 'YXZ';
  const column = new THREE.Group(), turn = new THREE.Group(); column.position.set(...SW); column.rotation.x = TILT; column.add(turn); body.add(column);
  const steer = mesh(g0.steer, 0, turn), arms = [mesh(g0.arm), mesh(g0.arm)], all = [main, ...corners, head, steer, ...arms];
  const [sc, sg] = canvas(256, 156), st = new THREE.CanvasTexture(sc); st.colorSpace = THREE.SRGBColorSpace; st.generateMipmaps = false; st.minFilter = THREE.LinearFilter;
  const scr = new THREE.Mesh(new THREE.PlaneGeometry(.108, .064), new THREE.MeshBasicMaterial({ map: st })); scr.position.set(0, .012, -.0125); scr.rotation.y = Math.PI; turn.add(scr);
  const blob = contactShadow(); group.add(blob);
  const twins = new Map(); // depth pre-pass meshes, made only when a car becomes a ghost

  let shown = '';
  function drawScreen(gear, kmh, rpm) {
    const key = gear + kmh + '|' + Math.round(rpm / 400); if (key === shown) return; shown = key;
    const g = sg, n = Math.round(clamp((rpm - 6000) / 6000) * 15), T = (t, x, y, f, c) => { g.font = f + 'px Arial, sans-serif'; g.fillStyle = c; g.fillText(t, x, y); };
    g.fillStyle = '#04070b'; g.fillRect(0, 0, 256, 156); for (let i = 0; i < 15; i++) { g.fillStyle = i < n ? (i < 5 ? '#26e07a' : i < 10 ? '#ff3b30' : '#6f7bff') : '#1a2028'; g.fillRect(8 + i * 16, 6, 13, 11); }
    g.textAlign = 'center'; g.textBaseline = 'middle'; T(gear, 128, 90, '900 96', '#fff'); T(kmh, 44, 62, '700 34', '#ffd84a'); T((rpm / 1000).toFixed(1), 212, 62, '700 34', '#7de3ff'); T('KM/H', 44, 88, '600 15', '#8b98a8'); T('RPM', 212, 88, '600 15', '#8b98a8');
    g.fillStyle = '#26e07a'; g.fillRect(12, 116, 64, 26); g.fillStyle = '#b54cff'; g.fillRect(180, 116, 64, 26); T('ERS 4', 44, 130, '700 17', '#04070b'); T('MIX 2', 212, 130, '700 17', '#04070b'); st.needsUpdate = true;
  }
  function paint() {
    const list = lod === 0 && q !== 'low' ? mats.fine : mats.std;
    for (const o of all) {
      o.material = isGhost ? ghost.m : list[o.userData.slot]; o.castShadow = o.receiveShadow = !isGhost; o.renderOrder = isGhost ? 3 : 0;
      if (isGhost && !twins.has(o)) { const t = new THREE.Mesh(o.geometry, ghost.pre); t.renderOrder = 2; o.add(t); twins.set(o, t); }
      const t = twins.get(o); if (t) { t.geometry = o.geometry; t.visible = isGhost; }
    }
    scr.visible = !isGhost; blob.visible = !isGhost && lod < 2;
  }
  function setLod(l) {
    if (l === lod) return; lod = l; const g = G.geo[l]; main.geometry = g.body; for (const o of [head, column, ...arms]) o.visible = l === 0; // merged into the body mesh at lower LODs
    corners.forEach((o, i) => { o.visible = l < 2; if (l < 2) o.geometry = g.corner[i]; }); paint();
  }
  group.pick = camera => {
    _a.setFromMatrixPosition(camera.matrixWorld); _b.setFromMatrixPosition(group.matrixWorld);
    const zoom = camera.isPerspectiveCamera ? clamp(.6 / Math.tan(camera.fov * Math.PI / 360), 1, 4) : 1, d = _a.distanceTo(_b) / zoom, far = LOD_DISTANCE[q] || LOD_DISTANCE.high; // long lenses need more detail
    let l = d < far[0] * (lod === 0 ? 1.08 : 1) ? 0 : d < far[1] * (lod === 1 ? 1.08 : 1) ? 1 : 2; if (isGhost && l === 0) l = 1; setLod(l);
  };
  function decals() {
    const w = q === 'high' ? 2048 : q === 'medium' ? 1024 : 512; if (decal.image.width !== w) { decal.dispose(); decal.image = canvas(w, w * .75)[0]; }
    drawDecals(decal.image, L); decal.anisotropy = q === 'high' ? 8 : 2; decal.needsUpdate = true;
  }
  let worn = null, wornFont = '';                       // repainting is slow, so skip it when nothing changed
  function setLivery(l) { const font = globalThis.document?.fonts?.status || ''; if (l === worn && font === wornFont) return; worn = l; wornFont = font; L = fillLivery(typeof l === 'number' ? LIVERIES[l % LIVERIES.length] : l || {}); u.uBase.value.set(L.base); u.uAcc.value.set(L.accent); u.uTrim.value.set(L.trim); u.uHelm.value.set(L.helmet); u.uPat.value = L.pattern; u.uSatin.value = L.finish; decals(); }
  const mounts = {}, mount = (k, p, at, fov) => { const o = mounts[k] = new THREE.Object3D(), e = new THREE.Vector3(...p); o.position.copy(e); o.quaternion.setFromRotationMatrix(new THREE.Matrix4().lookAt(e, new THREE.Vector3(...at), o.up)); o.userData.fov = fov; o.name = 'mount-' + k; group.add(o); }; // -z looks at the target, like a camera
  mount('pod', [0, 1.4, -.46], [0, .86, 2.0], 64); mount('nose', [0, .66, 1.75], [0, .1, 5], 62); mount('chase', [0, 1.75, -5.6], [0, .72, 1.2], 46); mount('tv', [-3.9, 1.35, 6.4], [0, .5, .1], 30);

  let turnA = 0, headA = 0, headP = 0, glow = 0, t = 0;
  function update(c = {}, dt = 1 / 60) {
    dt = clamp(dt || 0, 0, .1); t += dt; const ease = k => 1 - Math.exp(-k * dt), sp = Math.abs(c.speed || 0), sa = c.steerAngle || 0, k = (c.susp || ZERO).map(x => clamp(x || 0, -.05, .05)), g = clamp(c.gLat || 0, -6, 6);
    body.position.y = -(k[0] + k[1] + k[2] + k[3]) / 4; u.uSus.value.set(...k);
    corners.forEach((o, i) => { o.position.y = TR + k[i]; o.rotation.y = i < 2 ? -sa : 0; const w = c.wheelRot ? c.wheelRot[i] : 0, s = spin[i].value, rate = c.omega ? Math.abs(c.omega[i]) : dt > 0 && w !== s.z ? sp / TR : 0; /* wheelRot may wrap, so no differencing; a locked wheel stays sharp */ s.z = w; s.x = -(w % (Math.PI * 2)); s.y = Math.min(1.25, rate * .008); });
    turnA = lerp(turnA, (c.steer ?? sa / .3) * 1.75, ease(28)); turn.rotation.z = turnA;
    headA = lerp(headA, clamp(-sa * 1.3 - (c.steer || 0) * .16, -.45, .45), ease(7)); headP = lerp(headP, clamp((c.gLong || 0) * -.022, -.1, .13), ease(9));
    head.position.set(HEAD[0], HEAD[1] + Math.sin(t * 71) * (clamp(sp / 90) * .0011 + (c.onKerb ? .003 : 0)), HEAD[2]); head.rotation.set(.05 + headP, headA, clamp(g * -.016, -.1, .1));
    if (lod === 0 && !isGhost) {
      const ca = Math.cos(turnA), sn = Math.sin(turnA), cx = Math.cos(TILT), sx = Math.sin(TILT);
      arms.forEach((o, i) => { const s = i ? -1 : 1, lx = s * .172, ly = -.036, Y = lx * sn + ly * ca, z = -.045; _a.set(SW[0] + lx * ca - ly * sn, SW[1] + Y * cx - z * sx, SW[2] + Y * sx + z * cx); _b.set(s * ELBOW[0], ELBOW[1], ELBOW[2]); o.position.copy(_b); const len = _a.sub(_b).length(); o.quaternion.setFromUnitVectors(Z, _a.divideScalar(len)); o.scale.set(1, 1, len); });
      drawScreen(c.gear === -1 ? 'R' : c.gear ? String(c.gear) : 'N', Math.round(sp * 3.6), c.rpm || 0);
    }
    const heat = (c.brake || 0) * clamp(sp / 45); glow = lerp(glow, heat, ease(heat > glow ? 2.2 : .8));
    u.uFx.value.set(c.rain ? (Math.sin(t * 25) > 0 ? 1 : .05) : c.brake > .1 ? .55 : .06, glow, 0, 0);
  }
  function setGhost(b) { isGhost = !!b; if (isGhost && lod === 0) setLod(1); else paint(); }
  function setQuality(n) { if (n === q) return; q = n; decals(); paint(); }
  function setEnvMap(e) { for (const m of [...mats.fine, ...mats.std]) { m.envMap = e; m.needsUpdate = true; } }
  function dispose() { for (const m of [...mats.fine, ...mats.std, scr.material, scr.geometry, decal, st]) m.dispose(); group.removeFromParent(); }
  setLivery(livery); setLod(0); update({}, 0);
  return { group, update, setLivery, setGhost, setQuality, setEnvMap, dispose, mounts, stats: G.stats, get lod() { return lod; }, get livery() { return worn; } };
}
