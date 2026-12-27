// Full races through the real rules, physics and AI: finishing, clean running, preset spread.
import { createTrack } from '../src/track.js'; import { createRace, HZ } from '../src/race.js'; import { PRESETS } from '../src/ai.js';
const t = createTrack(); let bad = 0;
const lap = k => { let o; const r = createRace({ track: t, mode: 'trial', rolling: true, entries: [{ name: k, skills: PRESETS[k].skills, seed: 3 }], onEvent: (e, x) => { if (e === 'lap' && x.lap === 2) o = x; } }); for (let i = 0; i < HZ * 400 && !o; i++) r.step(); return o && [k, +o.t.toFixed(2), o.clean]; };
console.log('preset flying laps', Object.keys(PRESETS).map(lap));
const mix = ['elite', 'elite', 'alien', 'elite', 'pro', 'pro', 'pro', 'amateur', 'pro', 'rookie'], ev = {};
const r = createRace({ track: t, mode: 'race', laps: 3, entries: mix.map((k, i) => ({ name: k + i, code: k, skills: PRESETS[k].skills, seed: i + 1 })), onEvent: k => ev[k] = (ev[k] || 0) + 1 });
let still = mix.map(() => 0), worst = 0, hits = 0; const t0 = performance.now(); let n = 0;
for (; n < HZ * 600 && !r.runs.every(x => x.done); n++) { r.step(); if (n === HZ * 60) { const o = r.order; console.log('gaps at ~1 min', o.map(x => x.code + ' ' + x.gap.toFixed(1) + 's/' + (o[0].car.progress - x.car.progress).toFixed(0) + 'm')); } if (r.phase === 'green' && r.clock > 10) r.cars.forEach((c, i) => { if (!Number.isFinite(c.x + c.speed + c.h)) { console.log('NaN', i); process.exit(1); } still[i] = Math.abs(c.speed) < 2 ? still[i] + 1 / HZ : 0; worst = Math.max(worst, still[i]); if (c.hit > .6) hits++; }); }
console.log(r.results().map(x => [x.pos, x.run.name, x.gap?.toFixed(1), x.run.best?.toFixed(2), 'grid ' + (x.run.grid + 1), 'off ' + x.run.limits]));
console.log({ events: ev, longestStopped: worst, hardHitSteps: hits, msPerFrame: +((performance.now() - t0) / (n / 4)).toFixed(2) });
if (!r.runs.every(x => x.done) || worst > 12 || ev.finish !== mix.length) bad = 1; process.exit(bad);
