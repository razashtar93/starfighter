# Assets — provenance and licenses

All third-party assets were verified on their source pages on 2026-12-24.
Nothing unlicensed is used. Models had their animation clips stripped at
build time to keep files small (CC0 permits modification).

## 3D models — Quaternius, "Ultimate Space Kit", CC0 1.0

Pack page: https://quaternius.com/packs/ultimatespacekit.html ("Free to use in
any project, even commercially! (CC0)"). Individual models fetched from
Quaternius's own Poly Pizza bundle https://poly.pizza/bundle/Ultimate-Space-Kit-YWh743lqGX;
every model page below stated "Public Domain (CC0)" when checked.

| File | Model | Used as | Source page | License | Size |
| --- | --- | --- | --- | --- | --- |
| `assets/models/ship.glb` | Spaceship (Rae the Red Panda) | Player ship "Arrow" | https://poly.pizza/m/uCeLfsdmNP | CC0 1.0 | 104 KB |
| `assets/models/ship2.glb` | Spaceship (Fernando the Flamingo) | Wingman drone "Pip" | https://poly.pizza/m/Jqfed124pQ | CC0 1.0 | 157 KB |
| `assets/models/enemy-small.glb` | Enemy Small | Alien drone | https://poly.pizza/m/4LjT020LQh | CC0 1.0 | 48 KB |
| `assets/models/enemy-flying.glb` | Enemy Flying | Alien flyer | https://poly.pizza/m/kzpT6fNmM5 | CC0 1.0 | 115 KB |
| `assets/models/enemy-large.glb` | Enemy Large | Alien brute | https://poly.pizza/m/UgBmRVnQ9h | CC0 1.0 | 156 KB |
| `assets/models/mech.glb` | Mech | Alien mech walker | https://poly.pizza/m/tLs9mFVCSU | CC0 1.0 | 181 KB |
| `assets/models/rock.glb` | Rock | Planet rocks (instanced) | https://poly.pizza/m/HtpdTh3Ld6 | CC0 1.0 | 17 KB |
| `assets/models/rock-large.glb` | Rock Large | Asteroid belt near LOD (instanced) | https://poly.pizza/m/54jZKTAt5p | CC0 1.0 | 17 KB |
| `assets/models/tree-spiral.glb` | Tree Spiral | Alien vegetation (instanced) | https://poly.pizza/m/poFJzEWCk8 | CC0 1.0 | 34 KB |
| `assets/models/tree-blob.glb` | Tree Blob | Alien vegetation (instanced) | https://poly.pizza/m/0X3fUj0uUF | CC0 1.0 | 64 KB |
| `assets/models/tree-light.glb` | Tree Light | Alien vegetation (instanced) | https://poly.pizza/m/0bVHWZZnNg | CC0 1.0 | 39 KB |
| `assets/models/bush.glb` | Bush | Alien bushes (instanced) | https://poly.pizza/m/ZYHKojmtPW | CC0 1.0 | 27 KB |
| `assets/models/plant.glb` | Plant | Alien plants (instanced) | https://poly.pizza/m/s0joFFrQoy | CC0 1.0 | 26 KB |
| `assets/models/base-large.glb` | Base Large | Settler base + siphon tower body | https://poly.pizza/m/UyH95ZAeJ2 | CC0 1.0 | 121 KB |
| `assets/models/dome.glb` | Geodesic Dome | Settler domes | https://poly.pizza/m/T7Ge6maWq4 | CC0 1.0 | 78 KB |
| `assets/models/solar.glb` | Solar Panel | Settler solar farm | https://poly.pizza/m/ah89Y79JdT | CC0 1.0 | 42 KB |
| `assets/models/radar.glb` | Roof Radar | Settler radar dish | https://poly.pizza/m/V7XQDxF8JC | CC0 1.0 | 42 KB |


Models total: {total/1024/1024:.2f} MB.

## PBR texture — ambientCG "Rock 064", CC0 1.0

Source: https://ambientcg.com/view?id=Rock064 ("CC0 license, free to use
without attribution"). Downloaded as Rock064_1K-JPG.zip; color/normal/
roughness maps resized to 512×512 JPEG for the asteroid belt material.

| File | Map | Size |
| --- | --- | --- |
| `assets/textures/rock-color.jpg` | rock-color.jpg | 73 KB |
| `assets/textures/rock-normal.jpg` | rock-normal.jpg | 46 KB |
| `assets/textures/rock-rough.jpg` | rock-rough.jpg | 49 KB |

## Music — "Observing the Star" by yd, CC0 1.0

Source: https://opengameart.org/content/another-space-background-track
("Another space background track", License: CC0). File
`assets/music/observing-the-star.ogg` (786 KB, 2:14 loop). Recorded track
played as a media file, so it sounds even with the iPhone silent switch on.

## Code libraries

- Three.js r160 (`vendor/three.module.min.js`) — MIT, https://threejs.org
- GLTFLoader + BufferGeometryUtils (`vendor/`) — MIT, three.js examples,
  import paths rewritten to the vendored three.js.

## Procedural (original, no license needed)

Terrain/planet/sky/water shaders, particles, explosion/EMP/shield effects,
settler convoy rovers, capital-ship turret dressing, and all sound effects
are generated in code (src/render/gfx.js, src/render/world.js, src/platform/audio.js).

## v3.0.0 models (2026-12-24 design session)

| File | Model | Used as | Source | License |
| --- | --- | --- | --- | --- |
| `assets/models/blue-arrow.glb` | Merge 5 kitbash of Spitfire + Executioner (Quaternius Ultimate Spaceships) | Player ship "Blue Arrow" | https://quaternius.com/packs/ultimatespaceships.html | CC0 1.0 |
| `assets/models/arrowhead-drone.glb` | Arrowhead (original concept, procedural) | 6 unmanned wingman drones | Original | — |
| `assets/models/gorgak.glb` | Alien Spaceship (Mint) | Gorgak scout/flyer/brute | https://mint.gg/free-3d-alien-models | CC0 1.0 |
| `assets/models/crescent.glb` | Alien Crescent Cruiser Mothership by Jungle Jim | Mid-size Gorgak cruiser (half scale) | https://sketchfab.com/3d-models/alien-crescent-cruiser-mothership-116250859e7642b9abc2818192473ab6 | CC-BY 4.0 — credit Jungle Jim |
| `assets/models/mothership.glb` | Spaceship Organic by Tink (@tinkov), original orange | Gorgak mothership "The Devourer" | https://sketchfab.com/3d-models/spaceship-organic-685c3f04cc8d485495020a014063843a | CC-BY 4.0 — credit Tink |

### v3 asset outcome (real Sketchfab models integrated 2026-12-24)

Blue Arrow (417 KB, 3,112 tris), Arrowhead drone (57 KB, 2,072 tris) and
Gorgak Mint manta (661 KB, 19,084 tris, textures resized 2048→512) are the
real chosen models. The two Sketchfab CC-BY models were downloaded with a
logged-in Sketchfab account and optimized for phone web (merged thousands
of tiny meshes by material, decimated, textures recompressed, quantized;
original colors preserved — mothership keeps Tink's orange eye cluster):

| File | Original download | Optimized | Triangles | Meshes/draws |
| --- | --- | --- | --- | --- |
| `assets/models/mothership.glb` | 10.9 MB | 1.22 MB | 22,344 → 20,841 | 1,680 → 2 |
| `assets/models/crescent.glb` | 6.5 MB | 0.75 MB | 163,892 → 32,867 | 1,478 → 12 |

Mothership textures: base color 1024² JPEG, normal/metallic-roughness/
emissive 512² JPEG, alpha membrane 640² PNG. Crescent has no textures
(11 authored materials, amber emissive lights). Both models face +Z
authored. The earlier lawful fallbacks (`mothership-fallback.glb`,
`crescent-fallback.glb`) were removed from the game assets. CC-BY credits
for Tink and Jungle Jim appear above and in the in-game Settings screen.
