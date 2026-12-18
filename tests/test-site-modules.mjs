// Run the real site modules in Node against public share links.
import { UA } from '../extension/config.js';
import { uc, quark, xunlei, baidu } from './site-exports.mjs';

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, options = {}) => {
  const headers = new Headers(options.headers || {});
  let host = '';
  try { host = new URL(String(url)).hostname; } catch {}
  let ua = UA.browser;
  if (host === 'pc-api.uc.cn') ua = UA.ucClient;
  else if (host.endsWith('quark.cn')) ua = UA.quarkClient;
  if (!headers.has('User-Agent')) headers.set('User-Agent', ua);
  if (!headers.has('Referer')) {
    if (host.endsWith('baidu.com')) headers.set('Referer', 'https://pan.baidu.com/');
    else if (host.endsWith('quark.cn')) headers.set('Referer', 'https://pan.quark.cn/');
    else if (host.endsWith('uc.cn')) headers.set('Referer', 'https://drive.uc.cn/');
    else if (host.endsWith('xunlei.com')) headers.set('Referer', 'https://pan.xunlei.com/');
  }
  return realFetch(url, { ...options, headers });
};

async function run(name, mod, url, passcode) {
  console.log('=====', name, url);
  try {
    const share = await mod.resolveShare({ url, passcode, context: {}, settings: {} });
    console.log('title:', share.title, 'files:', share.files.length, 'warnings:', share.warnings);
    console.log('first files:', share.files.slice(0, 3).map((f) => ({ name: f.name, size: f.size, folder: f.folder, root: f.meta?.rootId, path: f.meta?.pathFromRoot })));
    if (share.files.length) {
      try {
        const prep = await mod.prepareDownload({ share: share.shareMeta, file: share.files[0], context: {}, settings: { autoCleanup: true } });
        console.log('prepared:', { urlHost: new URL(prep.url).host, filename: prep.filename, note: prep.note, headers: prep.headers });
      } catch (err) {
        console.log('prepare error:', err.name, err.message, 'needLogin=', !!err.needLogin, 'needPasscode=', !!err.needPasscode);
      }
    }
  } catch (err) {
    console.log('RESOLVE ERROR:', err.name, err.message, 'needLogin=', !!err.needLogin, 'needPasscode=', !!err.needPasscode, 'code=', err.code);
  }
}

await run('UC', uc, 'https://drive.uc.cn/s/674a72620b854?pwd=9hPP', '9hPP');
await run('Quark', quark, 'https://pan.quark.cn/s/7c6121a9b681?pwd=y5kg', 'y5kg');
await run('Xunlei', xunlei, 'https://pan.xunlei.com/s/VP-EQf9zHowTmMFdQS4EJ1TjA1?pwd=xeur', 'xeur');
console.log('Baidu match test:', baidu.match('https://pan.baidu.com/s/abc'));
console.log('Baidu parse:', baidu.parseShareUrl('https://pan.baidu.com/s/1_ZrxHU_FRF-rtTsKblgV_g?pwd=afmw'));
