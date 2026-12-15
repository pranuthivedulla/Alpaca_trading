// Saves what the dashboard shows: the account after each cycle, whether trading is stopped, and the close date.
import fs from 'node:fs';

const PORTFOLIO = new URL('../data/portfolio.json', import.meta.url);
const STATUS = new URL('../data/status.json', import.meta.url);
const read = (file) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null);

export function nextPortfolio(old, { now, account, positions }) {
  const point = { at: now.toISOString(), equity: Number(account.equity), cash: Number(account.cash) };
  return {
    ...point,
    positions: positions.map((p) => ({ symbol: p.symbol, qty: Number(p.qty), value: Number(p.market_value), gain: Number(p.unrealized_pl) })),
    history: [...(old?.history ?? []), point],
  };
}

export function savePortfolio(state) {
  fs.writeFileSync(PORTFOLIO, JSON.stringify(nextPortfolio(read(PORTFOLIO), state), null, 1) + '\n');
}

// Written only when it changes, so a stopped system does not commit every 15 minutes.
export function saveStopState(stopped, now = new Date(), closeDate = null) {
  const old = read(STATUS);
  if (old?.stopped === stopped && (old?.close_date ?? null) === closeDate) return;
  const since = old?.stopped === stopped ? old.since : now.toISOString();
  fs.writeFileSync(STATUS, JSON.stringify({ stopped, since, close_date: closeDate }) + '\n');
}
