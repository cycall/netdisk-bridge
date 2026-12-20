import { UA } from '../../config.js';
import { BridgeError, getErrorText, randomHex, requestJson, sleep } from '../util.js';
import { md5 } from '../md5.js';

const API = 'https://api-pan.xunlei.com/drive/v1';
const CAPTCHA_URL = 'https://xluser-ssl.xunlei.com/v1/shield/captcha/init';
const DEFAULT_CLIENT_ID = 'Xqp0kJBXWhwaTpB6';
const CLIENT_VERSION = '1.92.89';
const CLIENT_SALTS = [
  'q1FLg',
  'OECaw0higFYs7qCdOWvMEe',
  '1UQvF/CWht+RATnmBnyakvJFHL1jaAb8MRYvdVHQLZ',
  'OV+xWBsbnAehPNmDEUnjcVT',
  'bbuvyCYHdJwBOtJ8Cdeg',
  '9ROgxnyRfQInpATpkchBTZW',
  'vXA2EpRk8',
  'oEd',
  'QCBQwX/',
  'P5NlYzyVtGjJUI/dIzi+SOL+mf0Wl17',
  '7GRbxu7OmpasI841c66J',
  'PEVQN9w+A4wRbGoX',
  'CJ3yz0fu1kqhPDOyL438W',
  'tD75Q',
];

let fallbackDeviceId = '';

export function parseShareUrl(url) {
  const u = new URL(url);
  const match = /^\/s\/([0-9A-Za-z_-]+)/.exec(u.pathname);
  if (!match) throw new BridgeError('当前页面不是迅雷云盘分享链接');
  return {
    shareId: match[1],
    passcode: u.searchParams.get('pwd') || u.searchParams.get('pass_code') || u.searchParams.get('code') || '',
    shareUrl: `https://pan.xunlei.com/s/${match[1]}`,
  };
}

function getCredentials(context) {
  const c = context?.xunlei?.credentials;
  if (!c || !c.accessToken) return null;
  return c;
}

function getDeviceId(context) {
  const fromPage = context?.xunlei?.deviceId;
  if (fromPage) return fromPage;
  if (!fallbackDeviceId) fallbackDeviceId = randomHex(16);
  return fallbackDeviceId;
}

function captchaSign(clientId, clientVersion, host, deviceId, timestamp) {
  let current = clientId + clientVersion + host + deviceId + timestamp;
  for (const salt of CLIENT_SALTS) current = md5(current + salt);
  return '1.' + current;
}

async function createSession(context) {
  const creds = getCredentials(context);
  const clientId = context?.xunlei?.clientId || DEFAULT_CLIENT_ID;
  const deviceId = getDeviceId(context);
  const timestamp = String(Date.now());
  const body = {
    client_id: clientId,
    action: 'get:/drive/v1/share',
    device_id: deviceId,
    meta: {
      username: '',
      phone_number: '',
      email: '',
      package_name: 'pan.xunlei.com',
      client_version: CLIENT_VERSION,
      captcha_sign: captchaSign(clientId, CLIENT_VERSION, 'pan.xunlei.com', deviceId, timestamp),
      timestamp,
      user_id: '0',
    },
  };
  const headers = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'X-Client-Id': clientId,
    'X-Client-Version': CLIENT_VERSION,
    'X-Device-Id': deviceId,
  };
  const res = await requestJson(CAPTCHA_URL, { method: 'POST', headers, body: JSON.stringify(body) });
  const data = res.data;
  if (!data?.captcha_token) throw new BridgeError(getErrorText(data, '获取迅雷验证令牌失败'));
  let accessToken = creds?.accessToken || '';
  if (/^Bearer\s+/i.test(accessToken)) accessToken = accessToken.replace(/^Bearer\s+/i, '');
  return {
    creds,
    clientId,
    deviceId,
    token: data.captcha_token,
    authorization: accessToken ? `Bearer ${accessToken}` : '',
  };
}

function unwrap(data) {
  if (data && data.data && typeof data.data === 'object' && !data.share_status && !data.files && !data.file_list) return data.data;
  return data || {};
}

function arrayValue(value) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return [];
  if (Array.isArray(value.list)) return value.list;
  if (Array.isArray(value.files)) return value.files;
  return [];
}

function getItems(data) {
  return arrayValue(unwrap(data).files).filter((item) => item && getItemId(item) && getItemName(item));
}

function getItemId(item) {
  return item?.id || item?.file_id || item?.fileId || '';
}

function getItemName(item) {
  return item?.name || item?.file_name || item?.fileName || '未命名文件';
}

function getItemSize(item) {
  return Number(item?.size || item?.file_size || item?.fileSize || 0);
}

function isFolder(item) {
  return item?.kind === 'drive#folder' || item?.kind === 'folder' || item?.type === 'folder' || item?.file_category === 'FOLDER' || item?.is_dir === true || item?.isDir === true || item?.is_folder === true;
}

function getInlineDownloadUrl(item) {
  if (!item || typeof item !== 'object') return '';
  const direct = item.web_content_link || item.download_url || item.downloadUrl || item.play_url || item.playUrl || '';
  if (direct) return direct;
  const links = item.links;
  if (!links || typeof links !== 'object') return '';
  for (const name of ['download', 'download_url', 'downloadUrl', 'web_content_link', 'url', 'play_url', 'playUrl']) {
    const value = links[name];
    if (typeof value === 'string' && /^https?:\/\//i.test(value)) return value;
    if (value && typeof value === 'object') {
      const nested = getInlineDownloadUrl(value);
      if (nested) return nested;
    }
  }
  return '';
}

function getField(data, names) {
  const payload = unwrap(data);
  const containers = [payload, payload.params, payload.task, payload.result, payload.data];
  if (payload.task && typeof payload.task === 'object') {
    containers.push(payload.task.params, payload.task.result);
  }
  if (payload.result && typeof payload.result === 'object') {
    containers.push(payload.result.params, payload.result.result);
  }
  for (const container of containers) {
    if (!container || typeof container !== 'object') continue;
    for (const name of names) {
      if (container[name] !== undefined && container[name] !== null) return container[name];
    }
  }
  return '';
}

function firstRestoreFileId(value) {
  if (!value) return '';
  if (Array.isArray(value)) return value.length ? firstRestoreFileId(value[0]) : '';
  if (typeof value === 'object') {
    const values = Object.keys(value).map((key) => value[key]);
    return values.length ? firstRestoreFileId(values[0]) : '';
  }
  if (typeof value !== 'string') return String(value);
  const text = value.trim();
  if (!text) return '';
  if (text[0] === '{' || text[0] === '[') {
    try {
      return firstRestoreFileId(JSON.parse(text));
    } catch {
      return '';
    }
  }
  return text;
}

function parseRestoreFileMap(value) {
  if (!value) return {};
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text || text[0] !== '{') return {};
    try {
      return parseRestoreFileMap(JSON.parse(text));
    } catch {
      return {};
    }
  }
  if (typeof value !== 'object' || Array.isArray(value)) return {};
  const result = {};
  for (const [sourceId, restored] of Object.entries(value)) {
    const restoredId = firstRestoreFileId(restored);
    if (restoredId) result[sourceId] = restoredId;
  }
  return result;
}

function getRestoreFileMap(data, rootIds) {
  const result = parseRestoreFileMap(getField(data, ['trace_file_ids', 'restore_file_ids']));
  const direct = firstRestoreFileId(getField(data, ['file_id', 'restore_file_id']));
  if (direct && rootIds.length === 1 && !result[rootIds[0]]) result[rootIds[0]] = direct;
  if (!Object.keys(result).length && rootIds.length === 1) {
    const first = firstRestoreFileId(getField(data, ['trace_file_ids', 'restore_file_ids']));
    if (first) result[rootIds[0]] = first;
  }
  return result;
}

function mergeRestoreFileMap(target, source) {
  for (const [key, value] of Object.entries(source || {})) {
    if (value) target[key] = value;
  }
  return target;
}

function getRestoreStatus(data) {
  return String(getField(data, ['restore_status', 'phase_type', 'task_status', 'status', 'phase']) || '').toUpperCase();
}

function isRestoreComplete(status) {
  return status === 'RESTORE_COMPLETE' || status === 'PHASE_TYPE_COMPLETE' || status === 'COMPLETE';
}

function isRestoreError(status) {
  return status === 'RESTORE_ERROR' || status === 'PHASE_TYPE_ERROR' || status === 'ERROR' || status === 'FAILED' || status.includes('ERROR');
}

function getRestoreTaskId(data) {
  return getField(data, ['restore_task_id', 'task_id', 'id']);
}

function getPassCodeToken(data) {
  const payload = unwrap(data);
  return payload.pass_code_token || payload.share_info?.pass_code_token || '';
}

function getShareTitle(data, fallback) {
  const payload = unwrap(data);
  const info = payload.share_info || payload.info || {};
  return info.name || info.title || payload.name || payload.title || fallback;
}

function getNextPageToken(data) {
  const payload = unwrap(data);
  return payload.next_page_token || payload.page_token_next || '';
}

function mapXunleiError(data, status, fallback) {
  const code = data?.error_code ?? data?.code ?? data?.errno;
  if (status === 401 || status === 403 || code === 16 || data?.error === 'unauthenticated' || code === 401) {
    throw new BridgeError('需要登录迅雷云盘：请先在当前网页登录账号，再点刷新', { needLogin: true, code: code ?? status });
  }
  if (code === 9 || /captcha|验证码|验证令牌/i.test(String(data?.error_description || data?.message || ''))) {
    throw new BridgeError('迅雷验证令牌过期，正在重试', { captcha: true, code: 9 });
  }
  const message = data?.error_description || data?.errmsg || data?.error_message || data?.message || data?.error || getErrorText(data, fallback);
  throw new BridgeError(`${message}${code !== undefined && code !== 0 ? `（${code}）` : ''}`, { code });
}

async function xRequest(session, method, path, { params, body, timeout = 25000 } = {}) {
  const url = new URL(API + path);
  for (const [key, value] of Object.entries(params || {})) {
    if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
  }
  const headers = {
    Accept: 'application/json, text/plain, */*',
    'X-Client-Id': session.clientId,
    'X-Client-Version': CLIENT_VERSION,
    'X-Device-Id': session.deviceId,
    'X-Captcha-Token': session.token,
  };
  if (session.authorization) headers.Authorization = session.authorization;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await requestJson(url.toString(), {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    timeout,
  });
  const data = res.data;
  if (!data) throw new BridgeError(`迅雷接口返回异常（HTTP ${res.status}）`);
  if (res.status >= 400 || data.error || (data.error_code !== undefined && String(data.error_code) !== '0') || (data.errno !== undefined && String(data.errno) !== '0')) {
    mapXunleiError(data, res.status, '迅雷接口请求失败');
  }
  return data;
}

async function withSessionRetry(context, fn) {
  let session = await createSession(context);
  try {
    return await fn(session);
  } catch (err) {
    if (err instanceof BridgeError && err.captcha) {
      session = await createSession(context);
      return await fn(session);
    }
    throw err;
  }
}

async function listSharePage(session, shareId, { parentId, passCode, passCodeToken, pageToken }) {
  const params = {
    share_id: shareId,
    limit: 100,
    space: '',
    thumbnail_size: 'SIZE_MEDIUM',
    scene: 'NORMAL',
  };
  if (parentId) {
    params.parent_id = parentId;
    params.pass_code_token = passCodeToken;
    if (pageToken) params.page_token = pageToken;
  } else {
    params.pass_code = passCode || '';
    if (passCodeToken) params.pass_code_token = passCodeToken;
    if (pageToken) params.page_token = pageToken;
  }
  return xRequest(session, 'GET', parentId ? '/share/detail' : '/share', { params });
}

export async function resolveShare({ url, passcode, context }) {
  const parsed = parseShareUrl(url);
  const finalPasscode = passcode || parsed.passcode || '';
  return withSessionRetry(context, async (session) => {
    let passCodeToken = '';
    const title = context?.title || parsed.shareId;
    const files = [];
    const warnings = [];
    let truncated = false;
    const seenDirs = new Set();
    const shareMeta = {
      platform: 'xunlei',
      shareId: parsed.shareId,
      passcode: finalPasscode,
      shareUrl: parsed.shareUrl,
      passCodeToken: '',
      title,
    };

    async function listFolder(parentId, relDir, rootItem, depth, isRoot) {
      if (depth > 6) {
        truncated = true;
        return;
      }
      if (seenDirs.has(parentId)) return;
      seenDirs.add(parentId);
      let pageToken = '';
      while (true) {
        let data;
        try {
          data = await listSharePage(session, parsed.shareId, {
            parentId: isRoot ? '' : parentId,
            passCode: finalPasscode,
            passCodeToken,
            pageToken,
          });
        } catch (err) {
          if (err instanceof BridgeError && err.needLogin) throw err;
          if (isRoot) throw err;
          warnings.push(`文件夹「${relDir || '根目录'}」读取失败：${err?.message || err}`);
          return;
        }
        const status = data.share_status;
        if (status && String(status).toUpperCase() !== 'OK') {
          const text = String(data.share_status_text || status);
          if (/PASSCODE|PASSWORD|提取码|密码/i.test(text)) {
            throw new BridgeError('迅雷分享需要提取码，请填写后再试', { needPasscode: true });
          }
          throw new BridgeError(text);
        }
        passCodeToken = getPassCodeToken(data) || passCodeToken;
        shareMeta.passCodeToken = passCodeToken;
        if (isRoot) shareMeta.title = getShareTitle(data, shareMeta.title);
        const items = getItems(data);
        for (const item of items) {
          const id = getItemId(item);
          const name = getItemName(item);
          if (isFolder(item)) {
            const nextRoot = isRoot ? item : rootItem;
            const dir = relDir ? `${relDir}/${name}` : name;
            if (depth < 6) await listFolder(id, dir, nextRoot, depth + 1, false);
            else truncated = true;
          } else {
            const root = isRoot ? item : rootItem;
            const rootId = getItemId(root);
            const rootName = getItemName(root);
            const pathFromRoot = root && isFolder(root) ? `${relDir}/${name}` : name;
            files.push({
              id: String(id),
              name,
              size: getItemSize(item),
              folder: relDir,
              isDir: false,
              meta: {
                parentId,
                folderId: parentId,
                rootId: String(rootId),
                rootName,
                rootIsFolder: isFolder(root),
                pathFromRoot,
                directUrl: getInlineDownloadUrl(item),
              },
            });
            if (files.length >= 1000) {
              truncated = true;
              return;
            }
          }
        }
        const next = getNextPageToken(data);
        if (!next || next === pageToken) break;
        pageToken = next;
      }
    }

    await listFolder('', '', null, 0, true);
    if (!files.length) throw new BridgeError('这个分享里没有可下载的文件（或文件夹为空）');
    if (truncated) warnings.push(`文件较多，只列出了前 ${files.length} 个文件`);
    return {
      platform: 'xunlei',
      title: shareMeta.title,
      files,
      warnings,
      shareMeta,
    };
  });
}

async function listUserFiles(session, parentId) {
  const items = [];
  let pageToken = '';
  for (let page = 0; page < 100; page++) {
    const params = { parent_id: parentId, limit: 100, space: '' };
    if (pageToken) params.page_token = pageToken;
    const data = await xRequest(session, 'GET', '/files', { params });
    items.push(...getItems(data));
    const next = getNextPageToken(data);
    if (!next || next === pageToken) break;
    pageToken = next;
  }
  return items;
}

async function collectRestoredFolder(session, parentId, path, result) {
  const items = await listUserFiles(session, parentId);
  for (const item of items) {
    const id = getItemId(item);
    if (!id) continue;
    if (isFolder(item)) {
      await collectRestoredFolder(session, id, `${path}${getItemName(item)}/`, result);
    } else {
      result.push({ item, path });
      if (result.length > 4000) throw new BridgeError('转存后的文件数量过多，已停止查找');
    }
  }
}

async function waitRestoreTask(session, initialData, rootIds) {
  const fileMap = getRestoreFileMap(initialData, rootIds);
  let status = getRestoreStatus(initialData);
  if (isRestoreComplete(status) && rootIds.every((id) => fileMap[id])) return fileMap;
  if (isRestoreError(status)) throw new BridgeError('迅雷转存失败');
  const taskId = getRestoreTaskId(initialData);
  if (!taskId) {
    if (rootIds.every((id) => fileMap[id])) return fileMap;
    throw new BridgeError('迅雷转存接口没有返回任务信息');
  }
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    const data = await xRequest(session, 'GET', `/tasks/${encodeURIComponent(taskId)}`);
    mergeRestoreFileMap(fileMap, getRestoreFileMap(data, rootIds));
    status = getRestoreStatus(data);
    if (isRestoreComplete(status) && rootIds.every((id) => fileMap[id])) return fileMap;
    if (isRestoreError(status)) throw new BridgeError(getErrorText(unwrap(data), '迅雷转存失败'));
  }
  throw new BridgeError('迅雷转存超时，请稍后重试');
}

async function restoreRoots(session, share, rootIds) {
  if (!session.creds) {
    throw new BridgeError('迅雷分享文件需要先登录账号并临时转存；请先登录迅雷网页版', { needLogin: true });
  }
  let data;
  try {
    data = await xRequest(session, 'POST', '/share/restore', {
      body: {
        parent_id: '',
        share_id: share.shareId,
        pass_code_token: share.passCodeToken,
        ancestor_ids: [],
        file_ids: rootIds,
        specify_parent_id: true,
      },
    });
  } catch (err) {
    if (err instanceof BridgeError) throw err;
    throw new BridgeError(`迅雷转存失败：${err?.message || err}`);
  }
  return waitRestoreTask(session, data, rootIds);
}

async function getUserFileUrl(session, fileId) {
  let data = await xRequest(session, 'GET', `/files/${encodeURIComponent(fileId)}`, { params: { space: '', usage: 'CONSUME' } });
  let info = unwrap(data).file_info || unwrap(data).info || unwrap(data).file || unwrap(data);
  let url = getInlineDownloadUrl(info);
  if (!url) {
    data = await xRequest(session, 'GET', `/files/${encodeURIComponent(fileId)}`);
    info = unwrap(data).file_info || unwrap(data).info || unwrap(data).file || unwrap(data);
    url = getInlineDownloadUrl(info);
  }
  if (!url) throw new BridgeError('迅雷转存后没有返回下载地址');
  return url;
}

async function prepareWithSession(session, share, file, settings) {
  if (file.meta?.directUrl) {
    return {
      url: file.meta.directUrl,
      filename: file.name,
      size: file.size,
      headers: { Referer: 'https://pan.xunlei.com/' },
    };
  }
  try {
    const data = await xRequest(session, 'GET', '/share/file_info', {
      params: {
        share_id: share.shareId,
        file_id: file.id,
        pass_code: share.passcode || '',
        pass_code_token: share.passCodeToken || '',
        folder_id: file.meta?.folderId || '',
        space: '',
        scene: 'NORMAL',
      },
    });
    const payload = unwrap(data);
    const info = payload.file_info || payload.info || payload;
    const url = getInlineDownloadUrl(info);
    if (url) {
      return {
        url,
        filename: getItemName(info) || file.name,
        size: getItemSize(info) || file.size,
        headers: { Referer: 'https://pan.xunlei.com/' },
      };
    }
  } catch (err) {
    if (err instanceof BridgeError && err.needLogin) throw err;
    if (err instanceof BridgeError && err.captcha) throw err;
    // Fall through to the transfer path.
  }

  const rootIds = [...new Set([file.meta?.rootId].filter(Boolean))];
  if (!rootIds.length) throw new BridgeError('迅雷分享文件信息不完整');
  const map = await restoreRoots(session, share, rootIds);
  const restoredRootId = map[rootIds[0]];
  if (!restoredRootId) throw new BridgeError('迅雷转存完成但没有返回文件映射');
  try {
    let restoredFileId = restoredRootId;
    if (file.meta?.rootIsFolder) {
      const records = [];
      await collectRestoredFolder(session, restoredRootId, `${file.meta.rootName || ''}/`, records);
      const found = records.find((record) => `${record.path}${getItemName(record.item)}` === file.meta.pathFromRoot);
      if (!found) throw new BridgeError('转存后的文件与分享内容不一致，已停止下载');
      restoredFileId = getItemId(found.item);
    }
    const url = await getUserFileUrl(session, restoredFileId);
    const autoCleanup = settings?.autoCleanup !== false;
    return {
      url,
      filename: file.name,
      size: file.size,
      headers: { Referer: 'https://pan.xunlei.com/' },
      note: autoCleanup ? '已临时转存到迅雷，下载完成后自动清理' : '文件已临时转存到迅雷（自动清理已关闭）',
      cleanup: autoCleanup ? { rootId: restoredRootId } : null,
    };
  } catch (err) {
    try {
      await xRequest(session, 'POST', '/files:batchDelete', { body: { ids: [restoredRootId], space: '' } });
    } catch {
      // Best-effort cleanup of a failed preparation.
    }
    throw err;
  }
}

export async function cleanupDownload({ cleanup, context }) {
  const rootId = cleanup?.rootId;
  if (!rootId) return;
  const xunlei = context?.xunlei;
  if (!xunlei?.credentials?.accessToken) {
    throw new BridgeError('迅雷登录状态已失效，无法自动清理临时转存文件');
  }
  try {
    await withSessionRetry({ xunlei }, async (session) => {
      await xRequest(session, 'POST', '/files:batchDelete', { body: { ids: [rootId], space: '' } });
    });
  } catch (err) {
    if (err instanceof BridgeError) throw err;
    throw new BridgeError(`自动清理迅雷临时转存文件失败：${err?.message || err}`);
  }
}

export async function prepareDownload({ share, file, context, settings }) {
  return withSessionRetry(context, (session) => prepareWithSession(session, share, file, settings));
}

export const apiUa = {
  origin: 'https://pan.xunlei.com',
  referer: 'https://pan.xunlei.com/',
  domains: ['api-pan.xunlei.com', 'xluser-ssl.xunlei.com'],
};

export function match(url) {
  try {
    const host = new URL(url).hostname;
    return /(^|\.)xunlei\.com$/.test(host) && /^\/s\//.test(new URL(url).pathname);
  } catch {
    return false;
  }
}
