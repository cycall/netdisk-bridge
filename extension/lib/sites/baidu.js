import { UA } from '../../config.js';
import { BridgeError, b64, getErrorText, qs, randomHex, requestJson, sleep, textFromPageHtml } from '../util.js';
import { getCookieValue } from '../cookies.js';
import { withTempApiHeaders } from '../dnr.js';
import { clearBaiduToken, ensureBaiduToken, getCachedBaiduToken } from '../baidu-auth.js';

const SHARE_HOST = 'https://pan.baidu.com';
const DOWNLOAD_HEADERS = {
  'User-Agent': UA.baiduDownload,
  Referer: 'https://pan.baidu.com/',
};

function downloadHeaders(settings) {
  return {
    'User-Agent': settings?.baiduFastUA ? UA.baiduFast : UA.baiduDownload,
    Referer: 'https://pan.baidu.com/',
  };
}

export function parseShareUrl(url) {
  const u = new URL(url);
  let shortId = '';
  let surl = '';
  let passcode = u.searchParams.get('pwd') || u.searchParams.get('passcode') || '';
  if (/^\/s\//.test(u.pathname)) {
    shortId = u.pathname.split('/').pop() || '';
    surl = /^1(.{22})$/.test(shortId) ? shortId.slice(1) : shortId;
  } else if (/^\/share\/init/.test(u.pathname)) {
    surl = u.searchParams.get('surl') || '';
    shortId = surl ? `1${surl}` : '';
  } else if (/^\/share\/link/.test(u.pathname)) {
    const uk = u.searchParams.get('uk') || '';
    const shareid = u.searchParams.get('shareid') || '';
    if (!shareid || !uk) throw new BridgeError('百度分享链接参数不完整');
    return {
      shareid: String(shareid),
      share_uk: String(uk),
      surl: '',
      shortId: '',
      passcode,
      shareUrl: url,
      directMeta: true,
    };
  } else {
    throw new BridgeError('当前页面不是百度网盘分享链接');
  }
  if (!shortId) throw new BridgeError('无法识别百度分享短链');
  return {
    shortId,
    surl,
    passcode,
    shareUrl: `${SHARE_HOST}/s/${shortId}`,
  };
}

function findMatchingBrace(text, start) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function extractLocals(html) {
  let m = /<script[^>]*id=["']locals-data["'][^>]*>([\s\S]*?)<\/script>/i.exec(html || '');
  if (m) {
    try {
      const data = JSON.parse(m[1]);
      if (data && typeof data === 'object') return data;
    } catch {
      // Try other shapes below.
    }
  }
  for (const mm of (html || '').matchAll(/<script[^>]*type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const data = JSON.parse(mm[1]);
      if (data && data.file_list) return data;
    } catch {
      // Not JSON.
    }
  }
  const idx = (html || '').indexOf('locals.mset(');
  if (idx >= 0) {
    const start = html.indexOf('{', idx);
    const end = findMatchingBrace(html, start);
    if (end > start) {
      try {
        return JSON.parse(html.slice(start, end + 1));
      } catch {
        // Unparseable.
      }
    }
  }
  return null;
}

function normalizeFile(item, folder = '') {
  const fsid = item.fs_id ?? item.fsid ?? item.fid ?? item.file_id;
  if (fsid === undefined || fsid === null || fsid === '') return null;
  const name = item.server_filename || item.filename || item.name || '未命名文件';
  const isdir = item.isdir === 1 || item.isdir === '1' || item.isdir === true;
  return {
    id: String(fsid),
    name,
    size: Number(item.size || 0),
    folder,
    isDir: isdir,
    meta: {
      fs_id: String(fsid),
      path: item.path || (folder ? `/${folder}/${name}` : `/${name}`),
      isdir,
    },
  };
}

async function verifyShare(surl, passcode) {
  const url = `${SHARE_HOST}/share/verify?${qs({
    surl,
    t: Date.now(),
    channel: 'chunlei',
    web: '1',
    app_id: '250528',
  })}`;
  const body = new URLSearchParams({ pwd: passcode, vcode: '', vcode_str: '' }).toString();
  const res = await requestJson(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json, text/plain, */*',
    },
    body,
  });
  const data = res.data;
  if (!data) throw new BridgeError('百度提取码验证失败');
  if (Number(data.errno) !== 0) {
    const message = getErrorText(data, '提取码验证失败');
    if (/提取码|密码|验证|passcode|password/i.test(message) || Number(data.errno) === -9) {
      throw new BridgeError('提取码不对，请重新输入', { needPasscode: true });
    }
    throw new BridgeError(message);
  }
  if (data.randsk) {
    try {
      await chrome.cookies.set({
        url: 'https://pan.baidu.com/',
        domain: '.baidu.com',
        path: '/',
        name: 'BDCLND',
        value: data.randsk,
        secure: true,
        httpOnly: true,
        sameSite: 'lax',
      });
    } catch {
      try {
        await chrome.cookies.set({ url: 'https://pan.baidu.com/', name: 'BDCLND', value: data.randsk, path: '/', secure: true });
      } catch {
        // Fetch should still have stored the Set-Cookie header.
      }
    }
  }
}

async function loadSharePage(parsed, passcode) {
  const url = parsed.directMeta ? parsed.shareUrl : `${SHARE_HOST}/s/${parsed.shortId}`;
  let res = await requestJson(url, {
    headers: { Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' },
    timeout: 30000,
  });
  let html = res.text || '';
  let data = extractLocals(html);
  if (data && !Array.isArray(data.file_list)) data = null;
  let finalUrl = res.url || url;

  if (!data) {
    if (!passcode) throw new BridgeError('这个百度分享需要提取码，请填写后再试', { needPasscode: true });
    if (!parsed.surl) throw new BridgeError('无法读取百度分享提取码参数，请刷新页面后重试');
    await verifyShare(parsed.surl, passcode);
    res = await requestJson(url, {
      headers: { Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' },
      timeout: 30000,
    });
    html = res.text || '';
    finalUrl = res.url || url;
    data = extractLocals(html);
    if (data && !Array.isArray(data.file_list)) data = null;
    if (!data) {
      if (/\/share\/init/.test(finalUrl) || /name=["']?pwd["']?/i.test(html)) {
        throw new BridgeError('提取码验证未通过，请重新输入', { needPasscode: true });
      }
      throw new BridgeError('百度分享页面解析失败：页面可能改版、链接已失效或需要登录');
    }
  }
  return { data, html, finalUrl, res };
}

async function baiduLogid() {
  const baiduid = await getCookieValue('BAIDUID', 'https://pan.baidu.com/');
  return baiduid ? b64(baiduid) : '';
}

async function listShareFolder(share, dir) {
  const logid = await baiduLogid();
  const url = `${SHARE_HOST}/share/list?${qs({
    uk: share.share_uk,
    shareid: share.shareid,
    order: 'time',
    desc: '1',
    showempty: '0',
    web: '1',
    page: '1',
    num: '100',
    dir,
    t: Date.now(),
    channel: 'chunlei',
    app_id: '250528',
    bdstoken: share.bdstoken || '',
    clienttype: '0',
    logid,
    view_mode: '1',
    sekey: share.sekey || '',
    is_from_web: 'true',
  })}`;
  const res = await requestJson(url, { headers: { Accept: 'application/json, text/plain, */*' } });
  const data = res.data;
  if (!data) throw new BridgeError('百度文件夹列表请求失败');
  if (Number(data.errno) !== 0) {
    throw new BridgeError(getErrorText(data, '读取百度文件夹失败') + (data.errno !== undefined ? `（${data.errno}）` : ''));
  }
  return data.list || [];
}

function makeShareMeta(data, parsed, passcode, context, title) {
  const ctx = context?.baidu || {};
  const sameShare = !ctx.shareid || String(ctx.shareid) === String(data.shareid);
  return {
    platform: 'baidu',
    shareid: String(data.shareid),
    share_uk: String(data.share_uk),
    surl: parsed.surl || '',
    shortId: parsed.shortId || '',
    bdstoken: (sameShare && ctx.bdstoken) || data.bdstoken || '',
    sekey: (sameShare && (ctx.sekey || ctx.currentSekey)) || data.sekey || data.currentSekey || '',
    jsToken: (sameShare && ctx.jsToken) || data.jsToken || '',
    loginstate: data.loginstate ?? ctx.loginstate ?? 0,
    uk: data.uk ?? ctx.uk ?? 0,
    passcode,
    shareUrl: parsed.shareUrl,
    title,
  };
}

export async function resolveShare({ url, passcode, context, usePageFiles }) {
  const parsed = parseShareUrl(url);
  const finalPasscode = passcode || parsed.passcode || '';

  if (usePageFiles) {
    const ctx = context?.baidu || {};
    if (!ctx.file_list || !Array.isArray(ctx.file_list) || !ctx.file_list.length) {
      throw new BridgeError('当前页面还没有可读取的文件列表，请刷新页面后再试');
    }
    if (!ctx.shareid || !ctx.share_uk) throw new BridgeError('当前页面的分享信息还不完整，请刷新后重试');
    const files = [];
    for (const item of ctx.file_list) {
      const normalized = normalizeFile(item, '');
      if (normalized && !normalized.isDir) files.push(normalized);
    }
    const meta = makeShareMeta(
      { shareid: ctx.shareid, share_uk: ctx.share_uk, bdstoken: ctx.bdstoken, sekey: ctx.sekey, jsToken: ctx.jsToken, loginstate: ctx.loginstate, uk: ctx.uk },
      parsed,
      finalPasscode,
      context,
      context?.title || '百度网盘分享',
    );
    meta.title = context?.title || meta.title;
    return {
      platform: 'baidu',
      title: meta.title,
      files,
      warnings: ['已读取当前页面文件夹'],
      hasFolders: false,
      shareMeta: meta,
    };
  }

  const loaded = await loadSharePage(parsed, finalPasscode);
  const data = loaded.data;
  if (!Array.isArray(data.file_list)) throw new BridgeError('百度分享页面里没有文件列表');
  const title = context?.title || textFromPageHtml(loaded.html) || '百度网盘分享';
  const meta = makeShareMeta(data, parsed, finalPasscode, context, title);
  meta.title = title;
  const files = [];
  const warnings = [];
  const folderNames = [];
  let hasFolders = false;
  let filesTruncated = false;
  let folderReadFailed = false;
  const seenDirs = new Set();

  function addFile(item, folder) {
    if (files.length >= 1000) {
      filesTruncated = true;
      return;
    }
    const normalized = normalizeFile(item, folder);
    if (normalized && !normalized.isDir) files.push(normalized);
  }

  async function walkFolder(dir, depth) {
    if (depth > 6) {
      filesTruncated = true;
      return;
    }
    if (seenDirs.has(dir)) return;
    seenDirs.add(dir);
    let list;
    try {
      list = await listShareFolder(meta, dir);
    } catch (err) {
      folderReadFailed = true;
      if (!warnings.some((x) => x.includes('文件夹'))) {
        warnings.push(`分享里的文件夹未能自动展开（${err?.message || err}）。请在页面中打开文件夹后点「读取当前页」`);
      }
      return;
    }
    const folder = dir.replace(/^\/+/, '');
    for (const item of list) {
      const name = item.server_filename || item.filename || item.name || '未命名';
      if (item.isdir === 1 || item.isdir === '1' || item.isdir === true) {
        const nextDir = `${dir.replace(/\/+$/, '')}/${name}`;
        if (depth < 6) await walkFolder(nextDir, depth + 1);
        else filesTruncated = true;
      } else {
        addFile(item, folder);
      }
      if (filesTruncated) return;
    }
  }

  for (const item of data.file_list) {
    const name = item.server_filename || '未命名';
    if (item.isdir === 1 || item.isdir === '1' || item.isdir === true) {
      hasFolders = true;
      folderNames.push(name);
      const dir = `/${name}`;
      await walkFolder(dir, 0);
    } else {
      addFile(item, '');
    }
  }

  if (filesTruncated) warnings.push(`文件较多，只列出了前 ${files.length} 个文件`);
  if (!files.length && !hasFolders) throw new BridgeError('这个分享里没有可下载的文件');

  return {
    platform: 'baidu',
    title,
    files,
    warnings,
    hasFolders,
    folderNames,
    shareMeta: meta,
  };
}

function isSizeLimitResponse(data) {
  if (!data) return false;
  if (Number(data.errno) === -20) return true;
  if (typeof data.list === 'string') return true;
  const msg = String(data.errmsg || data.show_msg || data.msg || '');
  return /保存到网盘|超过|超限|过大/.test(msg);
}

function mapBaiduError(data, fallback, token) {
  const errno = data?.errno;
  if (errno === 112) {
    throw new BridgeError('百度分享页面已过期，请刷新后重试', { code: errno });
  }
  if (errno === 9019 || errno === 111 || errno === 110 || /token.*(过期|无效)|invalid.*token/i.test(String(data?.errmsg || ''))) {
    throw new BridgeError('百度授权已过期，请重新点击下载并完成授权', { code: errno, tokenExpired: Boolean(token) });
  }
  if (errno === -9 || /提取码/.test(String(data?.errmsg || data?.show_msg || ''))) {
    throw new BridgeError('百度提取码验证失败，请重新输入', { needPasscode: true, code: errno });
  }
  if (errno === 31001 || /未登录|登录/.test(String(data?.errmsg || ''))) {
    throw new BridgeError('需要登录百度网盘：请先在当前网页登录账号', { needLogin: true, code: errno });
  }
  const message = getErrorText(data, fallback);
  throw new BridgeError(`${message}${errno !== undefined ? `（${errno}）` : ''}`, { code: errno });
}

function appendToken(url, token) {
  if (!token) return url;
  try {
    const u = new URL(url);
    u.searchParams.set('access_token', token);
    return u.toString();
  } catch {
    return url;
  }
}

async function fetchSign(share, logid) {
  const url = `${SHARE_HOST}/share/tplconfig?${qs({
    fields: 'sign,timestamp',
    channel: 'chunlei',
    web: '1',
    app_id: '250528',
    clienttype: '0',
    view_mode: '1',
    surl: `1${share.surl}`,
    bdstoken: share.bdstoken || '',
    logid,
  })}`;
  const res = await requestJson(url, { headers: { Accept: 'application/json, text/plain, */*' } });
  return res.data?.data || {};
}

async function directShareLink(share, file, token, logid, sign) {
  const form = new URLSearchParams({
    encrypt: '0',
    product: 'share',
    uk: share.share_uk,
    primaryid: share.shareid,
    fid_list: JSON.stringify([file.meta?.fs_id || file.id]),
  });
  if (share.sekey) form.set('extra', JSON.stringify({ sekey: share.sekey }));
  const url = `${SHARE_HOST}/api/sharedownload?${qs({
    channel: 'chunlei',
    clienttype: '0',
    web: '1',
    app_id: '250528',
    sign: sign.sign,
    timestamp: sign.timestamp,
    bdstoken: share.bdstoken || '',
    logid,
    jsToken: share.jsToken || '',
  })}`;
  const res = await requestJson(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json, text/plain, */*' },
    body: form.toString(),
    timeout: 30000,
  });
  const data = res.data;
  if (data && Number(data.errno) === 0 && Array.isArray(data.list) && data.list[0]?.dlink) {
    return { link: appendToken(data.list[0].dlink, token), info: data.list[0] };
  }
  return { data };
}

async function findSavedFileInFolder(file, token, dir) {
  const stem = file.name.replace(/\.[^.]+$/, '');
  for (let attempt = 0; attempt < 20; attempt++) {
    const url = `${SHARE_HOST}/rest/2.0/xpan/file?${qs({
      method: 'list',
      access_token: token,
      dir,
      order: 'time',
      desc: '1',
      start: '0',
      limit: '100',
      showempty: '0',
      web: '1',
    })}`;
    let data;
    try {
      const res = await withTempApiHeaders({ domains: ['pan.baidu.com'], ua: UA.baiduDownload }, () => requestJson(url, { headers: { Accept: 'application/json, text/plain, */*' } }));
      data = res.data;
    } catch {
      await sleep(1000);
      continue;
    }
    if (!data) {
      await sleep(1000);
      continue;
    }
    if (Number(data.errno) !== 0) {
      if ([111, 110, 9019].includes(Number(data.errno))) throw new BridgeError('百度授权已过期，请重新点击下载并完成授权', { tokenExpired: true, code: data.errno });
      throw new BridgeError(getErrorText(data, '读取百度网盘文件列表失败'));
    }
    const list = Array.isArray(data.list) ? data.list : [];
    const match = list.find((item) => {
      if (item.isdir === 1 || item.isdir === '1' || item.isdir === true) return false;
      if (Number(file.size) && Number(item.size) !== Number(file.size)) return false;
      const name = item.server_filename || '';
      if (name === file.name) return true;
      return name.startsWith(stem) && /\(\d+\)/.test(name) && (!/\.[^.]+$/.test(stem) || name.endsWith(file.name.slice(file.name.lastIndexOf('.'))));
    });
    if (match) return match;
    await sleep(1000);
  }
  throw new BridgeError('百度文件转存成功，但没有在临时目录中找到它，请重试');
}

async function createTempFolder(token) {
  const folderPath = `/NetdiskBridge_${Date.now()}_${randomHex(6)}`;
  const url = `${SHARE_HOST}/rest/2.0/xpan/file?${qs({
    method: 'create',
    access_token: token,
  })}`;
  const body = new URLSearchParams({
    path: folderPath,
    isdir: '1',
    rtype: '0',
    size: '0',
    block_list: '[""]',
    uploadid: '',
  }).toString();
  const res = await withTempApiHeaders({ domains: ['pan.baidu.com'], ua: UA.baiduDownload }, () => requestJson(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json, text/plain, */*' },
    body,
    timeout: 30000,
  }));
  const data = res.data;
  if (!data || Number(data.errno) !== 0) {
    if (data) mapBaiduError(data, '创建百度临时目录失败', token);
    throw new BridgeError('创建百度临时目录失败');
  }
  return data.path || folderPath;
}

async function deleteSavedPaths(token, paths) {
  const clean = (paths || []).filter(Boolean);
  if (!token || !clean.length) return true;
  const url = `${SHARE_HOST}/rest/2.0/xpan/file?${qs({
    method: 'delete',
    access_token: token,
    async: '0',
  })}`;
  try {
    const res = await withTempApiHeaders({ domains: ['pan.baidu.com'], ua: UA.baiduDownload }, () => requestJson(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json, text/plain, */*' },
      body: new URLSearchParams({ path: JSON.stringify(clean) }).toString(),
      timeout: 30000,
    }));
    return Number(res.data?.errno) === 0;
  } catch {
    return false;
  }
}

export async function cleanupDownload({ cleanup }) {
  const token = await getCachedBaiduToken();
  if (!token) throw new BridgeError('百度授权已失效，无法自动清理临时转存文件');
  const folderPath = cleanup?.folderPath;
  const filePath = cleanup?.filePath;
  // Trying the folder first also covers a recursive delete of its single file.
  if (folderPath && await deleteSavedPaths(token, [folderPath])) return;
  if (filePath) await deleteSavedPaths(token, [filePath]);
  if (folderPath && await deleteSavedPaths(token, [folderPath])) return;
  throw new BridgeError('自动清理百度临时转存文件失败');
}

async function saveAndDownload(share, file, token, settings, logid) {
  if (!token) throw new BridgeError('下载这个百度文件需要先完成一次百度授权（用于获取你自己网盘中的下载地址）。请重试并同意授权', { needOAuth: true });
  const tempFolder = await createTempFolder(token);
  try {
    const transferUrl = `${SHARE_HOST}/share/transfer?${qs({
      shareid: share.shareid,
      from: share.share_uk,
      bdstoken: share.bdstoken || '',
      channel: 'chunlei',
      web: '1',
      clienttype: '0',
      ondup: 'newcopy',
      async: '1',
      app_id: '250528',
      logid,
    })}`;
    const body = new URLSearchParams({
      fsidlist: `[${file.meta?.fs_id || file.id}]`,
      path: tempFolder,
    }).toString();
    const tRes = await requestJson(transferUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json, text/plain, */*' },
      body,
      timeout: 30000,
    });
    const tData = tRes.data;
    if (!tData || Number(tData.errno) !== 0) {
      if (tData) mapBaiduError(tData, '百度转存失败', token);
      throw new BridgeError('百度转存失败');
    }

    const saved = await findSavedFileInFolder(file, token, tempFolder);
    const savedFsid = String(saved.fs_id);
    const metaUrl = `${SHARE_HOST}/rest/2.0/xpan/multimedia?${qs({
      method: 'filemetas',
      dlink: '1',
      fsids: JSON.stringify([savedFsid]),
      access_token: token,
    })}`;
    const metaRes = await withTempApiHeaders({ domains: ['pan.baidu.com'], ua: UA.baiduDownload }, () => requestJson(metaUrl, { headers: { Accept: 'application/json, text/plain, */*' } }));
    const mData = metaRes.data;
    if (!mData || Number(mData.errno) !== 0) {
      if (mData) mapBaiduError(mData, '读取百度文件下载地址失败', token);
      throw new BridgeError('读取百度文件下载地址失败');
    }
    const dlink = mData.list?.[0]?.dlink;
    if (!dlink) throw new BridgeError('百度没有返回转存文件的下载地址');

    const autoCleanup = settings?.autoCleanup !== false;
    return {
      url: appendToken(dlink, token),
      filename: saved.server_filename || file.name,
      size: Number(saved.size || file.size || 0),
      headers: downloadHeaders(settings),
      note: autoCleanup ? '已临时转存到百度网盘，下载完成后自动清理' : '文件已临时转存到百度网盘（自动清理已关闭）',
      cleanup: autoCleanup ? {
        folderPath: tempFolder,
        filePath: saved.path || `${tempFolder}/${saved.server_filename}`,
      } : null,
    };
  } catch (err) {
    await deleteSavedPaths(token, [tempFolder]);
    throw err;
  }
}

export async function prepareDownload({ share, file, context, settings }) {
  let accessToken = '';
  const notes = [];
  let oauthError = '';
  try {
    accessToken = await ensureBaiduToken();
  } catch (err) {
    oauthError = err?.message || String(err);
    notes.push(`百度授权未完成：${oauthError}`);
  }
  const logid = await baiduLogid();
  const sign = await fetchSign(share, logid);
  if (!sign.sign || !sign.timestamp) {
    throw new BridgeError('获取百度分享签名失败' + (notes.length ? `（${notes.join('；')}）` : ''));
  }
  let direct;
  try {
    direct = await directShareLink(share, file, accessToken, logid, sign);
  } catch (err) {
    if (err instanceof BridgeError) throw err;
    throw new BridgeError(`获取百度下载地址失败：${err?.message || err}`);
  }
  if (direct.link) {
    return {
      url: direct.link,
      filename: direct.info?.server_filename || file.name,
      size: Number(direct.info?.size || file.size || 0),
      headers: downloadHeaders(settings),
      note: accessToken ? '百度直达链接已获取' : '百度直达链接已获取（未完成授权）',
    };
  }
  const data = direct.data;
  if (data && !isSizeLimitResponse(data)) {
    mapBaiduError(data, '获取百度下载地址失败', accessToken);
  }
  if (!data) throw new BridgeError('百度接口没有返回有效的下载地址');

  try {
    const saved = await saveAndDownload(share, file, accessToken, settings, logid);
    if (notes.length) saved.note = `${saved.note}；${notes.join('；')}`;
    return saved;
  } catch (err) {
    if (err instanceof BridgeError) {
      if (err.tokenExpired) {
        await clearBaiduToken();
        throw new BridgeError('百度授权已过期，请重新点击下载并完成授权', { tokenExpired: true });
      }
      if (data) {
        err.message = `${err.message}（原分享接口：${getErrorText(data, '未知错误')}）`;
      }
      throw err;
    }
    throw new BridgeError(`百度转存下载失败：${err?.message || err}`);
  }
}

export const apiUa = {
  origin: 'https://pan.baidu.com',
  referer: 'https://pan.baidu.com/',
  domains: ['pan.baidu.com'],
};

export function match(url) {
  try {
    const host = new URL(url).hostname;
    return /(^|\.)baidu\.com$/.test(host) && /^\/(s|share)\//.test(new URL(url).pathname);
  } catch {
    return false;
  }
}
