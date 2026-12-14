// Checks that news links open. Some sites refuse scripts (401, 403, 429); that is "unconfirmed", not broken.
import { headersFor } from './sources.js';

export async function checkLinks(urls, { fetchImpl = fetch } = {}) {
  const out = {};
  for (const url of new Set(urls)) {
    try {
      const res = await fetchImpl(url, { headers: headersFor(url), signal: AbortSignal.timeout(20000) });
      await res.body?.cancel();
      out[url] = res.ok ? 'opens' : [401, 403, 429].includes(res.status) ? 'unconfirmed' : `HTTP ${res.status}`;
    } catch (e) {
      out[url] = e.cause?.code ?? e.message;
    }
  }
  return out;
}
