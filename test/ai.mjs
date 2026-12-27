import { A, P, track, sim, laps, DT, HZ } from './ai-lib.mjs';
import { race } from './ai-race.mjs';
let fails = 0; const ok = (name, pass, info = '') => { if (!pass) fails++; console.log((pass ? 'ok   ' : 'FAIL ') + name + '  ' + info); };
const L = track.LEN, line = A.buildLine(track), fx = a => a.map(x => x.toFixed(2)).join(' '), base = { ...A.PRESETS.pro.skills, consistency: 100 }, V = [0, 25, 50, 75, 100];
const down = a => a.every((x, i) => !i || x < a[i - 1]), up = a => a.every((x, i) => !i || x > a[i - 1]), mean = a => a.reduce((x, y) => x + y, 0) / a.length;
const only = process.argv[2];

{ // presets
  const rows = [], t = []; for (const [k, p] of Object.entries(A.PRESETS)) { const r = laps(p.skills, 4, 3), f = r.times.slice(1); t.push(mean(f)); rows.push({ preset: k, 'standing lap': +r.times[0].toFixed(2), 'mean flying': +mean(f).toFixed(2), best: +Math.min(...f).toFixed(2), 'top km/h': Math.round(r.vmax * 3.6), 'off s': +r.off.toFixed(2), hit: +r.hit.toFixed(2) }); }
  console.table(rows); ok('presets get faster by at least 2% each', t.every((x, i) => !i || x < t[i - 1] * .98), fx(t)); ok('no preset hits anything alone', rows.every(r => r.hit === 0)); ok('pro, elite, alien stay on the road', rows.slice(2).every(r => r['off s'] === 0));
  ok('alien close to the limit of the car', t[4] < line.lap * 1.06, `${t[4].toFixed(2)} vs planned ideal ${line.lap.toFixed(2)}`);
}
{ // each skill changes the thing it is named after
  const T1 = line.corners[0] * track.DS, solo = (sk, fn, to = L + T1 + 60) => sim([{ skills: sk, seed: 5 }], 260, (t, [c], [i], [d]) => { if (c.progress > L) fn(c, i, t, d); return c.progress < to; });
  const pace = V.map(pace => { let m = 0; solo({ ...base, pace }, c => { m = Math.max(m, c.speed * 3.6); }); return m; }); ok('pace: top speed rises', up(pace), fx(pace));
  const brk = V.map(braking => { let s = 0; solo({ ...base, braking }, (c, i) => { if (!s && c.s > T1 - 420 && c.s < T1 && i.brake > .15) s = T1 - c.s; }); return s; }); ok('braking: starts closer to the corner', down(brk), fx(brk) + ' m before the apex');
  const cor = V.map(cornering => { let m = 999; solo({ ...base, cornering }, c => { if (c.s > T1 - 60) m = Math.min(m, c.speed * 3.6); }); return m; }); ok('cornering: apex speed rises', up(cor), fx(cor) + ' km/h');
  const con = V.map(consistency => mean([1, 2, 3, 4].map(seed => { let e = 0, n = 0, k = 0; sim([{ skills: { ...base, consistency }, seed }], 330, (t, [c]) => { if (c.progress > 100 && ++k % 24 === 0) { e += (c.d - line.d[c.idx]) ** 2; n++; } return c.progress < 3 * L; }); return Math.sqrt(e / n); }))); ok('consistency: strays less from the line', down(con), fx(con) + ' m rms');
  const spread = V.map(consistency => { const t = [1, 2, 3].flatMap(s => laps({ ...base, consistency }, 5, s).times.slice(1)); const m = mean(t); return Math.sqrt(mean(t.map(x => (x - m) ** 2))); }); ok('consistency: lap times vary less (0 > 50 > 100)', spread[0] > spread[2] && spread[2] > spread[4], fx(spread) + ' s');
  const rea = V.map(reactions => { let g = 0; sim([{ skills: { ...base, reactions } }], 3, (t, c, [i]) => { if (i.throttle > 0) { g = t; return false; } }); return g; }); ok('reactions: leaves sooner after the lights', down(rea), fx(rea) + ' s');
  const reb = V.map(reactions => { let g = 0; sim([{ skills: { ...base, reactions }, s: 100, d: line.d[25], v: 70 }, { s: 118, d: line.d[29], v: 70, input: (c, t) => ({ steer: 0, throttle: t < 1 ? .5 : 0, brake: t < 1 ? 0 : 1 }) }], 4, (t, c, [i]) => { if (t > 1 && (i.brake > .1 || Math.abs(i.steer) > .08)) { g = t - 1; return false; } }); return g; }); ok('reactions: answers a car braking ahead sooner', reb.every((x, i) => !i || x <= reb[i - 1]) && reb[4] < reb[0] - .15, fx(reb) + ' s');
  const sta = V.map(starts => { let g = 0; sim([{ skills: { ...base, starts } }], 20, (t, [c]) => { if (c.speed > 40) { g = t; return false; } }); return g; }); ok('starts: reaches 144 km/h sooner', down(sta), fx(sta) + ' s');
  // A slower car in front: how long until the faster one is through?
  const pass = [0, 50, 100].map(aggression => mean([1, 2, 3, 4, 5, 6].map(seed => { let g = 150; const s = 60 + seed * 500; sim([{ skills: { ...A.PRESETS.elite.skills, aggression }, seed, s, d: 0, v: 40 }, { skills: { ...A.PRESETS.pro.skills, defending: 0 }, seed: seed + 50, s: s + 22, d: 0, v: 40 }], 150, (t, [a, b]) => { if (a.progress > b.progress + 6) { g = t; return false; } }); return g; }))); ok('aggression: gets past a slower car sooner', down(pass), fx(pass) + ' s');
  const def = V.map(defending => mean([1, 2, 3].map(seed => { let m = 0; const inside = -Math.sign(line.k[line.corners[0]]); sim([{ skills: { ...base, defending, aggression: 50 }, seed, s: 350, d: line.d[87], v: 78 }, { skills: { ...A.PRESETS.alien.skills }, seed: seed + 9, s: 335, d: line.d[84], v: 80 }], 8, (t, [a]) => { if (a.s > T1 - 60) return false; if (a.s > 450) m = Math.max(m, (a.d - line.d[a.idx]) * inside); }); return m; }))); ok('defending: covers the inside more', def.every((x, i) => !i || x >= def[i - 1] - .05) && def[4] > def[0] + 2, fx(def) + ' m');
}
{ // obstacles and recovery
  const parked = { input: () => ({ steer: 0, throttle: 0, brake: 0 }) };
  for (const [s, name] of [[620, 'on the fast straight'], [900, 'at the apex'], [1500, 'corner exit']]) { let hit = 0, past = false; const from = s - 420; sim([{ skills: A.PRESETS.pro.skills, s: from, d: line.d[Math.max(0, Math.round(from / track.DS))], v: 60 }, { ...parked, s, d: line.d[Math.round(s / track.DS)] }], 25, (t, [a]) => { hit = Math.max(hit, a.hit); past = a.progress > s + 60; return !past; }); ok(`stopped car ${name}: goes round it`, past && hit < .1, 'hit ' + hit.toFixed(2)); }
  for (const [d, dh, name] of [[0, Math.PI, 'facing backwards'], [18.5, -Math.PI / 2, 'nose in the right wall'], [-18.5, Math.PI / 2, 'nose in the left wall'], [14, .6, 'in the gravel'], [0, 1.57, 'across the road']]) for (const k of ['rookie', 'alien']) {
    let done = 0, first = true, back = null; sim([{ skills: A.PRESETS[k].skills, s: 1400, d }], 30, (t, [c]) => { if (first) { c.h += dh; first = false; back = c.progress; } if (c.progress > back + 150 && Math.abs(c.d) < 7.5 && c.speed > 20) { done = t; return false; } }); ok(`recovers ${name} (${k})`, done > 0 && done < 22, done.toFixed(1) + ' s'); }
}
{ // keyboard: steer -1/0/1, pedals 0/1, 0.1 s between decisions, assists on
  const KO = { assists: { tc: 1, abs: 1, stability: 1, steer: 1 } }, keys = { steer: 0, throttle: 0, brake: 0 }; let next = 0;
  const V0 = line.v, drive = scale => (c, t) => { if (t < next) return keys; next = t + 1 / 12; const v = Math.max(c.speed, 5), idx = m => (c.idx + Math.round(m / track.DS)) % track.N, D = 7 + v * .33, i = idx(D), tg = track.place(c.s + D, line.d[i] * .85), e = Math.atan2(Math.sin(Math.atan2(tg.x - c.x, tg.z - c.z) - c.h), Math.cos(Math.atan2(tg.x - c.x, tg.z - c.z) - c.h));
      const wantYaw = -2 * v * Math.sin(e) / D, yaw = -c.yawRate, lim = 25 / v + .35, err = (wantYaw - yaw * .55) / lim; keys.steer = err > .16 ? 1 : err < -.16 ? -1 : 0;
      let vt = 99; for (let m = 0; m < 260; m += 12) vt = Math.min(vt, Math.sqrt((V0[idx(m + 4)] * scale) ** 2 + 2 * 17 * m)); keys.brake = v > vt + 1 ? 1 : 0; keys.throttle = v < vt - .5 ? 1 : 0; return keys; };
  for (const scale of [.78, .86]) { let lap = 0, start = 0, off = 0, hit = 0, beta = 0; const times = []; next = 0; sim([{ input: drive(scale), opts: KO }], 400, (t, [c]) => { if (Math.abs(c.d) > track.HALF + track.KERB + .8) off += DT; hit = Math.max(hit, c.hit); if (c.speed > 15) beta = Math.max(beta, Math.abs(c.sideslip / c.speed)); if (c.progress >= lap * L) { if (lap) times.push(t - start); start = t; lap++; if (times.length === 3) return false; } }); ok(`keyboard driver at ${scale * 100}% corner speed: 3 clean laps`, times.length === 3 && !off && !hit, `${fx(times)}  max slide ${beta.toFixed(2)}`); }
}
{ // races. Seeds here were not used for tuning. One race is chaotic, so finishing order is judged over ten.
  const by = {}; let wins = 0, last = 0, n = 0; const jobs = [...[21, 22, 23, 24, 25].flatMap(s => [['mixed', s], ['reverse', s]]), ['alien', 21], ['rookie', 21]];
  for (const [w, s] of jobs) { const r = race(w, s); ok(`race ${w}/${s}: 10 cars, 3 laps`, !r.nan && !r.unfinished && r.worstSlow < 8 && r.worstOver < 1 && r.big <= 8, `passes ${r.passes}, contacts ${r.hits / 2} (hard ${r.big / 2}), longest stop ${r.worstSlow.toFixed(1)} s, longest overlap ${r.worstOver.toFixed(1)} s, off-track ${r.off.toFixed(1)} s`);
    if (w !== 'reverse' && w !== 'mixed') continue; const f = r.finish.map(x => x.split(':')); for (const [k, t] of f) (by[k] ??= []).push(+t); f.sort((a, b) => a[1] - b[1]); n++; wins += f[0][0] === 'alien'; last += f.slice(-2).every(x => x[0] === 'rookie'); }
  const m = Object.keys(A.PRESETS).map(k => mean(by[k])); ok('mean race time follows the presets', down(m), fx(m) + ' s'); ok('rookies fill the last two places every time', last === n, last + '/' + n); ok('an alien wins most mixed races', wins >= n * .7, wins + '/' + n);
}
{ // CPU: 10 cars in a pack, everything a frame needs
  const names = Object.keys(A.PRESETS), E = Array.from({ length: 10 }, (_, i) => ({ skills: A.PRESETS[names[i % 5]].skills, seed: i })); let t0 = 0, n0 = 0; const f = []; sim(E, 40, t => { const n = Math.round(t * HZ); if (n % 4 === 3) { const now = performance.now(); if (n0) f.push(now - t0); t0 = now; n0++; } }); f.sort((a, b) => a - b); ok('CPU: 10 cars, one 1/60 s frame', mean(f) < 3 && f[f.length * .99 | 0] < 4, `mean ${mean(f).toFixed(3)} ms, 99th percentile ${f[f.length * .99 | 0].toFixed(3)} ms`);
}
if (fails) { console.log(fails + ' FAILED'); process.exit(1); } console.log('ai: all passed');
