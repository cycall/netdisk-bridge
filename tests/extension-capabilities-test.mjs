// Capability probe: extension fetch UA override, DNR on fetch, DNR on download, DNR on tab navigation.
// Run with Edge (Edge 159 still allows --load-extension).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const extDir = path.join(here, 'test-ext');
const profileDir = path.join(here, `profile-cap-${Date.now()}`);
const logFile = path.join(here, 'server-log.jsonl');
const progressFile = path.join(here, 'capabilities-progress.log');
const CHROME = process.env.BROWSER_EXE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 18080;
const CDP_PORT = 9334;
const SIZE = 1024 * 1024;
const EXT_ID = fs.readFileSync(path.join(here, '..', 'extension-id.txt'), 'utf8').trim();

fs.writeFileSync(progressFile, '');
function log(...args) { const s = args.map(a => typeof a === 'string' ? a : JSON.stringify(a)).join(' '); console.log(s); fs.appendFileSync(progressFile, s + '\n'); }

fs.rmSync(logFile, { force: true });
const logStream = fs.createWriteStream(logFile, { flags: 'a' });
const payload = Buffer.alloc(SIZE);
for (let i = 0; i < SIZE; i++) payload[i] = i & 0xff;

const server = http.createServer((req, res) => {
  logStream.write(JSON.stringify({ time: Date.now(), method: req.method, url: req.url, headers: req.headers }) + '\n');
  if (req.url.startsWith('/headers')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(req.headers));
    return;
  }
  if (req.url.startsWith('/file.bin') || req.url.startsWith('/file2.bin')) {
    let start = 0, end = SIZE - 1, status = 200;
    const range = req.headers.range;
    if (range) {
      const m = /bytes=(\d+)-(\d*)/.exec(range);
      if (m) { start = Number(m[1]); end = m[2] ? Number(m[2]) : SIZE - 1; status = 206; }
    }
    const headers = {
      'Content-Type': 'application/octet-stream',
      'Content-Length': end - start + 1,
      'Content-Disposition': 'attachment; filename="download.bin"',
      'Accept-Ranges': 'bytes',
    };
    if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${SIZE}`;
    res.writeHead(status, headers);
    res.end(payload.subarray(start, end + 1));
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('ok');
});
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(PORT, '127.0.0.1', resolve); });
log('server up', PORT);

let chromeProcess = null;
let ws = null;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function getJSON(url) { const r = await fetch(url, { signal: AbortSignal.timeout(3000) }); return r.json(); }
async function cleanup() {
  try { ws?.close(); } catch {}
  if (chromeProcess) {
    try { spawnSync('taskkill', ['/PID', String(chromeProcess.pid), '/T', '/F'], { stdio: 'ignore', timeout: 10000 }); } catch {}
  }
  await new Promise(r => server.close(r));
  try { logStream.end(); } catch {}
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
}

try {
  chromeProcess = spawn(CHROME, [
    `--user-data-dir=${profileDir}`,
    `--load-extension=${extDir}`,
    `--remote-debugging-port=${CDP_PORT}`,
    '--remote-allow-origins=*',
    '--disable-features=DisableLoadExtensionCommandLineSwitch',
    '--no-first-run', '--no-default-browser-check', '--disable-sync',
    '--disable-background-networking', '--disable-component-update',
    '--window-size=900,700',
  ], { stdio: 'ignore' });
  log('browser pid', chromeProcess.pid);

  let target = null;
  for (let i = 0; i < 60; i++) {
    try {
      const list = await getJSON(`http://127.0.0.1:${CDP_PORT}/json/list`);
      target = list.find(t => t.type === 'page');
      if (target) break;
      if (i === 5) log('targets so far', list.map(t => t.type + ' ' + t.url));
    } catch (e) { if (i === 5) log('cdp not ready', e.message); }
    await sleep(500);
  }
  if (!target) throw new Error('no page target');
  log('page target', target.url);
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let nextId = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject, timer } = pending.get(msg.id); pending.delete(msg.id); clearTimeout(timer);
      if (msg.error) reject(new Error(JSON.stringify(msg.error))); else resolve(msg.result);
      return;
    }
    if (msg.method === 'Runtime.exceptionThrown') log('PAGE EXCEPTION', JSON.stringify(msg.params).slice(0, 800));
    if (msg.method === 'Runtime.consoleAPICalled') log('PAGE CONSOLE', msg.params.type, msg.params.args?.map(a => a.value ?? a.description).join(' '));
    if (msg.method === 'Log.entryAdded') log('PAGE LOG', msg.params.entry.level, msg.params.entry.text);
  };
  function send(method, params = {}, timeoutMs = 20000) {
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(id); reject(new Error('CDP timeout ' + method)); }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  const nav = await send('Page.navigate', { url: `chrome-extension://${EXT_ID}/test.html` });
  log('navigate', nav);
  let ready = false;
  for (let i = 0; i < 40; i++) {
    const r = await send('Runtime.evaluate', { expression: 'JSON.stringify({href: location.href, run: typeof globalThis.__runTest, err: globalThis.__importError || "", title: document.title})', returnByValue: true });
    log('page state', r.result?.value);
    const state = JSON.parse(r.result?.value || '{}');
    if (state.run === 'function') { ready = true; break; }
    if (state.err) break;
    await sleep(500);
  }
  if (!ready) throw new Error('test page did not become ready');
  const result = await send('Runtime.evaluate', { expression: 'globalThis.__runTest()', awaitPromise: true, returnByValue: true }, 60000);
  log('RESULT', JSON.stringify(result.result?.value, null, 2));
  await sleep(2500);
} catch (e) {
  log('TEST ERROR', e.stack || e.message);
} finally {
  await cleanup();
}
log('--- server requests ---');
try {
  for (const line of fs.readFileSync(logFile, 'utf8').trim().split(/\r?\n/).filter(Boolean)) {
    const l = JSON.parse(line);
    log(l.method, l.url, 'ua=' + l.headers['user-agent'], 'x-test=' + l.headers['x-test'], 'dnr=' + l.headers['x-test-dnr'], 'ref=' + l.headers['referer'], 'cookie=' + l.headers['cookie']);
  }
} catch (e) { log('no log', e.message); }
process.exit(0);
