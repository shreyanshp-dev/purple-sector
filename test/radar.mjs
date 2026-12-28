import assert from 'node:assert'; import { nearby } from '../src/radar.js';
for (const h of [0, 1.1, -2.6, 3.1]) {                       // the answer must not depend on which way you face
  const f = [Math.sin(h), Math.cos(h)], r = [-Math.cos(h), Math.sin(h)], me = { x: 50, z: -20, h };
  const at = (a, b) => ({ x: 50 + f[0] * a + r[0] * b, z: -20 + f[1] * a + r[1] * b, h });
  const one = (a, b) => nearby(me, [me, at(a, b)])[0], near = (x, y) => assert(Math.abs(x - y) < 1e-6, x + ' vs ' + y);
  let n = one(10, 0); near(n.ahead, 10); near(n.right, 0); near(n.gap, 4.4); assert.equal(n.level, 1); assert.equal(n.side, 0);
  n = one(0, 3); near(n.right, 3); near(n.gap, 1); assert.equal(n.level, 2); assert.equal(n.side, 1);
  assert.equal(one(6, 3.4).side, 1); assert.equal(one(-6, -3.4).side, -1); assert.equal(one(10, 3).side, 0); assert.equal(one(6, .4).side, 0);
  n = one(-2, -3); assert.equal(n.side, -1); assert.equal(n.level, 2);
  n = one(-14, 1); near(n.ahead, -14); assert.equal(n.level, 0); assert.equal(one(40, 0), undefined);
  assert.equal(nearby(me, [me]).length, 0);
}
console.log('radar ok');
