import { createTrack } from '../src/track.js';
const t = createTrack(); let worst = 0;
for (let s = 0; s < t.LEN; s += 7.3) for (const d of [-6, 0, 6]) { const p = t.place(s, d), q = t.locate(p.x, p.z); worst = Math.max(worst, Math.abs(q.d - d), Math.min(Math.abs(q.s - s), t.LEN - Math.abs(q.s - s))); }
const g = t.grid(0), l = t.locate(g.x, g.z);
console.log({ LEN: t.LEN, N: t.N, worst, minR: 1 / Math.max(...t.points.map(p => Math.abs(p.k))), pole: [l.s - t.LEN, l.d] });
if (worst > 1) process.exit(1);
