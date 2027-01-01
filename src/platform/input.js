// Touch + keyboard input. Left stick steers like a plane (up = nose up,
// left/right = turn), FIRE holds, PULSE taps (charge/release), throttle slider sets speed
// (the ship never stops). Held input clears on touchcancel/blur.
export const input = {
  steerX: 0, steerY: 0, fire: false, ball: false,
  throttle: null, throttleDelta: 0,
};

const keys = new Set();
let joyPointer = null;
let joyOrigin = { x: 0, y: 0 };

export function clearInput() {
  input.steerX = 0; input.steerY = 0;
  input.fire = false; input.ball = false; input.throttleDelta = 0;
  keys.clear();
  joyPointer = null;
  document.querySelectorAll('.touch-btn.held').forEach((el) => el.classList.remove('held'));
  const knob = document.getElementById('joyKnob');
  if (knob) knob.style.transform = 'translate(-50%,-50%)';
}

function bindHold(el, prop) {
  if (!el) return;
  const on = (e) => { e.preventDefault(); input[prop] = true; el.classList.add('held'); };
  // Releasing the touch button must not cancel a held Space key.
  const off = () => { input[prop] = prop === 'fire' && keys.has('Space'); el.classList.remove('held'); };
  el.addEventListener('pointerdown', on);
  el.addEventListener('pointerup', off);
  el.addEventListener('pointerleave', off);
  el.addEventListener('pointercancel', off);
  el.addEventListener('touchcancel', () => off?.());
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}

// iOS zoom lock. Safari ignores user-scalable=no/maximum-scale, so rapid
// taps (FIRE/PULSE/joystick) double-tap-zoom the page and pinch zooms too,
// with no way back mid-game (Raz, v3.2.1 screenshot). Block every zoom
// path: gesture events (pinch), multi-touch moves, dblclick, and rapid
// second taps during gameplay. Scrollable menus keep pan-y scrolling:
// single-touch moves inside .overlay/.panel/.story-panel are untouched,
// and the double-tap guard only runs while body.playing.
export function initZoomLock() {
  const stop = (e) => e.preventDefault();
  for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
    document.addEventListener(type, stop, { passive: false });
  }
  document.addEventListener('dblclick', stop, { passive: false });
  document.addEventListener('touchmove', (e) => {
    if (e.touches.length > 1) e.preventDefault(); // pinch
  }, { passive: false });
  let lastTap = 0;
  document.addEventListener('touchend', (e) => {
    if (!document.body.classList.contains('playing')) return;
    const now = performance.now();
    if (now - lastTap < 350) e.preventDefault(); // double-tap zoom
    lastTap = now;
  }, { passive: false });
}

export function initInput({ onPause, onAnyGesture } = {}) {
  initZoomLock();
  const zone = document.getElementById('joyZone');
  const base = document.getElementById('joyBase');
  const knob = document.getElementById('joyKnob');

  zone.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    onAnyGesture?.();
    joyPointer = e.pointerId;
    const rect = zone.getBoundingClientRect();
    // Clamp the dynamic origin inside the zone so the stick never leaves it.
    joyOrigin = {
      x: Math.max(rect.left + 62, Math.min(rect.right - 62, e.clientX)),
      y: Math.max(rect.top + 62, Math.min(rect.bottom - 62, e.clientY)),
    };
    base.style.left = `${joyOrigin.x - rect.left}px`;
    base.style.top = `${joyOrigin.y - rect.top}px`;
    zone.setPointerCapture?.(e.pointerId);
  });
  zone.addEventListener('pointermove', (e) => {
    if (e.pointerId !== joyPointer) return;
    const dx = e.clientX - joyOrigin.x;
    const dy = e.clientY - joyOrigin.y;
    const max = 52;
    const len = Math.hypot(dx, dy);
    const scale = len > max ? max / len : 1;
    input.steerX = (dx * scale) / max;
    input.steerY = -(dy * scale) / max; // push up = climb
    knob.style.transform =
      `translate(calc(-50% + ${dx * scale}px), calc(-50% + ${dy * scale}px))`;
  });
  const joyEnd = (e) => {
    if (e.pointerId !== joyPointer) return;
    joyPointer = null;
    knob.style.transform = 'translate(-50%,-50%)';
    base.style.left = ''; base.style.top = '';
    syncKeyboardSteer(); // held WASD/arrows take over again, not zero
  };
  zone.addEventListener('pointerup', joyEnd);
  zone.addEventListener('pointercancel', joyEnd);
  zone.addEventListener('touchcancel', () => { joyPointer = null; syncKeyboardSteer(); });

  bindHold(document.getElementById('fireBtn'), 'fire');
  const empBtn = document.getElementById('empBtn');
  empBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    input.ball = true; // edge-triggered; main clears after each step
    empBtn.classList.add('held');
  });
  const empOff = () => empBtn.classList.remove('held');
  empBtn.addEventListener('pointerup', empOff);
  empBtn.addEventListener('pointercancel', empOff);
  empBtn.addEventListener('touchcancel', () => empOff?.());
  // Throttle slider: drag vertically; value persists (plane throttle).
  const throttleWrap = document.getElementById('throttleWrap');
  let throttlePointer = null;
  const setThrottleFromEvent = (e) => {
    const rect = throttleWrap.getBoundingClientRect();
    const t = 1 - (e.clientY - rect.top) / rect.height;
    input.throttle = Math.max(0, Math.min(1, t));
  };
  throttleWrap.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    throttlePointer = e.pointerId;
    throttleWrap.setPointerCapture?.(e.pointerId);
    setThrottleFromEvent(e);
  });
  throttleWrap.addEventListener('pointermove', (e) => {
    if (e.pointerId === throttlePointer) setThrottleFromEvent(e);
  });
  const throttleEnd = (e) => { if (e.pointerId === throttlePointer) throttlePointer = null; };
  throttleWrap.addEventListener('pointerup', throttleEnd);
  throttleWrap.addEventListener('pointercancel', throttleEnd);
  throttleWrap.addEventListener('touchcancel', () => { throttlePointer = null; });

  // True while a card/panel is up (story, briefing, upgrade, pause,
  // settings, mission): Space/Enter/arrows then belong to that UI
  // (button activation, panel scroll), not to flight. In open flight
  // they are game keys and must never re-trigger the last clicked
  // button (Launch/Fly/Resume/upgrade card) or scroll the page.
  const overlayOpen = () => ['storyOverlay', 'upgradeOverlay', 'pauseOverlay',
    'settingsOverlay', 'howOverlay', 'endOverlay', 'menu', 'objectiveBox']
    .some((id) => { const el = document.getElementById(id); return el && !el.hidden; });
  const inFlight = () => document.body.classList.contains('playing') && !overlayOpen();
  const STEER_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown',
    'ArrowLeft', 'ArrowRight', 'KeyR', 'KeyF', 'ShiftLeft', 'ShiftRight',
    'ControlLeft', 'ControlRight', 'Space'];

  window.addEventListener('keydown', (e) => {
    if (e.repeat) {
      // OS auto-repeat: never re-fire edge actions (E ball, P pause).
      // But if blur/pause cleared a still-held steer/fire key, the
      // repeat stream is how it comes back without a re-press.
      if (STEER_KEYS.includes(e.code) && !keys.has(e.code)) {
        keys.add(e.code);
        if (e.code === 'Space' && inFlight()) input.fire = true;
        syncKeyboardSteer();
      }
      if (inFlight() && ['Space', 'Enter', 'ArrowUp', 'ArrowDown',
        'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
      return;
    }
    keys.add(e.code);
    if (e.code === 'Space') {
      if (inFlight()) { input.fire = true; e.preventDefault(); }
    }
    if (e.code === 'Enter' && inFlight()) e.preventDefault();
    if (e.code.startsWith('Arrow') && inFlight()) e.preventDefault();
    if (e.code === 'KeyE' && inFlight()) input.ball = true;
    if (e.code === 'KeyP' || e.code === 'Escape') onPause?.();
    syncKeyboardSteer();
  });
  window.addEventListener('keyup', (e) => {
    keys.delete(e.code);
    if (e.code === 'Space') {
      input.fire = false;
      if (inFlight()) e.preventDefault(); // no button activation on release
    }
    syncKeyboardSteer();
  });
  window.addEventListener('blur', clearInput);
}

function syncKeyboardSteer() {
  // Throttle keys work even while the touch stick is held.
  input.throttleDelta =
    (keys.has('KeyR') || keys.has('ShiftLeft') || keys.has('ShiftRight') ? 1 : 0)
    - (keys.has('KeyF') || keys.has('ControlLeft') || keys.has('ControlRight') ? 1 : 0);
  if (joyPointer !== null) return;
  input.steerX = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0)
    - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
  input.steerY = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0)
    - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
}
