// DOM UI: menu, settings, pause, end screens, HUD, markers and radar.
// Actions are injected from main.js so this module never imports the engine.
import { currentMission, objectiveTarget, labelOf } from './sim.js?v=3.2.2';
import { PLAYER, STORY, UPGRADES } from './config.js?v=3.2.2';
import { ATTITUDE, attitudeGeometry, headingText } from './attitude.js?v=3.2.2';

const elCache = new Map();
const $ = (id) => {
  let el = elCache.get(id);
  if (!el) { el = document.getElementById(id); elCache.set(id, el); }
  return el;
};
// Write text only when it changed: per-frame textContent writes force
// layout work on the phone even when nothing visually changed.
const textCache = new Map();
function setText(id, value) {
  const v = String(value);
  if (textCache.get(id) !== v) { textCache.set(id, v); $(id).textContent = v; }
}
let actions = {};
let settings = null;
let bannerUntil = 0;
let commsUntil = 0;
let storyOnNext = null;
const markerPool = [];

export function initUi(nextActions, nextSettings) {
  actions = nextActions;
  settings = nextSettings;
  const markers = $('markers');
  for (let i = 0; i < 16; i++) {
    const el = document.createElement('div');
    el.className = 'marker';
    el.innerHTML = '<span class="diamond"></span><span class="mtext"></span>' +
      '<div class="hpbar" hidden><div></div></div>';
    el.hidden = true;
    el._mtext = el.querySelector('.mtext');
    el._hpbar = el.querySelector('.hpbar');
    markers.appendChild(el);
    markerPool.push(el);
  }
  $('playBtn').addEventListener('click', () => actions.play());
  $('storyBtn').addEventListener('click', () => actions.story());
  $('storyNextBtn').addEventListener('click', () => { hideStory(); storyOnNext?.(); });
  $('storySkipBtn').addEventListener('click', () => { hideStory(); storyOnNext?.(); });
  $('upgradeContinueBtn').addEventListener('click', () => actions.upgradeContinue());
  $('howBtn').addEventListener('click', () => { $('howOverlay').hidden = false; actions.ui(); });
  $('howCloseBtn').addEventListener('click', () => { $('howOverlay').hidden = true; actions.ui(); });
  $('settingsBtn').addEventListener('click', () => openSettings());
  $('pauseSettingsBtn').addEventListener('click', () => openSettings());
  $('settingsCloseBtn').addEventListener('click', () => { $('settingsOverlay').hidden = true; actions.ui(); });
  $('pauseBtn').addEventListener('click', () => actions.pause());
  $('resumeBtn').addEventListener('click', () => actions.resume());
  $('restartBtn').addEventListener('click', () => actions.restart());
  $('quitBtn').addEventListener('click', () => actions.quitToMenu());
  $('againBtn').addEventListener('click', () => actions.play());
  $('freeFlightBtn').addEventListener('click', () => actions.freeFlight());
  $('endMenuBtn').addEventListener('click', () => actions.quitToMenu());

  bindToggle('musicToggle', 'music');
  bindToggle('sfxToggle', 'sfx');
  bindToggle('vibrationToggle', 'vibration');
  $('qualitySeg').addEventListener('click', (e) => {
    const q = e.target?.dataset?.q;
    if (!q) return;
    settings.quality = q;
    syncSettings();
    actions.settingsChanged();
  });
  $('devPlanetBtn').addEventListener('click', () => actions.devJump('planet'));
  $('devBossBtn').addEventListener('click', () => actions.devJump('boss'));
  $('devVictoryBtn').addEventListener('click', () => actions.devEnd('victory'));
  $('devDefeatBtn').addEventListener('click', () => actions.devEnd('defeat'));
  $('devInvincibleBtn').addEventListener('click', (e) => {
    const on = actions.devInvincible();
    e.target.textContent = `Invincible: ${on ? 'on' : 'off'}`;
  });
  $('devRepairBtn').addEventListener('click', () => actions.devRepair());
  syncSettings();
}

function bindToggle(id, key) {
  $(id).addEventListener('click', () => {
    settings[key] = !settings[key];
    syncSettings();
    actions.settingsChanged();
    actions.ui();
  });
}

export function syncSettings() {
  for (const [id, key] of [['musicToggle', 'music'], ['sfxToggle', 'sfx'], ['vibrationToggle', 'vibration']]) {
    const el = $(id);
    el.textContent = settings[key] ? 'On' : 'Off';
    el.classList.toggle('on', !!settings[key]);
  }
  document.querySelectorAll('#qualitySeg button').forEach((b) => {
    b.classList.toggle('sel', b.dataset.q === settings.quality);
  });
}

function openSettings() {
  syncSettings();
  $('settingsOverlay').hidden = false;
  actions.ui();
}

export function showScreen(screen) {
  $('menu').hidden = screen !== 'menu';
  $('hud').hidden = !(screen === 'playing' || screen === 'paused');
  $('controls').hidden = screen !== 'playing';
  $('markers').hidden = screen !== 'playing';
  $('pauseOverlay').hidden = screen !== 'paused';
  $('endOverlay').hidden = !(screen === 'victory' || screen === 'defeat');
  if (screen === 'menu' || screen === 'victory' || screen === 'defeat') {
    $('settingsOverlay').hidden = true;
    $('howOverlay').hidden = true;
    $('storyOverlay').hidden = true;
    $('upgradeOverlay').hidden = true;
  }
  document.body.classList.toggle('playing', screen === 'playing');
}

export function setBestLine(progress) {
  $('bestLine').textContent = progress.best > 0
    ? `🏆 Best score ${progress.best.toLocaleString()} · Victories ${progress.wins}`
    : '';
}

export function showBanner(title, detail, seconds = 4.2) {
  $('bannerTitle').textContent = title;
  $('bannerDetail').textContent = detail;
  $('banner').hidden = false;
  bannerUntil = performance.now() + seconds * 1000;
}

// Story card (intro / chapter briefing / ending). Semi-transparent,
// skippable; onNext runs for both Begin and Skip.
export function showStory(heading, lines, nextLabel, onNext) {
  $('storyHeading').textContent = heading;
  $('storyLines').innerHTML = lines.map((l) => `<p>${l}</p>`).join('');
  $('storyNextBtn').textContent = nextLabel;
  $('storyOverlay').hidden = false;
  storyOnNext = onNext;
}
export function hideStory() { $('storyOverlay').hidden = true; }
export function showIntro(onNext) {
  showStory(STORY.intro.heading, STORY.intro.lines, '▶ Begin Chapter 1', onNext);
}
export function showBriefing(missionId, onNext) {
  const b = STORY.briefings[missionId];
  if (!b) { onNext?.(); return; }
  showStory(b.chapter, b.lines, '▶ Fly', onNext);
}
export function showEnding(onNext) {
  showStory(STORY.ending.heading, STORY.ending.lines, '▶ Continue', onNext);
}
// Short radio line, small and semi-transparent, auto-hides.
export function showComms(text, seconds = 4.6) {
  if (!text) return;
  $('comms').textContent = '📻 ' + text;
  $('comms').hidden = false;
  commsUntil = performance.now() + seconds * 1000;
}
export function commsText(ev) {
  const c = STORY.comms;
  if (ev.key === 'missionStart' || ev.key === 'objectiveComplete') {
    return c[ev.key]?.[ev.mission];
  }
  return c[ev.key];
}
// Core Energy upgrade panel between chapters.
export function showUpgrades(sim, onPick) {
  $('upgradeIntro').textContent =
    `Chapter complete. You salvaged Core Energy — you have ${sim.coreEnergy}. ` +
    'Spend it to upgrade the Blue Arrow and her Arrowheads, or continue and save it.';
  const grid = $('upgradeGrid');
  grid.innerHTML = '';
  for (const def of UPGRADES) {
    const level = sim.upgrades[def.id] || 0;
    const maxed = level >= def.maxLevel;
    const btn = document.createElement('button');
    btn.className = 'upgrade-card';
    btn.disabled = maxed || sim.coreEnergy < def.cost;
    btn.innerHTML = `<div class="uicon">${def.icon}</div>` +
      `<div class="uname">${def.name}</div>` +
      `<div class="udetail">${def.detail}</div>` +
      `<div class="ulevel">${maxed ? 'MAX' : `Level ${level}/${def.maxLevel} · cost ${def.cost} ⬢`}</div>`;
    btn.addEventListener('click', () => onPick(def.id));
    grid.appendChild(btn);
  }
  $('upgradeOverlay').hidden = false;
}
export function hideUpgrades() { $('upgradeOverlay').hidden = true; }

export function showEnd(sim, progress) {
  const victory = sim.over === 'victory';
  $('endEmoji').textContent = victory ? '🏆' : '💥';
  $('endTitle').textContent = victory ? 'Victory, Blue Watch!' : sim.defeatReason === 'crash' ? 'Crashed!' : 'Ship destroyed';
  $('endText').textContent = victory
    ? 'The Devourer is down and Verdania breathes again. But a report just transmitted into deep space — it was only a vanguard…'
    : sim.defeatReason === 'crash'
      ? 'The Blue Arrow slammed into Verdania itself and broke apart in fire. Watch the mountains and the sea, Rio — launch again.'
      : 'The Blue Arrow broke apart among the stars. Verdania still needs the Blue Watch — launch again, Rio.';
  $('endScore').textContent = sim.score.toLocaleString();
  const mins = Math.floor(sim.time / 60), secs = Math.floor(sim.time % 60);
  $('endStats').innerHTML =
    `Kills ${sim.kills} · Time ${mins}:${String(secs).padStart(2, '0')}<br />` +
    `Best score ${progress.best.toLocaleString()} · Victories ${progress.wins}`;
  $('freeFlightBtn').hidden = !victory;
}

function clampToEdge(nx, ny) {
  // Keep off-screen objective markers pinned to the screen edge.
  const m = 0.76;
  const scale = Math.max(Math.abs(nx) / m, Math.abs(ny) / m, 1);
  return { x: (nx / scale * 0.5 + 0.5) * window.innerWidth,
           y: (-ny / scale * 0.5 + 0.5) * window.innerHeight };
}

export function updateHud(sim, world) {
  const p = sim.player;
  $('hullFill').style.width = `${Math.max(0, p.hull / PLAYER.hull * 100)}%`;
  $('shieldFill').style.width = `${Math.max(0, p.shield / sim.stats.shieldMax * 100)}%`;
  setText('hullNum', Math.ceil(p.hull));
  setText('shieldNum', Math.ceil(p.shield));
  setText('scoreLine', `Score ${sim.score.toLocaleString()}`);
  const alt = sim.zone === 'planet' ? Math.max(0, Math.round(p.y)) : Math.round(p.y);
  setText('speedLine', `Speed ${Math.round(p.speed * 3.6)} km/h · ${sim.zone === 'planet' ? 'Alt' : 'Y'} ${alt} m`);
  const mission = currentMission(sim);
  setText('objectiveTitle', sim.freeFlight ? 'Free flight' : `Chapter ${sim.phaseIndex + 1}/5 · ${mission.title}`);
  setText('coreLine', sim.coreEnergy > 0 ? `⬢ Core Energy ${sim.coreEnergy}` : '');
  $('coreLine').style.display = sim.coreEnergy > 0 ? '' : 'none';
  let alive = 0; for (const e of sim.enemies) if (e.alive) alive++;
  setText('objectiveDetail', sim.freeFlight
    ? 'No objectives. Enjoy the view.'
    : mission.detail + (alive && (mission.id === 'drones' || mission.id === 'planet')
      ? ` (${alive} remaining)` : ''));
  setText('zoneLine', sim.zone === 'space' ? '◆ Space sector ◆' : '◆ Planet surface ◆');
  $('lockRing').classList.toggle('locked', sim.lockId !== null);
  const ballBtn = $('empBtn');
  ballBtn.classList.toggle('cooling', p.ballState === 'cooldown');
  ballBtn.classList.toggle('charging', p.ballState === 'charging');
  ballBtn.classList.toggle('charged', p.ballState === 'charged');
  ballBtn.classList.toggle('warning', p.ballState === 'charged' && p.ballHold <= 2);
  setText('empCd',
    p.ballState === 'charging' ? `${Math.round(p.ballCharge * 100)}%` :
    p.ballState === 'charged' ? `FIRE ${p.ballHold.toFixed(1)}` :
    p.ballState === 'cooldown' ? `${p.ballCd.toFixed(1)}s` : 'CHARGE');
  let dronesAlive = 0; for (const d of sim.drones) if (d.alive) dronesAlive++;
  setText('droneLine', `Arrowheads ${dronesAlive}/6`);
  $('throttleFill').style.height = `${8 + p.throttle * 84}%`;
  setText('throttlePct', `${Math.round(p.throttle * 100)}%`);
  $('damageVignette').style.opacity = String(Math.min(1, p.hurtFlash));
  if (!$('banner').hidden && performance.now() > bannerUntil) $('banner').hidden = true;
  if (!$('comms').hidden && performance.now() > commsUntil) $('comms').hidden = true;

  const target = updateMarkers(sim, world);
  drawRadar(sim, target);
  drawAttitude(sim);
}

// Ladder HUD (option 2): bank arc + pitch ladder + heading, cyan/amber
// on transparent — no filled artificial horizon.
function drawAttitude(sim) {
  const canvas = $('attitude');
  const g = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height, cx = W / 2, cy = H / 2 + 6;
  const p = sim.player;
  const geo = attitudeGeometry(p.pitch, p.roll);
  g.clearRect(0, 0, W, H);
  g.lineCap = 'round';
  // Bank arc with ticks.
  const arcR = 118;
  g.strokeStyle = 'rgba(103,232,249,.85)';
  g.lineWidth = 4;
  g.beginPath();
  g.arc(cx, cy + 34, arcR, Math.PI * 1.18, Math.PI * 1.82);
  g.stroke();
  for (const tick of ATTITUDE.bankTicks) {
    const a = -Math.PI / 2 + tick * Math.PI / 180;
    const r1 = arcR - (tick === 0 ? 16 : 11);
    g.beginPath();
    g.moveTo(cx + Math.cos(a) * r1, cy + 34 + Math.sin(a) * r1);
    g.lineTo(cx + Math.cos(a) * (arcR + 4), cy + 34 + Math.sin(a) * (arcR + 4));
    g.stroke();
  }
  // Bank marker (amber triangle) rides the arc.
  const ma = -Math.PI / 2 + geo.markerAngle;
  const mx = cx + Math.cos(ma) * (arcR - 20), my = cy + 34 + Math.sin(ma) * (arcR - 20);
  g.fillStyle = '#fbbf24';
  g.beginPath();
  g.moveTo(mx, my + 13); g.lineTo(mx - 10, my - 6); g.lineTo(mx + 10, my - 6);
  g.closePath(); g.fill();
  // Pitch ladder, clipped to the instrument, rotated by bank.
  g.save();
  g.beginPath();
  g.rect(cx - 112, 26, 224, H - 58);
  g.clip();
  g.translate(cx, cy);
  g.rotate(geo.ladderRotation);
  g.translate(0, geo.ladderOffsetPx);
  g.font = '800 19px system-ui, sans-serif';
  g.textAlign = 'right';
  for (const mark of [0, ...ATTITUDE.marks, ...ATTITUDE.marks.map((m) => -m)]) {
    const y = -mark * ATTITUDE.pxPerDeg;
    const half = mark === 0 ? 104 : 52;
    const gap = mark === 0 ? 20 : 16;
    g.strokeStyle = mark === 0 ? 'rgba(125,249,255,.95)' : 'rgba(103,232,249,.75)';
    g.lineWidth = mark === 0 ? 5 : 4;
    g.beginPath();
    g.moveTo(-half, y); g.lineTo(-gap, y);
    g.moveTo(gap, y); g.lineTo(half, y);
    g.stroke();
    if (mark !== 0) {
      g.fillStyle = 'rgba(165,243,252,.9)';
      g.fillText(String(Math.abs(mark)), -half - 8, y + 7);
    }
  }
  g.restore();
  // Fixed aircraft symbol (amber) at center.
  g.strokeStyle = '#fbbf24';
  g.fillStyle = '#fbbf24';
  g.lineWidth = 5;
  g.beginPath();
  g.moveTo(cx - 42, cy); g.lineTo(cx - 14, cy);
  g.moveTo(cx + 14, cy); g.lineTo(cx + 42, cy);
  g.stroke();
  g.beginPath();
  g.moveTo(cx, cy - 9); g.lineTo(cx - 8, cy + 5); g.lineTo(cx + 8, cy + 5);
  g.closePath(); g.fill();
  // Heading readout.
  g.font = '900 22px system-ui, sans-serif';
  g.textAlign = 'center';
  g.fillStyle = 'rgba(165,243,252,.95)';
  g.fillText(headingText(p.yaw), cx, H - 6);
}

// De-stack marker labels: labels whose screen boxes overlap get pushed
// down in 24px steps (pure, exported for tests). Input/output: [{x,y}].
export function destackMarkers(points, minDx = 150, minDy = 26, step = 28) {
  const placed = [];
  return points.map((pt) => {
    let { x, y } = pt;
    for (let guard = 0; guard < 12; guard++) {
      const hit = placed.find((q) => Math.abs(q.x - x) < minDx && Math.abs(q.y - y) < minDy);
      if (!hit) break;
      y = hit.y + step;
    }
    placed.push({ x, y });
    return { x, y };
  });
}

function updateMarkers(sim, world) {
  const p = sim.player;
  const target = objectiveTarget(sim);
  let idx = 0;
  const placedPts = [];
  const place = (x, y, z, cls, text, hpFrac) => {
    if (idx >= markerPool.length) return;
    const el = markerPool[idx++];
    const proj = world.project(x, y, z);
    const dist = Math.round(Math.hypot(x - p.x, y - p.y, z - p.z));
    let sx = proj.x, sy = proj.y;
    if (proj.offscreen) {
      if (cls !== 'marker objective') { el.hidden = true; return; }
      const edge = clampToEdge(proj.behind ? -proj.nx : proj.nx, proj.behind ? -0.9 : proj.ny);
      sx = edge.x; sy = edge.y;
    }
    el.hidden = false;
    el.className = cls;
    // Keep the whole label on screen (portrait edge markers were cut).
    sx = Math.max(92, Math.min(window.innerWidth - 92, sx));
    sy = Math.max(142, Math.min(window.innerHeight - 175, sy));
    // De-stack against already-placed labels so clusters stay readable.
    const [fixed] = destackMarkers([...placedPts, { x: sx, y: sy }]).slice(-1);
    sx = fixed.x; sy = Math.min(window.innerHeight - 150, fixed.y);
    placedPts.push({ x: sx, y: sy });
    el.style.left = `${sx}px`;
    el.style.top = `${sy - 34}px`;
    el._mtext.textContent = `${text} ${dist}m`;
    const hp = el._hpbar;
    if (hpFrac !== null && hpFrac < 1) {
      hp.hidden = false;
      hp.firstElementChild.style.width = `${Math.max(0, hpFrac * 100)}%`;
    } else hp.hidden = true;
  };
  if (target) place(target.x, target.y, target.z, 'marker objective', `◆ ${target.label}`, null);
  // Nearest enemies only: a full swarm of labels is unreadable clutter.
  const nearest = sim.enemies.filter((e) => e.alive && !(target && target.enemyId === e.id))
    .sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y, a.z - p.z)
      - Math.hypot(b.x - p.x, b.y - p.y, b.z - p.z)).slice(0, 5);
  for (const e of nearest) {
    place(e.x, e.y, e.z, 'marker enemy', labelOf(e.kind), e.hp / e.maxHp);
  }
  for (; idx < markerPool.length; idx++) markerPool[idx].hidden = true;
  return target;
}

function drawRadar(sim, target) {
  const canvas = $('radar');
  const g = canvas.getContext('2d');
  const S = canvas.width, C = S / 2, R = C - 8;
  g.clearRect(0, 0, S, S);
  g.strokeStyle = 'rgba(74,222,128,.5)';
  g.lineWidth = 2;
  for (const frac of [0.38, 0.7, 1]) {
    g.beginPath(); g.arc(C, C, R * frac, 0, Math.PI * 2); g.stroke();
  }
  g.beginPath(); g.moveTo(C - R, C); g.lineTo(C + R, C);
  g.moveTo(C, C - R); g.lineTo(C, C + R); g.stroke();
  // Sweep.
  const sweep = (sim.time * 0.9) % (Math.PI * 2);
  const grad = g.createConicGradient?.(sweep, C, C);
  if (grad) {
    grad.addColorStop(0, 'rgba(74,222,128,.35)');
    grad.addColorStop(0.18, 'rgba(74,222,128,0)');
    grad.addColorStop(1, 'rgba(74,222,128,0)');
    g.fillStyle = grad;
    g.beginPath(); g.arc(C, C, R, 0, Math.PI * 2); g.fill();
  }
  const p = sim.player;
  const range = 900;
  const plot = (x, z, color, size) => {
    // Rotate into ship-relative space: up = nose.
    const dx = x - p.x, dz = z - p.z;
    const sin = Math.sin(p.yaw), cos = Math.cos(p.yaw);
    const rx = dx * cos - dz * sin;
    const rz = dx * sin + dz * cos;
    let px = rx / range * R, py = rz / range * R;
    const len = Math.hypot(px, py);
    if (len > R - 5) { px *= (R - 5) / len; py *= (R - 5) / len; }
    g.fillStyle = color;
    g.beginPath(); g.arc(C + px, C + py, size, 0, Math.PI * 2); g.fill();
  };
  for (const e of sim.enemies) if (e.alive) plot(e.x, e.z, '#f87171', e.kind === 'boss' ? 8 : e.kind === 'tower' ? 7 : 5);
  if (target) plot(target.x, target.z, '#facc15', 7);
  // Player arrow.
  g.fillStyle = '#7df9ff';
  g.beginPath();
  g.moveTo(C, C - 11); g.lineTo(C - 7, C + 8); g.lineTo(C + 7, C + 8);
  g.closePath(); g.fill();
}
