// Shared app state: screen flow and settings. Simulation state lives in sim.js.
export const state = {
  screen: 'menu', // menu | playing | paused | victory | defeat
  settings: { music: true, sfx: true, vibration: true, quality: 'auto', telemetry: false },
  progress: { best: 0, wins: 0 },
  upgrades: { lasers: 0, ball: 0, shield: 0, engine: 0 },
  coreEnergy: 0,
  devUnlocked: false,
};
