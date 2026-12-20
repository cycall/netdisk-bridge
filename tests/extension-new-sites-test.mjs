// Browser E2E for the Tianyi and Mobile share adapters. They read public share
// lists only; direct download requires a logged-in account.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const extDir = process.env.EXT_DIR || path.join(process.env.LOCALAPPDATA || '', 'NetdiskBridge', 'extension');
const EXT_ID = fs.readFileSync(path.join(here, '..', 'extension-id.txt'), 'utf8').trim();
const CHROME = process.env.BROWSER_EXE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const profileDir = path.join(os.tmpdir(), `ndb-new-sites-${Date.now()}`);
const CDP_PORT = Number(process.env.CDP_PORT || 9351);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

fs.rmSync(profileDir, { recursive: true, force: true });
fs.mkdirSync(profileDir, { recursive: true });
const browser = spawn(CHROME, [
  `--user-data-dir=${profileDir}`,
  `--load-extension=${extDir}`,
  `--remote-debugging-port=${CDP_PORT}`,
  '--remote-allow-origins=*',
  '--disable-features=DisableLoadExtensionCommandLineSwitch',
  '--no-first-run', '--no-default-browser-check', '--disable-sync',
  '--disable-background-networking', '--disable-component-update',
  '--window-size=1100,820',
], { stdio: 'ignore' });

async function getJson(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(3000) });
  return r.json();
}

let pageWs = null;
let pageSeq = 0;
const pagePending = new Map();
function makeSend(ws) {
  return (method, params = {}, timeoutMs = 20000) => new Promise((resolve, reject) => {
    const id = ++pageSeq;
    const timer = setTimeout(() => { pagePending.delete(id); reject(new Error(`CDP timeout ${method}`)); }, timeoutMs);
    pagePending.set(id, { resolve, reject, timer });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
let send = null;

async function evalPage(expression) {
  const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, 30000);
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails).slice(0, 500));
  return result.result?.value;
}

async function waitForFab() {
  for (let i = 0; i < 90; i++) {
    await sleep(500);
    try {
      const v = await evalPage(`(() => { const r = document.getElementById('netdisk-bridge-root'); return JSON.stringify({ href: location.href, fab: !!r?.shadowRoot?.querySelector('.ndb-fab') }); })()`);
      if (JSON.parse(v).fab) return JSON.parse(v);
    } catch {
      // Page may still be navigating.
    }
  }
  throw new Error('FAB not found');
}

async function resolveSite(url, label, passcode = '') {
  await send('Page.navigate', { url });
  const ready = await waitForFab();
  console.log(label, 'page', ready.href);
  await evalPage(`(() => { document.getElementById('netdisk-bridge-root')?.shadowRoot?.querySelector('.ndb-fab')?.click(); return true; })()`);
  let enteredPasscode = false;
  for (let i = 0; i < 90; i++) {
    await sleep(1000);
    const state = JSON.parse(await evalPage(`(() => {
      const sr = document.getElementById('netdisk-bridge-root')?.shadowRoot;
      const files = sr?.querySelectorAll('.ndb-file').length || 0;
      const error = sr?.querySelector('.ndb-error-box')?.innerText?.trim() || '';
      const loading = !!sr?.querySelector('.ndb-spinner');
      const title = sr?.querySelector('.ndb-title')?.innerText?.trim() || '';
      const search = !!sr?.querySelector('#ndb-search-input');
      const passcodeInput = !!sr?.querySelector('#ndb-passcode-input');
      return JSON.stringify({ files, error, loading, title, search, passcodeInput });
    })()`));
    if (state.passcodeInput && passcode && !enteredPasscode) {
      const entered = await evalPage(`(() => {
        const sr = document.getElementById('netdisk-bridge-root')?.shadowRoot;
        const input = sr?.querySelector('#ndb-passcode-input');
        const button = sr?.querySelector('[data-action="passcode-submit"]');
        if (!input || !button) return false;
        input.value = ${JSON.stringify(passcode)};
        input.dispatchEvent(new Event('input', { bubbles: true }));
        button.click();
        return true;
      })()`);
      enteredPasscode = entered;
      console.log(label, 'passcode submitted', entered);
      continue;
    }
    if (state.error && !state.passcodeInput) throw new Error(`${label} resolve error: ${state.error}`);
    if (!state.loading && state.files > 0) {
      state.passcodeSubmitted = enteredPasscode;
      console.log(label, 'resolved', state);
      return state;
    }
  }
  throw new Error(`${label} did not resolve within 90s`);
}

try {
  let target = null;
  for (let i = 0; i < 80; i++) {
    try {
      const list = await getJson(`http://127.0.0.1:${CDP_PORT}/json/list`);
      target = list.find((t) => t.type === 'page');
      if (target) break;
    } catch {
      // Wait for CDP endpoint.
    }
    await sleep(500);
  }
  if (!target) throw new Error('no browser page target');
  pageWs = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    pageWs.addEventListener('open', resolve);
    pageWs.addEventListener('error', () => reject(new Error('CDP websocket failed')));
  });
  pageWs.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pagePending.has(message.id)) {
      const { resolve, reject, timer } = pagePending.get(message.id);
      pagePending.delete(message.id);
      clearTimeout(timer);
      if (message.error) reject(new Error(JSON.stringify(message.error)));
      else resolve(message.result);
    }
  });
  send = makeSend(pageWs);
  await send('Page.enable');
  await send('Runtime.enable');
  await resolveSite('https://cloud.189.cn/t/fMZRneeqeI73', 'tianyi', 'l5ty');
  await resolveSite('https://yun.139.com/shareweb/#/w/i/2xTrGM6yFun6u?pwd=f6ro', 'mobile', 'f6ro');
  console.log('NEW SITES TEST OK');
} catch (err) {
  console.error('NEW SITES TEST ERROR', err?.stack || err?.message || err);
  process.exitCode = 1;
} finally {
  try { pageWs?.close(); } catch { /* ignore */ }
  try { spawnSync('taskkill', ['/PID', String(browser.pid), '/T', '/F'], { stdio: 'ignore', timeout: 10000 }); } catch { /* ignore */ }
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch { /* ignore */ }
}
process.exit(process.exitCode || 0);
