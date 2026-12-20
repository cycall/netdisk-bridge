// NetdiskBridge local helper (Node.js).
// Loopback-only HTTP service for multi-connection downloads with custom headers.
// The extension talks to it at http://127.0.0.1:17568 with X-Bridge-Token.

import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PORT = 17568;
const VERSION = '0.1.3';
const MIN_CHUNK = 1024 * 1024;
const EXTENSION_ID = 'ddiblhielombcgiddopobkbhnepnekmj';
const EXTENSION_ORIGIN = `chrome-extension://${EXTENSION_ID}`;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'NetdiskBridge');
const LOG_FILE = path.join(APP_DIR, 'helper.log');
const DIAG_FILE = path.join(APP_DIR, 'diag.log');
const TOKEN_FILE = path.join(APP_DIR, 'token.txt');

fs.mkdirSync(APP_DIR, { recursive: true });

function loadHelperToken() {
  const fromEnv = String(process.env.NDB_HELPER_TOKEN || '').trim();
  if (fromEnv) return fromEnv;
  try {
    const current = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
    if (current) return current;
  } catch {
    // Generate one below.
  }
  const generated = crypto.randomBytes(32).toString('hex');
  try { fs.writeFileSync(TOKEN_FILE, generated, { mode: 0o600 }); } catch { /* ignore */ }
  return generated;
}

const TOKEN = loadHelperToken();
const tasks = new Map();
const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 256, maxFreeSockets: 64 });
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 256, maxFreeSockets: 64 });

function log(message) {
  try {
    fs.appendFileSync(LOG_FILE, `${new Date().toISOString()} ${message}\n`);
  } catch {
    // Logging must never break downloads.
  }
}

function sendJson(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload));
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Connection': 'close',
    'Access-Control-Allow-Headers': 'Content-Type, X-Bridge-Token',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Cache-Control': 'no-store',
  };
  if (res.ndbCorsOrigin) {
    headers['Access-Control-Allow-Origin'] = res.ndbCorsOrigin;
    headers['Vary'] = 'Origin';
  }
  if (res.ndbAllowPrivateNetwork) headers['Access-Control-Allow-Private-Network'] = 'true';
  res.writeHead(status, headers);
  res.end(body);
}

function tokenMatches(supplied) {
  const left = Buffer.from(String(supplied || ''), 'utf8');
  const right = Buffer.from(TOKEN, 'utf8');
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sanitizeFilename(name) {
  let out = String(name || 'download.bin').replace(/[\\/:*?"<>|]/g, '_').replace(/[\x00-\x1f]/g, '_').trim().replace(/[. ]+$/g, '');
  if (!out) out = 'download.bin';
  if (out.length > 180) {
    const dot = out.lastIndexOf('.');
    const ext = dot > 0 && out.length - dot <= 16 ? out.slice(dot) : '';
    out = out.slice(0, 180 - ext.length) + ext;
  }
  const stem = path.parse(out).name;
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(stem)) out = '_' + out;
  return out;
}

function reserveTaskPaths(dir, name) {
  const parsed = path.parse(name);
  for (let i = 0; i < 10000; i++) {
    const candidateName = i === 0 ? name : `${parsed.name} (${i})${parsed.ext}`;
    const candidate = path.join(dir, candidateName);
    const partPath = candidate + '.ndb.part';
    if (fs.existsSync(candidate) || fs.existsSync(partPath)) continue;
    let fd;
    try {
      fd = fs.openSync(partPath, 'wx');
    } catch (err) {
      if (err?.code === 'EEXIST') continue;
      throw err;
    }
    fs.closeSync(fd);
    return { finalPath: candidate, partPath, filename: candidateName };
  }
  const finalPath = path.join(dir, `${crypto.randomUUID()}${parsed.ext}`);
  const partPath = finalPath + '.ndb.part';
  const fd = fs.openSync(partPath, 'wx');
  fs.closeSync(fd);
  return { finalPath, partPath, filename: path.basename(finalPath) };
}

function finalizeTaskFile(task) {
  const parsed = path.parse(task.path);
  let target = task.path;
  for (let i = 0; i < 1000; i++) {
    try {
      // A hard link fails atomically with EEXIST instead of overwriting another file.
      fs.linkSync(task.partPath, target);
      fs.unlinkSync(task.partPath);
      return target;
    } catch (err) {
      if (err?.code === 'EEXIST') {
        target = path.join(path.dirname(task.path), `${parsed.name} (${i + 1})${parsed.ext}`);
        continue;
      }
      // Hard links are unavailable on some filesystems (FAT, some network shares).
      if (fs.existsSync(target)) {
        target = path.join(path.dirname(task.path), `${parsed.name} (${i + 1})${parsed.ext}`);
        continue;
      }
      try {
        fs.renameSync(task.partPath, target);
        return target;
      } catch (renameErr) {
        if (renameErr?.code === 'EEXIST') {
          target = path.join(path.dirname(task.path), `${parsed.name} (${i + 1})${parsed.ext}`);
          continue;
        }
        throw renameErr;
      }
    }
  }
  throw new Error('无法为下载文件找到可用文件名');
}

function getChromeDownloadDir() {
  try {
    const pref = path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'User Data', 'Default', 'Preferences');
    if (fs.existsSync(pref)) {
      const json = JSON.parse(fs.readFileSync(pref, 'utf8'));
      const dir = json?.download?.default_directory;
      if (typeof dir === 'string' && dir && path.isAbsolute(dir) && fs.existsSync(dir)) return dir;
    }
  } catch {
    // Fall back to the standard Downloads folder.
  }
  return null;
}

function getDownloadsFolder() {
  const fallback = path.join(os.homedir(), 'Downloads');
  try {
    if (!fs.existsSync(fallback)) fs.mkdirSync(fallback, { recursive: true });
  } catch {
    // Ignore.
  }
  return fallback;
}

function loggableUrl(url) {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}${u.pathname}`;
  } catch {
    return '[invalid url]';
  }
}

function snapshot(task) {
  // Deliberately omit task.url: signed CDN URLs should not be exposed to the UI.
  return {
    id: task.id,
    filename: task.filename,
    state: task.state,
    downloaded: task.downloaded,
    total: task.total,
    speedBps: task.speedBps,
    connections: task.connections,
    error: task.error,
    path: task.path,
    createdAt: task.createdAt,
    completedAt: task.completedAt,
  };
}

const MAX_FINISHED_TASKS = 50;
const TASK_TTL_MS = 60 * 60 * 1000;

function pruneTasks() {
  const now = Date.now();
  for (const [id, task] of tasks) {
    if (task.state === 'queued' || task.state === 'downloading') continue;
    if (!task.completedAt || now - task.completedAt > TASK_TTL_MS) tasks.delete(id);
  }
  const finished = [...tasks.entries()]
    .filter(([, task]) => task.state !== 'queued' && task.state !== 'downloading')
    .sort((a, b) => (a[1].completedAt || 0) - (b[1].completedAt || 0));
  while (finished.length > MAX_FINISHED_TASKS) {
    const entry = finished.shift();
    if (entry) tasks.delete(entry[0]);
  }
}

setInterval(pruneTasks, 10 * 60 * 1000).unref?.();

function requestHeaders(task, extra = {}) {
  const headers = {
    'Accept': '*/*',
    ...task.headers,
    'Accept-Encoding': 'identity',
    ...extra,
  };
  if (!headers['User-Agent'] && !headers['user-agent']) {
    headers['User-Agent'] = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';
  }
  for (const key of Object.keys(headers)) {
    if (headers[key] === undefined || headers[key] === null || headers[key] === '') delete headers[key];
  }
  return headers;
}

function follow(url, headers, task, hops = 0) {
  return new Promise((resolve, reject) => {
    if (hops > 10) {
      reject(new Error('重定向次数过多'));
      return;
    }
    let uri;
    try {
      uri = new URL(url);
    } catch {
      reject(new Error('无效的下载地址'));
      return;
    }
    if (uri.protocol !== 'http:' && uri.protocol !== 'https:') {
      reject(new Error('不支持的下载协议'));
      return;
    }
    const client = uri.protocol === 'https:' ? https : http;
    const req = client.request(uri, {
      method: 'GET',
      headers,
      agent: uri.protocol === 'https:' ? httpsAgent : httpAgent,
      timeout: 30000,
    }, (res) => {
      const status = res.statusCode || 0;
      const location = res.headers.location;
      if (status >= 300 && status < 400 && location) {
        res.resume();
        let nextUrl;
        try {
          nextUrl = new URL(location, uri).toString();
        } catch {
          reject(new Error('重定向地址无效'));
          return;
        }
        follow(nextUrl, headers, task, hops + 1).then(resolve, reject);
        return;
      }
      res.on('error', () => {});
      if (status !== 200 && status !== 206) {
        const chunks = [];
        let length = 0;
        res.on('data', (chunk) => {
          length += chunk.length;
          if (length <= 4096) chunks.push(chunk);
        });
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8').replace(/\s+/g, ' ').slice(0, 240);
          const err = new Error(`HTTP ${status}${text ? '：' + text : ''}`);
          err.statusCode = status;
          reject(err);
        });
        res.on('error', reject);
        return;
      }
      resolve({ res, finalUrl: uri.toString() });
    });
    task.activeRequests.add(req);
    req.on('close', () => task.activeRequests.delete(req));
    req.on('timeout', () => {
      req.destroy(new Error('请求超时'));
    });
    req.on('error', (err) => reject(err));
    req.end();
  });
}

function parseTotal(res) {
  const range = res.headers['content-range'];
  if (range) {
    const match = /bytes\s+\d+-\d+\/(\d+|\*)/i.exec(String(range));
    if (match && match[1] !== '*') return Number(match[1]);
  }
  const length = Number(res.headers['content-length']);
  return Number.isFinite(length) && length >= 0 ? length : -1;
}

async function probe(task) {
  let response = null;
  try {
    response = await follow(task.url, requestHeaders(task, { Range: 'bytes=0-0' }), task);
    const status = response.res.statusCode;
    const range = response.res.headers['content-range'];
    const total = parseTotal(response.res);
    const rangeSupport = status === 206 && /\/\d+$/i.test(String(range || ''));
    // Do not drain the probe response: a server that ignores Range would send the whole file.
    response.res.destroy();
    if (rangeSupport && total >= 0) {
      return { finalUrl: response.finalUrl, rangeSupported: true, total };
    }
    if (status === 200) {
      return { finalUrl: response.finalUrl, rangeSupported: false, total: total >= 0 ? total : 0 };
    }
    if (status === 206) {
      return { finalUrl: response.finalUrl, rangeSupported: false, total: total >= 0 ? total : 0 };
    }
    throw new Error('下载地址没有返回有效内容');
  } catch (rangeErr) {
    if (response?.res && !response.res.destroyed) response.res.destroy();
    try {
      const plain = await follow(task.url, requestHeaders(task), task);
      const total = parseTotal(plain.res);
      plain.res.destroy();
      return { finalUrl: plain.finalUrl, rangeSupported: false, total: total >= 0 ? total : 0 };
    } catch (plainErr) {
      throw new Error(`无法打开下载地址：${plainErr.message || plainErr}`);
    }
  }
}

function writeAtAsync(fd, buffer, position) {
  return new Promise((resolve, reject) => {
    let offset = 0;
    const next = () => {
      fs.write(fd, buffer, offset, buffer.length - offset, position + offset, (err, written) => {
        if (err) return reject(err);
        offset += written;
        if (offset < buffer.length) return next();
        resolve();
      });
    };
    next();
  });
}

async function downloadMulti(task, finalUrl, total, connections) {
  const chunkSize = Math.max(1, Math.ceil(total / connections));
  const fd = fs.openSync(task.partPath, 'w');
  let fallback = false;
  try {
    fs.ftruncateSync(fd, total);
    task.downloaded = 0;
    let firstError = null;
    const workers = [];
    for (let i = 0; i < connections; i++) {
      const start = i * chunkSize;
      const end = Math.min(total - 1, start + chunkSize - 1);
      if (start > end) continue;
      workers.push((async () => {
        let pos = start;
        let attempts = 0;
        while (pos <= end) {
          if (task.canceled) throw new Error('已取消');
          if (task.fallback || task.abortAll) return;
          try {
            const { res } = await follow(finalUrl, requestHeaders(task, { Range: `bytes=${pos}-${end}` }), task);
            if (res.statusCode === 200) {
              task.fallback = true;
              res.resume();
              res.destroy();
              return;
            }
            if (res.statusCode !== 206) {
              const code = res.statusCode;
              res.destroy();
              throw Object.assign(new Error(`分片返回 HTTP ${code}`), { statusCode: code });
            }
            let streamError = null;
            try {
              for await (const chunk of res) {
                if (task.canceled) throw new Error('已取消');
                if (task.fallback || task.abortAll) break;
                const remaining = end - pos + 1;
                const buffer = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
                await writeAtAsync(fd, buffer, pos);
                pos += buffer.length;
                task.downloaded += buffer.length;
                if (pos > end) break;
              }
            } catch (err) {
              streamError = err;
            } finally {
              res.destroy();
            }
            if (task.canceled) throw new Error('已取消');
            if (task.fallback || task.abortAll) return;
            if (streamError) throw streamError;
            if (pos > end) {
              attempts = 0;
              break;
            }
            // The server closed a range early. Retry from the current position.
            attempts++;
            if (attempts > 8) throw new Error(`分片多次中断（${attempts} 次）`);
            await new Promise((r) => setTimeout(r, Math.min(4000, 400 * attempts)));
          } catch (err) {
            if (task.canceled) throw new Error('已取消');
            if (task.fallback || task.abortAll) return;
            const retryable = !err?.statusCode || err.statusCode >= 500 || err.statusCode === 408 || err.statusCode === 429;
            if (!retryable) {
              task.abortAll = true;
              for (const active of task.activeRequests) {
                try { active.destroy(new Error('分片请求失败，已停止其他分片')); } catch { /* ignore */ }
              }
              throw err;
            }
            attempts++;
            if (attempts > 8) {
              // If one parallel connection cannot recover, restart with a single connection.
              task.fallback = true;
              return;
            }
            await new Promise((r) => setTimeout(r, Math.min(4000, 400 * attempts)));
          }
        }
      })().catch((err) => {
        if (!firstError) firstError = err;
      }));
    }
    await Promise.all(workers);
    if (task.canceled) throw new Error('已取消');
    if (task.abortAll) throw firstError || new Error('分片请求失败');
    if (task.fallback) {
      fallback = true;
    } else {
      if (firstError) throw firstError;
      if (task.downloaded !== total) throw new Error(`文件大小不匹配：应为 ${total}，实际 ${task.downloaded}`);
    }
  } finally {
    try { fs.closeSync(fd); } catch { /* ignore */ }
  }
  if (fallback) {
    try { fs.unlinkSync(task.partPath); } catch { /* ignore */ }
    await downloadSingle(task, finalUrl, total, true);
  }
}

async function downloadSingle(task, finalUrl, total, restarted = false) {
  const rangeSupported = task.rangeSupported && !restarted;
  let pos = 0;
  let attempts = 0;
  const fd = fs.openSync(task.partPath, 'w');
  try {
    if (total > 0) fs.ftruncateSync(fd, total);
    task.downloaded = 0;
    while (true) {
      if (task.canceled) throw new Error('已取消');
      try {
        const headers = pos > 0 && rangeSupported ? requestHeaders(task, { Range: `bytes=${pos}-` }) : requestHeaders(task);
        const { res } = await follow(finalUrl, headers, task);
        if (pos > 0 && rangeSupported && res.statusCode === 200) {
          res.resume();
          res.destroy();
          fs.ftruncateSync(fd, 0);
          pos = 0;
          task.downloaded = 0;
          continue;
        }
        if (res.statusCode !== 200 && res.statusCode !== 206) {
          res.destroy();
          throw new Error(`HTTP ${res.statusCode}`);
        }
        let complete = false;
        try {
          for await (const chunk of res) {
            if (task.canceled) throw new Error('已取消');
            await writeAtAsync(fd, chunk, pos);
            pos += chunk.length;
            task.downloaded = pos;
          }
          complete = res.complete;
        } finally {
          res.destroy();
        }
        if (!complete) throw new Error('连接中断');
        attempts = 0;
        if (total > 0 && pos < total) {
          if (!rangeSupported) {
            fs.ftruncateSync(fd, 0);
            pos = 0;
            task.downloaded = 0;
          }
          attempts++;
          if (attempts > 6) throw new Error('下载多次中断');
          await new Promise((r) => setTimeout(r, 900));
          continue;
        }
        if (total > 0 && pos > total) throw new Error('文件大小超过预期');
        break;
      } catch (err) {
        if (task.canceled) throw err;
        attempts++;
        if (attempts > 6) throw err;
        await new Promise((r) => setTimeout(r, 900));
      }
    }
  } finally {
    try { fs.closeSync(fd); } catch { /* ignore */ }
  }
}

async function runTask(task) {
  let lastBytes = 0;
  let lastTime = Date.now();
  const monitor = setInterval(() => {
    const now = Date.now();
    const dt = (now - lastTime) / 1000;
    if (dt > 0.1) {
      task.speedBps = Math.max(0, (task.downloaded - lastBytes) / dt);
      lastBytes = task.downloaded;
      lastTime = now;
    }
  }, 500);
  try {
    task.state = 'downloading';
    const { finalUrl, rangeSupported, total } = await probe(task);
    task.rangeSupported = rangeSupported;
    task.total = total;
    let connections = task.connections;
    if (total > 0) {
      const maxUseful = Math.max(1, Math.ceil(total / MIN_CHUNK));
      connections = Math.min(connections, maxUseful);
    }
    if (task.canceled) throw new Error('已取消');
    if (rangeSupported && total > 0 && connections > 1) {
      await downloadMulti(task, finalUrl, total, connections);
    } else {
      await downloadSingle(task, finalUrl, total);
    }
    if (task.canceled) throw new Error('已取消');
    if (task.total > 0 && task.downloaded !== task.total) throw new Error('文件大小校验失败');
    const finalPath = finalizeTaskFile(task);
    task.path = finalPath;
    task.filename = path.basename(finalPath);
    task.state = 'done';
    task.completedAt = Date.now();
    task.speedBps = 0;
    log(`done ${task.id} ${task.path} bytes=${task.downloaded} range=${rangeSupported} conn=${connections}`);
  } catch (err) {
    task.completedAt = Date.now();
    task.speedBps = 0;
    try { fs.unlinkSync(task.partPath); } catch { /* ignore */ }
    if (task.canceled) {
      task.state = 'canceled';
      task.error = '已取消';
      log(`canceled ${task.id}`);
    } else {
      task.state = 'error';
      task.error = String(err?.message || err).slice(0, 400);
      log(`error ${task.id} ${task.error}`);
    }
  } finally {
    clearInterval(monitor);
    for (const req of task.activeRequests) {
      try { req.destroy(); } catch { /* ignore */ }
    }
    task.activeRequests.clear();
  }
}

function startTask(payload) {
  const url = String(payload.url || '');
  if (!/^https?:\/\//i.test(url)) throw new Error('无效的下载地址');
  const id = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  let saveDir = payload.saveDir;
  if (!saveDir || !fs.existsSync(saveDir)) saveDir = getChromeDownloadDir() || getDownloadsFolder();
  fs.mkdirSync(saveDir, { recursive: true });
  const filename = sanitizeFilename(payload.filename);
  const { finalPath, partPath } = reserveTaskPaths(saveDir, filename);
  pruneTasks();
  let connections = Number(payload.connections) || 16;
  connections = Math.max(1, Math.min(128, Math.round(connections)));
  const task = {
    id,
    url,
    headers: payload.headers && typeof payload.headers === 'object' ? payload.headers : {},
    filename: path.basename(finalPath),
    path: finalPath,
    partPath,
    total: -1,
    downloaded: 0,
    state: 'queued',
    error: '',
    speedBps: 0,
    connections,
    createdAt: Date.now(),
    completedAt: 0,
    canceled: false,
    fallback: false,
    abortAll: false,
    rangeSupported: false,
    activeRequests: new Set(),
  };
  tasks.set(id, task);
  log(`queued ${id} ${loggableUrl(url)} -> ${finalPath} conn=${connections}`);
  runTask(task).catch((err) => log(`unexpected ${id} ${err?.stack || err}`));
  return task;
}

async function handle(req, res) {
  const requestOrigin = String(req.headers.origin || '');
  const originAllowed = !requestOrigin || requestOrigin === EXTENSION_ORIGIN;
  res.ndbCorsOrigin = originAllowed && requestOrigin ? requestOrigin : '';
  res.ndbAllowPrivateNetwork = Boolean(originAllowed && requestOrigin === EXTENSION_ORIGIN && req.headers['access-control-request-private-network'] === 'true');
  if (!originAllowed) {
    sendJson(res, 403, { ok: false, error: 'forbidden origin' });
    return;
  }
  if (req.method === 'OPTIONS') {
    const headers = {
      'Access-Control-Allow-Headers': 'Content-Type, X-Bridge-Token',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Content-Length': '0',
      'Vary': 'Origin',
    };
    if (res.ndbCorsOrigin) headers['Access-Control-Allow-Origin'] = res.ndbCorsOrigin;
    if (res.ndbAllowPrivateNetwork) headers['Access-Control-Allow-Private-Network'] = 'true';
    res.writeHead(204, headers);
    res.end();
    return;
  }
  const url = new URL(req.url || '/', 'http://127.0.0.1');
  if (req.method === 'GET' && url.pathname === '/ping') {
    sendJson(res, 200, { ok: true, version: VERSION, pid: process.pid, node: process.version, active: [...tasks.values()].filter((t) => t.state === 'queued' || t.state === 'downloading').length });
    return;
  }
  const token = req.headers['x-bridge-token'];
  if (!tokenMatches(token)) {
    sendJson(res, 403, { ok: false, error: 'unauthorized' });
    return;
  }
  try {
    if (req.method === 'GET' && url.pathname === '/status') {
      sendJson(res, 200, { ok: true, tasks: [...tasks.values()].map(snapshot) });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/diag') {
      const payload = JSON.parse(await readBody(req) || '{}');
      try {
        fs.appendFileSync(DIAG_FILE, JSON.stringify({ t: new Date().toISOString(), ...payload }) + '\n');
      } catch {
        // Diagnostics must never break the response.
      }
      sendJson(res, 200, { ok: true });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/download') {
      const body = await readBody(req);
      let payload;
      try { payload = JSON.parse(body || '{}'); } catch { throw new Error('bad json'); }
      const task = startTask(payload);
      sendJson(res, 200, { ok: true, id: task.id, filename: task.filename, path: task.path });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/cancel') {
      const payload = JSON.parse(await readBody(req) || '{}');
      const task = tasks.get(payload.id);
      if (!task) { sendJson(res, 404, { ok: false, error: 'no such task' }); return; }
      task.canceled = true;
      for (const active of task.activeRequests) {
        try { active.destroy(new Error('已取消')); } catch { /* ignore */ }
      }
      sendJson(res, 200, { ok: true });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/reveal') {
      const payload = JSON.parse(await readBody(req) || '{}');
      const task = tasks.get(payload.id);
      if (!task || !fs.existsSync(task.path)) { sendJson(res, 404, { ok: false, error: 'file not ready' }); return; }
      execFile('explorer.exe', ['/select,', task.path], () => {});
      sendJson(res, 200, { ok: true });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/open-downloads') {
      execFile('explorer.exe', [getChromeDownloadDir() || getDownloadsFolder()], () => {});
      sendJson(res, 200, { ok: true });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/open-helper-folder') {
      execFile('explorer.exe', [HERE], () => {});
      sendJson(res, 200, { ok: true });
      return;
    }
    sendJson(res, 404, { ok: false, error: 'not found' });
  } catch (err) {
    sendJson(res, 500, { ok: false, error: String(err?.message || err) });
  }
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    try { sendJson(res, 500, { ok: false, error: String(err?.message || err) }); } catch { /* ignore */ }
  });
});
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    log('port already in use; existing helper likely running');
    process.exit(0);
  }
  log(`server error ${err.stack || err}`);
  process.exit(1);
});
server.listen(PORT, '127.0.0.1', () => {
  log(`helper listening ${PORT} node=${process.version}`);
});

process.on('uncaughtException', (err) => log(`uncaught ${err.stack || err}`));
process.on('unhandledRejection', (err) => log(`unhandled ${err?.stack || err}`));
