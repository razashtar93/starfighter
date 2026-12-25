# Flight calibration vs reference games (v3.2.0, 2026-12-25)

Raz asked for calibration against reference games instead of guessed
numbers. Exact flight-model constants are rarely published, so evidence
is labelled: **[Measured/derived]**, **[Code]**, **[Estimate]**.
Estimates are not properties of the reference games.

## References and relevance

- **Star Fox 64/Zero** — on-rails corridor + all-range arenas. Highest
  relevance for ship framing, attitude limits, auto-recovery; corridor
  movement is not a heading/turn model.
  https://en.wikipedia.org/wiki/SF64
- **Ace Combat (Standard controls)** — free flight, direct turning with
  automatic banking. Highest relevance for turn/pitch/roll rates.
  Community timings: full loops ~6.85–9.7 s across aircraft
  (37–53°/s derived). https://gamefaqs.gamespot.com/boards/204770-ace-combat-7-skies-unknown/77447535
  Third-person FOV reported 63° by an FOV-editor mod.
  https://www.nexusmods.com/acecombat7skiesunknown/mods/2408
  Extracted flight data (pitch peak ~37–51°/s, roll ~121–148°/s,
  rudder yaw only 6–10°/s): https://ac8-database.pages.dev/aircraft/su30sm_L001/
- **Sky Force Reloaded** — portrait shmup; relevance is portrait
  readability/touch only, no flight physics.
- **War Wings** — mobile WWII dogfighting; sustained turn basis
  ~15–25°/s (WWII data: Spitfire 360° in ~19 s, Bf 109 ~25 s).
  Too slow for short always-forward encounters; used as a lower bound.
  https://www.wwiiaircraftperformance.com/org/spitcom/mk1/mk1-109e.html
- **GTA V planes** — free flight, no auto-level, unrestricted roll.
  Chase-camera weight reference only; handling multipliers are not
  degrees/second. https://gtamods.com/mediawiki/index.php?title=Handling.meta&oldid=19162
- **Star Fox 64 barrel roll [Code]** — 30°/player-update for 10 updates
  then decaying (decompilation summary; updates not tied to displayed
  frames, so duration is a derived estimate).
  https://frameadvance.net/claims/sf64/

## Before / target / after (measured in sim, full stick, 60 Hz)

| Metric | Before 3.1.0 | Reference target | After 3.2.0 |
|---|---:|---:|---:|
| Heading turn rate | 66°/s | 42–55°/s | **50°/s** (yawRate 0.88) |
| 90° turn | 1.48 s | 1.6–2.1 s | **1.90 s** |
| 180° turn | 2.85 s | 3.2–4.2 s | **3.68 s** |
| Pitch rate | 54°/s | 38–50°/s | **46°/s** (pitchRate 0.80) |
| Max pitch | 47° | ±55–65° | **55°** (maxPitch 0.96) |
| Bank angle | 45° | 50–65° | **58°** (maxBank 1.02) |
| Bank entry | ~0.5 s | 0.25–0.40 s | **~0.3 s** (roll blend 7/s) |
| Auto-level to 10% pitch | 3.17 s | 0.8–1.2 s | **~1.3 s** (pitchLevelRate 2.4, incl. stick smoothing) |
| Camera heading lag, full turn | ~3° (rigid) | 5–12° | **~8°** (yawFollowRate 6, tau~0.17 s) |
| Camera position smoothing | tau 0.07 s | tau 0.08–0.15 s | **tau 0.11 s** (posFollowRate 9) |
| Landscape FOV / ship width | 64–72° / ~20% | 60–68° / 22–30% | **61–67° / ~26%** (back 46→30) |
| Portrait FOV / ship width | 76–81° / ~42% | 82–92° / 32–42% | **80–84° / ~40%** |

Ship-width figures are geometric estimates (model size 27 units,
camera back/up, FOV, phone aspect), not pixel measurements.
Camera must always stay behind the ship (Raz, 2026-12-24) — lag is
feel only, hard behind-ship constraint unchanged.

## Visual fixes in the same release (from autopilot findings)

- Ship bigger in landscape (camera back 46→37, FOV 64→61 base).
- Arrowhead drones more visible: model 11→14.5 units, engine glow
  sprite 4.5→9, eye larger.
- Target labels de-stacked (28 px steps, nearest 5 enemies only).
- HUD actually transparent: panel alpha 0.18→0.10, backdrop blur
  removed (blur read as opaque in the autopilot video).

Invariants are pinned in `tests/calibration.test.js`. Real-device
feel remains Raz's verdict; headless numbers cannot replace it.
