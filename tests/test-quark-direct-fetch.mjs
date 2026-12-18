// Diagnose the Quark guest CDN 412: try the direct URL with different headers and captured API cookies.
import { UA } from '../extension/config.js';
import { quark } from './site-exports.mjs';

const realFetch = globalThis.fetch;
const setCookies = [];
globalThis.fetch = async (url, options = {}) => {
  const headers = new Headers(options.headers || {});
  const host = new URL(String(url)).hostname;
  if (!headers.has('User-Agent')) headers.set('User-Agent', host.endsWith('quark.cn') ? UA.quarkClient : UA.browser);
  if (!headers.has('Referer') && host.endsWith('quark.cn')) headers.set('Referer', 'https://pan.quark.cn/');
  const res = await realFetch(url, { ...options, headers });
  try {
    for (const c of res.headers.getSetCookie?.() || []) {
      const host2 = new URL(String(url)).hostname;
      setCookies.push({ host: host2, raw: c });
    }
  } catch {}
  return res;
};

const share = await quark.resolveShare({ url: 'https://pan.quark.cn/s/84bbb4837e8c', passcode: '', context: {}, settings: {} });
const file = share.files.find((f) => f.name === '1788491255501.jpeg') || share.files.find((f) => /\.(jpe?g|png|webp)$/i.test(f.name));
console.log('file', file && { name: file.name, size: file.size, fid: file.id });
const prep = await quark.prepareDownload({ share: share.shareMeta, file, context: {}, settings: { autoCleanup: true } });
console.log('direct host', new URL(prep.url).host, 'len', prep.url.length);
console.log('direct params', [...new URL(prep.url).searchParams.keys()]);
console.log('direct headers', prep.headers);
console.log('set-cookies from api', setCookies.map((c) => c.raw.slice(0, 180)));

const cookiePairs = new Map();
for (const { raw } of setCookies) {
  const [pair] = raw.split(';');
  const eq = pair.indexOf('=');
  if (eq > 0) cookiePairs.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
}
const cookieHeader = [...cookiePairs].map(([k, v]) => `${k}=${v}`).join('; ');
console.log('captured cookie names', [...cookiePairs.keys()]);

async function tryFetch(label, headers) {
  try {
    const r = await realFetch(prep.url, { headers, redirect: 'follow' });
    const buf = Buffer.from(await r.arrayBuffer());
    console.log(label, 'status', r.status, 'len', buf.length, 'type', r.headers.get('content-type'), 'head', buf.subarray(0, 4).toString('hex'), 'first', buf.subarray(0, 80).toString('utf8').replace(/\s+/g, ' '));
  } catch (e) {
    console.log(label, 'ERR', e.message);
  }
}

const cdnHeaders = { ...prep.headers };
await tryFetch('plain', {});
await tryFetch('ua', { 'User-Agent': prep.headers['User-Agent'] });
await tryFetch('ua+ref', { 'User-Agent': prep.headers['User-Agent'], Referer: prep.headers.Referer || 'https://pan.quark.cn/' });
await tryFetch('ua+ref+range', { 'User-Agent': prep.headers['User-Agent'], Referer: prep.headers.Referer || 'https://pan.quark.cn/', Range: 'bytes=0-0' });
await tryFetch('ua+ref+cookie', { 'User-Agent': prep.headers['User-Agent'], Referer: prep.headers.Referer || 'https://pan.quark.cn/', Cookie: cookieHeader });
await tryFetch('ua+ref+cookie+range', { 'User-Agent': prep.headers['User-Agent'], Referer: prep.headers.Referer || 'https://pan.quark.cn/', Cookie: cookieHeader, Range: 'bytes=0-0' });
await tryFetch('all+cookie', { ...cdnHeaders, Cookie: cookieHeader });
