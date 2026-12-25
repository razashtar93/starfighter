// Audio: synthesized SFX (WebAudio) + recorded CC0 space-ambient music
// ("Observing the Star" by yd, OpenGameArt, CC0 — see ASSETS.md) played as
// a media file, so it keeps playing on iPhone silent while WebAudio SFX
// mute. Everything starts from a user gesture (Play).
let ctx = null;
let master = null;
let settings = { sfx: true, music: true };
let musicEl = null;
let musicWanted = false;

export function initAudio(nextSettings) {
  settings = nextSettings;
  if (!musicEl && typeof Audio !== 'undefined') {
    musicEl = new Audio('assets/music/observing-the-star.ogg');
    musicEl.loop = true;
    musicEl.volume = 0.5;
    musicEl.preload = 'auto';
  }
  if (ctx) { ctx.resume?.(); return; }
  const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = 0.5;
  master.connect(ctx.destination);
}

function tone(freq, dur, { type = 'square', vol = 0.14, slide = 0, delay = 0 } = {}) {
  if (!ctx || !settings.sfx) return;
  const t = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
  gain.gain.setValueAtTime(vol, t);
  gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
  osc.connect(gain).connect(master);
  osc.start(t); osc.stop(t + dur + 0.02);
}

function noise(dur, vol = 0.2, delay = 0, cutoff = 2400) {
  if (!ctx || !settings.sfx) return;
  const t = ctx.currentTime + delay;
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource(); src.buffer = buffer;
  const filter = ctx.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = cutoff;
  const gain = ctx.createGain(); gain.gain.value = vol;
  src.connect(filter).connect(gain).connect(master);
  src.start(t);
}

export const sfx = {
  laser() { tone(1480, 0.12, { type: 'sawtooth', vol: 0.055, slide: -980 }); },
  enemyFire() { tone(520, 0.13, { type: 'sawtooth', vol: 0.03, slide: -260 }); },
  hit() { tone(1250, 0.05, { vol: 0.06 }); },
  lock() { tone(1560, 0.07, { type: 'sine', vol: 0.09 }); tone(1560, 0.07, { type: 'sine', vol: 0.09, delay: 0.1 }); },
  noLock() { tone(300, 0.12, { type: 'square', vol: 0.06 }); },
  ballCharge() { tone(160, 1.5, { type: 'sine', vol: 0.12, slide: 1350 }); },
  ballReady() { tone(1560, 0.16, { type: 'sine', vol: 0.12 }); tone(2090, 0.22, { type: 'sine', vol: 0.1, delay: 0.09 }); },
  ballFire() {
    tone(180, 0.5, { type: 'sine', vol: 0.16, slide: 1500 });
    tone(72, 0.85, { type: 'triangle', vol: 0.34, slide: -38, delay: 0.16 });
    noise(0.7, 0.2, 0.14, 5200);
  },
  ballDischarge() { tone(1200, 0.7, { type: 'sine', vol: 0.1, slide: -950 }); noise(0.5, 0.08, 0, 3000); },
  ballWarning() { tone(980, 0.12, { type: 'square', vol: 0.07 }); tone(980, 0.12, { type: 'square', vol: 0.07, delay: 0.18 }); },
  drone() { tone(1760, 0.09, { type: 'sine', vol: 0.035, slide: -700 }); },
  comms() { tone(1180, 0.06, { type: 'sine', vol: 0.06 }); tone(880, 0.08, { type: 'sine', vol: 0.05, delay: 0.07 }); },
  upgrade() { [523, 784, 1047, 1568].forEach((f, i) => tone(f, 0.28, { type: 'triangle', vol: 0.13, delay: i * 0.09 })); },
  enrage() { tone(98, 0.9, { type: 'sawtooth', vol: 0.2, slide: 60 }); tone(147, 0.9, { type: 'square', vol: 0.1, slide: 40 }); },
  explosion(big) {
    noise(big ? 1.5 : 0.7, big ? 0.46 : 0.28, 0, 750);
    noise(0.35, 0.22, 0, 4200); // initial crack
    tone(big ? 46 : 68, big ? 1.4 : 0.7, { type: 'triangle', vol: 0.36, slide: -28 });
    tone(big ? 92 : 130, 0.5, { type: 'sine', vol: 0.18, slide: -60, delay: 0.05 });
  },
  playerHit() { tone(150, 0.16, { type: 'sawtooth', vol: 0.14, slide: -70 }); noise(0.12, 0.1); },
  crash() { noise(0.35, 0.3, 0, 700); tone(90, 0.35, { type: 'triangle', vol: 0.25, slide: -40 }); },
  objective() { [660, 880, 1174].forEach((f, i) => tone(f, 0.18, { type: 'triangle', vol: 0.13, delay: i * 0.11 })); },
  gate() { [440, 554, 659, 880].forEach((f, i) => tone(f, 0.3, { type: 'sine', vol: 0.12, delay: i * 0.09 })); },
  ui() { tone(840, 0.06, { type: 'sine', vol: 0.07 }); },
  win() { [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.4, { type: 'triangle', vol: 0.15, delay: i * 0.15 })); },
  lose() { [392, 330, 262, 196].forEach((f, i) => tone(f, 0.45, { type: 'triangle', vol: 0.14, delay: i * 0.2 })); },
};

export function startMusic() {
  musicWanted = true;
  if (!settings.music || !musicEl) return;
  musicEl.play().catch(() => { /* gesture policy; Play button retries */ });
}
export function stopMusic() {
  musicWanted = false;
  musicEl?.pause();
}
export function pauseMusic() { musicEl?.pause(); }
export function resumeMusic() {
  if (musicWanted && settings.music) musicEl?.play().catch(() => {});
}
export function applyMusicSetting() {
  if (!settings.music) musicEl?.pause();
  else if (musicWanted) musicEl?.play().catch(() => {});
}
export function isMusicPlaying() {
  return !!musicEl && !musicEl.paused;
}
