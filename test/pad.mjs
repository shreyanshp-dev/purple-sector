import assert from 'node:assert'; import { pickPad, readPad, createPadButtons } from '../src/pad.js';
const mk = (axis = 0, down = {}, o = {}) => ({ connected: true, index: 0, mapping: 'standard', axes: [axis, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ value: down[i] || 0, pressed: (down[i] || 0) > .5 })), ...o });
assert.deepEqual(readPad(null), { steer: 0, throttle: 0, brake: 0 }); assert.equal(pickPad([null, null]), null); assert.equal(pickPad(undefined), null);
assert.equal(readPad(mk(.05)).steer, 0); assert.equal(readPad(mk(1)).steer, 1); assert.equal(readPad(mk(-1)).steer, -1); assert(readPad(mk(.5)).steer < .4 && readPad(mk(.5)).steer > .2);
let last = -2; for (let a = -1; a <= 1; a += .05) { const s = readPad(mk(a)).steer; assert(s >= last); last = s; }                      // never jumps back
assert.equal(readPad(mk(0, { 7: .5 })).throttle, .5); assert.equal(readPad(mk(0, { 6: 1 })).brake, 1); assert.equal(readPad(mk(0, { 14: 1 })).steer, -1); assert.equal(readPad(mk(0, { 7: .02 })).throttle, 0);
const wheel = mk(0, {}, { mapping: '', index: 1, axes: [], buttons: [] }); assert.equal(pickPad([wheel, mk()]).index, 0); assert.equal(pickPad([wheel]).index, 1); assert.deepEqual(readPad(wheel), { steer: 0, throttle: 0, brake: 0 });
const press = createPadButtons(); assert.deepEqual(press(mk(0, { 9: 1 })), []); assert.deepEqual(press(mk()), []); assert.deepEqual(press(mk(0, { 9: 1 })), ['pause']); assert.deepEqual(press(mk(0, { 9: 1 })), []); assert.deepEqual(press(null), []);
console.log('pad ok');
