// Atmosphere flight effects controller (v3.3.0): crepuscular rays on
// the planet + vapor cone around the ship. Pure gating math lives in
// config.js (atmosphereQuality / vaporConeAmount); this module owns
// the smoothed state and writes uniforms/visibility. The vapor cone
// needs air: planet zone only, above the speed threshold, never space.
import { ATMOSPHERE, atmosphereQuality, vaporConeAmount } from '../content/config.js?v=3.5.0';

export function createAtmosphereFx(ship) {
  let quality = 'auto';
  let tier = 0;
  let cone = 0;      // smoothed 0..1 vapor cone amount
  let zone = 'space';
  let rayCount = 0;  // shafts currently drawn (quality-gated)

  function applyToPlanet(planetScene) {
    const gate = atmosphereQuality(quality, tier);
    rayCount = gate.rays;
    if (!planetScene) return;
    const rays = planetScene.userData.rays;
    if (!rays) return;
    rays.visible = gate.rays > 0;
    rays.material.uniforms.uCount.value = gate.rays;
    rays.material.uniforms.uIntensity.value = gate.rayIntensity;
  }

  return {
    setQuality(q, t, planetScene) {
      quality = q;
      tier = t;
      applyToPlanet(planetScene);
    },
    applyToPlanet,
    update(sim, dt) {
      zone = sim.zone;
      const gate = atmosphereQuality(quality, tier);
      // Vapor/heat shimmer also during atmosphere entry/exit.
      const inTransition = sim.transition && sim.transition.phase !== 'none';
      const target = gate.vaporCone
        ? Math.max(vaporConeAmount(sim.zone, sim.player.speed),
            inTransition ? 0.9 : 0) : 0;
      const step = ATMOSPHERE.vaporConeFadeRate * Math.max(0, dt);
      cone += Math.max(-step, Math.min(step, target - cone));
      if (Math.abs(target - cone) < 0.001) cone = target;
      const mesh = ship.userData.vaporCone;
      if (mesh) {
        mesh.visible = cone > 0.01;
        mesh.material.uniforms.uAmount.value = cone;
      }
      return cone;
    },
    info(planetScene) {
      const gate = atmosphereQuality(quality, tier);
      return {
        zone,
        raysVisible: zone === 'planet' && gate.rays > 0
          && !!(planetScene && planetScene.userData.rays
            && planetScene.userData.rays.visible),
        rayCount: zone === 'planet' ? rayCount : 0,
        rayIntensity: gate.rayIntensity,
        vaporCone: cone,
        engineAnchors: (ship.userData.engineAnchors || []).map((a) => ({ ...a })),
        quality, tier,
      };
    },
  };
}

// Menu hero fill light (v3.3.1): follows the menu camera so the
// dark-navy hull never vanishes against black space on the shadow
// side of the orbit (Raz: parts disappear and return mid-rotation).
// One directional light, menu only; hide() in gameplay.
import * as THREE from 'three';
export function createMenuFill() {
  const light = new THREE.DirectionalLight(0xbfd9ff, 1.35);
  light.visible = false;
  const offset = new THREE.Vector3(18, 26, 10);
  return {
    update(scene, camera, shipPos) {
      if (light.parent !== scene) scene.add(light, light.target);
      light.visible = true;
      light.position.copy(camera.position).add(offset);
      light.target.position.copy(shipPos);
    },
    hide() { light.visible = false; },
  };
}
