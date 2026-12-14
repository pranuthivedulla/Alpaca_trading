import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReport } from '../src/report.js';
import { DEFAULT_RULES } from '../src/rules.js';

const rules = { ...DEFAULT_RULES, exit_trading_days: 3, min_approved_sources: 2 }; // fixed here so the logic is tested whatever the current settings are

const base = { now: new Date('2026-12-18T14:00:00Z'), since: new Date('2026-12-17T14:00:00Z'), rules, stopped: false, sources: [{ id: 'a', status: 'proposed' }],
  news: { checked_at: null, errors: [], ai_calls: { '2026-12-16': 50, '2026-12-17': 3 } }, account: { equity: '100000', cash: '100000' }, positions: [], decisions: [] };
const buy = (o = {}) => ({ action: 'BUY', symbol: 'ABC', at: '2026-12-17', recorded_at: '2026-12-17T15:00:00Z', reason: 'Why.', event_url: 'https://x.example/1', rule_version: 'v1.0',
  order: { qty: 10, limit_price: 50.5 }, fill: { qty: 10, avg_price: 50, at: '2026-12-17T15:00:10Z', final: true }, ...o });

test('a quiet day is reported plainly and repeated reasons are counted once', () => {
  const n = (t) => ({ action: 'NO_TRADE', symbol: null, reason: 'No news.', recorded_at: t });
  const { subject, body } = buildReport({ ...base, decisions: [n('2026-12-17T15:00:00Z'), n('2026-12-17T15:15:00Z'), n('2026-12-16T15:00:00Z')] });
  assert.match(subject, /no trades/);
  assert.match(body, /No news\. \(2 times\)/);
  assert.match(body, /0 sales filled.*Below target/);
  assert.match(body, /3 AI calls/);
  assert.match(body, /1 source waiting/);
});

test('a placed order is not called filled', () => {
  const { body } = buildReport({ ...base, decisions: [buy({ fill: { qty: 0, final: false } })] });
  assert.match(body, /order placed for 10 .*not filled yet/);
  assert.match(buildReport({ ...base, decisions: [buy({ fill: { qty: 4, avg_price: 50, final: true } })] }).body, /4 of 10 filled/);
});

test('rule problems are found from the records and reach the subject line', () => {
  const { subject, body } = buildReport({ ...base, account: { equity: '100000', cash: '-5' }, positions: [{ symbol: 'ABC', qty: '10', market_value: '12000', unrealized_pl: '1' }],
    decisions: [buy({ at: '2026-12-14', fill: { qty: 10, at: '2026-12-14T15:00:00Z', final: true } }), buy({ symbol: 'DEF', event_url: null, reason: ' ' })] });
  assert.match(subject, /rule problem/);
  for (const r of [/PROBLEM: cash is -\$5\.00/, /PROBLEM: 1 decision without/, /PROBLEM: buys without a news link: DEF/, /PROBLEM: above the 10\.0% cap: ABC at 12\.0%/, /PROBLEM: held past the exit date: 10 ABC \(due 2026-12-17\)/]) assert.match(body, r);
});

test('the stop switch is stated first', () => assert.match(buildReport({ ...base, stopped: true }).body, /stop switch is ON/));

test('the first report says that trading has not started', () => {
  const { subject, body } = buildReport({ ...base, decisions: [], news: {}, stopped: true });
  assert.match(subject, /trading has not started yet/);
  assert.match(body, /This is the first report.*stop switch is ON for now/);
  assert.match(body, /The first trading cycle has not run yet/);
  assert.doesNotMatch(body, /No trades\./);
});
