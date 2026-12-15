import test from 'node:test';
import assert from 'node:assert/strict';
import { finalValue, lastSession } from '../src/final.js';
import { buildReport, finalLines } from '../src/report.js';
import { DEFAULT_RULES } from '../src/rules.js';

const fill = (action, qty, avg_price, at, symbol = 'ABC') => ({ action, symbol, at: at.slice(0, 10), recorded_at: at, reason: 'Why.', event_url: 'https://x.example/1', fill: { status: 'filled', qty, avg_price, at, final: true } });
const run = (decisions, o = {}) => finalValue({ now: new Date('2026-12-21T13:30:00Z'), closeDate: '2026-12-20', decisions, start: 100000, closePrice: async () => 45, ...o });
const bought = fill('BUY', 100, 50, '2026-12-17T15:00:00Z');

test('a Sunday close uses the Friday session, and nothing is stated before the market shuts', async () => {
  assert.equal(lastSession('2026-12-20'), '2026-12-18');
  assert.equal(lastSession('soon'), null);
  assert.equal(await run([], { now: new Date('2026-12-18T21:00:00Z') }), null);
  assert.equal(await run([], { closeDate: null }), null);
});

test('sold shares count at the sale price; unsold shares at the closing price', async () => {
  const all = await run([bought, fill('SELL', 100, 52, '2026-12-18T15:00:00Z')], { closePrice: async () => assert.fail('no price needed') });
  assert.deepEqual([all.value, all.unsold], [100200, []]);
  const part = await run([bought, fill('SELL', 60, 52, '2026-12-18T15:00:00Z')]);
  assert.deepEqual([part.value, part.cash, part.unsold], [99920, 98120, [{ symbol: 'ABC', qty: 40, price: 45 }]]);
  assert.match(finalLines(part).join(' '), /Not sold by the close: 40 ABC, valued at the closing price of \$45\.00/);
});

test('a sale after the close does not change the final value', async () => {
  const late = await run([bought, fill('SELL', 100, 99, '2026-12-21T15:00:00Z')], { now: new Date('2026-12-22T13:30:00Z') });
  assert.equal(late.value, 99500);
});

test('a missing closing price is reported, and the report still builds', async () => {
  await assert.rejects(run([bought], { closePrice: async () => { throw new Error('No closing price for ABC.'); } }), /No closing price/);
  const base = { now: new Date('2026-12-21T13:30:00Z'), since: new Date('2026-12-18T13:30:00Z'), rules: DEFAULT_RULES, stopped: false, sources: [], news: { errors: [], ai_calls: {} }, account: { equity: '100000', cash: '100000' }, positions: [], decisions: [] };
  assert.match(buildReport({ ...base, finalError: 'No closing price for ABC.' }).body, /FINAL VALUE OF THE PILOT\n- PROBLEM: could not be worked out/);
  assert.doesNotMatch(buildReport(base).body, /FINAL VALUE/);
});
