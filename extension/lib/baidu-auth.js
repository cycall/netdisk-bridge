import { BridgeError, sleep } from './util.js';

const TOKEN_KEY = 'baiduOAuthToken';
const EXPIRE_KEY = 'baiduOAuthExpiresAt';
const CLIENT_ID = 'omiOnr2tYnN9vSyDErcVFWpPU2mZA7YO';
const AUTH_URL = `https://openapi.baidu.com/oauth/2.0/authorize?response_type=token&scope=basic,netdisk&client_id=${CLIENT_ID}&redirect_uri=oob&confirm_login=0`;

let pendingAuth = null;

export async function getCachedBaiduToken() {
  const stored = await chrome.storage.local.get([TOKEN_KEY, EXPIRE_KEY]);
  const token = stored[TOKEN_KEY] || '';
  const expiresAt = Number(stored[EXPIRE_KEY] || 0);
  if (token && expiresAt > Date.now() + 30000) return token;
  return '';
}

export async function clearBaiduToken() {
  await chrome.storage.local.remove([TOKEN_KEY, EXPIRE_KEY]);
}

function parseToken(url) {
  const match = /[?&#]access_token=([^&#]+)/.exec(url || '');
  if (!match) return null;
  let token;
  try {
    token = decodeURIComponent(match[1]);
  } catch {
    token = match[1];
  }
  const expMatch = /[?&#]expires_in=(\d+)/.exec(url || '');
  const expiresIn = expMatch ? Number(expMatch[1]) : 30 * 24 * 3600;
  return { token, expiresIn };
}

async function waitForToken(tabId) {
  const deadline = Date.now() + 180000;
  while (Date.now() < deadline) {
    let tab;
    try {
      tab = await chrome.tabs.get(tabId);
    } catch {
      throw new BridgeError('百度授权页面已关闭，授权未完成');
    }
    const found = parseToken(tab.url || '');
    if (found) {
      await chrome.storage.local.set({
        [TOKEN_KEY]: found.token,
        [EXPIRE_KEY]: Date.now() + found.expiresIn * 1000 - 60000,
      });
      try { await chrome.tabs.remove(tabId); } catch {
        // The tab may already be closed.
      }
      return found.token;
    }
    if (/[?&#]error=/.test(tab.url || '')) {
      throw new BridgeError('百度授权失败或被取消');
    }
    await sleep(600);
  }
  try { await chrome.tabs.remove(tabId); } catch {
    // Ignore.
  }
  throw new BridgeError('百度授权超时，请重新点击下载');
}

export async function ensureBaiduToken() {
  const cached = await getCachedBaiduToken();
  if (cached) return cached;
  if (pendingAuth) return pendingAuth;
  pendingAuth = (async () => {
    const tab = await chrome.tabs.create({ url: AUTH_URL, active: true });
    return waitForToken(tab.id);
  })().finally(() => {
    pendingAuth = null;
  });
  return pendingAuth;
}
