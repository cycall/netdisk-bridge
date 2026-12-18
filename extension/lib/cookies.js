export async function getCookieList({ domain, url } = {}) {
  try {
    if (url) return await chrome.cookies.getAll({ url });
    if (domain) return await chrome.cookies.getAll({ domain });
  } catch {
    return [];
  }
  return [];
}

export async function cookieHeaderForDomain(domain) {
  const list = await getCookieList({ domain });
  const best = new Map();
  const now = Date.now() / 1000;
  for (const c of list) {
    if (c.expirationDate && c.expirationDate < now) continue;
    const prev = best.get(c.name);
    const score = [c.domain === `.${domain}`, c.domain === domain, c.path?.length || 0];
    if (!prev || score[0] > prev.score[0] || (score[0] === prev.score[0] && score[1] > prev.score[1]) || (score[0] === prev.score[0] && score[1] === prev.score[1] && score[2] > prev.score[2])) {
      best.set(c.name, { value: c.value, score });
    }
  }
  return [...best].map(([name, item]) => `${name}=${item.value}`).join('; ');
}

export async function cookieHeaderForUrl(url) {
  const list = await getCookieList({ url });
  const now = Date.now() / 1000;
  return list
    .filter((c) => !c.expirationDate || c.expirationDate >= now)
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
}

export async function getCookieValue(name, url) {
  try {
    const cookie = await chrome.cookies.get({ name, url });
    return cookie?.value || '';
  } catch {
    return '';
  }
}
