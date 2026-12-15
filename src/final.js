// Final value of the pilot (agreed 15 Dec 2026): stocks count at the prices they actually sold for, and any shares
// still unsold at the close count at the official closing price of the last trading day.
// Worked out from the decision log, so sales made after the close cannot change it.
import { openLots } from './rules.js';

const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '');

// Last weekday on or before the close date. US market holidays are not handled (none fall in the pilot week).
export function lastSession(closeDate) {
  if (!isDate(closeDate)) return null;
  const d = new Date(`${closeDate}T00:00:00Z`);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

// Returns null until the market has shut on the last trading day. Throws if a closing price cannot be read.
export async function finalValue({ now, closeDate, decisions, start, closePrice }) {
  const session = lastSession(closeDate);
  // The market shuts at 21:00 UTC; free price data arrives 15 minutes later.
  if (!session || now < new Date(`${session}T21:20:00Z`)) return null;
  const end = new Date(`${session}T21:00:00Z`);
  const filled = decisions.filter((d) => ['BUY', 'SELL'].includes(d.action) && d.fill?.qty > 0 && new Date(d.fill.at ?? `${d.at}T15:00:00Z`) <= end);
  const missing = filled.find((d) => !(d.fill.avg_price > 0));
  if (missing) throw new Error(`No fill price recorded for ${missing.symbol}.`);
  const cash = filled.reduce((n, d) => n + (d.action === 'SELL' ? 1 : -1) * d.fill.qty * d.fill.avg_price, start);
  const unsold = [];
  for (const symbol of [...new Set(filled.map((d) => d.symbol))]) {
    const qty = openLots(filled, symbol).reduce((n, l) => n + l.qty, 0);
    if (qty > 0) unsold.push({ symbol, qty, price: await closePrice(symbol, session) });
  }
  return { session, cash, unsold, value: cash + unsold.reduce((n, u) => n + u.qty * u.price, 0) };
}
