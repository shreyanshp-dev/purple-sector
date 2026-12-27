// Racing drivers. They read the track and the other cars and return pedals and steering for stepCar, nothing else.
import { SPEC, muAt, aero, driveForce } from './physics.js';
const G = 9.81, M = SPEC.mass, L = SPEC.wheelbase, A = L * (1 - SPEC.frontWeight), B = L - A;
const S = Math.tan(Math.PI / (2 * SPEC.Q));
const clamp = (v, a, b) => v < a ? a : v > b ? b : v, lerp = (a, b, t) => a + (b - a) * t, wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const smooth = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

// ---------------------------------------------------------------- what the car can do, from the physics constants
const VSTEP = 2, NV = 52, CAP = { lat0: [], lat1: [], brk: [], trac: [], drive: [], drag: [] };
function lateral(v, vert) {                              // steady cornering limit (m/s2) with load transfer
  let a = 20; const W = M * (G + vert), D = aero(v).down;
  for (let n = 0; n < 12; n++) {
    let lim = 1e9;
    for (const ax of [0, 1]) {
      const share = ax ? 1 - SPEC.frontWeight : SPEC.frontWeight, F = W * share + D * (ax ? 1 - SPEC.aeroFront : SPEC.aeroFront);
      const t = clamp(M * a * SPEC.cgHeight * (ax ? 1 - SPEC.rollFront : SPEC.rollFront) / (2 * (ax ? SPEC.halfTrackR : SPEC.halfTrackF)), 0, F / 2);
      lim = Math.min(lim, (muAt(F / 2 + t, ax, true) * (F / 2 + t) + muAt(F / 2 - t, ax, true) * (F / 2 - t)) / (M * share));
    }
    a = (a + lim) / 2;
  }
  return a;
}
for (let i = 0; i <= NV; i++) {
  const v = i * VSTEP, D = aero(v), l = lateral(v, 0); CAP.lat0.push(l); CAP.lat1.push((lateral(v, 2) - l) / 2);
  const W = M * G + D.down, f = W * .6 / 2, r = W * .4 / 2; CAP.brk.push(Math.min(SPEC.brakeForce, 2 * muAt(f, 0) * f + 2 * muAt(r, 1) * r) / M);
  let a = 12; for (let n = 0; n < 8; n++) { const F = (M * G * (1 - SPEC.frontWeight) + D.down * (1 - SPEC.aeroFront) + M * a * SPEC.cgHeight / L) / 2; a = 2 * muAt(F, 1) * F / M; } CAP.trac.push(a);
  CAP.drive.push(driveForce(Math.max(v, 5)) / M); CAP.drag.push((D.drag + .012 * (M * G + D.down)) / M);
}
const cap = (t, v) => { const u = clamp(v / VSTEP, 0, NV - .001), i = u | 0; return t[i] + (t[i + 1] - t[i]) * (u - i); };

// ---------------------------------------------------------------- racing line and speed profiles
/** Curvature (left +), step lengths, slope and crest curvature of the path d[] around the lap. */
function geometry(track, d) {
  const N = track.N, x = new Float64Array(N), z = new Float64Array(N), k = new Float64Array(N), ds = new Float64Array(N), gr = new Float64Array(N), kz = new Float64Array(N), y = new Float64Array(N);
  for (let i = 0; i < N; i++) { const p = track.points[i]; x[i] = p.x + p.rx * d[i]; z[i] = p.z + p.rz * d[i]; y[i] = track.height(x[i], z[i]); }
  for (let i = 0; i < N; i++) {
    const a = (i + N - 2) % N, b = (i + 2) % N, n = (i + 1) % N, m = (i + N - 1) % N;
    const ux = x[i] - x[a], uz = z[i] - z[a], wx = x[b] - x[i], wz = z[b] - z[i], cx = x[b] - x[a], cz = z[b] - z[a];
    k[i] = -2 * (ux * wz - uz * wx) / Math.max(1e-6, Math.hypot(ux, uz) * Math.hypot(wx, wz) * Math.hypot(cx, cz));   // heading grows to the left
    ds[i] = Math.hypot(x[n] - x[i], z[n] - z[i]); gr[i] = (y[n] - y[i]) / ds[i]; const q = Math.hypot(x[i] - x[m], z[i] - z[m]); kz[i] = ((y[n] - y[i]) / ds[i] - (y[i] - y[m]) / q) / ((ds[i] + q) / 2);
  }
  return { k, ds, gr, kz };
}
/** Forward and backward pass over the grip envelope. q = {lat, brk, acc, thr}: fractions of what the car can do. */
function profile(g, q, v = new Float64Array(g.k.length)) {
  const { k, ds, gr, kz } = g, N = k.length;
  for (let i = 0; i < N; i++) {
    const c = Math.abs(k[i]); let s = v[i] || 60;
    for (let n = 0; n < 9; n++) { const a = q.lat * Math.max(4, cap(CAP.lat0, s) + cap(CAP.lat1, s) * kz[i] * s * s); s = .5 * s + .5 * Math.min(99, Math.sqrt(a / Math.max(c, 1e-5))); }
    v[i] = s;
  }
  const left = (i, s) => { const a = q.lat * Math.max(4, cap(CAP.lat0, s) + cap(CAP.lat1, s) * kz[i] * s * s), u = s * s * k[i] / a; return Math.sqrt(Math.max(.02, 1 - u * u)); };
  for (let n = 0, i = 0; n < N * 1.3; n++, i = (i + 1) % N) {
    const s = v[i], a = (Math.min(q.acc * cap(CAP.trac, s) * left(i, s), q.thr * cap(CAP.drive, s)) - cap(CAP.drag, s) - G * gr[i]) / (s < 45 ? 1.13 : 1.08), j = (i + 1) % N, t = Math.sqrt(Math.max(25, s * s + 2 * a * ds[i])); if (t < v[j]) v[j] = t;
  }
  for (let n = 0, i = N - 1; n < N * 1.3; n++, i = (i + N - 1) % N) {
    const j = (i + 1) % N, s = v[j], a = q.brk * cap(CAP.brk, s) * left(j, s) + cap(CAP.drag, s) + G * gr[i], t = Math.sqrt(s * s + 2 * a * ds[i]); if (t < v[i]) v[i] = t;
  }
  return v;
}
const lapOf = (g, v) => { let t = 0; const N = v.length; for (let i = 0; i < N; i++) t += 2 * g.ds[i] / (v[i] + v[(i + 1) % N]); return t; };
const LIMIT = { lat: 1.14, brk: 1, acc: .98, thr: 1 }, EDGE = 6.3;
const lines = new WeakMap();
/** Minimum-curvature line, then shaped by lap time. Cached per track. v is the profile at the car's limit, k signed curvature (left +). */
export function buildLine(track) {
  if (lines.has(track)) return lines.get(track);
  const N = track.N, P = track.points; let d = new Float64Array(N);
  for (const step of [16, 8, 4, 2, 1]) {                 // coarse to fine Gauss-Seidel on the squared second difference
    const n = Math.floor(N / step), id = Array.from({ length: n }, (_, i) => Math.round(i * N / n) % N), q = id.map(i => d[i]);
    const px = j => { const p = P[id[(j + n) % n]]; return p.x + p.rx * q[(j + n) % n]; }, pz = j => { const p = P[id[(j + n) % n]]; return p.z + p.rz * q[(j + n) % n]; };
    for (let it = 0; it < (step > 2 ? 150 : 60); it++) for (let i = 0; i < n; i++) {
      const p = P[id[i]], tx = (4 * (px(i - 1) + px(i + 1)) - px(i - 2) - px(i + 2)) / 6, tz = (4 * (pz(i - 1) + pz(i + 1)) - pz(i - 2) - pz(i + 2)) / 6;
      q[i] = clamp(q[i] + 1.3 * ((tx - p.x) * p.rx + (tz - p.z) * p.rz - q[i]), -EDGE, EDGE);
    }
    const nd = new Float64Array(N); for (let j = 0; j < n; j++) { const a = id[j], b = j + 1 < n ? id[j + 1] : N; for (let i = a; i < b; i++) nd[i] = lerp(q[j], q[(j + 1) % n], (i - a) / (b - a)); } d = nd;
  }
  let g = geometry(track, d), v = profile(g, LIMIT), best = lapOf(g, v), seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let n = 0; n < 700; n++) {                        // keep any smooth bump that makes the lap faster
    const c = rnd() * N | 0, w = 10 + rnd() * 40 | 0, a = (rnd() - .5) * 2.4 * (1 - n / 900), t = d.slice(); for (let j = -w; j <= w; j++) { const i = (c + j + N) % N, u = Math.cos(j / w * Math.PI / 2); t[i] = clamp(t[i] + a * u * u, -EDGE, EDGE); }
    const g2 = geometry(track, t), v2 = profile(g2, LIMIT), l = lapOf(g2, v2); if (l < best) { best = l; d = t; g = g2; v = v2; }
  }
  const line = { d, v, k: g.k, geo: g, lap: best, lanes: LANES.map(o => geometry(track, new Float64Array(N).fill(o))), corners: corners(v) };
  lines.set(track, line); return line;
}
const LANES = [-5.6, -2.8, 0, 2.8, 5.6];
function corners(v) {                                    // local speed minima: where braking zones end
  const N = v.length, out = []; for (let i = 0; i < N; i++) { let low = true, hi = 0; for (let j = -14; j <= 14 && low; j++) if (v[(i + j + N) % N] < v[i] || (v[(i + j + N) % N] === v[i] && j < 0)) low = false; if (!low) continue; for (let j = 1; j < 60; j++) hi = Math.max(hi, v[(i - j + N) % N]); if (hi - v[i] > 8) out.push(i); } return out;
}

// ---------------------------------------------------------------- skills
export const SKILLS = [
  { key: 'pace', label: 'Pace', help: 'How hard they use the throttle: exits and straight-line speed.' },
  { key: 'braking', label: 'Braking', help: 'How late and how hard they brake.' },
  { key: 'cornering', label: 'Cornering', help: 'How much speed they carry through corners.' },
  { key: 'consistency', label: 'Consistency', help: 'High: the same lap every time. Low: wobbles, missed apexes, locked brakes and running wide.' },
  { key: 'aggression', label: 'Aggression', help: 'How closely they follow and how small a gap they will go for.' },
  { key: 'defending', label: 'Defending', help: 'How readily they cover the inside when you attack. One move per straight.' },
  { key: 'reactions', label: 'Reactions', help: 'How fast they respond to the lights and to other cars.' },
  { key: 'starts', label: 'Starts', help: 'How well they get off the line.' },
];
const mk = (label, ...n) => ({ label, skills: Object.fromEntries(SKILLS.map((s, i) => [s.key, n[i]])) });
export const PRESETS = {
  rookie: mk('Rookie', 22, 15, 18, 30, 15, 5, 25, 20),
  amateur: mk('Amateur', 45, 38, 42, 52, 35, 25, 45, 45),
  pro: mk('Pro', 68, 64, 66, 74, 58, 55, 68, 68),
  elite: mk('Elite', 81, 80, 80, 88, 76, 78, 84, 82),
  alien: mk('Alien', 100, 100, 100, 100, 90, 100, 100, 100),
};
const store = new WeakMap();
function plan(track, sk) {                               // speed profiles for one skill set, shared between equal drivers
  let m = store.get(track); if (!m) store.set(track, m = new Map());
  const key = `${sk.pace}|${sk.braking}|${sk.cornering}`; let p = m.get(key); if (p) return p;
  const line = buildLine(track), a = sk.pace / 100, b = sk.braking / 100, c = sk.cornering / 100;
  const q = { lat: lerp(.50, LIMIT.lat, c), brk: lerp(.30, LIMIT.brk, b), acc: lerp(.45, LIMIT.acc, a), thr: lerp(.62, 1, a) };
  p = { q, v: profile(line.geo, q), lanes: line.lanes.map(g => profile(g, { ...q, lat: q.lat * .97 })) };
  if (m.size > 60) m.clear(); m.set(key, p); return p;
}

export function createDriver(track, { skills = PRESETS.pro.skills, seed = 1, name = 'Driver' } = {}) {
  let r = (Math.abs(Math.floor(seed * 7919)) % 2147483646) + 1; const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647; for (let i = 0; i < 5; i++) rnd();
  buildLine(track);
  return { name, skills: { ...PRESETS.pro.skills, ...skills }, rnd, ph: [rnd() * 6, rnd() * 6, rnd() * 6, rnd() * 6], st: null, out: { steer: 0, throttle: 0, brake: 0 } };
}
const freshState = now => ({ now, first: now, goT: null, launch: null, w: 0, dw: 0, lane: 0, dLane: 0, want: null, wantT: 0, push: 0, dpush: 0, seen: [], other: [], planT: 0, slow: 0, rev: 0, revT: 0, corner: -1, slipT: 0, slipK: 1, defend: 0, defendC: -1, edge: 0 });

/** Pedals and steering for this instant. Call at 60 Hz or faster once the lights are out. */
export function driveAI(driver, car, cars, dt, track, now) {
  const line = buildLine(track), N = track.N, DS = track.DS, out = driver.out, skp = driver.skq || (driver.skq = {});
  for (const s of SKILLS) { const v = +driver.skills[s.key]; skp[s.key] = Math.round(clamp(v === v ? v : 50, 0, 100)); }
  const sk = skp, pl = plan(track, sk); dt = clamp(+dt || 1 / 60, 1e-4, .1); if (!Number.isFinite(now)) now = (driver.st ? driver.st.now : 0) + dt;
  let st = driver.st; if (!st || now < st.now - .5) st = driver.st = freshState(now); st.now = now;
  const cons = sk.consistency / 100, agg = sk.aggression / 100, def = sk.defending / 100, lag = lerp(.50, .06, sk.reactions / 100);

  // --- where am I
  const u = car.s / DS, i = Math.floor(u) % N, f = u - Math.floor(u), n1 = (i + 1) % N, p = track.points[i], q = track.points[n1];
  const at = (t, k) => { const j = ((Math.floor(k) % N) + N) % N; return t[j] + (t[(j + 1) % N] - t[j]) * (k - Math.floor(k)); };
  const th = p.h + wrap(q.h - p.h) * f, tx = Math.sin(th), tz = Math.cos(th), V = Math.hypot(car.vx, car.vz), along = car.vx * tx + car.vz * tz, across = -car.vx * tz + car.vz * tx, head = wrap(car.h - th);

  // --- the start
  if (st.goT == null) st.goT = V < 2 ? now + lerp(.62, .14, sk.reactions / 100) * (1 + driver.rnd() * .12) : -1;
  if (now < st.goT) { out.steer = 0; out.throttle = 0; out.brake = .3; return out; }

  // --- see the others, one reaction time late, and extrapolate
  const frame = { t: now, o: [] };
  for (const o of cars) if (o !== car) { let g = (o.progress - car.progress) % track.LEN; if (g > track.LEN / 2) g -= track.LEN; else if (g < -track.LEN / 2) g += track.LEN; const q = track.points[o.idx]; if (g > -90 && g < 320) frame.o.push(o.progress, o.d, o.vx * q.tx + o.vz * q.tz, o.vx * q.rx + o.vz * q.rz); }
  st.seen.push(frame); while (st.seen.length > 1 && st.seen[1].t <= now - lag) st.seen.shift();
  const past = st.seen[0], late = now - past.t, near = st.other; near.length = 0;
  for (let k = 0; k < past.o.length; k += 4) { let g = (past.o[k] + past.o[k + 2] * late - car.progress) % track.LEN; if (g > track.LEN / 2) g -= track.LEN; else if (g < -track.LEN / 2) g += track.LEN; const side = past.o[k + 3]; near.push({ gap: g, d: clamp(past.o[k + 1] + side * late, -20, 20), v: past.o[k + 2], side }); }

  // --- choose a lane: the racing line, or somewhere else because of traffic
  const nextC = line.corners.length ? (line.corners.find(c => c > i + 2) ?? line.corners[0]) : -1, toC = nextC < 0 ? 1e9 : ((nextC - u + N) % N) * DS;
  if (now >= st.planT && near.length) { st.planT = now + .05; choose(); } else if (!near.length) st.want = null;
  function choose() {
    const clear = lerp(3.3, 2.65, agg), vL = Math.max(V, 12), samples = 7, H = 2.6; let bestC = 1e9, best = null;
    // Defending: one early move to the inside, held to the corner.
    if (st.defendC >= 0 && (toC < Math.max(12, V * .25) || st.defendC !== nextC)) { st.defend = 0; if (st.defendC !== nextC) st.defendC = -1; }
    if (def > .02 && st.defendC !== nextC && nextC >= 0 && toC < 330 && toC > V * .9 && V > 25) {
      const range = lerp(3, 16, def), threat = near.some(o => o.gap < -6.5 && o.gap > -6.5 - range && o.v > V - 1.5), beside = near.some(o => Math.abs(o.gap) <= 6.5);
      if (threat && !beside) { st.defendC = nextC; const inside = -Math.sign(line.k[nextC]); st.defend = inside * lerp(1.2, 4.2, def); }
    }
    // Attacking: if the car ahead has been holding me up, go for the inside before the braking zone.
    let prey = null; for (const o of near) if (o.gap > 5 && o.gap < 60 && (!prey || o.gap < prey.gap)) prey = o;
    st.edge += ((prey ? clamp((at(pl.v, u + prey.gap / DS) - prey.v) / V, -.1, .15) : 0) - st.edge) * .02;
    const lunge = prey && nextC >= 0 && st.edge > .008 && V > 30 && toC < V * 3.4 && toC > V * .7 && prey.gap - 5.6 < lerp(2, 11, agg) ? lerp(.02, .15, agg) * clamp(st.edge * 40, .3, 1) : 0, inner = nextC >= 0 ? -Math.sign(line.k[nextC]) : 0;
    const busy = clamp(V * V * Math.abs(at(line.k, u + V * .35 / DS)) / cap(CAP.lat0, V) * 1.6 - .5, 0, 1);
    for (let c = -1; c < 9; c++) {
      const lane = c < 0 ? null : -5.8 + c * 1.45, path = k => lane == null ? at(line.d, k) : lane; let cost = 0;
      if (lane != null) {
        for (let n = 1; n <= samples; n++) { const k = u + vL * H * n / samples / DS; cost += (1 / laneV(pl, lane, k, at) - 1 / at(pl.v, k)) * vL * H / samples; }
        cost = Math.max(0, cost) + .02 + .013 * Math.abs(lane - (st.want ?? at(line.d, u)));
      }
      const same = (st.want == null) === (lane == null) && (lane == null || Math.abs(st.want - lane) < .1); if (same) cost -= now - st.wantT < 1.3 ? .3 : .06;   // commit to a move
      for (const o of near) {
        const mine = path(u + Math.max(0, o.gap) / DS), kO = u + o.gap / DS;
        if (Math.abs(o.gap) < 7) {                       // alongside: never steer into or across it
          const side = Math.sign(car.d - o.d) || 1; const near2 = Math.min((path(u + V * .5 / DS) - o.d) * side, (path(u + V * 1.1 / DS) - o.d) * side + .4); if (near2 < clear) cost += 1.5 + (clear - near2);
        } else if (o.gap > 0) {
          const vm = Math.max(at(pl.v, kO), V), close = V - o.v, room = o.gap - 5.6, ttc = close > .3 ? room / close : 99, meet = u + (o.gap + o.v * Math.min(ttc, 2.5)) / DS;
          const od = o.v < 12 ? o.d : clamp(o.d + (at(line.d, meet) - at(line.d, kO)) * .7, -6.5, 6.5), gapD = Math.abs(path(meet) - od);
          const near1 = Math.max(clamp((o.v < 20 ? 4.5 : 1.9) - ttc, 0, 2) / 1.2, room < 10 ? (10 - room) / 10 * clamp((vm - o.v) / 4 + .4, 0, 1) : 0);
          if (gapD < clear && near1 > 0) cost += near1 * lerp(.12, .7, agg) * (.3 + clamp((vm - o.v) / 15, 0, 2)) * (o.v < 20 ? 6 : 1) * clamp((clear - gapD) / .8, .2, 1);
          else if (V > 45 && room > 9 && room < 55 && gapD < 1.3 && Math.abs(at(line.k, u)) < .003 && Math.abs(at(line.k, u + V * 1.5 / DS)) < .003) cost -= .05;   // sit in the tow
        } else if (o.gap > -16 && o.v > V + 1 && Math.abs(mine - o.d) < clear && Math.abs(car.d - o.d) > clear) cost += .5;       // no swerving across a faster car
      }
      if (lunge && lane != null && lane * inner > 0 && (lane - prey.d) * inner > clear) cost -= lunge;
      if (lane != null) cost += busy * .03 * Math.abs(path(u + V * .6 / DS) - (st.want ?? at(line.d, u + V * .6 / DS)));       // tyres already working: hold the lane
      if (st.defend && lane != null) cost -= 1.2 * clamp(1 - Math.abs(lane - st.defend) / 2.2, 0, 1);
      if (cost < bestC) { bestC = cost; best = lane; }
    }
    if (best !== st.want) { if (st.want == null || best == null || Math.abs(best - st.want) > 1.5) st.wantT = now; st.want = best; }
  }
  // Glide between line and lane: acceleration-limited so the car can follow.
  { const target = st.want == null ? 0 : 1, span = Math.max(2, Math.abs(st.lane - at(line.d, u))), lim = lerp(6, 11, agg) / span;
    if (st.want != null) { if (st.w < .03) { st.lane = st.want; st.dLane = 0; } const a = clamp((st.want - st.lane) * 4 - st.dLane * 4, -9, 9); st.dLane += a * dt; st.lane += st.dLane * dt; }
    st.dw += clamp((target - st.w) * 5 - st.dw * 4.4, -lim, lim) * dt; st.w += st.dw * dt; if (st.w < 0) { st.w = 0; st.dw = Math.max(0, st.dw); } if (st.w > 1) { st.w = 1; st.dw = Math.min(0, st.dw); } }

  // --- human error
  const wob = 1 - cons, ph = driver.ph, noise = Math.sin(now * .61 + ph[0]) * .6 + Math.sin(now * 1.37 + ph[1]) * .4, noise2 = Math.sin(now * .43 + ph[2]) * .6 + Math.sin(now * .97 + ph[3]) * .4;
  if (nextC !== st.corner && toC < V * 3 + 20) {
    st.corner = nextC; st.slipK = 1;
    if (driver.rnd() < wob * wob * .28 + wob * .03) { st.slipK = driver.rnd() < .5 ? 1 + .05 + .09 * wob : 1 - .06 - .12 * wob; st.slipT = now + 2 + toC / Math.max(V, 10); }   // brakes too late, or far too early
  }
  if (now > st.slipT) st.slipK = 1;

  // --- reference path here and now
  const lead = V * .05 / DS, dl = at(line.d, u), dSlope = (at(line.d, u + 1) - at(line.d, u - 1)) / (2 * DS);
  let ref = lerp(dl, st.lane, st.w) + noise * wob * .7;
  let minD = -EDGE - .2, maxD = EDGE + .2, slowest = 99;
  for (const o of near) {                                // leave room for anyone alongside, or about to be
    const rel = o.v - along, meet = rel < 0 && o.gap > 0 ? Math.max(0, (o.gap - 6.6) / -rel) : 0, now6 = Math.abs(o.gap) < (o.gap > 0 ? 7.2 : 6.6);
    if (!now6 && !(o.gap > 0 && meet < .9 && Math.abs(car.d - o.d) > 1.5)) continue;
    const od = o.d + clamp(o.side * (now6 ? .3 : Math.min(meet, .4)), -2.5, 2.5); if (car.d >= o.d) minD = Math.max(minD, od + 2.75); else maxD = Math.min(maxD, od - 2.75);
    if (o.gap > .5) slowest = Math.min(slowest, o.v);
  }
  const squeezed = minD > maxD || minD > EDGE + .8 || maxD < -EDGE - .8; minD = Math.min(minD, EDGE + .8); maxD = Math.max(maxD, -EDGE - .8);   // no room: whoever is behind gives way
  const push = minD > maxD ? (minD + maxD) / 2 - ref : clamp(ref, minD, maxD) - ref;
  st.dpush += clamp((push - st.push) * 30 - st.dpush * 11, -22, 22) * dt; st.push += st.dpush * dt; ref += st.push;
  const held = Math.abs(ref) > EDGE + .7; if (held) ref = Math.sign(ref) * (EDGE + .7);
  const rate = held ? 0 : along * dSlope * (1 - st.w) + st.dw * (st.lane - dl) + st.dLane * st.w + st.dpush;

  // --- target speed
  const grip = car.tyreTemp.reduce((a, t) => a + Math.max(.86, 1 - .16 * ((t - SPEC.tempBest) / 60) ** 2), 0) / 4, vAt = k => lerp(at(pl.v, k), laneV(pl, st.lane, k, at), smooth(st.w * 1.2));
  const kv = u + V * .07 / DS, bend = clamp(Math.abs(at(line.k, kv + 3)) * 250, 0, 1), scale = (1 + noise2 * wob * .03 - wob * .012) * st.slipK * lerp(1, Math.sqrt(grip) * (1 - .055 * car.dirty), bend);
  let vT = vAt(kv) * scale, aff = (vAt(kv + 1.5) ** 2 - vAt(kv) ** 2) / (3 * DS) * scale; const off = car.surface.filter(x => x === 'grass' || x === 'gravel').length > 1;
  const miss = Math.abs(car.d - ref); if (miss > 1.5 && V > 20) vT *= 1 - clamp((miss - 1.5) * .025, 0, .2) * Math.max(bend, .3); if (off) { vT = Math.min(vT * .7, 45); aff = Math.min(aff, 0); }
  // Off the usual line: will the tyres stop the car drifting to the outside before the road ends?
  if (V > 15 && (st.w > .1 || Math.abs(st.push) > .5 || miss > 1.2)) {
    const kt = at(laneK(track), u + V * .15 / DS), side = Math.sign(kt), vo = across * side; if (vo > 0) { const need = V * V * Math.abs(kt) + vo * vo / (2 * Math.max(.4, EDGE + .9 - car.d * side)), can = cap(CAP.lat0, V) * .95 * pl.q.lat; if (need > can) { vT = Math.min(vT, V * Math.sqrt(can / need)); aff = Math.min(aff, 0); } }
  }
  const margin = lerp(4.5, .9, agg); let blocked = false;
  for (const o of near) {
    if (o.gap < 3 || o.gap > 260) continue; const there = Math.abs(o.gap) < 40 ? Math.min(Math.abs(o.d - car.d), Math.abs(o.d - ref), o.gap < 25 ? Math.abs(o.d + o.side * .35 - car.d - across * .35) : 9) : Math.abs(o.d - ref);
    if (there > 2.45) continue; const room = o.gap - 5.6 - margin - Math.max(0, V - o.v) * .06;
    const vs = room > 0 ? Math.sqrt(Math.max(0, o.v) ** 2 + 2 * room * .7 * pl.q.brk * cap(CAP.brk, V)) : Math.max(0, o.v + room * 1.2); if (vs < vT) { vT = vs; aff = Math.min(aff, 0); if (o.v < 3 && o.gap < 14) blocked = true; }
  }
  if (squeezed && slowest < 99) { vT = Math.min(vT, Math.max(6, slowest - 2.5)); aff = Math.min(aff, 0); }

  // --- pedals
  let a = clamp(aff, -60, 20) + (vT - V) * (vT > V ? 7 : 9), F = a + cap(CAP.drag, V) * (1 - .25 * car.draft) + G * at(line.geo.gr, u), thrMax = pl.q.thr, throttle = 0, brake = 0;
  if (st.launch == null && V > 20) st.launch = false; else if (st.launch == null) st.launch = now;
  if (st.launch) { const g = sk.starts / 100, t = now - st.launch; if (V > 45) st.launch = false; else if (g < 1) thrMax *= clamp((lerp(.66, 1, g) + t * .05) * cap(CAP.trac, V) / cap(CAP.drive, V), 0, 1); }   // share of the grip they find off the line
  if (F > 0) throttle = Math.min(thrMax, F / Math.max(1, cap(CAP.drive, V))); else if (F < -1.2) brake = clamp(-F * M / SPEC.brakeForce, 0, 1);
  const slide = Math.abs(Math.atan2(car.sideslip, Math.max(car.speed, 3))); if (V > 8 && slide > .16) { throttle *= clamp(1 - (slide - .16) * 5, 0, 1); }

  // --- steering
  let steer; const wd = car.d - ref;
  if (V > 9 && car.speed > 0 && Math.abs(head) < 1) {
    const wn = lerp(3.0, 2.3, clamp(V / 80, 0, 1)), e = clamp(wd, -2.5, 2.5), de = across - rate, capL = Math.max(5, cap(CAP.lat0, V) + cap(CAP.lat1, V) * at(line.geo.kz, u) * V * V) * (off ? .42 : 1);
    const kRef = -lerp(at(line.k, u + lead), at(laneK(track), u + lead), st.w);
    const ay = clamp(V * V * kRef - wn * wn * e - 1.7 * wn * clamp(de, -6, 6), -capL, capL), yaw = ay / V, r = -car.yawRate;
    let front = 0; for (const w of [0, 1]) front += muAt(car.load[w], 0, true) * car.load[w];
    front *= grip * (off ? .45 : 1) * Math.sqrt(1 - clamp(car.sn[0] * car.sn[1], 0, .7));
    const need = (M * ay * B / L + SPEC.yawInertia * 9 * (yaw - r) / A) / Math.max(front, 500), x = clamp(need, -.985, .985), alpha = Math.tan(Math.asin(x) / SPEC.Q) / S * SPEC.alphaPeak[0];
    steer = Math.atan2(car.sideslip + r * A, Math.max(car.speed, 4)) + alpha;
  } else {                                               // slow: aim at a point on the path ahead
    const D = Math.max(9, V * 1.1), tg = track.place(car.s + D, clamp(lerp(at(line.d, u + D / DS), st.lane, st.w) + st.push, -EDGE, EDGE)), eta = wrap(Math.atan2(tg.x - car.x, tg.z - car.z) - car.h);
    steer = Math.abs(eta) > 1.5 ? -Math.sign(eta) * .38 : -Math.atan(2 * L * Math.sin(eta) / D); if (Math.abs(eta) > .8) { vT = Math.min(vT, 7); if (V > 7) { throttle = 0; brake = .3; } else throttle = Math.min(throttle, .45); }
    // Rejoining: wait for fast traffic to pass.
    if (Math.abs(car.d) > track.HALF - .5 && V < 9 && Math.abs(car.d) < track.HALF + 8 && near.some(o => o.gap < 4 && o.gap > -75 && o.v > V + 14) && now - st.first > 12) { throttle = 0; brake = .4; st.slow = 0; }
  }

  // --- stuck: back out and try again
  if (V < 1.6 && !blocked && brake < .3) st.slow += dt; else if (V > 3) st.slow = 0;
  if (blocked && V < 1) { st.slow += dt * .5; }
  if (!st.rev && st.slow > 1.4) { st.rev = 1; st.revT = now; st.slow = 0; }
  if (st.rev) {
    const t = now - st.revT, behind = near.some(o => o.gap < 0 && o.gap > -9 && Math.abs(o.d - car.d) < 2.6);
    if (t > 3.2 || (t > .9 && car.gear > 0) || (t > 1 && behind && Math.abs(head) < 1) || car.speed < -7) { st.rev = 0; st.want = null; }
    else { throttle = 0; brake = 1; const eta = wrap(th - car.h); steer = clamp(eta, -1, 1) * .38; }
  }
  if (!st.rev && car.gear < 0) { throttle = 1; brake = 0; }   // in reverse gear the pedals swap: this stops the car and selects first
  out.steer = clamp((steer - car.steerZero) / Math.max(.05, car.steerGain), -1, 1); out.throttle = clamp(throttle, 0, 1); out.brake = clamp(brake, 0, 1);
  if (!(out.steer === out.steer)) out.steer = 0; if (!(out.throttle === out.throttle)) out.throttle = 0; if (!(out.brake === out.brake)) out.brake = 0;
  return out;
}
const kCache = new WeakMap();
function laneK(track) { let k = kCache.get(track); if (!k) kCache.set(track, k = buildLine(track).lanes[2].k); return k; }
function laneV(pl, d, k, at) { const u = clamp((d - LANES[0]) / 2.8, 0, LANES.length - 1.001), i = u | 0; return lerp(at(pl.lanes[i], k), at(pl.lanes[i + 1], k), u - i); }
