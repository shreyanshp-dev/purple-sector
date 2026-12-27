// Shared circuit data. Pure maths, no three.js, so it runs in Node and the browser.
// Metres, y up. Heading h: forward = (sin h, cos h) in (x, z); right = (-cos h, sin h).
export const HALF = 7, KERB = 1.4, WALL = 21, SECTORS = 3;
const PTS = [[1700,2700],[2600,2700],[3500,2700],[4200,2640],[4480,2300],[4250,1980],[3800,1960],[3400,1800],[3350,1400],[3700,1150],[4200,1100],[4500,780],[4250,420],[3700,360],[3000,420],[2600,700],[2560,1150],[2500,1650],[2150,1950],[1750,1800],[1650,1350],[1700,850],[1400,480],[900,450],[520,800],[620,1250],[850,1600],[700,2000],[380,2300],[500,2620],[900,2700]].map(p => [p[0] * .3 - 720, p[1] * .3 - 470]);
const lerp = (a, b, t) => a + (b - a) * t;
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
export const height = (x, z) => 7 * Math.sin(x / 95) * Math.cos(z / 115) + 3 * Math.sin((x + z) / 140);

export function createTrack() {
  const raw = [], n = PTS.length, points = [];
  for (let i = 0; i < n; i++) {
    const a = PTS[(i + n - 1) % n], b = PTS[i], c = PTS[(i + 1) % n], d = PTS[(i + 2) % n];
    for (let j = 0; j < 60; j++) {
      const t = j / 60, f = k => .5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t * t * t);
      raw.push([f(0), f(1)]);
    }
  }
  raw.push(raw[0]);
  const cum = [0];
  for (let i = 1; i < raw.length; i++) cum.push(cum[i - 1] + Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]));
  const LEN = cum[cum.length - 1], N = Math.round(LEN / 4), DS = LEN / N;
  for (let i = 0, j = 0; i < N; i++) {
    const s = i * DS;
    while (cum[j + 1] < s) j++;
    const t = (s - cum[j]) / (cum[j + 1] - cum[j]), x = lerp(raw[j][0], raw[j + 1][0], t), z = lerp(raw[j][1], raw[j + 1][1], t);
    points.push({ x, z, y: height(x, z) });
  }
  const at = i => points[((i % N) + N) % N];
  points.forEach((p, i) => {
    const a = at(i - 1), b = at(i + 1), l = Math.hypot(b.x - a.x, b.z - a.z);
    p.tx = (b.x - a.x) / l; p.tz = (b.z - a.z) / l; p.rx = -p.tz; p.rz = p.tx; p.h = Math.atan2(p.tx, p.tz);
  });
  points.forEach((p, i) => { p.k0 = wrap(at(i + 3).h - at(i - 3).h) / (6 * DS); });
  // Signed curvature (1/m). Positive k turns left (heading grows), negative turns right.
  points.forEach((p, i) => { let s = 0; for (let j = -3; j <= 3; j++) s += at(i + j).k0; p.k = s / 7; });

  // Nearest point. Pass the last idx as hint; without one the whole lap is searched.
  function locate(x, z, hint) {
    const D = i => { const p = at(i); return (p.x - x) ** 2 + (p.z - z) ** 2; };
    let i = hint;
    if (i == null) { i = 0; for (let j = 1; j < N; j++) if (D(j) < D(i)) i = j; }
    while (D(i + 1) < D(i)) i++;
    while (D(i - 1) < D(i)) i--;
    const idx = ((i % N) + N) % N, p = points[idx], dx = x - p.x, dz = z - p.z;
    const s = idx * DS + Math.max(-DS, Math.min(DS, dx * p.tx + dz * p.tz));
    return { idx, s: ((s % LEN) + LEN) % LEN, d: dx * p.rx + dz * p.rz };   // d > 0 is right of centre
  }
  // World position at distance s along the lap and offset d (right positive)
  function place(s, d = 0) {
    const u = ((s % LEN) + LEN) % LEN / DS, i = Math.floor(u), f = u - i, a = at(i), b = at(i + 1);
    const x = lerp(a.x, b.x, f) + a.rx * d, z = lerp(a.z, b.z, f) + a.rz * d;
    return { x, z, y: height(x, z), h: a.h + wrap(b.h - a.h) * f };
  }
  // Grid slot 0 is pole. The line is at s = 0; slots are behind it, 8 m apart, alternating sides.
  const grid = slot => ({ ...place(-14 - slot * 8, slot % 2 ? 3 : -3), s: -14 - slot * 8, d: slot % 2 ? 3 : -3 });
  return { points, N, DS, LEN, HALF, KERB, WALL, SECTORS, at, height, locate, place, grid };
}
