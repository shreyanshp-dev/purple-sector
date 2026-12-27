// Drives one AI driver alone for two laps, off the main thread, and reports the flying lap.
import { createTrack } from './track.js';
import { createRace, HZ } from './race.js';
const track = createTrack();
onmessage = ({ data: { id, skills, seed } }) => {
  let out = null;
  try {
    const race = createRace({ track, mode: 'trial', rolling: true, entries: [{ name: 'Test', code: 'TST', skills, seed }], onEvent: (k, e) => { if (k === 'lap' && e.lap === 2) out = e; } });
    for (let i = 0; i < HZ * 400 && !out; i++) race.step(null, null);
  } catch (e) { postMessage({ id, error: String(e) }); return; }
  postMessage({ id, t: out && out.t, clean: out && out.clean });
};
