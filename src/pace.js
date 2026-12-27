// Keeps the game smooth: watches frame times and says how sharp and how detailed the picture can be. No DOM, so it can be tested in Node.
// Slow: lower the sharpness step by step. If that does not help, or runs out, drop to lighter graphics. Smooth for a while: try one step back up.
const STEP = .8, SLOW = 1 / 50, WINDOW = 90;
export function createPace(full, tiers) {            // full: best pixel ratio. tiers: how many lighter graphics levels are left
  const low = Math.min(.7, full); let px = full, drop = 0, t = [], before = 0, stuck = false, good = 0, wait = 0, raised = false, noRaise = false;
  const out = () => ({ px, drop }), act = () => { t = []; good = 0; wait = 20; return out(); };
  return {
    get px() { return px; }, get drop() { return drop; },
    frame(d) {                                         // seconds since the last frame; returns the new { px, drop } when something should change
      if (!(d > 0) || d > .5) { t = []; return null; } // the tab was asleep
      if (wait > 0) { wait--; return null; }           // ignore the hitch a change causes
      t.push(d); if (t.length < WINDOW && t.reduce((a, b) => a + b, 0) < 5) return null;
      const m = [...t].sort((a, b) => a - b)[t.length >> 1]; t = [];
      if (m <= SLOW) { before = 0; good++; if (good >= 14 && !noRaise && px < full) { px = Math.min(full, px / STEP); raised = true; return act(); } return null; }
      good = 0; if (raised) { noRaise = true; raised = false; }
      if (before && m > before * .93) { px = Math.min(full, px / STEP); stuck = true; before = 0; if (drop < tiers) drop++; return act(); }   // fewer pixels did not help: undo, go lighter
      if (!stuck && px > low + .01) { before = m; px = Math.max(low, px * STEP); return act(); }
      before = 0; if (drop < tiers) { drop++; stuck = false; return act(); }
      return null;
    }
  };
}
