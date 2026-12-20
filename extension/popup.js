(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);

  async function send(message) {
    try {
      return await chrome.runtime.sendMessage(message);
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  }

  async function refreshHelper() {
    const res = await send({ type: 'helperPing' });
    const online = Boolean(res.ok && res.online);
    $('helper-dot').className = `dot ${online ? 'ok' : 'off'}`;
    $('helper-title').textContent = online ? '加速助手已连接' : '加速助手未连接';
    $('helper-detail').textContent = online
      ? `本地多线程下载组件${res.version ? ' · v' + res.version : ''}`
      : '未检测到本地多线程组件';
    $('helper-help').hidden = online;
  }

  async function loadSettings() {
    const res = await send({ type: 'getSettings' });
    if (!res.ok) return;
    const s = res.settings;
    $('connections').value = s.connections;
    $('autocleanup').checked = s.autoCleanup !== false;
    $('baidufast').checked = s.baiduFastUA === true;
  }

  $('recheck').addEventListener('click', () => {
    refreshHelper().catch(() => {});
  });

  $('save').addEventListener('click', async () => {
    const value = Number($('connections').value);
    const res = await send({
      type: 'saveSettings',
      settings: {
        connections: Number.isFinite(value) ? value : 32,
        autoCleanup: $('autocleanup').checked,
        baiduFastUA: $('baidufast').checked,
      },
    });
    if (res.ok) {
      $('connections').value = res.settings.connections;
      $('saved').textContent = '已保存';
      setTimeout(() => { $('saved').textContent = ''; }, 1500);
    } else {
      $('saved').textContent = res.error || '保存失败';
    }
  });

  $('open-downloads').addEventListener('click', () => {
    try {
      chrome.downloads.showDefaultFolder();
    } catch {
      // Ignore.
    }
  });

  $('open-extensions').addEventListener('click', async () => {
    try {
      await chrome.tabs.create({ url: 'chrome://extensions/' });
      window.close();
    } catch (err) {
      $('saved').textContent = err?.message || '打开失败';
    }
  });

  refreshHelper().catch(() => {});
  loadSettings().catch(() => {});
})();
