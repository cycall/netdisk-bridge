// Test the native helper against a local server: multi-connection, headers, cookie, hash integrity.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const helperScript = path.join(here, '..', 'helper', 'helper.mjs');
const saveDir = path.join(os.tmpdir(), `ndb-helper-test-${Date.now()}`);
fs.rmSync(saveDir, { recursive: true, force: true });
fs.mkdirSync(saveDir, { recursive: true });
const TOKEN = process.env.NDB_HELPER_TOKEN || fs.readFileSync(path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'NetdiskBridge', 'token.txt'), 'utf8').trim();
const BASE = 'http://127.0.0.1:17568';
const PORT = 18081;
const SIZE = 20 * 1024 * 1024;
const data = Buffer.alloc(SIZE);
for (let i = 0; i < SIZE; i++) data[i] = (i * 31 + 7) & 0xff;
const expected = crypto.createHash('sha256').update(data).digest('hex');
const requests = [];
let abortedOnce = false;

const server = http.createServer((req, res) => {
  if (req.url.startsWith('/ping')) { res.writeHead(200); res.end('ok'); return; }
  const ua = req.headers['user-agent'] || '';
  const referer = req.headers.referer || '';
  const cookie = req.headers.cookie || '';
  requests.push({ url: req.url, range: req.headers.range || '', ua, referer, cookie });
  if (!ua.includes('TestHelperUA') || referer !== 'https://example.test/' || !cookie.includes('sid=abc')) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('forbidden headers');
    return;
  }
  let start = 0, end = SIZE - 1, status = 200;
  if (req.url.startsWith('/range.bin') && req.headers.range) {
    const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range);
    if (m) { start = Number(m[1]); end = m[2] ? Number(m[2]) : SIZE - 1; status = 206; }
  }
  const headers = {
    'Content-Type': 'application/octet-stream',
    'Content-Length': end - start + 1,
    'Accept-Ranges': 'bytes',
    'Content-Disposition': 'attachment; filename="large-test.bin"',
  };
  if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${SIZE}`;
  res.on('error', () => {});
  // Force one mid-stream connection abort to exercise the helper's retry logic.
  if (req.url.startsWith('/range.bin') && req.headers.range && !abortedOnce && !/^bytes=0-0$/.test(req.headers.range)) {
    abortedOnce = true;
    res.writeHead(status, headers);
    const partial = data.subarray(start, Math.min(end + 1, start + 65536));
    res.write(partial, () => { try { res.destroy(); } catch { /* ignore */ } });
    return;
  }
  res.writeHead(status, headers);
  res.end(data.subarray(start, end + 1));
});

await new Promise((resolve, reject) => { server.once('error', reject); server.listen(PORT, '127.0.0.1', resolve); });
console.log('test server up');

async function ping() { try { const r = await fetch(`${BASE}/ping`, { signal: AbortSignal.timeout(800) }); return r.ok; } catch { return false; } }
let helper = null;
if (!(await ping())) {
  helper = spawn(process.execPath, [helperScript], { stdio: 'ignore', windowsHide: true });
  for (let i = 0; i < 40; i++) { await new Promise(r => setTimeout(r, 200)); if (await ping()) break; }
}
console.log('helper ping', await ping());

async function run(name, url, connections, filename) {
  const startRes = await fetch(`${BASE}/download`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': TOKEN },
    body: JSON.stringify({
      url, filename, saveDir, connections,
      headers: { 'User-Agent': 'TestHelperUA/1.0', Referer: 'https://example.test/', Cookie: 'sid=abc; theme=dark' },
    }),
  });
  const startJson = await startRes.json();
  console.log(name, 'start', startJson);
  let task = null;
  for (let i = 0; i < 300; i++) {
    await new Promise(r => setTimeout(r, 300));
    const status = await (await fetch(`${BASE}/status`, { headers: { 'X-Bridge-Token': TOKEN } })).json();
    task = status.tasks.find(t => t.id === startJson.id);
    if (task && ['done', 'error', 'canceled'].includes(task.state)) break;
  }
  console.log(name, 'final', { state: task?.state, downloaded: task?.downloaded, total: task?.total, speedMB: task ? (task.speedBps / 1048576).toFixed(2) : 0, error: task?.error });
  if (task?.state === 'done') {
    const sha = crypto.createHash('sha256').update(fs.readFileSync(task.path)).digest('hex');
    console.log(name, 'file', task.path, 'size', fs.statSync(task.path).size, 'hashOK', sha === expected);
  }
  return task;
}

const multi = await run('multi', `http://127.0.0.1:${PORT}/range.bin`, 8, '多线程 测试 (1).bin');
const single = await run('single', `http://127.0.0.1:${PORT}/norange.bin`, 8, '单线程.bin');
console.log('requests count', requests.length);
console.log('range requests', requests.filter(r => r.url.startsWith('/range.bin')).map(r => r.range).slice(0, 20));
console.log('headers seen', requests.slice(0, 3).map(r => ({ ua: r.ua, referer: r.referer, cookie: r.cookie })));
console.log('multi hash', multi?.state, single?.state);
server.close();
fs.rmSync(saveDir, { recursive: true, force: true });
if (helper) {
  spawnSync('taskkill', ['/PID', String(helper.pid), '/T', '/F'], { stdio: 'ignore' });
  console.log('helper killed');
}
process.exit(0);
