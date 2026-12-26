# Starfighter: Guardians of Verdania 🚀

A third-person 3D fighter-spaceship game for the phone browser, with a
story told in chapters. **Version 3.3.0** (local, unpublished — awaiting Raz's approval; live is 3.2.3).

**The story.** Humanity spread across the galaxy; its forces are
color-coded — the **Blue Watch** guards the colonies, Green is the galactic
military, White researches, Yellow negotiates, Red is undecided.
**Captain Rio** of the Blue Watch patrols several colonies in the
**Blue Arrow**, with six unmanned **Arrowhead** drones flying spearhead
ahead of her (3 right, 3 left; they scatter to targets in battle).
A distress call comes from **Verdania**, a warm farming and fishing world
of golden export fields, lakes, greenhouses and family communities.
Rio jumps there by hyperspace (the trapezoid stern engine) and finds a
**Gorgak** vanguard — hungry cyborg aliens eating the planet through
siphon towers, guarded by a crescent cruiser and an organic mothership.
Rio does not know it is only a vanguard… until the final signal.

**Weapons.** Intake lasers (hold FIRE; they also break asteroids —
HP scales with rock size, fragments drift and can damage you, so fire
carves a path through the belt) and the magnetic **energy ball**:
press PULSE once to charge (wave core → engines, ball forms ahead),
press again to release. It bursts on impact, stuns Gorgak and drops
shields. A charged ball cannot be held — after 5 seconds (with warning)
it safe-discharges. Cooldown between shots is independent of charging.

Story is delivered in parts, all skippable and semi-transparent: intro
card, hyperspace jump, briefing before each chapter, radio comms, ending
card. Between chapters you earn **Core Energy** for upgrades (triple
lasers, ball overcharge, shield, engine/Arrowheads), persisted locally.

**Chapters:** 1. Silence in Orbit → 2. Descent into Fire (normal flight
down) → 3. Heart of the Fields (shielded siphon tower + crescent cruiser)
→ 4. Return to Orbit → 5. The Devourer (organic mothership boss).

**Version 3.3.0** — shown small in the bottom-left corner of the menu only
(hidden in play; small inside the mission/pause panels), and
used as the cache-bust (`?v=3.3.0`) on the entry script, vendor bundles,
every relative module import and every model/texture URL. A test fails if
any of these disagree. To bump: update the label in `index.html`,
`VERSION` in `src/config.js`, and every `?v=` in `index.html`, `src/*.js`
and `vendor/GLTFLoader.js` / `vendor/BufferGeometryUtils.js`.

## Run it locally (from a clean machine)

Prerequisites: `git` and `python3` (or any static file server).

```sh
git clone https://github.com/razashtar93/starfighter.git
cd starfighter
python3 -m http.server 8000
```

Then open **http://localhost:8000/** — you should see the
STARFIGHTER menu with the Blue Arrow orbiting above Verdania, and
"Version 3.3.0" in the bottom-left corner. (This game lives in its own
repo, `razashtar93/starfighter`, with `index.html` at the repo root;
it used to live under `ashtar-blasters/star-fighter/`.)

On the phone, landscape is the primary orientation; portrait is playable
too. Add to home screen for true fullscreen on iPhone.

## Controls — like a plane

The Blue Arrow **always flies forward; it can never stand still.**

| Action | Touch | Keyboard |
| --- | --- | --- |
| Steer: up = nose up, down = nose down, left/right = turn (banks into turn) | Left joystick | WASD / arrows |
| Throttle (speed; zero throttle still flies) | Vertical slider, right edge | R / F or Shift / Ctrl |
| Fire lasers (hold) | 🎯 FIRE | Space |
| Energy ball: press to charge, press again to release (5s safe discharge) | ⚡ PULSE | E |
| Pause | ❚❚ button | P / Esc |

No homing missiles, no boost button. A red ring means a target is locked
and lasers bend toward it. Your six **Arrowhead drones** fly spearhead ahead of you, absorb first
fire, and scatter 3-right / 3-left to their own targets in battle.
without taking fire, and ripples visibly when a hit lands on it.

## Architecture

Modules split by concern, dependencies one-way, no cycles (tested):

- `src/config.js` — content/tuning as data: flight/magnetic energy ball (press to charge, press to release; 5s safe discharge)
  types, missions, **story text** (intro/briefings/comms/ending), upgrades,
  deterministic terrain/biome functions, asteroid field, LOD bands.
- `src/sim.js` — **pure simulation**: GTA-plane flight (smoothed stick,
  pitch/yaw/bank, throttle with a hard minimum speed), lasers, magnetic energy ball (press to charge, press to release; 5s safe discharge)
  Arrowhead flock, Gorgak behaviors (scout/flyer/brute manta ships, mech
  walkers with mortar arcs, shielded siphon tower, enraging capital ship),
  Core Energy upgrades, story comms events, zone transitions. No DOM, no
  Three.js; unit-tested in Node.
- `src/enemy-fire.js` — enemy bolt fire: cooldowns and staggered
  triple-bursts for heavies (boss/tower/crescent/brute).
- `src/asteroids.js` — destructible asteroids: HP/damage, fragment
  debris (capped at 72), ship/fragment collision, laser-vs-rock.
- `src/sky-fx.js` — atmosphere effects controller: crepuscular rays +
  vapor cone state/quality gating (cone is planet-only, never space).
- `src/missions.js` — current chapter, objective marker (patrol first,
  gate once clear), enemy display names.
- `src/attitude.js` — Ladder HUD math: pitch ladder, bank arc, heading
  (cyan/amber, transparent; drawn by `src/ui.js`).
- `src/camera.js` — pure chase camera: always behind+above the ship
  along its heading/pitch, looking along travel, with only a small
  lag/steer offset for feel (hard behind-ship constraint).
- `src/terrain.js` — pure swept terrain/water impact (scrape vs fatal crash).
- `src/perf.js` — adaptive quality governor (frame-time EMA + spikes,
  tier step-down/up with hysteresis) and the staggered prewarm runner.
- `src/assets.js` — loads the real CC0 glTF models, normalizes
  scale/centering/orientation, extracts instanced geometry for
  trees/rocks/bushes. Procedural fallbacks stay if a model fails.
- `src/world.js` — Three.js renderer + per-frame sync only: renderer/camera,
  mesh↔sim sync (ship, Arrowheads, enemies, projectiles), LOD assignment,
  quality tiers, chase camera, HUD projection. Reads the sim, never
  mutates it. (Split from a 2,029-line god file in the v3.0.0 audit.)
- `src/scenes.js` — static zone construction: space sector (asteroid belt,
  sun/moon, gates) and Verdania surface (terrain, ocean, field patchwork,
  settlements, vegetation placement).
- `src/procedural.js` — primitive-built fallback hulls (player ship, drone,
  fighter, turret, boss) shown until/unless glTF models load.
- `src/enemy-models.js` — dressed capital models: siphon tower, crescent
  cruiser, organic mothership (real hull + core/shield/glow/lights).
- `src/effects.js` — pooled FX: particle systems, explosion kit (shader
  fireball, shockwave, debris, light flash), energy-ball meshes, Arrowhead
  drone meshes. Pre-allocated ring buffers; the frame loop allocates
  nothing here.
- `src/gfx.js` — procedural textures, shader water/sky, clouds, wind,
  baked AO, bloom post.
- `src/input.js` — joystick + FIRE/magnetic energy ball (press to charge, press to release; 5s safe discharge)
  held input on touchcancel/blur.
- `src/audio.js` — synthesized SFX + recorded CC0 music loop.
- `src/ui.js` — menu/settings/pause/end, semi-transparent HUD (small
  mission chip in the corner, radio comms line), story/briefing/upgrade
  cards, markers, radar. Actions injected from `main.js`.
- `src/telemetry.js` — observability: ring-buffer frame samples + event
  log (pure, no imports). Exposed as `window.__starfighterTelemetry`
  (`snapshot()`, `events`, `start()`/`stop()`/`clear()`,
  `toggleOverlay()`); per frame: position/yaw/pitch/roll/speed/velocity,
  nose-vs-velocity angle, camera position + behind distance + `viewDot`
  (camera-behind check), chapter, enemies/drones alive, hull/shield,
  input, frame time. Events: chapter start, energy-ball
  charge/fire/discharge, crash, victory/defeat, quality step. Optional
  small transparent overlay with `?telemetry=1` (off by default).
- `src/state.js`, `src/storage.js` — screen/settings state; localStorage
  save (settings, best/wins, **upgrades + Core Energy**) with fallbacks.
- `src/main.js` — composition root: story flow (intro → briefing → play →
  upgrades between chapters → ending), pause-on-interruption, fades.
- `vendor/` — Three.js r160 + GLTFLoader (MIT), vendored, no CDN.
- `assets/` — CC0 models/textures/music; see `ASSETS.md` for provenance.
- `index.html` — markup + CSS, safe-area-inset offsets everywhere.

Invariants: sim is the single source of truth; terrain height is baked
into a node grid (`TERRAIN_GRID`) and `terrainHeight()` interpolates the
exact triangles the mesh renders, so collision and visuals are the same
surface; HUD/controls show only
in gameplay and are semi-transparent; hidden tab pauses game + music;
cancelled touches never stick; pixel ratio capped, scenery instanced.

## How to change things

- **Balance / weapons / flight feel** — numbers live in `src/config.js`
  (`PLAYER`, `ENEMIES`, `WORLD`); rules live in `src/sim.js`. Add a test in
  `tests/sim.test.js` for any rule change.
- **Story text / chapters** — `STORY` and `MISSIONS` in `src/config.js`;
  delivery flow (intro → briefing → comms → ending) in `src/main.js`,
  card rendering in `src/ui.js`.
- **Player ship / drones / enemies (look)** — model files + fallback chains
  in `src/assets.js` (`MODEL_FILES`); primitive fallbacks in
  `src/procedural.js`; capital-ship dressing in `src/enemy-models.js`.
  Record provenance/license in `ASSETS.md` and Settings credits.
- **Planet / space scenery** — `src/scenes.js`; shared terrain height/biome
  are pure functions in `src/config.js` (mesh, placement and collision all
  read the same source).
- **Effects / explosions / energy ball visuals** — `src/effects.js`.
- **Camera feel** — deadzone/offset/follow tuning in `src/camera.js`
  (`CHASE`); tests in `tests/camera-crash.test.js`.
- **Flight calibration** — reference-game targets, before/after table
  and sources in `CALIBRATION.md`; invariants in
  `tests/calibration.test.js`. Autopilot playtest: `node qa/autopilot.mjs`
  (video + telemetry in `qa/autopilot-output/`, gitignored).
- **Performance / lag** — prewarm steps in `src/world.js` (menu loading
  bar), governor thresholds in `src/perf.js`, tier costs (pixel ratio /
  bloom / shadows) in `world.applyQuality`. Tests in `tests/perf.test.js`.
- **HUD / menus / touch controls** — markup+CSS in `index.html`, behavior in
  `src/ui.js` + `src/input.js`. Keep HUD panels ≤0.25 alpha (tested).
- **Version bump** — menu label in `index.html`, `VERSION` in
  `src/config.js`, every `?v=` in `index.html`, `src/*.js`, `vendor/*.js`;
  a test fails if any disagree.

## Assets (real models — see ASSETS.md for provenance)

Blue Arrow kitbash, Arrowhead drones, Gorgak manta ships, mech, rocks,
alien trees/bushes/plants and settler base/domes/solar/radar are
**Quaternius / Mint models (CC0 1.0)**, verified on their source pages on
2026-12-24. The boss is **"Spaceship Organic" by Tink (CC-BY 4.0,
Sketchfab)** in its original orange, and the mid-size cruiser is
**"Alien Crescent Cruiser Mothership" by Jungle Jim (CC-BY 4.0,
Sketchfab)**; both were merged/decimated/texture-compressed for phone web
(mothership 10.9 MB → 1.22 MB, crescent 6.5 MB → 0.75 MB) and are credited
in ASSETS.md and the in-game Settings screen. Asteroids use an
**ambientCG "Rock 064" PBR texture (CC0)**, resized to 512². Music is
**"Observing the Star" by yd (CC0, OpenGameArt)**.
Terrain/sky/water/particles/effects/SFX are procedural.

## Graphics & performance

PBR materials with PMREM environment probes, hydraulic-erosion terrain
(domain-warped ridged crests, carved gullies, strata bands, slope-aware
snow; baked grid, exact collision), crepuscular ray shafts over the
ridges and a vapor cone at high speed in atmosphere only (both
quality-gated; the adaptive governor sheds them on the low tier),
baked AO in terrain vertex colors, real-time sun shadows on the planet (tight player-following
camera; off on Low), LOD (detailed near / impostor far / culled props,
reassigned a few times a second), instancing for asteroids/trees/props,
shader water (waves/fresnel/foam), sky shader, atmosphere shell, bloom
post pass (off on Low), ACES tone mapping. Quality tiers Low/Auto/High;
Auto drops to Low once if the frame rate struggles. Draw calls are
measured by the QA harness (planet and boss frames).

## Audio

SFX are synthesized with WebAudio (distinct laser/magnetic energy ball (press to charge, press to release; 5s safe discharge)
upgrade sounds). Music is the recorded CC0 loop above, played as a media
file: on iPhone the **silent switch mutes SFX but music keeps playing**.
Both have toggles in Settings. Audio starts on the Launch tap.

## Settings & dev mode

Music, effects, vibration, graphics quality. Developer tools jump to the
planet/boss/victory/defeat, toggle invincibility, full repair — used for
QA of hard-to-reach screens.

## Tests

```sh
cd starfighter
node --test
```

95 tests: flight model (pitch/yaw/bank, auto-level, velocity aligned
  with the nose, throttle never-zero, turn radius), camera always
  behind the ship in climb/dive/turn,
magnetic energy ball (press to charge, press to release; 5s safe discharge)
flock formation/scatter, energy-ball charge/discharge/cooldown, upgrades, story completeness, mission chain through both
zone transitions to victory, collisions, biomes, LOD, telemetry (ring buffer, stats, angle math),
module structure,
version consistency, English-only UI, HUD transparency + corner chip,
no-missile/no-boost/no-Beethoven, assets ledger, storage persistence
(including upgrades), DOM-id coverage, interruption handling, dev mode.

Headless QA (drives the real page in Chromium, screenshots in `qa/shots/`):

```sh
cd starfighter
python3 -m http.server 8123 &
node qa/qa.mjs http://localhost:8123/
```

**Autopilot playtest** (`qa/autopilot.mjs`) — the bot plays the real game
continuously in headless Chromium (smooth stick sequences: level, climb,
dive, turns, lasers, energy-ball charge/release, dev-jump planet + boss
chapters, portrait segment), captures frames at 8fps of sim time (headless SwiftShader renders ~2fps, so the bot steps the sim at 60Hz with interpolated stick input), encodes a video,
and asserts the flight invariants from telemetry (nose-vs-velocity angle
< 5°, camera `viewDot` > 0.7, no page errors; nonzero exit on failure).
It spawns its own static server for the repo root unless given a base URL:

```sh
cd starfighter
node qa/autopilot.mjs            # or: node qa/autopilot.mjs http://localhost:8000/
```

Outputs land in `qa/autopilot-output/` (gitignored): `autopilot.mp4`,
`contact-sheet.png`, `key-*.png`, `telemetry.json` (full snapshot +
summary). Needs the Playwright headless Chromium
(`~/.cache/ms-playwright/...`, override with `CHROME=`) and `ffmpeg`.
Frame times there are SwiftShader (software GL), not phone performance.

## Publishing

Static hosting via GitHub Pages from this repo's root:
`https://razashtar93.github.io/starfighter/?v=3.3.0` (repo
`razashtar93/starfighter`; the `?v=` must match the menu label).
Publishing needs Raz's approval per push. **Binary assets** (22 `.glb`
models ≈ 3.4 MB, music `.ogg` ≈ 0.8 MB, 3 texture JPEGs) cannot go through
a text-only snapshot route; they need a real git push of binary files (or
an equivalent binary-capable upload), split into batches — expect roughly
one approval card per push batch, so plan for several cards (models first,
then music/textures, then code), and warn Raz before the first card
appears. Upload assets before/with the code that references them, enable
Pages (Settings → Pages → deploy from `main`, root) on first publish, then
reload the published URL until the menu shows "Version 3.3.0" before
asking Raz to test (Pages + phone caches lag).

Version history note: 3.3.0 (local, unpublished) = hydraulic-erosion mountains (baked terrain grid, collision = rendered triangles) + crepuscular rays + atmosphere-only vapor cone + destructible asteroids with fragment debris + side-engine thrust fix (glow/flame/nozzle/light on the real nacelles; center trapezoid dormant in normal flight); 3.2.3 = HUD layout D right instrument column (attitude ladder in a small side circle, mission collapsed tap-to-open, version menu-only, throttle clear of mission panel, labels de-stack); 3.2.2 = campaign balance (interceptor patrols in chapters 2/4, boss fire 1.0-1.5s / bolt 6, planet triple-fire staggered, Ladder HUD attitude indicator; measured with qa/balance.mjs bot, tests/balance.test.js); 3.2.1 = iOS zoom lock (Safari ignores
user-scalable=no; touch-action + gesture/double-tap guards, menus stay
scrollable) + chapter 1 is four waves (was 7 ships, cleared in seconds,
so the upgrade screen popped immediately); 3.2.0 = own-repo move + telemetry/autopilot
observability (no gameplay change); 3.0.2 was the last build published
from the old `ashtar-blasters/star-fighter/` location.
