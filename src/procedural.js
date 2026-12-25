// Procedural fallback models: built from primitives when a glTF model has
// not loaded (or fails). The real models live in assets.js; these keep the
// game playable and dressed from the first frame. Pure builders: each
// returns a THREE.Group and touches no game state.
import * as THREE from 'three';
import { textures, canvasTexture } from './gfx.js?v=3.2.1';

export function glowTexture(inner, outer) {
  return canvasTexture(128, 128, (g) => {
    const grad = g.createRadialGradient(64, 64, 2, 64, 64, 64);
    grad.addColorStop(0, inner);
    grad.addColorStop(0.35, outer);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
  });
}

// ---------------------------------------------------------------- ship ----
export function buildPlayerShip() {
  const ship = new THREE.Group();
  const tex = textures();
  const hullMat = new THREE.MeshStandardMaterial({ map: tex.hull, metalness: 0.55, roughness: 0.38, envMapIntensity: 0.9 });
  const accentMat = new THREE.MeshStandardMaterial({ color: 0x2563eb, metalness: 0.65, roughness: 0.3, envMapIntensity: 1.0 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x2a3444, metalness: 0.85, roughness: 0.42, envMapIntensity: 0.8 });
  const glowMat = new THREE.MeshBasicMaterial({ color: 0x67e8f9 });

  // Fuselage: tapered body + nose cone.
  const body = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.9, 11, 14), hullMat);
  body.rotation.x = Math.PI / 2;
  ship.add(body);
  const nose = new THREE.Mesh(new THREE.ConeGeometry(1.15, 6.5, 14), accentMat);
  nose.rotation.x = -Math.PI / 2;
  nose.position.z = -8.6;
  ship.add(nose);
  const spine = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.7, 8.5), accentMat);
  spine.position.set(0, 1.15, 0.6);
  ship.add(spine);
  // Cockpit canopy.
  const canopy = new THREE.Mesh(
    new THREE.SphereGeometry(1.25, 20, 14),
    new THREE.MeshStandardMaterial({ color: 0x38bdf8, metalness: 0.9, roughness: 0.05, emissive: 0x075985, emissiveIntensity: 0.7, envMapIntensity: 1.6 }),
  );
  canopy.scale.set(0.92, 0.72, 1.9);
  canopy.position.set(0, 1.05, -3.4);
  ship.add(canopy);
  // Swept wings with tip cannons.
  for (const side of [-1, 1]) {
    const wingShape = new THREE.Shape();
    wingShape.moveTo(0, 0); wingShape.lineTo(7.6 * side, 3.4);
    wingShape.lineTo(8.4 * side, 4.6); wingShape.lineTo(0.6 * side, 2.2);
    wingShape.closePath();
    const wing = new THREE.Mesh(
      new THREE.ExtrudeGeometry(wingShape, { depth: 0.32, bevelEnabled: false }), hullMat);
    wing.rotation.x = Math.PI / 2;
    wing.position.set(0.8 * side, -0.25, -1.6);
    ship.add(wing);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.14, 0.9), accentMat);
    stripe.position.set(4.4 * side, 0.02, 1.55);
    stripe.rotation.y = -0.42 * side;
    ship.add(stripe);
    const cannon = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, 4.6, 8), darkMat);
    cannon.rotation.x = Math.PI / 2;
    cannon.position.set(6.5 * side, -0.35, -0.6);
    ship.add(cannon);
    const muzzle = new THREE.Mesh(new THREE.SphereGeometry(0.34, 8, 8), glowMat);
    muzzle.position.set(6.5 * side, -0.35, -2.9);
    ship.add(muzzle);
    // Engine nacelle + glow + trail cone.
    const nacelle = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.15, 5.4, 12), darkMat);
    nacelle.rotation.x = Math.PI / 2;
    nacelle.position.set(2.6 * side, 0.15, 3.4);
    ship.add(nacelle);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.18, 8, 18), accentMat);
    ring.position.set(2.6 * side, 0.15, 6.0);
    ship.add(ring);
  }
  // Tail fin.
  const finShape = new THREE.Shape();
  finShape.moveTo(0, 0); finShape.lineTo(0, 3.1); finShape.lineTo(2.6, 0.4); finShape.closePath();
  const fin = new THREE.Mesh(
    new THREE.ExtrudeGeometry(finShape, { depth: 0.26, bevelEnabled: false }), accentMat);
  fin.rotation.y = Math.PI / 2;
  fin.position.set(0.13, 0.9, 2.4);
  ship.add(fin);
  // Engine glows + trails (scaled by speed in update).
  const trailTex = glowTexture('rgba(190,242,255,1)', 'rgba(56,189,248,0.55)');
  const trails = [];
  for (const side of [-1, 1]) {
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: trailTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true,
    }));
    glow.scale.set(4.4, 4.4, 1);
    glow.position.set(2.6 * side, 0.15, 6.4);
    ship.add(glow);
    const trail = new THREE.Mesh(
      new THREE.ConeGeometry(0.85, 11, 14, 6, true),
      new THREE.ShaderMaterial({
        transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: { uOpacity: { value: 0.3 } },
        vertexShader: `varying vec2 vUv; varying vec3 vNormal; varying vec3 vView;
          void main(){ vUv = uv;
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vNormal = normalMatrix * normal;
            vView = -mv.xyz;
            gl_Position = projectionMatrix * mv; }`,
        fragmentShader: `varying vec2 vUv; varying vec3 vNormal; varying vec3 vView;
          uniform float uOpacity;
          void main(){
            float fres = abs(dot(normalize(vNormal), normalize(vView)));
            float along = smoothstep(0.0, 0.55, vUv.y) * (0.35 + 0.65 * vUv.y);
            vec3 col = mix(vec3(0.1, 0.5, 1.0), vec3(0.75, 0.97, 1.0), vUv.y);
            gl_FragColor = vec4(col, uOpacity * along * fres);
          }`,
      }));
    trail.rotation.x = -Math.PI / 2;
    trail.position.set(2.6 * side, 0.15, 11.5);
    ship.add(trail);
    trails.push({ glow, trail });
  }
  // Navigation lights: red left, green right, blinking.
  const navL = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture('rgba(255,120,120,1)', 'rgba(239,68,68,0.5)'),
    blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  navL.scale.set(2, 2, 1); navL.position.set(-8.6, 0.2, 2.6); ship.add(navL);
  const navR = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture('rgba(140,255,170,1)', 'rgba(34,197,94,0.5)'),
    blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  navR.scale.set(2, 2, 1); navR.position.set(8.6, 0.2, 2.6); ship.add(navR);
  // Emissive running strips along the fuselage (bloom picks these up).
  for (const side of [-1, 1]) {
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 7.5),
      new THREE.MeshBasicMaterial({ color: 0x67e8f9 }));
    strip.position.set(1.55 * side, 0.55, 0.8);
    ship.add(strip);
  }
  const engineLight = new THREE.PointLight(0x38bdf8, 260, 85, 1.9);
  engineLight.position.set(0, 0.4, 8.5);
  ship.add(engineLight);
  ship.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.userData.proc = true; } });
  // Shield bubble: fresnel shell that ripples when a hit lands on shields.
  const shieldBubble = new THREE.Mesh(new THREE.SphereGeometry(11.5, 24, 16),
    new THREE.ShaderMaterial({
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: { uFlash: { value: 0 }, uTime: { value: 0 } },
      vertexShader: `varying vec3 vN; varying vec3 vW;
        void main(){ vN = normalize(mat3(modelMatrix) * normal);
          vec4 wp = modelMatrix * vec4(position, 1.0); vW = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp; }`,
      fragmentShader: `uniform float uFlash; uniform float uTime;
        varying vec3 vN; varying vec3 vW;
        void main(){
          vec3 V = normalize(cameraPosition - vW);
          float fres = pow(1.0 - abs(dot(normalize(vN), V)), 2.2);
          float ripple = 0.75 + 0.25 * sin(vW.y * 1.4 - uTime * 14.0);
          float a = fres * (0.05 + uFlash * 0.85 * ripple);
          gl_FragColor = vec4(vec3(0.35, 0.85, 1.0), a);
        }`,
    }));
  shieldBubble.scale.set(1, 0.72, 1.25);
  ship.add(shieldBubble);
  ship.userData = { trails, navL, navR, engineLight, shieldBubble };
  return ship;
}

export function buildDrone() {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ map: textures().darkHull, color: 0xb8c2d4, metalness: 0.8, roughness: 0.38, emissive: 0x000000, envMapIntensity: 0.9 });
  const core = new THREE.Mesh(new THREE.OctahedronGeometry(3.4), bodyMat);
  g.add(core);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(5.2, 0.55, 8, 28),
    new THREE.MeshStandardMaterial({ color: 0x7f1d1d, metalness: 0.7, roughness: 0.4 }));
  ring.rotation.x = Math.PI / 2.4;
  g.add(ring);
  const eye = new THREE.Mesh(new THREE.SphereGeometry(1.25, 12, 12),
    new THREE.MeshBasicMaterial({ color: 0xff2d2d }));
  eye.position.z = -2.8;
  g.add(eye);
  for (let i = 0; i < 4; i++) {
    const spike = new THREE.Mesh(new THREE.ConeGeometry(0.5, 3.4, 6), bodyMat);
    const a = i * Math.PI / 2;
    spike.position.set(Math.cos(a) * 4.4, Math.sin(a) * 4.4, 0.6);
    spike.rotation.z = a - Math.PI / 2;
    g.add(spike);
  }
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  g.userData = { bodyMat, ring, core };
  return g;
}

export function buildFighter() {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ map: textures().darkHull, color: 0xd88aa0, metalness: 0.8, roughness: 0.36, emissive: 0x000000, envMapIntensity: 0.9 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x111827, metalness: 0.85, roughness: 0.4 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.6, 10, 10), bodyMat);
  body.rotation.x = Math.PI / 2;
  g.add(body);
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.9, 5.5, 10), darkMat);
  nose.rotation.x = -Math.PI / 2; nose.position.z = -7.6; g.add(nose);
  const eye = new THREE.Mesh(new THREE.SphereGeometry(0.95, 12, 12),
    new THREE.MeshBasicMaterial({ color: 0xff7847 }));
  eye.scale.set(0.9, 0.7, 1.7); eye.position.set(0, 0.85, -3); g.add(eye);
  for (const side of [-1, 1]) {
    const wingShape = new THREE.Shape();
    wingShape.moveTo(0, 0); wingShape.lineTo(8.6 * side, -3.6);
    wingShape.lineTo(9.2 * side, -1.8); wingShape.lineTo(0.6 * side, 2.4);
    wingShape.closePath();
    const wing = new THREE.Mesh(
      new THREE.ExtrudeGeometry(wingShape, { depth: 0.3, bevelEnabled: false }), bodyMat);
    wing.rotation.x = Math.PI / 2;
    wing.position.set(0.7 * side, -0.2, -0.8);
    g.add(wing);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.4, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xff2d2d }));
    tip.position.set(9.0 * side, 0.1, 2.2);
    g.add(tip);
    const engine = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture('rgba(255,190,140,1)', 'rgba(249,115,22,0.55)'),
      blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    engine.scale.set(3.6, 3.6, 1);
    engine.position.set(1.7 * side, 0, 5.6);
    g.add(engine);
  }
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  g.userData = { bodyMat };
  return g;
}

export function buildTurret() {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ map: textures().darkHull, color: 0xc9a87c, metalness: 0.65, roughness: 0.5, emissive: 0x000000, envMapIntensity: 0.7 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1c1917, metalness: 0.8, roughness: 0.45 });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 10.5, 7, 8), bodyMat);
  base.position.y = -5.5; g.add(base);
  const collar = new THREE.Mesh(new THREE.TorusGeometry(6.4, 1.1, 8, 20), darkMat);
  collar.rotation.x = Math.PI / 2; collar.position.y = -1.6; g.add(collar);
  const head = new THREE.Group();
  const dome = new THREE.Mesh(new THREE.SphereGeometry(5.6, 16, 12), bodyMat);
  dome.scale.y = 0.82; head.add(dome);
  for (const side of [-1, 1]) {
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.75, 11, 8), darkMat);
    barrel.rotation.x = Math.PI / 2 - 0.28;
    barrel.position.set(2.6 * side, 1.6, -4.6);
    head.add(barrel);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.7, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xff2d2d }));
    tip.position.set(2.6 * side, 3.1, -9.6);
    head.add(tip);
  }
  const eye = new THREE.Mesh(new THREE.SphereGeometry(1.5, 12, 12),
    new THREE.MeshBasicMaterial({ color: 0xff2d2d }));
  eye.position.set(0, 0.6, -5.2); head.add(eye);
  g.add(head);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  g.userData = { bodyMat, head };
  return g;
}

export function buildBoss() {
  const g = new THREE.Group();
  const hullMat = new THREE.MeshStandardMaterial({ map: textures().darkHull, color: 0xd2dcee, metalness: 0.7, roughness: 0.42, emissive: 0x101a2e, emissiveIntensity: 0.8, envMapIntensity: 1.1 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x111827, metalness: 0.9, roughness: 0.42 });
  const redMat = new THREE.MeshStandardMaterial({ color: 0x7f1d1d, metalness: 0.7, roughness: 0.4 });
  const hull = new THREE.Mesh(new THREE.BoxGeometry(46, 15, 130), hullMat);
  g.add(hull);
  const bow = new THREE.Mesh(new THREE.CylinderGeometry(2, 16, 44, 4), hullMat);
  bow.rotation.x = Math.PI / 2; bow.rotation.y = Math.PI / 4;
  bow.scale.set(1.5, 1, 0.55); bow.position.z = -86; g.add(bow);
  const spine = new THREE.Mesh(new THREE.BoxGeometry(16, 8, 96), darkMat);
  spine.position.set(0, 11, -4); g.add(spine);
  const bridge = new THREE.Mesh(new THREE.BoxGeometry(20, 16, 18), hullMat);
  bridge.position.set(0, 20, 34); g.add(bridge);
  const bridgeGlass = new THREE.Mesh(new THREE.BoxGeometry(18, 4.5, 1.5),
    new THREE.MeshBasicMaterial({ color: 0xff7847 }));
  bridgeGlass.position.set(0, 23, 24.6); g.add(bridgeGlass);
  for (const side of [-1, 1]) {
    const wing = new THREE.Mesh(new THREE.BoxGeometry(52, 5, 34), redMat);
    wing.position.set(44 * side, -3, 26);
    wing.rotation.z = -0.14 * side;
    g.add(wing);
    const pod = new THREE.Mesh(new THREE.CylinderGeometry(6, 7.5, 52, 10), darkMat);
    pod.rotation.x = Math.PI / 2;
    pod.position.set(66 * side, -6, 26);
    g.add(pod);
    const engine = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture('rgba(255,180,120,1)', 'rgba(249,115,22,0.6)'),
      blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    engine.scale.set(26, 26, 1);
    engine.position.set(66 * side, -6, 54);
    g.add(engine);
    for (let i = 0; i < 3; i++) {
      const turret = new THREE.Mesh(new THREE.SphereGeometry(4.4, 10, 8), darkMat);
      turret.position.set(16 * side, 9, -44 + i * 30);
      g.add(turret);
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1, 15, 6), darkMat);
      barrel.rotation.x = Math.PI / 2 - 0.35;
      barrel.position.set(16 * side, 12, -52 + i * 30);
      g.add(barrel);
    }
    // Running lights along the hull.
    for (let i = 0; i < 7; i++) {
      const light = new THREE.Mesh(new THREE.SphereGeometry(0.85, 6, 6),
        new THREE.MeshBasicMaterial({ color: i % 2 ? 0xffb020 : 0x67e8f9 }));
      light.position.set(23.4 * side, 3.5, -52 + i * 17);
      g.add(light);
    }
  }
  const core = new THREE.Mesh(new THREE.SphereGeometry(7.5, 18, 14),
    new THREE.MeshBasicMaterial({ color: 0xff3b30 }));
  core.position.set(0, -2, -58);
  g.add(core);
  const coreGlow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture('rgba(255,140,120,1)', 'rgba(239,68,68,0.55)'),
    blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  coreGlow.scale.set(58, 58, 1); coreGlow.position.copy(core.position); g.add(coreGlow);
  const shield = new THREE.Mesh(new THREE.SphereGeometry(86, 24, 16),
    new THREE.MeshBasicMaterial({
      color: 0x38bdf8, transparent: true, opacity: 0.07,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  shield.scale.set(1.15, 0.62, 1.25);
  g.add(shield);
  // Core point light + emissive spine strips so the boss reads against space.
  const coreLight = new THREE.PointLight(0xff5040, 9000, 420, 1.8);
  coreLight.position.set(0, 6, -52);
  g.add(coreLight);
  for (const side of [-1, 1]) {
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.9, 104),
      new THREE.MeshBasicMaterial({ color: 0xff7847 }));
    strip.position.set(23.3 * side, -4.5, 0);
    g.add(strip);
  }
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  g.userData = { bodyMat: hullMat, core, coreGlow, shield };
  return g;
}

// ------------------------------------------------------------- space ----
