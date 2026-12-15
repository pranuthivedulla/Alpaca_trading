import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_RULES, evaluateBuy, evaluateExits, addTradingDays, assertRecordable } from '../src/rules.js';

const R = { ...DEFAULT_RULES, exit_trading_days: 3, min_approved_sources: 2 }; // fixed here so the logic is tested whatever the current settings are

const good = [
  { source: 'EDGAR', url: 'https://www.sec.gov/x', approved: true, supports: true },
  { source: 'IR', url: 'https://ir.example/x', approved: true, supports: true },
];
const sig = (over = {}) => ({
  symbol: 'ABC', kind: 'earnings', direction: 'up', surprise_pct: 0.08, price: 50,
  event_url: 'https://ir.example/x', sources: good, ...over,
});
const eq = 100000;
const base = { equity: eq, cash: 100000, position: null, rules: R, today: '2026-12-14' };

test('normal strong-news buy: 5% of equity at a 1% buffer limit', () => {
  const d = evaluateBuy({ ...base, signal: sig() });
  assert.equal(d.action, 'BUY');
  assert.equal(d.order.limit_price, 50.5);
  assert.equal(d.order.qty, 99); // 5000 / 50.5
  assert.equal(d.order.type, 'limit');
  assert.equal(d.order.time_in_force, 'day');
});

test('no event URL is refused (L3)', () => {
  const d = evaluateBuy({ ...base, signal: sig({ event_url: null }) });
  assert.equal(d.action, 'NO_TRADE');
});

test('one approved source is not enough', () => {
  const d = evaluateBuy({ ...base, signal: sig({ sources: [good[0]] }) });
  assert.equal(d.action, 'NO_TRADE');
});

test('current settings: one approved source can buy, and the shares are sold the next trading day', () => {
  assert.equal(evaluateBuy({ ...base, rules: DEFAULT_RULES, signal: sig({ kind: 'contract', sources: [good[0]] }) }).action, 'BUY');
  assert.equal(evaluateBuy({ ...base, rules: DEFAULT_RULES, signal: sig({ kind: 'contract', sources: [{ ...good[0], approved: false }] }) }).action, 'NO_TRADE');
  const friday = [{ action: 'BUY', symbol: 'ABC', at: '2026-12-11', fill: { qty: 9, at: '2026-12-11T15:00:00Z' } }];
  const exits = (today) => evaluateExits({ positions: [{ symbol: 'ABC', qty: '9' }], decisions: friday, prices: { ABC: 50 }, rules: DEFAULT_RULES, today }).length;
  assert.deepEqual([exits('2026-12-11'), exits('2026-12-14')], [0, 1]);
});

test('conflict with no filing is no trade; with an EDGAR filing it proceeds', () => {
  assert.equal(evaluateBuy({ ...base, signal: sig({ conflict: true }) }).action, 'NO_TRADE');
  assert.equal(evaluateBuy({ ...base, signal: sig({ conflict: true, filing_overrides: true }) }).action, 'BUY');
});

test('surprise above 25% is flagged, not bought', () => {
  const d = evaluateBuy({ ...base, signal: sig({ surprise_pct: 0.30 }) });
  assert.equal(d.action, 'FLAG');
});

test('holding 8% leaves 2% headroom: 2000 / 50.5 = 39 shares', () => {
  const d = evaluateBuy({ ...base, position: { market_value: '8000' }, signal: sig() });
  assert.equal(d.action, 'BUY');
  assert.equal(d.order.qty, 39);
});

test('holding at the cap blocks adds and flags', () => {
  const d = evaluateBuy({ ...base, position: { market_value: '10000' }, signal: sig() });
  assert.equal(d.action, 'FLAG');
});

test('cash floor: never spend more cash than is on hand (L1)', () => {
  const d = evaluateBuy({ ...base, cash: 1000, signal: sig() });
  assert.equal(d.action, 'BUY');
  assert.equal(d.order.qty, 19); // 1000 / 50.5
  assert.ok(d.order.qty * d.order.limit_price <= 1000);
});

test('negative news is not a buy', () => {
  assert.equal(evaluateBuy({ ...base, signal: sig({ direction: 'down' }) }).action, 'NO_TRADE');
});

test('every decision must carry a reason (L2)', () => {
  assert.throws(() => assertRecordable({ action: 'NO_TRADE', reason: '' }));
  assert.doesNotThrow(() => assertRecordable({ action: 'NO_TRADE', reason: 'quiet' }));
});

test('three trading days: Friday entry exits Wednesday', () => {
  assert.equal(addTradingDays('2026-12-11', 3), '2026-12-16'); // Fri +3 weekdays = Wed
  assert.equal(addTradingDays('2026-12-14', 3), '2026-12-17'); // Mon +3 = Thu
});

test('exit fires when the trading-day count is reached', () => {
  const decisions = [{ action: 'BUY', symbol: 'ABC', at: '2026-12-14', fill: { qty: 39, at: '2026-12-14T15:00:05Z' } }];
  const positions = [{ symbol: 'ABC', qty: '39' }];
  assert.equal(evaluateExits({ positions, decisions, prices: { ABC: 50 }, rules: R, today: '2026-12-16' }).length, 0);
  const ex = evaluateExits({ positions, decisions, prices: { ABC: 50 }, rules: R, today: '2026-12-17' });
  assert.equal(ex[0].action, 'SELL');
  assert.equal(ex[0].order.qty, 39);
});

test('close date: no buy whose sale would fall after the close; a weekend close means the last buys are two days before', async () => {
  const { closeBlocksBuy, lastBuyDay } = await import('../src/rules.js');
  assert.equal(closeBlocksBuy(null, '2026-12-17', 1), null);
  assert.equal(closeBlocksBuy('2026-12-20', '2026-12-17', 1), null); // Thu buy, sold Fri 18
  assert.match(closeBlocksBuy('2026-12-20', '2026-12-18', 1), /due for sale on 2026-12-21, after the close/); // Fri buy would sell Mon
  assert.match(closeBlocksBuy('20 Dec', '2026-12-17', 1), /not a date/);
  assert.equal(lastBuyDay('2026-12-20', 1), '2026-12-17');
  assert.equal(lastBuyDay('2026-12-18', 1), '2026-12-17');
  assert.equal(lastBuyDay('2026-12-20', 3), '2026-12-15');
});

test('a buy is refused when the pilot closes before its sale date, and allowed otherwise', () => {
  const fri = evaluateBuy({ ...base, today: '2026-12-18', rules: { ...base.rules, exit_trading_days: 1, close_date: '2026-12-20' }, signal: sig() });
  assert.equal(fri.action, 'NO_TRADE');
  assert.match(fri.reason, /closes on 2026-12-20/);
  const thu = evaluateBuy({ ...base, today: '2026-12-17', rules: { ...base.rules, exit_trading_days: 1, close_date: '2026-12-20' }, signal: sig() });
  assert.equal(thu.action, 'BUY');
});
