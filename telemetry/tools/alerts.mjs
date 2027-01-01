#!/usr/bin/env node
// Threshold alerts over telemetry reports — deliberately no LLM and
// no dependencies, so it can run hourly from cron/a hook for ~zero
// cost and only wake a human (or Muse) when something is actually
// wrong. See telemetry/README.md "Alerts".
//
// Usage:
//   TELEMETRY_READ_URL=https://<worker>/v1/reports \
//   TELEMETRY_READ_TOKEN=<secret> \
//   node telemetry/tools/alerts.mjs [--state path] [--since ISO]
//
// Exit codes: 0 = no alert, 2 = alert(s) printed, 1 = check failed.
// State (last seen timestamp + alerted fingerprints with cooldown) is
// kept in a small JSON file so the same problem does not re-alert
// every run. The token comes from the environment / Secure Vault —
// never commit it.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const THRESHOLDS = {
  // Any WebGL context loss is a real-device GPU problem: alert at once.
  contextLostMin: 1,
  // A new error type on a version we have not alerted on before.
  newErrorMin: 1,
  // Sustained bad frame time: p95 above this in several reports, or a
  // single catastrophic report.
  slowP95Ms: 34,
  slowReportsMin: 3,
  catastrophicP95Ms: 50,
  // Error outcomes as a share of reports in the window.
  errorOutcomeRate: 0.2,
  errorOutcomeMinReports: 10,
  // Do not repeat the same alert fingerprint within this window.
  cooldownMs: 24 * 60 * 60 * 1000,
};

const fingerprint = (kind, key) => `${kind}:${key}`;

// Pure threshold evaluation: reports (newest last) + previous state in,
// alerts + next state out. Unit-tested in tests/telemetry-remote.test.js.
export function evaluateThresholds(reports, state = {}, nowMs = Date.now(),
  thresholds = THRESHOLDS) {
  const alerted = { ...(state.alerted || {}) };
  const alerts = [];
  const fire = (kind, key, message) => {
    const fp = fingerprint(kind, key);
    if (alerted[fp] && nowMs - alerted[fp] < thresholds.cooldownMs) return;
    alerted[fp] = nowMs;
    alerts.push({ kind, key, message });
  };

  const contextLost = reports.filter((r) => r.outcome === 'context-lost'
    || (r.errors || []).some((e) => e.type === 'webglcontextlost'));
  if (contextLost.length >= thresholds.contextLostMin) {
    const r = contextLost[contextLost.length - 1];
    fire('context-lost', r.gameVersion,
      `${contextLost.length} WebGL context-lost report(s) on v${r.gameVersion} `
      + `(chapter ${r.chapter}, ${r.zone}, ${r.osFamily}/${r.gpuFamily}, `
      + `tier ${r.qualityTierMax}, draws ${r.drawCallsMax}, tris ${r.trianglesMax})`);
  }

  const errorTypes = new Map();
  for (const r of reports) {
    for (const e of r.errors || []) {
      if (e.type === 'webglcontextlost') continue; // covered above
      const key = `${r.gameVersion}:${e.type}`;
      errorTypes.set(key, (errorTypes.get(key) || 0) + 1);
    }
  }
  for (const [key, count] of errorTypes) {
    if (count >= thresholds.newErrorMin) {
      fire('new-error', key, `${count} report(s) with error ${key}`);
    }
  }

  const slow = reports.filter((r) => r.frameMs?.p95 > thresholds.slowP95Ms);
  const catastrophic = reports.filter((r) => r.frameMs?.p95 > thresholds.catastrophicP95Ms);
  if (catastrophic.length >= 1) {
    const r = catastrophic[catastrophic.length - 1];
    fire('catastrophic-fps', r.gameVersion,
      `frame p95 ${r.frameMs.p95}ms on v${r.gameVersion} `
      + `(chapter ${r.chapter}, ${r.zone}, ${r.osFamily}/${r.gpuFamily})`);
  } else if (slow.length >= thresholds.slowReportsMin) {
    fire('slow-fps', slow[slow.length - 1].gameVersion,
      `${slow.length} reports with frame p95 > ${thresholds.slowP95Ms}ms`);
  }

  if (reports.length >= thresholds.errorOutcomeMinReports) {
    const bad = reports.filter((r) => r.outcome === 'error'
      || r.outcome === 'context-lost').length;
    if (bad / reports.length > thresholds.errorOutcomeRate) {
      fire('error-rate', 'window',
        `error outcomes ${bad}/${reports.length} `
        + `(${Math.round((bad / reports.length) * 100)}%) in window`);
    }
  }

  const lastReceivedAt = reports.length
    ? reports[reports.length - 1].receivedAt || state.lastReceivedAt || null
    : state.lastReceivedAt || null;
  return { alerts, state: { lastReceivedAt, alerted } };
}

async function main() {
  const args = process.argv.slice(2);
  const argValue = (name, fallback) => {
    const i = args.indexOf(name);
    return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
  };
  const statePath = argValue('--state',
    new URL('./.alerts-state.json', import.meta.url).pathname);
  const readUrl = process.env.TELEMETRY_READ_URL;
  const token = process.env.TELEMETRY_READ_TOKEN;
  if (!readUrl || !token) {
    console.error('TELEMETRY_READ_URL and TELEMETRY_READ_TOKEN must be set');
    process.exit(1);
  }
  const state = existsSync(statePath)
    ? JSON.parse(readFileSync(statePath, 'utf8')) : {};
  const since = argValue('--since', state.lastReceivedAt || '1970-01-01T00:00:00Z');
  const url = `${readUrl}?since=${encodeURIComponent(since)}&limit=1000`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) {
    console.error(`read API failed: HTTP ${res.status}`);
    process.exit(1);
  }
  const { reports } = await res.json();
  const { alerts, state: nextState } = evaluateThresholds(reports, state);
  writeFileSync(statePath, JSON.stringify(nextState, null, 2));
  if (!alerts.length) {
    console.log(`ok: ${reports.length} new report(s), no threshold crossed`);
    process.exit(0);
  }
  for (const alert of alerts) console.log(`ALERT [${alert.kind}] ${alert.message}`);
  process.exit(2);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => { console.error(err); process.exit(1); });
}
