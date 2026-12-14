import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { render } from '../src/dashboard.js';
import { nextPortfolio } from '../src/portfolio.js';
import { DEFAULT_RULES } from '../src/rules.js';

const rules = { ...DEFAULT_RULES, exit_trading_days: 3, min_approved_sources: 2 }; // fixed here so the logic is tested whatever the current settings are

const families = JSON.parse(fs.readFileSync(new URL('../data/families.json', import.meta.url), 'utf8'));
const empty = { log: [], portfolio: null, status: null, news: null, sources: [], changes: [], families, rules };
const snap = (old, at, equity) => nextPortfolio(old, { now: new Date(at), account: { equity, cash: '95000' }, positions: [{ symbol: 'ABC', qty: '10', market_value: '6000', unrealized_pl: '1000' }] });
const portfolio = snap(snap(null, '2026-12-14T15:00:00Z', '100000'), '2026-12-15T15:00:00Z', '101000');
const buy = { at: '2026-12-14', action: 'BUY', symbol: 'ABC', reason: 'Rule text. News: <b>Won</b> a contract.', event_url: 'https://x.example/1', rule_version: 'v1.0', order: { qty: 10, limit_price: 505 }, fill: { qty: 10, avg_price: 500, at: '2026-12-14T15:00:00Z', final: true } };
const visible = (html) => html.replace(/<(script|style)[\s\S]*?<\/\1>/g, '');

test('14 families add up to the whole portfolio', () => {
  assert.equal(families.families.length, 14);
  assert.equal(Math.round(families.families.reduce((n, f) => n + f.share, 0) * 1e6), 1e6);
});

test('every view works before any data exists', () => {
  for (const v of ['karthik', 'family', 'anand', null]) {
    const html = visible(render(v, empty));
    assert.match(html, /No account figures yet/);
    assert.doesNotMatch(html, /NaN|undefined|null|Infinity/);
  }
});

test('views show the right figures and escape news text', () => {
  const data = { ...empty, portfolio, log: [buy], status: { stopped: true, since: '2026-12-15T15:00:00Z' } };
  const [k, f, a] = ['karthik', 'family', 'anand'].map((v) => visible(render(v, data)));
  for (const html of [k, f, a]) { assert.doesNotMatch(html, /NaN|undefined|Infinity|<b>Won/); assert.match(html, /Trading is stopped/); }
  assert.match(k, /10 filled at an average of \$500\.00/);
  assert.match(k, /Thu, 17 Dec/);
  assert.match(f, /\$12,120\.00/); // 12% of 101,000
  assert.match(f, /\$720\.00/); // 12% of 6,000
  assert.match(a, /\$101,000\.00/);
  assert.match(a, /0 of 20/);
});

test('an unsafe link is not shown', () => assert.doesNotMatch(render('karthik', { ...empty, log: [{ ...buy, event_url: 'javascript:alert(1)' }] }), /javascript:/));
