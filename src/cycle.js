// One trading cycle: read state, get signals, decide (code), place orders, record every decision.
import { createHash } from 'node:crypto';
import { evaluateBuy, evaluateExits, assertRecordable } from './rules.js';

const DEAD = ['canceled', 'expired', 'rejected', 'replaced'];

// The same news event always gives the same ID, so Alpaca refuses a second order for it.
const buyId = (d) => `buy-${d.symbol}-${createHash('sha256').update(d.event_url).digest('hex').slice(0, 24)}`;

// Cash already promised to open buy orders. An order with no limit price has no known cost, so it reserves everything.
function reservedCash(openOrders) {
  return openOrders.filter((o) => o.side === 'buy').reduce((sum, o) => {
    const cost = (Number(o.qty) - Number(o.filled_qty || 0)) * Number(o.limit_price);
    return sum + (o.limit_price && o.qty && Number.isFinite(cost) ? cost : Infinity);
  }, 0);
}

// Copies Alpaca's view of an order onto its decision. An order that ended with no fill becomes a no-trade.
function settle(d, o) {
  const { intended_reason: reason = d.reason, ...rest } = d;
  const qty = Number(o.filled_qty || 0);
  const ended = DEAD.includes(o.status);
  const fill = { status: o.status, qty, avg_price: Number(o.filled_avg_price) || null, at: o.filled_at ?? null, final: ended || o.status === 'filled' };
  const side = d.order.side.toUpperCase();
  if (ended && qty === 0) return { ...rest, action: 'NO_TRADE', reason: `${side} order ${o.status} without filling. Original reason: ${reason}`, fill, broker_response: o };
  return { ...rest, action: side, reason, fill, broker_response: o };
}

const neverPlaced = ({ intended_reason, ...d }, why) => ({ ...d, action: 'NO_TRADE', reason: `${d.order.side.toUpperCase()} order not accepted. ${why}` });

// Never throws: one failed order must not stop the others from being recorded.
async function place(d, broker) {
  try {
    return settle(d, await broker.placeOrder(d.order));
  } catch (e) {
    // The order may have reached Alpaca even though the reply failed, so look for it.
    try {
      const order = await broker.findOrder(d.order.client_order_id);
      return order ? settle(d, order) : neverPlaced(d, e.message);
    } catch (e2) {
      return { ...d, action: 'FLAG', intended_reason: d.reason, reason: `${d.action} order outcome unknown; checked again next cycle. ${e.message} Lookup: ${e2.message}` };
    }
  }
}

// Brings earlier orders up to date. Throws if Alpaca cannot be read: no exits on guesswork.
export async function refresh(past, broker) {
  const out = [];
  for (const d of past) {
    if (!d.order || d.action === 'NO_TRADE' || d.fill?.final) {
      out.push(d);
      continue;
    }
    const order = await broker.findOrder(d.order.client_order_id);
    if (order) out.push(settle(d, order));
    else out.push(d.action === 'FLAG' ? neverPlaced(d, 'It never reached Alpaca.') : d);
  }
  return out;
}

export async function runCycle({ now, rules, broker, sources, scorer, readDecisions, saveDecisions = () => {} }) {
  const today = now.toISOString().slice(0, 10);
  const signals = await scorer(await sources());
  // Orders before positions and cash: a fill in between is then counted twice, never missed.
  const openOrders = await broker.openOrders();
  const account = await broker.account();
  const positions = await broker.positions();
  const past = await refresh(readDecisions(), broker);
  saveDecisions(past);
  let cash = Math.max(0, Number(account.cash) - reservedCash(openOrders));
  const equity = Number(account.equity);
  const decisions = [];

  const ordered = new Set(past.filter((d) => d.action === 'BUY' || d.fill).map((d) => d.order?.client_order_id));
  const pendingBuys = new Set(openOrders.filter((o) => o.side === 'buy').map((o) => o.symbol));
  const pendingSells = new Set(openOrders.filter((o) => o.side === 'sell').map((o) => o.symbol));
  const stocks = new Set([...positions.map((p) => p.symbol), ...pendingBuys]);
  // Every buy order sent today counts towards the daily limit, filled or not.
  let buysToday = past.filter((d) => d.at === today && d.order?.side === 'buy' && (d.action === 'BUY' || d.fill)).length;
  const skip = (d, reason) => {
    const { order, ...rest } = d;
    return { ...rest, action: 'NO_TRADE', reason };
  };

  // Exits go first so a new buy in the same stock cannot get in their way.
  const prices = Object.fromEntries(positions.map((p) => [p.symbol, Number(p.current_price)]));
  for (const d of evaluateExits({ positions, decisions: past, prices, rules, today })) {
    if (d.action === 'SELL') d.order.client_order_id = `exit-${d.symbol}-${now.getTime()}`;
    decisions.push(d.action === 'SELL' && pendingSells.has(d.symbol) ? skip(d, `Exit is due; a sell order for ${d.symbol} is already open.`) : d);
  }

  if (signals.length === 0) {
    decisions.push({ at: today, action: 'NO_TRADE', symbol: null, reason: 'No approved-source news this cycle.' });
  }
  for (const s of signals) {
    const pos = positions.find((p) => p.symbol === s.symbol);
    if (s.retry) {
      decisions.push({ at: today, symbol: s.symbol, action: 'NO_TRADE', rule_version: rules.version, reason: s.retry, retry_ids: s.item_ids });
      continue;
    }
    const state = { equity, cash, position: pos, rules, today, stocksHeld: stocks.size, buysToday };
    let d = evaluateBuy({ signal: s, ...state });
    if (d.needs_price) {
      try {
        d = evaluateBuy({ signal: { ...s, price: await broker.lastPrice(s.symbol, now) }, ...state });
      } catch (e) {
        const { needs_price, ...rest } = d;
        d = { ...rest, reason: `No usable price, so no trade; retried next cycle. ${e.message}`, retry_ids: s.item_ids };
      }
    }
    if (s.summary) d.reason = `${d.reason} News: ${s.summary}`;
    if (d.action === 'BUY') {
      d.order.client_order_id = buyId(d);
      if (ordered.has(d.order.client_order_id)) d = skip(d, 'This news event has already been ordered.');
      else if (pendingBuys.has(d.symbol)) d = skip(d, `A buy order for ${d.symbol} is already open. No second order until it fills or ends.`);
      else {
        cash -= d.order.qty * d.order.limit_price;
        pendingBuys.add(d.symbol);
        stocks.add(d.symbol);
        buysToday += 1;
      }
    }
    decisions.push(d);
  }

  decisions.forEach(assertRecordable);
  const recorded = [];
  for (const d of decisions) recorded.push(d.action === 'BUY' || d.action === 'SELL' ? await place(d, broker) : d);
  return recorded;
}
