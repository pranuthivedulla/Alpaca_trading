// Alpaca paper-trading client. Paper endpoint only (brief: never a live account).
const PAPER = 'https://paper-api.alpaca.markets';
const MAX_PRICE_AGE_MS = 15 * 60 * 1000;

export function makeBroker({ keyId, secret, base = PAPER }) {
  if (base !== PAPER) throw new Error(`Refusing non-paper base URL: ${base}`);
  if (!keyId || !secret) throw new Error('Missing ALPACA_KEY_ID or ALPACA_SECRET_KEY (set in .env or repo secrets).');
  const headers = { 'APCA-API-KEY-ID': keyId, 'APCA-API-SECRET-KEY': secret, 'Content-Type': 'application/json' };
  const call = async (method, path, body, host = base) => {
    const res = await fetch(`${host}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
    const text = await res.text();
    if (!res.ok) throw Object.assign(new Error(`Alpaca ${method} ${path} failed: ${res.status} ${text}`), { status: res.status });
    return text ? JSON.parse(text) : null;
  };
  return {
    account: () => call('GET', '/v2/account'),
    positions: () => call('GET', '/v2/positions'),
    // Market data only. A last trade from before today's session is refused.
    lastPrice: async (symbol, now) => {
      const { trade } = await call('GET', `/v2/stocks/${encodeURIComponent(symbol)}/trades/latest?feed=iex`, undefined, 'https://data.alpaca.markets');
      if (!(trade?.p > 0)) throw new Error(`No last trade for ${symbol}.`);
      if (!(now - new Date(trade.t) <= MAX_PRICE_AGE_MS)) throw new Error(`Last ${symbol} trade is too old (${trade.t}).`);
      return trade.p;
    },
    // Closing price of one past day across all US exchanges, not adjusted for later splits or dividends.
    closePrice: async (symbol, date) => {
      const { bars } = await call('GET', `/v2/stocks/${encodeURIComponent(symbol)}/bars?timeframe=1Day&start=${date}&end=${date}&feed=sip&adjustment=raw`, undefined, 'https://data.alpaca.markets');
      const bar = (bars ?? []).find((b) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(b.t)) === date);
      if (!(bar?.c > 0)) throw new Error(`No closing price for ${symbol} on ${date}.`);
      return bar.c;
    },
    openOrders: async () => {
      const orders = await call('GET', '/v2/orders?status=open&limit=500');
      if (orders.length === 500) throw new Error('500 or more open orders; cannot be sure the list is complete.');
      return orders;
    },
    findOrder: async (id) => {
      try {
        return await call('GET', `/v2/orders:by_client_order_id?client_order_id=${encodeURIComponent(id)}`);
      } catch (e) {
        if (e.status === 404) return null;
        throw e;
      }
    },
    placeOrder: (o) => call('POST', '/v2/orders', { ...o, qty: String(o.qty), limit_price: String(o.limit_price) }),
  };
}
