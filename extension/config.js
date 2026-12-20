export const HELPER_URL = 'http://127.0.0.1:17568';
export const HELPER_TOKEN = '__NDB_HELPER_TOKEN__';

export const DEFAULT_SETTINGS = {
  connections: 32,
  autoCleanup: true,
  baiduFastUA: false,
};

export const MAX_CONNECTIONS = 128;

export const UA = {
  browser: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36',
  ucClient: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) uc-cloud-drive/1.8.8 Chrome/100.0.4896.160 Electron/18.3.5.16-b62cf9c50d Safari/537.36 Channel/ucpan_other_ch',
  ucSecChUa: '"Not=A?Brand";v="99", "Chromium";v="100", "Google Chrome";v="100"',
  quarkClient: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 QuarkPC/6.9.7.761 QuarkCloudDrivePC/6.9.7.761 quark-cloud-drive/2.5.40',
  baiduDownload: 'pan.baidu.com',
  baiduFast: 'LogStatistic',
};

export const SITES = {
  baidu: { label: '百度网盘', home: 'https://pan.baidu.com/' },
  quark: { label: '夸克网盘', home: 'https://pan.quark.cn/' },
  uc: { label: 'UC网盘', home: 'https://drive.uc.cn/' },
  xunlei: { label: '迅雷云盘', home: 'https://pan.xunlei.com/' },
  tianyi: { label: '天翼云盘', home: 'https://cloud.189.cn/' },
  mobile: { label: '移动云盘', home: 'https://yun.139.com/' },
};
