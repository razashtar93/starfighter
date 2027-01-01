// Remote telemetry QA (v3.4.0): consent prompt, settings toggle,
// consent persistence/revocation, screenshots. Endpoint is empty
// (server not deployed), so ?consent=1 forces the prompt for QA.
// Usage: node qa/qa-telemetry.mjs [baseUrl] (spawns its own server).
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { dirname, join, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const QA_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(QA_DIR, '..');
const OUT = join(QA_DIR, 'shots');
mkdirSync(OUT, { recursive: true });

const CHROME = process.env.CHROME ||
  `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1260/chrome-headless-shell-linux64/chrome-headless-shell`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
  if (!ok) failures++;
};

// --- static server for the repo root (unless a baseUrl was given) ---
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.md': 'text/markdown',
  '.glb': 'model/gltf-binary', '.ogg': 'audio/ogg', '.jpg': 'image/jpeg',
  '.png': 'image/png', '.svg': 'image/svg+xml' };
let server = null;
let baseUrl = process.argv[2];
if (!baseUrl) {
  server = createServer((req, res) => {
    const path = normalize(join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
    const file = path === ROOT || path.endsWith('/') ? join(ROOT, 'index.html') : path;
    if (!file.startsWith(ROOT) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-store' });
    res.end(readFileSync(file));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${server.address().port}/`;
}
console.log('baseUrl', baseUrl);

// --- headless Chromium via CDP ---
const PORT = 9359;
const chrome = spawn(CHROME, ['--headless', `--remote-debugging-port=${PORT}`, '--no-sandbox',
  '--use-gl=swiftshader', '--enable-unsafe-swiftshader',
  '--autoplay-policy=no-user-gesture-required', 'about:blank'], { stdio: 'ignore' });
let wsUrl;
for (let i = 0; i < 50 && !wsUrl; i++) {
  try {
    const t = await (await fetch(`http://localhost:${PORT}/json/list`)).json();
    wsUrl = t.find((x) => x.type === 'page')?.webSocketDebuggerUrl;
  } catch { /* chrome not up yet */ }
  if (!wsUrl) await sleep(200);
}
if (!wsUrl) { console.error('chrome did not start'); chrome.kill(); process.exit(2); }
const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let msgId = 0; const pending = new Map(); const pageErrors = [];
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  else if (m.method === 'Runtime.exceptionThrown') {
    pageErrors.push(m.params.exceptionDetails?.exception?.description || 'exception');
  } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
    pageErrors.push(m.params.args?.map((a) => a.value || a.description).join(' '));
  }
});
const send = (method, params = {}) => new Promise((res) => {
  const i = ++msgId; pending.set(i, res);
  ws.send(JSON.stringify({ id: i, method, params }));
});
async function evaluate(expression) {
  const res = await send('Runtime.evaluate',
    { expression, awaitPromise: true, returnByValue: true });
  if (res.result?.exceptionDetails) {
    throw new Error('evaluate failed: ' +
      (res.result.exceptionDetails.exception?.description || expression));
  }
  return res.result?.result?.value;
}
async function shot(name) {
  const res = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(OUT, name), Buffer.from(res.result.data, 'base64'));
  console.log('shot', name);
}
await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
await send('Emulation.setDeviceMetricsOverride',
  { width: 932, height: 430, deviceScaleFactor: 1, mobile: true });
// ?consent=1 forces the first-run prompt for QA (endpoint is empty
// until the Worker is deployed, so real players are not prompted yet).
await send('Page.navigate', { url: `${baseUrl}?consent=1&qa=telemetry-${Date.now()}` });
for (let i = 0; i < 60; i++) {
  if (await evaluate('!!window.__starfighter').catch(() => false)) break;
  await sleep(500);
}
check('page booted', await evaluate('!!window.__starfighter'));
check('version 3.4.0 on menu', await evaluate(
  `document.getElementById('version').textContent.includes('3.4.0')`));
check('consent prompt visible, English opt-in copy', await evaluate(
  `!document.getElementById('telemetryConsentOverlay').hidden &&
   document.getElementById('telemetryConsentTitle').textContent.includes('Help us improve')`));
check('no consent yet, client disabled without endpoint', await evaluate(
  `window.__starfighter.remoteTelemetry.consent === null &&
   window.__starfighter.remoteTelemetry.isEnabled() === false &&
   window.__starfighter.remoteTelemetry.shouldPrompt() === false`));
await sleep(800);
await shot('telemetry-consent-landscape-v340.png');
await send('Emulation.setDeviceMetricsOverride',
  { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
await sleep(600);
await shot('telemetry-consent-portrait-v340.png');
await evaluate(`document.getElementById('telemetryConsentNoBtn').click()`);
check('declining stores denied choice and hides prompt', await evaluate(
  `document.getElementById('telemetryConsentOverlay').hidden &&
   window.__starfighter.remoteTelemetry.consent === 'denied' &&
   JSON.parse(localStorage.getItem('starfighter-telemetry-consent-v1')).choice === 'denied'`));
await send('Emulation.setDeviceMetricsOverride',
  { width: 932, height: 430, deviceScaleFactor: 1, mobile: true });
await sleep(500);
await evaluate(`document.getElementById('settingsBtn').click()`);
await sleep(400);
check('settings telemetry toggle present and Off', await evaluate(
  `!document.getElementById('settingsOverlay').hidden &&
   document.getElementById('telemetryToggle').textContent === 'Off'`));
await shot('telemetry-settings-landscape-v340.png');
await evaluate(`document.getElementById('telemetryToggle').click()`);
check('settings toggle grants consent', await evaluate(
  `document.getElementById('telemetryToggle').textContent === 'On' &&
   window.__starfighter.remoteTelemetry.consent === 'granted' &&
   window.__starfighter.state.settings.telemetry === true`));
await evaluate(`document.getElementById('telemetryToggle').click()`);
check('settings toggle revokes consent', await evaluate(
  `window.__starfighter.remoteTelemetry.consent === 'denied'`));
check('no page errors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
console.log(failures === 0 ? '\nALL TELEMETRY QA PASSED' : `\n${failures} QA CHECK(S) FAILED`);
ws.close(); chrome.kill(); server?.close();
process.exit(failures === 0 ? 0 : 1);
