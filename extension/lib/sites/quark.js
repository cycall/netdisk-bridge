import { UA } from '../../config.js';
import { BridgeError, getErrorText, requestJson, sleep } from '../util.js';

const API = 'https://drive-pc.quark.cn/1/clouddrive';
const SOCIAL = 'https://drive-social-api.quark.cn/1/clouddrive/chat/conv/file/acquire_dl_token';
const BASE = { pr: 'ucpro', fr: 'pc', uc_param_str: '' };

export function parseShareUrl(url) {
  const u = new URL(url);
  const match = /^\/(?:s|share)\/([0-9A-Za-z]+)/.exec(u.pathname);
  if (!match) throw new BridgeError('当前页面不是夸克网盘分享链接');
  return {
    pwdId: match[1],
    passcode: u.searchParams.get('pwd') || u.searchParams.get('passcode') || u.searchParams.get('code') || '',
    shareUrl: `https://pan.quark.cn/s/${match[1]}`,
  };
}

function mapError(data, status, fallback) {
  const code = data?.code;
  if (code === 41008) throw new BridgeError('这个分享需要提取码', { needPasscode: true, code });
  if (code === 41007) throw new BridgeError('提取码不对，请重新输入', { needPasscode: true, code });
  if (code === 41006) throw new BridgeError('分享不存在或已经失效', { code });
  if (code === 31001 || status === 401 || data?.status === 401) {
    throw new BridgeError('需要登录夸克网盘：请先在当前网页登录账号，再点刷新', { needLogin: true, code: code ?? status });
  }
  if (code === 23018) throw new BridgeError('夸克提示超出游客可获取大小限制，需要登录后下载', { needLogin: true, code });
  const message = getErrorText(data, fallback);
  throw new BridgeError(`${message}${code !== undefined ? `（${code}）` : ''}`, { code });
}

async function api(path, { method = 'GET', body, params = {} } = {}) {
  const q = new URLSearchParams({
    ...BASE,
    ...params,
    __dt: '1000',
    __t: String(Date.now()),
  }).toString();
  const headers = { Accept: 'application/json, text/plain, */*' };
  const options = { method, headers };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  return requestJson(`${API}${path}?${q}`, options);
}

async function token(pwdId, passcode) {
  const res = await api('/share/sharepage/token', {
    method: 'POST',
    body: { pwd_id: pwdId, passcode: passcode || '', support_visit_limit_private_share: 'true' },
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
      ver: '2',
    },
  });
  const data = res.data;
  if (!data || data.code !== 0) mapError(data, res.status, '读取文件列表失败');
  return data.data?.list || [];
}

export async function resolveShare({ url, passcode }) {
  const parsed = parseShareUrl(url);
  const finalPasscode = passcode || parsed.passcode || '';
  const tok = await token(parsed.pwdId, finalPasscode);
  const stoken = tok.stoken;
  if (!stoken) throw new BridgeError('夸克分享令牌获取失败');
  const title = tok.title || '夸克网盘分享';
  const files = [];
  const warnings = [];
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
              file: item.file === true,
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
  if (!files.length) throw new BridgeError('这个分享里没有可下载的文件（或文件夹为空）');
  if (truncated) warnings.push(`文件较多，只列出了前 ${files.length} 个文件`);
  return {
    platform: 'quark',
    title,
    files,
    warnings,
    shareMeta: {
      platform: 'quark',
      pwdId: parsed.pwdId,
      passcode: finalPasscode,
      stoken,
      title,
      shareUrl: parsed.shareUrl,
    },
  };
}

async function getSocialToken() {
  try {
    const now = Date.now();
    const sec = Math.floor(now / 1000);
    // The API expects two fr parameters; construct manually.
    const url = `${SOCIAL}?pr=ucpro&fr=pc&sys=win32&ve=6.9.7.761&fr=win&la=zh-CN&ch=pckk%40product_guanwan`;
    const res = await requestJson(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/plain, */*' },
      body: JSON.stringify({ conversation_id: '300000' + sec, conversation_type: 3, msg_id: sec + '000' }),
      timeout: 15000,
    });
    if (res.data?.code === 0 && res.data?.data?.token) return res.data.data.token;
  } catch {
    // This token is an optimization; shared links can still be fetched without it.
  }
  return '';
}

async function requestShareUrl(share, file) {
  const socialToken = await getSocialToken();
  const res = await api('/file/download', {
    method: 'POST',
    params: { sys: 'win32', ve: '6.9.7.761' },
    body: {
      fids: [file.id],
      fids_token: [file.meta?.share_fid_token || ''],
      pwd_id: share.pwdId,
      stoken: share.stoken,
      speedup_session: '',
      token: socialToken,
    },
  });
  return res;
}

async function saveAndGetUrl(share, file, settings) {
  const saveRes = await api('/share/sharepage/save', {
    method: 'POST',
    body: {
      fid_list: [file.id],
      fid_token_list: [file.meta?.share_fid_token || ''],
      to_pdir_fid: '0',
      pwd_id: share.pwdId,
      stoken: share.stoken,
      pdir_fid: '0',
      scene: 'link',
    },
  });
  const saveData = saveRes.data;
  if (!saveData || saveData.code !== 0) mapError(saveData, saveRes.status, '转存分享文件失败');
  const taskId = saveData.data?.task_id;
  if (!taskId) throw new BridgeError('夸克没有返回转存任务');
  let savedFids = [];
  for (let i = 0; i < 60; i++) {
    await sleep(1000);
    const taskRes = await api('/task', { params: { task_id: taskId, retry_index: i } });
    const taskData = taskRes.data;
    if (!taskData || taskData.code !== 0) mapError(taskData, taskRes.status, '查询转存任务失败');
    const d = taskData.data || {};
    if (Number(d.status) === 2) {
      savedFids = d.save_as?.save_as_top_fids || d.save_as?.save_as_top_fids || d.save_as_top_fids || [];
      break;
    }
    if (Number(d.status) === 3 || Number(d.status) === 4) {
      throw new BridgeError('夸克转存任务失败');
    }
  }
  if (!savedFids.length) throw new BridgeError('夸克转存超时或没有返回新文件');
  const savedFid = savedFids[0];

  try {
  let ownRes = await api('/file/download', {
    method: 'POST',
    params: { sys: 'win32', ve: '6.9.7.761' },
    body: { fids: [savedFid], parse_mode: 'speedup_download', support_error_code: ['41060'] },
  });
  if (!ownRes.data || ownRes.data.code !== 0) {
    ownRes = await api('/file/download', {
      method: 'POST',
      params: { sys: 'win32', ve: '6.9.7.761' },
      body: { fids: [savedFid] },
    });
  }
  if (!ownRes.data || ownRes.data.code !== 0) {
    mapError(ownRes.data, ownRes.status, '获取已转存文件的下载地址失败');
  }
  const entry = Array.isArray(ownRes.data.data) ? ownRes.data.data[0] : ownRes.data.data;
  if (!entry?.download_url) throw new BridgeError('夸克没有返回已转存文件的下载地址');

  const autoCleanup = settings?.autoCleanup !== false;
  return {
    url: entry.download_url,
    filename: entry.file_name || file.name,
    size: Number(entry.size || file.size || 0),
    note: autoCleanup ? '已临时转存到夸克，下载完成后自动清理' : '文件已临时转存到夸克（自动清理已关闭）',
    cleanup: autoCleanup ? { fid: savedFid } : null,
  };
  } catch (err) {
    await deleteSavedFid(savedFid);
    throw err;
  }
}

async function deleteSavedFid(fid) {
  if (!fid) return false;
  for (const path of ['/file/delete', '/delete']) {
    try {
      const delRes = await api(path, { method: 'POST', body: { fid_list: [fid] } });
      if (delRes.data?.code === 0) return true;
    } catch {
      // Try the next delete endpoint.
    }
  }
  return false;
}

export async function cleanupDownload({ cleanup }) {
  const fid = cleanup?.fid;
  if (!fid) return;
  if (!await deleteSavedFid(fid)) throw new BridgeError('自动清理夸克临时转存文件失败');
}

export async function prepareDownload({ share, file, settings }) {
  let res;
  let directError = null;
  try {
    res = await requestShareUrl(share, file);
    if (!res.data || res.data.code !== 0) {
      directError = { data: res.data, status: res.status };
    } else {
      const entry = Array.isArray(res.data.data) ? res.data.data[0] : res.data.data;
      if (entry?.download_url) {
        return {
          url: entry.download_url,
          filename: entry.file_name || file.name,
          size: Number(entry.size || file.size || 0),
          headers: {
            'User-Agent': UA.quarkClient,
            Referer: 'https://pan.quark.cn/',
          },
          cookieDomain: 'quark.cn',
        };
      }
      directError = { data: res.data, status: res.status };
    }
  } catch (err) {
    if (err instanceof BridgeError && err.needLogin) throw err;
    directError = { data: { message: err?.message || String(err) }, status: 0 };
  }

  try {
    const saved = await saveAndGetUrl(share, file, settings);
    return {
      ...saved,
      headers: {
        'User-Agent': UA.quarkClient,
        Referer: 'https://pan.quark.cn/',
      },
      cookieDomain: 'quark.cn',
    };
  } catch (err) {
    if (err instanceof BridgeError && err.needLogin) throw err;
    if (directError?.data?.code === 31001 || directError?.status === 401) {
      mapError(directError.data, directError.status, '获取夸克下载地址失败');
    }
    if (err instanceof BridgeError) throw err;
    throw new BridgeError(`获取夸克下载地址失败：${err?.message || err}`);
  }
}

export function match(url) {
  try {
    const host = new URL(url).hostname;
    return /(^|\.)quark\.cn$/.test(host) && /^\/(s|share)\//.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

export const apiUa = {
  ua: UA.quarkClient,
  origin: 'https://pan.quark.cn',
  referer: 'https://pan.quark.cn/',
  domains: ['drive-pc.quark.cn', 'drive-social-api.quark.cn'],
};
