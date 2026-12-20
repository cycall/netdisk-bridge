(function () {
  'use strict';
  if (document.getElementById('netdisk-bridge-root')) return;

  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .ndb-fab {
      position: fixed; right: 18px; bottom: 18px; z-index: 2147483646;
      display: flex; align-items: center; gap: 7px; border: 0; border-radius: 999px;
      padding: 10px 15px; background: linear-gradient(135deg, #2563eb, #7c3aed); color: #fff;
      font: 600 13px/1.2 system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
      box-shadow: 0 8px 24px rgba(37,99,235,.35); cursor: pointer; letter-spacing: .2px;
    }
    .ndb-fab:hover { transform: translateY(-1px); box-shadow: 0 12px 28px rgba(37,99,235,.42); }
    .ndb-fab-icon { display: inline-flex; width: 18px; height: 18px; align-items: center; justify-content: center; border-radius: 50%; background: rgba(255,255,255,.2); font-size: 13px; }
    .ndb-panel {
      position: fixed; right: 18px; bottom: 18px; z-index: 2147483647;
      width: min(440px, calc(100vw - 24px)); max-height: min(80vh, 780px);
      display: flex; flex-direction: column; background: #fff; color: #0f172a;
      border: 1px solid #e2e8f0; border-radius: 16px;
      box-shadow: 0 20px 60px rgba(15,23,42,.30), 0 2px 8px rgba(15,23,42,.08);
      font: 13px/1.5 system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
      overflow: hidden;
    }
    .ndb-panel[hidden] { display: none !important; }
    .ndb-header { display: flex; align-items: flex-start; gap: 10px; padding: 14px 14px 10px; border-bottom: 1px solid #eef2f7; }
    .ndb-header-main { flex: 1; min-width: 0; }
    .ndb-title { font-weight: 700; font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ndb-sub { color: #64748b; font-size: 11px; margin-top: 2px; }
    .ndb-header-actions { display: flex; gap: 4px; }
    .ndb-icon-btn { width: 28px; height: 28px; border: 0; border-radius: 8px; background: #f1f5f9; color: #475569; font-size: 15px; cursor: pointer; }
    .ndb-icon-btn:hover { background: #e2e8f0; color: #0f172a; }
    .ndb-notice { display: none; }
    .ndb-notice.has { display: block; padding: 9px 14px; border-bottom: 1px solid #eef2f7; }
    .ndb-notice-item { padding: 7px 10px; border-radius: 8px; font-size: 12px; white-space: pre-wrap; word-break: break-word; }
    .ndb-notice-item.info { background: #eff6ff; color: #1d4ed8; }
    .ndb-notice-item.ok { background: #ecfdf5; color: #047857; }
    .ndb-notice-item.error { background: #fef2f2; color: #b91c1c; }
    .ndb-notice-item.warn { background: #fffbeb; color: #92400e; }
    .ndb-scroll { flex: 1; min-height: 0; overflow: auto; padding: 12px 14px 10px; }
    .ndb-empty { padding: 26px 10px; text-align: center; color: #64748b; }
    .ndb-spinner { display: inline-block; width: 14px; height: 14px; margin-right: 6px; border: 2px solid #cbd5e1; border-top-color: #2563eb; border-radius: 50%; vertical-align: -2px; animation: ndb-spin .7s linear infinite; }
    @keyframes ndb-spin { to { transform: rotate(360deg); } }
    .ndb-warnings { margin: 0 0 10px; padding: 0; list-style: none; }
    .ndb-warnings li { background: #fffbeb; color: #92400e; border: 1px solid #fde68a; border-radius: 8px; padding: 7px 9px; margin-bottom: 6px; font-size: 12px; }
    .ndb-hint { color: #64748b; font-size: 11.5px; margin: 8px 0; line-height: 1.45; }
    .ndb-hint strong { color: #475569; }
    .ndb-section-title { color: #64748b; font-size: 11.5px; margin: 12px 0 6px; display: flex; align-items: center; gap: 8px; }
    .ndb-section-title::after { content: ""; flex: 1; height: 1px; background: #eef2f7; }
    .ndb-search-wrap { position: sticky; top: 0; z-index: 10; background: #fff; padding: 4px 0 8px; border-bottom: 1px solid #eef2f7; }
    .ndb-search { display: flex; align-items: center; gap: 6px; }
    .ndb-search-icon { color: #64748b; font-size: 12px; flex: none; }
    .ndb-search input {
      flex: 1; min-width: 0; border: 1px solid #cbd5e1; border-radius: 8px; padding: 8px 10px;
      font: 13px/1.3 system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif; color: #0f172a; outline: none; background: #fff;
    }
    .ndb-search input:focus { border-color: #2563eb; box-shadow: 0 0 0 3px rgba(37,99,235,.12); }
    .ndb-search-clear {
      flex: none; width: 30px; height: 30px; border: 0; border-radius: 8px; background: #f1f5f9;
      color: #64748b; font-size: 16px; line-height: 1; cursor: pointer;
    }
    .ndb-search-clear:hover { background: #e2e8f0; color: #0f172a; }
    .ndb-file { display: flex; gap: 10px; align-items: center; padding: 9px 0; border-bottom: 1px solid #f1f5f9; }
    .ndb-file:last-child { border-bottom: 0; }
    .ndb-file-main { flex: 1; min-width: 0; }
    .ndb-file-name { font-weight: 550; word-break: break-all; line-height: 1.35; }
    .ndb-file-meta { color: #64748b; font-size: 11px; margin-top: 2px; word-break: break-all; }
    .ndb-file-actions { display: flex; flex-direction: column; gap: 5px; flex: none; }
    .ndb-btn {
      border: 1px solid #dbe3ee; background: #fff; color: #1e293b; border-radius: 8px;
      padding: 6px 10px; font: 600 11.5px/1.2 system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
      cursor: pointer; white-space: nowrap; min-width: 58px;
    }
    .ndb-btn:hover { background: #f8fafc; border-color: #cbd5e1; }
    .ndb-btn:disabled { opacity: .48; cursor: not-allowed; }
    .ndb-btn-primary { background: #2563eb; border-color: #2563eb; color: #fff; }
    .ndb-btn-primary:hover { background: #1d4ed8; border-color: #1d4ed8; }
    .ndb-btn-ghost { background: #f8fafc; }
    .ndb-btn-danger { color: #b91c1c; border-color: #fecaca; background: #fff; }
    .ndb-passcode { display: flex; gap: 8px; margin: 10px 0 4px; }
    .ndb-passcode input, .ndb-field input {
      flex: 1; min-width: 0; border: 1px solid #cbd5e1; border-radius: 8px; padding: 8px 10px;
      font: 13px/1.3 system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif; color: #0f172a; outline: none;
    }
    .ndb-passcode input:focus, .ndb-field input:focus { border-color: #2563eb; box-shadow: 0 0 0 3px rgba(37,99,235,.12); }
    .ndb-error-box { background: #fef2f2; color: #b91c1c; border: 1px solid #fecaca; border-radius: 10px; padding: 10px; font-size: 12px; line-height: 1.5; word-break: break-word; }
    .ndb-error-actions { display: flex; gap: 8px; margin-top: 10px; flex-wrap: wrap; }
    .ndb-row-actions { display: flex; gap: 8px; align-items: center; margin: 8px 0; flex-wrap: wrap; }
    .ndb-footer { display: flex; align-items: center; gap: 7px; padding: 9px 14px; border-top: 1px solid #eef2f7; background: #f8fafc; color: #64748b; font-size: 11.5px; }
    .ndb-helper-dot { width: 7px; height: 7px; border-radius: 50%; background: #cbd5e1; flex: none; }
    .ndb-helper-dot.ok { background: #10b981; box-shadow: 0 0 0 2px rgba(16,185,129,.15); }
    .ndb-helper-dot.off { background: #f59e0b; }
    .ndb-spacer { flex: 1; }
    .ndb-link { border: 0; background: transparent; color: #2563eb; cursor: pointer; padding: 2px 4px; font: inherit; }
    .ndb-link:hover { text-decoration: underline; }
    .ndb-settings { margin-top: 12px; border: 1px solid #e2e8f0; border-radius: 10px; padding: 10px; background: #fbfdff; }
    .ndb-field { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; color: #334155; font-size: 12px; }
    .ndb-field input { flex: none; width: 80px; padding: 5px 8px; }
    .ndb-check { display: flex; align-items: flex-start; gap: 7px; margin: 6px 0; color: #334155; font-size: 12px; }
    .ndb-check input { margin-top: 2px; }
    .ndb-progress-head { color: #64748b; font-size: 11.5px; margin: 14px 0 6px; display: flex; align-items: center; gap: 8px; }
    .ndb-progress-head::after { content: ""; flex: 1; height: 1px; background: #eef2f7; }
    .ndb-task { border: 1px solid #e2e8f0; border-radius: 10px; padding: 9px 10px; margin-bottom: 7px; background: #fff; }
    .ndb-task-top { display: flex; gap: 8px; align-items: flex-start; }
    .ndb-task-name { flex: 1; min-width: 0; font-weight: 550; word-break: break-all; line-height: 1.35; }
    .ndb-task-state { flex: none; color: #64748b; font-size: 11px; }
    .ndb-task-state.done { color: #047857; }
    .ndb-task-state.error { color: #b91c1c; }
    .ndb-task-meta { color: #64748b; font-size: 11px; margin-top: 4px; display: flex; gap: 10px; flex-wrap: wrap; }
    .ndb-progress-bar { height: 4px; margin-top: 6px; border-radius: 999px; background: #e2e8f0; overflow: hidden; }
    .ndb-progress-bar > span { display: block; height: 100%; background: linear-gradient(90deg, #2563eb, #7c3aed); border-radius: 999px; }
    .ndb-task-actions { display: flex; gap: 8px; margin-top: 7px; }
    .ndb-task-error { color: #b91c1c; font-size: 11px; margin-top: 5px; word-break: break-word; }
  `;

  const SITE_HOME = {
    baidu: 'https://pan.baidu.com/',
    quark: 'https://pan.quark.cn/',
    uc: 'https://drive.uc.cn/',
    xunlei: 'https://pan.xunlei.com/',
    tianyi: 'https://cloud.189.cn/',
    mobile: 'https://yun.139.com/',
  };
  const SITE_LABEL = {
    baidu: '百度网盘',
    quark: '夸克网盘',
    uc: 'UC网盘',
    xunlei: '迅雷云盘',
    tianyi: '天翼云盘',
    mobile: '移动云盘',
  };

  const host = document.createElement('div');
  host.id = 'netdisk-bridge-root';
  host.style.all = 'initial';
  document.documentElement.appendChild(host);
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = CSS;
  shadow.appendChild(style);

  const fab = document.createElement('button');
  fab.className = 'ndb-fab';
  fab.innerHTML = '<span class="ndb-fab-icon">↓</span><span>网盘直下</span>';
  shadow.appendChild(fab);

  const panel = document.createElement('div');
  panel.className = 'ndb-panel';
  panel.hidden = true;
  shadow.appendChild(panel);

  const state = {
    platform: '',
    label: '',
    open: false,
    loading: false,
    error: '',
    needPasscode: false,
    needLogin: false,
    notice: null,
    title: '',
    share: null,
    files: [],
    search: '',
    warnings: [],
    hasFolders: false,
    passcode: '',
    busyFile: null,
    settings: { connections: 32, autoCleanup: true, baiduFastUA: false },
    helper: { online: false, version: '' },
    showSettings: false,
    loadUrl: '',
    usePageFiles: false,
    tasks: new Map(),
    browserDownloads: new Map(),
  };
  let pollTimer = null;
  let contextSeq = 0;
  const contextPending = new Map();

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }

  function formatBytes(n) {
    const value = Number(n) || 0;
    if (value < 1024) return `${value} B`;
    if (value < 1048576) return `${(value / 1024).toFixed(1)} KB`;
    if (value < 1073741824) return `${(value / 1048576).toFixed(1)} MB`;
    return `${(value / 1073741824).toFixed(2)} GB`;
  }

  function detectSite() {
    try {
      const hostname = location.hostname;
      const pathname = location.pathname;
      if (/(^|\.)baidu\.com$/.test(hostname) && (/^\/s\//.test(pathname) || /^\/share\//.test(pathname))) {
        return { platform: 'baidu', label: SITE_LABEL.baidu };
      }
      if (/(^|\.)quark\.cn$/.test(hostname) && (/^\/s\//.test(pathname) || /^\/share\//.test(pathname))) {
        return { platform: 'quark', label: SITE_LABEL.quark };
      }
      if (/(^|\.)uc\.cn$/.test(hostname) && (/^\/s\//.test(pathname) || /^\/share\//.test(pathname))) {
        return { platform: 'uc', label: SITE_LABEL.uc };
      }
      if (/(^|\.)xunlei\.com$/.test(hostname) && /^\/s\//.test(pathname)) {
        return { platform: 'xunlei', label: SITE_LABEL.xunlei };
      }
      if (/(^|\.)189\.cn$/.test(hostname) && (/^\/t\//.test(pathname) || /^\/s\//.test(pathname) || /^\/web\/share/.test(pathname))) {
        return { platform: 'tianyi', label: SITE_LABEL.tianyi };
      }
      if (/(^|\.)(yun|caiyun)\.139\.com$/.test(hostname) && (/^\/shareweb/.test(pathname) || /^\/link/.test(pathname) || /^\/sharewap/.test(pathname))) {
        return { platform: 'mobile', label: SITE_LABEL.mobile };
      }
    } catch {
      // Ignore.
    }
    return null;
  }

  function tianyiCodeFromHref(href) {
    try {
      const u = new URL(href);
      if (!/(^|\.)189\.cn$/i.test(u.hostname)) return '';
      const pathMatch = /^\/t\/([A-Za-z0-9_-]+)/.exec(u.pathname) || /^\/s\/([A-Za-z0-9_-]+)/.exec(u.pathname);
      if (pathMatch) return pathMatch[1];
      if (/^\/web\/share/.test(u.pathname)) return u.searchParams.get('code') || '';
    } catch {
      // Ignore.
    }
    return '';
  }

  function mobileIdFromHref(href) {
    try {
      const u = new URL(href);
      if (!/(^|\.)(yun|caiyun)\.139\.com$/i.test(u.hostname)) return '';
      const hash = u.hash || '';
      const hashQuery = hash.indexOf('?');
      const hashPath = hashQuery >= 0 ? hash.slice(0, hashQuery) : hash;
      const match = /\/w\/i\/([A-Za-z0-9]+)/.exec(hashPath)
        || /\/m\/i\/([A-Za-z0-9]+)/.exec(hashPath)
        || /\/i\/([A-Za-z0-9]+)/.exec(hashPath);
      if (match) return match[1];
      return u.searchParams.get('linkId') || '';
    } catch {
      // Ignore.
    }
    return '';
  }

  function shareIdentity(platform, href) {
    try {
      const u = new URL(href);
      if (platform === 'tianyi') return tianyiCodeFromHref(href);
      if (platform === 'mobile') return mobileIdFromHref(href);
      if (platform === 'baidu') {
        if (/^\/s\//.test(u.pathname)) return u.pathname;
        if (/^\/share\/init/.test(u.pathname)) return u.searchParams.get('surl') || '';
        if (/^\/share\/link/.test(u.pathname)) return `${u.searchParams.get('shareid') || ''}:${u.searchParams.get('uk') || ''}`;
      } else {
        const m = /^\/(?:s|share)\/([^/?#]+)/.exec(u.pathname);
        if (m) return m[1];
      }
    } catch {
      // Ignore.
    }
    return '';
  }

  function readPasscodeFromUrl() {
    const params = new URLSearchParams(location.search);
    // Tianyi's /web/share page uses "code" for the share code, not the access code.
    if (/(^|\.)189\.cn$/i.test(location.hostname) && /^\/web\/share/.test(location.pathname)) {
      return params.get('pwd') || params.get('passcode') || '';
    }
    return params.get('pwd') || params.get('passcode') || params.get('code') || '';
  }

  function passcodeStorageKey() {
    return `ndb-passcode:${location.host}${location.pathname}`;
  }

  async function send(message) {
    try {
      const res = await chrome.runtime.sendMessage(message);
      return res || { ok: false, error: '扩展后台没有响应' };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  }

  function requestContext(platform) {
    return new Promise((resolve) => {
      const id = `ndb-${Date.now()}-${++contextSeq}-${Math.random().toString(36).slice(2)}`;
      const timer = setTimeout(() => {
        contextPending.delete(id);
        resolve({});
      }, 2500);
      contextPending.set(id, (payload) => {
        clearTimeout(timer);
        resolve(payload || {});
      });
      window.postMessage({ source: 'netdisk-bridge', type: 'request-context', id, platform }, '*');
    });
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== 'netdisk-bridge' || data.type !== 'context-response') return;
    const resolver = contextPending.get(data.id);
    if (resolver) {
      contextPending.delete(data.id);
      resolver(data.payload || {});
    }
  });

  function readXunleiFallback() {
    try {
      let credsKey = '';
      let creds = null;
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith('credentials_')) {
          try {
            const parsed = JSON.parse(localStorage.getItem(key) || 'null');
            if (parsed && parsed.access_token) {
              credsKey = key;
              creds = parsed;
              break;
            }
          } catch {
            // Ignore.
          }
        }
      }
      const raw = localStorage.getItem('deviceid') || '';
      const match = /(\w{32})/.exec(String(raw).split(',')[0] || String(raw));
      return {
        clientId: credsKey ? credsKey.slice('credentials_'.length) : '',
        credentials: creds ? { accessToken: creds.access_token || '', refreshToken: creds.refresh_token || '', expiresAt: creds.expires_at || '', userId: creds.user_id || '' } : null,
        deviceId: match ? match[0] : '',
        title: document.title,
      };
    } catch {
      return {};
    }
  }

  async function getPageContext(platform) {
    const payload = await requestContext(platform);
    const context = { href: location.href, title: document.title };
    if (platform === 'baidu') context.baidu = payload;
    else if (platform === 'xunlei') {
      const fallback = readXunleiFallback();
      context.xunlei = {
        ...fallback,
        ...(payload || {}),
        credentials: payload?.credentials || fallback.credentials,
        clientId: payload?.clientId || fallback.clientId,
        deviceId: payload?.deviceId || fallback.deviceId,
      };
      context.title = payload?.title || context.title;
    }
    return context;
  }

  function resetForPage(site) {
    state.platform = site.platform;
    state.label = site.label;
    state.title = '';
    state.share = null;
    state.files = [];
    state.search = '';
    state.warnings = [];
    state.hasFolders = false;
    state.loading = false;
    state.error = '';
    state.needPasscode = false;
    state.needLogin = false;
    state.usePageFiles = false;
    state.busyFile = null;
    state.loadUrl = location.href;
    state.passcode = readPasscodeFromUrl();
    if (!state.passcode) {
      try { state.passcode = sessionStorage.getItem(passcodeStorageKey()) || ''; } catch {
        state.passcode = '';
      }
    }
  }

  function syncSiteIfNeeded() {
    const site = detectSite();
    if (!site) {
      fab.style.display = 'none';
      if (state.open) closePanel();
      return null;
    }
    if (!state.platform) {
      resetForPage(site);
    } else if (state.platform !== site.platform) {
      resetForPage(site);
      if (state.open) closePanel();
    }
    fab.style.display = state.open ? 'none' : 'flex';
    return site;
  }

  function siteHome(platform) {
    return SITE_HOME[platform] || 'https://pan.baidu.com/';
  }

  function currentShareKey(platform) {
    try {
      const u = new URL(location.href);
      if (platform === 'tianyi') {
        const code = tianyiCodeFromHref(location.href);
        return code ? `tianyi:${code}` : '';
      }
      if (platform === 'mobile') {
        const id = mobileIdFromHref(location.href);
        return id ? `mobile:${id}` : '';
      }
      if (platform === 'baidu') {
        if (/^\/s\//.test(u.pathname)) {
          const id = u.pathname.split('/').filter(Boolean).pop() || '';
          return `baidu:${/^1(.{22})$/.test(id) ? id.slice(1) : id}`;
        }
        if (/^\/share\/init/.test(u.pathname)) return `baidu:${u.searchParams.get('surl') || ''}`;
        if (/^\/share\/link/.test(u.pathname)) return `baidu:${u.searchParams.get('shareid') || ''}:${u.searchParams.get('uk') || ''}`;
      } else {
        const m = /^\/(?:s|share)\/([^/?#]+)/.exec(u.pathname);
        if (m) return `${platform}:${m[1]}`;
      }
    } catch {
      // Ignore.
    }
    return '';
  }

  function markPanelOpen() {
    try {
      sessionStorage.setItem('ndb-open', JSON.stringify({ platform: state.platform, key: currentShareKey(state.platform), at: Date.now() }));
    } catch {
      // Ignore storage failures.
    }
  }

  function clearPanelOpen() {
    try {
      sessionStorage.removeItem('ndb-open');
    } catch {
      // Ignore.
    }
  }

  async function refreshMeta(options = {}) {
    const settingsRes = await send({ type: 'getSettings' });
    if (settingsRes.ok) state.settings = settingsRes.settings;
    const ping = await send({ type: 'helperPing' });
    state.helper = { online: Boolean(ping.online), version: ping.version || '' };
    if (state.helper.online) {
      const tasksRes = await send({ type: 'helperTasks' });
      if (tasksRes.ok) {
        for (const task of tasksRes.tasks || []) {
          if (task.state === 'queued' || task.state === 'downloading') state.tasks.set(task.id, task);
        }
      }
    }
    if (options.render !== false) renderAll();
  }

  async function loadShare(usePageFiles = false) {
    if (state.loading) return;
    const site = detectSite();
    if (!site) return;
    if (state.platform !== site.platform) resetForPage(site);
    state.loading = true;
    state.error = '';
    state.needPasscode = false;
    state.needLogin = false;
    state.notice = null;
    state.usePageFiles = usePageFiles;
    renderAll();

    const context = await getPageContext(site.platform);
    let passcode = state.passcode;
    if (!passcode && site.platform === 'baidu' && context.baidu?.pagePwd) passcode = context.baidu.pagePwd;
    if (passcode && passcode !== state.passcode) {
      state.passcode = passcode;
      try { sessionStorage.setItem(passcodeStorageKey(), passcode); } catch {
        // Ignore storage failures.
      }
    }
    const res = await send({
      type: 'resolveShare',
      platform: site.platform,
      url: location.href,
      passcode,
      context,
      usePageFiles,
    });
    state.loading = false;
    if (res.ok) {
      state.share = res.shareMeta;
      state.files = res.files || [];
      state.title = res.title || state.title || site.label;
      state.warnings = res.warnings || [];
      state.hasFolders = Boolean(res.hasFolders);
      state.error = '';
      state.needPasscode = false;
      state.needLogin = false;
      state.loadUrl = location.href;
      state.busyFile = null;
      state.search = '';
      renderAll();
    } else {
      state.share = null;
      state.files = [];
      state.error = res.error || '读取分享失败';
      state.needPasscode = Boolean(res.needPasscode);
      state.needLogin = Boolean(res.needLogin);
      renderAll();
    }
  }

  function renderNotice() {
    const el = panel.querySelector('#ndb-notice');
    if (!el) return;
    if (!state.notice) {
      el.className = 'ndb-notice';
      el.innerHTML = '';
      return;
    }
    el.className = 'ndb-notice has';
    el.innerHTML = `<div class="ndb-notice-item ${esc(state.notice.type || 'info')}">${esc(state.notice.text || '')}</div>`;
  }

  function setNotice(type, text) {
    state.notice = text ? { type, text } : null;
    renderNotice();
  }

  function renderProgress() {
    const el = panel.querySelector('#ndb-progress');
    if (!el) return;
    let html = '';
    const tasks = [...state.tasks.values()];
    if (tasks.length) {
      html += '<div class="ndb-progress-head">加速任务</div>';
      for (const task of tasks) {
        const active = task.state === 'queued' || task.state === 'downloading';
        const percent = task.total > 0 ? Math.max(0, Math.min(100, (task.downloaded / task.total) * 100)) : 0;
        const label = ({ queued: '等待中', downloading: '下载中', done: '已完成', error: '失败', canceled: '已取消' })[task.state] || task.state || '';
        html += `<div class="ndb-task">
          <div class="ndb-task-top">
            <div class="ndb-task-name">${esc(task.filename || '文件')}</div>
            <div class="ndb-task-state ${esc(task.state || '')}">${esc(label)}</div>
          </div>
          <div class="ndb-task-meta">
            <span>${formatBytes(task.downloaded || 0)}${task.total > 0 ? ' / ' + formatBytes(task.total) : ''}</span>
            ${task.speedBps ? `<span>${formatBytes(task.speedBps)}/s</span>` : ''}
            ${task.connections ? `<span>${task.connections} 连接</span>` : ''}
          </div>
          ${task.total > 0 ? `<div class="ndb-progress-bar"><span style="width:${percent.toFixed(1)}%"></span></div>` : ''}
          ${task.error ? `<div class="ndb-task-error">${esc(task.error)}</div>` : ''}
          <div class="ndb-task-actions">
            ${active ? `<button class="ndb-btn" data-action="task-cancel" data-id="${esc(task.id)}">取消</button>` : ''}
            ${task.state === 'done' ? `<button class="ndb-btn" data-action="task-reveal" data-id="${esc(task.id)}">显示位置</button>` : ''}
          </div>
        </div>`;
      }
    }
    const browserItems = [...state.browserDownloads.values()];
    if (browserItems.length) {
      html += '<div class="ndb-progress-head">浏览器下载</div>';
      for (const item of browserItems) {
        const percent = item.total > 0 ? Math.max(0, Math.min(100, (item.downloaded / item.total) * 100)) : 0;
        const label = ({ in_progress: '下载中', complete: '已完成', interrupted: '失败' })[item.state] || item.state || '';
        html += `<div class="ndb-task">
          <div class="ndb-task-top">
            <div class="ndb-task-name">${esc(item.filename || '文件')}</div>
            <div class="ndb-task-state ${item.state === 'complete' ? 'done' : item.state === 'interrupted' ? 'error' : ''}">${esc(label)}</div>
          </div>
          <div class="ndb-task-meta">
            <span>${formatBytes(item.downloaded || 0)}${item.total > 0 ? ' / ' + formatBytes(item.total) : ''}</span>
            <span>由 Chrome 下载</span>
          </div>
          ${item.total > 0 ? `<div class="ndb-progress-bar"><span style="width:${percent.toFixed(1)}%"></span></div>` : ''}
          ${item.error ? `<div class="ndb-task-error">${esc(item.error)}</div>` : ''}
        </div>`;
      }
    }
    el.innerHTML = html;
  }

  function renderBody() {
    if (state.loading) {
      return '<div class="ndb-empty"><span class="ndb-spinner"></span>正在读取分享…</div>';
    }
    if (state.needPasscode) {
      return `<div>
        ${state.error ? `<div class="ndb-error-box">${esc(state.error)}</div>` : ''}
        <div class="ndb-hint">这个分享需要提取码。输入后点击解锁。</div>
        <div class="ndb-passcode">
          <input id="ndb-passcode-input" type="text" maxlength="16" autocomplete="off" spellcheck="false" value="${esc(state.passcode || '')}" placeholder="输入提取码">
          <button class="ndb-btn ndb-btn-primary" data-action="passcode-submit">解锁</button>
        </div>
      </div>`;
    }
    if (state.error) {
      return `<div class="ndb-error-box">${esc(state.error)}
        <div class="ndb-error-actions">
          ${state.platform ? `<button class="ndb-btn" data-action="open-site">打开网盘首页</button>` : ''}
          <button class="ndb-btn ndb-btn-primary" data-action="refresh">重试</button>
        </div>
      </div>`;
    }
    if (!state.share) {
      return `<div class="ndb-empty">还没有读取分享信息。<div class="ndb-row-actions" style="justify-content:center"><button class="ndb-btn ndb-btn-primary" data-action="refresh">读取分享</button></div></div>`;
    }
    return renderShare();
  }

  function fileSearchText(file) {
    return [file.name, file.folder, file.path, file.meta?.pathFromRoot]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
  }

  function renderFilesSection() {
    const query = String(state.search || '').trim();
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    const matches = [];
    for (let i = 0; i < state.files.length; i++) {
      const hay = fileSearchText(state.files[i]);
      if (!terms.length || terms.every((term) => hay.includes(term))) {
        matches.push({ index: i, file: state.files[i] });
      }
    }
    if (!matches.length) {
      return `<div class="ndb-section-title">没有找到匹配的文件（0 / ${state.files.length}）</div>
        <div class="ndb-empty">换个关键词试试，或点搜索框右边的 × 清空。</div>`;
    }
    const title = terms.length
      ? `找到 ${matches.length} / ${state.files.length} 个文件`
      : `共 ${state.files.length} 个文件`;
    let html = `<div class="ndb-section-title">${title}</div>`;
    for (const { index, file } of matches) {
      const folder = file.folder ? `${file.folder} / ` : '';
      html += `<div class="ndb-file">
        <div class="ndb-file-main">
          <div class="ndb-file-name">${esc(file.name)}</div>
          <div class="ndb-file-meta">${formatBytes(file.size)}${folder ? ' · ' + esc(folder) : ''}</div>
        </div>
        <div class="ndb-file-actions">
          <button class="ndb-btn ndb-btn-primary" data-action="dl-helper" data-index="${index}" ${state.helper.online ? '' : 'disabled'} title="${state.helper.online ? '用本地加速助手多线程下载' : '加速助手未连接'}">高速</button>
          <button class="ndb-btn" data-action="dl-browser" data-index="${index}" title="交给 Chrome 下载">浏览器</button>
        </div>
      </div>`;
    }
    return html;
  }

  function renderFileList() {
    const el = panel.querySelector('#ndb-file-list');
    if (el) el.innerHTML = renderFilesSection();
  }

  function renderShare() {
    let html = '';
    if (state.warnings.length) {
      html += '<ul class="ndb-warnings">' + state.warnings.map((w) => `<li>${esc(w)}</li>`).join('') + '</ul>';
    }
    if (!state.helper.online) {
      html += '<div class="ndb-hint ndb-warning-text">未检测到本地加速助手，暂时只能使用浏览器下载。启动助手后可多线程提速。</div>';
    }
    if (state.platform === 'baidu') {
      html += '<div class="ndb-hint">百度首次下载会打开一个授权页面，请点击同意；之后不再询问。文件夹内容可在页面中打开后点「读取当前页」。</div>';
    }
    if (state.platform === 'xunlei') {
      html += '<div class="ndb-hint">迅雷分享需要临时转存后取直链，取链后会自动清理（可在设置中关闭）。</div>';
    }
    if (state.platform === 'quark' || state.platform === 'baidu') {
      html += '<div class="ndb-hint">部分文件会自动临时转存到你的网盘并在取链后清理。</div>';
    }
    if (state.platform === 'tianyi') {
      html += '<div class="ndb-hint">天翼云盘分享列表可直接读取；下载直链需要先登录天翼云盘。</div>';
    }
    if (state.platform === 'mobile') {
      html += '<div class="ndb-hint">移动云盘分享列表可直接读取；下载直链需要先登录移动云盘。</div>';
    }
    if (!state.files.length) {
      html += `<div class="ndb-empty">${state.hasFolders ? '这个分享的根目录里只有文件夹。请先在页面中打开文件夹，再点下面的「读取当前页」。' : '这个分享里没有可直接下载的文件。'}</div>`;
    } else {
      html += `<div class="ndb-search-wrap">
        <div class="ndb-search">
          <span class="ndb-search-icon" aria-hidden="true">🔍</span>
          <input id="ndb-search-input" type="text" inputmode="search" autocomplete="off" spellcheck="false" aria-label="搜索文件名或文件夹" placeholder="搜索文件名或文件夹…（空格分隔多个关键词）" value="${esc(state.search || '')}">
          <button type="button" class="ndb-search-clear" data-action="clear-search" title="清空搜索" aria-label="清空搜索">×</button>
        </div>
      </div>
      <div id="ndb-file-list">${renderFilesSection()}</div>`;
    }
    if (state.platform === 'baidu') {
      html += `<div class="ndb-row-actions">
        <button class="ndb-btn ndb-btn-ghost" data-action="read-page">读取当前页面文件夹</button>
        <span class="ndb-hint" style="margin:0">在页面中打开目标文件夹后再点</span>
      </div>`;
    }
    if (state.showSettings) {
      html += `<div class="ndb-settings">
        <label class="ndb-field">加速连接数 <input id="ndb-connections" type="number" min="1" max="128" value="${esc(state.settings.connections)}"></label>
        <label class="ndb-check"><input id="ndb-autocleanup" type="checkbox" ${state.settings.autoCleanup ? 'checked' : ''}><span>自动清理临时转存（推荐）</span></label>
        <label class="ndb-check"><input id="ndb-baidufast" type="checkbox" ${state.settings.baiduFastUA ? 'checked' : ''}><span>百度尝试高速 UA（可能下载失败）</span></label>
        <div class="ndb-hint">连接数越高速度通常越快，但过多可能被网盘限流。设置会立即保存。</div>
      </div>`;
    }
    return html;
  }

  function renderAll() {
    if (!state.open) {
      panel.hidden = true;
      panel.innerHTML = '';
      fab.style.display = detectSite() ? 'flex' : 'none';
      return;
    }
    const site = detectSite();
    if (!site) {
      closePanel();
      return;
    }
    fab.style.display = 'none';
    panel.hidden = false;
    panel.innerHTML = `
      <div class="ndb-header">
        <div class="ndb-header-main">
          <div class="ndb-title">${esc(state.title || state.label || '网盘直下')}</div>
          <div class="ndb-sub">${esc(state.label)} · 浏览器直下 / 多线程加速</div>
        </div>
        <div class="ndb-header-actions">
          <button class="ndb-icon-btn" data-action="refresh" title="刷新">↻</button>
          <button class="ndb-icon-btn" data-action="close" title="关闭">✕</button>
        </div>
      </div>
      <div id="ndb-notice" class="ndb-notice"></div>
      <div class="ndb-scroll">
        <div id="ndb-body">${renderBody()}</div>
        <div id="ndb-progress"></div>
      </div>
      <div class="ndb-footer">
        <span class="ndb-helper-dot ${state.helper.online ? 'ok' : 'off'}"></span>
        <span>${state.helper.online ? '提速助手 ' + esc(state.helper.version || '') : '提速助手未连接'}</span>
        <span class="ndb-spacer"></span>
        <button class="ndb-link" data-action="recheck-helper">重新检测</button>
        <button class="ndb-link" data-action="toggle-settings">${state.showSettings ? '收起设置' : '设置'}</button>
      </div>`;
    renderNotice();
    renderProgress();
  }

  async function openPanel() {
    const site = detectSite();
    if (!site) return;
    if (state.platform !== site.platform) resetForPage(site);
    const identityChanged = location.href !== state.loadUrl || state.platform !== site.platform;
    state.open = true;
    markPanelOpen();
    await refreshMeta({ render: false });
    if (identityChanged) {
      resetForPage(site);
    }
    renderAll();
    await pollOnce();
    if (!state.share && !state.loading) loadShare(false);
  }

  function closePanel() {
    state.open = false;
    state.busyFile = null;
    clearPanelOpen();
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    renderAll();
  }

  async function startDownload(index, mode) {
    if (state.busyFile !== null) {
      setNotice('info', '正在准备上一个下载，请稍候…');
      return;
    }
    const file = state.files[index];
    if (!file || !state.share) return;
    state.busyFile = index;
    setNotice('info', '正在准备下载…');
    const platform = state.platform;
    const context = await getPageContext(platform);
    const res = await send({
      type: 'startDownload',
      platform,
      share: state.share,
      file,
      mode,
      context,
    });
    state.busyFile = null;
    if (!res.ok) {
      if (res.needPasscode || res.needLogin) {
        state.error = res.error || (res.needPasscode ? '需要提取码' : '需要登录');
        state.needPasscode = Boolean(res.needPasscode);
        state.needLogin = Boolean(res.needLogin);
        renderAll();
        if (state.needPasscode) {
          setTimeout(() => {
            const input = panel.querySelector('#ndb-passcode-input');
            if (input) input.focus();
          }, 0);
        }
      } else {
        setNotice('error', res.error || '下载失败');
      }
      return;
    }
    if (res.mode === 'helper') {
      state.tasks.set(res.taskId, {
        id: res.taskId,
        filename: res.filename || file.name,
        state: 'queued',
        downloaded: 0,
        total: 0,
        speedBps: 0,
        error: '',
      });
      setNotice(res.note ? 'info' : 'ok', res.note || '已开始高速下载');
      schedulePoll(300);
    } else if (res.mode === 'browser') {
      state.browserDownloads.set(res.downloadId, {
        id: res.downloadId,
        filename: res.filename || file.name,
        state: 'in_progress',
        downloaded: 0,
        total: 0,
        error: '',
      });
      setNotice(res.note ? 'info' : 'ok', res.note || '已交给浏览器下载');
      schedulePoll(300);
    } else {
      setNotice('ok', res.note || '已开始下载');
    }
    renderProgress();
  }

  function schedulePoll(delay) {
    if (pollTimer) return;
    pollTimer = setTimeout(async () => {
      pollTimer = null;
      await pollOnce();
    }, delay);
  }

  async function pollOnce() {
    if (!state.open) return;
    const helperActive = [...state.tasks.values()].some((t) => t.state === 'queued' || t.state === 'downloading');
    const browserActive = [...state.browserDownloads.values()].some((t) => t.state === 'in_progress');
    if (!helperActive && !browserActive) {
      renderProgress();
      return;
    }
    if (helperActive) {
      const res = await send({ type: 'helperTasks' });
      if (res.ok) {
        const ids = new Set();
        for (const task of res.tasks || []) {
          ids.add(task.id);
          if (state.tasks.has(task.id)) state.tasks.set(task.id, task);
        }
        for (const [id, task] of [...state.tasks.entries()]) {
          if ((task.state === 'queued' || task.state === 'downloading') && !ids.has(id)) {
            state.tasks.set(id, { ...task, state: 'error', error: task.error || '加速助手已重启或任务已丢失' });
          }
        }
      } else {
        for (const [id, task] of [...state.tasks.entries()]) {
          if (task.state === 'queued' || task.state === 'downloading') {
            state.tasks.set(id, { ...task, state: 'error', error: res.error || '加速助手未响应' });
          }
        }
      }
    }
    if (browserActive) {
      for (const [id, item] of [...state.browserDownloads.entries()]) {
        if (item.state !== 'in_progress') continue;
        const res = await send({ type: 'getBrowserDownload', id });
        if (res.ok) {
          state.browserDownloads.set(id, {
            ...item,
            state: res.state,
            downloaded: res.bytesReceived || 0,
            total: res.totalBytes || 0,
            error: res.error || '',
            filename: res.filename || item.filename,
          });
        }
      }
    }
    renderProgress();
    const stillActive = [...state.tasks.values()].some((t) => t.state === 'queued' || t.state === 'downloading')
      || [...state.browserDownloads.values()].some((t) => t.state === 'in_progress');
    if (stillActive) schedulePoll(1000);
  }

  async function handleChange(event) {
    const target = event.target;
    if (!target || !target.id) return;
    let patch = null;
    if (target.id === 'ndb-connections') {
      const value = Number(target.value);
      if (!Number.isFinite(value) || value < 1 || value > 128) {
        target.value = state.settings.connections;
        return;
      }
      patch = { connections: Math.round(value) };
    } else if (target.id === 'ndb-autocleanup') {
      patch = { autoCleanup: target.checked };
    } else if (target.id === 'ndb-baidufast') {
      patch = { baiduFastUA: target.checked };
    }
    if (!patch) return;
    const res = await send({ type: 'saveSettings', settings: patch });
    if (res.ok) {
      state.settings = res.settings;
      setNotice('ok', '设置已保存');
    } else {
      setNotice('error', res.error || '保存设置失败');
    }
  }

  shadow.addEventListener('change', (event) => { handleChange(event).catch(() => {}); });

  shadow.addEventListener('input', (event) => {
    const target = event.target;
    if (!target || target.id !== 'ndb-search-input') return;
    state.search = target.value;
    renderFileList();
  });

  shadow.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target && event.target.id === 'ndb-passcode-input') {
      event.preventDefault();
      const action = panel.querySelector('[data-action="passcode-submit"]');
      if (action) action.click();
    }
    if (event.key === 'Escape' && event.target && event.target.id === 'ndb-search-input') {
      event.preventDefault();
      state.search = '';
      event.target.value = '';
      renderFileList();
      event.target.focus();
    }
  });

  shadow.addEventListener('click', async (event) => {
    const target = event.target instanceof Element ? event.target.closest('[data-action]') : null;
    if (!target) return;
    const action = target.getAttribute('data-action');
    if (action === 'close') return closePanel();
    if (action === 'clear-search') {
      state.search = '';
      const input = panel.querySelector('#ndb-search-input');
      if (input) {
        input.value = '';
        input.focus();
      }
      renderFileList();
      return;
    }
    if (action === 'refresh') {
      if (state.loading) return;
      refreshMeta({ render: false }).then(() => loadShare(false)).catch(() => {});
      return;
    }
    if (action === 'read-page') {
      if (state.loading) return;
      loadShare(true);
      return;
    }
    if (action === 'passcode-submit') {
      const input = panel.querySelector('#ndb-passcode-input');
      const code = input ? input.value.trim() : '';
      if (!code) {
        setNotice('warn', '请输入提取码');
        return;
      }
      state.passcode = code;
      try { sessionStorage.setItem(passcodeStorageKey(), code); } catch {
        // Ignore.
      }
      loadShare(false);
      return;
    }
    if (action === 'open-site') {
      try { window.open(siteHome(state.platform), '_blank', 'noopener,noreferrer'); } catch {
        // Ignore.
      }
      return;
    }
    if (action === 'toggle-settings') {
      state.showSettings = !state.showSettings;
      renderAll();
      return;
    }
    if (action === 'recheck-helper') {
      const ping = await send({ type: 'helperPing' });
      state.helper = { online: Boolean(ping.online), version: ping.version || '' };
      renderAll();
      return;
    }
    if (action === 'dl-helper' || action === 'dl-browser') {
      const index = Number(target.getAttribute('data-index'));
      if (!Number.isInteger(index)) return;
      startDownload(index, action === 'dl-helper' ? 'helper' : 'browser').catch((err) => {
        state.busyFile = null;
        setNotice('error', err?.message || String(err));
      });
      return;
    }
    if (action === 'task-cancel') {
      const id = target.getAttribute('data-id');
      if (!id) return;
      const res = await send({ type: 'helperCancel', id });
      if (!res.ok) setNotice('error', res.error || '取消失败');
      schedulePoll(200);
      return;
    }
    if (action === 'task-reveal') {
      const id = target.getAttribute('data-id');
      if (!id) return;
      const res = await send({ type: 'helperReveal', id });
      if (!res.ok) setNotice('error', res.error || '显示位置失败');
      return;
    }
  });

  fab.addEventListener('click', () => {
    openPanel().catch((err) => {
      state.open = true;
      state.error = err?.message || String(err);
      renderAll();
    });
  });

  state.open = false;
  const initialSite = detectSite();
  if (initialSite) {
    resetForPage(initialSite);
    fab.style.display = 'flex';
    try {
      const remembered = JSON.parse(sessionStorage.getItem('ndb-open') || 'null');
      if (remembered && remembered.platform === state.platform && remembered.key && remembered.key === currentShareKey(state.platform)) {
        setTimeout(() => {
          openPanel().catch(() => {});
        }, 350);
      }
    } catch {
      // Ignore storage failures.
    }
  } else {
    fab.style.display = 'none';
  }

  setInterval(() => {
    const site = detectSite();
    if (!site) {
      if (fab.style.display !== 'none') fab.style.display = 'none';
      if (state.open) closePanel();
      return;
    }
    if (state.platform !== site.platform) {
      resetForPage(site);
      if (state.open) closePanel();
      fab.style.display = 'flex';
    } else {
      const loadedIdentity = shareIdentity(site.platform, state.loadUrl);
      const currentIdentity = shareIdentity(site.platform, location.href);
      if (loadedIdentity && currentIdentity && loadedIdentity !== currentIdentity) {
        resetForPage(site);
        if (state.open) closePanel();
        fab.style.display = 'flex';
        return;
      }
      if (fab.style.display === 'none' && !state.open) fab.style.display = 'flex';
    }
  }, 1200);
})();
