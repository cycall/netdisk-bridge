// Validate the Baidu OAuth tab flow without a real login:
// open the share, click a download, observe the authorization tab, then simulate the
// login_success redirect with a fake token and verify the extension stores it.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const extDir = process.env.EXT_DIR || path.join(here, '..', 'extension');
const profileDir = path.join(here, `profile-baidu-oauth-${Date.now()}`);
const progressFile = path.join(here, 'baidu-oauth-progress.log');
const CHROME = process.env.BROWSER_EXE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const CDP_PORT = 9347;
const EXT_ID = fs.readFileSync(path.join(here, '..', 'extension-id.txt'), 'utf8').trim();
const SHARE_URL = 'https://pan.baidu.com/s/11oYG1YDRJQLDAaEh7Cjunw?pwd=u5cv';
const FAKE_TOKEN = 'FAKE_TEST_TOKEN_NDB';

fs.writeFileSync(progressFile, '');
function log(...args) {
  const s = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
  console.log(s);
  try { fs.appendFileSync(progressFile, s + '\n'); } catch { /* ignore */ }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function getList() {
  const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`, { signal: AbortSignal.timeout(3000) });
  return r.json();
}
function makeSocket(wsUrl, pending, seqRef) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    ws.onopen = () => resolve(ws);
    ws.onerror = () => reject(new Error('ws error'));
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.error) p.reject(new Error(JSON.stringify(msg.error))); else p.resolve(msg.result);
      }
    };
  });
}
function makeSend(ws, pending, seqRef) {
  return (method, params = {}, timeoutMs = 20000) => new Promise((resolve, reject) => {
    const id = ++seqRef.n;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('CDP timeout ' + method)); }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
let browser = null;
let pageWs = null;
let swWs = null;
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
      const list = await getList();
      pageTarget = list.find((t) => t.type === 'page');
      if (pageTarget) break;
    } catch { /* wait */ }
    await sleep(500);
  }
  if (!pageTarget) throw new Error('no page target');
  const pageSeq = { n: 0 };
  const pagePending = new Map();
  pageWs = await makeSocket(pageTarget.webSocketDebuggerUrl, pagePending, pageSeq);
  const pageSend = makeSend(pageWs, pagePending, pageSeq);
  await pageSend('Page.enable');
  await pageSend('Runtime.enable');
  pageSend('Page.navigate', { url: SHARE_URL });
  log('navigating');

  const evalPage = async (expr) => {
    const r = await pageSend('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('eval exception: ' + JSON.stringify(r.exceptionDetails).slice(0, 400));
    return r.result?.value;
  };
  const panelState = () => evalPage(`(() => {
    const root = document.getElementById('netdisk-bridge-root'); const sr = root && root.shadowRoot;
    if (!sr) return JSON.stringify({ root: false });
    const files = [...sr.querySelectorAll('.ndb-file')];
    return JSON.stringify({ files: files.length, names: files.slice(0,2).map(r=>r.querySelector('.ndb-file-name')?.innerText?.trim()||''), err: sr.querySelector('.ndb-error-box')?.innerText?.trim()||'', notice: sr.querySelector('#ndb-notice')?.innerText?.trim()||'', loading: Boolean(sr.querySelector('.ndb-spinner')), title: sr.querySelector('.ndb-title')?.innerText?.trim()||'', fab: Boolean(sr.querySelector('.ndb-fab')) });
  })()`);

  let filesReady = false;
  for (let i = 0; i < 90; i++) {
    await sleep(1000);
    const s = JSON.parse(await panelState());
    if (i % 5 === 0) log('panel', s);
    if (s.files > 0) { filesReady = true; break; }
    if (!s.files && s.fab && !s.loading) {
      // After the Baidu page reloads, click the floating button.
      await evalPage(`(() => { const r=document.getElementById('netdisk-bridge-root'); r?.shadowRoot?.querySelector('.ndb-fab')?.click(); return true; })()`);
    }
  }
  if (!filesReady) throw new Error('Baidu file list did not appear');

  const contextSummary = await evalPage(`(async () => {
    const payload = await new Promise((resolve) => {
      const listener = (event) => {
        if (event.data?.source === 'netdisk-bridge' && event.data?.type === 'context-response' && event.data?.id === 991) {
          window.removeEventListener('message', listener);
          resolve(event.data.payload);
        }
      };
      window.addEventListener('message', listener);
      window.postMessage({ source: 'netdisk-bridge', type: 'request-context', platform: 'baidu', id: 991 }, '*');
      setTimeout(() => resolve(null), 1500);
    });
    if (!payload) return JSON.stringify({ error: 'no context' });
    const desc = {};
    for (const k of ['shareid', 'share_uk', 'bdstoken', 'uk', 'loginstate', 'sekey', 'currentSekey', 'jsToken']) {
      const v = payload[k];
      desc[k] = v === undefined ? 'undefined' : v === null ? 'null' : (typeof v === 'object' ? 'object' : typeof v + ':' + String(v).length);
    }
    desc.fileCount = Array.isArray(payload.file_list) ? payload.file_list.length : 'not-array';
    return JSON.stringify(desc);
  })()`);
  log('page context', contextSummary);

  await evalPage(`(() => { const sr=document.getElementById('netdisk-bridge-root').shadowRoot; sr.querySelector('.ndb-file [data-action="dl-browser"]')?.click(); return true; })()`);
  log('clicked browser download');

  let oauthTarget = null;
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    const list = await getList();
    oauthTarget = list.find((t) => t.type === 'page' && t.url && !t.url.includes('pan.baidu.com') && (t.url.includes('openapi.baidu.com') || t.url.includes('passport.baidu.com') || t.url.includes('baidu.com')));
    if (oauthTarget) break;
  }
  if (!oauthTarget) throw new Error('OAuth tab not found');
  log('OAuth tab', { url: oauthTarget.url, title: oauthTarget.title });
  await sleep(1500);
  const fresh = await getList();
  const oauthFresh = fresh.find((t) => t.id === oauthTarget.id) || oauthTarget;
  log('OAuth tab after redirect', { url: oauthFresh.url, title: oauthFresh.title });

  // Attach to the OAuth tab and simulate the redirect back with a fake token.
  const oauthSeq = { n: 0 };
  const oauthPending = new Map();
  const oauthWs = await makeSocket(oauthFresh.webSocketDebuggerUrl, oauthPending, oauthSeq);
  const oauthSend = makeSend(oauthWs, oauthPending, oauthSeq);
  await oauthSend('Page.enable');
  await oauthSend('Page.navigate', { url: `https://openapi.baidu.com/oauth/2.0/login_success#expires_in=3600&access_token=${FAKE_TOKEN}` });
  log('simulated OAuth success');

  // Wait for our service worker to pick up the token and close the OAuth tab.
  let storedToken = '';
  let swSend = null;
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    const list = await getList();
    const swTarget = list.find((t) => t.type === 'service_worker' && t.url.includes(EXT_ID));
    if (!swTarget) continue;
    if (!swWs) {
      const seq = { n: 0 };
      const pending = new Map();
      swWs = await makeSocket(swTarget.webSocketDebuggerUrl, pending, seq);
      swSend = makeSend(swWs, pending, seq);
      await swSend('Runtime.enable');
    }
    const r = await swSend('Runtime.evaluate', { expression: "chrome.storage.local.get('baiduOAuthToken').then(x => x.baiduOAuthToken || '')", awaitPromise: true, returnByValue: true });
    storedToken = r.result?.value || '';
    if (storedToken) break;
  }
  const after = await getList();
  const oauthStillOpen = after.some((t) => t.id === oauthTarget.id);
  log('stored token', storedToken, 'oauthTabStillOpen', oauthStillOpen);
  const panel = JSON.parse(await panelState());
  log('panel after OAuth', panel);
  if (storedToken !== FAKE_TOKEN) throw new Error('OAuth token was not captured');

  // Let the background continue past OAuth and observe the final browser download.
  let dl = null;
  for (let i = 0; i < 120; i++) {
    await sleep(500);
    if (!swSend) break;
    const r = await swSend('Runtime.evaluate', {
      expression: "chrome.downloads.search({orderBy:['-startTime'],limit:1}).then(x => JSON.stringify(x[0] || null))",
      awaitPromise: true, returnByValue: true,
    });
    dl = JSON.parse(r.result?.value || 'null');
    if (dl && (dl.state === 'complete' || dl.state === 'interrupted')) break;
  }
  log('download', dl && { state: dl.state, error: dl.error, filename: dl.filename, bytes: dl.bytesReceived, total: dl.totalBytes });
  const finalPanel = JSON.parse(await panelState());
  log('panel final', finalPanel);
  log('TEST OK');
} catch (err) {
  log('TEST ERROR', err?.stack || err?.message || err);
} finally {
  try { pageWs?.close(); } catch { /* ignore */ }
  try { swWs?.close(); } catch { /* ignore */ }
  if (browser) { try { spawnSync('taskkill', ['/PID', String(browser.pid), '/T', '/F'], { stdio: 'ignore', timeout: 10000 }); } catch { /* ignore */ } }
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch { /* ignore */ }
}
process.exit(0);
