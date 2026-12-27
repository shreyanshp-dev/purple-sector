// Menus, Skill Lab and on-screen race readouts.
import { SKILLS, PRESETS } from './ai.js';
import { nearby, RANGE } from './radar.js';
const $ = id => document.getElementById(id);
export const fmt = t => { if (t == null) return '-'; const ms = Math.round(t * 1000); return Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0') + '.' + String(ms % 1000).padStart(3, '0'); };
const el = (tag, props = {}, ...kids) => { const e = document.createElement(tag); for (const k in props) { if (k.startsWith('aria') || k === 'for') e.setAttribute(k.replace(/[A-Z]/g, c => '-' + c.toLowerCase()), props[k]); else e[k] = props[k]; } e.append(...kids.filter(k => k != null)); return e; };
const seg = (opts, val, pick) => { const b = el('div', { className: 'seg' }); opts.forEach(([v, l]) => b.append(el('button', { textContent: l, 'aria-pressed': v === val, onclick: e => { [...b.children].forEach(x => x.setAttribute('aria-pressed', x === e.currentTarget)); pick(v); } }))); return b; };

export function createUI({ set, store, liveries, track, act }) {
  const menu = $('menu'); let worker = null, job = 0; const waiting = new Map();
  const show = (wide, ...kids) => { menu.className = wide ? 'wide' : ''; menu.replaceChildren(...kids); menu.hidden = false; menu.scrollTop = 0; };
  const choose = (label, key, opts) => { const s = el('select', { id: 'set-' + key, onchange: e => { const v = e.target.value; set[key] = isNaN(v) ? v : +v; store(); act.changed(key); } }); opts.forEach(([v, l]) => s.append(el('option', { value: v, textContent: l, selected: v === set[key] }))); return el('label', {}, label, s); };
  const presetOf = sk => { for (const k in PRESETS) if (SKILLS.every(s => PRESETS[k].skills[s.key] === sk[s.key])) return PRESETS[k].label; return 'Custom'; };

  function home() {
    const sw = el('div', { className: 'swatches' });
    liveries.forEach((l, i) => sw.append(el('button', { title: l.name, ariaLabel: l.name, 'aria-label': l.name, 'aria-pressed': i === set.livery, onclick: () => { set.livery = i; store(); act.changed('livery'); [...sw.children].forEach((b, j) => b.setAttribute('aria-pressed', j === i)); } })));
    [...sw.children].forEach((b, i) => { b.setAttribute('aria-label', liveries[i].name); b.style.background = `linear-gradient(120deg,${liveries[i].base} 62%,${liveries[i].accent} 62%)`; });
    show(false, el('h1', { textContent: 'Purple Sector' }), el('p', { textContent: 'Race the field, or go alone against the ghost of your best lap.' }), el('p', { className: 'turn', textContent: 'Turn your phone sideways for the best view.' }),
      el('button', { className: 'main', id: 'goRace', textContent: 'Race the AI', onclick: () => act.start('race') }),
      el('button', { className: 'alt', id: 'goTrial', textContent: 'Time trial' + (set.best ? ' (best ' + fmt(set.best.t) + ')' : ''), onclick: () => act.start('trial') }),
      el('button', { className: 'alt', id: 'goLab', textContent: 'Skill Lab: tune the AI drivers', onclick: () => lab(home) }),
      el('h2', { textContent: 'Race setup' }), el('div', { className: 'fields' },
        choose('Rivals', 'rivals', [1, 3, 5, 7, 9].map(n => [n, String(n)])), choose('Laps', 'laps', [1, 3, 5, 10].map(n => [n, String(n)])),
        choose('Start from', 'grid', [['back', 'Back of the grid'], ['mid', 'Middle'], ['pole', 'Pole']]), choose('Driving help', 'assists', [['full', 'Full'], ['some', 'Some'], ['off', 'Off (real)']]),
        choose('Graphics', 'quality', [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']]), choose('Camera', 'cam', [['pod', 'TV pod'], ['nose', 'Nose'], ['chase', 'Chase'], ['tv', 'Trackside']]), choose('Car radar', 'radar', [['on', 'On'], ['off', 'Off']])),
      el('h2', { textContent: 'Your car' }), sw, el('h2', { textContent: 'Controls' }), keys());
  }
  const touch = () => document.body.classList.contains('touch');
  const keys = () => { const d = el('dl'); (touch() ? [['Steer', 'Slide your left thumb on the pad'], ['Go, Brake', 'Hold with your right thumb'], ['Camera', 'Change the view'], ['Pause', 'Restart, or put the car back on track']] : [['W / Up', 'Throttle'], ['S / Down', 'Brake, then reverse'], ['A D / Left Right', 'Steer'], ['C', 'Change camera'], ['R', 'Restart'], ['Backspace', 'Put car back on track'], ['V', 'Car radar on or off'], ['G', 'Ghost on or off'], ['M', 'Sound on or off'], ['Esc', 'Pause']]).forEach(([a, b]) => d.append(el('dt', { textContent: a }), el('dd', { textContent: b }))); return d; };

  function paused() { show(false, el('h1', { textContent: 'Paused' }), el('button', { className: 'main', textContent: 'Resume', onclick: act.resume }), el('button', { className: 'alt', textContent: 'Put car back on track', onclick: act.recover }), el('button', { className: 'alt', textContent: 'Restart', onclick: () => act.start(null) }), el('button', { className: 'alt', textContent: 'Skill Lab', onclick: () => lab(paused) }), el('button', { className: 'alt', textContent: 'Main menu', onclick: act.quit }), el('h2', { textContent: 'Controls' }), keys()); }

  function results(race) {
    const me = race.me, body = el('tbody');
    const title = el('h1'), fill = () => { title.textContent = me.pos === 1 ? 'You won' : 'You finished P' + me.pos; body.replaceChildren(...race.results().map((r, i) => el('tr', { className: r.run === me ? 'me' : '' }, el('td', { textContent: r.pos }), el('td', { textContent: r.run.name }), el('td', { textContent: i === 0 ? fmt(r.run.time) : r.gap != null ? '+' + r.gap.toFixed(3) : r.done ? (race.laps - r.laps) + ' lap down' : 'Still racing' }), el('td', { textContent: fmt(r.run.best) })))); };
    fill(); const th = el('tr'); ['', 'Driver', 'Gap', 'Best lap'].forEach(t => th.append(el('th', { textContent: t })));
    show(false, title, el('p', { textContent: `Started P${me.grid + 1}. ${race.passes} overtake${race.passes === 1 ? '' : 's'}.` + (me.penalty ? ` Includes ${me.penalty} s of penalties.` : '') }),
      el('table', {}, el('thead', {}, th), body), el('button', { className: 'main', textContent: 'Race again', onclick: () => act.start('race') }), el('button', { className: 'alt', textContent: 'Too easy or too hard? Skill Lab', onclick: () => lab(home) }), el('button', { className: 'alt', textContent: 'Main menu', onclick: act.quit }));
    return fill;
  }

  /* ---------- Skill Lab ---------- */
  let who = 0;
  function testLap(skills, seed, done) {
    if (!worker) { worker = new Worker(new URL('./ui-lab-worker.js', import.meta.url), { type: 'module' }); worker.onmessage = e => { waiting.get(e.data.id)?.(e.data); waiting.delete(e.data.id); }; worker.onerror = () => { waiting.forEach(f => f({ error: 'failed' })); waiting.clear(); }; }
    waiting.set(++job, done); worker.postMessage({ id: job, skills: { ...skills }, seed });
  }
  function lab(back) {
    const roster = el('div', { className: 'roster' }), side = el('div');
    const drawRoster = () => roster.replaceChildren(...set.drivers.map((d, i) => { const chip = el('i'); chip.style.background = liveries[d.livery].base; return el('button', { 'aria-pressed': i === who, onclick: () => { who = i; drawRoster(); drawSide(); } }, chip, d.name, el('span', { textContent: presetOf(d.skills) })); }).map((b, i) => { b.setAttribute('aria-pressed', i === who); return b; }));
    const changed = () => { store(); act.skills(); };
    const drawSide = () => {
      const d = set.drivers[who], out = el('p', { role: 'status', textContent: 'Run a test lap to see how fast this driver is.' + (set.best ? ' Your best is ' + fmt(set.best.t) + '.' : '') });
      const presets = el('div', { className: 'seg' }), mark = () => { const p = presetOf(d.skills);[...presets.children].forEach(b => b.setAttribute('aria-pressed', b.textContent === p)); };
      Object.values(PRESETS).forEach(p => presets.append(el('button', { textContent: p.label, onclick: () => { Object.assign(d.skills, p.skills); changed(); drawRoster(); drawSide(); } })));
      const test = el('button', { textContent: 'Test lap', onclick: () => { test.disabled = true; out.textContent = d.name + ' is on a flying lap...'; testLap(d.skills, d.seed, r => { test.disabled = false; if (r.error || r.t == null) { out.textContent = 'The test lap did not finish. Try again.'; return; } const g = set.best ? r.t - set.best.t : null; out.textContent = `${d.name}: ${fmt(r.t)}` + (g == null ? '.' : g < 0 ? `, ${(-g).toFixed(3)} s faster than your best.` : `, ${g.toFixed(3)} s slower than your best.`); }); } });
      side.replaceChildren(el('h2', { textContent: d.name }), presets, el('h2', { textContent: 'Skills' }),
        ...SKILLS.map(s => { const o = el('output', { textContent: d.skills[s.key] }), id = 'sk-' + s.key; return el('div', { className: 'skill' }, el('label', { htmlFor: id }, el('b', { textContent: s.label })), o, el('small', { textContent: s.help }), el('input', { type: 'range', id, min: 0, max: 100, value: d.skills[s.key], oninput: e => { d.skills[s.key] = +e.target.value; o.textContent = e.target.value; mark(); }, onchange: () => { changed(); drawRoster(); } })); }),
        out, el('div', { className: 'seg' }, test, el('button', { textContent: 'Copy these skills to everyone', onclick: () => { set.drivers.forEach(x => Object.assign(x.skills, d.skills)); changed(); drawRoster(); out.textContent = 'All drivers now match ' + d.name + '.'; } })));
      mark();
    };
    drawRoster(); drawSide();
    show(true, el('h1', { textContent: 'Skill Lab' }), el('p', { textContent: 'Change how good each rival is. Changes work straight away, even in the middle of a race.' }), el('div', { className: 'lab' }, roster, side), el('button', { className: 'main', textContent: 'Done', onclick: back }));
  }

  /* ---------- Race readouts ---------- */
  $('revs').innerHTML = '<i></i>'.repeat(15); const revs = [...$('revs').children], lamps = [...$('lights').children], secs = [...$('secs').children];
  const mc = $('map').getContext('2d'), P = track.points, xs = P.map(p => p.x), zs = P.map(p => p.z), x0 = Math.min(...xs), z0 = Math.min(...zs), k = Math.min(316 / (Math.max(...xs) - x0), 216 / (Math.max(...zs) - z0)), mm = (x, z) => [12 + (x - x0) * k, 12 + (z - z0) * k], path = new Path2D();
  P.forEach((p, i) => { const q = mm(p.x, p.z); i ? path.lineTo(...q) : path.moveTo(...q); }); path.closePath();
  const rows = []; let toastT = 0, secState = [], slow = 0;
  const text = (e, t) => { if (e.textContent !== String(t)) e.textContent = t; };
  function toast(t, c = '') { const e = $('toast'); e.textContent = t; e.className = 'h ' + c; e.hidden = false; toastT = 2.6; }
  function begin(race) { seen = 0; $('radar').hidden = true; secState = [['S1', ''], ['S2', ''], ['S3', '']]; $('tower').replaceChildren(); rows.length = 0; if (race.mode === 'race') race.runs.forEach(() => { const li = el('li', {}, el('span'), el('i'), el('span'), el('span')); rows.push(li); $('tower').append(li); }); $('tower').hidden = race.mode !== 'race'; $('toast').hidden = true; lights(0, true); }
  function lights(n, on) { $('lights').hidden = !on; lamps.forEach((l, i) => l.className = i < n ? 'on' : ''); }
  function sector(i, dur, state) { if (i === 0) secState = [['S1', ''], ['S2', ''], ['S3', '']]; secState[i] = [dur.toFixed(3), state]; }
  /* Radar: a circle seen from above, your car in the middle. On for the whole race, brighter when someone is close;
     the rim glows towards anyone near enough to hit. */
  const rc = $('radar').getContext('2d'), RD = 480, RC = RD / 2, RR = RC - 14, RS = RR / 13, TINT = ['255,255,255', '255,206,46', '255,52,64']; let seen = 0;
  const shape = (x, y, turn, col, a) => {
    rc.save(); rc.translate(x, y); rc.rotate(turn); rc.scale(RS, RS); rc.globalAlpha = a;
    rc.fillStyle = '#0d0a10'; for (const [wx, wy, w, h] of [[-.98, -2.15, .34, .78], [.64, -2.15, .34, .78], [-1, 1.4, .42, .8], [.58, 1.4, .42, .8]]) { rc.beginPath(); rc.roundRect(wx, wy, w, h, .1); rc.fill(); }
    rc.fillStyle = col; rc.beginPath(); rc.moveTo(-.16, -2.6); rc.lineTo(.16, -2.6); rc.lineTo(.34, -.8); rc.quadraticCurveTo(.78, -.5, .74, .3); rc.lineTo(.4, 1.7); rc.lineTo(.2, 2.5); rc.lineTo(-.2, 2.5); rc.lineTo(-.4, 1.7); rc.lineTo(-.74, .3); rc.quadraticCurveTo(-.78, -.5, -.34, -.8); rc.closePath(); rc.fill();
    rc.beginPath(); rc.roundRect(-.97, -2.82, 1.94, .4, .12); rc.fill(); rc.beginPath(); rc.roundRect(-.8, 2.35, 1.6, .42, .1); rc.fill();
    rc.fillStyle = 'rgba(13,10,16,.75)'; rc.beginPath(); rc.ellipse(0, -.1, .22, .5, 0, 0, 7); rc.fill(); rc.restore();
  };
  function radar(race, dt) {
    const on = set.radar === 'on' && race.mode === 'race', list = on ? nearby(race.me.car, race.cars) : [];
    seen += ((list.length ? 1 : on ? .6 : 0) - seen) * Math.min(1, dt * 7); $('radar').hidden = seen < .02; if (seen < .02) return;
    $('radar').style.opacity = seen; rc.clearRect(0, 0, RD, RD);
    const disc = rc.createRadialGradient(RC, RC, RR * .2, RC, RC, RR); disc.addColorStop(0, 'rgba(18,13,23,.5)'); disc.addColorStop(1, 'rgba(18,13,23,.8)');
    rc.fillStyle = disc; rc.beginPath(); rc.arc(RC, RC, RR, 0, 7); rc.fill();
    rc.strokeStyle = 'rgba(255,255,255,.14)'; rc.lineWidth = 2; for (const k of [.36, .68]) { rc.beginPath(); rc.arc(RC, RC, RR * k, 0, 7); rc.stroke(); }
    rc.strokeStyle = 'rgba(255,255,255,.55)'; rc.lineWidth = 3; rc.beginPath(); rc.arc(RC, RC, RR, 0, 7); rc.stroke();
    rc.save(); rc.beginPath(); rc.arc(RC, RC, RR - 2, 0, 7); rc.clip();
    for (const n of list) {                                  // glow on the side they are on
      if (!n.level) continue; const x = RC + n.right * RS, y = RC - n.ahead * RS, r = RS * (n.level === 2 ? 5.5 : 4.2), g = rc.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(${TINT[n.level]},.5)`); g.addColorStop(1, `rgba(${TINT[n.level]},0)`); rc.fillStyle = g; rc.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
    for (const n of list) shape(RC + n.right * RS, RC - n.ahead * RS, n.turn, `rgb(${TINT[n.level]})`, n.level ? 1 : Math.max(.45, 1 - n.gap / RANGE));
    shape(RC, RC, 0, '#b45cff', 1); rc.restore();
    rc.lineCap = 'round'; for (const n of list) {
      if (!n.level) continue; const at = Math.atan2(-n.ahead, n.right), w = n.side ? .62 : .34;
      rc.strokeStyle = `rgba(${TINT[n.level]},${n.level === 2 ? 1 : .9})`; rc.lineWidth = n.level === 2 ? 15 : 9; rc.beginPath(); rc.arc(RC, RC, RR, at - w, at + w); rc.stroke();
    }
  }
  function hud(race, dt, spec, ghost) {
    radar(race, dt);
    if (toastT > 0 && (toastT -= dt) <= 0) $('toast').hidden = true;
    const r = race.me, c = r.car; text($('now'), fmt(race.lapTime())); $('now').className = 'now' + (r.valid || r.next === 0 ? '' : ' bad'); text($('speed'), Math.round(Math.abs(c.speed) * 3.6)); text($('gear'), c.gear < 0 ? 'R' : c.gear || 'N');
    const n = Math.round(Math.max(0, (c.rpm / spec.MAX_RPM - .55) / .45) * 15); revs.forEach((e, i) => e.style.background = i < n ? (i < 5 ? '#35d07f' : i < 10 ? '#ff4b55' : '#b45cff') : '');
    $('thr').style.width = c.throttle * 100 + '%'; $('brk').style.width = c.brake * 100 + '%'; $('draft').className = c.draft > .15 ? 'on' : '';
    const d = race.mode === 'trial' ? race.delta() : null; $('delta').hidden = d == null; if (d != null) { text($('delta'), (d < 0 ? '-' : '+') + Math.abs(d).toFixed(2)); $('delta').className = 'h ' + (d < 0 ? 'up' : 'down'); }
    if ((slow -= dt) > 0) return; slow = .1;
    text($('lapNo'), race.mode === 'race' ? `Lap ${Math.min(Math.max(1, r.lap), race.laps)}/${race.laps}` : `Lap ${Math.max(1, r.lap)}`); text($('posNo'), race.mode === 'race' ? 'P' + r.pos : ''); text($('best'), fmt(race.mode === 'trial' ? race.ghost?.t : r.best)); text($('last'), fmt(r.last));
    secs.forEach((e, i) => { text(e, secState[i][0]); e.className = secState[i][1]; });
    if (race.mode === 'race') race.order.forEach((o, i) => { const li = rows[i], f = li.children; li.className = o === r ? 'me' : ''; text(f[0], i + 1); f[1].style.background = o.livery.base; text(f[2], o.code); text(f[3], i === 0 ? 'Leader' : o.gapAt ? '+' + o.gap.toFixed(1) : ''); });
    mc.clearRect(0, 0, 340, 240); mc.lineJoin = 'round'; mc.strokeStyle = 'rgba(29,21,36,.86)'; mc.lineWidth = 14; mc.stroke(path); mc.strokeStyle = '#fff'; mc.lineWidth = 6; mc.stroke(path);
    const dot = (x, z, col, big) => { mc.beginPath(); mc.arc(...mm(x, z), big ? 11 : 8, 0, 7); mc.fillStyle = col; mc.fill(); mc.lineWidth = 3; mc.strokeStyle = big ? '#fff' : '#1d1524'; mc.stroke(); };
    race.runs.forEach(o => o !== r && dot(o.car.x, o.car.z, o.livery.base)); if (ghost) dot(ghost.x, ghost.z, '#b45cff'); dot(c.x, c.z, r.livery.base, true);
  }
  return { home, paused, results, lab, hide: () => { menu.hidden = true; }, begin, lights, sector, hud, toast };
}
