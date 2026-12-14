import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runCycle } from '../src/cycle.js';
import { DEFAULT_RULES, isStopped } from '../src/rules.js';

const R = { ...DEFAULT_RULES, exit_trading_days: 3, min_approved_sources: 2 }; // fixed here so the logic is tested whatever the current settings are

const fakeBroker = (placed, over = {}) => ({
  openOrders: async () => [],
  findOrder: async () => null,
  account: async () => ({ equity: '100000', cash: '100000' }),
  positions: async () => [],
  placeOrder: async (o) => { placed.push(o); return { id: 'fake' }; },
  ...over,
});
const src = [{ source: 'EDGAR', url: 'https://www.sec.gov/x', approved: true, supports: true },
             { source: 'IR', url: 'https://ir.example/x', approved: true, supports: true }];

test('no signals: records a NO_TRADE with a reason and places nothing', async () => {
  const placed = [];
  const out = await runCycle({ now: new Date('2026-12-14T15:00:00Z'), rules: R, broker: fakeBroker(placed),
    sources: async () => [], scorer: async (s) => s, readDecisions: () => [] });
  assert.equal(out[0].action, 'NO_TRADE');
  assert.ok(out[0].reason);
  assert.equal(placed.length, 0);
});

test('strong signal: places one limit day order and records the BUY', async () => {
  const placed = [];
  const sig = { symbol: 'ABC', kind: 'earnings', direction: 'up', surprise_pct: 0.08, price: 50,
    event_url: 'https://ir.example/x', sources: src };
  const out = await runCycle({ now: new Date('2026-12-14T15:00:00Z'), rules: R, broker: fakeBroker(placed),
    sources: async () => [sig], scorer: async (s) => s, readDecisions: () => [] });
  assert.equal(out[0].action, 'BUY');
  assert.equal(placed.length, 1);
  assert.equal(placed[0].type, 'limit');
  assert.equal(placed[0].time_in_force, 'day');
});

const signal = (symbol, url = `https://ir.example/${symbol}`) => ({ symbol, kind: 'earnings', direction: 'up', surprise_pct: 0.08, price: 50, event_url: url, sources: src });
const run = (signals, over = {}, past = []) => {
  const placed = [];
  return runCycle({ now: new Date('2026-12-17T15:00:00Z'), rules: R, broker: fakeBroker(placed, over),
    sources: async () => signals, scorer: async (s) => s, readDecisions: () => past }).then((out) => ({ out, placed }));
};
const openBuy = (o) => ({ openOrders: async () => [{ symbol: 'ZZZ', side: 'buy', qty: '100', filled_qty: '0', limit_price: '50', ...o }] });
const held = { positions: async () => [{ symbol: 'ABC', qty: '99', market_value: '4950', current_price: '50' }] };
const oldBuy = { at: '2026-12-14', action: 'BUY', symbol: 'ABC', order: { client_order_id: 'x', side: 'buy' }, fill: { status: 'filled', qty: 99, at: '2026-12-14T15:00:05Z', final: true } };

test('stop switch: only "off" or "0" lets a cycle run', () => {
  for (const v of ['on', 'ON', '1', 'true', '', undefined, 'oof']) assert.equal(isStopped(v), true, String(v));
  for (const v of ['off', ' OFF ', '0']) assert.equal(isStopped(v), false, v);
});

test('same news event is not ordered twice, in later cycles or within one', async () => {
  const first = await run([signal('ABC')]);
  const later = await run([signal('ABC')], {}, first.out);
  assert.equal(later.placed.length, 0);
  assert.match(later.out[0].reason, /already been ordered/);
  const both = await run([signal('ABC', 'https://a.example/1'), signal('ABC', 'https://a.example/2')]);
  assert.equal(both.placed.length, 1);
});

test('an open buy or sell order blocks a second one for that stock', async () => {
  assert.equal((await run([signal('ABC')], openBuy({ symbol: 'ABC' }))).placed.length, 0);
  const due = await run([], held, [oldBuy]);
  assert.equal(due.placed[0].side, 'sell');
  const again = await run([], { ...held, openOrders: async () => [{ symbol: 'ABC', side: 'sell', qty: '99' }] }, [oldBuy]);
  assert.equal(again.placed.length, 0);
});

test('open buys reserve cash, less what has filled; unknown cost reserves all', async () => {
  const cash = (o) => ({ account: async () => ({ equity: '100000', cash: '6000' }), ...openBuy(o) });
  assert.equal((await run([signal('ABC')], cash({}))).placed[0].qty, 19); // 6000 - 5000 = 1000
  assert.equal((await run([signal('ABC')], cash({ filled_qty: '50' }))).placed[0].qty, 69); // 6000 - 2500
  assert.equal((await run([signal('ABC')], cash({ limit_price: null }))).placed.length, 0);
});

test('a failed order is recorded and does not stop the next one', async () => {
  const fail = (findOrder) => ({ findOrder, placeOrder: async (o) => { if (o.symbol === 'ABC') throw new Error('timeout'); return { id: 'ok', status: 'new' }; } });
  const actions = async (f) => (await run([signal('ABC'), signal('DEF')], fail(f))).out.map((d) => d.action);
  assert.deepEqual(await actions(async () => null), ['NO_TRADE', 'BUY']);
  assert.deepEqual(await actions(async () => ({ id: 'found', status: 'new' })), ['BUY', 'BUY']);
  assert.deepEqual(await actions(async () => { throw new Error('down'); }), ['FLAG', 'BUY']);
});

// A small pretend Alpaca that keeps its orders, so whole weeks can be played through.
const pretend = () => {
  const orders = [];
  const log = [];
  let now;
  const net = () => orders.reduce((n, o) => n + (o.side === 'buy' ? 1 : -1) * Number(o.filled_qty), 0);
  const broker = {
    account: async () => ({ equity: '100000', cash: '100000' }),
    positions: async () => (net() ? [{ symbol: 'ABC', qty: String(net()), market_value: String(net() * 50), current_price: '50' }] : []),
    openOrders: async () => orders.filter((o) => o.status === 'new'),
    findOrder: async (id) => orders.find((o) => o.client_order_id === id) ?? null,
    placeOrder: async (o) => { const n = { ...o, status: 'new', filled_qty: '0', submitted: now }; orders.push(n); return { ...n }; },
  };
  const cycle = async (day, signals = []) => {
    now = `${day}T15:00:00Z`;
    let past;
    const out = await runCycle({ now: new Date(now), rules: R, broker, sources: async () => signals, scorer: async (s) => s,
      readDecisions: () => structuredClone(log), saveDecisions: (all) => { past = all; } });
    log.splice(0, log.length, ...past, ...out);
    return out;
  };
  const end = (status, qty) => { const o = orders.at(-1); Object.assign(o, { status, filled_qty: String(qty ?? o.qty), filled_at: status === 'filled' ? now : null }); };
  return { orders, log, cycle, end };
};
const sells = (out) => out.filter((d) => d.action === 'SELL').map((d) => d.order.qty);

test('an add is sold on its own date and does not delay the first purchase', async () => {
  const p = pretend();
  await p.cycle('2026-12-14', [signal('ABC', 'https://a.example/1')]); p.end('filled');
  await p.cycle('2026-12-15', [{ ...signal('ABC', 'https://a.example/2'), price: 100 }]); p.end('filled');
  assert.deepEqual(p.orders.map((o) => o.qty), [99, 49]);
  assert.deepEqual(sells(await p.cycle('2026-12-16')), []);
  assert.deepEqual(sells(await p.cycle('2026-12-17')), [99]); p.end('filled');
  assert.deepEqual(sells(await p.cycle('2026-12-17')), []);
  assert.deepEqual(sells(await p.cycle('2026-12-18')), [49]); p.end('filled');
  assert.deepEqual(sells(await p.cycle('2026-12-21')), []);
});

test('a buy that never fills becomes a no-trade with its reason', async () => {
  const p = pretend();
  await p.cycle('2026-12-14', [signal('ABC')]); p.end('expired', 0);
  await p.cycle('2026-12-15');
  assert.equal(p.log[0].action, 'NO_TRADE');
  assert.match(p.log[0].reason, /BUY order expired without filling.*Strong earnings news/);
});

test('part fills: only filled shares are sold, and an unfinished sale is retried next day', async () => {
  const p = pretend();
  await p.cycle('2026-12-14', [signal('ABC')]); p.end('expired', 40);
  assert.deepEqual(sells(await p.cycle('2026-12-17')), [40]); p.end('expired', 15);
  assert.deepEqual(sells(await p.cycle('2026-12-18')), [25]);
});

test('an order with an unknown outcome is resolved next cycle', async () => {
  const flagged = { at: '2026-12-14', action: 'FLAG', symbol: 'ABC', reason: 'unknown', intended_reason: 'Strong news.', order: { side: 'buy', client_order_id: 'q' } };
  let saved;
  const go = (findOrder) => runCycle({ now: new Date('2026-12-15T15:00:00Z'), rules: R, broker: fakeBroker([], { findOrder }),
    sources: async () => [], scorer: async (s) => s, readDecisions: () => [flagged], saveDecisions: (a) => { saved = a; } });
  await go(async () => ({ status: 'filled', filled_qty: '9', filled_at: '2026-12-14T15:00:00Z' }));
  assert.deepEqual([saved[0].action, saved[0].reason, saved[0].fill.qty], ['BUY', 'Strong news.', 9]);
  await go(async () => null);
  assert.equal(saved[0].action, 'NO_TRADE');
});

test('shares the log cannot explain are flagged once a day and never sold', async () => {
  const first = await run([], held);
  assert.equal(first.placed.length, 0);
  assert.equal(first.out[0].kind, 'untracked');
  assert.equal((await run([], held, first.out)).out.some((d) => d.kind === 'untracked'), false);
});
