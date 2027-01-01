// Dressed enemy capital models: real glTF hulls (assets.js) plus core,
// shield shell, glow and lights. Each returns null until its model has
// loaded, so world.js can keep the procedural fallback meanwhile.
import * as THREE from 'three';
import { makeModel } from './assets.js?v=3.4.0';
import { glowTexture } from './procedural.js?v=3.4.0';

export function buildSiphonTower() {
  const base = makeModel('baseLarge', 62, { byHeight: true });
  if (!base) return null;
  const g = new THREE.Group();
  base.scale.y = 1.5;
  g.add(base);
  const core = new THREE.Mesh(new THREE.SphereGeometry(7, 18, 14),
    new THREE.MeshBasicMaterial({ color: 0xff7a1a }));
  core.position.y = 26;
  g.add(core);
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 4.5, 190, 12, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xffa040, transparent: true, opacity: 0.35,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  beam.position.y = 120;
  g.add(beam);
  const shield = new THREE.Mesh(new THREE.SphereGeometry(46, 24, 16),
    new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.1,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  shield.scale.set(1, 1.25, 1);
  g.add(shield);
  const light = new THREE.PointLight(0xff7a1a, 9000, 380, 1.8);
  light.position.y = 26;
  g.add(light);
  g.userData = { bodyMats: base.userData.bodyMats, core, shield, beam };
  return g;
}

// Mid-size Gorgak crescent cruiser (half mothership class), shielded.
// Real model: Alien Crescent Cruiser by Jungle Jim (CC-BY); crescent
// blades face +Z, saucer dome up. Hull is 92 long (mothership is 210).
export function buildCrescent() {
  const hull = makeModel('crescent', 92);
  if (!hull) return null;
  for (const m of hull.userData.bodyMats) {
    m.envMapIntensity = 1.5;
    if ('metalness' in m) m.metalness = Math.min(m.metalness ?? 0.9, 0.72);
  }
  const g = new THREE.Group();
  g.add(hull);
  const core = new THREE.Mesh(new THREE.SphereGeometry(6, 16, 12),
    new THREE.MeshBasicMaterial({ color: 0xff7a1a }));
  core.position.set(0, 1, 34); // between the forward crescent blades
  g.add(core);
  const coreGlow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture('rgba(255,170,90,1)', 'rgba(249,115,22,0.55)'),
    blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  coreGlow.scale.set(46, 46, 1); coreGlow.position.copy(core.position); g.add(coreGlow);
  const shield = new THREE.Mesh(new THREE.SphereGeometry(56, 24, 16),
    new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.09,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  shield.scale.set(1.1, 0.45, 1.1); // flat saucer: shield hugs the disc
  g.add(shield);
  const light = new THREE.PointLight(0xff7a1a, 7000, 360, 1.8);
  light.position.copy(core.position);
  g.add(light);
  g.userData = { bodyMats: hull.userData.bodyMats, core, coreGlow, shield };
  return g;
}

// Capital ship: Tink's organic mothership (CC-BY, original orange eye
// cluster) scaled huge. Head/eyes face +Z, tail -Z. Dressed with shield
// shell, core glow on the eye cluster, dorsal turrets, tail engine glow.
export function buildCapitalShip() {
  const hull = makeModel('capital', 210);
  if (!hull) return null;
  for (const m of hull.userData.bodyMats) m.envMapIntensity = 1.05;
  const g = new THREE.Group();
  g.add(hull);
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x2a1c14, metalness: 0.4, roughness: 0.55 });
  for (const side of [-1, 1]) {
    // Tail engine glow (rear, -Z).
    const engine = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture('rgba(255,190,120,1)', 'rgba(249,115,22,0.6)'),
      blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    engine.scale.set(40, 40, 1);
    engine.position.set(16 * side, -8, -96);
    g.add(engine);
    // Dorsal turrets along the spine, barrels forward (+Z).
    for (let i = 0; i < 3; i++) {
      const turret = new THREE.Mesh(new THREE.SphereGeometry(6.5, 10, 8), darkMat);
      turret.position.set(26 * side, 30 - i * 6, 44 - i * 42);
      g.add(turret);
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.4, 22, 6), darkMat);
      barrel.rotation.x = Math.PI / 2 - 0.25;
      barrel.position.set(26 * side, 34 - i * 6, 56 - i * 42);
      g.add(barrel);
    }
  }
  // Core sits on the orange eye cluster at the head (+Z).
  const core = new THREE.Mesh(new THREE.SphereGeometry(8, 18, 14),
    new THREE.MeshBasicMaterial({ color: 0xff6a1a }));
  core.position.set(0, 8, 84);
  g.add(core);
  const coreGlow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture('rgba(255,170,90,1)', 'rgba(249,115,22,0.55)'),
    blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  coreGlow.scale.set(76, 76, 1); coreGlow.position.copy(core.position); g.add(coreGlow);
  const shield = new THREE.Mesh(new THREE.SphereGeometry(104, 28, 18),
    new THREE.ShaderMaterial({
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: { uFlash: { value: 0.35 }, uTime: { value: 0 } },
      vertexShader: `varying vec3 vN; varying vec3 vW;
        void main(){ vN = normalize(mat3(modelMatrix) * normal);
          vec4 wp = modelMatrix * vec4(position, 1.0); vW = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp; }`,
      fragmentShader: `uniform float uFlash; uniform float uTime;
        varying vec3 vN; varying vec3 vW;
        void main(){
          vec3 V = normalize(cameraPosition - vW);
          float fres = pow(clamp(1.0 - abs(dot(normalize(vN), V)), 0.0, 1.0), 2.0);
          float hex = 0.8 + 0.2 * sin(vW.x * 0.55 + uTime * 3.0) * sin(vW.y * 0.55 - uTime * 2.0);
          gl_FragColor = vec4(vec3(0.3, 0.75, 1.0), fres * uFlash * hex);
        }`,
    }));
  shield.scale.set(0.92, 0.88, 1.02); // hull is ~184 wide, ~180 tall, 210 long
  g.add(shield);
  const coreLight = new THREE.PointLight(0xff7a2a, 12000, 520, 1.8);
  coreLight.position.set(0, 14, 92);
  g.add(coreLight);
  g.userData = { bodyMats: hull.userData.bodyMats, core, coreGlow, shield };
  return g;
}
