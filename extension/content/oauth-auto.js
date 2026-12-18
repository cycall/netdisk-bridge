(function () {
  'use strict';
  if (!location.pathname.startsWith('/oauth/')) return;
  if (/login_success/.test(location.pathname)) return;
  let clicked = false;

  function addBanner() {
    try {
      if (document.getElementById('ndb-oauth-banner')) return;
      const banner = document.createElement('div');
      banner.id = 'ndb-oauth-banner';
      banner.textContent = '网盘直下：正在完成百度授权。请在页面中点击「授权」；如果要求登录，请先登录。授权成功后会跳回并自动开始下载。';
      banner.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:2147483647;max-width:620px;width:calc(100% - 32px);box-sizing:border-box;padding:10px 16px;border-radius:10px;background:#ffffff;color:#1f2937;border:1px solid #cbd5e1;box-shadow:0 6px 24px rgba(15,23,42,.18);font:14px/1.6 "Microsoft YaHei",sans-serif;text-align:center;pointer-events:none;';
      document.documentElement.appendChild(banner);
    } catch {
      // A banner is only a fallback hint; never let it block the OAuth flow.
    }
  }

  function visible(el) {
    if (!el) return false;
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function clickTarget(el, why) {
    if (!el || clicked || !visible(el)) return;
    clicked = true;
    console.info('[netdisk-bridge] consent click', why, el.tagName, el.id || '', String(el.innerText || el.value || '').trim().slice(0, 30));
    el.click();
  }

  function clickConsent() {
    if (clicked) return;
    // The real consent page uses this exact button. Prefer it over any text lookup.
    const primary = document.querySelector('button#auth-allow, #auth-allow');
    if (primary && visible(primary)) {
      clickTarget(primary, 'auth-allow');
      return;
    }
    // Fallback only for real buttons; never click links such as "授权管理".
    const okText = /^(同意|授权|允许|同意授权|授权并继续|同意并继续|确认授权|授权访问|同意并授权|允许访问)$/;
    const badText = /登录|管理|绑定|查看|记录|设备|密码|取消|拒绝|返回|切换账号|注册|注销|解绑|已有/;
    const nodes = Array.from(document.querySelectorAll('button, input[type=submit], input[type=button], [role=button]'));
    const target = nodes.find((el) => {
      if (!visible(el)) return false;
      const text = String(el.innerText || el.value || '').trim();
      if (!text || text.length > 16) return false;
      if (badText.test(text)) return false;
      return okText.test(text);
    });
    if (target) clickTarget(target, 'text-button');
  }

  addBanner();
  setTimeout(clickConsent, 1200);
  const timer = setInterval(clickConsent, 1000);
  window.addEventListener('pagehide', () => clearInterval(timer), { once: true });
})();
