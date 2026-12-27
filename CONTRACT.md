# Purple Sector: shared contract

Browser racing game, open-wheel, inspired by modern Formula cars. Original names and liveries only: no real F1, team,
sponsor or circuit names or logos. ES modules, no build step. three.js 0.170.0 through the import map
`three` -> https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js and
`three/addons/` -> https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/

## Who owns which files (edit ONLY your own)
- Lead: index.html, src/main.js, src/track.js, src/ui*.js, CONTRACT.md, package.json, .claude/, backup/
- Physics and AI: src/physics.js, src/ai.js, test/physics*.mjs, test/ai*.mjs
- World and look: src/world.js, src/post.js, src/textures.js, test/world.html
- Car model: src/carmodel.js, test/car.html

If you need a change in someone else's file, say so in your report; do not make it.
Do not download files to disk or add dependencies. Textures are generated in code. No git commands.

## Conventions
Metres, seconds, radians, y up. Forward = (sin h, 0, cos h), right = (-cos h, 0, sin h). Turning right DEcreases h.
Track: read src/track.js. d > 0 is right of centre. Road is |d| < HALF, kerb to HALF+KERB, wall at WALL.
Wheel order everywhere: 0 front-left, 1 front-right, 2 rear-left, 3 rear-right.

## src/physics.js (no three.js; must run in Node)
- `createCar(track, {x, z, h, s})` -> car. Fields others read: x, z, y, h, pitch, roll, vx, vz, speed (signed m/s forward),
  yawRate, steer (-1..1 actual, right positive), steerAngle (rad, right positive), throttle, brake, gear (-1 R, 0 N, 1..8), rpm, gLat, gLong,
  wheelRot[4] (rad), slip[4] (0..1+ how far past peak grip), tyreTemp[4], susp[4] (m travel, + compressed), idx, s (0..LEN), d,
  progress (continuous metres, negative on the grid, +LEN each lap), onKerb, offTrack, hit (0..1 last impact, decays), draft (0..1)
- `stepCar(car, input, dt, track, opts)`; input {steer -1..1 right positive, throttle 0..1, brake 0..1};
  opts {assists: {tc, abs, stability, steer} each 0..1, gripScale = 1, powerScale = 1}. Called at a fixed 1/240 s.
- `updateDraft(cars, track)` slipstream and dirty air, once per step group.
- `resolveContacts(cars, dt)` car-to-car contact, stable, never explosive.
- `resetCar(car, track, {x,z,h,s})`, and `SPEC` (exported constants: mass, wheelbase, MAX_RPM, ...).

## src/ai.js (no three.js; must run in Node)
- `buildLine(track)` -> racing line {d[], v[] , k[]} per track point (cache it).
- `SKILLS`: ordered list of {key, label, help} for the Skill Lab: pace, braking, cornering, consistency, aggression, defending, reactions, starts. All 0..100.
- `PRESETS`: {rookie, amateur, pro, elite, alien} each {label, skills:{...}}.
- `createDriver(track, {skills, seed, name})`, with `driver.skills` live-editable mid-race.
- `driveAI(driver, car, cars, dt, track, now)` -> input for stepCar. Same physics as the player, no hidden grip or power.

## src/world.js, src/post.js
- `createWorld({scene, renderer, track, quality})` -> {update(dt, camera, focus{x,y,z,h,speed}), sunDirection, envMap, setQuality(q), setLights(n 0..5)}
  quality is 'low' | 'medium' | 'high'. Owns sky, sun, shadows, fog, road, terrain, scenery.
- post.js: `createPost({renderer, scene, camera, world, quality})` -> {render(dt, {speed, shake}), setSize(w, h, pixelRatio), setQuality(q), dispose()}

## src/carmodel.js
- `createCarModel({envMap, livery:{base, accent, helmet, number}, quality})` -> {group, update(carState, dt), setLivery(l), setGhost(bool), setQuality(q), mounts:{pod, nose, chase, tv} Object3D camera mounts}
  Model origin is on the ground at the centre of the wheelbase, pointing +z. update() does NOT set group position; it does wheels, steering, suspension, driver head, brake glow, rain light.
- `LIVERIES`: at least 10 original liveries with names.
