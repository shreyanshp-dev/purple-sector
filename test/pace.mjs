import assert from 'node:assert'; import { createPace } from '../src/pace.js';
// Pretend devices: frame time = script part + pixel part (shrinks with sharpness and lighter graphics)
const run = (full, tiers, cost, secs = 60) => { const p = createPace(full, tiers); let t = 0, n = 0, d = 0; while (t < secs) { d = Math.max(1 / 60, cost(p.px, p.drop, t)); if (p.frame(d)) n++; t += d; } return { px: p.px, drop: p.drop, fps: 1 / d, changes: n }; };
let r = run(1.5, 1, () => .008); assert.deepEqual([r.px, r.drop, r.changes], [1.5, 0, 0]);                        // fast: leave it alone
r = run(1.5, 1, (p, d) => .003 + .012 * p * p * (d ? .5 : 1)); assert(r.fps > 50 && r.drop === 0 && r.px < 1.5, JSON.stringify(r));      // slow graphics chip: fewer pixels are enough
r = run(1.5, 2, (p, d) => .004 + .06 * p * p * [1, .5, .25][d]); assert(r.fps > 50 && r.drop > 0, JSON.stringify(r)); // very slow: lighter graphics too
r = run(1, 1, (p, d) => (d ? .015 : .03)); assert(r.drop === 1 && r.px === 1, JSON.stringify(r));                   // pixels are not the problem: stay sharp, go lighter
r = run(1, 0, () => .05); assert(r.changes <= 3, JSON.stringify(r));                                                // nothing helps: do not keep flickering
r = run(1.5, 1, (p, d, t) => t < 6 ? .03 * p : .008, 200); assert(r.px === 1.5, JSON.stringify(r));                 // a passing slow spell: sharpness comes back
r = run(1.5, 1, p => .0145 * p, 300); assert(r.changes < 8 && r.fps > 50, JSON.stringify(r));                       // borderline: settles
r = run(1, 1, (p, d) => .3 * (d ? .5 : 1), 60); assert(r.drop === 1, JSON.stringify(r));                            // 3 fps is noticed too
console.log('pace ok');
