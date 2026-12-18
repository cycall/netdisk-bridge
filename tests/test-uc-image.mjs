// Try to find a publicly downloadable single image on a UC share (guest mode).
import { UA } from '../extension/config.js';
import { uc } from './site-exports.mjs';

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, options = {}) => {
  const headers = new Headers(options.headers || {});
  const host = new URL(String(url)).hostname;
  if (!headers.has('User-Agent')) headers.set('User-Agent', host === 'pc-api.uc.cn' ? UA.ucClient : UA.browser);
  if (!headers.has('Referer') && host.endsWith('uc.cn')) headers.set('Referer', 'https://drive.uc.cn/');
  return realFetch(url, { ...options, headers });
};

const shareId = process.argv[2] || '99fe62ee48424';
const passcode = process.argv[3] || '';
const P = { pr: 'UCBrowser', fr: 'pc' };
const API = 'https://pc-api.uc.cn/1/clouddrive';
async function j(url, opts = {}) {
  const r = await realFetch(url, { ...opts, headers: { Accept: 'application/json', 'User-Agent': UA.ucClient, ...(opts.headers || {}) } });
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t.slice(0, 200); }
  return { status: r.status, data: d };
}
const tok = await j(`${API}/share/sharepage/token?pr=UCBrowser&fr=pc`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd_id: shareId, passcode }) });
console.log('token', tok.status, JSON.stringify(tok.data).slice(0, 400));
const stoken = tok.data?.data?.stoken;
if (!stoken) process.exit(0);
let found = null;
const seen = new Set();
async function walk(fid, rel, depth) {
  if (found || depth > 5 || seen.has(fid)) return;
  seen.add(fid);
  let page = 1;
  while (!found) {
    const q = new URLSearchParams({ ...P, pwd_id: shareId, stoken, pdir_fid: fid, force: '0', _page: String(page), _size: '100', _fetch_banner: '1', _fetch_share: '1', _fetch_total: '1', _sort: 'file_type:asc,updated_at:desc' });
    const d = await j(`${API}/share/sharepage/detail?${q}`, { headers: { 'User-Agent': UA.browser } });
    const arr = d.data?.data?.list || [];
    for (const x of arr) {
      if (x.dir) { await walk(x.fid, rel ? rel + '/' + x.file_name : x.file_name, depth + 1); if (found) break; }
      else if (/\.(jpe?g|png|webp|gif|bmp)$/i.test(x.file_name || '')) { found = { ...x, rel }; break; }
    }
    if (arr.length < 100) break;
    page++;
  }
}
await walk('0', '', 0);
if (!found) { console.log('no image found'); process.exit(0); }
console.log('found image', { name: found.file_name, size: found.size, fid: found.fid, rel: found.rel, token: String(found.share_fid_token || '').slice(0, 10) });
const share = { pwdId: shareId, stoken, passcode, title: tok.data?.data?.title || '' };
const file = { id: String(found.fid), name: found.file_name, size: Number(found.size || 0), folder: found.rel, meta: { share_fid_token: found.share_fid_token || '' } };
try {
  const prep = await uc.prepareDownload({ share, file, context: {}, settings: {} });
  console.log('PREP OK', { host: new URL(prep.url).host, filename: prep.filename, size: prep.size, headers: prep.headers });
  const r = await realFetch(prep.url, { headers: { 'User-Agent': prep.headers['User-Agent'], Referer: prep.headers.Referer || 'https://drive.uc.cn/' } });
  const buf = Buffer.from(await r.arrayBuffer());
  console.log('direct fetch', r.status, buf.length, 'type', r.headers.get('content-type'), 'head', buf.subarray(0, 4).toString('hex'));
} catch (e) {
  console.log('PREP ERR', e.message, 'needLogin=', !!e.needLogin);
}
