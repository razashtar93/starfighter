// Composition root: wires sim, world, input, audio and UI; runs the loop.
// Owns screen flow, pause-on-interruption and zone-transition fades.
import { createSim, stepSim, jumpToPhase, continueFreeFlight, applyUpgrade } from './sim.js?v=3.2.2';
import { createWorld } from './world.js?v=3.2.2';
import { initInput, input, clearInput } from './input.js?v=3.2.2';
import { initUi, showScreen, updateHud, showBanner, showEnd, setBestLine, showIntro, showBriefing, showEnding, showComms, commsText, showUpgrades, hideUpgrades } from './ui.js?v=3.2.2';
import { initAudio, sfx, startMusic, stopMusic, pauseMusic, resumeMusic, applyMusicSetting } from './audio.js?v=3.2.2';
import { state } from './state.js?v=3.2.2';
import { loadSave, saveSave } from './storage.js?v=3.2.2';
import { PLAYER } from './config.js?v=3.2.2';
import { createQualityGovernor, governorStep, QUALITY_TIERS } from './perf.js?v=3.2.2';
import { createTelemetry, exposeTelemetry } from './telemetry.js?v=3.2.2';

const saved = loadSave();
state.settings = saved.settings;
state.progress = saved.progress;
state.upgrades = saved.upgrades;
state.coreEnergy = saved.coreEnergy;

let sim = createSim(state.upgrades);
sim.coreEnergy = state.coreEnergy;
let storyPaused = false; // story/upgrade card open: world renders, sim waits
let suppressBriefing = false;
const world = createWorld(document.getElementById('game'));
world.setQuality(state.settings.quality);
world.resize();
setBestLine(state.progress);

let lastTime = performance.now();
let menuTime = 0;
let fade = 0;          // 0..1 white fade for zone transitions
let fadeDir = 0;
const governor = createQualityGovernor(0); // adaptive auto quality (perf.js)
const telemetry = createTelemetry(); // observability ring buffer (telemetry.js)
exposeTelemetry(telemetry); // window.__starfighterTelemetry for QA/dev
if (new URLSearchParams(location.search).get('telemetry') === '1') telemetry.setOverlay(true);

let userGestured = false;
window.addEventListener('pointerdown', () => { userGestured = true; }, { once: true });
window.addEventListener('keydown', () => { userGestured = true; }, { once: true });
function vibrate(pattern) {
  if (state.settings.vibration && userGestured && navigator.userActivation?.hasBeenActive !== false) {
    try { navigator.vibrate?.(pattern); } catch { /* unsupported */ }
  }
}

function startGame() {
  initAudio(state.settings);
  sim = createSim(state.upgrades);
  sim.coreEnergy = state.coreEnergy;
  sim.invincible = devInvincible;
  telemetry.recordEvent('chapter', { chapter: 0, mission: 'drones' }, sim.time);
  state.screen = 'playing';
  showScreen('playing');
  world.snapCamera(sim);
  input.throttle = sim.player.throttle;
  storyPaused = true;
  showIntro(() => showHyperspace(() => showBriefing('drones', () => {
    storyPaused = false;
    showComms('BLUE WATCH: Gorgak scouts in the belt. Weapons free, Rio.');
    startMusic();
    sfx.objective();
  })));
}
// Opening hyperspace jump: trapezoid engine charges, star streaks, exit
// into the belt. Skippable by tap; world renders behind the overlay.
function showHyperspace(onDone) {
  const el = document.getElementById('hyperspaceOverlay');
  if (!el) { onDone?.(); return; }
  el.hidden = false;
  el.classList.remove('jump');
  void el.offsetWidth; // restart CSS animation
  el.classList.add('jump');
  sfx.gate();
  let done = false;
  const finish = () => { if (done) return; done = true; el.hidden = true; el.onclick = null; onDone?.(); };
  el.onclick = finish;
  setTimeout(finish, 2600);
}

function endGame() {
  state.screen = sim.over;
  if (sim.score > state.progress.best) state.progress.best = sim.score;
  if (sim.over === 'victory') state.progress.wins += 1;
  saveSave(state);
  setBestLine(state.progress);
  showEnd(sim, state.progress);
  showScreen(state.screen);
  clearInput();
  if (sim.over === 'victory') sfx.win(); else sfx.lose();
}

function pauseGame() {
  if (state.screen !== 'playing' || storyPaused) return;
  state.screen = 'paused';
  showScreen('paused');
  clearInput();
  pauseMusic();
}

function resumeGame() {
  if (state.screen !== 'paused') return;
  state.screen = 'playing';
  showScreen('playing');
  resumeMusic();
  lastTime = performance.now();
}

function quitToMenu() {
  state.screen = 'menu';
  sim = createSim(state.upgrades);
  sim.coreEnergy = state.coreEnergy;
  sim.invincible = devInvincible;
  storyPaused = false;
  showScreen('menu');
  clearInput();
  stopMusic();
}

let devInvincible = false;
let pendingBriefing = null;
const actions = {
  play: startGame,
  pause: pauseGame,
  resume: resumeGame,
  restart: startGame,
  quitToMenu,
  freeFlight() {
    continueFreeFlight(sim);
    state.screen = 'playing';
    showScreen('playing');
    world.snapCamera(sim);
    storyPaused = false;
    suppressBriefing = true;
    startMusic();
  },
  ui: () => { initAudio(state.settings); sfx.ui(); },
  story() { initAudio(state.settings); showIntro(() => {}); },
  upgradeContinue() {
    hideUpgrades();
    const next = pendingBriefing;
    pendingBriefing = null;
    if (next) showBriefing(next, () => { storyPaused = false; });
    else storyPaused = false;
  },
  settingsChanged() {
    saveSave(state);
    governor.tier = 0; governor.sinceChange = 0;
    world.setQuality(state.settings.quality);
    applyMusicSetting();
  },
  devJump(where) {
    initAudio(state.settings);
    document.getElementById('settingsOverlay').hidden = true;
    if (where === 'planet') jumpToPhase(sim, 2);
    else jumpToPhase(sim, 4);
    state.screen = 'playing';
    showScreen('playing');
    world.snapCamera(sim);
    storyPaused = false;
    suppressBriefing = true;
    startMusic();
  },
  devEnd(kind) {
    document.getElementById('settingsOverlay').hidden = true;
    if (kind === 'victory') {
      sim.score = Math.max(sim.score, 4200);
      sim.over = 'victory';
    } else {
      sim.player.hull = 0;
      sim.over = 'defeat';
    }
    endGame();
  },
  devInvincible() {
    devInvincible = !devInvincible;
    sim.invincible = devInvincible;
    return devInvincible;
  },
  devRepair() {
    sim.player.hull = PLAYER.hull;
    sim.player.shield = sim.stats.shieldMax;
    sfx.objective();
  },
};

initUi(actions, state.settings);
initInput({ onPause: () => (state.screen === 'playing' ? pauseGame() : resumeGame()) });
showScreen('menu');
// Prewarm on the opening screen: build both scenes, load/apply models,
// pool enemy meshes, compile shaders and upload textures in staggered
// steps with a progress bar, so gameplay starts spike-free. Launch
// unlocks when ready (or if anything fails — procedural fallback).
{
  const playBtn = document.getElementById('playBtn');
  const fill = document.getElementById('loadingFill');
  const text = document.getElementById('loadingText');
  const wrap = document.getElementById('loadingWrap');
  const unlock = () => { playBtn.disabled = false; if (wrap) wrap.hidden = true; };
  world.prewarm(sim, (frac, label) => {
    if (fill) fill.style.width = `${Math.round(frac * 100)}%`;
    if (text) text.textContent = frac >= 1 ? 'Ready' : `${label}… ${Math.round(frac * 100)}%`;
  }).then(unlock).catch((err) => { console.error('prewarm failed', err); unlock(); });
}

// Phone interruptions: hidden tab / lost focus pauses game and music;
// a cancelled touch clears held input (handled in input.js).
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pauseGame();
});
window.addEventListener('blur', () => pauseGame());
window.addEventListener('resize', () => world.resize());
window.addEventListener('orientationchange', () => setTimeout(() => world.resize(), 60));
document.addEventListener('contextmenu', (e) => {
  if (state.screen === 'playing') e.preventDefault();
});
// Zoom lock (gesture/pinch/double-tap) lives in input.js initZoomLock.

function pickUpgrade(id) {
  if (applyUpgrade(sim, id)) {
    // 'upgrade' event refreshes the panel; if energy remains, stay open.
    handleSimEvents();
    if (sim.coreEnergy <= 0) actions.upgradeContinue();
  }
}

function handleSimEvents() {
  const events = sim.events.splice(0, sim.events.length);
  telemetry.noteSimEvents(events, sim);
  world.handleEvents(events);
  for (const ev of events) {
    switch (ev.type) {
      case 'laser': sfx.laser(); break;
      case 'enemyFire': sfx.enemyFire(); break;
      case 'hit': sfx.hit(); break;
      case 'lock': sfx.lock(); break;
      case 'noLock': sfx.noLock(); break;
      case 'ballChargeStart': sfx.ballCharge(); break;
      case 'ballReady': sfx.ballReady(); vibrate(30); break;
      case 'ballFire': sfx.ballFire(); vibrate([40, 30, 70]); break;
      case 'ballDischarge': sfx.ballDischarge(); break;
      case 'ballWarning': sfx.ballWarning(); vibrate([30, 40, 30]); break;
      case 'ballImpact': sfx.explosion(true); vibrate([50, 40, 80]); break;
      case 'droneFire': sfx.drone(); break;
      case 'enrage': sfx.enrage(); vibrate([70, 40, 70]); break;
      case 'comms': showComms(commsText(ev)); sfx.comms(); break;
      case 'coreEnergy':
        state.coreEnergy = sim.coreEnergy; saveSave(state); break;
      case 'upgrade':
        state.upgrades = { ...sim.upgrades };
        state.coreEnergy = sim.coreEnergy;
        saveSave(state); sfx.upgrade();
        showUpgrades(sim, pickUpgrade);
        break;
      case 'briefing':
        if (suppressBriefing) { suppressBriefing = false; break; }
        if (state.screen === 'playing' && !sim.over) {
          storyPaused = true;
          clearInput();
          if (sim.coreEnergy > 0) {
            pendingBriefing = ev.mission;
            showUpgrades(sim, pickUpgrade);
          } else {
            showBriefing(ev.mission, () => { storyPaused = false; });
          }
        }
        break;
      case 'explosion': sfx.explosion(ev.big); vibrate(ev.big ? [60, 40, 90] : 35); break;
      case 'playerHit': sfx.playerHit(); vibrate(45); break;
      case 'crash': sfx.crash(); vibrate([50, 30, 50]); break;
      case 'objective': sfx.objective(); break;
      case 'banner': showBanner(ev.title, ev.detail); break;
      case 'zone':
        sfx.gate();
        fade = 1; fadeDir = -1;
        world.snapCamera(sim);
        break;
      case 'victory':
        storyPaused = true;
        showEnding(() => { storyPaused = false; endGame(); });
        break;
      case 'defeat':
        // Let the explosion play before the defeat panel covers it
        // (Raz crashed into a mountain and never saw the ship die).
        if (state.screen === 'playing') setTimeout(() => { if (sim.over === 'defeat') endGame(); }, 1500);
        else endGame();
        break;
      default: break;
    }
  }
}

function frame(now) {
  requestAnimationFrame(frame);
  const rawDt = (now - lastTime) / 1000;
  const dt = Math.min(0.05, rawDt);
  lastTime = now;

  if (state.screen === 'menu') {
    menuTime += dt;
    world.renderMenu(sim, menuTime);
    return;
  }
  if (state.screen === 'paused') return; // frozen frame behind the panel

  if (state.screen === 'playing') {
    if (!storyPaused) {
      stepSim(sim, input, dt);
      input.ball = false; // edge-triggered
      handleSimEvents();
    }
    updateHud(sim, world);
    // Adaptive quality: step pixel-ratio/bloom/shadows down (or back up)
    // based on real frame times, so lag moments self-heal (perf.js).
    if (state.settings.quality === 'auto') {
      const tier = governorStep(governor, rawDt);
      if (tier !== null) { world.setQualityTier(tier); telemetry.recordEvent('quality', { tier }, sim.time); }
    }
  }
  world.render(sim, dt);
  if (state.screen === 'playing')
    telemetry.sample(now / 1000, dt, rawDt * 1000, sim, world.camera.position, input);

  if (fadeDir !== 0) {
    fade += fadeDir * dt * 1.6;
    if (fade <= 0) { fade = 0; fadeDir = 0; }
    document.getElementById('fade').style.opacity = String(fade);
  }
}
requestAnimationFrame(frame);

// QA / dev hook: lets the headless harness drive the real game.
window.__starfighter = {
  get sim() { return sim; },
  get state() { return state; },
  actions, input, world, governor, updateHud, qualityTiers: QUALITY_TIERS,
  step(dt, inp) { stepSim(sim, { ...input, ...inp }, dt); handleSimEvents(); },
};
