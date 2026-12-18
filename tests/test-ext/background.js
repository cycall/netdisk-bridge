async function runFetchTest() {
  const r = await fetch('http://127.0.0.1:18080/headers?fetch=1', {
    headers: { 'User-Agent': 'TestFetchUA/1.0', 'X-Test': 'fetch' },
  });
  return await r.json();
}

async function waitDownload(id) {
  for (let i = 0; i < 40; i++) {
    const [d] = await chrome.downloads.search({ id });
    if (d && (d.state === 'complete' || d.state === 'interrupted')) return d;
    await new Promise(r => setTimeout(r, 250));
  }
  return null;
}

async function runDnrTest() {
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [1],
    addRules: [{
      id: 1,
      priority: 1,
      action: {
        type: 'modifyHeaders',
        requestHeaders: [
          { header: 'User-Agent', operation: 'set', value: 'TestDNRUA/1.0' },
          { header: 'X-Test-DNR', operation: 'set', value: 'yes' },
          { header: 'Referer', operation: 'set', value: 'https://example.com/' },
          { header: 'Cookie', operation: 'set', value: 'dnrtest=1; other=abc' },
        ],
      },
      condition: {
        urlFilter: 'http://127.0.0.1:18080/file.bin',
        resourceTypes: ['other'],
      },
    }],
  });
  const id = await chrome.downloads.download({
    url: 'http://127.0.0.1:18080/file.bin?dnr=1',
    filename: 'ndb-test/dnr-test.bin',
    conflictAction: 'overwrite',
    saveAs: false,
  });
  const d = await waitDownload(id);
  return { id, state: d && d.state, error: d && d.error, filename: d && d.filename, bytesReceived: d && d.bytesReceived, totalBytes: d && d.totalBytes };
}

async function runDnrFetchTest() {
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [2],
    addRules: [{
      id: 2,
      priority: 2,
      action: {
        type: 'modifyHeaders',
        requestHeaders: [
          { header: 'User-Agent', operation: 'set', value: 'TestDnrFetchUA/1.0' },
          { header: 'X-Test-DNR', operation: 'set', value: 'dnrfetch' },
          { header: 'Origin', operation: 'set', value: 'https://pan.quark.cn' },
          { header: 'Referer', operation: 'set', value: 'https://pan.quark.cn/' },
        ],
      },
      condition: {
        urlFilter: 'http://127.0.0.1:18080/headers',
        resourceTypes: ['xmlhttprequest'],
      },
    }],
  });
  const r = await fetch('http://127.0.0.1:18080/headers?dnrfetch=1', { headers: { 'X-Test': 'dnrfetch' } });
  return await r.json();
}

async function runFrameTest() {
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [1, 3],
    addRules: [{
      id: 3,
      priority: 3,
      action: {
        type: 'modifyHeaders',
        requestHeaders: [
          { header: 'User-Agent', operation: 'set', value: 'TestDnrFrameUA/1.0' },
          { header: 'X-Test-DNR', operation: 'set', value: 'dnrframe' },
          { header: 'Referer', operation: 'set', value: 'https://example.com/' },
        ],
      },
      condition: {
        urlFilter: 'http://127.0.0.1:18080/file2.bin',
        resourceTypes: ['main_frame', 'sub_frame'],
      },
    }],
  });
  const tab = await chrome.tabs.create({ url: 'http://127.0.0.1:18080/file2.bin?frame=1', active: false });
  await new Promise(r => setTimeout(r, 2500));
  try { await chrome.tabs.remove(tab.id); } catch {}
  return { tabId: tab.id };
}

async function runTest() {
  const results = {};
  results.serverStatus = await (await fetch('http://127.0.0.1:18080/')).text();
  results.fetchHeaders = await runFetchTest();
  results.dnrFetchHeaders = await runDnrFetchTest();
  results.dnr = await runDnrTest();
  results.frame = await runFrameTest();
  return results;
}

globalThis.__runTest = runTest;
export { runTest };
export { runFetchTest, runDnrTest };
console.log('DNR test extension ready');
