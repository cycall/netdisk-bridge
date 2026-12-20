// Validate UC guest image download through the installed extension, bypassing the panel:
// an extension page sends startDownload directly to the background.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { UA } from '../extension/config.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const extDir = process.env.EXT_DIR || path.join(here, '..', 'extension');
const profileDir = path.join(here, `profile-uc-guest-${Date.now()}`);
const progressFile = path.join(here, 'uc-guest-progress.log');
const CHROME = process.env.BROWSER_EXE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const CDP_PORT = 9348;
const HELPER_URL = 'http://127.0.0.1:17568';
function helperToken() {
  if (process.env.NDB_HELPER_TOKEN) return process.env.NDB_HELPER_TOKEN.trim();
  try {
    return fs.readFileSync(path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'NetdiskBridge', 'token.txt'), 'utf8').trim();
  } catch {
    return '';
  }
}
const EXT_ID = fs.readFileSync(path.join(here, '..', 'extension-id.txt'), 'utf8').trim();

fs.writeFileSync(progressFile, '');
function log(...args) {
  const s = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
  console.log(s);
  try { fs.appendFileSync(progressFile, s + '\n'); } catch { /* ignore */ }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function helperPing() { try { const r = await fetch(`${HELPER_URL}/ping`, { signal: AbortSignal.timeout(1000) }); return r.ok; } catch { return false; } }
async function helperStatus() {
  const r = await fetch(`${HELPER_URL}/status`, { headers: { 'X-Bridge-Token': helperToken() } });
  return (await r.json()).tasks || [];
}

// Get a fresh UC share token and find the small guest-downloadable image.
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, options = {}) => {
  const headers = new Headers(options.headers || {});
  const host = new URL(String(url)).hostname;
  if (!headers.has('User-Agent')) headers.set('User-Agent', host === 'pc-api.uc.cn' ? UA.ucClient : UA.browser);
  return realFetch(url, { ...options, headers });
};
const API = 'https://pc-api.uc.cn/1/clouddrive';
const shareId = '99fe62ee48424';
const passcode = '';
async function apiJson(url, opts = {}) {
  const r = await realFetch(url, { ...opts, headers: { Accept: 'application/json', 'User-Agent': UA.ucClient, ...(opts.headers || {}) } });
  const text = await r.text(); let data;
  try { data = JSON.parse(text); } catch { data = text.slice(0, 300); }
  return { status: r.status, data };
}
const tok = await apiJson(`${API}/share/sharepage/token?pr=UCBrowser&fr=pc`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd_id: shareId, passcode }) });
const stoken = tok.data?.data?.stoken;
if (!stoken) throw new Error('UC token failed: ' + JSON.stringify(tok).slice(0, 300));
let found = null;
const seen = new Set();
async function walk(fid, rel, depth) {
  if (found || depth > 5 || seen.has(fid)) return;
  seen.add(fid);
  let page = 1;
  while (!found) {
    const q = new URLSearchParams({ pr: 'UCBrowser', fr: 'pc', pwd_id: shareId, stoken, pdir_fid: fid, force: '0', _page: String(page), _size: '100', _fetch_banner: '1', _fetch_share: '1', _fetch_total: '1', _sort: 'file_type:asc,updated_at:desc' });
    const d = await apiJson(`${API}/share/sharepage/detail?${q}`, { headers: { 'User-Agent': UA.browser } });
    const arr = d.data?.data?.list || [];
    for (const x of arr) {
      if (x.dir) { await walk(x.fid, rel ? rel + '/' + x.file_name : x.file_name, depth + 1); if (found) break; }
      else if (x.file_name === '解压码.png' || /\.(png|jpe?g|webp)$/i.test(x.file_name || '')) { found = x; break; }
    }
    if (arr.length < 100) break;
    page++;
  }
}
await walk('0', '', 0);
if (!found) throw new Error('could not find the UC image');
const share = { platform: 'uc', pwdId: shareId, passcode, stoken, title: tok.data?.data?.title || 'UC share', shareUrl: `https://drive.uc.cn/s/${shareId}` };
const file = { id: String(found.fid), name: found.file_name, size: Number(found.size || 0), meta: { share_fid_token: found.share_fid_token || '' } };
log('UC target', { name: file.name, size: file.size, fid: file.id });

if (!(await helperPing())) throw new Error('installed helper is not running');
const beforeTasks = new Set((await helperStatus()).map((t) => t.id));
const downloadsDir = path.join(process.env.USERPROFILE || '', 'Downloads');
fs.mkdirSync(downloadsDir, { recursive: true });
const beforeFiles = new Set(fs.readdirSync(downloadsDir).filter((n) => n.includes('解压码')));

let browser = null;
let ws = null;
const pending = new Map();
let seq = 0;
try {
  browser = spawn(CHROME, [
    `--user-data-dir=${profileDir}`,
    `--load-extension=${extDir}`,
    `--remote-debugging-port=${CDP_PORT}`,
    '--remote-allow-origins=*',
    '--disable-features=DisableLoadExtensionCommandLineSwitch',
    '--no-first-run', '--no-default-browser-check', '--disable-sync',
    '--disable-background-networking', '--disable-component-update',
    '--window-size=900,700',
  ], { stdio: 'ignore' });
  log('browser', browser.pid);
  let target = null;
  for (let i = 0; i < 80; i++) {
    try { const list = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`).then((r) => r.json()); target = list.find((t) => t.type === 'page'); if (target) break; } catch { /* wait */ }
    await sleep(500);
  }
  if (!target) throw new Error('no page target');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id); pending.delete(msg.id); clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(JSON.stringify(msg.error))); else p.resolve(msg.result);
    }
  };
  const send = (method, params = {}, timeoutMs = 20000) => new Promise((resolve, reject) => {
    const id = ++seq; const timer = setTimeout(() => { pending.delete(id); reject(new Error('CDP timeout ' + method)); }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evalPage = async (expression, timeoutMs = 90000) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, timeoutMs);
    if (r.exceptionDetails) throw new Error('eval exception ' + JSON.stringify(r.exceptionDetails).slice(0, 500));
    return r.result?.value;
  };
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Page.navigate', { url: `chrome-extension://${EXT_ID}/popup.html` });
  await sleep(2000);

  const helperResult = JSON.parse(await evalPage(`(async () => {
    const share = ${JSON.stringify(share)}; const file = ${JSON.stringify(file)};
    const res = await chrome.runtime.sendMessage({ type: 'startDownload', platform: 'uc', share, file, mode: 'helper', context: {} });
    return JSON.stringify(res);
  })()`));
  log('helper start result', helperResult);
  if (!helperResult.ok) throw new Error('helper start failed: ' + helperResult.error);
  let task = null;
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    task = (await helperStatus()).find((t) => !beforeTasks.has(t.id));
    if (task && ['done', 'error', 'canceled'].includes(task.state)) break;
  }
  log('helper task', task && { state: task.state, downloaded: task.downloaded, total: task.total, error: task.error, path: task.path });
  if (!task || task.state !== 'done') throw new Error('helper download failed');
  const helperHead = fs.readFileSync(task.path).subarray(0, 4).toString('hex');
  log('helper file', task.path, fs.statSync(task.path).size, helperHead);
  if (fs.statSync(task.path).size !== file.size || helperHead !== '89504e47') throw new Error('helper file content mismatch');

  const browserResult = JSON.parse(await evalPage(`(async () => {
    const share = ${JSON.stringify(share)}; const file = ${JSON.stringify(file)};
    const res = await chrome.runtime.sendMessage({ type: 'startDownload', platform: 'uc', share, file, mode: 'browser', context: {} });
    return JSON.stringify(res);
  })()`));
  log('browser start result', browserResult);
  if (!browserResult.ok) throw new Error('browser start failed: ' + browserResult.error);
  let dl = null;
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    dl = JSON.parse(await evalPage(`chrome.downloads.search({ id: ${Number(browserResult.downloadId)} }).then(x => JSON.stringify(x[0] || null))`));
    if (dl && (dl.state === 'complete' || dl.state === 'interrupted')) break;
  }
  log('browser download', dl && { state: dl.state, error: dl.error, filename: dl.filename, bytes: dl.bytesReceived, total: dl.totalBytes });
  if (!dl || dl.state !== 'complete') throw new Error('browser download failed');
  const browserHead = fs.readFileSync(dl.filename).subarray(0, 4).toString('hex');
  log('browser file', dl.filename, fs.statSync(dl.filename).size, browserHead);
  if (fs.statSync(dl.filename).size !== file.size || browserHead !== '89504e47') throw new Error('browser file content mismatch');
  log('TEST OK');
} catch (err) {
  log('TEST ERROR', err?.stack || err?.message || err);
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  if (browser) { try { spawnSync('taskkill', ['/PID', String(browser.pid), '/T', '/F'], { stdio: 'ignore', timeout: 10000 }); } catch { /* ignore */ } }
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch { /* ignore */ }
}
process.exit(0);
