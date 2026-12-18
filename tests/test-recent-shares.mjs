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
for (const [name, mod, url] of [
  ['UC', uc, 'https://drive.uc.cn/s/f7b5939c337c4?public=1'],
  ['Quark', quark, 'https://pan.quark.cn/s/84bbb4837e8c'],
]) {
  try {
    const share = await mod.resolveShare({ url, passcode: '', context: {}, settings: {} });
    console.log(name, 'title', share.title, 'files', share.files.length, share.files.slice(0, 5).map(f => `${f.name} ${f.size}`));
    const file = share.files.find(f => /\.(png|jpe?g|gif|webp|bmp)$/i.test(f.name)) || share.files[0];
    if (file) {
      try {
        const prep = await mod.prepareDownload({ share: share.shareMeta, file, context: {}, settings: { autoCleanup: true } });
        console.log(' ', name, 'PREP OK', file.name, '->', new URL(prep.url).host, prep.size, prep.note);
      } catch (e) { console.log(' ', name, 'PREP ERR', e.message, 'needLogin', !!e.needLogin); }
    }
  } catch (e) { console.log(name, 'RESOLVE ERR', e.message, 'needLogin', !!e.needLogin, 'needPasscode', !!e.needPasscode); }
}
