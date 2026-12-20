import { UA } from '../../config.js';
import { BridgeError, getErrorText, requestJson } from '../util.js';

const API = 'https://pc-api.uc.cn/1/clouddrive';
const BASE_PARAMS = { pr: 'UCBrowser', fr: 'pc' };

export function parseShareUrl(url) {
  const u = new URL(url);
  const match = /^\/(?:s|share)\/([0-9A-Za-z]+)/.exec(u.pathname);
  if (!match) throw new BridgeError('当前页面不是 UC 网盘分享链接');
  return {
    pwdId: match[1],
    passcode: u.searchParams.get('pwd') || u.searchParams.get('passcode') || u.searchParams.get('code') || '',
    shareUrl: `https://drive.uc.cn/s/${match[1]}`,
  };
}

function mapError(data, status, fallback) {
  const code = data?.code;
  if (code === 41008) throw new BridgeError('这个分享需要提取码', { needPasscode: true, code });
  if (code === 41007) throw new BridgeError('提取码不对，请重新输入', { needPasscode: true, code });
  if (code === 41006) throw new BridgeError('分享不存在或已经失效', { code });
  if (code === 31001 || status === 401 || data?.status === 401) {
    throw new BridgeError('需要登录 UC 网盘：请先在当前网页登录账号，再点刷新', { needLogin: true, code: code ?? status });
  }
  if (code === 23018) throw new BridgeError('这个文件需要登录 UC 网盘后才能下载', { needLogin: true, code });
  const message = getErrorText(data, fallback);
  throw new BridgeError(`${message}${code !== undefined ? `（${code}）` : ''}`, { code });
}

async function api(path, { method = 'GET', body, params = {} } = {}) {
  const q = new URLSearchParams({ ...BASE_PARAMS, ...params }).toString();
  const headers = { Accept: 'application/json, text/plain, */*' };
  const options = { method, headers };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  const res = await requestJson(`${API}${path}?${q}`, options);
  return res;
}

async function token(pwdId, passcode) {
  const res = await api('/share/sharepage/token', {
    method: 'POST',
    body: { pwd_id: pwdId, passcode: passcode || '' },
  });
  const data = res.data;
  if (!data || data.code !== 0) mapError(data, res.status, '读取分享失败');
  return data.data || {};
}

async function listPage(pwdId, stoken, fid, page) {
  const res = await api('/share/sharepage/detail', {
    params: {
      pwd_id: pwdId,
      stoken,
      pdir_fid: fid,
      force: '0',
      _page: String(page),
      _size: '100',
      _fetch_banner: '1',
      _fetch_share: '1',
      _fetch_total: '1',
      _sort: 'file_type:asc,updated_at:desc',
    },
  });
  const data = res.data;
  if (!data || data.code !== 0) mapError(data, res.status, '读取文件列表失败');
  return data.data?.list || [];
}

export async function resolveShare({ url, passcode, context }) {
  const parsed = parseShareUrl(url);
  const finalPasscode = passcode || parsed.passcode || '';
  const tok = await token(parsed.pwdId, finalPasscode);
  const stoken = tok.stoken;
  if (!stoken) throw new BridgeError('UC 分享令牌获取失败');
  const title = tok.title || 'UC网盘分享';
  const files = [];
  const warnings = [];
  let folderCount = 0;
  let truncated = false;
  const seenDirs = new Set();

  async function walk(fid, relDir, depth) {
    if (depth > 6) {
      truncated = true;
      return;
    }
    if (seenDirs.has(fid)) return;
    seenDirs.add(fid);
    let page = 1;
    while (true) {
      const items = await listPage(parsed.pwdId, stoken, fid, page);
      for (const item of items) {
        const name = item.file_name || '未命名';
        if (item.dir) {
          folderCount += 1;
          const dir = relDir ? `${relDir}/${name}` : name;
          if (depth < 6) await walk(item.fid, dir, depth + 1);
          else truncated = true;
        } else {
          files.push({
            id: String(item.fid),
            name,
            size: Number(item.size || 0),
            folder: relDir,
            isDir: false,
            meta: {
              share_fid_token: item.share_fid_token || '',
              parent_fid: item.pdir_fid || fid,
            },
          });
          if (files.length >= 1000) {
            truncated = true;
            return;
          }
        }
      }
      if (items.length < 100) break;
      page += 1;
      if (page > 300) {
        truncated = true;
        break;
      }
    }
  }

  await walk('0', '', 0);
  if (!files.length) {
    throw new BridgeError('这个分享里没有可下载的文件（或文件夹为空）');
  }
  if (truncated) warnings.push(`文件较多，只列出了前 ${files.length} 个文件`);
  return {
    platform: 'uc',
    title,
    files,
    warnings,
    shareMeta: {
      platform: 'uc',
      pwdId: parsed.pwdId,
      passcode: finalPasscode,
      stoken,
      title,
      shareUrl: parsed.shareUrl,
    },
  };
}

export async function prepareDownload({ share, file }) {
  const body = {
    fids: [file.id],
    fids_token: [file.meta?.share_fid_token || ''],
    pwd_id: share.pwdId,
    stoken: share.stoken,
  };
  const res = await api('/file/download', { method: 'POST', body });
  const data = res.data;
  if (!data || data.code !== 0) mapError(data, res.status, '获取下载地址失败');
  const entry = Array.isArray(data.data) ? data.data[0] : data.data;
  const url = entry?.download_url;
  if (!url) throw new BridgeError('UC 没有返回下载地址');
  return {
    url,
    filename: entry.file_name || file.name,
    size: Number(entry.size || file.size || 0),
    headers: {
      'User-Agent': UA.ucClient,
      'Sec-Ch-Ua': UA.ucSecChUa,
      Referer: 'https://drive.uc.cn/',
    },
    cookieDomain: 'uc.cn',
  };
}

export function match(url) {
  try {
    const host = new URL(url).hostname;
    return /(^|\.)uc\.cn$/.test(host) && /^\/(s|share)\//.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

export const apiUa = {
  ua: UA.ucClient,
  secChUa: UA.ucSecChUa,
  origin: 'https://drive.uc.cn',
  referer: 'https://drive.uc.cn/',
  domains: ['pc-api.uc.cn'],
};
