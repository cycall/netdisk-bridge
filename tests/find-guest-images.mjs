import { UA } from '../extension/config.js';
import { uc } from './site-exports.mjs';
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, options = {}) => {
  const headers = new Headers(options.headers || {});
  const host = new URL(String(url)).hostname;
  if (!headers.has('User-Agent')) headers.set('User-Agent', host === 'pc-api.uc.cn' ? UA.ucClient : UA.browser);
  if (!headers.has('Referer')) headers.set('Referer', host.endsWith('uc.cn') ? 'https://drive.uc.cn/' : '');
  return realFetch(url, { ...options, headers });
};
const share = await uc.resolveShare({ url: 'https://drive.uc.cn/s/674a72620b854?pwd=9hPP', passcode: '9hPP', context: {}, settings: {} });
const images = share.files.filter(f => /\.(png|jpe?g|gif|webp|bmp)$/i.test(f.name));
console.log('images', images.map(f => ({ name: f.name, size: f.size, folder: f.folder })));
for (const f of images.slice(0, 5)) {
  try {
    const prep = await uc.prepareDownload({ share: share.shareMeta, file: f, context: {}, settings: {} });
    console.log('OK', f.name, '->', new URL(prep.url).host, prep.filename, prep.size);
  } catch (e) {
    console.log('FAIL', f.name, e.message, 'needLogin=', !!e.needLogin);
  }
}
