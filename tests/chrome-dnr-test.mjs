// Minimal Chrome MV3 harness: verify fetch UA override and DNR headers on chrome.downloads.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const extDir = path.join(here, 'test-ext');
const profileDir = path.join(here, 'chrome-profile-dnr');
const logFile = path.join(here, 'server-log.jsonl');
const CHROME = process.env.BROWSER_EXE || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 18080;
const CDP_PORT = 9333;
const EXT_ID = fs.readFileSync(path.join(here, '..', 'extension-id.txt'), 'utf8').trim();
const SIZE = 1024 * 1024;

fs.rmSync(profileDir, { recursive: true, force: true });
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
      'Content-Disposition': 'attachment; filename="danr-test.bin"',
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
await new Promise(r => server.listen(PORT, '127.0.0.1', r));
console.log('mock server up on', PORT);

const chrome = spawn(CHROME, [
  `--user-data-dir=${profileDir}`,
  `--load-extension=${extDir}`,
  `--remote-debugging-port=${CDP_PORT}`,
  '--remote-allow-origins=*',
  '--disable-features=DisableLoadExtensionCommandLineSwitch',
  '--no-first-run', '--no-default-browser-check', '--disable-sync',
  '--disable-background-networking', '--disable-component-update',
  '--window-size=900,700',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function getJSON(url) { const r = await fetch(url); return r.json(); }
async function waitForTarget() {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    try {
      const list = await getJSON(`http://127.0.0.1:${CDP_PORT}/json/list`);
      const sw = list.find(t => t.type === 'service_worker' && t.url.includes(EXT_ID) && /\/background\.js/.test(t.url));
      if (sw) return { target: sw, all: list };
      const page = list.find(t => t.type === 'page');
      if (page) return { target: page, all: list, fallback: true };
    } catch {}
    await sleep(500);
  }
  throw new Error('no debug target within 30s');
}
const { target, all } = await waitForTarget();
console.log('targets', all.map(t => `${t.type} ${t.url}`).join('\n'));
console.log('target type', target.type, target.url);

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
let nextId = 0;
const pending = new Map();
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id); pending.delete(msg.id);
    if (msg.error) reject(new Error(JSON.stringify(msg.error))); else resolve(msg.result);
    return;
  }
  if (msg.method === 'Runtime.exceptionThrown') console.log('PAGE EXCEPTION', JSON.stringify(msg.params).slice(0, 1200));
  if (msg.method === 'Runtime.consoleAPICalled') console.log('PAGE CONSOLE', msg.params.type, msg.params.args?.map(a => a.value ?? a.description).join(' '));
  if (msg.method === 'Log.entryAdded') console.log('PAGE LOG', msg.params.entry.level, msg.params.entry.text);
};
function send(method, params = {}) {
  const id = ++nextId;
  return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
}
await send('Runtime.enable');
await send('Log.enable');
const ident = await send('Runtime.evaluate', { expression: 'JSON.stringify({name: chrome.runtime?.getManifest?.().name, id: chrome.runtime?.id, runTest: typeof runTest, globalRunTest: typeof globalThis.__runTest})', returnByValue: true });
console.log('target identity', ident.result?.value);
let result;
if (target.type !== 'service_worker') {
  await send('Page.enable');
  console.log('navigating page to extension test page using ID', EXT_ID);
  const nav = await send('Page.navigate', { url: `chrome-extension://${EXT_ID}/test.html` });
  console.log('navigate result', JSON.stringify(nav));
  await sleep(1500);
  const href = await send('Runtime.evaluate', { expression: 'location.href + " | " + document.title', returnByValue: true });
  console.log('page location', href.result?.value);
  for (let i = 0; i < 30; i++) {
    const check = await send('Runtime.evaluate', { expression: 'typeof globalThis.__runTest', returnByValue: true });
    console.log('page check', check.result?.value);
    if (check.result?.value === 'function') break;
    await sleep(500);
  }
}
result = await send('Runtime.evaluate', { expression: 'globalThis.__runTest ? __runTest() : "no __runTest in this context"', awaitPromise: true, returnByValue: true });
console.log('RESULT', JSON.stringify(result, null, 2));
// If we are on the extension page, the page itself imports background test? handled there.
await sleep(1500);
try { await send('Browser.close'); } catch {}
await sleep(1000);
try { spawnSync('taskkill', ['/PID', String(chrome.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
server.close();
logStream.end();
await sleep(300);
console.log('--- server log entries ---');
const lines = fs.readFileSync(logFile, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(l => JSON.parse(l));
for (const l of lines) console.log(l.method, l.url, JSON.stringify({ ua: l.headers['user-agent'], x_test: l.headers['x-test'], x_test_dnr: l.headers['x-test-dnr'], referer: l.headers['referer'], range: l.headers['range'] }));
process.exit(0);
