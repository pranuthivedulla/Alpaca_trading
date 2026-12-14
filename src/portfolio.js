// Saves what the dashboard shows: the account after each cycle, and whether trading is stopped.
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
export function saveStopState(stopped, now = new Date()) {
  if (read(STATUS)?.stopped !== stopped) fs.writeFileSync(STATUS, JSON.stringify({ stopped, since: now.toISOString() }) + '\n');
}
