import { UA } from '../extension/config.js';
import { uc, quark } from './site-exports.mjs';
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, options = {}) => {
  const headers = new Headers(options.headers || {});
  const host = new URL(String(url)).hostname;
  if (!headers.has('User-Agent')) headers.set('User-Agent', host === 'pc-api.uc.cn' ? UA.ucClient : host.endsWith('quark.cn') ? UA.quarkClient : UA.browser);
  if (!headers.has('Referer')) {
    if (host.endsWith('uc.cn')) headers.set('Referer', 'https://drive.uc.cn/');
    else if (host.endsWith('quark.cn')) headers.set('Referer', 'https://pan.quark.cn/');
  }
  return realFetch(url, { ...options, headers });
};
const ucLinks = ['https://drive.uc.cn/s/13b8be10bd4d4?public=1', 'https://drive.uc.cn/s/d3394fb0da444'];
for (const url of ucLinks) {
  try {
    const share = await uc.resolveShare({ url, passcode: '', context: {}, settings: {} });
    console.log('UC', url, 'title', share.title, 'files', share.files.slice(0, 4).map(f => `${f.name} ${f.size}`));
    const file = share.files.find(f => /\.(png|jpe?g|gif|webp|bmp)$/i.test(f.name)) || share.files[0];
    if (file) {
      try {
        const prep = await uc.prepareDownload({ share: share.shareMeta, file, context: {}, settings: {} });
        console.log('  UC PREP OK', file.name, '->', new URL(prep.url).host, prep.size);
      } catch (e) { console.log('  UC PREP ERR', e.message, 'needLogin', !!e.needLogin); }
    }
  } catch (e) { console.log('UC RESOLVE ERR', url, e.message, 'needLogin', !!e.needLogin, 'needPasscode', !!e.needPasscode); }
}
const quarkLinks = ['https://pan.quark.cn/s/074d769822d2', 'https://pan.quark.cn/s/78be4174634c'];
for (const url of quarkLinks) {
  try {
    const share = await quark.resolveShare({ url, passcode: '', context: {}, settings: {} });
    console.log('Quark', url, 'title', share.title, 'files', share.files.slice(0, 4).map(f => `${f.name} ${f.size}`));
    const file = share.files[0];
    if (file) {
      try {
        const prep = await quark.prepareDownload({ share: share.shareMeta, file, context: {}, settings: { autoCleanup: true } });
        console.log('  QUARK PREP OK', file.name, '->', new URL(prep.url).host, prep.size, prep.note);
      } catch (e) { console.log('  QUARK PREP ERR', e.message, 'needLogin', !!e.needLogin); }
    }
  } catch (e) { console.log('Quark RESOLVE ERR', url, e.message, 'needLogin', !!e.needLogin, 'needPasscode', !!e.needPasscode); }
}
