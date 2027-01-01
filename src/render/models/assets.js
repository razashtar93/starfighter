// Real CC0 models (Quaternius "Ultimate Space Kit" via Poly Pizza, each
// model page verified "Public Domain (CC0)" on 2026-12-24; see ASSETS.md).
// Animations were stripped at build time to keep files small; models are
// normalized (centered, scaled to a target size) here so the world code
// never cares about authoring units. If a model fails to load, the world
// keeps its procedural fallback for that element.
import * as THREE from 'three';
import { GLTFLoader } from '../../../vendor/GLTFLoader.js?v=3.5.0';

// Each entry: [primary, fallback] — new v3 models first, lawful v2 model
// stays as fallback for the player/drone/Gorgak hulls (see ASSETS.md).
export const MODEL_FILES = {
  ship: ['assets/models/blue-arrow.glb', 'assets/models/ship.glb'],
  arrowhead: ['assets/models/arrowhead-drone.glb', 'assets/models/ship2.glb'],
  // Real Sketchfab CC-BY models (credits in ASSETS.md + Settings): Tink's
  // organic mothership (original orange) and Jungle Jim's crescent cruiser.
  // Both face +Z authored, matching the enemy rotation in world.js.
  capital: 'assets/models/mothership.glb',
  crescent: 'assets/models/crescent.glb',
  gorgak: ['assets/models/gorgak.glb', 'assets/models/enemy-flying.glb'],
  drone: 'assets/models/enemy-small.glb',
  fighter: 'assets/models/enemy-flying.glb',
  brute: 'assets/models/enemy-large.glb',
  mech: 'assets/models/mech.glb',
  rock: 'assets/models/rock.glb',
  rockLarge: 'assets/models/rock-large.glb',
  treeSpiral: 'assets/models/tree-spiral.glb',
  treeBlob: 'assets/models/tree-blob.glb',
  treeLight: 'assets/models/tree-light.glb',
  bush: 'assets/models/bush.glb',
  plant: 'assets/models/plant.glb',
  baseLarge: 'assets/models/base-large.glb',
  dome: 'assets/models/dome.glb',
  solar: 'assets/models/solar.glb',
  radar: 'assets/models/radar.glb',
};

const templates = new Map(); // name -> { scene, size, center, min }
let loadPromise = null;

export function loadModels() {
  if (loadPromise) return loadPromise;
  const loader = new GLTFLoader();
  loadPromise = Promise.all(Object.entries(MODEL_FILES).map(async ([name, urls]) => {
    for (const url of [].concat(urls)) {
    try {
      const gltf = await loader.loadAsync(url + '?v=3.5.0');
      const scene = gltf.scene;
      scene.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(scene);
      templates.set(name, {
        scene,
        size: box.getSize(new THREE.Vector3()),
        center: box.getCenter(new THREE.Vector3()),
        min: box.min.clone(),
      });
      templates.get(name).sourceFile = url;
      break;
    } catch (err) {
      console.warn('model failed, trying fallback:', name, url);
    }
    }
  })).then(() => templates);
  return loadPromise;
}

export function modelReady(name) { return templates.has(name); }
export function loadedModelCount() { return templates.size; }
export function modelSource(name) { return templates.get(name)?.sourceFile || null; }

// Clone a model, centered at origin, scaled so its longest side (or height
// with opts.byHeight) equals targetSize. Ships/aliens in this kit face +Z,
// so opts.faceMinusZ rotates them to the game's -Z forward.
// Materials are cloned per instance so hit-flash emissive is per-enemy.
export function makeModel(name, targetSize, opts = {}) {
  const tpl = templates.get(name);
  if (!tpl) return null;
  const inner = tpl.scene.clone(true);
  const mats = [];
  inner.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = false;
      o.material = o.material.clone();
      o.material.envMapIntensity = 0.75;
      if ('roughness' in o.material) o.material.roughness = Math.min(o.material.roughness ?? 0.6, 0.62);
      mats.push(o.material);
    }
  });
  const base = opts.byHeight ? tpl.size.y : Math.max(tpl.size.x, tpl.size.y, tpl.size.z);
  const s = targetSize / Math.max(base, 0.001);
  inner.scale.setScalar(s);
  if (opts.ground) {
    inner.position.set(-tpl.center.x * s, -tpl.min.y * s, -tpl.center.z * s);
  } else {
    inner.position.set(-tpl.center.x * s, -tpl.center.y * s, -tpl.center.z * s);
  }
  const group = new THREE.Group();
  group.add(inner);
  if (opts.faceMinusZ) group.rotation.y = Math.PI;
  group.userData.bodyMats = mats;
  group.userData.modelName = name;
  return group;
}

// Extract a single-mesh geometry+material for InstancedMesh use (trees,
// rocks, bushes): node transforms baked in, origin at ground center,
// scaled to targetHeight (or targetSize longest side).
export function instancedPart(name, targetSize, opts = {}) {
  const tpl = templates.get(name);
  if (!tpl) return null;
  let mesh = null;
  tpl.scene.traverse((o) => { if (!mesh && o.isMesh) mesh = o; });
  if (!mesh) return null;
  const geo = mesh.geometry.clone();
  geo.applyMatrix4(mesh.matrixWorld);
  const base = opts.byHeight ? tpl.size.y : Math.max(tpl.size.x, tpl.size.y, tpl.size.z);
  const s = targetSize / Math.max(base, 0.001);
  geo.scale(s, s, s);
  if (opts.ground) geo.translate(-tpl.center.x * s, -tpl.min.y * s, -tpl.center.z * s);
  else geo.translate(-tpl.center.x * s, -tpl.center.y * s, -tpl.center.z * s);
  geo.computeVertexNormals();
  const mat = mesh.material.clone();
  mat.envMapIntensity = 0.6;
  return { geometry: geo, material: mat };
}
