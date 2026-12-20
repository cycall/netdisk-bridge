import { sleep } from './util.js';

// Legacy per-platform rule IDs from before per-download rules. They are removed
// on install/startup so old headers cannot compete with the current rule.
const LEGACY_DOWNLOAD_RULE_IDS = {
  baidu: 1101,
  quark: 1102,
  uc: 1103,
  xunlei: 1104,
};

const API_RULE_BASE = 8000;
let apiRuleCounter = 0;

async function allocateDownloadRuleId() {
  const used = new Set((await chrome.declarativeNetRequest.getSessionRules()).map((rule) => rule.id));
  for (let i = 0; i < 50; i++) {
    const id = 100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000000);
    if (!used.has(id)) return id;
  }
  throw new Error('无法分配浏览器下载规则 ID');
}

function headerRule(id, domains, headers, resourceTypes) {
  return {
    id,
    priority: 100,
    action: {
      type: 'modifyHeaders',
      requestHeaders: Object.entries(headers)
        .filter(([, value]) => value !== undefined && value !== null && value !== '')
        .map(([header, value]) => ({ header, operation: 'set', value: String(value) })),
    },
    condition: {
      requestDomains: [...new Set(domains.filter(Boolean))],
      resourceTypes,
    },
  };
}

export async function withTempApiHeaders({ domains, ua, secChUa, origin, referer }, fn) {
  if (!ua && !secChUa && !origin && !referer) return fn();
  const id = API_RULE_BASE + (apiRuleCounter++ % 1000);
  const headers = {};
  if (ua) headers['User-Agent'] = ua;
  if (secChUa) headers['Sec-Ch-Ua'] = secChUa;
  if (origin) headers['Origin'] = origin;
  if (referer) headers['Referer'] = referer;
  try {
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [id],
      addRules: [headerRule(id, domains, headers, ['xmlhttprequest'])],
    });
    await sleep(40);
    return await fn();
  } finally {
    try {
      await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [id] });
    } catch {
      // Ignore cleanup failures.
    }
  }
}

export async function ensureDownloadRule(platform, url, headers) {
  const id = await allocateDownloadRuleId();
  const host = new URL(url).hostname;
  const domains = [host];
  if (platform === 'baidu') domains.push('baidu.com', 'baidupcs.com');
  if (platform === 'quark') domains.push('quark.cn', 'aliyuncs.com');
  if (platform === 'uc') domains.push('uc.cn', 'aliyuncs.com');
  if (platform === 'xunlei') domains.push('xunlei.com', 'aliyuncs.com', '88cdn.com');
  if (platform === 'tianyi') domains.push('189.cn', 'ctyun.cn');
  if (platform === 'mobile') domains.push('139.com', 'cmecloud.cn');
  const selected = {};
  for (const key of ['User-Agent', 'Sec-Ch-Ua', 'Referer', 'Cookie']) {
    if (headers?.[key]) selected[key] = headers[key];
  }
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [id],
    addRules: [headerRule(id, domains, selected, ['other'])],
  });
  await sleep(40);
  return id;
}

export async function removeDownloadRuleById(id) {
  if (!id) return;
  try {
    await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [id] });
  } catch {
    // Ignore.
  }
}

export async function removeLegacyDownloadRules() {
  try {
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: Object.values(LEGACY_DOWNLOAD_RULE_IDS),
    });
  } catch {
    // Ignore.
  }
}
