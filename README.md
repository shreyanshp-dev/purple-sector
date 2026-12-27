# Purple Sector

A 3D open-wheel racing game that runs in the browser. Race AI rivals from the onboard camera, tune how good each one is in the Skill Lab, and chase the ghost of your best lap.

## Play it on your computer

The game needs a small local web server, and an internet connection to load three.js and the font.

    python -m http.server 8123

Then open http://127.0.0.1:8123

## Controls

W/S or Up/Down: throttle and brake. A/D or Left/Right: steer. C: camera. R: restart. Backspace: back on track. G: ghost. M: sound. Esc: pause.

## Tests

    node test/track.mjs
    node test/physics.mjs
    node test/race.mjs

Built with [three.js](https://threejs.org) (MIT licence). All drivers, liveries and sponsors are fictional. Not connected with Formula 1.
