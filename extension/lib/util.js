export class BridgeError extends Error {
  constructor(message, extra = {}) {
    super(message);
    this.name = 'BridgeError';
    Object.assign(this, extra);
  }
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function isHttpUrl(value) {
  return /^https?:\/\//i.test(String(value || ''));
}

export function b64(value) {
  const text = String(value || '');
  try {
    return btoa(text);
  } catch {
    return btoa(unescape(encodeURIComponent(text)));
  }
}

export function randomHex(bytes = 16) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function sanitizeFilename(name) {
  let out = String(name || 'download.bin');
  out = out.replace(/[\\/:*?"<>|]/g, '_').replace(/[\x00-\x1f]/g, '_').trim().replace(/[. ]+$/g, '');
  if (!out) out = 'download.bin';
  if (out.length > 180) {
    const dot = out.lastIndexOf('.');
    const ext = dot > 0 && out.length - dot <= 16 ? out.slice(dot) : '';
    out = out.slice(0, 180 - ext.length) + ext;
  }
  return out;
}

export function formatBytes(n) {
  const value = Number(n) || 0;
  if (value < 1024) return `${value} B`;
  if (value < 1048576) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1073741824) return `${(value / 1048576).toFixed(1)} MB`;
  return `${(value / 1073741824).toFixed(2)} GB`;
}

export function qs(params) {
  const url = new URLSearchParams();
  for (const [key, value] of Object.entries(params || {})) {
    if (value === undefined || value === null) continue;
    url.set(key, String(value));
  }
  return url.toString();
}

export async function requestJson(url, options = {}) {
  const { method = 'GET', headers = {}, body, timeout = 25000 } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  let response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body,
      credentials: 'include',
      signal: controller.signal,
      redirect: 'follow',
    });
    const text = await response.text();
    let data;
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = null;
    }
    return { status: response.status, url: response.url, data, text, response };
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new BridgeError('网络请求超时');
    }
    throw new BridgeError(`网络请求失败：${err?.message || err}`);
  } finally {
    clearTimeout(timer);
  }
}

export function textFromPageHtml(html) {
  return /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html || '')?.[1]?.trim() || '';
}

export function getErrorText(data, fallback = '请求失败') {
  if (!data) return fallback;
  if (typeof data === 'string') return data.slice(0, 200);
  return data.message || data.msg || data.error_description || data.errmsg || data.show_msg || fallback;
}

export function normPath(path) {
  return String(path || '').replace(/^\/+|\/+$/g, '');
}
