// Composition root: wires sim, world, input, audio and UI; runs the loop.
// Owns screen flow, pause-on-interruption and zone-transition fades.
import { createSim, stepSim, jumpToPhase, continueFreeFlight, applyUpgrade } from './sim/sim.js?v=3.4.0';
import { createWorld } from './render/world.js?v=3.4.0';
import { initInput, input, clearInput } from './platform/input.js?v=3.4.0';
import { initUi, showScreen, updateHud, showBanner, showEnd, setBestLine, showIntro, showBriefing, showEnding, showComms, commsText, showUpgrades, hideUpgrades, setMissionOpen, isMissionOpen } from './ui/ui.js?v=3.4.0';
import { initAudio, sfx, startMusic, stopMusic, pauseMusic, resumeMusic, applyMusicSetting } from './platform/audio.js?v=3.4.0';
import { state } from './app/state.js?v=3.4.0';
import { loadSave, saveSave } from './platform/storage.js?v=3.4.0';
import { PLAYER, VERSION, TELEMETRY } from './content/config.js?v=3.4.0';
import { createQualityGovernor, governorStep, QUALITY_TIERS } from './sim/perf.js?v=3.4.0';
import { createTelemetry, exposeTelemetry } from './observability/telemetry.js?v=3.4.0';
import { createBrowserTelemetryClient, attachTelemetryHooks } from './observability/telemetry-client.js?v=3.4.0';

const saved = loadSave();
state.settings = saved.settings;
state.progress = saved.progress;
state.upgrades = saved.upgrades;
state.coreEnergy = saved.coreEnergy;

let sim = createSim(state.upgrades);
sim.coreEnergy = state.coreEnergy;
let storyPaused = false; // story/upgrade card open: world renders, sim waits
let missionPaused = false; // mission panel open (v3.2.3): sim waits while reading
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
exposeTelemetry(telemetry); telemetry.setPerfInfo(() => world.perfInfo());
if (new URLSearchParams(location.search).get('telemetry') === '1') telemetry.setOverlay(true);
// Remote telemetry (opt-in, anonymous; PRIVACY.md). Disabled until the
// Worker is deployed and TELEMETRY.endpoint is set in config.js.
const remoteTelemetry = createBrowserTelemetryClient({
  endpoint: TELEMETRY.endpoint, version: VERSION,
  canvas: document.getElementById('game'),
  context: () => {
    const perf = world.perfInfo();
    return { chapter: sim.phaseIndex + 1, zone: sim.zone,
      quality: state.settings.quality, qualityTier: perf.qualityTier,
      pixelRatioCap: perf.pixelRatioCap,
      drawCalls: perf.drawCalls, triangles: perf.triangles };
  },
});
attachTelemetryHooks(remoteTelemetry, { canvas: document.getElementById('game') });
if (remoteTelemetry.consent === 'granted') state.settings.telemetry = true;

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
  if (isMissionOpen()) setMissionOpen(false, true); // restart from pause
  missionPaused = false; clearInput(); // nothing carried in from menu/last run
  showScreen('playing');
  world.snapCamera(sim);
  input.throttle = sim.player.throttle;
  storyPaused = true;
  showIntro(() => showHyperspace(() => showBriefing('drones', () => {
    storyPaused = false;
    clearInput(); // keys tapped while reading must not queue up
    showComms('BLUE WATCH: Gorgak scouts in the belt. Weapons free, Rio.');
    startMusic();
    sfx.objective();
  })));
}
// Opening hyperspace jump, skippable by tap.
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
  clearInput(); // nothing pressed while paused may queue into flight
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
  missionPaused = false;
  showScreen('menu');
  clearInput();
  stopMusic();
}

let devInvincible = false;
let pendingBriefing = null;
const actions = {
  play: startGame,
  pause: pauseGame,
  missionOpen(open, keepPaused) { // panel open freezes sim+music; close resumes
    missionPaused = open;
    if (open) { clearInput(); pauseMusic(); }
    else if (!keepPaused && state.screen === 'playing') { resumeMusic(); lastTime = performance.now(); }
  },
  resume: resumeGame,
  restart: startGame,
  quitToMenu,
  freeFlight() {
    continueFreeFlight(sim);
    clearInput();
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
    clearInput();
    const next = pendingBriefing;
    pendingBriefing = null;
    if (next) showBriefing(next, () => { storyPaused = false; clearInput(); });
    else storyPaused = false;
  },
  settingsChanged() {
    saveSave(state);
    governor.tier = 0; governor.sinceChange = 0;
    world.setQuality(state.settings.quality);
    applyMusicSetting();
    // Settings toggle is the standing consent control; turning it on
    // grants, turning it off after a grant revokes. An untouched
    // first-run choice stays unasked.
    if (state.settings.telemetry) remoteTelemetry.setConsent('granted');
    else if (remoteTelemetry.consent === 'granted') remoteTelemetry.setConsent('denied');
  },
  telemetryConsent(granted) {
    state.settings.telemetry = granted;
    remoteTelemetry.setConsent(granted ? 'granted' : 'denied');
    saveSave(state);
  },
  devJump(where) {
    initAudio(state.settings);
    document.getElementById('settingsOverlay').hidden = true;
    if (where === 'planet') jumpToPhase(sim, 2);
    else jumpToPhase(sim, 4);
    clearInput();
    missionPaused = false;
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
// Escape/P: close an open panel first (settings/help/mission), only
// then toggle pause (else Escape in mission/settings misbehaved).
function onPauseKey() {
  const settings = document.getElementById('settingsOverlay');
  const how = document.getElementById('howOverlay');
  if (!settings.hidden) { settings.hidden = true; return; }
  if (!how.hidden) { how.hidden = true; return; }
  if (isMissionOpen()) { setMissionOpen(false); return; }
  if (state.screen === 'playing') pauseGame();
  else resumeGame();
}
initInput({ onPause: onPauseKey });
showScreen('menu');
// First-run opt-in prompt, only once a telemetry server exists
// (?consent=1 forces it for QA screenshots).
if (remoteTelemetry.shouldPrompt()
  || new URLSearchParams(location.search).get('consent') === '1') {
  document.getElementById('telemetryConsentOverlay').hidden = false;
}
// Prewarm on the opening screen so gameplay starts spike-free.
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

// Phone interruptions pause game and music.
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
        remoteTelemetry.flush('chapter-complete');
        if (suppressBriefing) { suppressBriefing = false; break; }
        if (state.screen === 'playing' && !sim.over) {
          storyPaused = true;
          clearInput();
          if (sim.coreEnergy > 0) {
            pendingBriefing = ev.mission;
            showUpgrades(sim, pickUpgrade);
          } else {
            showBriefing(ev.mission, () => { storyPaused = false; clearInput(); });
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
        remoteTelemetry.flush('victory');
        storyPaused = true;
        showEnding(() => { storyPaused = false; endGame(); });
        break;
      case 'defeat':
        remoteTelemetry.flush('defeated');
        // Let the explosion play before the defeat panel covers it.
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
    if (!storyPaused && !missionPaused) {
      stepSim(sim, input, dt);
      input.ball = false; // edge-triggered
      handleSimEvents();
    } else {
      input.ball = false; // a PULSE/E tap on a card never queues a charge
    }
    updateHud(sim, world);
    // Adaptive quality from real frame times (perf.js).
    if (state.settings.quality === 'auto') {
      const tier = governorStep(governor, rawDt);
      if (tier !== null) { world.setQualityTier(tier); telemetry.recordEvent('quality', { tier }, sim.time); }
    }
  }
  world.render(sim, dt);
  if (state.screen === 'playing') {
    telemetry.sample(now / 1000, dt, rawDt * 1000, sim, world.camera.position, input);
    remoteTelemetry.observe(rawDt * 1000); // histogram increment, no allocation
    remoteTelemetry.tick(now);
  }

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
  remoteTelemetry,
  step(dt, inp) { stepSim(sim, { ...input, ...inp }, dt); handleSimEvents(); },
};
