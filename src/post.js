// Film look: HDR scene, camera and per-car motion blur, light shafts, bloom, filmic grade, grain, antialiasing.
import * as THREE from 'three';
import { height } from './track.js';

const Q = {
  low: { msaa: 0, ao: false, rays: false, bloom: 4, blur: 5, fxaa: true },
  medium: { msaa: 4, ao: true, rays: true, bloom: 5, blur: 8, fxaa: false },
  high: { msaa: 4, ao: true, rays: true, bloom: 6, blur: 12, fxaa: true },
};
const MAX_CARS = 12;
const VERT = 'varying vec2 vUv; void main(){ vUv = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }';
const COMMON = 'varying vec2 vUv;\nfloat ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }\nfloat lum(vec3 c){ return dot(c, vec3(.2126, .7152, .0722)); }\n';

export function createPost({ renderer, scene, camera, world, quality = 'medium' }) {
  let q = Q[quality] || Q.medium, W = 1, H = 1, rt = null, time = 0, expo = 1;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  renderer.toneMapping = THREE.NoToneMapping; renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.info.autoReset = false;

  const tri = new THREE.BufferGeometry(); tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const mesh = new THREE.Mesh(tri), flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1); mesh.frustumCulled = false;
  const pass = (fs, uniforms, defines = {}) => new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: COMMON + fs, uniforms, defines, depthTest: false, depthWrite: false, toneMapped: false });
  const draw = (m, target) => { mesh.material = m; renderer.setRenderTarget(target); renderer.render(mesh, flat); };
  const V2 = () => ({ value: new THREE.Vector2() }), T = () => ({ value: null });

  // Screen motion in uv units (rg), how much a pixel belongs to the player's car (b)
  const velM = pass(/* glsl */`uniform sampler2D tD; uniform mat4 uInv, uPrev; uniform vec4 uBox[${MAX_CARS}]; uniform vec3 uMove[${MAX_CARS}]; uniform vec2 uSlope[${MAX_CARS}]; uniform int uCars; uniform float uShut, uMax; uniform vec2 uAsp;
void main(){ float z = texture2D(tD, vUv).r; vec4 p = uInv * vec4(vec3(vUv, z) * 2. - 1., 1.); p.xyz /= p.w; float own = 0.; vec3 was = p.xyz;
  for (int i = 0; i < ${MAX_CARS}; i++) { if (i >= uCars) break; vec3 r = p.xyz - uBox[i].xyz; if (dot(r, r) > 16.) continue; float s = sin(uBox[i].w), c = cos(uBox[i].w), f = r.x * s + r.z * c, l = -r.x * c + r.z * s; if (abs(f) < 3.1 && abs(l) < 1.12 && r.y - dot(r.xz, uSlope[i]) > .03 && r.y < 1.6) { was = p.xyz - uMove[i]; own = i == 0 ? 1. : .5; break; } }
  vec4 q = uPrev * vec4(was, 1.); vec2 v = (vUv - (q.xy / q.w * .5 + .5)) * uShut; if (q.w <= 0.) v = vec2(0.); if (own > .9) v *= .0; float l = length(v * uAsp); v *= min(1., uMax / max(l, 1e-6)); gl_FragColor = vec4(v, own, 1.); }`,
    { tD: T(), uInv: { value: new THREE.Matrix4() }, uPrev: { value: new THREE.Matrix4() }, uBox: { value: Array.from({ length: MAX_CARS }, () => new THREE.Vector4()) }, uSlope: { value: Array.from({ length: MAX_CARS }, () => new THREE.Vector2()) }, uMove: { value: Array.from({ length: MAX_CARS }, () => new THREE.Vector3()) }, uCars: { value: 1 }, uShut: { value: .5 }, uMax: { value: .03 }, uAsp: V2() });
  // Weighted samples along the motion. Pixels of the player's car never bleed into the background.
  const blurM = pass(/* glsl */`uniform sampler2D tC, tV; void main(){ vec4 v = texture2D(tV, vUv); vec3 c = texture2D(tC, vUv).rgb; if (dot(v.xy, v.xy) > 1e-7) { float w = 1.; float j = ign(gl_FragCoord.xy) - .5; c = min(c, vec3(24.));
    for (int i = 0; i < TAPS; i++) { float t = (float(i) + .5 + j) / float(TAPS) - .5; vec2 u = vUv + v.xy * t; float o = step(textureLod(tV, u, 0.).b, .9); vec3 s = min(textureLod(tC, u, 0.).rgb, vec3(24.)); c += s * o; w += o; } c /= w; } gl_FragColor = vec4(c, 1.); }`, { tC: T(), tV: T() }, { TAPS: 8 });
  const aoM = pass(/* glsl */`uniform sampler2D tD; uniform mat4 uIP; uniform vec2 uPx; uniform float uProj;
vec3 vp(vec2 u){ vec4 p = uIP * vec4(vec3(u, textureLod(tD, u, 0.).r) * 2. - 1., 1.); return p.xyz / p.w; }
void main(){ vec3 p = vp(vUv); if (-p.z > 90.) { gl_FragColor = vec4(1.); return; } vec3 a = vp(vUv + vec2(uPx.x, 0.)) - p, a2 = p - vp(vUv - vec2(uPx.x, 0.)), b = vp(vUv + vec2(0., uPx.y)) - p, b2 = p - vp(vUv - vec2(0., uPx.y)); vec3 n = normalize(cross(abs(a.z) < abs(a2.z) ? a : a2, abs(b.z) < abs(b2.z) ? b : b2));
  float R = mix(.45, 2.2, smoothstep(6., 40., -p.z)), r = min(R * uProj / -p.z, .16), o = 0., an = ign(gl_FragCoord.xy) * 6.283; for (int i = 0; i < 9; i++) { float t = (float(i) + .6) / 9., g = an + float(i) * 2.4; vec3 d = vp(vUv + vec2(cos(g) * uPx.x / uPx.y, sin(g)) * r * t) - p; float l2 = dot(d, d); o += max(0., dot(d, n) - .015 - .0016 * -p.z) / (l2 + .02) * smoothstep(R * R * 2., 0., l2); }
  gl_FragColor = vec4(clamp(1. - o * .17 * R * 1.6, .25, 1.)); }`, { tD: T(), uIP: { value: null }, uPx: V2(), uProj: { value: 1 } });
  const aoMix = pass(/* glsl */`uniform sampler2D tC, tA; uniform vec2 uPx; void main(){ float a = 0.; for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) a += texture2D(tA, vUv + vec2(x, y) * uPx * 1.3).r; a /= 9.; vec3 c = texture2D(tC, vUv).rgb; float hi = smoothstep(.6, 2.5, lum(c)); gl_FragColor = vec4(c * mix(mix(vec3(a), vec3(1.), vec3(.12, .06, .0)), vec3(1.), hi * .6), 1.); }`, { tC: T(), tA: T(), uPx: V2() });

  const downM = pass(/* glsl */`uniform sampler2D tC; uniform vec2 uPx; uniform float uFirst; vec3 s(vec2 o){ vec3 c = texture2D(tC, vUv + o * uPx).rgb; if (uFirst > .5) { c = min(c, vec3(40.)); c *= smoothstep(.7, 3.2, lum(c)); return c / (1. + lum(c) * .12); } return c; }
void main(){ vec3 c = s(vec2(0.)) * .25 + (s(vec2(1., 1.)) + s(vec2(-1., 1.)) + s(vec2(1., -1.)) + s(vec2(-1., -1.))) * .125 + (s(vec2(2., 0.)) + s(vec2(-2., 0.)) + s(vec2(0., 2.)) + s(vec2(0., -2.))) * .0625; gl_FragColor = vec4(c, 1.); }`, { tC: T(), uPx: V2(), uFirst: { value: 0 } });
  const upM = pass('uniform sampler2D tC; uniform vec2 uPx; uniform float uK; void main(){ vec3 c = texture2D(tC, vUv).rgb * 4.; c += (texture2D(tC, vUv + vec2(uPx.x, 0.)).rgb + texture2D(tC, vUv - vec2(uPx.x, 0.)).rgb + texture2D(tC, vUv + vec2(0., uPx.y)).rgb + texture2D(tC, vUv - vec2(0., uPx.y)).rgb) * 2.; c += texture2D(tC, vUv + uPx).rgb + texture2D(tC, vUv - uPx).rgb + texture2D(tC, vUv + vec2(uPx.x, -uPx.y)).rgb + texture2D(tC, vUv + vec2(-uPx.x, uPx.y)).rgb; gl_FragColor = vec4(c / 16. * uK, 1.); }', { tC: T(), uPx: V2(), uK: { value: 1 } });
  upM.blending = THREE.CustomBlending; upM.blendSrc = upM.blendDst = THREE.OneFactor; upM.blendEquation = THREE.AddEquation; upM.transparent = true;
  // Light shafts: bright sky seen between trees, smeared away from the sun
  const maskM = pass('uniform sampler2D tC, tD; uniform vec2 uSun, uAsp; void main(){ float z = texture2D(tD, vUv).r; vec2 d = (vUv - uSun) * uAsp; gl_FragColor = vec4(step(.99999, z) * min(texture2D(tC, vUv).rgb, vec3(7.)) * exp(-dot(d, d) * 7.), 1.); }', { tC: T(), tD: T(), uSun: V2(), uAsp: V2() });
  const rayM = pass('uniform sampler2D tC; uniform vec2 uSun; void main(){ vec2 d = (uSun - vUv) * .92 / 20.; vec2 u = vUv + d * ign(gl_FragCoord.xy); vec3 c = vec3(0.); float w = 1.; for (int i = 0; i < 20; i++) { c += textureLod(tC, clamp(u, .002, .998), 0.).rgb * w; w *= .945; u += d; } gl_FragColor = vec4(c / 20., 1.); }', { tC: T(), uSun: V2() });

  const finalM = pass(/* glsl */`uniform sampler2D tC, tB, tR, tD; uniform vec2 uSun, uAsp, uShake, uRes; uniform float uSunOn, uExp, uTime, uGrain, uRays, uZoom, uSpeed;
// AgX (Troy Sobotka), fitted curve by Benjamin Wrensch, with a warm, punchy look
vec3 agx(vec3 v){ const mat3 A = mat3(.842479062253094, .0423282422610123, .0423756549057051, .0784335999999992, .878468636469772, .0784336, .0792237451477643, .0791661274605434, .879142973793104); v = A * max(v, 1e-6); v = clamp((log2(v) + 12.47393) / 16.5, 0., 1.); vec3 x2 = v * v, x4 = x2 * x2; return 15.5 * x4 * x2 - 40.14 * x4 * v + 31.96 * x4 - 6.868 * x2 * v + .4298 * x2 + .1191 * v - .00232; }
vec3 agxOut(vec3 v){ const mat3 B = mat3(1.19687900512017, -.0528968517574562, -.0529716355144438, -.0980208811401368, 1.15190312990417, -.0980434501171241, -.0990297440797205, -.0989611768448433, 1.15107367264116); return clamp(B * v, 0., 1.); }
float hash(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
void main(){ vec2 u = (vUv - .5) * uZoom + .5 + uShake, c0 = (u - .5) * uAsp; float r2 = dot(c0, c0);
  vec2 ca = (u - .5) * r2 * .0022; vec3 c = vec3(texture2D(tC, u + ca).r, texture2D(tC, u).g, texture2D(tC, u - ca).b); vec3 b = texture2D(tB, u).rgb; c = mix(c, c * .94, 1.) + b * .05;
  if (uRays > 0.) c += texture2D(tR, u).rgb * vec3(1., .82, .6) * .3 * uSunOn;
  if (uSunOn > .001) { vec2 d = (u - uSun) * uAsp; vec3 w = vec3(1., .66, .34); float vis = 0.; for (int i = 0; i < 9; i++) vis += step(.99999, textureLod(tD, uSun + (vec2(mod(float(i), 3.), floor(float(i) / 3.)) - 1.) * .006 / uAsp, 0.).r); vis *= uSunOn / 9.;
    float l = length(d); c += vis * w * (.07 * exp(-l * 3.4) + .35 * exp(-l * 14.)); c += vis * vec3(1., .62, .3) * .16 * exp(-abs(d.y) * 130.) * exp(-abs(d.x) * 2.3);
    vec2 ax = -(uSun - .5); for (int i = 0; i < 4; i++) { float k = float(i); vec2 g = (u - .5 - ax * (.45 + k * .42)) * uAsp; float R = .028 + .024 * mod(k * 1.7, 2.3); float e = smoothstep(R, R * .82, length(g)) * (.35 + .65 * smoothstep(R * .4, R, length(g))); c += vis * e * mix(vec3(.9, .5, .22), vec3(.25, .45, .4), fract(k * .37)) * .022; } }
  c *= uExp * (1. - .42 * smoothstep(.25, 1.25, r2));
  // Grade: neutral shadows against warm highlights
  float L = lum(c); c *= mix(vec3(1.01, 1., .985), vec3(1.04, 1., .94), smoothstep(.015, .55, L)); c = mix(vec3(L), c, 1.1);
  vec3 v = agx(c); float g = lum(v); v = mix(vec3(g), pow(max(v, 0.), vec3(1.32)) * 1.09, 1.22); v = agxOut(v);
  float n = hash(floor(gl_FragCoord.xy) + fract(uTime * 7.13) * 977.) + hash(floor(gl_FragCoord.xy) + 31. + fract(uTime * 5.71) * 613.) - 1.; v += n * uGrain * (1. - .7 * lum(v)); gl_FragColor = vec4(v, 1.); }`,
    { tC: T(), tB: T(), tR: T(), tD: T(), uSun: V2(), uAsp: V2(), uShake: V2(), uRes: V2(), uSunOn: { value: 0 }, uExp: { value: 1 }, uTime: { value: 0 }, uGrain: { value: .022 }, uRays: { value: 0 }, uZoom: { value: 1 }, uSpeed: { value: 0 } });
  const fxaaM = pass(/* glsl */`uniform sampler2D tC; uniform vec2 uPx; void main(){ vec3 m = texture2D(tC, vUv).rgb; float a = lum(texture2D(tC, vUv + vec2(-.5, -.5) * uPx).rgb), b = lum(texture2D(tC, vUv + vec2(.5, -.5) * uPx).rgb), c = lum(texture2D(tC, vUv + vec2(-.5, .5) * uPx).rgb), d = lum(texture2D(tC, vUv + vec2(.5, .5) * uPx).rgb), M = lum(m), lo = min(M, min(min(a, b), min(c, d))), hi = max(M, max(max(a, b), max(c, d)));
  if (hi - lo < max(.04, hi * .11)) { gl_FragColor = vec4(m, 1.); return; } vec2 g = vec2(-((a + b) - (c + d)), (a + c) - (b + d)); float k = 1. / (min(abs(g.x), abs(g.y)) + max((a + b + c + d) * .03, .008)); g = clamp(g * k, -6., 6.) * uPx; vec3 A = .5 * (texture2D(tC, vUv + g * (1. / 3. - .5)).rgb + texture2D(tC, vUv + g * (2. / 3. - .5)).rgb), B = A * .5 + .25 * (texture2D(tC, vUv - g * .5).rgb + texture2D(tC, vUv + g * .5).rgb); float lb = lum(B); gl_FragColor = vec4(lb < lo || lb > hi ? A : B, 1.); }`, { tC: T(), uPx: V2() });

  function free() { if (rt) for (const k in rt) (Array.isArray(rt[k]) ? rt[k] : [rt[k]]).forEach(t => t?.dispose()); rt = null; }
  function build() { free(); const hf = { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }, mk = (w, h, o = {}) => new THREE.WebGLRenderTarget(Math.max(1, w | 0), Math.max(1, h | 0), { ...hf, ...o });
    const depth = new THREE.DepthTexture(W, H, THREE.UnsignedIntType); depth.minFilter = depth.magFilter = THREE.NearestFilter;
    rt = { hdr: mk(W, H, { depthBuffer: true, depthTexture: depth, samples: q.msaa }), vel: mk(W, H), a: mk(W, H), b: q.ao ? mk(W, H) : null, ao: q.ao ? mk(W / 2, H / 2, { type: THREE.UnsignedByteType }) : null, r1: mk(W / 4, H / 4), r2: mk(W / 4, H / 4), bloom: [], ldr: q.fxaa ? mk(W, H, { type: THREE.UnsignedByteType }) : null };
    rt.vel.texture.minFilter = rt.vel.texture.magFilter = THREE.NearestFilter; for (let i = 0; i < q.bloom; i++) rt.bloom.push(mk(W >> i + 1, H >> i + 1)); blurM.defines.TAPS = q.blur; blurM.needsUpdate = true; }

  const VP = new THREE.Matrix4(), prevVP = new THREE.Matrix4(), sun = new THREE.Vector3(), dir = new THREE.Vector3(), prevCars = [], size = new THREE.Vector2(); let first = true;
  const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  const api = {
    enabledBlur: true, exposure: 1,
    // Optional: cars [{x, y, z, h}], player first, keeps every car's blur correct relative to the camera.
    render(dt, { speed = 0, shake = 0, cars = null } = {}) {
      if (!rt) { renderer.getDrawingBufferSize(size); W = size.x; H = size.y; build(); }
      renderer.info.reset(); time += dt; const calm = reduce.matches || !api.enabledBlur; dt = Math.max(dt, 1 / 240);
      camera.updateMatrixWorld(); VP.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); if (first) prevVP.copy(VP);
      renderer.setRenderTarget(rt.hdr); renderer.clear(); renderer.render(scene, camera);
      let src = rt.hdr; const D = rt.hdr.depthTexture, asp = camera.aspect;
      if (q.ao) { aoM.uniforms.tD.value = D; aoM.uniforms.uIP.value = camera.projectionMatrixInverse; aoM.uniforms.uPx.value.set(2 / W, 2 / H); aoM.uniforms.uProj.value = camera.projectionMatrix.elements[5] * .5; draw(aoM, rt.ao); aoMix.uniforms.tC.value = src.texture; aoMix.uniforms.tA.value = rt.ao.texture; aoMix.uniforms.uPx.value.set(2 / W, 2 / H); draw(aoMix, rt.b); src = rt.b; }
      const list = cars && cars.length ? cars : world?.focus ? [world.focus] : [];
      if (!calm && !first) { const u = velM.uniforms; u.tD.value = D; u.uInv.value.copy(VP).invert(); u.uPrev.value.copy(prevVP); u.uShut.value = .42 * Math.min(1.5, 1 / 60 / dt); u.uMax.value = .024; u.uAsp.value.set(1, 1 / asp); const n = Math.min(MAX_CARS, list.length); u.uCars.value = n; for (let i = 0; i < n; i++) { const c = list[i], o = prevCars[i] || c; u.uBox.value[i].set(c.x, c.y, c.z, c.h); u.uSlope.value[i].set(height(c.x + 1, c.z) - height(c.x - 1, c.z), height(c.x, c.z + 1) - height(c.x, c.z - 1)).multiplyScalar(.5); const m = u.uMove.value[i].set(c.x - o.x, c.y - o.y, c.z - o.z); if (m.lengthSq() > 25) m.set(0, 0, 0); }
        draw(velM, rt.vel); blurM.uniforms.tC.value = src.texture; blurM.uniforms.tV.value = rt.vel.texture; draw(blurM, rt.a); src = rt.a; }
      list.forEach((c, i) => prevCars[i] = { x: c.x, y: c.y, z: c.z }); prevVP.copy(VP); first = false;
      // bloom
      let s = src.texture, sw = W, sh = H; rt.bloom.forEach((t, i) => { downM.uniforms.tC.value = s; downM.uniforms.uPx.value.set(1 / sw, 1 / sh); downM.uniforms.uFirst.value = i ? 0 : 1; draw(downM, t); s = t.texture; sw = t.width; sh = t.height; });
      const ac = renderer.autoClear; renderer.autoClear = false; for (let i = rt.bloom.length - 1; i > 0; i--) { const t = rt.bloom[i]; upM.uniforms.tC.value = t.texture; upM.uniforms.uPx.value.set(1 / t.width, 1 / t.height); upM.uniforms.uK.value = .92; draw(upM, rt.bloom[i - 1]); } renderer.autoClear = ac;
      // sun on screen
      camera.getWorldDirection(dir); const sd = world?.sunDirection, f = finalM.uniforms; let on = 0, toward = 0; if (sd) { toward = dir.dot(sd); sun.copy(sd).multiplyScalar(1000).add(camera.getWorldPosition(new THREE.Vector3())).project(camera); f.uSun.value.set(sun.x * .5 + .5, sun.y * .5 + .5); if (toward > 0) on = 1 - smooth(1, 1.5, Math.max(Math.abs(sun.x), Math.abs(sun.y))); }
      f.uRays.value = q.rays && on > 0 ? 1 : 0; if (f.uRays.value) { maskM.uniforms.tC.value = src.texture; maskM.uniforms.tD.value = D; maskM.uniforms.uSun.value.copy(f.uSun.value); maskM.uniforms.uAsp.value.set(asp, 1); draw(maskM, rt.r1); rayM.uniforms.tC.value = rt.r1.texture; rayM.uniforms.uSun.value.copy(f.uSun.value); draw(rayM, rt.r2); }
      // The eye adapts: a little darker into the sun, a little brighter away from it
      const target = 1.0 - .24 * smooth(.2, 1, toward) + .16 * smooth(0, -1, toward); expo += (target - expo) * Math.min(1, dt * 1.8);
      const k = reduce.matches ? 0 : Math.min(1, shake) * .0035; f.uShake.value.set(Math.sin(time * 71) * Math.sin(time * 43 + 1) * k, Math.sin(time * 83 + 2) * Math.sin(time * 37) * k); f.uZoom.value = 1 - k * 2.2; f.uSunOn.value = on; f.uExp.value = expo * api.exposure; f.uTime.value = time % 100; f.uAsp.value.set(asp, 1); f.uSpeed.value = speed;
      f.tC.value = src.texture; f.tB.value = rt.bloom[0].texture; f.tR.value = rt.r2.texture; f.tD.value = D;
      if (rt.ldr) { draw(finalM, rt.ldr); fxaaM.uniforms.tC.value = rt.ldr.texture; fxaaM.uniforms.uPx.value.set(1 / W, 1 / H); draw(fxaaM, null); } else draw(finalM, null);
    },
    setSize(w, h, pr = 1) { W = Math.max(1, Math.round(w * pr)); H = Math.max(1, Math.round(h * pr)); build(); first = true; },
    setQuality(n) { if (!Q[n] || Q[n] === q) return; q = Q[n]; if (rt) build(); },
    cut() { first = true; },   // call after a camera cut so the jump is not blurred
    dispose() { free(); [velM, blurM, aoM, aoMix, downM, upM, maskM, rayM, finalM, fxaaM].forEach(m => m.dispose()); tri.dispose(); },
  };
  return api;
}
