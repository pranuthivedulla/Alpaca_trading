import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReport, notYet } from '../src/report.js';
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
  assert.match(body, /0 sales fully filled.*Below target/);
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

test('the report leads with the figures, names companies and lists tonight\'s sales', () => {
  const at = { now: new Date('2026-12-15T13:30:00Z'), since: new Date('2026-12-14T13:30:00Z') };
  const held = { ...base, ...at, rules: { ...rules, exit_trading_days: 1 }, names: { ABC: 'Abc Corp' }, account: { equity: '99800', cash: '94800' },
    positions: [{ symbol: 'ABC', qty: '10', market_value: '5000', unrealized_pl: '-5' }],
    decisions: [buy({ at: '2026-12-14', recorded_at: '2026-12-14T15:00:00Z', reason: 'Strong contract news. News: Abc won an order.', fill: { qty: 10, avg_price: 50, at: '2026-12-14T15:00:10Z', final: true } })] };
  const { subject, body } = buildReport(held);
  assert.match(subject, /\$99,800\.00, 1 buy$/);
  assert.ok(body.indexOf('AT A GLANCE') < body.indexOf('RULE CHECKS'));
  assert.match(body, /Portfolio value: \$99,800\.00, down \$200\.00 \(0\.20%\) since the start/);
  assert.match(body, /DUE TO BE SOLD[^\n]*\n- Sell 10 Abc Corp \(ABC\), bought Mon, 14 Dec 2026\./);
  assert.match(body, /Bought Abc Corp \(ABC\): 10 filled[^\n]*\n  What happened: Abc won an order\.\n  Rule check: Strong contract news\./);
  assert.doesNotMatch(body, /FOR A PERSON TO REVIEW/); // shown only when something needs a person
});

test('no-trade decisions are grouped by reason, one short line each, without links', () => {
  const n = (sym, news) => ({ action: 'NO_TRADE', symbol: sym, reason: `Not strong news under the approved list (kind: other, surprise: n/a). News: ${news}`, event_url: 'https://x.example/n', recorded_at: '2026-12-17T15:00:00Z' });
  const { body } = buildReport({ ...base, names: { ABC: 'Abc Corp' }, decisions: [n('ABC', 'A launch.'), n('DEF', 'A talk.')] });
  const part = body.slice(body.indexOf('WHY WE DID NOT TRADE'), body.indexOf('FINISHED TRADES'));
  assert.match(part, /- Not strong news under the approved list \(2\):\n  Abc Corp \(ABC\): A launch\.\n  DEF: A talk\./);
  assert.doesNotMatch(part, /x\.example/);
  assert.match(part, /Full reasons and news links: https:\/\/alpacatrading-brown\.vercel\.app\/\?view=karthik/);
});

test('a part sale is not a finished trade; a full sale is', async () => {
  const { finishedTrades } = await import('../src/report.js');
  const sell = (status, qty) => ({ action: 'SELL', symbol: 'ABC', fill: { status, qty, final: true } });
  const log = [buy(), sell('expired', 4), sell('filled', 6), sell('partially_filled', 2)];
  assert.equal(finishedTrades(log).length, 1);
  const { body } = buildReport({ ...base, decisions: log });
  assert.match(body, /Finished trades: 1 of 20/);
  assert.match(body, /A part sale does not count. Shares bought in more than one go and sold together count as one trade/);
  assert.doesNotMatch(body, /not agreed/);
});

test('a late scheduled run cannot use up the day\'s report', () => {
  const at = (iso, event = 'schedule') => notYet(new Date(iso), event);
  assert.match(at('2026-12-15T11:04:00Z'), /before 7:00 pm/); // what happened on 15 Dec
  assert.match(at('2026-12-15T19:00:00Z'), /before 7:00 pm/); // 12:30 am on the 16th in India
  assert.match(at('2026-12-16T13:29:00Z', 'workflow_dispatch'), /before 7:00 pm/);
  assert.equal(at('2026-12-16T13:31:00Z'), null);
  assert.equal(at('2026-12-16T13:30:00Z', 'workflow_dispatch'), null);
  assert.match(at('2026-12-19T05:00:00Z'), /weekend/);
  assert.equal(at('2026-12-18T21:25:00Z', 'workflow_dispatch'), null); // Saturday 2:55 am in India, by hand
});
