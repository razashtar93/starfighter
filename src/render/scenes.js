// Zone scene construction: the space sector (asteroid belt, sun, moon,
// gates) and the Verdania surface (terrain, ocean, fields, settlements).
// Builders only assemble static scenery; per-frame sync lives in world.js.
import * as THREE from 'three';
import { WORLD, terrainHeight, biomeAt, fbm, hash2, LOD, TERRAIN_GRID, terrainErosionAt, ATMOSPHERE } from '../content/config.js?v=3.4.0';
import { textures, skyMaterial, waterMaterial, cloudLayer, addWind,
  bakeVerticalAO, sunDirection, canvasTexture, crepuscularRays } from './gfx.js?v=3.4.0';
import { glowTexture } from './models/procedural.js?v=3.4.0';

export function planetTexture() {
  return canvasTexture(1024, 512, (g, w, h) => {
    const img = g.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const nx = x / w * 6, ny = y / h * 3;
        const cont = fbm(nx + 7.3, ny + 2.9, 5);
        const moist = fbm(nx * 1.4 + 13.1, ny * 1.4 + 3.7, 3);
        const polar = Math.abs(y / h - 0.5) * 2;
        let r, gg, b;
        if (polar > 0.86) { r = 240; gg = 246; b = 252; }
        else if (cont < 0.47) { // ocean, deeper = darker
          const t = cont / 0.47;
          r = 14 + 26 * t; gg = 62 + 66 * t; b = 128 + 70 * t;
        } else if (cont < 0.5) { r = 222; gg = 199; b = 140; } // beach
        else if (moist > 0.55) { r = 34; gg = 104; b = 46; }   // forest
        else if (moist < 0.4) { r = 196; gg = 152; b = 88; }   // desert
        else { r = 84; gg = 140; b = 62; }                     // grass
        const i = (y * w + x) * 4;
        img.data[i] = r; img.data[i + 1] = gg; img.data[i + 2] = b; img.data[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    // Cloud swirls.
    g.globalAlpha = 0.5;
    g.fillStyle = '#ffffff';
    for (let i = 0; i < 260; i++) {
      const x = hash2(i, 3) * w, y = hash2(i, 7) * h;
      const rw = 24 + hash2(i, 11) * 90;
      g.beginPath();
      g.ellipse(x, y, rw, rw * 0.22, hash2(i, 13) * 0.6 - 0.3, 0, Math.PI * 2);
      g.fill();
    }
    g.globalAlpha = 1;
  });
}

export function buildSpaceScene(sim, env) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x02040c);
  if (env) scene.environment = env; // baked light probe for PBR reflections
  scene.add(new THREE.AmbientLight(0x9db4d8, 1.05));
  const sunLight = new THREE.DirectionalLight(0xfff2d8, 2.6);
  sunLight.position.set(-700, 420, -900);
  scene.add(sunLight);
  const fill = new THREE.DirectionalLight(0x60a5fa, 0.95);
  fill.position.set(500, -300, 600);
  scene.add(fill);

  // Starfield, two depths.
  for (const [count, radius, size] of [[2600, 3200, 2.2], [1400, 2400, 3.4]]) {
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const theta = hash2(i, count) * Math.PI * 2;
      const phi = Math.acos(2 * hash2(i, count + 1) - 1);
      pos[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
      pos[i * 3 + 1] = radius * Math.cos(phi);
      pos[i * 3 + 2] = radius * Math.sin(phi) * Math.sin(theta);
      const tint = hash2(i, count + 2);
      col[i * 3] = 0.75 + tint * 0.25;
      col[i * 3 + 1] = 0.8 + tint * 0.15;
      col[i * 3 + 2] = 1;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    scene.add(new THREE.Points(geo, new THREE.PointsMaterial({
      size, sizeAttenuation: false, vertexColors: true, depthWrite: false,
      map: textures().softDot, transparent: true, blending: THREE.AdditiveBlending })));
  }
  // Milky-way band: dense faint stars along a tilted galactic plane.
  {
    const count = 2200, pos = new Float32Array(count * 3), col = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const a = hash2(i, 211) * Math.PI * 2;
      const spread = (hash2(i, 223) + hash2(i, 227) - 1) * 0.16;
      const r = 3050;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      pos[i * 3] = x;
      pos[i * 3 + 1] = Math.sin(a * 1.0 + 0.7) * r * 0.42 + spread * r;
      pos[i * 3 + 2] = z;
      const b = 0.25 + hash2(i, 229) * 0.5;
      col[i * 3] = b * 0.9; col[i * 3 + 1] = b * 0.95; col[i * 3 + 2] = b * 1.1;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    scene.add(new THREE.Points(geo, new THREE.PointsMaterial({
      size: 2.6, sizeAttenuation: false, vertexColors: true, depthWrite: false,
      map: textures().softDot, transparent: true, blending: THREE.AdditiveBlending, opacity: 0.8 })));
  }
  // Nebula glows.
  const nebulaColors = [
    ['rgba(147,51,234,0.34)', -1500, 500, -2100, 1900],
    ['rgba(14,116,233,0.30)', 1700, -350, -1900, 1700],
    ['rgba(219,39,119,0.22)', 300, 900, -2400, 1500],
    ['rgba(20,184,166,0.20)', -1900, -700, 900, 1600],
  ];
  for (const [color, x, y, z, s] of nebulaColors) {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture(color, 'rgba(0,0,0,0)'),
      blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    sprite.position.set(x, y, z);
    sprite.scale.set(s, s * 0.72, 1);
    scene.add(sprite);
  }
  // Sun with layered glow.
  const sun = new THREE.Group();
  const sunCore = new THREE.Mesh(new THREE.SphereGeometry(90, 24, 18),
    new THREE.MeshBasicMaterial({ color: 0xfff7dd }));
  sun.add(sunCore);
  for (const [s, opacity] of [[560, 0.95], [1150, 0.5]]) {
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture('rgba(255,244,200,1)', 'rgba(251,191,36,0.55)'),
      blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity }));
    glow.scale.set(s, s, 1);
    sun.add(glow);
  }
  sun.position.set(-1500, 900, -1950);
  scene.add(sun);
  // Moon with craters.
  const moonTex = canvasTexture(512, 256, (g, w, h) => {
    g.fillStyle = '#b8bcc4'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) {
      const x = hash2(i, 21) * w, y = hash2(i, 23) * h, r = 2 + hash2(i, 29) * 16;
      g.fillStyle = hash2(i, 31) > 0.5 ? 'rgba(90,95,108,0.5)' : 'rgba(215,220,228,0.5)';
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    }
  });
  const moon = new THREE.Mesh(new THREE.SphereGeometry(130, 32, 24),
    new THREE.MeshStandardMaterial({ map: moonTex, bumpMap: moonTex, bumpScale: 2.2, roughness: 1, metalness: 0 }));
  moon.position.set(1250, 520, -1500);
  scene.add(moon);
  // The planet below, with atmosphere shell.
  const planetBump = canvasTexture(512, 256, (g, w, h) => {
    const img = g.createImageData(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const cont = fbm(x / w * 6 + 7.3, y / h * 3 + 2.9, 5);
      const v = cont < 0.47 ? 70 : 120 + cont * 150;
      const i = (y * w + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  });
  planetBump.colorSpace = THREE.NoColorSpace;
  const planetTex = planetTexture();
  const planet = new THREE.Mesh(new THREE.SphereGeometry(560, 64, 44),
    new THREE.MeshStandardMaterial({ map: planetTex, bumpMap: planetBump, bumpScale: 4,
      emissive: 0xffffff, emissiveMap: planetTex, emissiveIntensity: 0.52,
      roughness: 0.62, metalness: 0.08, envMapIntensity: 0.5 }));
  planet.position.set(-140, -880, -420);
  scene.add(planet);
  // Separate cloud shell drifting over the surface.
  const cloudShellTex = canvasTexture(1024, 512, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    for (let i = 0; i < 420; i++) {
      const x = hash2(i, 233) * w, y = hash2(i, 239) * h;
      const rw = 26 + hash2(i, 241) * 110;
      const grad = g.createRadialGradient(x, y, 2, x, y, rw);
      grad.addColorStop(0, 'rgba(255,255,255,0.5)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grad;
      g.beginPath(); g.ellipse(x, y, rw, rw * 0.3, hash2(i, 251) * 0.7 - 0.35, 0, Math.PI * 2); g.fill();
    }
  });
  const cloudShell = new THREE.Mesh(new THREE.SphereGeometry(572, 48, 32),
    new THREE.MeshStandardMaterial({ map: cloudShellTex, transparent: true, opacity: 0.75, depthWrite: false, roughness: 1 }));
  cloudShell.position.copy(planet.position);
  scene.add(cloudShell);
  const atmosphere = new THREE.Mesh(new THREE.SphereGeometry(585, 48, 32),
    new THREE.ShaderMaterial({
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
      side: THREE.BackSide,
      vertexShader: `varying vec3 vN; void main(){ vN = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `varying vec3 vN; void main(){
        float intensity = pow(clamp(0.72 - dot(vN, vec3(0.0,0.0,1.0)), 0.0, 1.0), 2.4);
        gl_FragColor = vec4(0.3, 0.62, 1.0, 1.0) * intensity * 1.5; }`,
    }));
  atmosphere.position.copy(planet.position);
  scene.add(atmosphere);
  // Asteroid belt with LOD: near rocks use a noise-displaced detailed mesh,
  // far rocks a plain low-poly impostor. updateAsteroidLod() reassigns
  // instances by distance a few times a second (see render loop).
  const rockMat = new THREE.MeshStandardMaterial({ map: textures().rock, roughness: 0.95, metalness: 0.12, flatShading: true, envMapIntensity: 0.35 });
  const detailGeo = new THREE.IcosahedronGeometry(1, 2);
  {
    const pos = detailGeo.attributes.position;
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const n = fbm(v.x * 1.6 + 4.2, (v.y + v.z) * 1.6 + 8.1, 3);
      v.multiplyScalar(0.78 + n * 0.5);
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    detailGeo.computeVertexNormals();
  }
  const rocksNear = new THREE.InstancedMesh(detailGeo, rockMat, sim.asteroids.length);
  const rocksFar = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), rockMat, sim.asteroids.length);
  for (const mesh of [rocksNear, rocksFar]) {
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const c = new THREE.Color();
    sim.asteroids.forEach((rock, i) => {
      const t = 0.72 + hash2(i, 257) * 0.5;
      c.setRGB(t, t * (0.92 + hash2(i, 263) * 0.12), t * 0.88);
      mesh.setColorAt(i, c);
    });
    scene.add(mesh);
  }
  // Descent gate.
  const gate = buildGate(0x22d3ee);
  gate.position.set(WORLD.descentGate.x, WORLD.descentGate.y, WORLD.descentGate.z);
  scene.add(gate);
  // Destructible-asteroid fragments (v3.3.0): one pooled instanced draw,
  // capped at 72 in the sim; world.js syncs matrices from sim fragments.
  const rockFragments = new THREE.InstancedMesh(
    new THREE.DodecahedronGeometry(1, 0), rockMat, 72);
  rockFragments.frustumCulled = false;
  rockFragments.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  rockFragments.count = 0;
  scene.add(rockFragments);
  scene.userData = { planet, cloudShell, moon, gate, rocksNear, rocksFar, rockFragments };
  return scene;
}

export function buildGate(color) {
  const g = new THREE.Group();
  const ring = new THREE.Mesh(new THREE.TorusGeometry(38, 2.2, 10, 48),
    new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.9, roughness: 0.3, emissive: color, emissiveIntensity: 0.35 }));
  g.add(ring);
  const inner = new THREE.Mesh(new THREE.TorusGeometry(32, 0.9, 8, 48),
    new THREE.MeshBasicMaterial({ color }));
  g.add(inner);
  const disc = new THREE.Mesh(new THREE.CircleGeometry(31, 40),
    new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.13,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  g.add(disc);
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4;
    const light = new THREE.Mesh(new THREE.SphereGeometry(1.7, 8, 8),
      new THREE.MeshBasicMaterial({ color }));
    light.position.set(Math.cos(a) * 38, Math.sin(a) * 38, 0);
    g.add(light);
  }
  const gateLight = new THREE.PointLight(color, 2600, 320, 1.8);
  g.add(gateLight);
  g.userData = { ring, inner, disc };
  return g;
}

// ------------------------------------------------------------ planet ----
export function buildPlanetScene(env) {
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x9fc3e8, 1250, 3400);
  if (env) scene.environment = env;
  const tex = textures();
  // Sky shader dome with sun disc + halo (gfx.js).
  const sky = new THREE.Mesh(new THREE.SphereGeometry(3400, 32, 20), skyMaterial());
  scene.add(sky);
  scene.add(new THREE.HemisphereLight(0xbfe3ff, 0x3f6034, 0.75));
  // Sun with real-time shadows; the shadow camera is a tight box that
  // follows the player (updated in render), so resolution stays crisp
  // where it matters and nothing far away pays for it.
  const sunLight = new THREE.DirectionalLight(0xfff3da, 2.5);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.left = -420; sunLight.shadow.camera.right = 420;
  sunLight.shadow.camera.top = 420; sunLight.shadow.camera.bottom = -420;
  sunLight.shadow.camera.near = 100; sunLight.shadow.camera.far = 2600;
  sunLight.shadow.bias = -0.0004;
  sunLight.shadow.normalBias = 2.4;
  scene.add(sunLight, sunLight.target);
  const sunSprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture('rgba(255,250,220,1)', 'rgba(253,224,71,0.5)'),
    blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
  sunSprite.scale.set(620, 620, 1);
  sunSprite.position.copy(sunDirection).multiplyScalar(3000);
  scene.add(sunSprite);
  // Moon in the daytime sky.
  const moon = new THREE.Mesh(new THREE.SphereGeometry(150, 24, 18),
    new THREE.MeshBasicMaterial({ color: 0xe8edf4, fog: false, transparent: true, opacity: 0.85 }));
  moon.position.set(1900, 1250, -2100);
  scene.add(moon);

  // Terrain: biome vertex colors blended by slope/height, a mipmapped
  // detail texture for close-up grain (far away the GPU picks a tiny mip,
  // so no shimmer), bump from the same detail, and baked ambient occlusion
  // in the vertex colors (valleys and cliff bases are pre-darkened —
  // precomputed lighting, zero per-frame cost).
  const size = WORLD.planetSize;
  // Mesh built from the baked TERRAIN_GRID nodes with the exact triangle
  // diagonal terrainHeight() interpolates (config.js), so the visual
  // surface and the collision surface are identical (v3.3.0).
  const { segments: seg, step, nodes, heights } = TERRAIN_GRID;
  const terrainGeo = new THREE.BufferGeometry();
  {
    const positions = new Float32Array(nodes * nodes * 3);
    const uvs = new Float32Array(nodes * nodes * 2);
    const colors = new Float32Array(nodes * nodes * 3);
    const rockCol = [0.36, 0.33, 0.34], wetSand = [0.62, 0.52, 0.36];
    const strataLight = [0.52, 0.46, 0.42], strataDark = [0.24, 0.22, 0.25];
    const nodeH = (i, j) => heights[
      Math.max(0, Math.min(nodes - 1, j)) * nodes + Math.max(0, Math.min(nodes - 1, i))];
    for (let j = 0; j < nodes; j++) {
      for (let i = 0; i < nodes; i++) {
        const idx = j * nodes + i;
        const x = -size / 2 + i * step, z = -size / 2 + j * step;
        const h = heights[idx];
        positions[idx * 3] = x; positions[idx * 3 + 1] = h; positions[idx * 3 + 2] = z;
        uvs[idx * 2] = i / seg; uvs[idx * 2 + 1] = j / seg;
        const gx = (nodeH(i + 1, j) - nodeH(i - 1, j)) / (2 * step);
        const gz = (nodeH(i, j + 1) - nodeH(i, j - 1)) / (2 * step);
        const slope = Math.hypot(gx, gz);
        const biome = biomeAt(x, z, h, slope);
        let [r, g, b] = biome.color;
        const ero = terrainErosionAt(x, z);
        // Steep ground becomes exposed rock whatever the biome says.
        const rockMix = Math.max(0, Math.min(1, (slope - 0.45) * 1.15));
        r += (rockCol[0] - r) * rockMix; g += (rockCol[1] - g) * rockMix; b += (rockCol[2] - b) * rockMix;
        // Strata bands on high rock: layered stone, light/dark benches.
        if (h > 48 && biome.name !== 'snow') {
          const band = 0.5 + 0.5 * Math.sin(h * 0.32 + ero.ridge * 2.2);
          const mixAmt = Math.min(1, (h - 48) / 45) * 0.55;
          const sr = strataDark[0] + (strataLight[0] - strataDark[0]) * band;
          const sg = strataDark[1] + (strataLight[1] - strataDark[1]) * band;
          const sb = strataDark[2] + (strataLight[2] - strataDark[2]) * band;
          r += (sr - r) * mixAmt; g += (sg - g) * mixAmt; b += (sb - b) * mixAmt;
        }
        // Snow only where it can rest: fade it off steep faces even
        // above the snowline, brighten gentle crests.
        if (h > 92) {
          const snowAmt = Math.max(0, Math.min(1, (h - 92) / 26))
            * Math.max(0, Math.min(1, 1.25 - slope * 0.95));
          r += (0.95 - r) * snowAmt; g += (0.97 - g) * snowAmt; b += (1.0 - b) * snowAmt;
        }
        // Wet sand band at the waterline.
        if (h > 0.2 && h < 1.9) {
          const t = 1 - Math.abs(h - 1.0) / 0.9;
          r += (wetSand[0] - r) * t * 0.7; g += (wetSand[1] - g) * t * 0.7; b += (wetSand[2] - b) * t * 0.7;
        }
        // Baked AO from grid neighbors; gully channels run darker/wetter
        // (water stains), crest lines catch a highlight.
        const avg = (nodeH(i + 4, j) + nodeH(i - 4, j) + nodeH(i, j + 4) + nodeH(i, j - 4)) / 4;
        const ao = Math.max(0.58, Math.min(1.08, 1 + (h - avg) * 0.014));
        const tone = 0.9 + fbm(x / size * 16 + 3.3, z / size * 16 + 9.1, 3) * 0.22;
        const gullyShade = 1 - ero.gully * 0.42;
        const crestLight = 1 + ero.mountain * Math.max(0, ero.ridge - 0.72) * 0.35;
        const shade = ao * tone * gullyShade * crestLight;
        colors[idx * 3] = r * shade;
        colors[idx * 3 + 1] = g * shade;
        colors[idx * 3 + 2] = b * shade * (1 + ero.gully * 0.08);
      }
    }
    const indices = new Uint32Array(seg * seg * 6);
    let k = 0;
    for (let j = 0; j < seg; j++) {
      for (let i = 0; i < seg; i++) {
        const a = j * nodes + i, b = a + 1, c = a + nodes, d = c + 1;
        indices[k++] = a; indices[k++] = c; indices[k++] = b;
        indices[k++] = b; indices[k++] = c; indices[k++] = d;
      }
    }
    terrainGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    terrainGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    terrainGeo.setIndex(new THREE.BufferAttribute(indices, 1));
    terrainGeo.computeVertexNormals();
  }
  const terrain = new THREE.Mesh(terrainGeo, new THREE.MeshStandardMaterial({
    vertexColors: true, map: tex.detail, bumpMap: tex.detail, bumpScale: 0.9,
    roughness: 0.96, metalness: 0.0, envMapIntensity: 0.25 }));
  terrain.receiveShadow = true;
  scene.add(terrain);

  // Crepuscular rays (v3.3.0): shafts anchored over high crest points,
  // pouring along the sun direction through ridge/cloud gaps. Anchors
  // are picked once here (prewarm); world.js quality-gates count and
  // intensity. Fields/lakes below stay readable: alpha is low and the
  // shafts fade out before they reach the ground.
  const rayAnchors = [];
  {
    const candidates = [];
    for (let x = -1150; x <= 850; x += 90) {
      for (let z = -1100; z <= 450; z += 90) {
        const h = terrainHeight(x, z);
        if (h > 74) candidates.push({ x, z, h, score: h + hash2(x, z) * 55 });
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    for (const c of candidates) {
      if (rayAnchors.length >= ATMOSPHERE.rayCount) break;
      if (rayAnchors.some((a) => Math.hypot(a.cx - c.x, a.cz - c.z) < 210)) continue;
      rayAnchors.push({
        cx: c.x, cz: c.z,
        x: c.x + sunDirection.x * 240,
        y: Math.max(c.h + 185, 315),
        z: c.z + sunDirection.z * 240,
        width: 24 + hash2(c.z, c.x) * 30,
        length: 420 + hash2(c.x * 3, c.z) * 110,
        seed: hash2(c.x, c.z * 7) * 10,
      });
    }
  }
  const rays = crepuscularRays(rayAnchors);
  scene.add(rays);

  // Ocean + river: animated shader water (waves, fresnel, sun glints,
  // shoreline foam from the baked heightmap).
  const ocean = new THREE.Mesh(new THREE.PlaneGeometry(size, size), waterMaterial());
  ocean.rotation.x = -Math.PI / 2;
  ocean.position.y = 1.0;
  ocean.renderOrder = 2;
  scene.add(ocean);

  // Forests with LOD. Near trees: trunk + two wind-swayed canopy layers
  // with baked AO and per-instance color. Far trees: one-cone impostors.
  // updateTreeLod() reassigns instances by distance a few times a second.
  const treeSpots = [];
  let guard = 0;
  while (treeSpots.length < 2600 && guard++ < 34000) {
    const x = (hash2(guard, 41) - 0.5) * (size - 160);
    const z = (hash2(guard, 43) - 0.5) * (size - 160);
    const h = terrainHeight(x, z);
    if (h < 3 || h > 56) continue;
    const biome = biomeAt(x, z, h).name;
    if (biome !== 'forest' && !(biome === 'grass' && hash2(guard, 47) > 0.7)) continue;
    if (Math.hypot(x - 240, z + 420) < 200) continue; // keep the base clear
    treeSpots.push({ x, y: h, z, s: 0.95 + hash2(guard, 53) * 1.15,
      pine: hash2(guard, 59) > 0.45, rot: hash2(guard, 61) * Math.PI * 2,
      tint: 0.78 + hash2(guard, 269) * 0.45 });
  }
  const trunkMat = new THREE.MeshStandardMaterial({ map: tex.bark, roughness: 1 });
  const canopyMat = addWind(new THREE.MeshStandardMaterial({
    map: tex.foliage, vertexColors: true, roughness: 0.95, envMapIntensity: 0.3 }), 0.55, 13);
  const canopy2Mat = addWind(new THREE.MeshStandardMaterial({
    map: tex.foliage, color: 0xbfe3c8, vertexColors: true, roughness: 0.95, envMapIntensity: 0.3 }), 0.7, 9);
  const impostorMat = new THREE.MeshStandardMaterial({
    map: tex.foliage, color: 0x9fc4a8, roughness: 1, flatShading: true });
  const maxTrees = treeSpots.length;
  const trunkMesh = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.5, 0.9, 6.5, 7), trunkMat, maxTrees);
  const canopyMesh = new THREE.InstancedMesh(
    bakeVerticalAO(new THREE.ConeGeometry(4.8, 13, 9), 0.5), canopyMat, maxTrees);
  const canopy2Mesh = new THREE.InstancedMesh(
    bakeVerticalAO(new THREE.ConeGeometry(3.3, 9.5, 9), 0.4), canopy2Mat, maxTrees);
  const impostorMesh = new THREE.InstancedMesh(
    new THREE.ConeGeometry(5.4, 17, 6), impostorMat, maxTrees);
  for (const mesh of [trunkMesh, canopyMesh, canopy2Mesh, impostorMesh]) {
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const c = new THREE.Color();
    treeSpots.forEach((t, i) => {
      c.setRGB(t.tint * 0.9, t.tint, t.tint * 0.92);
      mesh.setColorAt(i, c);
    });
    scene.add(mesh);
  }
  canopyMesh.castShadow = true;
  canopy2Mesh.castShadow = true;

  // Ground props, distance-culled as one LOD group: bushes, desert cacti,
  // scattered rocks. Only instances near the player are drawn.
  const bushSpots = [], cactusSpots = [], rockSpots = [];
  guard = 0;
  while ((bushSpots.length < 900 || cactusSpots.length < 130 || rockSpots.length < 460) && guard++ < 26000) {
    const x = (hash2(guard, 271) - 0.5) * (size - 120);
    const z = (hash2(guard, 277) - 0.5) * (size - 120);
    const h = terrainHeight(x, z);
    if (h < 2.2) continue;
    const biome = biomeAt(x, z, h).name;
    if ((biome === 'forest' || biome === 'grass') && bushSpots.length < 900 && hash2(guard, 281) > 0.35) {
      bushSpots.push({ x, y: h, z, s: 1.4 + hash2(guard, 283) * 2.4, rot: hash2(guard, 293) * 6.3, tint: 0.75 + hash2(guard, 307) * 0.5 });
    } else if (biome === 'desert' && cactusSpots.length < 130 && hash2(guard, 363) > 0.4) {
      cactusSpots.push({ x, y: h, z, s: 0.8 + hash2(guard, 311) * 0.9, rot: hash2(guard, 313) * 6.3 });
    }
    if (rockSpots.length < 460 && hash2(guard, 317) > 0.55) {
      rockSpots.push({ x, y: h, z, s: 1.6 + hash2(guard, 331) * 6.5, rot: hash2(guard, 337) * 6.3, tint: 0.8 + hash2(guard, 347) * 0.4 });
    }
  }
  const bushMesh = new THREE.InstancedMesh(
    bakeVerticalAO(new THREE.IcosahedronGeometry(1.6, 1), 0.55),
    addWind(new THREE.MeshStandardMaterial({ map: tex.foliage, vertexColors: true, roughness: 1 }), 0.16, 3),
    Math.max(1, bushSpots.length));
  const cactusMesh = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.55, 0.7, 5.2, 8),
    new THREE.MeshStandardMaterial({ color: 0x2e7d46, roughness: 0.85 }), Math.max(1, cactusSpots.length));
  const cactusArmMesh = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.34, 0.4, 2.4, 7),
    cactusMesh.material, Math.max(1, cactusSpots.length));
  const rockMesh = new THREE.InstancedMesh(
    new THREE.DodecahedronGeometry(1, 0),
    new THREE.MeshStandardMaterial({ map: tex.rock, roughness: 1, flatShading: true }),
    Math.max(1, rockSpots.length));
  for (const mesh of [bushMesh, cactusMesh, cactusArmMesh, rockMesh]) {
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = true;
    scene.add(mesh);
  }
  {
    const c = new THREE.Color();
    bushSpots.forEach((t, i) => { c.setRGB(t.tint * 0.85, t.tint, t.tint * 0.85); bushMesh.setColorAt(i, c); });
    rockSpots.forEach((t, i) => { c.setScalar(t.tint); rockMesh.setColorAt(i, c); });
  }
  // Wildflower dots in grassland (one Points draw, distance-faded by size).
  {
    const pts = [];
    guard = 0;
    while (pts.length < 900 && guard++ < 16000) {
      const x = (hash2(guard, 349) - 0.5) * (size - 160);
      const z = (hash2(guard, 353) - 0.5) * (size - 160);
      const h = terrainHeight(x, z);
      if (h < 3 || h > 40 || biomeAt(x, z, h).name !== 'grass') continue;
      pts.push(x, h + 0.9, z);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts), 3));
    const flowers = new THREE.Points(geo, new THREE.PointsMaterial({
      color: 0xffd166, size: 1.7, map: tex.softDot, transparent: true,
      depthWrite: false, opacity: 0.9 }));
    flowers.frustumCulled = false;
    scene.add(flowers);
  }

  // Clouds: billboard impostors in a single instanced draw call.
  const clouds = cloudLayer(170, size);
  scene.add(clouds);

  // Enemy base: hangars, towers, runway near the main turret cluster.
  // Window glow is baked into an emissive texture instead of 20 meshes.
  const base = new THREE.Group();
  const baseY = terrainHeight(240, -420);
  const concrete = new THREE.MeshStandardMaterial({ map: tex.concrete, roughness: 0.92, envMapIntensity: 0.3 });
  const windowTex = canvasTexture(256, 128, (g, w, h) => {
    g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
    for (let r = 0; r < 3; r++) for (let i = 0; i < 7; i++) {
      g.fillStyle = hash2(r * 7 + i, 359) > 0.3 ? '#fde68a' : '#3a2f16';
      g.fillRect(14 + i * 34, 18 + r * 38, 20, 13);
    }
  });
  const pad = new THREE.Mesh(new THREE.CylinderGeometry(95, 95, 2.5, 28), concrete);
  pad.position.set(240, baseY + 1, -420);
  pad.receiveShadow = true;
  base.add(pad);
  const runway = new THREE.Mesh(new THREE.BoxGeometry(34, 1.6, 340),
    new THREE.MeshStandardMaterial({ map: tex.runway, roughness: 0.95 }));
  runway.position.set(60, terrainHeight(60, -380) + 1.2, -380);
  runway.receiveShadow = true;
  base.add(runway);
  const buildings = [
    [330, -350, 46, 20, 30], [160, -510, 38, 26, 34], [380, -480, 30, 34, 26],
    [120, -330, 26, 16, 44], [300, -560, 52, 15, 28],
  ];
  for (const [x, z, w, h, d] of buildings) {
    const gy = terrainHeight(x, z);
    const b = new THREE.Mesh(bakeVerticalAO(new THREE.BoxGeometry(w, h, d), 0.35),
      new THREE.MeshStandardMaterial({ map: tex.darkHull, color: 0xc4cfdd, vertexColors: true,
        metalness: 0.55, roughness: 0.5, emissive: 0xffffff, emissiveMap: windowTex,
        emissiveIntensity: 0.85, envMapIntensity: 0.6 }));
    b.position.set(x, gy + h / 2, z);
    b.castShadow = true; b.receiveShadow = true;
    base.add(b);
    const roof = new THREE.Mesh(new THREE.CylinderGeometry(d / 2, d / 2, w, 14, 1, false, 0, Math.PI),
      new THREE.MeshStandardMaterial({ color: 0x7d8ea6, metalness: 0.6, roughness: 0.45, side: THREE.DoubleSide, envMapIntensity: 0.7 }));
    roof.rotation.z = Math.PI / 2;
    roof.rotation.y = Math.PI / 2;
    roof.position.set(x, gy + h, z);
    roof.castShadow = true;
    base.add(roof);
  }
  const tower = new THREE.Mesh(new THREE.CylinderGeometry(5, 7, 52, 12), concrete);
  tower.position.set(420, terrainHeight(420, -380) + 26, -380);
  tower.castShadow = true;
  base.add(tower);
  const towerTop = new THREE.Mesh(new THREE.CylinderGeometry(10, 8, 9, 12),
    new THREE.MeshStandardMaterial({ color: 0x0ea5e9, metalness: 0.7, roughness: 0.2, emissive: 0x075985, emissiveIntensity: 0.55, envMapIntensity: 1.2 }));
  towerTop.position.set(420, terrainHeight(420, -380) + 56, -380);
  towerTop.castShadow = true;
  base.add(towerTop);
  const beacon = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture('rgba(255,120,120,1)', 'rgba(239,68,68,0.5)'),
    blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  beacon.scale.set(16, 16, 1);
  beacon.position.set(420, terrainHeight(420, -380) + 64, -380);
  base.add(beacon);
  scene.add(base);
  // Settler evacuation convoy: little dome-rovers trundling away from base.
  const convoy = new THREE.Group();
  for (let i = 0; i < 5; i++) {
    const rover = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(7, 3.4, 11),
      new THREE.MeshStandardMaterial({ color: [0xf59e0b, 0x38bdf8, 0xf8fafc, 0x4ade80, 0xf472b6][i],
        metalness: 0.4, roughness: 0.5 }));
    body.position.y = 3;
    const domeTop = new THREE.Mesh(new THREE.SphereGeometry(3.1, 12, 8),
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.6, roughness: 0.3 }));
    domeTop.scale.y = 0.65; domeTop.position.y = 5.2;
    rover.add(body, domeTop);
    for (const [wx, wz] of [[-3.6, -3.8], [3.6, -3.8], [-3.6, 3.8], [3.6, 3.8]]) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 1.7, 1.2, 10),
        new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.9 }));
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(wx, 1.7, wz);
      rover.add(wheel);
    }
    const light = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture('rgba(255,240,200,1)', 'rgba(250,204,21,0.5)'),
      blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    light.scale.set(7, 7, 1); light.position.set(0, 3.4, -6.4);
    rover.add(light);
    rover.position.set(0, 0, i * 26);
    convoy.add(rover);
  }
  scene.add(convoy);

  // Verdania settlements: farm houses, glowing greenhouses in the fields,
  // fishing boats on the water — technology and nature side by side.
  {
    const houseMat = new THREE.MeshStandardMaterial({ color: 0xf3e5cf, roughness: 0.8 });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x9a4a2f, roughness: 0.75 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x9fe8c9, transparent: true,
      opacity: 0.55, emissive: 0x1d7a4d, emissiveIntensity: 0.55, roughness: 0.15, metalness: 0.1 });
    let placed = 0, guard2 = 0;
    while (placed < 14 && guard2++ < 4000) {
      const x = (hash2(guard2, 901) - 0.5) * 2100;
      const z = (hash2(guard2, 907) - 0.5) * 2100;
      const h = terrainHeight(x, z);
      const biome = biomeAt(x, z, h).name;
      if (h < 3 || h > 36 || !(biome.startsWith('field') || biome === 'grass')) continue;
      if (Math.hypot(x - 240, z + 420) < 260) continue;
      const g = new THREE.Group();
      if (placed % 3 === 2) { // greenhouse: glowing glass tunnel
        const gh = new THREE.Mesh(new THREE.CylinderGeometry(7, 7, 26, 12, 1, false, 0, Math.PI), glassMat);
        gh.rotation.z = Math.PI / 2; gh.rotation.y = Math.PI / 2;
        gh.position.y = 0.4;
        g.add(gh);
      } else { // farm house
        const walls = new THREE.Mesh(new THREE.BoxGeometry(13, 7, 10), houseMat);
        walls.position.y = 3.5;
        const roof = new THREE.Mesh(new THREE.ConeGeometry(9.5, 5.5, 4), roofMat);
        roof.rotation.y = Math.PI / 4; roof.position.y = 9.7; roof.scale.set(1.25, 1, 0.95);
        const win = new THREE.Mesh(new THREE.BoxGeometry(8, 2.2, 0.4),
          new THREE.MeshBasicMaterial({ color: 0xffd98a }));
        win.position.set(0, 3.6, -5.1);
        g.add(walls, roof, win);
      }
      g.position.set(x, h, z);
      g.rotation.y = hash2(guard2, 911) * Math.PI * 2;
      g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
      scene.add(g);
      placed++;
    }
    // Fishing boats: hull + mast + sail on ocean/lake water.
    const hullMat = new THREE.MeshStandardMaterial({ color: 0x7c4a2d, roughness: 0.8 });
    const sailMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, side: THREE.DoubleSide, roughness: 0.9 });
    let boats = 0; guard2 = 0;
    while (boats < 8 && guard2++ < 6000) {
      const x = (hash2(guard2, 1009) - 0.5) * 2300;
      const z = (hash2(guard2, 1013) - 0.5) * 2300;
      if (terrainHeight(x, z) > -2) continue; // water only
      const g = new THREE.Group();
      const hull = new THREE.Mesh(new THREE.BoxGeometry(4.5, 2.2, 13), hullMat);
      hull.position.y = 0.8;
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 13, 6), hullMat);
      mast.position.y = 7;
      const sailShape = new THREE.Shape();
      sailShape.moveTo(0, 0); sailShape.lineTo(0, 10); sailShape.lineTo(6.5, 1); sailShape.closePath();
      const sail = new THREE.Mesh(new THREE.ShapeGeometry(sailShape), sailMat);
      sail.position.set(0.2, 2.2, 0); sail.rotation.y = Math.PI / 2;
      g.add(hull, mast, sail);
      g.position.set(x, 0.4, z);
      g.rotation.y = hash2(guard2, 1019) * Math.PI * 2;
      scene.add(g);
      boats++;
    }
  }
  // Ascent gate high above the far side.
  const gate = buildGate(0xfacc15);
  gate.position.set(WORLD.ascentGate.x, WORLD.ascentGate.y, WORLD.ascentGate.z);
  scene.add(gate);

  scene.userData = { clouds, gate, ocean, beacon, sunLight, convoy, rays, rayCount: rayAnchors.length,
    treeSpots, trunkMesh, canopyMesh, canopy2Mesh, impostorMesh,
    bushSpots, bushMesh, cactusSpots, cactusMesh, cactusArmMesh, rockSpots, rockMesh };
  return scene;
}

// -------------------------------------------------------------- world ----

// Sync pooled fragment instances from the sim (v3.3.0). One draw call,
// capped at 72 by the sim; tumble from fragment phase/spin.
const fragTmpM = new THREE.Matrix4();
const fragTmpQ = new THREE.Quaternion();
const fragTmpE = new THREE.Euler();
const fragTmpP = new THREE.Vector3();
const fragTmpS = new THREE.Vector3();
export function syncRockFragments(spaceScene, fragments) {
  const mesh = spaceScene?.userData.rockFragments;
  if (!mesh) return 0;
  const n = Math.min(fragments.length, 72);
  for (let i = 0; i < n; i++) {
    const f = fragments[i];
    fragTmpQ.setFromEuler(fragTmpE.set(f.phase, f.phase * 1.7, f.phase * 0.6));
    fragTmpP.set(f.x, f.y, f.z);
    fragTmpS.set(f.r, f.r * 0.8, f.r);
    fragTmpM.compose(fragTmpP, fragTmpQ, fragTmpS);
    mesh.setMatrixAt(i, fragTmpM);
  }
  mesh.count = n;
  mesh.instanceMatrix.needsUpdate = true;
  return n;
}
