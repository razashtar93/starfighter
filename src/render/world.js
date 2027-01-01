// Three.js rendering: owns the renderer/camera, syncs meshes to the sim
// every frame (ship, Arrowheads, enemies, projectiles, particles, FX
// pools), LOD assignment and quality tiers. Reads the sim, never mutates
// it. Static scenery is built in scenes.js, fallback hulls in
// procedural.js, dressed capital models in enemy-models.js.
import * as THREE from 'three';
import { terrainHeight, hash2, LOD, lodLevel } from '../content/config.js?v=3.4.0';
import { textures, envTexture, createPostFX, gfxTime, sunDirection } from './gfx.js?v=3.4.0';
import { loadModels, makeModel, instancedPart, modelReady, loadedModelCount, modelSource } from './models/assets.js?v=3.4.0';
import { buildPlayerShip, buildDrone, buildFighter, buildTurret, buildBoss, applyEngineAnchors, ENGINE_ANCHORS_REAL, animateEngineFx } from './models/procedural.js?v=3.4.0';
import { buildSpaceScene, buildPlanetScene, syncRockFragments } from './scenes.js?v=3.4.0';
import { buildSiphonTower, buildCrescent, buildCapitalShip } from './models/enemy-models.js?v=3.4.0';
import { createFx } from './effects.js?v=3.4.0';
import { createChaseCamera, snapChaseCamera, chaseCameraStep, shipEuler, boltQuaternion } from '../sim/camera.js?v=3.4.0';
import { runPrewarmSteps } from '../sim/perf.js?v=3.4.0';
import { applyPlanetAssets } from './models/planet-assets.js?v=3.4.0';
import { createAtmosphereFx, createMenuFill } from './sky-fx.js?v=3.4.0';

const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), tmpC = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();
const tmpE = new THREE.Euler();
const tmpM = new THREE.Matrix4();
export function createWorld(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.14;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.info.autoReset = false; // QA reads total draw calls per frame
  // Baked environment probes (precomputed lighting) for PBR reflections.
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envSpace = pmrem.fromEquirectangular(envTexture('space')).texture;
  const envPlanet = pmrem.fromEquirectangular(envTexture('planet')).texture;
  const post = createPostFX(renderer);
  let postEnabled = true;
  const camera = new THREE.PerspectiveCamera(68, 1, 0.5, 8000);

  let spaceScene = null, planetScene = null;
  let currentAsteroids = [];
  const ship = buildPlayerShip();
  const enemyMeshes = new Map();
  const enemyPool = new Map(); // kind -> reusable meshes (no clone spikes on spawn)
  const seenEnemies = new Set(); // reused every frame, no allocation
  const chase = createChaseCamera(); // deadzone frame, see camera.js
  const atmosphereFx = createAtmosphereFx(ship); // rays + vapor cone (v3.3.0)
  const menuFill = createMenuFill(); // menu hero light (sky-fx.js)
  let shake = 0;
  let quality = 'auto'; // user setting: auto | low | medium | high
  let qualityTier = 0;  // auto tier: 0 balanced, 1 reduced, 2 low (perf.js)
  let pixelRatioCap = 1.75;

  const laserPool = [];
  const laserGeo = new THREE.CylinderGeometry(0.32, 0.32, 15, 6);
  const laserMat = new THREE.MeshBasicMaterial({ color: 0x7df9ff, blending: THREE.AdditiveBlending, transparent: true, opacity: 0.95, depthWrite: false });
  const laserGlowGeo = new THREE.CylinderGeometry(0.85, 0.85, 15, 8);
  const laserGlowMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee, blending: THREE.AdditiveBlending, transparent: true, opacity: 0.28, depthWrite: false });
  for (let i = 0; i < 70; i++) {
    const m = new THREE.Group();
    m.add(new THREE.Mesh(laserGeo, laserMat), new THREE.Mesh(laserGlowGeo, laserGlowMat));
    m.visible = false;
    laserPool.push(m);
  }
  const boltPool = [];
  const boltGeo = new THREE.SphereGeometry(1.15, 8, 8);
  const boltMat = new THREE.MeshBasicMaterial({ color: 0xff5040, blending: THREE.AdditiveBlending, transparent: true, opacity: 0.95, depthWrite: false });
  for (let i = 0; i < 90; i++) {
    const m = new THREE.Mesh(boltGeo, boltMat);
    m.visible = false;
    boltPool.push(m);
  }
  const fx = createFx();
  const { sparks, particles, smokeSys, smoke, emit, burst, stepParticles,
    flash, flashPool, explodeFx, fireballPool, shockPool, lightPool,
    debrisPool, chargeBall, chargeWave, ballPool, droneMeshes } = fx;
  const fxObjects = () => [ship, ...droneMeshes, chargeBall, chargeWave, ...ballPool, particles, smoke,
    ...laserPool, ...boltPool, ...flashPool, ...fireballPool, ...shockPool,
    ...lightPool, ...debrisPool];

  // Scenes build lazily per zone; prewarm() builds both on the menu.
  function ensureSpaceScene(sim) {
    currentAsteroids = sim.asteroids;
    if (!spaceScene) {
      spaceScene = buildSpaceScene(sim, envSpace);
      spaceScene.add(...fxObjects());
      updateAsteroidLod(sim.player);
    }
  }
  function ensurePlanetScene(sim) {
    if (!planetScene) {
      planetScene = buildPlanetScene(envPlanet);
      applyQualityToPlanet();
      atmosphereFx.setQuality(quality, qualityTier, planetScene);
      if (assetsApplied) { applyPlanetAssets(planetScene); lodTimer = 0; }
      updatePlanetLod(sim.player);
    }
  }
  function ensureScenes(sim) {
    if (sim.zone === 'planet') ensurePlanetScene(sim);
    else ensureSpaceScene(sim);
  }

  function attachTo(scene) {
    if (ship.parent !== scene) {
      scene.add(...fxObjects());
      for (const mesh of enemyMeshes.values()) scene.add(mesh);
    }
  }

  function resize() {
    const w = window.innerWidth, h = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, pixelRatioCap);
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    post.resize(Math.floor(w * dpr), Math.floor(h * dpr));
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  const lowTier = () => quality === 'low' || (quality === 'auto' && qualityTier >= 2);
  function applyQualityToPlanet() {
    if (!planetScene) return;
    const u = planetScene.userData;
    u.clouds.visible = !lowTier();
    u.sunLight.castShadow = !lowTier();
    const shadowSize = quality === 'high' ? 2048 : qualityTier >= 1 ? 1024 : 1536;
    if (u.sunLight.shadow.mapSize.x !== shadowSize) {
      u.sunLight.shadow.mapSize.set(shadowSize, shadowSize);
      if (u.sunLight.shadow.map) { u.sunLight.shadow.map.dispose(); u.sunLight.shadow.map = null; }
    }
  }
  function applyQuality() {
    // Fill rate is the phone killer: pixel-ratio cap first, then bloom,
    // then shadows. Balanced still looks like the full game.
    pixelRatioCap = quality === 'high' ? 2.5
      : quality === 'low' ? 1.25
      : quality === 'medium' ? 2
      : [1.75, 1.4, 1.25][qualityTier];
    postEnabled = !lowTier();
    resize();
    applyQualityToPlanet();
    atmosphereFx.setQuality(quality, qualityTier, planetScene);
    lodTimer = 0; // force LOD refresh at the new density
  }
  function setQuality(q) {
    quality = q;
    if (q === 'auto') qualityTier = 0;
    applyQuality();
  }
  // Adaptive step-down/up from the governor in main.js (auto mode only).
  function setQualityTier(tier) {
    if (quality !== 'auto' || tier === qualityTier) return;
    qualityTier = tier;
    applyQuality();
  }


  // --- LOD assignment: near = full mesh, far = impostor, tiny = culled.
  // Reassignment runs a few times a second, not per frame.
  let lodTimer = 0;
  let lastLodPos = { x: 1e9, y: 0, z: 0 };
  let lastLodZone = null;
  const density = () => (lowTier() ? 0.45 : qualityTier === 1 ? 0.75 : 1);
  function updateAsteroidLod(player) {
    if (!spaceScene) return;
    const u = spaceScene.userData;
    let near = 0, far = 0;
    const c = new THREE.Color();
    for (let i = 0; i < currentAsteroids.length; i++) {
      const rock = currentAsteroids[i];
      if (rock.alive === false) continue; // broken: path carved open
      const d = Math.hypot(rock.x - player.x, rock.y - player.y, rock.z - player.z);
      const level = lodLevel(d, LOD.asteroidNear, LOD.asteroidFar);
      const hpFrac = rock.maxHp ? Math.max(0, rock.hp / rock.maxHp) : 1;
      const shrink = 0.8 + 0.2 * hpFrac; // chipped down as it takes hits
      tmpA.set(rock.x, rock.y, rock.z);
      tmpQ.setFromEuler(tmpE.set(rock.phase, rock.phase * 1.7, rock.phase * 0.6));
      tmpB.set(rock.r * shrink, rock.r * shrink * (0.72 + hash2(i, 5) * 0.55), rock.r * shrink);
      tmpM.compose(tmpA, tmpQ, tmpB);
      // Crack/damage tint: darker and hotter as HP falls, flash on hit.
      const tint = 0.72 + hash2(i, 257) * 0.5;
      const flash = rock.flash || 0;
      c.setRGB(tint * (0.42 + 0.58 * hpFrac) + flash * 0.85,
        tint * (0.4 + 0.55 * hpFrac) + flash * 0.32,
        tint * 0.88 * (0.45 + 0.55 * hpFrac));
      if (level === 0) { u.rocksNear.setMatrixAt(near, tmpM); u.rocksNear.setColorAt(near++, c); }
      else { u.rocksFar.setMatrixAt(far, tmpM); u.rocksFar.setColorAt(far++, c); }
    }
    u.rocksNear.count = near;
    u.rocksFar.count = far;
    u.rocksNear.instanceMatrix.needsUpdate = true;
    u.rocksFar.instanceMatrix.needsUpdate = true;
    if (u.rocksNear.instanceColor) u.rocksNear.instanceColor.needsUpdate = true;
    if (u.rocksFar.instanceColor) u.rocksFar.instanceColor.needsUpdate = true;
  }
  function placeInstances(mesh, spots, player, near, far, place) {
    let n = 0;
    const limit = Math.floor(spots.length * density());
    for (let i = 0; i < limit; i++) {
      const t = spots[i];
      const d = Math.hypot(t.x - player.x, t.z - player.z);
      if (lodLevel(d, near, far) === 2) continue; // culled: too far to matter
      place(t, n++);
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    return n;
  }
  function updatePlanetLod(player) {
    if (!planetScene) return;
    const u = planetScene.userData;
    // Trees: detailed (trunk + 2 canopies) near, cone impostor far.
    let near = 0, far = 0;
    const limit = Math.floor(u.treeSpots.length * density());
    for (let i = 0; i < limit; i++) {
      const t = u.treeSpots[i];
      const d = Math.hypot(t.x - player.x, t.z - player.z);
      const level = lodLevel(d, LOD.treeNear, LOD.treeFar);
      tmpQ.setFromEuler(tmpE.set(0, t.rot, 0));
      if (level === 0) {
        tmpA.set(t.x, t.y + 3.2 * t.s, t.z); tmpB.set(t.s, t.s, t.s);
        tmpM.compose(tmpA, tmpQ, tmpB); u.trunkMesh.setMatrixAt(near, tmpM);
        tmpA.set(t.x, t.y + (t.pine ? 11.5 : 10) * t.s, t.z);
        tmpB.set(t.s, t.s * (t.pine ? 1.3 : 0.82), t.s);
        tmpM.compose(tmpA, tmpQ, tmpB); u.canopyMesh.setMatrixAt(near, tmpM);
        tmpA.set(t.x, t.y + (t.pine ? 17.5 : 13.5) * t.s, t.z);
        tmpB.set(t.s, t.s, t.s);
        tmpM.compose(tmpA, tmpQ, tmpB); u.canopy2Mesh.setMatrixAt(near, tmpM);
        near++;
      } else {
        tmpA.set(t.x, t.y + 8.5 * t.s, t.z);
        tmpB.set(t.s, t.s * 1.15, t.s);
        tmpM.compose(tmpA, tmpQ, tmpB); u.impostorMesh.setMatrixAt(far, tmpM);
        far++;
      }
    }
    u.trunkMesh.count = u.canopyMesh.count = u.canopy2Mesh.count = near;
    u.impostorMesh.count = far;
    for (const m of [u.trunkMesh, u.canopyMesh, u.canopy2Mesh, u.impostorMesh]) {
      m.instanceMatrix.needsUpdate = true;
    }
    // Props: culled beyond propFar.
    placeInstances(u.bushMesh, u.bushSpots, player, LOD.propNear, LOD.propNear, (t, i) => {
      tmpQ.setFromEuler(tmpE.set(0, t.rot, 0));
      tmpA.set(t.x, t.y - 0.2, t.z); tmpB.set(t.s, t.s, t.s);
      tmpM.compose(tmpA, tmpQ, tmpB); u.bushMesh.setMatrixAt(i, tmpM);
    });
    placeInstances(u.rockMesh, u.rockSpots, player, LOD.propNear, LOD.propFar + 500, (t, i) => {
      tmpQ.setFromEuler(tmpE.set(t.rot, t.rot * 1.7, 0));
      tmpA.set(t.x, t.y + t.s * 0.3, t.z); tmpB.set(t.s, t.s * 0.8, t.s);
      tmpM.compose(tmpA, tmpQ, tmpB); u.rockMesh.setMatrixAt(i, tmpM);
    });
    if (u.alienTrees) {
      for (const { mesh, spots } of u.alienTrees) {
        placeInstances(mesh, spots, player, LOD.treeNear, LOD.treeNear, (t, i) => {
          tmpQ.setFromEuler(tmpE.set(0, t.rot, 0));
          tmpA.set(t.x, t.y - 0.4, t.z); tmpB.set(t.s, t.s, t.s);
          tmpM.compose(tmpA, tmpQ, tmpB); mesh.setMatrixAt(i, tmpM);
        });
      }
    }
    if (u.plantMesh) {
      placeInstances(u.plantMesh, u.bushSpots, player, LOD.propNear, LOD.propNear, (t, i) => {
        tmpQ.setFromEuler(tmpE.set(0, t.rot + 1.7, 0));
        tmpA.set(t.x + 3.5, t.y - 0.3, t.z + 2.5); tmpB.set(t.s, t.s, t.s);
        tmpM.compose(tmpA, tmpQ, tmpB); u.plantMesh.setMatrixAt(i, tmpM);
      });
    }
    let cacti = 0;
    const cLimit = Math.floor(u.cactusSpots.length * density());
    for (let i = 0; i < cLimit; i++) {
      const t = u.cactusSpots[i];
      if (lodLevel(Math.hypot(t.x - player.x, t.z - player.z), LOD.propNear, LOD.propFar) === 2) continue;
      tmpQ.setFromEuler(tmpE.set(0, t.rot, 0));
      tmpA.set(t.x, t.y + 2.6 * t.s, t.z); tmpB.set(t.s, t.s, t.s);
      tmpM.compose(tmpA, tmpQ, tmpB); u.cactusMesh.setMatrixAt(cacti, tmpM);
      tmpA.set(t.x + Math.cos(t.rot) * 0.95 * t.s, t.y + 3.1 * t.s, t.z - Math.sin(t.rot) * 0.95 * t.s);
      tmpQ.setFromEuler(tmpE.set(0, t.rot, -0.5));
      tmpM.compose(tmpA, tmpQ, tmpB); u.cactusArmMesh.setMatrixAt(cacti, tmpM);
      cacti++;
    }
    u.cactusMesh.count = u.cactusArmMesh.count = cacti;
    u.cactusMesh.instanceMatrix.needsUpdate = true;
    u.cactusArmMesh.instanceMatrix.needsUpdate = true;
  }

  // Real CC0 alien models when loaded; procedural builders are the fallback.
  const MODEL_BUILDERS = {
    drone: () => makeModel('gorgak', 17),
    fighter: () => makeModel('gorgak', 21),
    brute: () => makeModel('gorgak', 36),
    mech: () => makeModel('mech', 27, { byHeight: true }),
    tower: () => buildSiphonTower(),
    crescent: () => buildCrescent(),
    boss: () => buildCapitalShip(),
  };
  const rawBuilders = {
    drone: () => MODEL_BUILDERS.drone() || buildDrone(),
    fighter: () => MODEL_BUILDERS.fighter() || buildFighter(),
    brute: () => MODEL_BUILDERS.brute() || buildFighter(),
    mech: () => MODEL_BUILDERS.mech() || buildTurret(),
    tower: () => MODEL_BUILDERS.tower() || buildTurret(),
    crescent: () => MODEL_BUILDERS.crescent() || buildBoss(),
    boss: () => MODEL_BUILDERS.boss() || buildBoss(),
  };
  const builders = {};
  for (const [kind, build] of Object.entries(rawBuilders)) {
    builders[kind] = () => { const m = build(); m.userData.enemyKind = kind; return m; };
  }

  function syncEnemies(sim, scene, dt) {
    const seen = seenEnemies;
    seen.clear();
    for (const e of sim.enemies) {
      if (!e.alive) continue;
      seen.add(e.id);
      let mesh = enemyMeshes.get(e.id);
      if (!mesh) {
        const pool = enemyPool.get(e.kind);
        mesh = (pool && pool.pop()) || builders[e.kind]();
        mesh.visible = true;
        enemyMeshes.set(e.id, mesh);
        scene.add(mesh);
      }
      mesh.position.set(e.x, e.y, e.z);
      mesh.rotation.order = 'YXZ';
      // Kit hulls face +Z, procedural -Z; shipEuler pins nose to velocity.
      const ee = shipEuler(e.yaw,
        (e.kind === 'mech' || e.kind === 'tower') ? 0 : e.pitch,
        0, !!mesh.userData.bodyMats);
      mesh.rotation.x = ee.x; mesh.rotation.y = ee.y;
      mesh.rotation.z = e.stun > 0 ? Math.sin(sim.time * 22 + e.phase) * 0.14 : 0;
      if ((e.kind === 'boss' || e.kind === 'tower' || e.kind === 'crescent') && mesh.userData.shield) {
        const sh = mesh.userData.shield;
        sh.visible = e.shieldUp;
        if (sh.material.uniforms) {
          sh.material.uniforms.uTime.value = sim.time;
          sh.material.uniforms.uFlash.value = 0.13 + e.flash * 1.4 + Math.sin(sim.time * 2) * 0.03;
        } else if (sh.material.opacity !== undefined) {
          sh.material.opacity = e.shieldUp ? 0.05 + e.flash * 0.2 : 0;
        }
        if (mesh.userData.core) mesh.userData.core.scale.setScalar(1 + Math.sin(sim.time * 3.2) * 0.14);
        if (mesh.userData.beam) mesh.userData.beam.material.opacity = e.shieldUp ? 0.35 : 0.08;
      }
      if (e.stun > 0 && Math.random() < 0.5) {
        burst(e.x, e.y, e.z, 2, 26, [0.5, 0.9, 1], [0.2, 0.5, 1], 0.35); // shield sparks
      }
      const flashR = e.flash * 0.9, flashG = e.flash * 0.25, flashB = e.flash * 0.15;
      if (mesh.userData.bodyMats) {
        for (const m of mesh.userData.bodyMats) {
          if (!m.emissive) continue;
          if (!m.userData.baseEmissive) m.userData.baseEmissive = m.emissive.clone();
          const b = m.userData.baseEmissive;
          m.emissive.setRGB(b.r + flashR, b.g + flashG, b.b + flashB);
        }
      } else if (mesh.userData.bodyMat) {
        mesh.userData.bodyMat.emissive.setRGB(flashR, flashG, flashB);
      }
    }
    for (const [id, mesh] of enemyMeshes) {
      if (!seen.has(id)) {
        mesh.parent?.remove(mesh);
        mesh.visible = false;
        enemyMeshes.delete(id);
        // Recycle instead of dropping for GC; kind is stamped at build.
        const kind = mesh.userData.enemyKind;
        if (kind) {
          if (!enemyPool.has(kind)) enemyPool.set(kind, []);
          if (enemyPool.get(kind).length < 8) enemyPool.get(kind).push(mesh);
        }
      }
    }
  }

  function syncPool(pool, items, orient) {
    for (let i = 0; i < pool.length; i++) {
      const mesh = pool[i];
      const item = items[i];
      if (!item) { mesh.visible = false; continue; }
      mesh.visible = true;
      mesh.position.set(item.x, item.y, item.z);
      if (orient) {
        // Bolt axis is +Y: align to velocity, no extra rotation
        // (rotateX(-PI/2) here made bolts fly sideways — Raz).
        const q = boltQuaternion({ x: item.vx, y: item.vy, z: item.vz });
        mesh.quaternion.set(q.x, q.y, q.z, q.w);
      }
    }
  }

  function handleEvents(events) {
    for (const ev of events) {
      if (ev.type === 'explosion') {
        explodeFx(ev.x, ev.y, ev.z, ev.scale || 1, ev.big);
        if (ev.big) shake = Math.max(shake, 0.55);
      } else if (ev.type === 'ballChargeStart') {
        chargeWave.position.set(ev.x, ev.y, ev.z);
        chargeWave.visible = true; chargeWave.userData.life = 0.9;
      } else if (ev.type === 'ballFire' || ev.type === 'ballImpact') {
        fx.pulseLight(ev.x, ev.y, ev.z, ev.type === 'ballImpact' ? 42000 : 24000);
        if (ev.type === 'ballImpact') {
          explodeFx(ev.x, ev.y, ev.z, 2.2, true);
          burst(ev.x, ev.y, ev.z, 120, 130, [0.75,0.92,1], [0.1,0.36,1], 0.8);
        }
        shake = Math.max(shake, 0.3);
      } else if (ev.type === 'ballDischarge') {
        burst(ev.x, ev.y, ev.z, 90, 70, [0.8,0.93,1], [0.15,0.45,1], 0.9);
        flash(ev.x, ev.y, ev.z, 120);
      } else if (ev.type === 'asteroidHit') {
        // Rock chips: dust + sparks at the impact point.
        emit(smokeSys, ev.x, ev.y, ev.z, 7, 13, [0.42, 0.38, 0.34], [0.2, 0.18, 0.16], 1.1, 5, 0.5, 8, 2);
        burst(ev.x, ev.y, ev.z, 12, 42, [1, 0.8, 0.45], [0.7, 0.35, 0.12], 0.5);
        lodTimer = 0; // refresh damage tint/shrink promptly
      } else if (ev.type === 'asteroidBroken') {
        emit(smokeSys, ev.x, ev.y, ev.z, 26, 24, [0.4, 0.36, 0.32], [0.16, 0.14, 0.13], 2.4, 9, 0.5, 13, 3);
        lodTimer = 0;
      } else if (ev.type === 'fragmentHit') {
        burst(ev.x, ev.y, ev.z, 14, 46, [1, 0.85, 0.5], [1, 0.45, 0.15], 0.45);
        shake = Math.max(shake, 0.35);
      } else if (ev.type === 'droneHit') {
        burst(ev.x, ev.y, ev.z, 8, 30, [1,0.85,0.45], [1,0.45,0.12], 0.4);
      } else if (ev.type === 'hit') {
        burst(ev.x, ev.y, ev.z, 10, 36, [1, 0.9, 0.5], [1, 0.5, 0.15], 0.42);
      } else if (ev.type === 'shieldHit') {
        burst(ev.x, ev.y, ev.z, 14, 44, [0.5, 0.9, 1], [0.2, 0.5, 1], 0.5);
      } else if (ev.type === 'groundHit') {
        emit(sparks, ev.x, ev.y + 2, ev.z, 16, 30, [1, 0.75, 0.35], [0.6, 0.3, 0.1], 0.6, 3.4, 0.9, 4, 9);
        emit(smokeSys, ev.x, ev.y + 3, ev.z, 8, 12, [0.4, 0.36, 0.3], [0.2, 0.18, 0.16], 1.4, 6, 0.4, 10, 7);
      } else if (ev.type === 'playerHit' || ev.type === 'crash') {
        shake = Math.max(shake, ev.fatal ? 1.2 : 0.65);
        if (ev.type === 'playerHit' && !ev.shielded) {
          // hull sparks off the ship itself
          burst(ship.position.x, ship.position.y, ship.position.z, 12, 30,
            [1, 0.8, 0.4], [1, 0.35, 0.08], 0.5);
        }
      }
    }
  }

  // Menu backdrop: slow orbit around the ship in the space sector.
  function renderMenu(sim, t) {
    ensureSpaceScene(sim);
    gfxTime.value = t;
    renderer.info.reset();
    attachTo(spaceScene);
    const p = { x: 0, y: 150, z: 60 };
    ship.position.set(p.x, p.y, p.z);
    ship.rotation.set(Math.sin(t * 0.4) * 0.06, Math.sin(t * 0.22) * 0.5, Math.sin(t * 0.3) * 0.08);
    animateShipFx(sim, t, 0.4);
    droneMeshes.forEach((m) => { m.visible = false; }); chargeBall.visible = false;
    spaceScene.userData.planet.rotation.y = t * 0.004;
    spaceScene.userData.cloudShell.rotation.y = t * 0.0055;
    spaceScene.userData.gate.userData.inner.rotation.z = t * 0.5;
    const a = t * 0.16;
    camera.position.set(p.x + Math.sin(a) * 40, p.y + 15 + Math.sin(t * 0.3) * 4, p.z + Math.cos(a) * 40);
    camera.lookAt(p.x, p.y - 16, p.z - 6);
    menuFill.update(spaceScene, camera, ship.position);
    camera.fov = 58;
    camera.updateProjectionMatrix();
    if (postEnabled) post.render(spaceScene, camera);
    else renderer.render(spaceScene, camera);
  }

  const animateShipFx = (sim, t, throttle) => animateEngineFx(ship, t, throttle);

  function render(sim, dt) {
    menuFill.hide();
    ensureScenes(sim);
    gfxTime.value = sim.time;
    renderer.info.reset();
    const p = sim.player;
    lodTimer -= dt;
    if (lodTimer <= 0) {
      lodTimer = 0.6;
      // Skip LOD reassignment (instance buffer re-upload) when barely moved.
      const moved = Math.hypot(p.x - lastLodPos.x, p.y - lastLodPos.y, p.z - lastLodPos.z);
      if (moved > 36 || lastLodZone !== sim.zone) {
        lastLodPos = { x: p.x, y: p.y, z: p.z };
        lastLodZone = sim.zone;
        if (sim.zone === 'space') updateAsteroidLod(sim.player);
        else updatePlanetLod(sim.player);
      }
    }
    const scene = sim.zone === 'space' ? spaceScene : planetScene;
    attachTo(scene);
    atmosphereFx.update(sim, dt);
    if (sim.zone === 'space') syncRockFragments(spaceScene, sim.rockFragments || []);

    ship.visible = sim.over !== 'defeat';
    ship.position.set(p.x, p.y, p.z);
    ship.rotation.order = 'YXZ';
    // Nose is -Z: +pitch points it along velocity (-pitch inverted it).
    const se = shipEuler(p.yaw, p.pitch, p.roll);
    ship.rotation.set(se.x, se.y, se.z);
    const throttle = 0.25 + p.throttle * 0.85;
    animateShipFx(sim, sim.time, throttle);
    if (ship.userData.shieldBubble) {
      const u = ship.userData.shieldBubble.material.uniforms;
      u.uFlash.value = p.shieldFlash;
      u.uTime.value = sim.time;
    }
    // Arrowhead flock sync (spearhead ahead / scatter in battle: sim-driven).
    sim.drones.forEach((d, i) => {
      const m = droneMeshes[i];
      m.visible = d.alive && sim.over !== 'defeat';
      m.position.set(d.x, d.y, d.z);
      m.rotation.order = 'YXZ';
      const de = shipEuler(d.yaw, d.pitch, d.roll); // drone nose is -Z too
      m.rotation.set(de.x, de.y, de.z);
    });
    // Charging / charged ball ahead of the ship.
    if (p.ballState === 'charging' || p.ballState === 'charged') {
      const fwdX = -Math.sin(p.yaw) * Math.cos(p.pitch);
      const fwdY = Math.sin(p.pitch);
      const fwdZ = -Math.cos(p.yaw) * Math.cos(p.pitch);
      chargeBall.visible = true;
      chargeBall.position.set(p.x + fwdX * 26, p.y + fwdY * 26, p.z + fwdZ * 26);
      const grow = p.ballState === 'charged' ? 1 : 0.25 + p.ballCharge * 0.75;
      const warn = p.ballState === 'charged' && p.ballHold <= 2;
      const blink = warn && Math.sin(sim.time * 18) > 0 ? 0.45 : 1;
      const pulse = grow * (1 + Math.sin(sim.time * 11) * 0.08) * blink;
      chargeBall.scale.setScalar(pulse);
      chargeBall.userData.light.intensity = 9000 * grow * blink;
      if (Math.random() < 0.7) burst(chargeBall.position.x, chargeBall.position.y,
        chargeBall.position.z, 2, 34, [0.8,0.93,1], [0.1,0.36,1], 0.3); // arcs
    } else chargeBall.visible = false;
    ballPool.forEach((m, i) => {
      const b = sim.balls[i];
      m.visible = !!b;
      if (b) {
        m.position.set(b.x, b.y, b.z);
        m.scale.setScalar(1 + Math.sin(sim.time * 16) * 0.1);
        m.userData.light.intensity = 12000;
        burst(b.x, b.y, b.z, 3, 22, [0.8,0.93,1], [0.1,0.36,1], 0.45); // trail
      }
    });
    if (chargeWave.visible) {
      chargeWave.userData.life -= dt;
      const t = 1 - Math.max(0, chargeWave.userData.life / 0.9);
      const r = 8 + t * 46;
      chargeWave.scale.set(r, r, r);
      chargeWave.quaternion.copy(camera.quaternion);
      chargeWave.material.opacity = (1 - t) * 0.85;
      if (chargeWave.userData.life <= 0) chargeWave.visible = false;
    }

    syncEnemies(sim, scene, dt);
    syncPool(laserPool, sim.lasers, true);
    syncPool(boltPool, sim.bolts, false);

    stepParticles(sparks, dt, 1.5);
    stepParticles(smokeSys, dt, 1.1);
    for (const f of flashPool) {
      if (!f.visible) continue;
      f.userData.life -= dt;
      const t = Math.max(0, f.userData.life / 0.32);
      const sc = f.userData.maxScale * (1.15 - t * 0.75);
      f.scale.set(sc, sc, 1);
      f.material.opacity = t * 0.95;
      if (f.userData.life <= 0) f.visible = false;
    }

    for (const fb of fireballPool) {
      if (!fb.visible) continue;
      fb.userData.life -= dt;
      const t = 1 - Math.max(0, fb.userData.life / fb.userData.maxLife);
      const sc = fb.userData.maxScale * (0.35 + t * 1.15);
      fb.scale.set(sc, sc, sc);
      fb.material.uniforms.uT.value = t;
      if (fb.userData.life <= 0) fb.visible = false;
    }
    for (const sh of shockPool) {
      if (!sh.visible) continue;
      sh.userData.life -= dt;
      const t = 1 - Math.max(0, sh.userData.life / sh.userData.maxLife);
      const sc = sh.userData.maxScale * (0.15 + t);
      sh.scale.set(sc, sc, sc);
      sh.material.opacity = (1 - t) * 0.85;
      sh.quaternion.copy(camera.quaternion); // billboard ring
      if (sh.userData.life <= 0) sh.visible = false;
    }
    for (const li of lightPool) {
      if (li.userData.life <= 0) { li.intensity = 0; continue; }
      li.userData.life -= dt;
      li.intensity = li.userData.peak * Math.max(0, li.userData.life / 0.4);
    }
    for (const d of debrisPool) {
      if (!d.visible) continue;
      d.userData.life -= dt;
      d.position.x += d.userData.vx * dt;
      d.position.y += d.userData.vy * dt;
      d.position.z += d.userData.vz * dt;
      d.userData.vx *= 0.985; d.userData.vy *= 0.985; d.userData.vz *= 0.985;
      d.rotation.x += d.userData.rx * dt;
      d.rotation.z += d.userData.rz * dt;
      d.material.emissiveIntensity = Math.max(0, d.userData.life - 0.4);
      if (d.userData.life <= 0) d.visible = false;
    }

    // Ambient animation per zone.
    if (sim.zone === 'space') {
      const u = spaceScene.userData;
      u.planet.rotation.y += dt * 0.004;
      u.cloudShell.rotation.y += dt * 0.0055;
      u.moon.rotation.y += dt * 0.002;
      u.gate.userData.inner.rotation.z += dt * 0.7;
      u.gate.userData.disc.material.opacity = 0.1 + Math.sin(sim.time * 2.4) * 0.05;
      u.gate.visible = sim.phaseIndex === 1 || sim.freeFlight;
    } else {
      const u = planetScene.userData;
      u.gate.userData.inner.rotation.z += dt * 0.7;
      u.gate.visible = sim.phaseIndex === 3 || sim.freeFlight;
      u.beacon.material.opacity = (sim.time % 1.6) < 0.8 ? 1 : 0.15;
      if (u.convoy) {
        const t = (sim.time * 11) % 900;
        const cx = 180 - t * 0.55, cz = -260 + t * 0.83;
        u.convoy.position.set(cx, terrainHeight(cx, cz) + 0.5, cz);
        u.convoy.rotation.y = Math.atan2(-0.55, 0.83) + Math.PI;
      }
      // Shadow camera follows the player (snapped to reduce shimmer).
      const sx = Math.round(p.x / 8) * 8, sz = Math.round(p.z / 8) * 8;
      u.sunLight.position.set(sx + sunDirection.x * 1500, sunDirection.y * 1500, sz + sunDirection.z * 1500);
      u.sunLight.target.position.set(sx, 0, sz);
    }

    // Chase camera (camera.js): stable frame, ship offsets inside it.
    const portrait = camera.aspect < 1;
    // Portrait pulls farther back + wider FOV (narrow aspect crops view).
    chaseCameraStep(chase, p, dt, {
      back: portrait ? 68 : 30, up: portrait ? 21 : 10, portrait,
    });
    if (sim.zone === 'planet') {
      const floor = Math.max(terrainHeight(chase.x, chase.z), 0) + 6;
      if (chase.y < floor) chase.y = floor;
    }
    shake = Math.max(0, shake - dt * 1.7);
    camera.position.set(chase.x, chase.y, chase.z);
    if (shake > 0) {
      camera.position.x += (Math.random() - 0.5) * shake * 2.4;
      camera.position.y += (Math.random() - 0.5) * shake * 2.4;
    }
    camera.lookAt(chase.lookX, chase.lookY, chase.lookZ);
    const targetFov = portrait ? 80 + p.throttle * 4 : 61 + p.throttle * 6;
    if (Math.abs(camera.fov - targetFov) > 0.05) {
      camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 4);
      camera.updateProjectionMatrix();
    }
    if (postEnabled) post.render(scene, camera);
    else renderer.render(scene, camera);
  }

  function snapCamera(sim) { lodTimer = 0;
    const portrait = camera.aspect < 1;
    snapChaseCamera(chase, sim.player, portrait ? 68 : 30, portrait ? 21 : 10);
  }

  function cameraInfo() {
    return { yaw: chase.yaw, pitch: chase.pitch, offsetX: chase.offsetX, offsetY: chase.offsetY,
      x: chase.x, y: chase.y, z: chase.z };
  }

  function project(x, y, z) {
    tmpC.set(x, y, z).project(camera);
    const behind = tmpC.z > 1;
    return {
      x: (tmpC.x * 0.5 + 0.5) * window.innerWidth,
      y: (-tmpC.y * 0.5 + 0.5) * window.innerHeight,
      behind,
      offscreen: behind || tmpC.x < -1.05 || tmpC.x > 1.05 || tmpC.y < -1.05 || tmpC.y > 1.05,
      nx: tmpC.x, ny: tmpC.y,
    };
  }

  // --- Real CC0 assets swap in when loaded; procedural is the fallback.
  let assetsApplied = false;
  function applyAssets() {
    // Slow load: don't mark applied before the ship model lands.
    if (assetsApplied || !modelReady('ship')) return;
    assetsApplied = true;
    const playerModel = makeModel('ship', 27, { faceMinusZ: true }); // wingspan ~25% landscape width (CALIBRATION.md)
    if (playerModel) {
      ship.traverse((o) => { if (o.userData.proc) o.visible = false; });
      // Keep engine trails/nav/shield; move trails to the model tail.
      playerModel.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
      ship.add(playerModel);
      // Thrust on the real side nacelles, not the trapezoid (v3.3.0).
      applyEngineAnchors(ship, ENGINE_ANCHORS_REAL);
      ship.userData.navL.position.set(-13, 0.4, 4.8);
      ship.userData.navR.position.set(13, 0.4, 4.8);
    }
    if (modelReady('arrowhead')) {
      for (const m of droneMeshes) {
        const dm = makeModel('arrowhead', 14.5, { faceMinusZ: true });
        if (!dm) break;
        for (const o of m.userData.proc || []) o.visible = false;
        m.add(dm);
      }
    }
    // Enemies rebuild with models on next sync (procedural ones dropped).
    for (const mesh of enemyMeshes.values()) mesh.parent?.remove(mesh);
    enemyMeshes.clear();
    enemyPool.clear();
    // Asteroids: real rock geometry near, PBR rock texture from ambientCG.
    if (spaceScene) {
      const rockPart = instancedPart('rockLarge', 2);
      if (rockPart) {
        spaceScene.userData.rocksNear.geometry = rockPart.geometry;
      }
      const texLoader = new THREE.TextureLoader();
      const rockColor = texLoader.load('assets/textures/rock-color.jpg?v=3.4.0');
      rockColor.colorSpace = THREE.SRGBColorSpace;
      rockColor.wrapS = rockColor.wrapT = THREE.RepeatWrapping;
      const rockNormal = texLoader.load('assets/textures/rock-normal.jpg?v=3.4.0');
      rockNormal.wrapS = rockNormal.wrapT = THREE.RepeatWrapping;
      const rockMat = new THREE.MeshStandardMaterial({
        map: rockColor, normalMap: rockNormal, roughness: 0.96, metalness: 0.05,
        envMapIntensity: 0.4 });
      spaceScene.userData.rocksNear.material = rockMat;
      spaceScene.userData.rocksFar.material = rockMat;
      lodTimer = 0;
    }
    if (planetScene) { applyPlanetAssets(planetScene); lodTimer = 0; }
  }
  // --- Prewarm: construction/compile/upload costs paid on the menu,
  // staggered with progress, so gameplay has no build spikes.
  let prewarmed = false;
  let prewarmTimings = {};
  async function prewarm(sim, onProgress = () => {}) {
    if (prewarmed) { onProgress(1, 'Ready'); return prewarmTimings; }
    prewarmTimings = await runPrewarmSteps([
      ['Charting the asteroid belt', () => ensureSpaceScene(sim)],
      ['Growing Verdania', () => ensurePlanetScene(sim)],
      ['Loading ships', async () => {
        // Never trap the player on a slow network: procedural fallback
        // covers anything not arrived within the cap.
        await Promise.race([loadModels(), new Promise((r) => setTimeout(r, 9000))]);
        applyAssets();
      }],
      ['Waking the Arrowheads', () => {
        const counts = { drone: 3, fighter: 2, brute: 1, mech: 2, tower: 1, crescent: 1, boss: 1 };
        for (const [kind, n] of Object.entries(counts)) {
          if (!enemyPool.has(kind)) enemyPool.set(kind, []);
          for (let i = 0; i < n; i++) {
            const m = builders[kind]();
            m.visible = false;
            enemyPool.get(kind).push(m);
          }
        }
      }],
      ['Compiling starlight', () => {
        attachTo(spaceScene);
        renderer.compile(spaceScene, camera);
        uploadTextures(spaceScene);
      }],
      ['Compiling Verdania', () => {
        attachTo(planetScene);
        renderer.compile(planetScene, camera);
        uploadTextures(planetScene);
        attachTo(spaceScene);
      }],
    ], onProgress);
    prewarmed = true;
    return prewarmTimings;
  }
  function uploadTextures(scene) {
    const seen = new Set();
    scene.traverse((o) => {
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of mats) {
        for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'bumpMap']) {
          const tex = m[key];
          if (tex && tex.isTexture && !seen.has(tex)) {
            seen.add(tex);
            try { renderer.initTexture(tex); } catch { /* upload on first use */ }
          }
        }
      }
    });
  }
  function perfInfo() {
    return {
      prewarmed, prewarmTimings: { ...prewarmTimings },
      quality, qualityTier, pixelRatioCap, postEnabled,
      pooledEnemies: [...enemyPool.values()].reduce((a, b) => a + b.length, 0),
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
    };
  }
  const assetsReady = loadModels().then(() => { applyAssets(); return loadedModelCount(); });

  return { renderer, camera, ship, laserPool, resize, setQuality, render, renderMenu, handleEvents, snapCamera, cameraInfo, project,
    assetsReady, explodeFx, prewarm, perfInfo, setQualityTier,
    atmosphereInfo: () => atmosphereFx.info(planetScene),
    get quality() { return quality; },
    get modelsLoaded() { return loadedModelCount(); },
    modelSource };
}
