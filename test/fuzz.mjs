// Random, clumsy driving: nothing may break, whatever the player does. Usage: node test/fuzz.mjs [first seed] [count]
import { createTrack } from '../src/track.js'; import { createRace, HZ } from '../src/race.js'; import { PRESETS } from '../src/ai.js';
const t = createTrack(), first = +(process.argv[2] || 1), count = +(process.argv[3] || 6); let bad = 0;
for (let seed = first; seed < first + count; seed++) {
  let q = seed * 7919 % 2147483647; const rnd = () => (q = q * 16807 % 2147483647) / 2147483647, pick = a => a[Math.floor(rnd() * a.length)];
  const n = pick([1, 3, 5, 9]), at = Math.floor(rnd() * (n + 1)), laps = 1, kinds = Object.keys(PRESETS), wild = rnd() < .5, a = pick([0, .5, 1]);
  const entries = Array.from({ length: n }, (_, i) => ({ name: 'A' + i, code: 'A' + i, skills: { ...PRESETS[pick(kinds)].skills }, seed: i + seed })); entries.splice(at, 0, { name: 'Me', code: 'ME', player: true });
  const ev = {}, fail = m => { bad++; console.log(`seed ${seed}: ${m}`); }; const r = createRace({ track: t, mode: 'race', laps, entries, onEvent: (k, e) => { ev[k] = (ev[k] || 0) + 1; if (k === 'finish' && e.run.pos !== r.results().find(x => x.run === e.run).pos) fail('position wrong at the finish'); } });
  r.auto = !wild && seed % 2 === 0; let u = { steer: 0, throttle: 1, brake: 0 }, stop = false; const stuck = r.runs.map(() => 0), last = r.runs.map(x => x.car.progress); let worstStuck = 0;
  for (let i = 0; i < HZ * 260 && !stop; i++) {
    if (i % 60 === 0) u = wild ? { steer: pick([-1, 0, 1]), throttle: pick([0, 1, 1]), brake: pick([0, 0, 1]) } : { steer: Math.max(-1, Math.min(1, r.me.car.d * .12)), throttle: .5, brake: 0 };
    if (!r.auto && rnd() < 1 / (HZ * 25)) r.recover();
    r.step(u, { assists: { tc: a, abs: a, stability: a, steer: a }, gripScale: 1, powerScale: 1 });
    if (i % 24) continue;
    for (const [j, x] of r.runs.entries()) { const c = x.car;
      if (![c.x, c.y, c.z, c.h, c.vx, c.vz, c.speed, c.rpm, c.progress, c.pitch, c.roll, ...c.slip, ...c.susp, ...c.tyreTemp].every(Number.isFinite)) { fail('not a number in ' + x.name); stop = true; }
      if (Math.abs(c.d) > t.WALL + .5) { fail(`${x.name} went through the wall, d ${c.d.toFixed(1)}`); stop = true; }
      if (Math.abs(c.speed) > 110) { fail(`${x.name} at ${c.speed.toFixed(0)} m/s`); stop = true; }
      if (!x.player && r.phase === 'green' && !x.done) { stuck[j] = c.progress > last[j] + 3 ? (last[j] = c.progress, 0) : stuck[j] + .1; worstStuck = Math.max(worstStuck, stuck[j]); } }
    if (r.runs.filter(x => !x.player || r.auto).every(x => x.done)) stop = true;
  }
  const ai = r.runs.filter(x => !x.player); if (!ai.every(x => x.done)) fail('rivals did not finish: ' + ai.filter(x => !x.done).map(x => x.name + ' at ' + x.car.progress.toFixed(0) + 'm'));
  if ((ev.finish || 0) !== r.runs.filter(x => x.done).length) fail('finish counted wrongly'); if (new Set(r.order).size !== r.runs.length) fail('order broken'); if (worstStuck > 20) fail(`a rival was stuck for ${worstStuck.toFixed(0)} s`);
  console.log(`seed ${seed}: ${n} rivals, ${wild ? 'wild' : 'slow'} player, help ${a}, stuck max ${worstStuck.toFixed(0)}s`);
}
process.exit(bad ? 1 : 0);
