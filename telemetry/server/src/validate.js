// Payload validation for POST /v1/session. Pure module (no Worker
// globals) so it is unit-tested in Node by tests/telemetry-remote.test.js
// and reused verbatim by the Worker. The allowlist here is the contract
// in telemetry/schema/payload-v1.md — anything else is rejected, so a
// modified client cannot smuggle personal data into the database.

export const MAX_BODY_BYTES = 8192;

const OUTCOMES = new Set([
  'playing', 'defeated', 'victory', 'chapter-complete', 'error', 'context-lost',
]);
const ZONES = new Set(['space', 'planet']);
const QUALITIES = new Set(['low', 'auto', 'high']);
const OS_FAMILIES = new Set(['iOS', 'Android', 'macOS', 'Windows', 'Linux', 'Other']);
const BROWSER_FAMILIES = new Set(['Chrome', 'Firefox', 'Edge', 'Safari', 'Other']);
const GPU_FAMILIES = new Set([
  'Apple GPU', 'Adreno', 'Mali', 'PowerVR', 'Software GL', 'Other GPU',
]);

const TOP_LEVEL_KEYS = new Set([
  'schema', 'gameVersion', 'sessionId', 'chapter', 'zone', 'durationSec',
  'outcome', 'frameMs', 'drawCallsMax', 'trianglesMax', 'quality',
  'qualityTierMax', 'tierChanges', 'pixelRatioCap', 'viewport', 'dpr',
  'osFamily', 'browserFamily', 'gpuFamily', 'errors',
]);
const FRAME_MS_KEYS = new Set(['avg', 'p95', 'p99', 'max', 'spikes50']);
const ERROR_KEYS = new Set(['type', 'atSec', 'message']);

const isPlainObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNumberIn = (v, min, max) =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const isIntIn = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

// Returns { ok: true, value } with a normalized copy (only allowlisted
// fields, in contract order), or { ok: false, error }.
export function validatePayload(input) {
  const fail = (error) => ({ ok: false, error });
  if (!isPlainObject(input)) return fail('payload must be a JSON object');
  for (const key of Object.keys(input)) {
    if (!TOP_LEVEL_KEYS.has(key)) return fail(`unknown field: ${key}`);
  }
  if (input.schema !== 1) return fail('schema must be 1');
  if (typeof input.gameVersion !== 'string'
    || !/^\d+\.\d+\.\d+$/.test(input.gameVersion)) return fail('gameVersion must be semver');
  if (typeof input.sessionId !== 'string'
    || !/^[A-Za-z0-9-]{16,64}$/.test(input.sessionId)) return fail('sessionId malformed');
  if (!isIntIn(input.chapter, 0, 99)) return fail('chapter out of range');
  if (!ZONES.has(input.zone)) return fail('zone not allowed');
  if (!isNumberIn(input.durationSec, 0, 86_400)) return fail('durationSec out of range');
  if (!OUTCOMES.has(input.outcome)) return fail('outcome not allowed');

  if (!isPlainObject(input.frameMs)) return fail('frameMs must be an object');
  for (const key of Object.keys(input.frameMs)) {
    if (!FRAME_MS_KEYS.has(key)) return fail(`unknown frameMs field: ${key}`);
  }
  const f = input.frameMs;
  if (!isNumberIn(f.avg, 0, 1000) || !isNumberIn(f.p95, 0, 1000)
    || !isNumberIn(f.p99, 0, 1000) || !isNumberIn(f.max, 0, 10_000)
    || !isIntIn(f.spikes50, 0, 100_000)) return fail('frameMs out of range');

  if (!isIntIn(input.drawCallsMax, 0, 100_000)) return fail('drawCallsMax out of range');
  if (!isIntIn(input.trianglesMax, 0, 100_000_000)) return fail('trianglesMax out of range');
  if (!QUALITIES.has(input.quality)) return fail('quality not allowed');
  if (!isIntIn(input.qualityTierMax, 0, 9)) return fail('qualityTierMax out of range');
  if (!isIntIn(input.tierChanges, 0, 1000)) return fail('tierChanges out of range');
  if (!isNumberIn(input.pixelRatioCap, 0.5, 5)) return fail('pixelRatioCap out of range');
  if (typeof input.viewport !== 'string'
    || !/^\d{2,5}x\d{2,5}$/.test(input.viewport)) return fail('viewport malformed');
  if (!isNumberIn(input.dpr, 0.5, 5)) return fail('dpr out of range');
  if (!OS_FAMILIES.has(input.osFamily)) return fail('osFamily not allowed');
  if (!BROWSER_FAMILIES.has(input.browserFamily)) return fail('browserFamily not allowed');
  if (!GPU_FAMILIES.has(input.gpuFamily)) return fail('gpuFamily not allowed');

  if (!Array.isArray(input.errors) || input.errors.length > 5) {
    return fail('errors must be an array of at most 5');
  }
  const errors = [];
  for (const entry of input.errors) {
    if (!isPlainObject(entry)) return fail('error entry must be an object');
    for (const key of Object.keys(entry)) {
      if (!ERROR_KEYS.has(key)) return fail(`unknown error field: ${key}`);
    }
    if (typeof entry.type !== 'string' || entry.type.length < 1 || entry.type.length > 40
      || !/^[A-Za-z0-9._-]+$/.test(entry.type)) return fail('error type malformed');
    if (!isNumberIn(entry.atSec, 0, 86_400)) return fail('error atSec out of range');
    if (typeof entry.message !== 'string' || entry.message.length > 200) {
      return fail('error message too long');
    }
    errors.push({ type: entry.type, atSec: entry.atSec, message: entry.message });
  }

  return {
    ok: true,
    value: {
      schema: 1,
      gameVersion: input.gameVersion,
      sessionId: input.sessionId,
      chapter: input.chapter,
      zone: input.zone,
      durationSec: input.durationSec,
      outcome: input.outcome,
      frameMs: { avg: f.avg, p95: f.p95, p99: f.p99, max: f.max, spikes50: f.spikes50 },
      drawCallsMax: input.drawCallsMax,
      trianglesMax: input.trianglesMax,
      quality: input.quality,
      qualityTierMax: input.qualityTierMax,
      tierChanges: input.tierChanges,
      pixelRatioCap: input.pixelRatioCap,
      viewport: input.viewport,
      dpr: input.dpr,
      osFamily: input.osFamily,
      browserFamily: input.browserFamily,
      gpuFamily: input.gpuFamily,
      errors,
    },
  };
}
