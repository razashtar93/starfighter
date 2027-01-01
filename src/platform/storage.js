// localStorage persistence with first-visit and corrupt-data fallbacks.
const KEY = 'starfighter-save-v1';

export function loadSave(store = globalThis.localStorage) {
  const fallback = {
    settings: { music: true, sfx: true, vibration: true, quality: 'auto', telemetry: false },
    progress: { best: 0, wins: 0 },
    upgrades: { lasers: 0, ball: 0, shield: 0, engine: 0 },
    coreEnergy: 0,
  };
  try {
    const raw = store?.getItem(KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return {
      settings: { ...fallback.settings, ...(parsed.settings || {}) },
      progress: { ...fallback.progress, ...(parsed.progress || {}) },
      upgrades: { ...fallback.upgrades, ...(parsed.upgrades || {}),
        ball: parsed.upgrades?.ball ?? parsed.upgrades?.emp ?? 0 }, // v2 key migration
      coreEnergy: parsed.coreEnergy || 0,
    };
  } catch {
    return fallback;
  }
}

export function saveSave(state, store = globalThis.localStorage) {
  try {
    store?.setItem(KEY, JSON.stringify({
      settings: state.settings,
      progress: state.progress,
      upgrades: state.upgrades,
      coreEnergy: state.coreEnergy,
    }));
  } catch { /* private mode etc. — the game still runs */ }
}
