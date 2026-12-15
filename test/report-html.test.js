import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReport } from '../src/report.js';
import { saleResults, sourceLink } from '../src/report-html.js';
import { DEFAULT_RULES } from '../src/rules.js';

const trade = (action, qty, price, at, o = {}) => ({ action, symbol: 'ABC', at: at.slice(0, 10), recorded_at: at, rule_version: 'v1.0', reason: 'Strong contract news. News: Abc won an order.', event_url: 'https://x.example/1',
  order: { qty, limit_price: price }, fill: { status: 'filled', qty, avg_price: price, at, final: true }, ...o });
const base = { now: new Date('2026-12-16T13:30:00Z'), since: new Date('2026-12-15T13:30:00Z'), rules: DEFAULT_RULES, stopped: false, sources: [], news: { checked_at: '2026-12-15T20:50:00Z', errors: [], ai_calls: {} },
  account: { equity: '100000', cash: '100000' }, positions: [], decisions: [], names: { ABC: 'Abc & Co' } };
const bought = trade('BUY', 10, 50, '2026-12-14T15:00:00Z');
const text = (o) => buildReport({ ...base, ...o }).html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');

test('layout: a sale shows its result, what it cost and the news behind it', () => {
  const t = text({ decisions: [bought, trade('SELL', 10, 52, '2026-12-15T15:00:00Z')] });
  assert.match(t, /We sold 1 stock/);
  assert.match(t, /All sales since the start: \+\$20\.00/);
  assert.match(t, /Bought 10 at \$50\.00, sold at \$52\.00 \(\+4\.0%\)/);
  assert.match(t, /Bought because: Abc won an order\. Company news/);
  assert.match(t, /Finished trades 1 of 20/);
});

test('results: oldest purchase first, part sales, and no result the records cannot support', () => {
  const second = trade('BUY', 10, 60, '2026-12-14T16:00:00Z');
  const sale = trade('SELL', 15, 70, '2026-12-15T15:00:00Z');
  assert.equal(saleResults([bought, second, sale]).get(sale).gain, 15 * 70 - 10 * 50 - 5 * 60);
  const part = trade('SELL', 10, 45, '2026-12-15T15:00:00Z', { fill: { status: 'expired', qty: 4, avg_price: 45, at: '2026-12-15T15:00:00Z', final: true } });
  assert.equal(saleResults([bought, part]).get(part).gain, -20);
  assert.match(text({ decisions: [bought, part] }), /Only 4 of 10 shares sold so far/);
  assert.equal(saleResults([sale]).get(sale).gain, null);
  assert.match(text({ decisions: [sale] }), /cannot be worked out from the records/);
});

test('layout: a quiet day says nothing was traded and why', () => {
  const t = text({ decisions: [1, 2].map((m) => ({ action: 'NO_TRADE', symbol: null, reason: 'No approved-source news this cycle.', recorded_at: `2026-12-15T15:0${m}:00Z` })) });
  assert.match(t, /No trades\. The portfolio is unchanged since the start\./);
  assert.match(t, /2 checks found nothing new/);
  assert.match(t, /All rule checks passed/);
  assert.doesNotMatch(t, /Needs attention|What we sold|What we bought|undefined|NaN/);
});

test('layout: problems, the stop switch and rule changes are shown', () => {
  const t = text({ stopped: true, mailError: 'login failed', account: { equity: '100000', cash: '-5' },
    ruleChanges: [{ key: 'cap_pct', parameter: 'Single-stock cap', old_value: '10%', new_value: '25%', applied: true, rule_version: 'v1.1', received_at: '2026-12-15T17:30:00Z' }] });
  assert.match(t, /Needs attention Cash is -\$5\.00, below zero/);
  assert.match(t, /inbox could not be read/);
  assert.match(t, /Stop switch is on, no trading/);
  assert.match(t, /Single-stock cap: 10% to 25% Applied\. Rules version v1\.1\. Largest position now: none held/);
});

test('layout: text from news cannot add code or unsafe links', () => {
  const { html } = buildReport({ ...base, decisions: [trade('BUY', 10, 50, '2026-12-15T15:00:00Z', { reason: 'Strong. News: <script>alert(1)</script><img src=x>' })] });
  assert.doesNotMatch(html, /<script|<img/);
  assert.match(html, /Abc &amp; Co/);
  assert.equal(sourceLink('javascript:alert(1)'), '');
  assert.match(sourceLink('https://www.sec.gov/x'), /SEC filing/);
  assert.match(sourceLink('https://fakesec.gov/x'), /Company news/);
});

test('layout: technical errors are put in plain words and counted together', () => {
  const miss = (symbol, reason) => ({ action: 'NO_TRADE', symbol, reason, recorded_at: '2026-12-15T15:00:00Z' });
  const t = text({ decisions: [miss('ABC', 'AI scoring failed, so no trade; retried next cycle. Gemini HTTP 503: {"error":1}'), miss('XYZ', 'AI scoring failed, so no trade; retried next cycle. Gemini HTTP 500'),
    miss('XYZ', 'No usable price, so no trade; retried next cycle. Last XYZ trade is too old (2026-12-14T20:00:00Z).')] });
  assert.match(t, /The AI was unavailable 2 times/);
  assert.match(t, /No up-to-date price once/);
  assert.doesNotMatch(t, /HTTP 50|too old/);
});
