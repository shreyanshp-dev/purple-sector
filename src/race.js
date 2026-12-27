// Race rules: grid, lights, laps, sectors, positions, track limits, ghost. No three.js and no DOM.
import { createCar, stepCar, updateDraft, resolveContacts, resetCar } from './physics.js';
import { createDriver, driveAI } from './ai.js';

export const HZ = 240, H = 1 / HZ;
const AI_EVERY = 4, REC = .05, MARK = 20;

// entries: [{name, code, livery, player, skills, seed}] in grid order
export function createRace({ track, mode, entries, laps = 5, onEvent = () => {}, best = null, rolling = false }) {
  const L = track.LEN, third = L / track.SECTORS;
  const cars = entries.map((_, i) => createCar(track, track.grid(i)));
  const runs = entries.map((e, i) => ({
    ...e, car: cars[i], grid: i, driver: e.player ? null : createDriver(track, { skills: e.skills, seed: e.seed ?? i + 1, name: e.name }),
    lap: 0, lapStart: 0, secStart: 0, sec: 0, next: 0, secs: [], lastSecs: [], last: null, best: null, valid: true,
    limits: 0, wasOff: false, penalty: 0, done: false, time: null, pos: i + 1, gap: 0, gapAt: 0, input: { steer: 0, throttle: 0, brake: 0 },
    rec: [], marks: [], recT: 0
  }));
  const me = runs.find(r => r.player) || null;
  const race = {
    mode, runs, cars, me, laps, clock: 0, phase: 'lights', lights: 0, lightT: 1, bestLap: null, bestSecs: [null, null, null],
    ghost: best, order: [...runs], leaderDone: false, tickN: 0, crossings: new Map(), passes: 0
  };
  if (rolling) { race.phase = 'green'; race.lights = 0; }

  const beginLap = (r, t) => { r.lapStart = r.secStart = t; r.sec = 0; r.secs = []; r.valid = true; r.rec = []; r.marks = []; r.recT = 0; };

  function crossed(r, t) {               // a sector boundary passed at race time t
    if (r.done) return;                   // on the cooling-down lap
    if (r.next === 0) { r.lap = 1; beginLap(r, mode === 'race' ? 0 : t); r.next = 1; return; }
    const dur = t - r.secStart; r.secs.push(dur); r.secStart = t;
    const i = r.sec, clean = r.valid, fastest = clean && (race.bestSecs[i] == null || dur < race.bestSecs[i]);
    if (fastest) race.bestSecs[i] = dur;
    onEvent('sector', { run: r, i, dur, fastest });
    r.sec++; r.next++;
    if (r.sec < track.SECTORS) return;
    const lapT = t - r.lapStart, wasBest = r.best; r.last = lapT; r.lastSecs = r.secs;
    if (clean) { if (r.best == null || lapT < r.best) r.best = lapT; if (race.bestLap == null || lapT < race.bestLap.t) race.bestLap = { t: lapT, name: r.name, code: r.code }; }
    onEvent('lap', { run: r, lap: r.lap, t: lapT, clean, improved: clean && (wasBest == null || lapT < wasBest), rec: r.rec, marks: r.marks, secs: r.secs });
    if (mode === 'race' && (r.lap >= laps || race.leaderDone)) {
      r.done = true; r.time = t + r.penalty; r.lapsDone = r.lap;
      race.leaderDone = true; rank(); onEvent('finish', { run: r });
    }
    r.lap++; beginLap(r, t);
  }
  // Every 40 m, remember when the first car got there; everyone else's gap is how much later they do
  function note(r, t) { const k = Math.floor(r.car.progress / 40); if (k < 1 || k <= r.gapAt || r.done) return; if (!race.crossings.has(k)) race.crossings.set(k, t); r.gap = t - race.crossings.get(k); r.gapAt = k; }

  function rank() {
    race.order.sort((a, b) => {
      if (a.done && b.done) return b.lapsDone - a.lapsDone || a.time - b.time;
      if (a.done !== b.done) return a.done ? -1 : 1;
      return b.car.progress - a.car.progress;
    });
    race.order.forEach((r, i) => {
      const p = i + 1; if (r === me && p < r.pos && race.phase === 'green' && race.clock > 3) race.passes++;
      r.pos = p;
    });
  }

  function limits(r) {
    const off = Math.abs(r.car.d) > track.HALF + track.KERB + .8;
    if (off && !r.wasOff && r.next > 0 && !r.done) {
      if (mode === 'trial') { if (r.valid) { r.valid = false; onEvent('limits', { run: r, deleted: true }); } }
      else { r.valid = false; r.limits++; if (r.limits % 4 === 0) { r.penalty += 5; onEvent('penalty', { run: r }); } else onEvent('limits', { run: r, count: r.limits % 4 }); }
    }
    r.wasOff = off;
  }

  // One fixed 1/240 s step. human = {steer, throttle, brake}
  race.step = (human, opts) => {
    if (race.phase === 'lights') {
      race.lightT -= H;
      if (race.lightT <= 0) {
        if (race.lights < 5) { race.lights++; race.lightT = race.lights < 5 ? 1 : .4 + Math.random() * 2.2; onEvent('light', { n: race.lights }); }
        else { race.phase = 'green'; race.lights = 0; race.clock = 0; onEvent('go', {}); }
      }
      return;                             // held on the grid until the lights go out
    }
    race.clock += H;
    const t = race.clock, ai = race.tickN % AI_EVERY === 0;
    if (ai) updateDraft(cars, track);
    for (const r of runs) {
      const c = r.car, before = c.progress;
      if (r.player && !r.done && !race.auto) Object.assign(r.input, human);
      else {
        if (!r.driver) r.driver = createDriver(track, { skills: { pace: 45, braking: 50, cornering: 45, consistency: 100, aggression: 10, defending: 0, reactions: 80, starts: 50 }, seed: 99, name: r.name });
        if (ai) Object.assign(r.input, driveAI(r.driver, c, cars, H * AI_EVERY, track, t));
      }
      stepCar(c, r.input, H, track, r.player && !r.done && !race.auto ? opts : AI_OPTS);
      const mark = r.next * third;
      if (before < mark && c.progress >= mark) crossed(r, t - (c.progress - mark) / Math.max(1e-6, c.progress - before) * H);
      if (ai) { limits(r); note(r, t); }
      if (r === me && r.next > 0 && !r.done) {
        const rel = c.progress - (r.lap - 1) * L, lt = t - r.lapStart;
        while (r.marks.length * MARK <= rel && r.marks.length * MARK < L) r.marks.push(+lt.toFixed(3));
        if ((r.recT -= H) <= 0) { r.recT += REC; r.rec.push([+c.x.toFixed(2), +c.y.toFixed(2), +c.z.toFixed(2), +c.h.toFixed(3), +(c.pitch || 0).toFixed(3), +(c.roll || 0).toFixed(3), +(c.steerAngle || 0).toFixed(2), +c.speed.toFixed(1)]); }
      }
    }
    if (cars.length > 1) resolveContacts(cars, H);
    if (race.tickN % 24 === 0) rank();
    race.tickN++;
  };

  race.lapTime = () => me && me.next > 0 ? race.clock - me.lapStart : 0;
  // Live gap to the saved best lap at the same place on the track
  race.delta = () => {
    const g = race.ghost; if (!g || !me || me.next === 0) return null;
    const u = (me.car.progress - (me.lap - 1) * L) / MARK, i = Math.floor(u);
    if (i < 0 || g.marks[i + 1] == null) return null;
    return race.lapTime() - (g.marks[i] + (g.marks[i + 1] - g.marks[i]) * (u - i));
  };
  race.ghostPose = () => {
    const g = race.ghost; if (!g || !me || me.next === 0) return null;
    const f = race.lapTime() / REC, i = Math.floor(f), a = g.rec[i], b = g.rec[i + 1]; if (!a || !b) return null;
    const u = f - i, m = a.map((v, k) => k === 3 ? v + Math.atan2(Math.sin(b[3] - v), Math.cos(b[3] - v)) * u : v + (b[k] - v) * u);
    return { x: m[0], y: m[1], z: m[2], h: m[3], pitch: m[4], roll: m[5], steerAngle: m[6], speed: m[7] };
  };
  // Put the player back on the road, stopped, where they left it
  race.recover = () => {
    if (!me || race.phase !== 'green' || me.done) return;
    const c = me.car, p = track.place(c.s, 0), keep = c.progress;
    resetCar(c, track, { x: p.x, z: p.z, h: p.h, s: c.s }); c.progress = keep; me.valid = false;
  };
  race.results = () => { rank(); const w = race.order[0]; return race.order.map(r => ({ run: r, pos: r.pos, done: r.done, gap: r === w ? 0 : r.done && w.done && r.lapsDone === w.lapsDone ? r.time - w.time : null, laps: r.done ? r.lapsDone : Math.max(0, r.lap - 1) })); };
  race.track = track;
  rank();
  return race;
}
const AI_OPTS = { assists: { tc: 1, abs: 1, stability: .5, steer: 0 }, gripScale: 1, powerScale: 1 };
