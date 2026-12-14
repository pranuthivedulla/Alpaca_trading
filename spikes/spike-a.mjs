// Spike A: one limit BUY on the Alpaca PAPER account, 1% above the last trade, and time the fill.
// Never sells. Usage: node spikes/spike-a.mjs [SYMBOL] [QTY]
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeBroker } from '../src/alpaca.js';

process.loadEnvFile(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.env'));

const symbol = (process.argv[2] || 'AAPL').toUpperCase();
const qty = Number(process.argv[3] || 1);
const PAPER = 'https://paper-api.alpaca.markets';
const WAIT_MS = 10 * 60 * 1000;

const keyId = process.env.ALPACA_KEY_ID;
const secret = process.env.ALPACA_SECRET_KEY;
// Throws on a non-paper base URL or a missing key.
const broker = makeBroker({ keyId, secret, base: process.env.ALPACA_BASE_URL || PAPER });

const call = async (url, method = 'GET') => {
  const res = await fetch(url, { method, headers: { 'APCA-API-KEY-ID': keyId, 'APCA-API-SECRET-KEY': secret } });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${url} failed: ${res.status} ${text}`);
  return text ? JSON.parse(text) : null;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const clock = await call(`${PAPER}/v2/clock`);
if (!clock.is_open) {
  console.log(`Market is closed. Next open: ${clock.next_open}. No order placed.`);
  process.exit(1);
}

const account = await broker.account();
const positions = await broker.positions();
console.log(`Paper account: cash ${account.cash}, equity ${account.equity}, open positions ${positions.length}.`);

const { trade } = await call(`https://data.alpaca.markets/v2/stocks/${symbol}/trades/latest?feed=iex`);
const last = trade.p;
const limit = Math.round(last * 1.01 * 100) / 100;
if (qty * limit > Number(account.cash)) throw new Error('Order would exceed cash. No order placed.');
console.log(`${symbol}: last IEX trade ${last} at ${trade.t}. Limit buy ${qty} at ${limit}.`);

const sentAt = Date.now();
// Fixed client_order_id per day: Alpaca should reject a second run, so a re-run cannot buy twice.
let order = await broker.placeOrder({
  symbol, qty, side: 'buy', type: 'limit', time_in_force: 'day', limit_price: limit,
  client_order_id: `spike-a-${new Date().toISOString().slice(0, 10)}`,
});
console.log(`Order ${order.id} sent, status ${order.status}.`);

const done = ['filled', 'canceled', 'expired', 'rejected'];
while (!done.includes(order.status) && Date.now() - sentAt < WAIT_MS) {
  await sleep(2000);
  order = await call(`${PAPER}/v2/orders/${order.id}`);
}

if (order.status === 'filled') {
  const secs = (new Date(order.filled_at) - new Date(order.submitted_at)) / 1000;
  console.log(`FILLED ${order.filled_qty} at ${order.filled_avg_price} after ${secs.toFixed(1)}s (Alpaca timestamps). Position left open; no sell placed.`);
} else {
  console.log(`NOT FILLED after ${((Date.now() - sentAt) / 1000).toFixed(0)}s: status ${order.status}, filled qty ${order.filled_qty}.`);
  if (!done.includes(order.status)) {
    await call(`${PAPER}/v2/orders/${order.id}`, 'DELETE');
    console.log('Cancelled the unfilled order.');
  }
}
