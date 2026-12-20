// End-to-end: resolve a public UC share (guest), get a direct URL, download with the local helper.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const helperExe = path.join(here, '..', 'helper', 'NetdiskBridgeHelper.exe');
const saveDir = path.join(here, 'downloads');
fs.mkdirSync(saveDir, { recursive: true });
const TOKEN = process.env.NDB_HELPER_TOKEN || fs.readFileSync(path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'NetdiskBridge', 'token.txt'), 'utf8').trim();
const BASE = 'http://127.0.0.1:17568';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';
const CLIENT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) uc-cloud-drive/1.8.8 Chrome/100.0.4896.160 Electron/18.3.5.16-b62cf9c50d Safari/537.36 Channel/ucpan_other_ch';
const API = 'https://pc-api.uc.cn/1/clouddrive';
const P = new URLSearchParams({ pr: 'UCBrowser', fr: 'pc' });
const shareUrl = 'https://drive.uc.cn/s/674a72620b854?pwd=9hPP';
const pwdId = '674a72620b854';
const passcode = '9hPP';

const hdr = (extra = {}) => ({
  'User-Agent': UA, Accept: 'application/json, text/plain, */*',
  Origin: 'https://drive.uc.cn', Referer: 'https://drive.uc.cn/', ...extra,
});
async function j(url, opts = {}) {
  const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(20000) });
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t.slice(0, 300); }
  return { status: r.status, data: d };
}
const tok = await j(`${API}/share/sharepage/token?${P}`, {
  method: 'POST', headers: hdr({ 'Content-Type': 'application/json' }),
  body: JSON.stringify({ pwd_id: pwdId, passcode }),
});
const stoken = tok.data?.data?.stoken;
if (!stoken) { console.error('no stoken', tok); process.exit(1); }
const files = [];
async function walk(fid, rel, depth) {
  if (depth > 5 || files.length > 500) return;
  let page = 1;
  while (true) {
    const q = new URLSearchParams({
      ...Object.fromEntries(P), pwd_id: pwdId, stoken, pdir_fid: fid, force: '0',
      _page: String(page), _size: '100', _fetch_banner: '1', _fetch_share: '1', _fetch_total: '1',
      _sort: 'file_type:asc,updated_at:desc',
    });
    const d = await j(`${API}/share/sharepage/detail?${q}`, { headers: hdr() });
    const arr = d.data?.data?.list || [];
    for (const x of arr) {
      if (x.dir) await walk(x.fid, rel ? `${rel}/${x.file_name}` : x.file_name, depth + 1);
      else files.push({ fid: x.fid, name: x.file_name, size: Number(x.size || 0), token: x.share_fid_token || '', rel });
    }
    if (arr.length < 100) break;
    page++;
  }
}
await walk('0', '', 0);
console.log('files found', files.length);
console.log(files.sort((a, b) => b.size - a.size).slice(0, 5).map(f => ({ name: f.name, size: f.size, rel: f.rel })));
const file = files.filter(f => f.size > 0).sort((a, b) => b.size - a.size)[0];
if (!file) { console.error('no files'); process.exit(1); }

const dl = await j(`${API}/file/download?${P}`, {
  method: 'POST', headers: hdr({ 'Content-Type': 'application/json' }),
  body: JSON.stringify({ fids: [file.fid], pwd_id: pwdId, stoken, fids_token: [file.token] }),
});
const url = dl.data?.data?.[0]?.download_url;
console.log('download url host', url && new URL(url).host, 'resp', JSON.stringify(dl.data).slice(0, 200));
if (!url) process.exit(1);

// Ensure helper is running.
async function ping() { try { const r = await fetch(BASE + '/ping', { signal: AbortSignal.timeout(1000) }); return r.ok; } catch { return false; } }
let spawned = null;
if (!await ping()) {
  spawned = spawn(helperExe, [], { stdio: 'ignore', windowsHide: true });
  for (let i = 0; i < 30; i++) { await new Promise(r => setTimeout(r, 200)); if (await ping()) break; }
}
console.log('helper ping', await ping());
const start = await fetch(BASE + '/download', {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': TOKEN },
  body: JSON.stringify({
    url, filename: file.name, saveDir, connections: 16,
    headers: {
      'User-Agent': CLIENT_UA, Referer: 'https://drive.uc.cn/', Origin: 'https://drive.uc.cn',
    },
  }),
});
const startJson = await start.json();
console.log('start', startJson);
if (!startJson.ok) process.exit(1);
let task;
for (let i = 0; i < 240; i++) {
  await new Promise(r => setTimeout(r, 500));
  const s = await (await fetch(BASE + '/status', { headers: { 'X-Bridge-Token': TOKEN } })).json();
  task = s.tasks.find(t => t.id === startJson.id);
  if (i % 4 === 0) console.log('progress', task && { state: task.state, downloaded: task.downloaded, total: task.total, speedMB: (task.speedBps / 1048576).toFixed(2), error: task.error });
  if (task && ['done', 'error', 'canceled'].includes(task.state)) break;
}
console.log('final', task);
if (task?.state === 'done') {
  const st = fs.statSync(task.path);
  console.log('file', task.path, 'size', st.size, 'expected', file.size);
  const hash = crypto.createHash('sha256').update(fs.readFileSync(task.path)).digest('hex');
  console.log('sha256', hash);
}
if (spawned) {
  // Leave helper running for follow-up tests? Kill this test-spawned instance.
  spawnSync('taskkill', ['/PID', String(spawned.pid), '/T', '/F'], { stdio: 'ignore' });
}
