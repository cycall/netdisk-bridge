// End-to-end test: load the real extension in Edge, resolve a public Quark share,
// then download an image through both the local helper and Chrome's native downloads.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const extDir = process.env.EXT_DIR || path.join(here, '..', 'extension');
const helperScript = path.join(here, '..', 'helper', 'helper.mjs');
const profileDir = path.join(here, `profile-quark-${Date.now()}`);
const progressFile = path.join(here, 'quark-e2e-progress.log');
const CHROME = process.env.BROWSER_EXE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const CDP_PORT = 9345;
const HELPER_URL = 'http://127.0.0.1:17568';
function helperToken() {
  if (process.env.NDB_HELPER_TOKEN) return process.env.NDB_HELPER_TOKEN.trim();
  try {
    return fs.readFileSync(path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'NetdiskBridge', 'token.txt'), 'utf8').trim();
  } catch {
    return '';
  }
}
const SHARE_URL = 'https://pan.quark.cn/s/84bbb4837e8c';
const EXT_ID = fs.readFileSync(path.join(here, '..', 'extension-id.txt'), 'utf8').trim();

fs.writeFileSync(progressFile, '');
function log(...args) {
  const s = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
  console.log(s);
  try { fs.appendFileSync(progressFile, s + '\n'); } catch { /* ignore */ }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function helperPing() {
  try { const r = await fetch(`${HELPER_URL}/ping`, { signal: AbortSignal.timeout(1000) }); return r.ok; } catch { return false; }
}
async function helperStatus() {
  const r = await fetch(`${HELPER_URL}/status`, { headers: { 'X-Bridge-Token': helperToken() } });
  return (await r.json()).tasks || [];
}

let helper = null;
let browser = null;
let pageWs = null;
let swWs = null;
const swLogs = [];
let pageSeq = 0;
let swSeq = 0;
const pagePending = new Map();
const swPending = new Map();
let swSend = null;
const netRequests = new Map();

async function getJson(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(3000) });
  return r.json();
}

function cdpSocket(wsUrl, pendingMap, getSeq, onEvent) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    ws.onopen = () => resolve(ws);
    ws.onerror = (e) => reject(new Error('websocket error'));
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pendingMap.has(msg.id)) {
        const { resolve: res, reject: rej, timer } = pendingMap.get(msg.id);
        pendingMap.delete(msg.id);
        clearTimeout(timer);
        if (msg.error) rej(new Error(JSON.stringify(msg.error)));
        else res(msg.result);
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
  const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, timeoutMs);
  if (result.exceptionDetails) throw new Error('page eval exception: ' + JSON.stringify(result.exceptionDetails).slice(0, 600));
  return result.result?.value;
}

function panelStateExpression() {
  return `(() => {
    const root = document.getElementById('netdisk-bridge-root');
    const sr = root && root.shadowRoot;
    if (!sr) return JSON.stringify({ root: false });
    const panel = sr.querySelector('.ndb-panel');
    const files = sr.querySelectorAll('.ndb-file').length;
    const err = sr.querySelector('.ndb-error-box')?.innerText?.trim() || '';
    const notice = sr.querySelector('#ndb-notice')?.innerText?.trim() || '';
    const loading = sr.querySelector('.ndb-spinner') !== null;
    const title = sr.querySelector('.ndb-title')?.innerText?.trim() || '';
    const helperOk = Boolean(sr.querySelector('.ndb-helper-dot.ok'));
    const tasks = [...sr.querySelectorAll('.ndb-task')].map(t => ({
      name: t.querySelector('.ndb-task-name')?.innerText?.trim() || '',
      state: t.querySelector('.ndb-task-state')?.innerText?.trim() || '',
      meta: t.querySelector('.ndb-task-meta')?.innerText?.trim() || '',
      error: t.querySelector('.ndb-task-error')?.innerText?.trim() || ''
    }));
    const links = [...sr.querySelectorAll('[data-action="dl-helper"], [data-action="dl-browser"]')].slice(0, 20).map(b => ({
      action: b.getAttribute('data-action'), index: b.getAttribute('data-index'), disabled: b.disabled
    }));
    return JSON.stringify({ root: true, hidden: panel?.hidden, files, err, notice, loading, title, helperOk, tasks, links });
  })()`;
}

try {
  if (!(await helperPing())) {
    helper = spawn(process.execPath, [helperScript], { stdio: 'ignore', windowsHide: true });
    for (let i = 0; i < 40; i++) { await sleep(200); if (await helperPing()) break; }
  }
  log('helper ping', await helperPing());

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
      if (i === 10) log('targets', list.map((t) => `${t.type} ${t.url}`));
    } catch (e) { if (i === 10) log('cdp wait', e.message); }
    await sleep(500);
  }
  if (!pageTarget) throw new Error('no page target');
  log('page target', pageTarget.url);

  const pageEvents = (msg) => {
    if (msg.method === 'Runtime.exceptionThrown') log('PAGE EXCEPTION', JSON.stringify(msg.params).slice(0, 500));
    if (msg.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(msg.params.type)) log('PAGE CONSOLE', msg.params.type, msg.params.args?.map((a) => a.value ?? a.description).join(' '));
  };
  pageWs = await cdpSocket(pageTarget.webSocketDebuggerUrl, pagePending, () => ++pageSeq, pageEvents);
  const pageSend = makeSend(pageWs, pagePending, () => ++pageSeq);
  await pageSend('Page.enable');
  await pageSend('Runtime.enable');
  await pageSend('Page.navigate', { url: SHARE_URL });
  log('navigating to share');

  const deadline = Date.now() + 60000;
  let fabReady = false;
  while (Date.now() < deadline) {
    await sleep(1000);
    try {
      const v = await evalPage(`(() => { const r = document.getElementById('netdisk-bridge-root'); const f = r?.shadowRoot?.querySelector('.ndb-fab'); return JSON.stringify({ href: location.href, title: document.title, fab: !!f }); })()`);
      const state = JSON.parse(v);
      if (state.fab) { fabReady = true; log('page ready', state); break; }
    } catch (e) {
      log('page poll error', e.message);
    }
  }
  if (!fabReady) throw new Error('extension content script not found on share page');

  // Attach to our service worker for diagnostics and network inspection.
  for (let i = 0; i < 30; i++) {
    const list = await getJson(`http://127.0.0.1:${CDP_PORT}/json/list`);
    const sw = list.find((t) => t.type === 'service_worker' && t.url.includes(EXT_ID));
    if (sw) {
      swWs = await cdpSocket(sw.webSocketDebuggerUrl, swPending, () => ++swSeq, (msg) => {
        if (msg.method === 'Runtime.consoleAPICalled') {
          const text = msg.params.args?.map((a) => a.value ?? a.description).join(' ');
          swLogs.push(text);
          log('SW CONSOLE', text);
        }
        if (msg.method === 'Runtime.exceptionThrown') log('SW EXCEPTION', JSON.stringify(msg.params).slice(0, 800));
        if (msg.method === 'Network.responseReceived') {
          const url = msg.params.response?.url || '';
          if (url.includes('/file/download') || url.includes('/share/sharepage/token') || url.includes('acquire_dl_token')) {
            netRequests.set(msg.params.requestId, url);
            log('SW NET', msg.params.response.status, url);
          }
        }
        if (msg.method === 'Network.loadingFinished' && netRequests.has(msg.params.requestId) && swSend) {
          const url = netRequests.get(msg.params.requestId);
          netRequests.delete(msg.params.requestId);
          swSend('Network.getResponseBody', { requestId: msg.params.requestId }).then((r) => {
            let body = String(r.body || '');
            if (r.base64Encoded) body = Buffer.from(body, 'base64').toString('utf8');
            log('SW BODY', url, body.slice(0, 500));
          }).catch((e) => log('SW BODY ERR', e.message));
        }
      });
      swSend = makeSend(swWs, swPending, () => ++swSeq);
      await swSend('Runtime.enable');
      await swSend('Log.enable');
      await swSend('Network.enable');
      const m = await swSend('Runtime.evaluate', { expression: 'chrome.runtime.getManifest().name', returnByValue: true });
      log('service worker attached', m.result?.value);
      break;
    }
    await sleep(500);
  }
  if (!swWs) log('could not attach to our service worker; targets', (await getJson(`http://127.0.0.1:${CDP_PORT}/json/list`)).map((t) => `${t.type} ${t.url}`));

  await evalPage(`(() => { const r = document.getElementById('netdisk-bridge-root'); r?.shadowRoot?.querySelector('.ndb-fab')?.click(); return true; })()`);
  log('clicked fab');

  let resolved = false;
  let lastState = null;
  for (let i = 0; i < 90; i++) {
    await sleep(1000);
    lastState = JSON.parse(await evalPage(panelStateExpression()));
    if (i % 5 === 0) log('panel', { files: lastState.files, loading: lastState.loading, err: lastState.err, notice: lastState.notice, helperOk: lastState.helperOk, title: lastState.title });
    if (lastState.err) { log('resolve error', lastState.err); break; }
    if (!lastState.hidden && lastState.files > 0) { resolved = true; break; }
  }
  if (!resolved) throw new Error('share did not resolve in the panel');
  log('resolved files', lastState.files, 'title', lastState.title);

  if (swSend) {
    for (const [label, expr] of [
      ['domain:quark.cn', `chrome.cookies.getAll({domain:'quark.cn'}).then(cs => JSON.stringify(cs.map(c => ({name:c.name,domain:c.domain,path:c.path}))))`],
      ['url:pan.quark.cn', `chrome.cookies.getAll({url:'https://pan.quark.cn/'}).then(cs => JSON.stringify(cs.map(c => ({name:c.name,domain:c.domain,path:c.path}))))`],
      ['url:drive-pc.quark.cn', `chrome.cookies.getAll({url:'https://drive-pc.quark.cn/'}).then(cs => JSON.stringify(cs.map(c => ({name:c.name,domain:c.domain,path:c.path}))))`],
    ]) {
      const r = await swSend('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
      log('COOKIES', label, r.result?.value);
    }
  }

  const images = JSON.parse(await evalPage(`(() => {
    const sr = document.getElementById('netdisk-bridge-root').shadowRoot;
    return JSON.stringify([...sr.querySelectorAll('.ndb-file')].map((r, i) => ({
      i,
      name: r.querySelector('.ndb-file-name')?.innerText?.trim() || '',
      meta: r.querySelector('.ndb-file-meta')?.innerText?.trim() || ''
    })).filter(x => /\\.(jpe?g|png|webp|gif|bmp)$/i.test(x.name)).slice(0, 10));
  })()`));
  log('image rows', images);
  if (!images.length) throw new Error('no image file found in the panel');

  // Helper download.
  const beforeTasks = new Set((await helperStatus()).map((t) => t.id));
  const target = images[0];
  const searchName = JSON.stringify(target.name);
  const searchResult = JSON.parse(await evalPage(`(() => {
    const sr = document.getElementById('netdisk-bridge-root').shadowRoot;
    const input = sr.querySelector('#ndb-search-input');
    if (!input) return JSON.stringify({ ok: false, reason: 'no search input' });
    input.value = ${searchName};
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const rows = [...sr.querySelectorAll('.ndb-file')];
    const expected = String(${target.i});
    const targetRow = rows.find((row) => row.querySelector('[data-action="dl-helper"]')?.getAttribute('data-index') === expected);
    return JSON.stringify({
      ok: true,
      total: rows.length,
      targetIndex: targetRow?.querySelector('[data-action="dl-helper"]')?.getAttribute('data-index') || null,
      firstIndex: rows[0]?.querySelector('[data-action="dl-helper"]')?.getAttribute('data-index') || null,
      names: rows.slice(0, 3).map((row) => row.querySelector('.ndb-file-name')?.innerText?.trim() || ''),
    });
  })()`));
  log('search result', searchResult);
  if (!searchResult.ok || searchResult.targetIndex !== String(target.i)) {
    throw new Error('search filter did not preserve the original file index');
  }
  const clearedResult = JSON.parse(await evalPage(`(() => {
    const sr = document.getElementById('netdisk-bridge-root').shadowRoot;
    const clear = sr.querySelector('[data-action="clear-search"]');
    if (!clear) return JSON.stringify({ ok: false, reason: 'no clear button' });
    clear.click();
    const rows = [...sr.querySelectorAll('.ndb-file')];
    return JSON.stringify({
      ok: true,
      total: rows.length,
      inputValue: sr.querySelector('#ndb-search-input')?.value || '',
    });
  })()`));
  log('search cleared', clearedResult);
  if (!clearedResult.ok || clearedResult.total !== lastState.files || clearedResult.inputValue !== '') {
    throw new Error('clearing the search did not restore the full file list');
  }
  const clickHelper = await evalPage(`(() => {
    const sr = document.getElementById('netdisk-bridge-root').shadowRoot;
    const rows = [...sr.querySelectorAll('.ndb-file')];
    const row = rows[${target.i}];
    const btn = row?.querySelector('[data-action="dl-helper"]');
    if (!btn) return JSON.stringify({ ok: false, reason: 'no helper button' });
    if (btn.disabled) return JSON.stringify({ ok: false, reason: 'helper button disabled' });
    btn.click();
    return JSON.stringify({ ok: true, name: row.querySelector('.ndb-file-name')?.innerText?.trim() || '' });
  })()`);
  log('helper click', clickHelper);

  let helperTask = null;
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    const tasks = await helperStatus();
    helperTask = tasks.find((t) => !beforeTasks.has(t.id));
    const panel = JSON.parse(await evalPage(panelStateExpression()));
    if (i % 5 === 0) log('helper wait', { task: helperTask && { state: helperTask.state, downloaded: helperTask.downloaded, total: helperTask.total, error: helperTask.error }, notice: panel.notice, tasks: panel.tasks });
    if (helperTask && ['done', 'error', 'canceled'].includes(helperTask.state)) break;
    if (panel.notice && /失败|错误|需要登录/.test(panel.notice)) log('helper notice', panel.notice);
  }
  log('helper final', helperTask && { id: helperTask.id, state: helperTask.state, downloaded: helperTask.downloaded, total: helperTask.total, error: helperTask.error, path: helperTask.path });
  if (!helperTask || helperTask.state !== 'done') throw new Error('helper download did not complete');
  if (!fs.existsSync(helperTask.path)) throw new Error('helper output file missing: ' + helperTask.path);
  const helperHead = fs.readFileSync(helperTask.path).subarray(0, 4).toString('hex');
  log('helper file', helperTask.path, 'size', fs.statSync(helperTask.path).size, 'head', helperHead);

  // Native Chrome/Edge download.
  const second = images[1] || images[0];
  const clickBrowser = await evalPage(`(() => {
    const sr = document.getElementById('netdisk-bridge-root').shadowRoot;
    const rows = [...sr.querySelectorAll('.ndb-file')];
    const row = rows[${second.i}];
    const btn = row?.querySelector('[data-action="dl-browser"]');
    if (!btn) return JSON.stringify({ ok: false, reason: 'no browser button' });
    btn.click();
    return JSON.stringify({ ok: true, name: row.querySelector('.ndb-file-name')?.innerText?.trim() || '' });
  })()`);
  log('browser click', clickBrowser);

  let browserDone = false;
  for (let i = 0; i < 60; i++) {
    await sleep(1000);
    const panel = JSON.parse(await evalPage(panelStateExpression()));
    if (i % 3 === 0) log('browser wait', { notice: panel.notice, tasks: panel.tasks });
    if (panel.notice && /失败|错误|需要登录/.test(panel.notice)) log('browser notice', panel.notice);
    const browserTask = (panel.tasks || []).find((t) => t.meta.includes('由 Chrome 下载'));
    if (browserTask && browserTask.state === '已完成') { browserDone = true; break; }
    if (browserTask && browserTask.state === '失败') { log('browser task failed', browserTask); break; }
  }
  log('browser done', browserDone);

  if (swWs) {
    const swSend = makeSend(swWs, swPending, () => ++swSeq);
    const downloads = await swSend('Runtime.evaluate', { expression: 'chrome.downloads.search({ orderBy: ["-startTime"], limit: 5 }).then(x => JSON.stringify(x.map(d => ({ filename: d.filename, state: d.state, error: d.error, bytes: d.bytesReceived, total: d.totalBytes }))))', awaitPromise: true, returnByValue: true });
    log('chrome downloads', downloads.result?.value);
  }
  log('SW LOGS', swLogs);
  log('TEST OK');
} catch (err) {
  log('TEST ERROR', err?.stack || err?.message || err);
  try {
    for (const t of await helperStatus()) log('helper task then', { id: t.id, state: t.state, error: t.error, path: t.path });
  } catch { /* ignore */ }
} finally {
  try { pageWs?.close(); } catch { /* ignore */ }
  try { swWs?.close(); } catch { /* ignore */ }
  if (browser) {
    try { spawnSync('taskkill', ['/PID', String(browser.pid), '/T', '/F'], { stdio: 'ignore', timeout: 10000 }); } catch { /* ignore */ }
  }
  if (helper) {
    try { spawnSync('taskkill', ['/PID', String(helper.pid), '/T', '/F'], { stdio: 'ignore', timeout: 10000 }); } catch { /* ignore */ }
  }
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch { /* ignore */ }
}
process.exit(0);
