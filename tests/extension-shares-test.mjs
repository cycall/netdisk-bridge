// Resolve public shares for UC, Xunlei and Baidu in the real extension.
// UC/Xunlei first file download is also attempted to verify the login-required error.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const extDir = path.join(here, '..', 'extension');
const profileDir = path.join(here, `profile-shares-${Date.now()}`);
const progressFile = path.join(here, 'shares-e2e-progress.log');
const CHROME = process.env.BROWSER_EXE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const CDP_PORT = 9346;
const EXT_ID = fs.readFileSync(path.join(here, '..', 'extension-id.txt'), 'utf8').trim();

let cases = [
  { name: 'UC', platform: 'uc', url: 'https://drive.uc.cn/s/674a72620b854?pwd=9hPP', tryDownload: true },
  { name: 'Xunlei', platform: 'xunlei', url: 'https://pan.xunlei.com/s/VP-EQf9zHowTmMFdQS4EJ1TjA1?pwd=xeur', tryDownload: true },
  { name: 'Baidu', platform: 'baidu', url: 'https://pan.baidu.com/s/11oYG1YDRJQLDAaEh7Cjunw?pwd=u5cv', tryDownload: false },
];
if (process.env.ONLY) cases = cases.filter((c) => c.name === process.env.ONLY);

fs.writeFileSync(progressFile, '');
function log(...args) {
  const s = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
  console.log(s);
  try { fs.appendFileSync(progressFile, s + '\n'); } catch { /* ignore */ }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let browser = null;
let pageWs = null;
let swWs = null;
let pageSeq = 0;
let swSeq = 0;
const pagePending = new Map();
const swPending = new Map();
const swLogs = [];
let swSend = null;
const netUrls = new Map();

async function getJson(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(3000) });
  return r.json();
}
function makeSocket(wsUrl, pendingMap, getSeq, onEvent) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    ws.onopen = () => resolve(ws);
    ws.onerror = () => reject(new Error('websocket error'));
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pendingMap.has(msg.id)) {
        const p = pendingMap.get(msg.id);
        pendingMap.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.error) p.reject(new Error(JSON.stringify(msg.error))); else p.resolve(msg.result);
        return;
      }
      if (onEvent && msg.method) onEvent(msg);
    };
  });
}
function makeSend(ws, pendingMap, getSeq) {
  return (method, params = {}, timeoutMs = 20000) => new Promise((resolve, reject) => {
    const id = getSeq();
    const timer = setTimeout(() => { pendingMap.delete(id); reject(new Error('CDP timeout ' + method)); }, timeoutMs);
    pendingMap.set(id, { resolve, reject, timer });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function evalPage(expression, timeoutMs = 20000) {
  const send = makeSend(pageWs, pagePending, () => ++pageSeq);
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, timeoutMs);
  if (r.exceptionDetails) throw new Error('page eval exception: ' + JSON.stringify(r.exceptionDetails).slice(0, 500));
  return r.result?.value;
}
function panelStateExpression() {
  return `(() => {
    const root = document.getElementById('netdisk-bridge-root');
    const sr = root && root.shadowRoot;
    if (!sr) return JSON.stringify({ root: false });
    const files = [...sr.querySelectorAll('.ndb-file')];
    return JSON.stringify({
      root: true,
      files: files.length,
      names: files.slice(0, 5).map(r => r.querySelector('.ndb-file-name')?.innerText?.trim() || ''),
      err: sr.querySelector('.ndb-error-box')?.innerText?.trim() || '',
      notice: sr.querySelector('#ndb-notice')?.innerText?.trim() || '',
      warnings: [...sr.querySelectorAll('.ndb-warnings li')].map(x => x.innerText.trim()),
      loading: Boolean(sr.querySelector('.ndb-spinner')),
      title: sr.querySelector('.ndb-title')?.innerText?.trim() || '',
      hasBrowserBtn: Boolean(sr.querySelector('[data-action="dl-browser"]'))
    });
  })()`;
}

try {
  browser = spawn(CHROME, [
    `--user-data-dir=${profileDir}`,
    `--load-extension=${extDir}`,
    `--remote-debugging-port=${CDP_PORT}`,
    '--remote-allow-origins=*',
    '--disable-features=DisableLoadExtensionCommandLineSwitch',
    '--no-first-run', '--no-default-browser-check', '--disable-sync',
    '--disable-background-networking', '--disable-component-update',
    '--window-size=1100,820',
  ], { stdio: 'ignore' });
  log('browser pid', browser.pid);

  let pageTarget = null;
  for (let i = 0; i < 80; i++) {
    try {
      const list = await getJson(`http://127.0.0.1:${CDP_PORT}/json/list`);
      pageTarget = list.find((t) => t.type === 'page');
      if (pageTarget) break;
    } catch { /* wait */ }
    await sleep(500);
  }
  if (!pageTarget) throw new Error('no page target');
  pageWs = await makeSocket(pageTarget.webSocketDebuggerUrl, pagePending, () => ++pageSeq, (msg) => {
    if (msg.method === 'Runtime.exceptionThrown') log('PAGE EXCEPTION', JSON.stringify(msg.params).slice(0, 500));
    if (msg.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(msg.params.type)) log('PAGE CONSOLE', msg.params.type, msg.params.args?.map((a) => a.value ?? a.description).join(' '));
  });
  const pageSend = makeSend(pageWs, pagePending, () => ++pageSeq);
  await pageSend('Page.enable');
  await pageSend('Runtime.enable');

  for (let i = 0; i < 30; i++) {
    const list = await getJson(`http://127.0.0.1:${CDP_PORT}/json/list`);
    const sw = list.find((t) => t.type === 'service_worker' && t.url.includes(EXT_ID));
    if (sw) {
      swWs = await makeSocket(sw.webSocketDebuggerUrl, swPending, () => ++swSeq, (msg) => {
        if (msg.method === 'Runtime.consoleAPICalled') {
          const text = msg.params.args?.map((a) => a.value ?? a.description).join(' ');
          swLogs.push(text);
          if (/resolved|preparing|prepared|error|Error|failed|login/.test(text)) log('SW CONSOLE', text);
        }
        if (msg.method === 'Runtime.exceptionThrown') log('SW EXCEPTION', JSON.stringify(msg.params).slice(0, 500));
        if (msg.method === 'Network.requestWillBeSent') {
          const url = msg.params.request?.url || '';
          netUrls.set(msg.params.requestId, url);
          if (/baidu\.com/.test(url)) log('SW REQ', msg.params.request?.method, url);
        }
        if (msg.method === 'Network.responseReceived') {
          const url = msg.params.response?.url || '';
          if (/baidu\.com/.test(url)) log('SW RES', msg.params.response?.status, url);
        }
        if (msg.method === 'Network.loadingFailed') {
          const url = netUrls.get(msg.params.requestId) || '';
          if (/baidu\.com/.test(url)) log('SW FAIL', url, msg.params.errorText, msg.params.blockedReason || '', JSON.stringify(msg.params.corsErrorStatus || {}));
        }
      });
      swSend = makeSend(swWs, swPending, () => ++swSeq);
      await swSend('Runtime.enable');
      await swSend('Network.enable');
      const name = await swSend('Runtime.evaluate', { expression: 'chrome.runtime.getManifest().name', returnByValue: true });
      log('service worker attached', name.result?.value);
      break;
    }
    await sleep(500);
  }

  for (const c of cases) {
    log('=====', c.name, c.url);
    await pageSend('Page.navigate', { url: c.url });
    const readyDeadline = Date.now() + 45000;
    let fabReady = false;
    while (Date.now() < readyDeadline) {
      await sleep(1000);
      try {
        const state = JSON.parse(await evalPage(`(() => { const r = document.getElementById('netdisk-bridge-root'); return JSON.stringify({ href: location.href, title: document.title, fab: Boolean(r?.shadowRoot?.querySelector('.ndb-fab')) }); })()`));
        if (state.fab) { fabReady = true; log('page ready', state); break; }
      } catch (e) { /* page navigating */ }
    }
    if (!fabReady) { log('NO CONTENT SCRIPT', c.name); continue; }
    await evalPage(`(() => { const r = document.getElementById('netdisk-bridge-root'); r?.shadowRoot?.querySelector('.ndb-fab')?.click(); return true; })()`);
    let state = null;
    for (let i = 0; i < 60; i++) {
      await sleep(1000);
      state = JSON.parse(await evalPage(panelStateExpression()));
      if (i % 5 === 0) log('panel', { files: state.files, loading: state.loading, err: state.err, warnings: state.warnings, title: state.title });
      if (state.err || (!state.loading && state.files > 0)) break;
    }
    log('RESULT', c.name, state);
    if (state && state.files > 0 && c.tryDownload) {
      log('clicking browser download for first file');
      await evalPage(`(() => { const sr = document.getElementById('netdisk-bridge-root').shadowRoot; const row = sr.querySelector('.ndb-file'); const btn = row?.querySelector('[data-action="dl-browser"]'); btn?.click(); return true; })()`);
      let notice = '';
      for (let i = 0; i < 20; i++) {
        await sleep(1000);
        const s = JSON.parse(await evalPage(panelStateExpression()));
        notice = s.notice || '';
        if (notice) { log('download notice', notice); break; }
      }
      log('DOWNLOAD NOTICE', c.name, notice);
    }
  }
  log('SW LOGS', swLogs.slice(-20));
  log('TEST OK');
} catch (err) {
  log('TEST ERROR', err?.stack || err?.message || err);
} finally {
  try { pageWs?.close(); } catch { /* ignore */ }
  try { swWs?.close(); } catch { /* ignore */ }
  if (browser) {
    try { spawnSync('taskkill', ['/PID', String(browser.pid), '/T', '/F'], { stdio: 'ignore', timeout: 10000 }); } catch { /* ignore */ }
  }
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch { /* ignore */ }
}
process.exit(0);
