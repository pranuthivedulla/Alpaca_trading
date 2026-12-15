// Pure decision logic. No network. The only clock input is the `today` argument.
// Every rule here is code, never AI (see brief and nine-checks.md).

export const DEFAULT_RULES = {
  version: 'v1.0',
  cap_pct: 0.10,            // single-stock cap; changeable by email during the pilot
  size_pct: 0.05,           // fixed size per new position (approved)
  exit_trading_days: 1,     // sold 1 trading day after the buy (decided by user, 13 Dec 2026; the brief allows up to 3)
  limit_buffer_pct: 0.01,   // 1% for buys and sells (agreed 15 Dec 2026)
  earnings_threshold: 0.05, // strong news: earnings beat of at least 5% (approved)
  flag_surprise_pct: 0.25,  // surprises above 25% are flagged, not bought (approved)
  min_approved_sources: 1,  // one approved source is enough: the company's own news or its SEC filing (decided by user, 13 Dec 2026)
  min_cash_pct: 0,          // the rest of these are off until an email sets them
  max_trade_usd: null,
  max_positions: null,
  max_buys_per_day: null,
  pause_buys: false,
  avoid_symbols: [],
  same_company_counts_twice: true, // a press release and the same company's SEC filing count as two (decided by user, 13 Dec 2026)
};

// Trading runs only when the switch is clearly off. "on", a typo or a missing value all stop it.
export function isStopped(value) {
  return !['off', '0'].includes(String(value ?? '').trim().toLowerCase());
}

const round2 = (x) => Math.round(x * 100) / 100;
const pct = (x) => `${(x * 100).toFixed(1)}%`;

// Adds n weekdays to an ISO date. Ignores US market holidays (none fall in 12-20 Dec 2026).
export function addTradingDays(isoDate, n) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  let added = 0;
  while (added < n) {
    d.setUTCDate(d.getUTCDate() + 1);
    const day = d.getUTCDay();
    if (day !== 0 && day !== 6) added += 1;
  }
  return d.toISOString().slice(0, 10);
}

// Close date (agreed 15 Dec 2026): the pilot is valued at the prices its stocks actually sold for, so no buy is made
// whose sale would fall after the close. The date comes from the CLOSE_DATE setting, never from code.
// Returns the reason a buy is not allowed, or null.
export function closeBlocksBuy(closeDate, today, exitDays) {
  if (closeDate == null || closeDate === '') return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(closeDate)) return `The close date setting "${closeDate}" is not a date (YYYY-MM-DD), so new buys are held.`;
  const sellOn = addTradingDays(today, exitDays);
  return sellOn > closeDate ? `The pilot closes on ${closeDate}. A buy today would be due for sale on ${sellOn}, after the close.` : null;
}

// Last trading day a buy can be made before the close, or null.
export function lastBuyDay(closeDate, exitDays) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(closeDate ?? '')) return null;
  const d = new Date(`${closeDate}T00:00:00Z`);
  for (let i = 0; i < 30; i += 1) {
    const iso = d.toISOString().slice(0, 10);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6 && addTradingDays(iso, exitDays) <= closeDate) return iso;
    d.setUTCDate(d.getUTCDate() - 1);
  }
  return null;
}

// Approved strong-news list. Direction is OPEN: the list says "raised or cut" for guidance,
// but the brief does not say whether a cut can trigger a buy. Code buys only on positive direction.
export function isStrongNews(signal, rules) {
  switch (signal.kind) {
    case 'earnings':
      return signal.surprise_pct >= rules.earnings_threshold;
    case 'guidance':
    case 'regulator':
    case 'contract':
    case 'dividend_buyback':
      return true;
    default:
      return false;
  }
}

// Every decision carries a written reason (L2). This refuses to record one without it.
export function assertRecordable(decision) {
  if (!decision || !decision.reason || !String(decision.reason).trim()) {
    throw new Error('Decision has no written reason (L2). Not recorded.');
  }
  return decision;
}

// Evaluate one news signal for a buy. Returns BUY, NO_TRADE or FLAG, always with a reason.
export function evaluateBuy({ signal, equity, cash, position, rules, today, stocksHeld = 0, buysToday = 0 }) {
  const base = {
    at: today,
    symbol: signal.symbol,
    kind: signal.kind,
    rule_version: rules.version,
    event_url: signal.event_url ?? null,
    sources: (signal.sources || []).map((s) => s.url),
  };
  const no = (reason) => ({ ...base, action: 'NO_TRADE', reason });

  // L3: every position opens on a specific news event with its source URL.
  if (!signal.event_url) return no('No specific news event with a source URL (L3).');

  if (!isStrongNews(signal, rules)) {
    return no(`Not strong news under the approved list (kind: ${signal.kind}, surprise: ${signal.surprise_pct ?? 'n/a'}).`);
  }
  if (signal.conflict && !signal.filing_overrides) {
    return no('Sources conflict with no tie-breaker. An EDGAR filing overrides news only for the fact it states.');
  }
  if (signal.direction !== 'up') {
    return no('Not a positive signal. Buys need positive news (direction rule OPEN with committee).');
  }

  if (rules.pause_buys) return no('New buys are paused by a rule change.');
  const closed = closeBlocksBuy(rules.close_date, today, rules.exit_trading_days);
  if (closed) return no(closed);
  if (rules.avoid_symbols?.includes(signal.symbol)) return no(`${signal.symbol} is on the list of stocks to avoid.`);
  if (rules.max_buys_per_day != null && buysToday >= rules.max_buys_per_day) return no(`The limit of ${rules.max_buys_per_day} new buys a day has been reached.`);
  if (rules.max_positions != null && !position && stocksHeld >= rules.max_positions) return no(`The limit of ${rules.max_positions} stocks held at once has been reached.`);

  const approved = (signal.sources || []).filter((s) => s.approved && s.supports);
  const distinct = new Set(approved.map((s) => (rules.same_company_counts_twice ? s.id : s.publisher) ?? s.url)).size;
  if (distinct < rules.min_approved_sources) {
    return no(`Only ${distinct} approved source(s) support this; ${rules.min_approved_sources} required.`);
  }

  if (signal.kind === 'earnings' && signal.surprise_pct > rules.flag_surprise_pct) {
    return { ...base, action: 'FLAG', reason: `Surprise of ${pct(signal.surprise_pct)} is above ${pct(rules.flag_surprise_pct)}. Not bought; flagged for a person to review.` };
  }

  // Cap: total holding in the stock (existing plus new) must stay under cap_pct.
  const heldValue = position ? Number(position.market_value) : 0;
  const held = equity > 0 ? heldValue / equity : 0;
  const headroom = Math.max(0, rules.cap_pct - held);
  if (headroom <= 0) {
    return { ...base, action: 'FLAG', reason: `Holding is ${pct(held)}, at or above the ${pct(rules.cap_pct)} cap. Adds blocked; no forced sale.` };
  }

  if (!(signal.price > 0)) return { ...no('No current price available.'), needs_price: true };

  // Sizing: fixed 5% of equity, limited to headroom. Limit price = seen price plus buffer.
  const limit = round2(signal.price * (1 + rules.limit_buffer_pct));
  const notional = Math.min(Math.min(rules.size_pct, headroom) * equity, rules.max_trade_usd ?? Infinity);
  const spendable = Math.max(0, cash - (rules.min_cash_pct ?? 0) * equity);
  // L1: cash must never run out, so the quantity is also capped by cash on hand.
  const qty = Math.min(Math.floor(notional / limit), Math.floor(spendable / limit));
  if (qty < 1) {
    return no('Sized quantity is under one share after the cap, the trade limit and the cash to keep.');
  }

  return {
    ...base,
    action: 'BUY',
    reason: `Strong ${signal.kind} news with ${distinct} approved source${distinct === 1 ? '' : 's'}. Size ${qty} at limit ${limit} (${pct((qty * limit) / equity)} of equity; held ${pct(held)} before this order).`,
    sources: approved.map((s) => s.url),
    order: { symbol: signal.symbol, qty, side: 'buy', type: 'limit', time_in_force: 'day', limit_price: limit },
  };
}

// Shares still held from each filled buy, oldest first. Filled sells use up the oldest purchase first.
export function openLots(decisions, symbol) {
  const filled = (action) => decisions.filter((d) => d.action === action && d.symbol === symbol && d.fill?.qty > 0);
  let sold = filled('SELL').reduce((n, d) => n + d.fill.qty, 0);
  return filled('BUY')
    .map((d) => ({ entry: (d.fill.at ?? d.at).slice(0, 10), qty: d.fill.qty }))
    .sort((a, b) => a.entry.localeCompare(b.entry))
    .flatMap((lot) => {
      const used = Math.min(sold, lot.qty);
      sold -= used;
      return lot.qty > used ? [{ ...lot, qty: lot.qty - used }] : [];
    });
}

// Exits: each purchase is sold exit_trading_days after it filled, on its own date.
// Exits are limit orders, 1% below the last price (agreed 15 Dec 2026).
export function evaluateExits({ positions, decisions, prices, rules, today }) {
  const out = [];
  for (const p of positions) {
    const base = { at: today, symbol: p.symbol, kind: 'exit', rule_version: rules.version };
    const held = Math.abs(Number(p.qty));
    const lots = openLots(decisions, p.symbol);
    const tracked = lots.reduce((n, l) => n + l.qty, 0);
    if (held > tracked && !decisions.some((d) => d.kind === 'untracked' && d.symbol === p.symbol && d.at === today)) {
      out.push({ ...base, kind: 'untracked', action: 'FLAG', reason: `${held - tracked} of ${held} ${p.symbol} shares do not match any filled buy in the log. They will not be sold automatically.` });
    }
    const due = lots.filter((l) => today >= addTradingDays(l.entry, rules.exit_trading_days));
    const qty = Math.min(held, due.reduce((n, l) => n + l.qty, 0));
    if (qty <= 0) continue;
    const entries = [...new Set(due.map((l) => l.entry))].join(', ');
    const price = prices[p.symbol];
    if (!price) {
      out.push({ ...base, action: 'FLAG', reason: `Exit due for shares bought ${entries}, but no price available this cycle.` });
      continue;
    }
    out.push({
      ...base,
      action: 'SELL',
      reason: `${rules.exit_trading_days}-trading-day exit reached for ${qty} of ${held} shares (bought ${entries}).`,
      order: { symbol: p.symbol, qty, side: 'sell', type: 'limit', time_in_force: 'day', limit_price: round2(price * (1 - rules.limit_buffer_pct)) },
    });
  }
  return out;
}
