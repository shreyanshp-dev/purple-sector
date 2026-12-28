// Proximity radar: works out where nearby cars are relative to yours. No DOM, so it can be tested in Node.
export const CAR_L = 5.6, CAR_W = 2, RANGE = 10;
// ahead and right are metres from the middle of your car; gap is roughly the space between bodywork
export function nearby(me, cars) {
  const s = Math.sin(me.h), c = Math.cos(me.h), out = [];
  for (const o of cars) {
    if (o === me) continue;
    const dx = o.x - me.x, dz = o.z - me.z; if (dx * dx + dz * dz > 900) continue;
    const ahead = dx * s + dz * c, right = -dx * c + dz * s;
    const gap = Math.hypot(Math.max(0, Math.abs(ahead) - CAR_L), Math.max(0, Math.abs(right) - CAR_W));
    if (gap > RANGE) continue;
    const beside = Math.abs(ahead) < CAR_L * 1.35 && Math.abs(right) > 1 && Math.abs(right) < 6.5;
    out.push({ car: o, ahead, right, turn: me.h - o.h, gap, level: gap < 1.6 ? 2 : gap < 6 ? 1 : 0, side: beside ? Math.sign(right) : 0 });
  }
  return out;
}
