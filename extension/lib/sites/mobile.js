import { UA } from '../../config.js';
import { BridgeError, getErrorText, randomHex, requestJson } from '../util.js';
import { md5 } from '../md5.js';

const SHARE_API = 'https://share-kd-njs.yun.139.com/yun-share/richlifeApp/devapp/IOutLink/getOutLinkInfoV6';
const DOWNLOAD_API = 'https://share-kd-njs.yun.139.com/yun-share/richlifeApp/devapp/IOutLink/dlFromOutLinkV3';
const API_HEADERS = {
  Accept: 'application/json, text/plain, */*',
  'Content-Type': 'application/json',
  Origin: 'https://yun.139.com',
  Referer: 'https://yun.139.com/',
};
const DOWNLOAD_HEADERS = {
  'User-Agent': UA.browser,
  Referer: 'https://yun.139.com/',
};

function isOk(value) {
  return value === 0 || value === '0';
}

function shareErrorMessage(data, fallback) {
  const code = String(data?.resultCode || data?.code || '');
  if (code === '9188') return '提取码非法';
  if (code === '200000401' || /鉴权失败|登录/.test(String(data?.desc || ''))) return '需要登录移动云盘';
  return data?.desc || getErrorText(data, fallback);
}

export function parseShareUrl(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new BridgeError('无效的移动云盘分享链接');
  }
  if (!/(^|\.)(yun|caiyun)\.139\.com$/i.test(u.hostname)) {
    throw new BridgeError('当前页面不是移动云盘分享链接');
  }
  const hash = u.hash || '';
  const hashQueryIndex = hash.indexOf('?');
  const hashPath = hashQueryIndex >= 0 ? hash.slice(0, hashQueryIndex) : hash;
  const hashParams = new URLSearchParams(hashQueryIndex >= 0 ? hash.slice(hashQueryIndex + 1) : '');
  let linkId = '';
  const hashMatch = /\/w\/i\/([A-Za-z0-9]+)/.exec(hashPath)
    || /\/m\/i\/([A-Za-z0-9]+)/.exec(hashPath)
    || /\/i\/([A-Za-z0-9]+)/.exec(hashPath);
  if (hashMatch) linkId = hashMatch[1];
  if (!linkId) linkId = u.searchParams.get('linkId') || hashParams.get('linkId') || '';
  if (!linkId) {
    const match = /[?&]linkId=([A-Za-z0-9]+)/i.exec(u.href);
    if (match) linkId = match[1];
  }
  if (!linkId) throw new BridgeError('当前页面不是移动云盘分享链接');
  const passcode = u.searchParams.get('pwd')
    || u.searchParams.get('passcode')
    || u.searchParams.get('code')
    || hashParams.get('pwd')
    || hashParams.get('passcode')
    || hashParams.get('code')
    || '';
  return { linkId, passcode, shareUrl: u.href };
}

async function getOutLinkInfo(linkId, passcode, pCaID = 'root', bNum = 1, eNum = 200) {
  const body = {
    getOutLinkInfoReq: {
      linkID: linkId,
      passwd: passcode || '',
      pCaID,
      bNum,
      eNum,
      srtDr: 1,
      caSrt: '',
      coSrt: '',
    },
  };
  const res = await requestJson(SHARE_API, {
    method: 'POST',
    headers: API_HEADERS,
    body: JSON.stringify(body),
    timeout: 30000,
  });
  const data = res.data;
  if (!data) throw new BridgeError('移动云盘没有返回分享信息');
  if (!isOk(data.resultCode)) {
    const code = String(data.resultCode || '');
    if (code === '9188') throw new BridgeError('这个移动云盘分享需要提取码', { needPasscode: true, code });
    if (code === '200000401' || /鉴权失败|登录/.test(String(data.desc || ''))) {
      throw new BridgeError('移动云盘需要登录', { needLogin: true, code });
    }
    throw new BridgeError(shareErrorMessage(data, '读取移动云盘分享失败'), { code });
  }
  const payload = data.data || {};
  return {
    raw: data,
    caLst: Array.isArray(payload.caLst) ? payload.caLst : [],
    coLst: Array.isArray(payload.coLst) ? payload.coLst : [],
    count: Number(payload.nodNum || 0),
    nextPageCursor: payload.nextPageCursor || '',
    title: payload.lkName || payload.title || '',
  };
}

async function walkFolder(linkId, passcode, pCaID, relDir, depth, state, seenFolders) {
  if (depth > 6) {
    state.warnings.push(`文件夹层级较深，部分子目录未展开（${relDir || '/'}）`);
    return;
  }
  const key = `${pCaID}`;
  if (seenFolders.has(key)) return;
  seenFolders.add(key);
  let bNum = 1;
  try {
    while (bNum <= 10000) {
      const page = await getOutLinkInfo(linkId, passcode, pCaID, bNum, 200);
      if (page.title && !state.title) state.title = page.title;
      if (page.caLst.length) state.hasFolders = true;
      for (const item of page.coLst) {
        if (state.files.length >= 2000) {
          state.truncated = true;
          return;
        }
        const id = item.coID || item.contentID || item.id || '';
        if (!id) continue;
        state.files.push({
          id: String(id),
          name: item.coName || item.contentName || '未命名',
          size: Number(item.coSize ?? item.contentSize ?? 0),
          folder: relDir,
          meta: {
            path: item.path || `${pCaID}/${id}`,
            coID: String(id),
            linkId,
          },
        });
      }
      const folders = page.caLst
        .map((item) => ({
          id: String(item.caID || item.id || ''),
          name: item.caName || item.name || '未命名',
        }))
        .filter((item) => item.id);
      for (const folder of folders) {
        const subDir = relDir ? `${relDir}/${folder.name}` : folder.name;
        await walkFolder(linkId, passcode, folder.id, subDir, depth + 1, state, seenFolders);
        if (state.files.length >= 2000) {
          state.truncated = true;
          return;
        }
      }
      const got = page.caLst.length + page.coLst.length;
      const more = page.nextPageCursor
        || (got >= 200 && (!page.count || bNum - 1 + got < page.count));
      if (!more || !got) break;
      bNum += 200;
    }
  } catch (err) {
    if (relDir) throw err;
    throw err;
  }
}

export async function resolveShare({ url, passcode }) {
  const parsed = parseShareUrl(url);
  const finalPasscode = passcode || parsed.passcode || '';
  const state = {
    files: [],
    warnings: [],
    hasFolders: false,
    truncated: false,
    title: '',
  };
  await walkFolder(parsed.linkId, finalPasscode, 'root', '', 0, state, new Set());
  if (!state.files.length) throw new BridgeError('这个移动云盘分享里没有可下载的文件（或文件夹为空）');
  if (state.truncated) state.warnings.push('文件较多，只列出了前 2000 个文件');
  return {
    platform: 'mobile',
    title: state.title || '移动云盘分享',
    files: state.files,
    warnings: state.warnings,
    hasFolders: state.hasFolders,
    shareMeta: {
      platform: 'mobile',
      linkId: parsed.linkId,
      passcode: finalPasscode,
      title: state.title || '移动云盘分享',
      shareUrl: parsed.shareUrl,
    },
  };
}

async function getMobileCookies() {
  if (typeof chrome === 'undefined' || !chrome.cookies?.getAll) return new Map();
  const map = new Map();
  for (const query of [{ domain: '139.com' }, { url: 'https://yun.139.com/' }]) {
    try {
      const list = await chrome.cookies.getAll(query);
      for (const cookie of list || []) {
        if (cookie?.name) map.set(cookie.name, cookie.value || '');
      }
    } catch {
      // Try the other cookie query.
    }
  }
  return map;
}

function decodeAccount(authorization) {
  if (!authorization) return '';
  let raw = String(authorization).replace(/^Basic\s+/i, '').trim();
  try {
    if (/%[0-9a-f]{2}/i.test(raw)) raw = decodeURIComponent(raw);
  } catch {
    // Keep the raw cookie if it is not URL-encoded.
  }
  let decoded = '';
  try {
    decoded = atob(raw);
  } catch {
    return '';
  }
  const first = decoded.split('|')[0];
  const parts = first.split(':');
  return parts.length >= 2 ? parts[1] : (parts[0] || '');
}

function formatBeijingTime(date) {
  return new Date(date.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
}

function mobileSign(body, time, key) {
  const encoded = encodeURIComponent(JSON.stringify(body));
  const sorted = encoded.split('').sort().join('');
  const first = md5(btoa(sorted));
  const second = md5(`${time}:${key}`);
  return md5(first + second).toUpperCase();
}

async function mobileAuth() {
  const cookies = await getMobileCookies();
  const authorization = cookies.get('authorization') || cookies.get('Authorization') || '';
  if (!authorization) {
    throw new BridgeError('需要登录移动云盘才能下载：请先在移动云盘网页登录，再刷新分享页', { needLogin: true });
  }
  let account = decodeAccount(authorization);
  const accountEncrypted = cookies.get('ORCHES-I-ACCOUNT-ENCRYPT') || '';
  if (!account && accountEncrypted) {
    try {
      const decoded = atob(accountEncrypted);
      account = decoded.split('|')[0].split(':')[1] || decoded;
    } catch {
      // Keep the empty account and fail with a useful login error below.
    }
  }
  if (!account) {
    throw new BridgeError('无法读取移动云盘账号信息：请重新登录移动云盘后再试', { needLogin: true });
  }
  return {
    account,
    authorization,
    skey: cookies.get('skey') || cookies.get('mcloud-skey') || '',
    authToken: cookies.get('auth_token') || cookies.get('authToken') || '',
    accountEncrypted,
  };
}

export async function prepareDownload({ share, file }) {
  const path = file.meta?.path || file.path || '';
  if (!path) throw new BridgeError('移动云盘文件路径不完整，请刷新分享页');
  const auth = await mobileAuth();
  const body = {
    dlFromOutLinkReqV3: {
      account: auth.account,
      linkID: share.linkId,
      coIDLst: { item: [path] },
    },
  };
  const time = formatBeijingTime(new Date());
  const key = randomHex(8);
  const sign = mobileSign(body, time, key);
  const headers = {
    ...API_HEADERS,
    Authorization: auth.authorization,
    Caller: 'web',
    'Cms-Device': 'default',
    'Inner-Hcy-Router-Https': '1',
    'Mcloud-Channel': '1000101',
    'Mcloud-Client': '10702',
    'Mcloud-Route': '001',
    'Mcloud-Sign': `${time},${key},${sign}`,
    'Mcloud-Skey': auth.skey,
    'Mcloud-Version': '7.13.3',
    'X-Deviceinfo': '||9|7.13.3|edge||||windows 10||zh-CN|||',
    'X-Huawei-ChannelSrc': '10000034',
    'X-Inner-Ntwk': '2',
    'X-M4c-Caller': 'PC',
    'X-M4c-Src': '10002',
    'X-M4c-Token': auth.authToken,
    'X-M4c-Account': auth.accountEncrypted,
    'X-SvcType': '1',
    'X-Yun-Api-Version': 'v1',
    'X-Yun-App-Channel': '10000034',
    'X-Yun-Channel-Source': '10000034',
    'X-Yun-Client-Info': '||9|7.13.3|edge||||windows 10||zh-CN|||',
    'X-Yun-Module-Type': '100',
    'X-Yun-Svc-Type': '1',
  };
  const res = await requestJson(DOWNLOAD_API, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    timeout: 30000,
  });
  const data = res.data;
  if (!data) throw new BridgeError('移动云盘没有返回下载地址');
  const code = String(data.resultCode || data.code || '');
  if (code === '200000401' || /鉴权失败|登录/.test(String(data.desc || ''))) {
    throw new BridgeError('移动云盘登录状态已失效：请重新登录移动云盘后再试', { needLogin: true, code });
  }
  if (code === '9188' || /提取码/.test(String(data.desc || ''))) {
    throw new BridgeError('移动云盘提取码错误或已失效', { needPasscode: true, code });
  }
  if (code && !isOk(code)) {
    throw new BridgeError(data.desc || '获取移动云盘下载地址失败', { code });
  }
  const payload = data.data || {};
  const downloadUrl = payload.redrUrl || payload.downloadUrl || payload.url || '';
  if (!downloadUrl) throw new BridgeError('移动云盘没有返回下载地址');
  return {
    url: String(downloadUrl).replace(/&amp;/g, '&'),
    filename: file.name || 'download.bin',
    size: Number(file.size || 0),
    headers: DOWNLOAD_HEADERS,
    cookieDomain: '139.com',
    note: '移动云盘直链已获取',
  };
}

export const apiUa = {
  origin: 'https://yun.139.com',
  referer: 'https://yun.139.com/',
  domains: ['share-kd-njs.yun.139.com', 'yun.139.com', 'personal-kd-njs.yun.139.com'],
};

export function match(url) {
  try {
    const u = new URL(url);
    if (!/(^|\.)(yun|caiyun)\.139\.com$/i.test(u.hostname)) return false;
    return /^\/(?:shareweb|link|sharewap)/.test(u.pathname)
      || /\/w\/i\//.test(u.hash || '')
      || /\/m\/i\//.test(u.hash || '');
  } catch {
    return false;
  }
}
