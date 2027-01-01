// Planet dressing with real models (alien trees, settler base), applied
// once during prewarm so the first descent has no construction spike.
import * as THREE from 'three';
import { makeModel, instancedPart } from './assets.js?v=3.5.0';
import { terrainHeight } from '../../content/config.js?v=3.5.0';

export function applyPlanetAssets(planetScene) {
  const u = planetScene.userData;
  if (u.assetsDone) return;
  u.assetsDone = true;
  // Alien vegetation instanced among the Earth-like forest.
  const species = [['treeSpiral', 17], ['treeBlob', 15], ['treeLight', 13]];
  u.alienTrees = [];
  species.forEach(([name, height], si) => {
    const part = instancedPart(name, height, { byHeight: true, ground: true });
    if (!part) return;
    const spots = u.treeSpots.filter((_, i) => i % 3 === si);
    const mesh = new THREE.InstancedMesh(part.geometry, part.material, Math.max(1, spots.length));
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = false; // phone tri budget (v3.3.1)
    planetScene.add(mesh);
    u.alienTrees.push({ mesh, spots });
  });
  const bushPart = instancedPart('bush', 4.2, { byHeight: true, ground: true });
  if (bushPart) { u.bushMesh.geometry = bushPart.geometry; u.bushMesh.material = bushPart.material; }
  const plantPart = instancedPart('plant', 5, { byHeight: true, ground: true });
  if (plantPart) {
    const mesh = new THREE.InstancedMesh(plantPart.geometry, plantPart.material,
      Math.max(1, u.bushSpots.length));
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    planetScene.add(mesh);
    u.plantMesh = mesh;
  }
  const rockPart = instancedPart('rock', 2.4);
  if (rockPart) { u.rockMesh.geometry = rockPart.geometry; u.rockMesh.material = rockPart.material; }
  // Settler base structures: real models around the landing pad.
  const place = (name, size, x, z, rotY = 0) => {
    const m = makeModel(name, size, { byHeight: true, ground: true });
    if (!m) return;
    m.position.set(x, terrainHeight(x, z), z);
    m.rotation.y = rotY;
    planetScene.add(m);
  };
  place('baseLarge', 34, 330, -350, 0.4);
  place('dome', 30, 150, -520, 0);
  place('dome', 22, 400, -500, 1.2);
  place('radar', 30, 420, -380, -0.6);
  for (let i = 0; i < 4; i++) place('solar', 13, 120 + i * 34, -300, 0.25);
}
