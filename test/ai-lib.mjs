import { createTrack } from '../src/track.js';
import * as P from '../src/physics.js';
import * as A from '../src/ai.js';
export { P, A };
export const track = createTrack(), HZ = 240, DT = 1 / HZ, OPTS = { assists: { tc: 1, abs: 1, stability: .5, steer: 0 } };
// entries: [{skills, seed, s, d, v, input}]; input(car, t) replaces the AI for scripted cars. Same loop as src/race.js.
export function sim(entries, seconds, each = () => {}) {
  const cars = entries.map((e, i) => { const g = e.s == null ? track.grid(i) : { ...track.place(e.s, e.d || 0), s: e.s }, c = P.createCar(track, g); if (e.v) { c.vx = Math.sin(c.h) * e.v; c.vz = Math.cos(c.h) * e.v; c.speed = e.v; for (let w = 0; w < 4; w++) c.omega[w] = e.v / P.SPEC.wheelRadius; c.gear = P.SPEC.gearTop.findIndex(q => q / 3.6 > e.v) + 1 || 8; } return c; });
  const drivers = entries.map((e, i) => e.input ? null : A.createDriver(track, { skills: e.skills, seed: e.seed ?? i + 1, name: 'T' + i })), inp = entries.map(() => ({ steer: 0, throttle: 0, brake: 0 }));
  for (let n = 0; n < seconds * HZ; n++) {
    const t = n * DT, tick = n % 4 === 0; if (tick) P.updateDraft(cars, track);
    cars.forEach((c, i) => { const e = entries[i]; if (e.input) Object.assign(inp[i], e.input(c, t, cars)); else if (tick) Object.assign(inp[i], A.driveAI(drivers[i], c, cars, DT * 4, track, t)); P.stepCar(c, inp[i], DT, track, e.opts || OPTS); });
    if (cars.length > 1) P.resolveContacts(cars, DT);
    if (each(t, cars, inp, drivers) === false) break;
  }
  return { cars, drivers };
}
// Solo laps from the grid. Returns times of each lap plus how untidy it was.
export function laps(skills, count, seed = 1) {
  let start = null, lap = 0, off = 0, maxD = 0, hit = 0, vmax = 0; const times = []; sim([{ skills, seed }], count * 260, (t, [c]) => { if (lap > 0) { maxD = Math.max(maxD, Math.abs(c.d)); if (Math.abs(c.d) > 9.2) off++; } hit = Math.max(hit, c.hit); vmax = Math.max(vmax, c.speed);
    if (c.progress >= lap * track.LEN) { if (lap) times.push(t - start); start = t; lap++; if (times.length === count) return false; } });
  return { times, off: off * DT, maxD, hit, vmax };
}
