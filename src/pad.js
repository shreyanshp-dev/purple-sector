// Game controller: turns sticks, triggers and buttons into driving input. No DOM, so it can be tested in Node.
const DEAD = .09;
export function pickPad(list) { const on = [...(list || [])].filter(p => p && p.connected); return on.find(p => p.mapping === 'standard') || on[0] || null; }
export function readPad(p) {
  if (!p) return { steer: 0, throttle: 0, brake: 0 };
  const b = i => { const x = p.buttons[i]; return x ? Math.max(x.value || 0, x.pressed ? 1 : 0) : 0; }, a = p.axes[0] || 0, m = Math.min(1, Math.max(0, (Math.abs(a) - DEAD) / (1 - DEAD)));
  const stick = Math.sign(a) * (m * .55 + m * m * m * .45), dpad = b(15) - b(14), trig = v => v < .04 ? 0 : v;   // gentle near the middle, full at the edge
  return { steer: Math.max(-1, Math.min(1, stick + dpad)), throttle: trig(Math.max(b(7), b(0))), brake: trig(Math.max(b(6), b(1))) };
}
const ACTIONS = { 9: 'pause', 3: 'camera', 2: 'recover', 8: 'restart', 0: 'ok' };
export function createPadButtons() {                       // reports each press once
  const was = {}; let id = null;
  return p => { if (!p) { id = null; return []; } const fresh = id !== p.index; id = p.index; const out = []; for (const i in ACTIONS) { const d = !!p.buttons[i]?.pressed; if (d && !was[i] && !fresh) out.push(ACTIONS[i]); was[i] = d; } return out; };
}
