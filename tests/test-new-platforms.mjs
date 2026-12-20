// Run the new Tianyi/Mobile site modules against public shares.
import { UA } from '../extension/config.js';
import { tianyi, mobile } from './site-exports.mjs';

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, options = {}) => {
  const headers = new Headers(options.headers || {});
  if (!headers.has('User-Agent')) headers.set('User-Agent', UA.browser);
  return realFetch(url, { ...options, headers });
};

async function run(name, mod, url, passcode) {
  console.log('=====', name, url);
  try {
    const share = await mod.resolveShare({ url, passcode, context: {}, settings: {} });
    console.log('title:', share.title, 'files:', share.files.length, 'hasFolders:', share.hasFolders, 'warnings:', share.warnings);
    console.log('first files:', share.files.slice(0, 5).map((f) => ({ name: f.name, size: f.size, folder: f.folder, path: f.meta?.path })));
    if (share.files.length) {
      try {
        const prep = await mod.prepareDownload({ share: share.shareMeta, file: share.files[0], context: {}, settings: { autoCleanup: true } });
        console.log('prepared:', { urlHost: new URL(prep.url).host, filename: prep.filename, note: prep.note });
      } catch (err) {
        console.log('prepare error:', err.name, err.message, 'needLogin=', !!err.needLogin, 'needPasscode=', !!err.needPasscode, 'code=', err.code);
      }
    }
  } catch (err) {
    console.log('RESOLVE ERROR:', err.name, err.message, 'needLogin=', !!err.needLogin, 'needPasscode=', !!err.needPasscode, 'code=', err.code);
  }
}

await run('天翼云盘', tianyi, 'https://cloud.189.cn/t/fMZRneeqeI73', 'l5ty');
await run('移动云盘', mobile, 'https://yun.139.com/shareweb/#/w/i/2xTrGM6yFun6u?pwd=f6ro', 'f6ro');
