export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function fetchJson(url, { headers = {}, tries = 3, timeout = 25000 } = {}) {
  let lastError;
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeout) });
      if (res.status === 429 || res.status >= 500) {
        lastError = new Error(`HTTP ${res.status}`);
        await sleep(1200 * attempt);
        continue;
      }
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        const contentType = res.headers.get('content-type') || '';
        const isHtml = contentType.includes('text/html') || /^\s*</.test(text);
        const detail = isHtml ? ' (HTML block page — likely rate-limited or blocked)' : text ? `: ${text.slice(0, 120).replace(/\s+/g, ' ')}` : '';
        throw new Error(`HTTP ${res.status}${detail}`);
      }
      return await res.json();
    } catch (err) {
      lastError = err;
      if (attempt === tries) break;
      await sleep(800 * attempt);
    }
  }
  throw lastError;
}
