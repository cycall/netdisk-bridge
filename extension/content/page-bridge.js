(function () {
  'use strict';
  function readBaidu() {
    try {
      const localsApi = window.locals;
      let locals = {};
      try {
        if (localsApi && typeof localsApi.dump === 'function') locals = localsApi.dump() || {};
        else if (window.__DISK_SHARE_V2_LOCALS__) locals = window.__DISK_SHARE_V2_LOCALS__;
      } catch {
        locals = {};
      }
      const yun = window.yunData || {};
      const pathParts = location.pathname.split('/').filter(Boolean);
      let surl = pathParts[pathParts.length - 1] || '';
      if (/^1(.{22})$/.test(surl)) surl = surl.slice(1);
      let pagePwd = '';
      try {
        pagePwd = localStorage.getItem(`${surl}_pwd`) || localStorage.getItem(`1${surl}_pwd`) || '';
      } catch {
        pagePwd = '';
      }
      // window.locals.dump() returns entries shaped like { value: ... } on the current
      // Baidu share page. Unwrap those before using them; yunData/HTML locals are plain.
      const unwrap = (value) => (value && typeof value === 'object' && !Array.isArray(value) && 'value' in value ? value.value : value);
      const mapFiles = (arr) => {
        const list = Array.isArray(arr) ? arr : (Array.isArray(unwrap(arr)) ? unwrap(arr) : []);
        return list.map((f) => ({
          fs_id: unwrap(f.fs_id ?? f.fsid ?? f.fid),
          server_filename: unwrap(f.server_filename || f.filename || f.name),
          isdir: unwrap(f.isdir),
          size: unwrap(f.size),
          path: unwrap(f.path),
          md5: unwrap(f.md5),
        }));
      };
      return {
        shareid: unwrap(locals.shareid) ?? unwrap(yun.shareid),
        share_uk: unwrap(locals.share_uk) ?? unwrap(yun.share_uk),
        bdstoken: unwrap(locals.bdstoken) ?? unwrap(yun.bdstoken) ?? '',
        uk: unwrap(locals.uk) ?? unwrap(yun.uk),
        loginstate: unwrap(locals.loginstate) ?? unwrap(yun.loginstate),
        sekey: unwrap(locals.sekey) || unwrap(locals.currentSekey) || window.currentSekey || window.cache?.list?.config?.params?.sekey || '',
        currentSekey: window.currentSekey || unwrap(locals.currentSekey) || '',
        jsToken: window.jsToken || unwrap(locals.jsToken) || '',
        file_list: mapFiles(locals.file_list),
        pagePwd,
        title: document.title,
        href: location.href,
      };
    } catch (err) {
      return { error: String(err?.message || err) };
    }
  }

  function readXunlei() {
    try {
      let credsKey = '';
      let creds = null;
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (!key || !key.startsWith('credentials_')) continue;
          try {
            const value = JSON.parse(localStorage.getItem(key) || 'null');
            if (value && value.access_token) {
              credsKey = key;
              creds = value;
              break;
            }
          } catch {
            // Try another entry.
          }
        }
      } catch {
        creds = null;
      }
      let deviceId = '';
      try {
        const raw = localStorage.getItem('deviceid') || '';
        const match = /(\w{32})/.exec(String(raw).split(',')[0] || String(raw));
        if (match) deviceId = match[0];
      } catch {
        deviceId = '';
      }
      return {
        clientId: credsKey ? credsKey.slice('credentials_'.length) : '',
        credentials: creds ? {
          accessToken: creds.access_token || '',
          refreshToken: creds.refresh_token || '',
          expiresAt: creds.expires_at || '',
          userId: creds.user_id || '',
        } : null,
        deviceId,
        title: document.title,
        href: location.href,
      };
    } catch (err) {
      return { error: String(err?.message || err) };
    }
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== 'netdisk-bridge' || data.type !== 'request-context') return;
    let payload = {};
    try {
      if (data.platform === 'baidu') payload = readBaidu();
      else if (data.platform === 'xunlei') payload = readXunlei();
      else payload = { title: document.title, href: location.href };
    } catch (err) {
      payload = { error: String(err?.message || err) };
    }
    window.postMessage({ source: 'netdisk-bridge', type: 'context-response', id: data.id, payload }, '*');
  });
})();
