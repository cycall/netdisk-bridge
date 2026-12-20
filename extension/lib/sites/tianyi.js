import { UA } from '../../config.js';
import { BridgeError, getErrorText, qs, requestJson } from '../util.js';
import { md5 } from '../md5.js';

const API = 'https://api.cloud.189.cn';
const WEB = 'https://cloud.189.cn';
const API_HEADERS = {
  Accept: 'application/json;charset=UTF-8',
  Referer: 'https://cloud.189.cn/',
};
const DOWNLOAD_HEADERS = {
  'User-Agent': UA.browser,
  Referer: 'https://cloud.189.cn/',
};
const TOKEN_TTL_MS = 5 * 60 * 1000;
let tokenCache = { token: '', at: 0 };

function isOk(value) {
  return value === 0 || value === '0';
}

function shareErrorMessage(data, fallback) {
  const code = String(data?.res_code || data?.errorCode || '');
  if (code === 'ShareExpiredError') return '这个天翼云盘分享已过期';
  if (code === 'ShareNotFound' || code === 'FileNotFound') return '这个天翼云盘分享不存在或已经失效';
  return data?.res_message || data?.errorMsg || getErrorText(data, fallback);
}

export function parseShareUrl(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new BridgeError('无效的天翼云盘分享链接');
  }
  if (!/(^|\.)189\.cn$/i.test(u.hostname)) throw new BridgeError('当前页面不是天翼云盘分享链接');
  const path = u.pathname;
  let shareCode = '';
  let passcode = '';
  const pathMatch = /^\/t\/([A-Za-z0-9_-]+)/.exec(path) || /^\/s\/([A-Za-z0-9_-]+)/.exec(path);
  if (pathMatch) {
    shareCode = pathMatch[1];
    passcode = u.searchParams.get('code') || u.searchParams.get('pwd') || u.searchParams.get('passcode') || '';
  } else if (/^\/web\/share/.test(path)) {
    shareCode = u.searchParams.get('code') || '';
    passcode = u.searchParams.get('pwd') || u.searchParams.get('passcode') || '';
  }
  if (!shareCode) throw new BridgeError('当前页面不是天翼云盘分享链接');
  return { shareCode, passcode, shareUrl: u.href };
}

async function getShareInfo(shareCode) {
  const url = `${API}/open/share/getShareInfoByCodeV2.action?${qs({
    shareCode,
    noCache: String(Math.random()),
  })}`;
  const res = await requestJson(url, { headers: API_HEADERS, timeout: 30000 });
  const data = res.data;
  if (!data) throw new BridgeError('天翼云盘没有返回分享信息');
  if (!isOk(data.res_code)) throw new BridgeError(shareErrorMessage(data, '读取天翼云盘分享信息失败'));
  if (data.fileInfoAO && typeof data.fileInfoAO === 'object') {
    return { ...data, ...data.fileInfoAO };
  }
  return data;
}

async function checkAccessCode(shareCode, accessCode) {
  const res = await requestJson(`${API}/open/share/checkAccessCode.action`, {
    method: 'POST',
    headers: {
      ...API_HEADERS,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      shareCode,
      accessCode: accessCode || '',
      validateCode: '',
    }).toString(),
    timeout: 30000,
  });
  const data = res.data;
  if (data && data.shareId && (data.res_code === undefined || isOk(data.res_code))) return String(data.shareId);
  throw new BridgeError(
    data?.res_code && !isOk(data.res_code) ? (data.res_message || '提取码错误或已失效') : '提取码错误或已失效',
    { needPasscode: true, code: data?.res_code },
  );
}

async function listShareDir(shareId, folderId, shareMode, accessCode, pageNum = 1) {
  const params = {
    uuid: crypto.randomUUID(),
    shareId: String(shareId),
    fileId: String(folderId),
    shareMode: String(shareMode || 1),
    isFolder: 'true',
    iconOption: '5',
    pageSize: '200',
    pageNum: String(pageNum),
    accessCode: accessCode || '',
  };
  const res = await requestJson(`${API}/open/share/listShareDir.action?${qs(params)}`, {
    headers: API_HEADERS,
    timeout: 30000,
  });
  const data = res.data;
  if (!data) throw new BridgeError('天翼云盘没有返回文件列表');
  if (!isOk(data.res_code)) throw new BridgeError(shareErrorMessage(data, '读取天翼云盘文件列表失败'));
  const fileListAO = data.fileListAO || {};
  return {
    files: Array.isArray(fileListAO.fileList) ? fileListAO.fileList : [],
    folders: Array.isArray(fileListAO.folderList) ? fileListAO.folderList : [],
    count: Number(fileListAO.count || 0),
  };
}

function fileName(item) {
  return item.name || item.fileName || '未命名';
}

function fileId(item) {
  return String(item.id || item.fileId || '');
}

function fileSize(item) {
  return Number(item.size ?? item.fileSize ?? 0);
}

async function walkFolder(shareId, shareMode, accessCode, folderId, relDir, depth, state, seenFolders) {
  if (depth > 6) {
    state.warnings.push(`文件夹层级较深，部分子目录未展开（${relDir || '/'}）`);
    return;
  }
  const key = `${shareId}:${folderId}`;
  if (seenFolders.has(key)) return;
  seenFolders.add(key);
  let pageNum = 1;
  try {
    while (pageNum <= 50) {
      const page = await listShareDir(shareId, folderId, shareMode, accessCode, pageNum);
      const got = page.folders.length + page.files.length;
      if (page.folders.length) state.hasFolders = true;
      for (const item of page.files) {
        if (state.files.length >= 2000) {
          state.truncated = true;
          return;
        }
        const id = fileId(item);
        if (!id) continue;
        state.files.push({
          id,
          name: fileName(item),
          size: fileSize(item),
          folder: relDir,
          meta: {
            fileId: id,
            shareId: String(shareId),
            shareMode: String(shareMode || 1),
          },
        });
      }
      const folders = page.folders
        .map((item) => ({ id: fileId(item), name: fileName(item) }))
        .filter((item) => item.id);
      if (state.files.length >= 2000) {
        state.truncated = true;
        return;
      }
      for (const folder of folders) {
        const subDir = relDir ? `${relDir}/${folder.name}` : folder.name;
        await walkFolder(shareId, shareMode, accessCode, folder.id, subDir, depth + 1, state, seenFolders);
        if (state.files.length >= 2000) {
          state.truncated = true;
          return;
        }
      }
      if (!got || got < 200) break;
      if (page.count && pageNum * 200 >= page.count) break;
      pageNum += 1;
    }
  } catch (err) {
    if (relDir) throw err;
    throw err;
  }
}

export async function resolveShare({ url, passcode }) {
  const parsed = parseShareUrl(url);
  const finalPasscode = passcode || parsed.passcode || '';
  const info = await getShareInfo(parsed.shareCode);
  let shareId = info.shareId ? String(info.shareId) : '';
  const needPasscode = Number(info.needAccessCode) === 1;
  if (needPasscode || finalPasscode) {
    if (!finalPasscode) throw new BridgeError('这个天翼云盘分享需要提取码', { needPasscode: true });
    shareId = await checkAccessCode(parsed.shareCode, finalPasscode);
  }
  if (!shareId) shareId = info.fileId ? String(info.fileId) : '';
  if (!shareId) throw new BridgeError('无法读取天翼云盘分享 ID');
  const shareMode = String(info.shareMode || 1);
  const title = info.fileName || '天翼云盘分享';
  const state = {
    files: [],
    warnings: [],
    hasFolders: false,
    truncated: false,
  };
  if (info.isFolder) {
    if (!info.fileId) throw new BridgeError('无法读取天翼云盘分享文件夹');
    await walkFolder(shareId, shareMode, finalPasscode, String(info.fileId), '', 0, state, new Set());
  } else {
    const id = String(info.fileId || '');
    if (!id) throw new BridgeError('无法读取天翼云盘文件 ID');
    state.files.push({
      id,
      name: title,
      size: Number(info.fileSize || 0),
      folder: '',
      meta: { fileId: id, shareId, shareMode },
    });
  }
  if (!state.files.length) throw new BridgeError('这个天翼云盘分享里没有可下载的文件（或文件夹为空）');
  if (state.truncated) state.warnings.push('文件较多，只列出了前 2000 个文件');
  return {
    platform: 'tianyi',
    title,
    files: state.files,
    warnings: state.warnings,
    hasFolders: state.hasFolders,
    shareMeta: {
      platform: 'tianyi',
      shareCode: parsed.shareCode,
      shareId,
      fileId: String(info.fileId || ''),
      shareMode,
      passcode: finalPasscode,
      title,
      shareUrl: parsed.shareUrl,
    },
  };
}

async function getAccessToken() {
  if (tokenCache.token && Date.now() - tokenCache.at < TOKEN_TTL_MS) return tokenCache.token;
  const res = await requestJson(`${API}/open/oauth2/ssoH5.action`, {
    headers: {
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      Referer: 'https://cloud.189.cn/',
    },
    timeout: 20000,
  });
  const haystack = `${res.url || ''}\n${res.text || ''}`;
  const match = /accessToken=([^&"'\s<>]+)/i.exec(haystack);
  if (!match) {
    throw new BridgeError('需要登录天翼云盘才能下载：请先登录天翼云盘网页，然后刷新分享页', { needLogin: true });
  }
  const token = decodeURIComponent(match[1]);
  tokenCache = { token, at: Date.now() };
  return token;
}

export async function prepareDownload({ share, file }) {
  const shareId = String(file.meta?.shareId || share.shareId || '');
  const fileId = String(file.meta?.fileId || file.id || '');
  if (!shareId || !fileId) throw new BridgeError('天翼云盘文件信息不完整，请刷新分享页');
  const token = await getAccessToken();
  const timestamp = String(Date.now());
  const signSource = `AccessToken=${token}&Timestamp=${timestamp}&dt=1&fileId=${fileId}&shareId=${shareId}`;
  const signature = md5(signSource);
  const url = `${API}/open/file/getFileDownloadUrl.action?${qs({
    fileId,
    dt: '1',
    shareId,
  })}`;
  const res = await requestJson(url, {
    headers: {
      Accept: 'application/json;charset=UTF-8',
      Accesstoken: token,
      'Sign-Type': '1',
      Timestamp: timestamp,
      Signature: signature,
      Origin: 'https://h5.cloud.189.cn',
      Referer: 'https://h5.cloud.189.cn/',
    },
    timeout: 30000,
  });
  const data = res.data;
  if (!data) throw new BridgeError('天翼云盘没有返回下载地址');
  const code = String(data.errorCode || data.res_code || '');
  if (code === 'InvalidSessionKey' || code === 'InvalidAccessToken' || code === 'InvalidSignature') {
    tokenCache = { token: '', at: 0 };
    throw new BridgeError('天翼云盘登录状态已过期：请重新登录天翼云盘后再试', { needLogin: true, code });
  }
  if (code === 'ShareNotFoundFlatDir') {
    throw new BridgeError('这个天翼云盘分享的文件需要先转存到你的网盘后再下载', { code });
  }
  if (code && !isOk(code)) {
    throw new BridgeError(data.errorMsg || data.res_message || '获取天翼云盘下载地址失败', { code });
  }
  let downloadUrl = data.fileDownloadUrl || data.downloadUrl || '';
  if (!downloadUrl) throw new BridgeError('天翼云盘没有返回下载地址');
  downloadUrl = String(downloadUrl).replace(/&amp;/g, '&');
  if (downloadUrl.startsWith('//')) downloadUrl = `https:${downloadUrl}`;
  else if (!/^https?:\/\//i.test(downloadUrl)) downloadUrl = `https://${downloadUrl}`;
  return {
    url: downloadUrl,
    filename: file.name || 'download.bin',
    size: Number(file.size || 0),
    headers: DOWNLOAD_HEADERS,
    cookieDomain: '189.cn',
    note: '天翼云盘直链已获取',
  };
}

export const apiUa = {
  origin: 'https://cloud.189.cn',
  referer: 'https://cloud.189.cn/',
  domains: ['api.cloud.189.cn', 'cloud.189.cn', 'h5.cloud.189.cn', 'open.e.189.cn'],
};

export function match(url) {
  try {
    const u = new URL(url);
    if (!/(^|\.)189\.cn$/i.test(u.hostname)) return false;
    return /^\/t\//.test(u.pathname) || /^\/s\//.test(u.pathname) || /^\/web\/share/.test(u.pathname);
  } catch {
    return false;
  }
}
