// 10-car, 3-lap races. Usage: node test/ai-race.mjs [preset|mixed] [seed]
import { A, P, track, sim, DT } from './ai-lib.mjs';
export function race(which = 'mixed', seed = 1, lapsN = 3, verbose = false) {
  const names = Object.keys(A.PRESETS), n = 10, entries = Array.from({ length: n }, (_, i) => ({ preset: which === 'mixed' ? names[i % 5] : which === 'reverse' ? names[Math.floor(i / 2)] : which, seed: seed * 100 + i })).map(e => ({ ...e, skills: A.PRESETS[e.preset].skills }));
  const st = entries.map(() => ({ slow: 0, worstSlow: 0, off: 0, hits: 0, big: 0, last: 0, done: null })), over = new Map(); let nan = 0, worstOver = 0, order = null, passes = 0, sideBySide = 0, log = [];
  sim(entries, lapsN * 190, (t, cars) => {
    let all = true;
    cars.forEach((c, i) => { const s = st[i]; if (!Number.isFinite(c.x + c.z + c.vx + c.vz + c.h + c.speed + c.progress)) nan++;
      if (Math.abs(c.speed) < 2 && t > 3) { s.slow += DT; if (s.slow > s.worstSlow) s.worstSlow = s.slow; } else s.slow = 0; if (Math.abs(c.d) > 9.2) s.off += DT;
      if (c.hit > s.last + .05) { s.hits++; if (c.hit > .35) { s.big++; if (verbose) log.push(`${t.toFixed(1)}s car${i} ${entries[i].preset} hit ${c.hit.toFixed(2)} s=${c.s.toFixed(0)} d=${c.d.toFixed(1)} v=${(c.speed * 3.6).toFixed(0)}`); } } s.last = c.hit;
      if (s.done == null && c.progress >= lapsN * track.LEN) s.done = t; if (s.done == null) all = false; });
    if (Math.round(t / DT) % 24 === 0) { const o = cars.map((c, i) => i).sort((a, b) => cars[b].progress - cars[a].progress); if (order && t > 8) for (let k = 0; k < n; k++) passes += o[k] !== order[k] ? .5 : 0; order = o;
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const a = cars[i], b = cars[j], key = i * 10 + j, dx = b.x - a.x, dz = b.z - a.z, f = Math.abs(dx * Math.sin(a.h) + dz * Math.cos(a.h)), l = Math.abs(-dx * Math.cos(a.h) + dz * Math.sin(a.h)); if (f < 5 && l < 4 && l > 1.9) sideBySide += .1; if (f < 5.2 && l < 1.7) { const q = (over.get(key) || 0) + .1; over.set(key, q); worstOver = Math.max(worstOver, q); } else over.set(key, 0); } }
    return !all;
  });
  return { which, seed, nan, worstOver, passes, sideBySide, unfinished: st.filter(s => s.done == null).length, worstSlow: Math.max(...st.map(s => s.worstSlow)), off: st.reduce((a, s) => a + s.off, 0), hits: st.reduce((a, s) => a + s.hits, 0), big: st.reduce((a, s) => a + s.big, 0), finish: st.map((s, i) => entries[i].preset + ':' + (s.done || 0).toFixed(1)), log };
}
if (process.argv[1].endsWith('ai-race.mjs')) { const r = race(process.argv[2], +process.argv[3] || 1, 3, true); for (const l of r.log) console.log(l); delete r.log; console.log(JSON.stringify(r)); }
