// Capture Set-Cookie values that the browser refuses to persist for third-party fetches.
// Netdisk CDNs (notably Quark's __pugs) require these cookies to authorize a download.

const captured = new Map(); // platform -> Map(name -> { value, host })

const API_HOSTS = {
  quark: ['drive-pc.quark.cn', 'drive-social-api.quark.cn', 'drive.quark.cn'],
  uc: ['pc-api.uc.cn', 'drive.uc.cn'],
  xunlei: ['api-pan.xunlei.com', 'xluser-ssl.xunlei.com'],
  baidu: ['pan.baidu.com'],
  tianyi: ['api.cloud.189.cn', 'cloud.189.cn', 'h5.cloud.189.cn'],
  mobile: ['share-kd-njs.yun.139.com', 'yun.139.com', 'personal-kd-njs.yun.139.com'],
};

let installed = false;

function platformForHost(host) {
  for (const [platform, hosts] of Object.entries(API_HOSTS)) {
    if (hosts.some((h) => host === h || host.endsWith('.' + h))) return platform;
  }
  return '';
}

function parseSetCookie(raw) {
  const semi = raw.indexOf(';');
  const pair = (semi >= 0 ? raw.slice(0, semi) : raw).trim();
  const eq = pair.indexOf('=');
  if (eq <= 0) return null;
  const name = pair.slice(0, eq).trim();
  const value = pair.slice(eq + 1).trim();
  if (!name || value === '') return null;
  return { name, value };
}

export function installCookieCapture() {
  if (installed) return;
  installed = true;
  const urls = Object.values(API_HOSTS).flat().map((host) => `https://${host}/*`);
  const onHeaders = (details) => {
    try {
      const host = new URL(details.url).hostname;
      const platform = platformForHost(host);
      if (!platform) return;
      let map = captured.get(platform);
      if (!map) {
        map = new Map();
        captured.set(platform, map);
      }
      for (const header of details.responseHeaders || []) {
        if ((header.name || '').toLowerCase() !== 'set-cookie') continue;
        for (const raw of String(header.value || '').split('\n')) {
          const parsed = parseSetCookie(raw);
          if (parsed) map.set(parsed.name, { value: parsed.value, host });
        }
      }
    } catch {
      // Never let cookie capture break network handling.
    }
  };
  try {
    chrome.webRequest.onHeadersReceived.addListener(onHeaders, { urls }, ['responseHeaders', 'extraHeaders']);
  } catch {
    try {
      chrome.webRequest.onHeadersReceived.addListener(onHeaders, { urls }, ['responseHeaders']);
    } catch {
      // Observation-only webRequest is unavailable; downloads that need captured cookies may fail.
    }
  }
}

export function capturedCookieHeader(platform) {
  const map = captured.get(platform);
  if (!map) return '';
  return [...map].map(([name, item]) => `${name}=${item.value}`).join('; ');
}

export function capturedCookieNames(platform) {
  const map = captured.get(platform);
  return map ? [...map.keys()] : [];
}

export function clearCapturedCookies(platform) {
  if (platform) captured.delete(platform);
  else captured.clear();
}
