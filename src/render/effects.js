// Pooled visual effects: particle systems (sparks + smoke), explosion kit
// (shader fireball, shockwave ring, light flash, debris), the energy-ball
// meshes and the Arrowhead drone meshes. Everything is pre-allocated and
// ring-buffered: the frame loop allocates nothing here. world.js owns
// when effects fire; this module owns how they look and step.
import * as THREE from 'three';
import { textures } from './gfx.js?v=3.5.0';
import { glowTexture } from './models/procedural.js?v=3.5.0';

export function createFx() {
  // Particles: two shader Points systems (additive sparks/fire + alpha
  // smoke), ring buffers, per-particle size and fade. One draw call each.
  function makeParticleSystem(max, blending, baseSize) {
    const pos = new Float32Array(max * 3);
    const col = new Float32Array(max * 3);
    const size = new Float32Array(max);
    const alpha = new Float32Array(max);
    for (let i = 0; i < max; i++) pos[i * 3 + 1] = -99999;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending,
      uniforms: { uMap: { value: textures().softDot }, uScale: { value: baseSize } },
      vertexShader: `attribute vec3 aColor; attribute float aSize; attribute float aAlpha;
        uniform float uScale; varying vec3 vColor; varying float vAlpha;
        void main(){
          vColor = aColor; vAlpha = aAlpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * uScale / max(1.0, -mv.z);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `uniform sampler2D uMap; varying vec3 vColor; varying float vAlpha;
        void main(){
          vec4 tex = texture2D(uMap, gl_PointCoord);
          gl_FragColor = vec4(vColor, tex.a * vAlpha);
        }`,
    });
    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    points.renderOrder = 8;
    return { points, pos, col, size, alpha, geo,
      vel: new Float32Array(max * 3), life: new Float32Array(max),
      maxLife: new Float32Array(max), grow: new Float32Array(max),
      baseAlpha: new Float32Array(max), cursor: 0, max };
  }
  const sparks = makeParticleSystem(1800, THREE.AdditiveBlending, 320);
  const particles = sparks.points;
  const smokeSys = makeParticleSystem(520, THREE.NormalBlending, 520);
  const smoke = smokeSys.points;
  smoke.renderOrder = 7;

  function emit(sys, x, y, z, count, speed, colorA, colorB, life, size, alpha, grow = 0, rise = 0) {
    for (let n = 0; n < count; n++) {
      const i = sys.cursor;
      sys.cursor = (sys.cursor + 1) % sys.max;
      sys.pos[i * 3] = x; sys.pos[i * 3 + 1] = y; sys.pos[i * 3 + 2] = z;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const sp = speed * (0.25 + Math.random() * 0.95);
      sys.vel[i * 3] = sp * Math.sin(phi) * Math.cos(theta);
      sys.vel[i * 3 + 1] = sp * Math.cos(phi) + rise;
      sys.vel[i * 3 + 2] = sp * Math.sin(phi) * Math.sin(theta);
      const mix = Math.random();
      sys.col[i * 3] = colorA[0] + (colorB[0] - colorA[0]) * mix;
      sys.col[i * 3 + 1] = colorA[1] + (colorB[1] - colorA[1]) * mix;
      sys.col[i * 3 + 2] = colorA[2] + (colorB[2] - colorA[2]) * mix;
      sys.life[i] = sys.maxLife[i] = life * (0.5 + Math.random() * 0.8);
      sys.size[i] = size * (0.6 + Math.random() * 0.9);
      sys.alpha[i] = sys.baseAlpha[i] = alpha;
      sys.grow[i] = grow;
    }
  }
  function burst(x, y, z, count, speed, colorA, colorB, life = 0.9) {
    emit(sparks, x, y, z, count, speed, colorA, colorB, life, 2.6, 0.95);
  }
  function stepParticles(sys, dt, drag) {
    for (let i = 0; i < sys.max; i++) {
      if (sys.life[i] <= 0) { sys.alpha[i] = 0; continue; }
      sys.life[i] -= dt;
      const damp = Math.max(0, 1 - dt * drag);
      sys.vel[i * 3] *= damp; sys.vel[i * 3 + 1] *= damp; sys.vel[i * 3 + 2] *= damp;
      sys.pos[i * 3] += sys.vel[i * 3] * dt;
      sys.pos[i * 3 + 1] += sys.vel[i * 3 + 1] * dt;
      sys.pos[i * 3 + 2] += sys.vel[i * 3 + 2] * dt;
      sys.size[i] += sys.grow[i] * dt;
      const t = Math.max(0, sys.life[i] / sys.maxLife[i]);
      sys.alpha[i] = sys.baseAlpha[i] * Math.min(1, t * 2.2);
      if (sys.life[i] <= 0) sys.pos[i * 3 + 1] = -99999;
    }
    sys.geo.attributes.position.needsUpdate = true;
    sys.geo.attributes.aColor.needsUpdate = true;
    sys.geo.attributes.aSize.needsUpdate = true;
    sys.geo.attributes.aAlpha.needsUpdate = true;
  }
  // Explosion flash sprites: quick scale-up + fade, pooled.
  const flashPool = [];
  for (let i = 0; i < 6; i++) {
    const f = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture('rgba(255,240,210,1)', 'rgba(249,115,22,0.65)'),
      blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 }));
    f.visible = false;
    f.userData = { life: 0, maxScale: 60 };
    flashPool.push(f);
  }
  let flashCursor = 0;
  function flash(x, y, z, scale) {
    const f = flashPool[flashCursor];
    flashCursor = (flashCursor + 1) % flashPool.length;
    f.position.set(x, y, z);
    f.userData.life = 0.32;
    f.userData.maxScale = scale;
    f.visible = true;
  }

  // --- Spectacular explosion kit (pooled): shader fireball, shockwave
  // ring, debris chunks and a real point-light flash. ---
  const fireballPool = [];
  for (let i = 0; i < 8; i++) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14),
      new THREE.ShaderMaterial({
        transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
        uniforms: { uT: { value: 0 }, uSeed: { value: Math.random() * 10 } },
        vertexShader: `varying vec3 vP; varying vec3 vN;
          void main(){ vP = position; vN = normal;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `uniform float uT; uniform float uSeed;
          varying vec3 vP; varying vec3 vN;
          float hash(vec3 p){ return fract(sin(dot(p, vec3(127.1,311.7,74.7))) * 43758.5453); }
          float noise(vec3 p){ vec3 i = floor(p); vec3 f = fract(p);
            f = f*f*(3.0-2.0*f);
            return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),
                           mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
                       mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),
                           mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z); }
          void main(){
            float n = noise(vP * 3.2 + uSeed + vec3(0.0, -uT * 2.4, 0.0));
            float body = 1.0 - smoothstep(0.25, 1.05, length(vP) + (n - 0.5) * 0.85 + uT * 0.55);
            vec3 col = mix(vec3(0.45,0.05,0.0), vec3(1.0,0.42,0.05), body);
            col = mix(col, vec3(1.0,0.88,0.55), pow(body, 3.0) * (1.0 - uT));
            float a = body * (1.0 - uT) * 1.15;
            gl_FragColor = vec4(col * (1.6 - uT), a);
          }`,
      }));
    m.visible = false; m.renderOrder = 9;
    m.userData = { life: 0, maxLife: 0.8, maxScale: 30 };
    fireballPool.push(m);
  }
  let fireballCursor = 0;
  const shockPool = [];
  for (let i = 0; i < 8; i++) {
    const m = new THREE.Mesh(new THREE.RingGeometry(0.82, 1, 48),
      new THREE.MeshBasicMaterial({ color: 0xffd9a0, transparent: true, opacity: 0,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    m.visible = false; m.renderOrder = 9;
    m.userData = { life: 0, maxLife: 0.7, maxScale: 60 };
    shockPool.push(m);
  }
  let shockCursor = 0;
  const lightPool = [];
  for (let i = 0; i < 4; i++) {
    const l = new THREE.PointLight(0xffa040, 0, 420, 1.7);
    l.userData = { life: 0, peak: 0 };
    lightPool.push(l);
  }
  let lightCursor = 0;
  const debrisPool = [];
  for (let i = 0; i < 42; i++) {
    const m = new THREE.Mesh(new THREE.TetrahedronGeometry(1),
      new THREE.MeshStandardMaterial({ color: 0x3a3f4a, metalness: 0.7, roughness: 0.5,
        emissive: 0xff5a00, emissiveIntensity: 0.7 }));
    m.visible = false;
    m.userData = { life: 0, vx: 0, vy: 0, vz: 0, rx: 0, rz: 0 };
    debrisPool.push(m);
  }
  let debrisCursor = 0;
  function explodeFx(x, y, z, scale = 1, big = false) {
    const fb = fireballPool[fireballCursor]; fireballCursor = (fireballCursor + 1) % fireballPool.length;
    fb.position.set(x, y, z); fb.visible = true;
    fb.userData.life = fb.userData.maxLife = big ? 1.15 : 0.75;
    fb.userData.maxScale = 17 * scale;
    fb.material.uniforms.uSeed.value = Math.random() * 10;
    const sh = shockPool[shockCursor]; shockCursor = (shockCursor + 1) % shockPool.length;
    sh.position.set(x, y, z); sh.visible = true;
    sh.userData.life = sh.userData.maxLife = big ? 0.95 : 0.6;
    sh.userData.maxScale = 46 * scale;
    const li = lightPool[lightCursor]; lightCursor = (lightCursor + 1) % lightPool.length;
    li.position.set(x, y, z); li.userData.life = 0.4;
    li.userData.peak = 26000 * scale; li.intensity = li.userData.peak;
    li.color.setHex(0xffa040);
    emit(sparks, x, y, z, big ? 220 : 90, big ? 95 : 62,
      [1, 0.82, 0.38], [1, 0.2, 0.04], big ? 1.7 : 1.05, big ? 5.6 : 3.8, 0.95, 3.5);
    emit(sparks, x, y, z, big ? 90 : 40, big ? 155 : 105,
      [1, 0.97, 0.9], [1, 0.62, 0.2], 0.7, 1.6, 1);
    emit(smokeSys, x, y, z, big ? 55 : 24, big ? 30 : 19,
      [0.34, 0.31, 0.3], [0.12, 0.11, 0.12], big ? 3.0 : 1.9, big ? 10 : 6.5, 0.45, 15, 6);
    flash(x, y, z, (big ? 210 : 95) * Math.min(scale, 2));
    const chunks = big ? 14 : 7;
    for (let i = 0; i < chunks; i++) {
      const d = debrisPool[debrisCursor]; debrisCursor = (debrisCursor + 1) % debrisPool.length;
      d.position.set(x, y, z); d.visible = true;
      d.scale.setScalar((0.7 + Math.random() * 1.6) * Math.min(scale, 2.2));
      const th = Math.random() * Math.PI * 2, ph = Math.acos(2 * Math.random() - 1);
      const sp = (22 + Math.random() * 48) * Math.min(scale, 1.8);
      d.userData.vx = sp * Math.sin(ph) * Math.cos(th);
      d.userData.vy = sp * Math.cos(ph);
      d.userData.vz = sp * Math.sin(ph) * Math.sin(th);
      d.userData.rx = (Math.random() - 0.5) * 9;
      d.userData.rz = (Math.random() - 0.5) * 9;
      d.userData.life = 1.4 + Math.random();
      d.material.emissiveIntensity = 0.9;
    }
    // Camera shake is owned by world.js (handleEvents), not here.
  }
  // Magnetic energy ball visuals: charging ball ahead of the ship (grows,
  // arcs, warning blink), flying ball projectiles, charge wave ring.
  function makeBallMesh(scale=1) {
    const g = new THREE.Group();
    const core = new THREE.Mesh(new THREE.SphereGeometry(3.2*scale, 18, 14),
      new THREE.MeshBasicMaterial({ color: 0xffffff }));
    const shell = new THREE.Mesh(new THREE.SphereGeometry(5.2*scale, 20, 14),
      new THREE.MeshBasicMaterial({ color: 0x1a5cff, transparent: true, opacity: 0.42,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture('rgba(220,240,255,1)', 'rgba(26,92,255,0.65)'),
      blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    glow.scale.set(30*scale, 30*scale, 1);
    const light = new THREE.PointLight(0x4d8dff, 0, 260, 1.8);
    g.add(core, shell, glow, light);
    g.userData = { core, shell, glow, light };
    g.visible = false;
    return g;
  }
  const chargeBall = makeBallMesh(1);
  const ballPool = Array.from({length: 3}, () => makeBallMesh(1.15));
  const chargeWave = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 56),
    new THREE.MeshBasicMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  chargeWave.visible = false;
  chargeWave.userData = { life: 0 };
  // Six Arrowhead drone meshes (model swapped in when assets arrive).
  const droneMeshes = Array.from({length: 6}, () => {
    const g = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x16283f, metalness: 0.7, roughness: 0.35 });
    const body = new THREE.Mesh(new THREE.ConeGeometry(3.4, 11, 4), bodyMat);
    body.rotation.x = -Math.PI/2; body.scale.set(1.5, 1, 0.42);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(1.7, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0x7df9ff }));
    eye.position.set(0, 0.9, -1.5);
    const cannon = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.42, 4.2, 8),
      new THREE.MeshStandardMaterial({ color: 0x0b1220, metalness: 0.85, roughness: 0.4 }));
    cannon.rotation.x = Math.PI/2; cannon.position.set(0, -1.7, -1.8);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture('rgba(190,242,255,1)', 'rgba(56,189,248,0.55)'),
      blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    glow.scale.set(9, 9, 1); glow.position.z = 6.5; glow.material.opacity = 0.95;
    g.add(body, eye, cannon, glow);
    g.userData.proc = [body, eye, cannon];
    return g;
  });

  // One pooled point-light pulse (energy-ball fire / impact).
  function pulseLight(x, y, z, peak) {
    const li = lightPool[lightCursor]; lightCursor = (lightCursor + 1) % lightPool.length;
    li.position.set(x, y, z);
    li.color.setHex(0x4d8dff); li.userData.life = 0.5;
    li.userData.peak = peak; li.intensity = peak;
  }

  return { sparks, particles, smokeSys, smoke, emit, burst, stepParticles,
    flash, flashPool, explodeFx, fireballPool, shockPool, lightPool,
    debrisPool, pulseLight, chargeBall, chargeWave, ballPool, droneMeshes };
}
