// Engine, tyres, wind and impacts, all synthesised.
export function createAudio() {
  const LOUD = 1.15; let A, master, voices = [], noise = {}, on = true, gear = 0, cut = 0;
  const wave = () => { const n = 24, re = new Float32Array(n), im = new Float32Array(n), a = [0, .35, .22, 1, .18, .3, .62, .12, .2, .4, .1, .12, .26, .06, .08, .17]; for (let i = 1; i < n; i++) im[i] = a[i] ?? .9 / i; return A.createPeriodicWave(re, im); };
  function init() {
    if (A) { A.resume(); return; }
    try {
      A = new (window.AudioContext || window.webkitAudioContext)(); master = A.createGain(); master.gain.value = on ? LOUD : 0;
      const comp = A.createDynamicsCompressor(); master.connect(comp).connect(A.destination);
      const buf = A.createBuffer(1, A.sampleRate * 2, A.sampleRate), d = buf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      const w = wave();
      for (let i = 0; i < 4; i++) {
        const o = A.createOscillator(), o2 = A.createOscillator(), g = A.createGain(), f = A.createBiquadFilter(), p = A.createStereoPanner(), sh = A.createWaveShaper(), t = A.createOscillator(), tg = A.createGain();
        const c = new Float32Array(257); for (let k = 0; k < 257; k++) { const x = k / 128 - 1; c[k] = Math.tanh(x * 2.6); } sh.curve = c;
        o.setPeriodicWave(w); o2.setPeriodicWave(w); o2.detune.value = 9; f.type = 'lowpass'; f.Q.value = .8; t.type = 'sine'; tg.gain.value = 0; g.gain.value = 0;
        o.connect(sh); o2.connect(sh); sh.connect(f).connect(g).connect(p).connect(master); t.connect(tg).connect(g); o.start(); o2.start(); t.start();
        voices.push({ o, o2, g, f, p, t, tg });
      }
      for (const [k, type, freq, q] of [['wind', 'lowpass', 700, .3], ['squeal', 'bandpass', 950, 5], ['rough', 'lowpass', 260, 1], ['hit', 'lowpass', 420, .7], ['shift', 'bandpass', 1300, .8]]) {
        const s = A.createBufferSource(), f = A.createBiquadFilter(), g = A.createGain(); s.buffer = buf; s.loop = true; f.type = type; f.frequency.value = freq; f.Q.value = q; g.gain.value = 0; s.connect(f).connect(g).connect(master); s.start(0, Math.random()); noise[k] = { f, g };
      }
    } catch (e) { A = null; }
  }
  const set = (p, v, k = .02) => p.setTargetAtTime(v, A.currentTime, k);
  function voice(v, rpm, thr, vol, pan, dop) {
    const f = rpm / 120 * dop; set(v.o.frequency, f); set(v.o2.frequency, f * 1.004); set(v.f.frequency, 420 + rpm * .16 + thr * 3600, .04);
    set(v.g.gain, vol * (.3 + .7 * thr), .03); set(v.p.pan, pan, .05); set(v.t.frequency, 1500 + rpm * .42); set(v.tg.gain, .035 * thr);
  }
  // me: player's car; others: rival cars; cam: {x, z, h, onboard}
  function update(me, others, cam, active) {
    if (!A) return; if (active && A.state !== 'running' && A.resume) A.resume();   // phones pause sound when you leave the page
    if (!active) { gear = me.gear; voices.forEach(v => set(v.g.gain, 0, .05)); Object.values(noise).forEach(n => set(n.g.gain, 0, .05)); return; }
    const away = Math.hypot(me.x - cam.x, me.z - cam.z) > 14, ox = away ? 0 : me.vx, oz = away ? 0 : me.vz;   // trackside camera: the listener stands still
    const hear = c => { const dx = c.x - cam.x, dz = c.z - cam.z, d = Math.hypot(dx, dz) || 1, vr = (c.vx - ox) * dx / d + (c.vz - oz) * dz / d; return { c, d, pan: Math.max(-.9, Math.min(.9, (dx * -Math.cos(cam.h) + dz * Math.sin(cam.h)) / d)), dop: 340 / (340 + Math.max(-120, Math.min(120, vr))) }; };
    const now = A.currentTime; if (me.gear !== gear) {                                       // the crack of a gear change
      const upshift = me.gear > gear && gear > 0; gear = me.gear; if (gear > 0) { const g = noise.shift.g.gain, k = (upshift ? .5 : .28) * (away ? .3 : 1); g.cancelScheduledValues(now); g.setTargetAtTime(k, now, .003); g.setTargetAtTime(0, now + .02, .025); if (upshift) cut = now + .045; } }
    const mine = hear(me), thr = now < cut ? 0 : me.throttle; voice(voices[0], me.rpm || 4000, thr, away ? .2 / (1 + mine.d * .035) : .16, away ? mine.pan : 0, away ? mine.dop : 1);
    const near = others.map(hear).sort((a, b) => a.d - b.d).slice(0, 3);
    for (let i = 0; i < 3; i++) { const n = near[i], v = voices[i + 1]; if (!n || n.d > 160) set(v.g.gain, 0, .1); else voice(v, n.c.rpm || 4000, n.c.throttle, .11 / (1 + n.d * .08), n.pan, n.dop); }
    const v = Math.abs(me.speed), sl = Math.max(...me.slip); set(noise.wind.g.gain, (away ? .2 : 1) * Math.min(.12, v * v * .0000165)); set(noise.wind.f.frequency, 350 + v * 11);
    set(noise.squeal.g.gain, me.offTrack ? 0 : Math.max(0, Math.min(1, sl - .95)) * .16 * Math.min(1, v / 12)); set(noise.rough.g.gain, (me.onKerb ? 1.1 : me.offTrack ? .9 : 0) * (away ? .25 : 1) * Math.min(1, v / 15)); set(noise.hit.g.gain, Math.min(1, me.hit || 0) * 2.6 * (away ? .4 : 1), .01);
  }
  function beep(f, len) { if (!A) return; const o = A.createOscillator(), g = A.createGain(); o.frequency.value = f; g.gain.value = .12; g.gain.setTargetAtTime(0, A.currentTime + len, .03); o.connect(g).connect(master); o.start(); o.stop(A.currentTime + len + .3); }
  return { init, update, beep, get on() { return on; }, toggle() { on = !on; if (A) set(master.gain, on ? LOUD : 0); return on; } };
}
