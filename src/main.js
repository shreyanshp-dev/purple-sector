// Joins everything together: settings, input, cameras, the race loop and rendering.
import { createPace } from './pace.js';
import { pickPad, readPad, createPadButtons } from './pad.js';
import * as THREE from 'three';
import { createTrack } from './track.js';
import { createRace, H } from './race.js';
import { SPEC } from './physics.js';
import { PRESETS } from './ai.js';
import { createWorld } from './world.js';
import { createPost } from './post.js';
import { createCarModel, LIVERIES } from './carmodel.js';
import { createUI, fmt } from './ui.js';
import { createAudio } from './audio.js';

const $ = id => document.getElementById(id), clamp = (v, a, b) => Math.max(a, Math.min(b, v)), wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const fail = (msg, e) => { $('load').hidden = false; $('loadText').textContent = msg; if (e) throw e; };

/* ---------- Saved settings ---------- */
const KEY = 'purple-sector-2', FIELD = [['Vale', 'VAL', 'elite'], ['Okoro', 'OKO', 'elite'], ['Lindqvist', 'LIN', 'elite'], ['Tanaka', 'TAN', 'elite'], ['Marchetti', 'MAR', 'pro'], ['Duarte', 'DUA', 'pro'], ['Kowal', 'KOW', 'pro'], ['Ferrand', 'FER', 'pro'], ['Haddad', 'HAD', 'pro']];
const set = { rivals: 5, laps: 3, grid: 'mid', assists: 'full', quality: 'medium', cam: 'pod', livery: 0, sound: true, ghost: true, radar: 'on', best: null, bestSecs: [null, null, null], drivers: null };
let saved = false;
try { const v = localStorage.getItem(KEY); saved = !!v; Object.assign(set, JSON.parse(v || '{}')); } catch (e) { /* storage unavailable */ }
if (!LIVERIES[set.livery]) set.livery = 0;
if (!set.drivers) set.drivers = FIELD.map(([name, code, p], i) => ({ name, code, seed: i + 11, livery: (i + 1) % LIVERIES.length, skills: { ...PRESETS[p].skills } }));
const store = () => { try { localStorage.setItem(KEY, JSON.stringify(set)); } catch (e) { /* storage unavailable */ } };
const TOUCH = matchMedia('(pointer: coarse)').matches; if (TOUCH) { document.body.classList.add('touch'); if (!saved) set.quality = 'low'; }
const ASSISTS = { full: { tc: 1, abs: 1, stability: 1, steer: 1 }, some: { tc: .6, abs: .7, stability: .4, steer: .4 }, off: { tc: 0, abs: 0, stability: 0, steer: 0 } };

/* ---------- Scene ---------- */
// Sun glints on mirrors and clearcoat can exceed what the picture format holds, which shows as black specks
THREE.ShaderChunk.opaque_fragment += '\ngl_FragColor.rgb = min( gl_FragColor.rgb, vec3( 60.0 ) );\n';
const track = createTrack(), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(60, 1, .12, 6000);
let renderer; try { renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: false, powerPreference: 'high-performance' }); } catch (e) { fail('This browser has 3D graphics (WebGL) turned off, so the game cannot run here.', e); }
$('view').addEventListener('webglcontextlost', e => { e.preventDefault(); fail('The graphics stopped working, usually because the device ran out of memory. Reload the page, and try Low graphics.'); });
let world, post; const models = [];
await new Promise(r => setTimeout(r, 30));
try { world = await createWorld({ scene, renderer, track, quality: set.quality }); post = await createPost({ renderer, scene, camera, world, quality: set.quality }); } catch (e) { fail('The game could not start. Reload the page to try again.', e); }
const ghost = createCarModel({ envMap: world.envMap, livery: LIVERIES[0], quality: 'medium' }); ghost.setGhost(true); ghost.group.visible = false; ghost.group.rotation.order = 'YXZ'; scene.add(ghost.group);
let eff = set.quality;                             // graphics level in use; can be lighter than the one picked
const rivalQ = () => eff === 'low' ? 'low' : 'medium', carQ = r => r.player ? eff : rivalQ();   // rivals use a lighter model
function model(i) { while (models.length <= i) { const m = createCarModel({ envMap: world.envMap, livery: LIVERIES[0], quality: rivalQ() }); m.group.rotation.order = 'YXZ'; scene.add(m.group); models.push(m); } return models[i]; }

/* ---------- Modes ---------- */
let race, mode = 'menu', kind = 'race', acc = 0, view = set.cam, fillResults = null, overT = 0;
const audio = createAudio(); if (!set.sound) audio.toggle();
const SPARE = LIVERIES.findIndex((_, i) => !set.drivers.some(d => d.livery === i));   // for a rival whose colours you picked
const rivals = n => set.drivers.slice(0, n).map(d => ({ name: d.name, code: d.code, seed: d.seed, skills: d.skills, livery: LIVERIES[d.livery === set.livery ? SPARE : d.livery], src: d }));
const player = () => ({ name: 'You', code: 'YOU', player: true, livery: LIVERIES[set.livery] });
function onEvent(k, e) {
  if (mode === 'menu') return;
  const mine = e.run === race.me;
  if (k === 'light') { ui.lights(e.n, true); world.setLights(e.n); audio.beep(520, .16); }
  else if (k === 'go') { ui.lights(0, false); world.setLights(0); audio.beep(980, .4); ui.toast('Go!'); }
  else if (k === 'sector' && mine) { const b = kind === 'trial' ? set.bestSecs[e.i] : null, clean = e.run.valid, p = kind === 'trial' ? clean && (b == null || e.dur < b) : e.fastest; ui.sector(e.i, e.dur, p ? 'p' : clean && kind === 'trial' && set.best?.secs && e.dur <= set.best.secs[e.i] ? 'g' : 'y'); if (kind === 'trial' && p) { set.bestSecs[e.i] = e.dur; store(); } }
  else if (k === 'lap' && mine) {
    if (kind === 'trial') {
      if (!e.clean) ui.toast(fmt(e.t) + ' (not counted)', 'r');
      else if (!set.best || e.t < set.best.t) { const first = !set.best; set.best = race.ghost = { t: e.t, rec: e.rec, marks: e.marks, secs: e.secs }; store(); ui.toast((first ? 'First lap set: ' : 'New best: ') + fmt(e.t), 'p'); }
      else ui.toast(fmt(e.t) + '  (+' + (e.t - set.best.t).toFixed(3) + ')');
    } else if (e.lap === race.laps - 1) ui.toast('Last lap'); else if (e.lap < race.laps) ui.toast(fmt(e.t), race.bestLap?.t === e.t ? 'p' : '');
  }
  else if (k === 'limits' && mine) ui.toast(e.deleted ? 'Track limits: this lap won\'t count' : `Track limits: warning ${e.count} of 3`, 'r');
  else if (k === 'penalty' && mine) ui.toast('Track limits: 5 second penalty', 'r');
  else if (k === 'finish' && mine) { overT = 3.5; ui.toast(race.me.pos === 1 ? 'You won!' : 'Finished P' + race.me.pos, 'p'); }
}
function build(m) {
  let entries;
  if (m === 'trial') entries = [player()];
  else { entries = rivals(m === 'menu' ? 6 : set.rivals); if (m === 'race') entries.splice(set.grid === 'pole' ? 0 : set.grid === 'mid' ? Math.ceil(entries.length / 2) : entries.length, 0, player()); }
  race = createRace({ track, mode: m === 'trial' ? 'trial' : 'race', entries, laps: m === 'menu' ? 999 : set.laps, best: m === 'trial' ? set.best : null, rolling: m === 'menu', onEvent });
  model(race.runs.length - 1); race.runs.forEach((r, i) => { const j = models.findIndex((m, k) => k >= i && m.livery === r.livery); if (j > i) [models[i], models[j]] = [models[j], models[i]]; });   // reuse cars already in the right colours
  acc = 0; race.runs.forEach((r, i) => { const v = model(i); v.setQuality(carQ(r)); v.setLivery(r.livery); v.group.visible = true; }); models.forEach((v, i) => { if (i >= race.runs.length) v.group.visible = false; });
}
function start(m) { if (m) kind = m; mode = 'play'; overT = 0; fillResults = null; build(kind); view = set.cam; for (const k in inp) inp[k] = 0; ui.hide(); ui.begin(race); $('hud').hidden = false; world.setLights(0); audio.init(); snap = true; }
function attract() { mode = 'menu'; fillResults = null; build('menu'); $('hud').hidden = true; $('toast').hidden = true; world.setLights(0); snap = true; ui.home(); }
const act = {
  start, quit: attract, recover() { race.recover(); snap = true; act.resume(); }, camera: nextCam, resume() { mode = 'play'; ui.hide(); document.activeElement?.blur(); },
  skills() { race.runs.forEach(r => { if (r.src && r.driver) Object.assign(r.driver.skills, r.src.skills); }); },
  changed(k) { if (k === 'quality') { pacer = createPace(fullPx(), tiersLeft()); px = pacer.px; was = 0; applyQuality(set.quality); size(); } if (k === 'cam') view = set.cam; }
};
function applyQuality(q) { eff = q; world.setQuality(q); post.setQuality(q); race.runs.forEach((r, i) => models[i].setQuality(carQ(r))); }
const ui = createUI({ set, store, liveries: LIVERIES, track, act });
function pause() { if (mode !== 'play') return; mode = 'paused'; for (const k in inp) inp[k] = 0; ui.paused(); }

/* ---------- Input ---------- */
const inp = { l: 0, r: 0, g: 0, b: 0, a: 0 }, MAP = { ArrowUp: 'g', KeyW: 'g', ArrowDown: 'b', KeyS: 'b', ArrowLeft: 'l', KeyA: 'l', ArrowRight: 'r', KeyD: 'r' };
const padPress = createPadButtons(); let pad = null, buzzT = 0;
function human() { const p = readPad(pad); return { steer: clamp(inp.r - inp.l + inp.a + p.steer, -1, 1), throttle: Math.max(inp.g, p.throttle), brake: Math.max(inp.b, p.brake) }; }
function pads(dt) {                        // once a frame: read the controller, its buttons, and shake it on kerbs, grass and hits
  pad = pickPad(navigator.getGamepads?.());
  for (const a of padPress(pad)) {
    if (a === 'pause') mode === 'paused' ? act.resume() : pause();
    else if (mode === 'play') { if (a === 'camera') nextCam(); else if (a === 'recover') { race.recover(); snap = true; } else if (a === 'restart') start(null); }
    else if (a === 'ok') document.querySelector('#menu .main')?.click();
  }
  const c = mode === 'play' && race.me?.car; if (!pad || !c || (buzzT -= dt) > 0) return;
  const v = Math.min(1, Math.abs(c.speed) / 40), big = Math.max(c.hit > .15 ? c.hit : 0, c.offTrack ? .3 * v : 0), small = c.onKerb ? .45 * v : 0; if (big + small < .05) return;
  buzzT = .09; try { pad.vibrationActuator?.playEffect?.('dual-rumble', { duration: 110, strongMagnitude: Math.min(1, big), weakMagnitude: Math.min(1, small + big * .5) })?.catch?.(() => {}); } catch (e) { /* no rumble */ }
}
function nextCam() { const k = Object.keys(CAMS); view = set.cam = k[(k.indexOf(view) + 1) % 4]; store(); snap = true; ui.toast(CAMS[view]); document.activeElement?.blur(); }
const CAMS = { pod: 'TV pod camera', nose: 'Nose camera', chase: 'Chase camera', tv: 'Trackside camera' };
addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (MAP[e.code] && mode === 'play') { inp[MAP[e.code]] = 1; e.preventDefault(); return; }
  if (e.repeat || mode === 'menu' || mode === 'results') return;
  if (e.code === 'Escape' || e.code === 'KeyP') mode === 'paused' ? act.resume() : pause();
  else if (mode !== 'play') return;
  else if (e.code === 'KeyR') start(null); else if (e.code === 'Backspace') { e.preventDefault(); race.recover(); snap = true; }
  else if (e.code === 'KeyC') nextCam();
  else if (e.code === 'KeyG') { set.ghost = !set.ghost; store(); ui.toast(set.ghost ? 'Ghost on' : 'Ghost off'); }
  else if (e.code === 'KeyV') { set.radar = set.radar === 'on' ? 'off' : 'on'; store(); ui.toast(set.radar === 'on' ? 'Car radar on' : 'Car radar off'); }
  else if (e.code === 'KeyM') { set.sound = audio.toggle(); store(); ui.toast(set.sound ? 'Sound on' : 'Sound off'); }
});
addEventListener('keyup', e => { if (MAP[e.code]) inp[MAP[e.code]] = 0; });
addEventListener('blur', () => { for (const k in inp) inp[k] = 0; }); document.addEventListener('visibilitychange', () => document.hidden && pause());
$('pauseBtn').onclick = pause; $('camBtn').onclick = nextCam;
/* Touch: slide a thumb on the pad to steer; slide between the pedals without lifting */
const touchOn = () => { $('touch').hidden = false; document.body.classList.add('touch'); };
if (TOUCH) touchOn(); else addEventListener('pointerdown', e => { if (e.pointerType === 'touch') touchOn(); });
{
  const grab = (el, i) => { try { el.setPointerCapture(i); } catch (e) { /* the finger already lifted */ } };
  const pad = $('steer'), knob = $('knob'); let id = null;
  const put = v => { inp.a = Math.abs(v) < .06 ? 0 : v; knob.style.transform = `translate(calc(-50% + ${v * (pad.clientWidth / 2 - 34)}px), -50%)`; };
  const move = e => { if (e.pointerId !== id) return; const r = pad.getBoundingClientRect(); put(clamp((e.clientX - r.left - r.width / 2) / (r.width / 2 - 30), -1, 1)); };
  const end = e => { if (e.pointerId === id) { id = null; put(0); } };
  pad.onpointerdown = e => { e.preventDefault(); id = e.pointerId; grab(pad, id); move(e); }; pad.onpointermove = move; pad.onpointerup = pad.onpointercancel = pad.onlostpointercapture = end;
  const pedals = [['tb', 'b'], ['tg', 'g']], held = new Map();
  const press = () => { for (const [i, k] of pedals) { const on = [...held.values()].includes(k); inp[k] = on ? 1 : 0; $(i).classList.toggle('on', on); } };
  const which = e => { for (const [i, k] of pedals) { const r = $(i).getBoundingClientRect(); if (e.clientX > r.left - 14 && e.clientX < r.right + 14 && e.clientY > r.top - 30 && e.clientY < r.bottom + 30) return k; } return null; };
  for (const [i] of pedals) { const p = $(i); p.onpointerdown = e => { e.preventDefault(); grab(p, e.pointerId); held.set(e.pointerId, which(e)); press(); }; p.onpointermove = e => { if (held.has(e.pointerId)) { held.set(e.pointerId, which(e)); press(); } }; p.onpointerup = p.onpointercancel = p.onlostpointercapture = e => { if (held.delete(e.pointerId)) press(); }; }
  $('touch').oncontextmenu = e => e.preventDefault();
}

/* ---------- Cameras ---------- */
let snap = true, sx = 0, sy = 0, heading = 0, zoom = 40, clock = 0; const eye = new THREE.Vector3(), aim = new THREE.Vector3(), look = new THREE.Vector3(), up = new THREE.Vector3(), side = new THREE.Vector3();
const POSTS = []; for (let s = 60, i = 0; s < track.LEN; s += 230, i++) { const p = track.place(s, i ? (i % 2 ? 1 : -1) * 17.5 : -12); POSTS.push({ s, x: p.x, y: p.y + 3.2, z: p.z }); }
function aimCamera(c, m, dt) {
  const v = Math.min(1.1, Math.abs(c.speed) / 90), k = snap ? 1 : 1 - Math.exp(-6 * dt); sx += ((calm ? 0 : clamp(c.gLat / 5, -1, 1)) - sx) * k; sy += ((calm ? 0 : clamp(c.gLong / 5, -1, 1)) - sy) * k; heading += wrap(c.h - heading) * k; clock += dt;
  const w = mode === 'menu' ? 'tv' : view; m.group.updateMatrixWorld(true); up.set(0, 1, 0); let fov = 58 + v * v * 9;
  if (w === 'tv') {
    let best = POSTS[0], bd = 1e9; for (const p of POSTS) { let d = (p.s - c.s) / track.LEN; d = (d - Math.round(d)) * track.LEN; const e = Math.abs(d - 40); if (e < bd) { bd = e; best = p; } }
    eye.set(best.x, best.y, best.z); aim.set(c.x, c.y + .6, c.z); if (aimCamera.p !== best) { aimCamera.p = best; snap = true; }
    if (snap) look.copy(aim); else look.lerp(aim, 1 - Math.exp(-14 * dt)); fov = clamp(2 * Math.atan(5.5 / eye.distanceTo(aim)) * 57.3, 9, 58); zoom = snap ? fov : zoom + (fov - zoom) * (1 - Math.exp(-4 * dt)); fov = zoom;
  } else if (w === 'chase') {
    const f = 6.6 + v * 1.1; eye.set(c.x - Math.sin(heading) * f, 0, c.z - Math.cos(heading) * f); eye.y = Math.max(track.height(eye.x, eye.z), c.y) + 2.05; look.set(c.x + Math.sin(heading) * 7, c.y + .8, c.z + Math.cos(heading) * 7);
  } else {
    const mt = m.mounts[w]; mt.getWorldPosition(eye); mt.getWorldDirection(look).multiplyScalar(-12).add(eye); side.set(1, 0, 0).applyQuaternion(m.group.quaternion); look.addScaledVector(side, sx * .15); fov = (mt.userData.fov || 58) + (calm ? 0 : v * v * 7); up.applyQuaternion(m.group.quaternion);
    const b = calm ? 0 : .0022 * v * v + (c.onKerb ? .008 : 0) + (c.offTrack ? .012 * Math.min(1, v * 5) : 0) + (c.hit || 0) * .04; eye.y += Math.sin(clock * 91) * b; eye.x += Math.sin(clock * 73 + 1) * b * .6; look.y += -sy * .12 + Math.sin(clock * 67) * b * 2;
  }
  camera.up.copy(up); camera.position.copy(eye); camera.lookAt(look); if (w === 'pod' || w === 'nose') camera.rotateZ(sx * .025);
  if (innerWidth < innerHeight && w !== 'tv') fov += 16; camera.fov = fov; camera.updateProjectionMatrix(); const cut = snap; snap = false; return { ...b0(c, w), cut };
}
const b0 = (c, w) => ({ speed: w === 'tv' ? 0 : Math.abs(c.speed), shake: calm ? 0 : c.hit || 0, onboard: w === 'pod' || w === 'nose' });

/* ---------- Loop ---------- */
const TIERS = ['high', 'medium', 'low'], tiersLeft = () => 2 - Math.max(0, TIERS.indexOf(set.quality)), fullPx = () => Math.min(devicePixelRatio || 1, 1.5);
let pacer = createPace(fullPx(), tiersLeft()), px = pacer.px, was = 0;
function size() { renderer.setPixelRatio(px); renderer.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); post.setSize(innerWidth, innerHeight, px); }
addEventListener('resize', size);
function pace(d) {                         // slow frames: less sharp first, then lighter graphics than the ones picked (the saved choice stays)
  if (document.hidden) return; const p = pacer.frame(d); if (!p) return;
  if (p.drop !== was) { was = p.drop; applyQuality(TIERS[Math.max(0, TIERS.indexOf(set.quality)) + p.drop]); if (mode === 'play') ui.toast('Lighter graphics to keep it smooth'); }
  px = p.px; size();
}
function pose(m, c, ahead) { m.group.position.set(c.x + (c.vx || 0) * ahead, c.y, c.z + (c.vz || 0) * ahead); m.group.rotation.set(c.pitch || 0, c.h, c.roll || 0); }
function advance(dt) { acc += Math.min(dt, .1); const h = human(), o = { assists: ASSISTS[set.assists], gripScale: 1, powerScale: 1 }; while (acc >= H) { race.step(h, o); acc -= H; } }
function draw(dt) {
  const active = mode !== 'paused', lead = race.me ? race.me : race.order[Math.min(1, race.order.length - 1)], i = race.runs.indexOf(lead);
  race.runs.forEach((r, j) => { pose(models[j], r.car, active ? acc : 0); models[j].update(r.car, active ? dt : 0); });
  const g = kind === 'trial' && mode !== 'menu' && set.ghost ? race.ghostPose() : null, far = g && Math.hypot(g.x - camera.position.x, g.z - camera.position.z) > 3.4; ghost.group.visible = !!far;
  if (g) { pose(ghost, g, 0); ghost.update({ ...GHOST, ...g, rpm: 9000 }, dt); }
  const c = lead.car, fx = aimCamera(c, models[i], dt); world.update(dt, camera, { x: c.x, y: c.y, z: c.z, h: c.h, speed: c.speed });
  if (mode !== 'menu') ui.hud(race, dt, SPEC, g);
  audio.update(c, race.cars.filter(x => x !== c), { x: camera.position.x, z: camera.position.z, h: heading }, mode === 'play'); if (fx.cut) post.cut();
  carList.length = 0; carList.push(spot(c)); for (const r of race.runs) if (r.car !== c && carList.length < 12) carList.push(spot(r.car)); post.render(dt, { ...fx, cars: carList });
}
const carList = [], spot = c => ({ x: c.x + (c.vx || 0) * (mode === 'paused' ? 0 : acc), y: c.y, z: c.z + (c.vz || 0) * (mode === 'paused' ? 0 : acc), h: c.h });
const GHOST = { throttle: 0, brake: 0, gear: 5, steer: 0, wheelRot: [0, 0, 0, 0], slip: [0, 0, 0, 0], susp: [0, 0, 0, 0], tyreTemp: [90, 90, 90, 90], yawRate: 0, gLat: 0, gLong: 0 };
let prev = performance.now();
function frame(t) {
  const dt = clamp((t - prev) / 1000, 0, .1); pace((t - prev) / 1000); prev = t; pads(dt);
  if (mode !== 'paused') advance(dt);
  if (overT > 0 && mode === 'play' && (overT -= dt) <= 0) { mode = 'results'; $('hud').hidden = true; fillResults = ui.results(race); }
  if (mode === 'results' && fillResults && race.tickN % 60 < 4) fillResults();
  draw(dt); requestAnimationFrame(frame);
}
size(); mode = 'paused'; build('race'); ui.begin(race); draw(1 / 60);   // draw one race frame behind the loading screen, so the first start does not freeze
attract(); $('load').hidden = true; requestAnimationFrame(frame);
window.PS = { get race() { return race; }, get mode() { return mode; }, set, start, attract, draw, camera, renderer, models, world, post, inp, advance, pads, pace, get eff() { return eff; }, get px() { return px; }, view: v => { view = v; snap = true; } };   // for testing
