// Vehicle dynamics for a modern hybrid open-wheel car. Pure maths, no three.js.
// Body frame: u forward, v right, r yaw rate to the right. Tyre: combined-slip "magic" curve
// F = mu(Fz) Fz sin(Q atan(S rho)), rho = |(kappa/kappaPeak, tan(alpha)/alphaPeak)|, after Perantoni & Limebeer.
const G = 9.81, TAU = Math.PI * 2;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const num = v => (v === v && v !== Infinity && v !== -Infinity ? +v : 0);

export const SPEC = {
  mass: 820,                 // 798 kg minimum with driver + low fuel
  wheelbase: 3.6, frontWeight: .455, cgHeight: .30, yawInertia: 1150,
  halfTrackF: .80, halfTrackR: .77, wheelRadius: .36, wheelInertiaF: 1.25, wheelInertiaR: 1.7,
  length: 5.6, width: 2.0,
  rho: 1.225, ClA: 5.6, CdA: 1.42, aeroFront: .437,
  power: 735e3, driveEff: .94, engineInertia: .02,
  IDLE_RPM: 4000, SHIFT_RPM: 12000, MAX_RPM: 12800,
  gearTop: [98, 137, 174, 210, 246, 281, 314, 348],   // km/h at SHIFT_RPM
  shiftUp: .03, shiftDown: .06,
  brakeForce: 4.5 * 820 * G, brakeBias: .56,
  muX: [1.72, 1.86], muY: [1.84, 2.02],               // front, rear at fz0
  fz0: 3000, loadSens: 5e-5,                          // friction lost per newton above fz0
  alphaPeak: [.135, .118], kappaPeak: .10, Q: 1.62,
  rollFront: .54, maxSteer: .38, tempBest: 95,
  draftDrag: .28, dirtyDown: .20,
};
const M = SPEC.mass, L = SPEC.wheelbase, A = L * (1 - SPEC.frontWeight), B = L - A, R = SPEC.wheelRadius, H = SPEC.cgHeight, IZ = SPEC.yawInertia;
const Q = SPEC.Q, S = Math.tan(Math.PI / (2 * Q));
const RATIO = SPEC.gearTop.map(k => (SPEC.SHIFT_RPM * TAU / 60) / (k / 3.6 / R)), RATIO_R = RATIO[0] * 1.1;
const RPM = 60 / TAU, HL = SPEC.length / 2, HW = SPEC.width / 2;
const DOWN = .5 * SPEC.rho * SPEC.ClA, DRAG = .5 * SPEC.rho * SPEC.CdA;
const PX = [A, A, -B, -B], PY = [-SPEC.halfTrackF, SPEC.halfTrackF, -SPEC.halfTrackR, SPEC.halfTrackR];

// Engine + hybrid power as a fraction of peak: flat between 10,500 and 12,000 rpm.
const CURVE = [[0, .02], [4000, .27], [6000, .50], [8000, .75], [9500, .93], [10500, 1], [12000, 1], [12800, .95], [14000, .7]];
export function powerAt(rpm) {
  for (let i = 1; i < CURVE.length; i++) if (rpm < CURVE[i][0]) { const a = CURVE[i - 1], b = CURVE[i]; return SPEC.power * lerp(a[1], b[1], (rpm - a[0]) / (b[0] - a[0])); }
  return SPEC.power * .7;
}
/** Peak friction for a tyre. axle 0 front, 1 rear. */
export const muAt = (fz, axle, lateral) => Math.max(.8, (lateral ? SPEC.muY : SPEC.muX)[axle] - SPEC.loadSens * (fz - SPEC.fz0));
/** Normalised tyre force (0..1) for normalised slip rho (1 = peak). */
export const tyreCurve = rho => Math.sin(Q * Math.atan(S * rho));
/** Steady-state forces the planner can use: no hidden numbers, straight from the constants above. */
export const aero = v => ({ down: DOWN * v * v, drag: DRAG * v * v });
/** Best drive force at the wheels at speed v, engine limit only. */
export function driveForce(v) {
  let best = 0;
  for (let g = 0; g < 8; g++) { const rpm = Math.max(v / R * RATIO[g] * RPM, g ? 0 : 8000); if (rpm <= SPEC.MAX_RPM) best = Math.max(best, powerAt(rpm) * SPEC.driveEff / (rpm / RPM) * RATIO[g] / R); }
  return best;
}

const GRIP = { road: 1, kerb: .96, runoff: .94, grass: .45, gravel: .50 }, ROLL = { road: .012, kerb: .015, runoff: .015, grass: .07, gravel: .28 };
// Track edges, laid out to match what src/world.js draws: kerbs at corners, a paved strip on the outside of tight ones, then gravel.
const edges = new WeakMap();
function edgesOf(track) {
  let e = edges.get(track); if (e) return e; const N = track.N, mk = () => [new Float32Array(N), new Float32Array(N)], ix = i => ((i % N) + N) % N; e = { kerb: mk(), run: mk(), grav: mk() };
  for (let i = 0; i < N && N > 100; i++) {
    const k = track.points[i].k, q = i > N / 2 ? i - N : i; if (q >= -42 && q <= 66) e.run[0][i] = 13;
    if (Math.abs(k) < .0042) continue; const out = k > 0 ? 1 : 0;                  // side 0 left, 1 right
    for (let j = -7; j <= 7; j++) e.kerb[1 - out][ix(i + j)] = 1; for (let j = -4; j <= 14; j++) e.kerb[out][ix(i + j)] = 1;
    if (Math.abs(k) > .0062) for (let j = -12; j <= 16; j++) { const n = ix(i + j); e.run[out][n] = Math.max(e.run[out][n], 3.4); if (e.run[out][n] < 5) e.grav[out][n] = 8; }
  }
  edges.set(track, e); return e;
}
/** 'road' | 'kerb' | 'runoff' (paved) | 'grass' | 'gravel' at offset d beside track point idx. */
export function surfaceAt(track, idx, d) {
  const a = Math.abs(d); if (a < track.HALF) return 'road';
  const e = edgesOf(track), s = d > 0 ? 1 : 0, x = a - track.HALF - track.KERB; if (x < 0) return e.kerb[s][idx] ? 'kerb' : 'runoff';
  const run = e.run[s][idx]; return x < run ? 'runoff' : x < run + e.grav[s][idx] ? 'gravel' : 'grass';
}

export function createCar(track, pose = {}) {
  const z4 = () => [0, 0, 0, 0], car = { wheelRot: z4(), slip: z4(), tyreTemp: z4(), susp: z4(), omega: z4(), load: z4(), sn: z4(), an: z4(), surface: ['road', 'road', 'road', 'road'] };
  return resetCar(car, track, pose);
}
export function resetCar(car, track, { x = 0, z = 0, h = 0, s } = {}) {
  const at = track.locate(x, z);
  Object.assign(car, {
    x, z, h, y: 0, pitch: 0, roll: 0, vx: 0, vz: 0, speed: 0, yawRate: 0, steer: 0, steerAngle: 0,
    throttle: 0, brake: 0, gear: 1, rpm: SPEC.IDLE_RPM, gLat: 0, gLong: 0, idx: at.idx, s: at.s, d: at.d, progress: s == null ? at.s : s,
    onKerb: false, offTrack: false, hit: 0, draft: 0, dirty: 0, shiftT: 0, holdT: 0, axF: 0, ayF: 0, steerZero: 0, steerGain: SPEC.maxSteer, sideslip: 0,
    bodyPitch: 0, bodyRoll: 0, heave: 0, pitchV: 0, rollV: 0, heaveV: 0, lastGood: [x, z, h],
  });
  for (let i = 0; i < 4; i++) { car.wheelRot[i] = car.slip[i] = car.susp[i] = car.omega[i] = car.sn[i] = car.an[i] = 0; car.tyreTemp[i] = 82; car.load[i] = M * G * (i < 2 ? SPEC.frontWeight : 1 - SPEC.frontWeight) / 2; car.surface[i] = 'road'; }
  attitude(car, track, 0);
  return car;
}
// Rendering pose. Signs suit three.js rotation order YXZ on a model facing +z: pitch > 0 is nose DOWN, roll > 0 raises the left side.
// The body sits on damped springs, so dive, squat, roll and kerb strikes are visible; susp[] is the matching travel, which keeps wheels on the ground.
function attitude(car, track, dt) {
  const sh = Math.sin(car.h), ch = Math.cos(car.h), e = 1.8, H0 = track.height, y = H0(car.x, car.z), V = Math.abs(car.speed);
  let kp = 0, kr = 0, kh = 0;
  for (let i = 0; i < 4; i++) { const f = car.surface[i]; if (f === 'road' || f === 'runoff' || V < 1) continue; const b = Math.sin((car.s + PX[i]) * (f === 'kerb' ? 2.6 : 1.1) + i * 1.9) * (f === 'kerb' ? .016 : .022) * Math.min(1, V / 12); kp += (i < 2 ? -b : b) / L / 2; kr += (i & 1 ? -b : b) / 3.1; kh -= b / 4; }
  const tp = clamp(-car.axF * 2.6e-4, -.008, .015) + kp, tr = clamp(-car.ayF * 3.4e-4, -.02, .02) + kr, th = clamp(DOWN * car.speed * car.speed * 4.5e-7, 0, .013) + kh;
  car.pitchV += ((tp - car.bodyPitch) * 900 - car.pitchV * 21) * dt; car.rollV += ((tr - car.bodyRoll) * 900 - car.rollV * 21) * dt; car.heaveV += ((th - car.heave) * 1200 - car.heaveV * 24) * dt;
  car.bodyPitch = clamp(car.bodyPitch + car.pitchV * dt, -.05, .05); car.bodyRoll = clamp(car.bodyRoll + car.rollV * dt, -.05, .05); car.heave = clamp(car.heave + car.heaveV * dt, -.04, .05);
  car.y = y - car.heave;
  car.pitch = -Math.atan((H0(car.x + sh * e, car.z + ch * e) - H0(car.x - sh * e, car.z - ch * e)) / (2 * e)) + car.bodyPitch;
  car.roll = -Math.atan((H0(car.x - ch, car.z + sh) - H0(car.x + ch, car.z - sh)) / 2) + car.bodyRoll;
  for (let i = 0; i < 4; i++) car.susp[i] = clamp(car.heave + car.bodyPitch * PX[i] + car.bodyRoll * PY[i], -.06, .08);
}

const NONE = {}, OFF = { tc: 0, abs: 0, stability: 0, steer: 0 };
export function stepCar(car, input, dt, track, opts = NONE) {
  dt = clamp(num(dt), 0, 1 / 60); if (!dt) return car;
  const as = opts.assists || OFF, tc = clamp(num(as.tc), 0, 1), abs = clamp(num(as.abs), 0, 1), stab = clamp(num(as.stability), 0, 1), sa = clamp(num(as.steer), 0, 1);
  const gripScale = opts.gripScale == null ? 1 : clamp(num(opts.gripScale), .1, 3), powerScale = opts.powerScale == null ? 1 : clamp(num(opts.powerScale), 0, 3);
  let thr = clamp(num(input.throttle), 0, 1), brk = clamp(num(input.brake), 0, 1);
  const want = clamp(num(input.steer), -1, 1), speed0 = Math.hypot(car.vx, car.vz);

  // Brake held at a standstill selects reverse, throttle returns to first.
  if (car.gear >= 0) { car.holdT = brk > .5 && thr < .1 && speed0 < .6 ? car.holdT + dt : 0; if (car.holdT > .45) { car.gear = -1; car.holdT = 0; car.shiftT = .1; } }
  else if (thr > .1 && car.speed > -1) { car.gear = 1; car.shiftT = .1; }
  if (car.gear < 0) { const t = thr; thr = brk; brk = t; }
  car.throttle += clamp(thr - car.throttle, -14 * dt, 9 * dt); car.brake += clamp(brk - car.brake, -16 * dt, 8 * dt);

  // Steering column: full lock takes longer at speed; returning to centre is quicker.
  const back = want * car.steer < 0 || Math.abs(want) < Math.abs(car.steer), rate = (back ? 7.5 : lerp(5, 3, clamp(speed0 / 70, 0, 1))) * dt;
  car.steer += clamp(want - car.steer, -rate, rate);

  // --- ground: surface under each wheel, slope, crest/compression ---
  const p = track.points[car.idx], sh0 = Math.sin(car.h), ch0 = Math.cos(car.h), y0 = track.height(car.x, car.z), e = 3;
  const cosT = sh0 * p.tx + ch0 * p.tz, sinT = sh0 * p.rx + ch0 * p.rz;       // heading relative to the track
  const gf = (track.height(car.x + sh0 * e, car.z + ch0 * e) - y0), gb = (y0 - track.height(car.x - sh0 * e, car.z - ch0 * e));
  const gr = (track.height(car.x - ch0 * e, car.z + sh0 * e) - track.height(car.x + ch0 * e, car.z - sh0 * e)) / (2 * e), gu = (gf + gb) / (2 * e);
  const u0 = car.vx * sh0 + car.vz * ch0, vert = clamp((gf - gb) / (e * e) * u0 * u0, -.7 * G, 1.5 * G);
  const wSurf = car.surface; let off = 0, kerb = 0;
  for (let i = 0; i < 4; i++) {
    const wd = car.d + PX[i] * sinT + PY[i] * cosT, f = surfaceAt(track, car.idx, wd); wSurf[i] = f;
    if (f !== 'road') off++; if (f === 'kerb') kerb++;
  }
  car.onKerb = kerb > 0; car.offTrack = off === 4;

  const sub = 2, hdt = dt / sub, dn = 1 - SPEC.dirtyDown * car.dirty;
  for (let k = 0; k < sub; k++) {
    const sh = Math.sin(car.h), ch = Math.cos(car.h);
    const u = car.vx * sh + car.vz * ch, v = -car.vx * ch + car.vz * sh, r = -car.yawRate, au = Math.abs(u), V2 = u * u + v * v, V = Math.sqrt(V2);
    // Loads: static, aero, crest, then transfer through the springs.
    const align = V > 1 ? Math.max(.3, u / V) : 1, down = DOWN * u * u * dn * align * (u > 0 ? 1 : .3), W = M * Math.max(1, G + vert);
    const front = clamp(SPEC.aeroFront - .012 * car.dirty, .3, .6);
    const dLong = M * car.axF * H / L;
    const FF = Math.max(0, W * SPEC.frontWeight + down * front - dLong), FR = Math.max(0, W * (1 - SPEC.frontWeight) + down * (1 - front) + dLong);
    const lat = M * car.ayF * H, tF = clamp(lat * SPEC.rollFront / (2 * SPEC.halfTrackF), -FF / 2, FF / 2), tR = clamp(lat * (1 - SPEC.rollFront) / (2 * SPEC.halfTrackR), -FR / 2, FR / 2);
    const load = car.load; load[0] = FF / 2 + tF; load[1] = FF / 2 - tF; load[2] = FR / 2 + tR; load[3] = FR / 2 - tR;   // accelerating right loads the left side

    // Steering angle. The assist turns full lock into "front tyres at their peak" and lets the wheels castor when released.
    const low = clamp((au - 4) / 8, 0, 1), dir = u > 1 ? clamp(Math.atan2(v + r * A, Math.max(u, 4)), -.6, .6) : 0;
    const raw = Math.min(SPEC.maxSteer, L * (17 + .0062 * V2) / Math.max(V2, 40) + 1.25 * SPEC.alphaPeak[0]), sw = sa * low * (u > 0 ? 1 : 0);
    car.steerZero = dir * sw; car.steerGain = lerp(raw, SPEC.alphaPeak[0] * .97, sw);
    car.steerAngle = clamp(car.steerZero + car.steer * car.steerGain, -SPEC.maxSteer, SPEC.maxSteer);

    // Drivetrain
    const wr = (car.omega[2] + car.omega[3]) / 2, rev = car.gear < 0, ratio = rev ? -RATIO_R : car.gear > 0 ? RATIO[car.gear - 1] : 0;
    let rpm = Math.abs(wr * ratio) * RPM; const launch = 4500 + 4500 * car.throttle, slipping = rpm < launch && (car.gear === 1 || rev);
    const eRpm = slipping ? launch : Math.max(rpm, 2500);
    let drive = 0;
    if (car.shiftT > 0) car.shiftT -= hdt;
    else {
      const cut = clamp((SPEC.MAX_RPM - rpm) / 250, 0, 1), limit = rev ? clamp((9 + u) / 3, 0, 1) * .35 : 1;
      const pull = powerAt(eRpm) * powerScale * SPEC.driveEff / (eRpm / RPM) * ratio * cut * limit * car.throttle;
      const coast = -Math.sign(wr) * (1 - car.throttle) * Math.min(130, rpm * .012) * Math.abs(ratio) * clamp(Math.abs(wr) / 8, 0, 1);  // engine braking + harvest
      drive = pull + coast;
    }
    if (car.gear > 0 && car.shiftT <= 0) {
      const g = car.gear, ground = au / R * RATIO[g - 1] * RPM;
      if (g < 8 && rpm > SPEC.SHIFT_RPM && ground > 9800) { car.gear++; car.shiftT = SPEC.shiftUp; }
      else if (g > 1 && au / R * RATIO[g - 2] * RPM < (car.brake > .1 ? 11200 : 9600)) { car.gear--; car.shiftT = SPEC.shiftDown; }
    }
    car.rpm += ((slipping ? Math.max(launch * (car.throttle > .02 ? 1 : 0), SPEC.IDLE_RPM, rpm) : clamp(rpm, SPEC.IDLE_RPM, SPEC.MAX_RPM + 100)) - car.rpm) * Math.min(1, hdt * 40);
    const dw = car.omega[2] - car.omega[3], lock = Math.sign(dw) * Math.min(Math.abs(dw) * 60, 120 + .30 * Math.abs(drive));
    const eInertia = car.shiftT > 0 || slipping ? 0 : SPEC.engineInertia * ratio * ratio / 2;

    let Fu = 0, Fv = 0, Mz = 0;
    const cd = Math.cos(car.steerAngle), sd = Math.sin(car.steerAngle);
    for (let i = 0; i < 4; i++) {
      const ax = i >> 1, pu = u - r * PY[i], pv = v + r * PX[i], c = ax ? 1 : cd, s = ax ? 0 : sd;
      const wu = pu * c + pv * s, wv = pv * c - pu * s, surf = wSurf[i];
      let fz = load[i];
      if (surf !== 'road' && surf !== 'runoff' && V > 2) { const ph = (car.s + PX[i]) * (surf === 'kerb' ? 2.6 : 1.1) + i * 1.9; fz *= 1 + Math.sin(ph) * (surf === 'kerb' ? .10 : .16); }
      const T = car.tyreTemp[i], q = (T - SPEC.tempBest) / 60, grip = GRIP[surf] * gripScale * Math.max(.86, 1 - .16 * q * q);
      const mx = muAt(fz, ax, false) * grip * fz, my = muAt(fz, ax, true) * grip * fz;
      const I = (ax ? SPEC.wheelInertiaR + eInertia : SPEC.wheelInertiaF), den = Math.max(Math.abs(wu), 3), kp = SPEC.kappaPeak;
      const an = -wv / den / SPEC.alphaPeak[ax];
      // Requested wheel torque, then a linearised implicit solve for wheel speed (stable at any speed).
      const Tb = car.brake * SPEC.brakeForce * R * (ax ? 1 - SPEC.brakeBias : SPEC.brakeBias) / 2, Td = ax ? drive / 2 + (i === 2 ? -lock : lock) : 0;
      const w0 = car.omega[i], slip0 = (w0 * R - wu) / den / kp, rho0 = Math.sqrt(slip0 * slip0 + an * an) + 1e-6, f0 = mx * tyreCurve(rho0) / rho0, stiff = f0 * R / (den * kp);
      const inv = 1 / (I + hdt * stiff * R), solve0 = (I * w0 + hdt * stiff * wu) * inv;
      let w = solve0 + hdt * Td * inv;
      const spare = Math.sqrt(Math.max(.05, 1 - Math.min(1, an * an * .9))) * kp;
      if (ax && tc && drive * (rev ? -1 : 1) > 0) {               // traction control: only ever removes drive torque
        const cap = (wu + (rev ? -1 : 1) * spare * .92 * den) / R;
        if (!rev && w > cap) w = lerp(w, Math.max(cap, Math.min(solve0, w)), tc); else if (rev && w < cap) w = lerp(w, Math.min(cap, Math.max(solve0, w)), tc);
      }
      if (Tb > 0) {
        const db = hdt * Tb * inv; let b = Math.abs(w) <= db ? 0 : w - Math.sign(w) * db;
        if (abs && Math.abs(wu) > 3) {                            // anti-lock: only ever releases brake torque
          const cap = (wu - Math.sign(wu) * spare * .95 * den) / R;
          if (wu > 0 ? b < cap : b > cap) b = lerp(b, wu > 0 ? Math.max(b, Math.min(cap, w)) : Math.min(b, Math.max(cap, w)), abs);
        }
        w = b;
      }
      w = clamp(w, -120, 420); car.omega[i] = w;
      const sn = (w * R - wu) / den / kp, rho = Math.sqrt(sn * sn + an * an), f = rho > 1e-6 ? tyreCurve(rho) / rho : Q * S;
      let fx = mx * f * sn, fy = my * f * an;
      const sl = w * R - wu, slide = Math.sqrt(sl * sl + wv * wv);
      fx -= ROLL[surf] * fz * wu / (Math.abs(wu) + .5); if (surf === 'gravel' || surf === 'grass') fy -= ROLL[surf] * fz * wv / (Math.abs(wv) + .5);
      const fu = fx * c - fy * s, fv = fx * s + fy * c;
      Fu += fu; Fv += fv; Mz += PX[i] * fv - PY[i] * fu;
      car.sn[i] = sn; car.an[i] = an; car.slip[i] += (clamp(rho * clamp(V / 3 + Math.abs(w) / 20, 0, 1), 0, 4) - car.slip[i]) * Math.min(1, hdt * 60);
      car.tyreTemp[i] = clamp(T + (Math.sqrt(fx * fx + fy * fy) * slide * 1.7e-4 + V * .05 - (T - 25) * (.03 + V * .0006)) * hdt, 10, 220);
      car.wheelRot[i] = (car.wheelRot[i] + w * hdt) % TAU;
    }
    const drag = DRAG * V * (1 - SPEC.draftDrag * car.draft); Fu -= drag * u; Fv -= drag * v * 1.6;
    if (stab && V > 6) {                                          // moderate, capped yaw damping towards the steered path
      const lim = 1.25 * (17 + .0062 * V2) / V, ref = clamp(u * Math.tan(car.steerAngle - car.steerZero) / (L * (1 + V2 / 2600)), -lim, lim);
      Mz += clamp((ref - r) * 5200, -4200, 4200) * stab * clamp((Math.max(car.slip[2], car.slip[3]) - .45) * 1.6, 0, 1) * GRIP[wSurf[2]];
    }
    const axb = Fu / M, ayb = Fv / M, gx = -G * gu, gy = -G * gr;
    const fil = Math.min(1, hdt * 22); car.axF += (clamp(axb, -80, 40) - car.axF) * fil; car.ayF += (clamp(ayb, -80, 80) - car.ayF) * fil;
    const wu = axb + gx, wv = ayb + gy;
    car.vx += (wu * sh - wv * ch) * hdt; car.vz += (wu * ch + wv * sh) * hdt;
    car.yawRate = clamp(car.yawRate - Mz / IZ * hdt, -9, 9);
    // Parked: hold the car on slopes instead of letting it creep.
    if (V < .3 && car.throttle < .03) { car.vx = car.vz = 0; car.yawRate *= .9; }
    car.x += car.vx * hdt; car.z += car.vz * hdt; car.h += car.yawRate * hdt;
  }

  // --- position on track, walls, bookkeeping ---
  if (!Number.isFinite(car.x + car.z + car.vx + car.vz + car.h + car.yawRate + car.omega[0] + car.omega[1] + car.omega[2] + car.omega[3])) {
    const [x, z, h] = car.lastGood, prog = car.progress; resetCar(car, track, { x, z, h, s: prog });
  } else { car.lastGood[0] = car.x; car.lastGood[1] = car.z; car.lastGood[2] = car.h; }
  if (Math.abs(car.h) > 50) car.h = Math.atan2(Math.sin(car.h), Math.cos(car.h));
  car.hit *= Math.exp(-dt * 2.5);
  place(car, track);
  if (Math.abs(car.d) > track.WALL - 3.1) wall(car, track);
  const sh = Math.sin(car.h), ch = Math.cos(car.h);
  car.speed = car.vx * sh + car.vz * ch; car.sideslip = -car.vx * ch + car.vz * sh;
  car.gLong += (car.axF / G - car.gLong) * Math.min(1, dt * 25); car.gLat += (car.ayF / G - car.gLat) * Math.min(1, dt * 25);
  attitude(car, track, dt);
  return car;
}

function place(car, track) {
  const l = track.locate(car.x, car.z, car.idx); let ds = l.s - car.s;
  if (ds > track.LEN / 2) ds -= track.LEN; else if (ds < -track.LEN / 2) ds += track.LEN;
  car.progress += ds; car.idx = l.idx; car.s = l.s; car.d = l.d;
}
function wall(car, track) {
  const p = track.points[car.idx], sh = Math.sin(car.h), ch = Math.cos(car.h), side = Math.sign(car.d);
  const f = (sh * p.rx + ch * p.rz) * side, q = (-ch * p.rx + sh * p.rz) * side, a = Math.sign(f) * HL, b = Math.sign(q) * HW;
  const reach = f * a + q * b, pen = Math.abs(car.d) + reach - track.WALL; if (pen <= 0) return;
  const nx = -p.rx * side, nz = -p.rz * side; car.x += nx * pen; car.z += nz * pen;
  // Flat contact pushes through the centre, a corner contact also turns the car.
  const flat = Math.min(1, Math.abs(f) * HL / .5), ox = sh * a * flat - ch * b, oz = ch * a * flat + sh * b;
  impulse(car, null, nx, nz, ox, oz, 0, 0, .18, .22);
  place(car, track);
}
// Impulse along n (pointing away from the obstacle, towards car a). Yaw is dh/dt: v_point = (yaw*oz, -yaw*ox).
function impulse(a, b, nx, nz, ax, az, bx, bz, rest, fric) {
  let rx = a.vx + a.yawRate * az, rz = a.vz - a.yawRate * ax; if (b) { rx -= b.vx + b.yawRate * bz; rz -= b.vz - b.yawRate * bx; }
  const vn = rx * nx + rz * nz; if (vn >= 0) return 0;
  const arm = (ox, oz, x, z) => oz * x - ox * z, tx = -nz, tz = nx, I2 = IZ * 1.6;
  const k = 1 / M + arm(ax, az, nx, nz) ** 2 / I2 + (b ? 1 / M + arm(bx, bz, nx, nz) ** 2 / I2 : 0), j = Math.min(-(1 + (vn < -1 ? rest : 0)) * vn / k, 45 * M);
  const kt = 1 / M + arm(ax, az, tx, tz) ** 2 / I2 + (b ? 1 / M + arm(bx, bz, tx, tz) ** 2 / I2 : 0);
  const jt = clamp(-(rx * tx + rz * tz) / kt, -fric * j, fric * j), ix = nx * j + tx * jt, iz = nz * j + tz * jt;
  a.vx += ix / M; a.vz += iz / M; a.yawRate += arm(ax, az, ix, iz) / I2;
  if (b) { b.vx -= ix / M; b.vz -= iz / M; b.yawRate -= arm(bx, bz, ix, iz) / I2; }
  const hit = clamp(-vn / 14, 0, 1); if (hit > .02) { a.hit = Math.max(a.hit, hit); if (b) b.hit = Math.max(b.hit, hit); }
  return j;
}

/** Slipstream (less drag) and dirty air (less downforce, front first). */
export function updateDraft(cars, track) {
  for (const c of cars) {
    let draft = 0, dirty = 0;
    if (c.speed > 15) for (const o of cars) {
      if (o === c || o.speed < 15) continue;
      const dx = o.x - c.x, dz = o.z - c.z; if (dx * dx + dz * dz > 8100) continue;
      const sh = Math.sin(c.h), ch = Math.cos(c.h), gap = dx * sh + dz * ch - SPEC.length; if (gap < -1 || gap > 80) continue;
      const side = Math.abs(o.d - c.d), w = 1.3 + gap * .03, cover = clamp((w + 1.2 - side) / 1.6, 0, 1), sp = clamp((o.speed - 15) / 30, 0, 1);
      draft = Math.max(draft, cover * sp * clamp(1.08 - gap / 70, 0, 1) ** 1.3); dirty = Math.max(dirty, cover * sp * Math.exp(-Math.max(0, gap - 3) / 20));
    }
    c.draft += (Math.min(1, draft) - c.draft) * .12; c.dirty += (Math.min(1, dirty) - c.dirty) * .12;
  }
}

const SEG = HL - HW, cand = [];
/** Cars are capsules 5.6 m x 2 m. Impulses remove closing speed; overlap is eased apart over a few steps. */
export function resolveContacts(cars, dt) {
  for (let it = 0; it < 2; it++) for (let i = 0; i < cars.length; i++) for (let j = i + 1; j < cars.length; j++) {
    const a = cars[i], b = cars[j], dx = a.x - b.x, dz = a.z - b.z, dd = dx * dx + dz * dz; if (dd > SPEC.length ** 2 || !(dd >= 0)) continue;
    const ax = Math.sin(a.h), az = Math.cos(a.h), bx = Math.sin(b.h), bz = Math.cos(b.h); cand.length = 0; let best = 1e9;
    const add = (ta, tb) => { const ex = dx + ax * ta - bx * tb, ez = dz + az * ta - bz * tb, l = Math.hypot(ex, ez); cand.push([l, ta, tb, ex, ez]); if (l < best) best = l; };
    for (const e of [-SEG, SEG]) { add(e, clamp((dx + ax * e) * bx + (dz + az * e) * bz, -SEG, SEG)); add(clamp((bx * e - dx) * ax + (bz * e - dz) * az, -SEG, SEG), e); }
    const cr = ax * bz - az * bx; let crossed = false;
    if (Math.abs(cr) > .05) { const ta = (-dx * bz + dz * bx) / cr, tb = (-dx * az + dz * ax) / cr; crossed = Math.abs(ta) < SEG && Math.abs(tb) < SEG; }
    if (best >= SPEC.width && !crossed) continue;
    let wx = 0, wz = 0, ta = 0, tb = 0, w = 0; for (const c of cand) { const q = Math.max(0, 1 - (c[0] - best) / .15); if (!q) continue; w += q; ta += c[1] * q; tb += c[2] * q; wx += c[3] * q; wz += c[4] * q; }
    ta /= w; tb /= w; let l = Math.hypot(wx, wz), pen = SPEC.width - best;
    if (crossed || l < .05) { wx = dx; wz = dz; l = Math.hypot(wx, wz); if (l < .01) { wx = -az; wz = ax; l = 1; } pen = SPEC.width; }
    const nx = wx / l, nz = wz / l, push = Math.min(pen * .25, 3 * num(dt) + .004);
    a.x += nx * push; a.z += nz * push; b.x -= nx * push; b.z -= nz * push;
    impulse(a, b, nx, nz, ax * ta - nx * HW, az * ta - nz * HW, bx * tb + nx * HW, bz * tb + nz * HW, .12, .12);
  }
}
