import { DEFAULT_SETTINGS, HELPER_TOKEN, HELPER_URL, MAX_CONNECTIONS } from './config.js';
import { BridgeError, sanitizeFilename, sleep } from './lib/util.js';
import { siteModules } from './lib/sites/index.js';
import { ensureDownloadRule, removeDownloadRuleById, removeLegacyDownloadRules, withTempApiHeaders } from './lib/dnr.js';
import { cookieHeaderForDomain, cookieHeaderForUrl } from './lib/cookies.js';
import { capturedCookieHeader, capturedCookieNames, installCookieCapture } from './lib/cookie-capture.js';

installCookieCapture();

const ACTIVE_KEY = 'activeBrowserDownloads';
const CLEANUP_ALARM = 'ndb-download-cleanup';
const PENDING_CLEANUP_KEY = 'pendingCleanups';
const PENDING_CLEANUP_ALARM = 'ndb-pending-cleanup';
const CLEANUP_FAILURE_GRACE_MS = 30 * 60 * 1000;
const CLEANUP_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const CLEANUP_MAX_ATTEMPTS = 10;
const SITE_HOME = {
  baidu: 'https://pan.baidu.com/',
  quark: 'https://pan.quark.cn/',
  uc: 'https://drive.uc.cn/',
  xunlei: 'https://pan.xunlei.com/',
  tianyi: 'https://cloud.189.cn/',
  mobile: 'https://yun.139.com/',
};

async function getSettings() {
  const stored = await chrome.storage.local.get(DEFAULT_SETTINGS);
  const settings = { ...DEFAULT_SETTINGS, ...stored };
  settings.connections = Math.max(1, Math.min(MAX_CONNECTIONS, Number(settings.connections) || DEFAULT_SETTINGS.connections));
  settings.autoCleanup = settings.autoCleanup !== false;
  settings.baiduFastUA = settings.baiduFastUA === true;
  return settings;
}

async function saveSettings(patch) {
  const current = await getSettings();
  const next = { ...current, ...(patch || {}) };
  next.connections = Math.max(1, Math.min(MAX_CONNECTIONS, Number(next.connections) || DEFAULT_SETTINGS.connections));
  next.autoCleanup = next.autoCleanup !== false;
  next.baiduFastUA = next.baiduFastUA === true;
  await chrome.storage.local.set(next);
  return next;
}

async function reportDiagnostic(payload) {
  try {
    await fetch(`${HELPER_URL}/diag`, {
      method: 'POST',
      headers: { 'X-Bridge-Token': HELPER_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(900),
      cache: 'no-store',
    });
  } catch {
    // Diagnostics are best-effort and never affect the user-facing flow.
  }
}

function errorPayload(err) {
  if (err instanceof BridgeError) {
    return {
      ok: false,
      error: err.message,
      code: err.code,
      needPasscode: Boolean(err.needPasscode),
      needLogin: Boolean(err.needLogin),
      needOAuth: Boolean(err.needOAuth),
      tokenExpired: Boolean(err.tokenExpired),
    };
  }
  return { ok: false, error: err?.message || String(err) };
}

async function withSiteApiUa(platform, fn) {
  const site = siteModules[platform];
  if (site?.apiUa) {
    return withTempApiHeaders(site.apiUa, fn);
  }
  return fn();
}

async function loadActive() {
  try {
    const stored = await chrome.storage.session.get(ACTIVE_KEY);
    return new Map(Object.entries(stored[ACTIVE_KEY] || {}));
  } catch {
    return new Map();
  }
}

async function saveActive(map) {
  try {
    await chrome.storage.session.set({ [ACTIVE_KEY]: Object.fromEntries(map) });
  } catch {
    // Session storage is unavailable on older browsers.
  }
}

async function scheduleCleanupAlarm() {
  try {
    const existing = await chrome.alarms.get(CLEANUP_ALARM);
    if (!existing) {
      await chrome.alarms.create(CLEANUP_ALARM, { delayInMinutes: 2, periodInMinutes: 2 });
    }
  } catch {
    // Ignore alarms failures.
  }
}

async function trackBrowserDownload(downloadId, platform, ruleId) {
  const map = await loadActive();
  map.set(String(downloadId), { platform, ruleId });
  await saveActive(map);
  await scheduleCleanupAlarm();
}

async function cleanupBrowserState(force = false) {
  const map = await loadActive();
  const removeRuleIds = [];
  for (const [id, entry] of [...map.entries()]) {
    const ruleId = entry && typeof entry === 'object' ? entry.ruleId : null;
    let completed = false;
    try {
      const [download] = await chrome.downloads.search({ id: Number(id) });
      completed = !download || download.state === 'complete' || download.state === 'interrupted' || force;
    } catch {
      completed = true;
    }
    if (completed) {
      map.delete(id);
      if (ruleId) removeRuleIds.push(ruleId);
    }
  }
  await saveActive(map);
  for (const ruleId of removeRuleIds) await removeDownloadRuleById(ruleId);
  try {
    if (!map.size) await chrome.alarms.clear(CLEANUP_ALARM);
  } catch {
    // Ignore.
  }
  return map;
}

async function loadPendingCleanups() {
  try {
    const stored = await chrome.storage.local.get(PENDING_CLEANUP_KEY);
    return Array.isArray(stored[PENDING_CLEANUP_KEY]) ? stored[PENDING_CLEANUP_KEY] : [];
  } catch {
    return [];
  }
}

async function savePendingCleanups(entries) {
  try {
    await chrome.storage.local.set({ [PENDING_CLEANUP_KEY]: entries });
  } catch {
    // Cleanup bookkeeping is best-effort; never break the download flow.
  }
}

async function schedulePendingCleanupAlarm(hasEntries) {
  if (!hasEntries) return;
  try {
    // One-shot alarm. If more entries remain after a run, processing schedules
    // the next one; avoiding a periodic alarm also avoids racing a stale
    // "queue is empty" cleanup against a newly queued entry.
    const existing = await chrome.alarms.get(PENDING_CLEANUP_ALARM);
    if (!existing) await chrome.alarms.create(PENDING_CLEANUP_ALARM, { delayInMinutes: 1 });
  } catch {
    // Ignore alarm failures.
  }
}

function cleanupAuthFor(platform, context) {
  if (platform !== 'xunlei') return null;
  const x = context?.xunlei;
  if (!x) return null;
  return {
    xunlei: {
      clientId: x.clientId,
      deviceId: x.deviceId,
      credentials: x.credentials,
    },
  };
}

async function queueCleanup(platform, cleanup, waitFor, context) {
  if (!cleanup) return;
  const entry = {
    id: crypto.randomUUID(),
    platform,
    cleanup,
    waitFor: waitFor || null,
    auth: cleanupAuthFor(platform, context),
    createdAt: Date.now(),
    attempts: 0,
  };
  const entries = await loadPendingCleanups();
  entries.push(entry);
  await savePendingCleanups(entries);
  await schedulePendingCleanupAlarm(true);
}

async function queueCleanupSafely(platform, cleanup, waitFor, context) {
  try {
    await queueCleanup(platform, cleanup, waitFor, context);
  } catch {
    // Losing a cleanup entry must not turn a successful download into an error.
  }
}

async function cleanupWaitSatisfied(entry) {
  const age = Date.now() - (entry.createdAt || 0);
  if (age > CLEANUP_MAX_AGE_MS) return true;
  if (!entry.waitFor) return true;
  if (entry.waitFor.type === 'browser') {
    try {
      const [download] = await chrome.downloads.search({ id: Number(entry.waitFor.downloadId) });
      if (download?.state === 'complete') return true;
    } catch {
      // Fall through to the grace-period check.
    }
    return age > CLEANUP_FAILURE_GRACE_MS;
  }
  if (entry.waitFor.type === 'helper') {
    let data;
    try {
      data = await helperRequest('/status');
    } catch {
      // The helper is offline or the token changed; keep the file for now.
      return false;
    }
    const task = (data.tasks || []).find((item) => item.id === entry.waitFor.taskId);
    if (task?.state === 'done') return true;
    if (task && (task.state === 'queued' || task.state === 'downloading')) return false;
    return age > CLEANUP_FAILURE_GRACE_MS;
  }
  return true;
}

let cleanupProcessing = null;

function processPendingCleanups() {
  if (cleanupProcessing) return cleanupProcessing;
  cleanupProcessing = (async () => {
    const entries = await loadPendingCleanups();
    if (!entries.length) {
      await schedulePendingCleanupAlarm(false);
      return;
    }
    const settings = await getSettings();
    const remaining = [];
    for (const entry of entries) {
      const due = await cleanupWaitSatisfied(entry).catch(() => false);
      if (!due) {
        remaining.push(entry);
        continue;
      }
      const site = siteModules[entry.platform];
      if (!site || typeof site.cleanupDownload !== 'function') continue;
      try {
        await withSiteApiUa(entry.platform, () => site.cleanupDownload({
          cleanup: entry.cleanup,
          context: entry.auth || {},
          settings,
        }));
      } catch (err) {
        entry.attempts = (entry.attempts || 0) + 1;
        if (entry.attempts >= CLEANUP_MAX_ATTEMPTS) {
          reportDiagnostic({
            kind: 'cleanup-failed',
            platform: entry.platform,
            error: String(err?.message || err).slice(0, 400),
            attempts: entry.attempts,
          }).catch(() => {});
          continue;
        }
        remaining.push(entry);
      }
    }
    const processedIds = new Set(entries.map((entry) => entry.id));
    const latest = await loadPendingCleanups();
    const newlyAdded = latest.filter((entry) => !processedIds.has(entry.id));
    const next = [...newlyAdded, ...remaining];
    await savePendingCleanups(next);
    await schedulePendingCleanupAlarm(next.length > 0);
  })().finally(() => {
    cleanupProcessing = null;
  });
  return cleanupProcessing;
}

chrome.downloads.onChanged.addListener((delta) => {
  if (!delta.state) return;
  if (delta.state.current === 'interrupted') {
    (async () => {
      try {
        const [download] = await chrome.downloads.search({ id: delta.id });
        const map = await loadActive();
        const entry = map.get(String(delta.id));
        await reportDiagnostic({
          kind: 'browser-download-error',
          platform: entry && typeof entry === 'object' ? (entry.platform || '') : (entry || ''),
          filename: download?.filename || '',
          error: download?.error || '',
          downloadId: delta.id,
        });
      } catch {
        // Ignore diagnostics failures.
      }
    })();
  }
  if (delta.state.current !== 'complete' && delta.state.current !== 'interrupted') return;
  cleanupBrowserState()
    .then(() => processPendingCleanups())
    .catch(() => {});
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === CLEANUP_ALARM) cleanupBrowserState().catch(() => {});
  if (alarm.name === PENDING_CLEANUP_ALARM) processPendingCleanups().catch(() => {});
});

chrome.runtime.onStartup?.addListener(() => {
  removeLegacyDownloadRules().catch(() => {});
  cleanupBrowserState().then(() => processPendingCleanups()).catch(() => {});
});

chrome.runtime.onInstalled?.addListener(() => {
  removeLegacyDownloadRules().catch(() => {});
  cleanupBrowserState().then(() => processPendingCleanups()).catch(() => {});
});

removeLegacyDownloadRules().catch(() => {});
processPendingCleanups().catch(() => {});

async function helperPing() {
  try {
    const res = await fetch(`${HELPER_URL}/ping`, { signal: AbortSignal.timeout(1500), cache: 'no-store' });
    if (!res.ok) return { online: false, error: `HTTP ${res.status}` };
    const data = await res.json();
    return { online: Boolean(data?.ok), version: data?.version || '', pid: data?.pid };
  } catch (err) {
    return { online: false, error: err?.name === 'AbortError' ? 'timeout' : String(err?.message || err) };
  }
}

async function helperRequest(path, { method = 'GET', body } = {}) {
  const response = await fetch(`${HELPER_URL}${path}`, {
    method,
    headers: {
      'X-Bridge-Token': HELPER_TOKEN,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(method === 'GET' || path === '/status' ? 3000 : 20000),
    cache: 'no-store',
  });
  let data = null;
  try { data = await response.json(); } catch {
    try { data = JSON.parse(await response.text()); } catch { data = null; }
  }
  if (!response.ok || !data?.ok) {
    throw new BridgeError(data?.error || `加速助手请求失败（HTTP ${response.status}）`);
  }
  return data;
}

async function cookieHeaderForDownload(platform, url) {
  let header = '';
  if (platform === 'quark' || platform === 'uc' || platform === 'tianyi' || platform === 'mobile') {
    const domain = { quark: 'quark.cn', uc: 'uc.cn', tianyi: '189.cn', mobile: '139.com' }[platform];
    const byName = new Map();
    for (const part of [(await cookieHeaderForDomain(domain)), (await cookieHeaderForUrl(url))]) {
      for (const pair of String(part || '').split(';')) {
        const trimmed = pair.trim();
        const eq = trimmed.indexOf('=');
        if (eq > 0) byName.set(trimmed.slice(0, eq), trimmed.slice(eq + 1));
      }
    }
    header = [...byName].map(([name, value]) => `${name}=${value}`).join('; ');
  }
  const captured = capturedCookieHeader(platform);
  if (captured) {
    const merged = new Map();
    for (const pair of (header || '').split(';')) {
      const trimmed = pair.trim();
      const eq = trimmed.indexOf('=');
      if (eq > 0) merged.set(trimmed.slice(0, eq), trimmed.slice(eq + 1));
    }
    for (const pair of captured.split(';')) {
      const trimmed = pair.trim();
      const eq = trimmed.indexOf('=');
      if (eq > 0) merged.set(trimmed.slice(0, eq), trimmed.slice(eq + 1));
    }
    header = [...merged].map(([name, value]) => `${name}=${value}`).join('; ');
    console.info('[netdisk-bridge] captured cookies', platform, capturedCookieNames(platform).join(','));
  }
  return header;
}

async function handleResolve(message) {
  const platform = message.platform;
  const site = siteModules[platform];
  if (!site) throw new BridgeError('不支持的网盘');
  if (message.url && !site.match(message.url)) throw new BridgeError('当前页面链接与该网盘不匹配');
  const settings = await getSettings();
  const result = await withSiteApiUa(platform, () => site.resolveShare({
    url: message.url,
    passcode: message.passcode || '',
    context: message.context || {},
    usePageFiles: Boolean(message.usePageFiles),
    settings,
  }));
  console.info('[netdisk-bridge] resolved', platform, result.files?.length || 0, 'files');
  if (platform === 'baidu') {
    const sm = result.shareMeta || {};
    console.info('[netdisk-bridge] baidu-meta', JSON.stringify({
      shareid: String(sm.shareid || '').length,
      share_uk: String(sm.share_uk || '').length,
      bdstoken: String(sm.bdstoken || '').length,
      jsToken: Boolean(sm.jsToken),
      sekey: Boolean(sm.sekey),
      surl: Boolean(sm.surl),
    }));
  }
  return {
    ok: true,
    platform,
    title: result.title,
    files: result.files || [],
    warnings: result.warnings || [],
    hasFolders: Boolean(result.hasFolders),
    folderNames: result.folderNames || [],
    shareMeta: result.shareMeta,
  };
}

async function handleDownload(message) {
  const platform = message.platform;
  const site = siteModules[platform];
  if (!site) throw new BridgeError('不支持的网盘');
  if (!message.share || !message.file) throw new BridgeError('缺少下载参数');
  const settings = await getSettings();
  console.info('[netdisk-bridge] preparing', platform, message.file?.name || '');
  const prepared = await withSiteApiUa(platform, () => site.prepareDownload({
    share: message.share,
    file: message.file,
    context: message.context || {},
    settings,
  }));
  console.info('[netdisk-bridge] prepared', platform, prepared.filename || '', prepared.size || 0, 'bytes');
  const cleanupContext = message.context || {};
  // Give webRequest's onHeadersReceived listener a moment to capture Set-Cookie values.
  await sleep(80);
  const headers = { ...(prepared.headers || {}) };
  if (prepared.cookieDomain) {
    const cookie = await cookieHeaderForDownload(platform, prepared.url);
    if (cookie) {
      headers.Cookie = cookie;
      console.info('[netdisk-bridge] cookie names', platform, cookie.split(';').map((x) => x.trim().split('=')[0]).join(','));
    } else {
      console.info('[netdisk-bridge] no cookies found for', platform);
    }
  }
  const filename = sanitizeFilename(prepared.filename || message.file.name || 'download.bin');
  let mode = message.mode || 'auto';
  if (mode === 'auto') {
    const ping = await helperPing();
    mode = ping.online ? 'helper' : 'browser';
  }
  if (mode === 'helper') {
    const ping = await helperPing();
    if (!ping.online) {
      await queueCleanupSafely(platform, prepared.cleanup, null, cleanupContext);
      await processPendingCleanups().catch(() => {});
      throw new BridgeError('本地加速助手未运行；请先运行安装目录里的启动脚本，或改用浏览器下载');
    }
    const started = await helperRequest('/download', {
      method: 'POST',
      body: {
        url: prepared.url,
        filename,
        headers,
        connections: settings.connections,
      },
    });
    await queueCleanupSafely(platform, prepared.cleanup, { type: 'helper', taskId: started.id }, cleanupContext);
    console.info('[netdisk-bridge] helper started', platform, started.id);
    reportDiagnostic({
      kind: 'download-started',
      platform,
      mode: 'helper',
      filename,
      taskId: started.id,
      note: prepared.note || '',
    }).catch(() => {});
    return {
      ok: true,
      mode: 'helper',
      taskId: started.id,
      filename: started.filename || filename,
      path: started.path || '',
      note: prepared.note || '',
    };
  }
  if (mode !== 'browser') {
    await queueCleanupSafely(platform, prepared.cleanup, null, cleanupContext);
    await processPendingCleanups().catch(() => {});
    throw new BridgeError('未知的下载方式');
  }
  let ruleId = null;
  let downloadId;
  try {
    ruleId = await ensureDownloadRule(platform, prepared.url, headers);
    downloadId = await chrome.downloads.download({
      url: prepared.url,
      filename,
      conflictAction: 'uniquify',
      saveAs: false,
    });
  } catch (err) {
    if (ruleId) await removeDownloadRuleById(ruleId);
    await queueCleanupSafely(platform, prepared.cleanup, null, cleanupContext);
    await processPendingCleanups().catch(() => {});
    throw new BridgeError(`浏览器下载启动失败：${err?.message || err}`);
  }
  await trackBrowserDownload(downloadId, platform, ruleId);
  await queueCleanupSafely(platform, prepared.cleanup, { type: 'browser', downloadId }, cleanupContext);
  reportDiagnostic({
    kind: 'download-started',
    platform,
    mode: 'browser',
    filename,
    downloadId,
    note: prepared.note || '',
  }).catch(() => {});
  return {
    ok: true,
    mode: 'browser',
    downloadId,
    filename,
    note: prepared.note || '',
  };
}

async function handleMessage(message) {
  switch (message?.type) {
    case 'ping':
      return { ok: true, version: chrome.runtime.getManifest().version };
    case 'getSettings':
      return { ok: true, settings: await getSettings() };
    case 'saveSettings':
      return { ok: true, settings: await saveSettings(message.settings) };
    case 'helperPing':
      return { ok: true, ...(await helperPing()) };
    case 'helperTasks': {
      const data = await helperRequest('/status');
      return { ok: true, tasks: data.tasks || [] };
    }
    case 'helperCancel': {
      await helperRequest('/cancel', { method: 'POST', body: { id: message.id } });
      return { ok: true };
    }
    case 'helperReveal': {
      await helperRequest('/reveal', { method: 'POST', body: { id: message.id } });
      return { ok: true };
    }
    case 'openDownloadsFolder':
      await helperRequest('/open-downloads', { method: 'POST', body: {} });
      return { ok: true };
    case 'resolveShare':
      return handleResolve(message);
    case 'startDownload':
      return handleDownload(message);
    case 'getBrowserDownload': {
      const [download] = await chrome.downloads.search({ id: Number(message.id) });
      if (!download) return { ok: false, error: '找不到下载记录' };
      return {
        ok: true,
        state: download.state,
        error: download.error || '',
        filename: download.filename || '',
        bytesReceived: download.bytesReceived || 0,
        totalBytes: download.totalBytes || 0,
      };
    }
    case 'openSite': {
      if (!siteModules[message.platform]) throw new BridgeError('不支持的网盘');
      await chrome.tabs.create({ url: message.url || SITE_HOME[message.platform] || 'https://pan.baidu.com/' });
      return { ok: true };
    }
    default:
      throw new BridgeError('未知的消息类型');
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender?.id && sender.id !== chrome.runtime.id) return false;
  handleMessage(message)
    .then((result) => sendResponse(result))
    .catch(async (err) => {
      console.warn('[netdisk-bridge]', message?.type, err?.stack || err);
      await reportDiagnostic({
        kind: 'message-error',
        type: message?.type || '',
        platform: message?.platform || '',
        mode: message?.mode || '',
        filename: message?.file?.name || '',
        fileId: message?.file?.id || '',
        url: message?.url || message?.share?.shareUrl || '',
        error: err?.message || String(err),
        code: err?.code ?? null,
        stack: String(err?.stack || '').slice(0, 1200),
      });
      sendResponse(errorPayload(err));
    });
  return true;
});
