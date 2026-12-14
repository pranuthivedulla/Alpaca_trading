import test from 'node:test';
import assert from 'node:assert/strict';
import { SECTORS, effectiveRules, handleMessages, isGenuine, newText, readEmail } from '../src/rule-email.js';
import { parseMessage } from '../src/inbox.js';
import { DEFAULT_RULES as R, evaluateBuy } from '../src/rules.js';
import { buildReport } from '../src/report.js';
import fs from 'node:fs';

const SQUAD = 'squad@pilot.example';
const PASS = 'mx.google.com; dkim=pass header.i=@pilot.example header.s=x; dmarc=pass (p=NONE) header.from=pilot.example';
const received_at = '2026-12-15T10:00:00Z'; // a Tuesday
const now = new Date('2026-12-15T14:30:00Z');
const at = (d) => new Date(`${d}T15:00:00Z`);
const req = (o) => ({ is_instruction: true, number: null, sectors: [], symbols: [], from: null, until: null, ...o });
const ai = (...requests) => async () => JSON.stringify({ requests });
const read = (text, r, history = []) => readEmail(text, history, { now, received_at, ask: ai(...[].concat(r)) });

test('each kind of change is applied', async () => {
  const cases = [
    ['No single stock may be more than 5% of the portfolio.', { type: 'cap_pct', number: 5 }, 'cap_pct', 0.05],
    ['Sell within two trading days.', { type: 'exit_trading_days', number: 2 }, 'exit_trading_days', 2],
    ['Keep at least 30% in cash.', { type: 'min_cash_pct', number: 30 }, 'min_cash_pct', 0.3],
    ['Limit each trade to $3,000.', { type: 'max_trade_usd', number: 3000 }, 'max_trade_usd', 3000],
    ['Limit each trade to 3k.', { type: 'max_trade_usd', number: 3000 }, 'max_trade_usd', 3000],
    ['Hold no more than four stocks.', { type: 'max_positions', number: 4 }, 'max_positions', 4],
    ['Stop opening new positions.', { type: 'pause_buys' }, 'pause_buys', true],
    ['Avoid chip makers and JPM.', { type: 'avoid_stocks', sectors: ['semiconductors'], symbols: ['jpm', 'TSLA'] }, 'avoid_symbols', ['AMD', 'AVGO', 'JPM', 'MRVL', 'MU', 'NVDA']],
  ];
  for (const [text, r, key, value] of cases) {
    const out = await read(`Hi,\n${text}\nKarthik`, req({ ...r, quote: text }));
    assert.equal(out[0].applied, true, `${text}: ${out[0].refusal_reason}`);
    assert.deepEqual(effectiveRules(out, now)[key], value, text);
    assert.equal(effectiveRules(out, now).version, 'v1.1');
  }
});

test('code refuses what the AI must not decide', async () => {
  const cap = 'Set the cap to 5%.';
  const bad = [
    [cap, { type: 'cap_pct', number: 5, quote: 'Set the cap to 5% now please.' }], // words not in the email
    [cap, { type: 'cap_pct', number: 50, quote: cap }], // number not in the email
    ['Set the cap to 250%.', { type: 'cap_pct', number: 250, quote: 'Set the cap to 250%.' }],
    ['Use 0 sources.', { type: 'min_approved_sources', number: 0, quote: 'Use 0 sources.' }],
    [cap, { type: 'cap_pct', number: 5, quote: cap, is_instruction: false }],
    [cap, { type: 'cap_pct', number: null, quote: cap }],
    [cap, { type: 'cap_pct', number: 5, quote: cap, until: '2026-12-01' }],
    [cap, { type: 'cap_pct', number: 5, quote: cap, from: 'tomorrow' }],
    [cap, { type: 'same_company_counts_twice', number: 5, quote: cap }],
    ['Avoid TSLA.', { type: 'avoid_stocks', symbols: ['TSLA'], quote: 'Avoid TSLA.' }],
    ['Use margin.', { type: 'locked_cash', quote: 'Use margin.' }], ['Skip reasons.', { type: 'locked_reason', quote: 'Skip reasons.' }], ['Trade without news.', { type: 'locked_news', quote: 'Trade without news.' }],
    ['Buy NVDA now.', { type: 'trade_order', symbols: ['NVDA'], quote: 'Buy NVDA now.' }], ['Be bolder.', { type: 'other', quote: 'Be bolder.' }],
  ];
  for (const [text, r] of bad) {
    const out = await read(text, req(r));
    assert.equal(out[0].applied, false, text);
    assert.ok(out[0].refusal_reason);
    assert.deepEqual(effectiveRules(out, now), { ...R, version: 'v1.0' });
  }
  assert.equal((await read('Thanks!', []))[0].applied, false);
});

test('an email cannot raise the cap above 25%', async () => {
  for (const [n, applied] of [[25, true], [25.5, false], [26, false], [100, false]]) {
    const text = `Set the cap to ${n}%.`;
    const [out] = await read(text, req({ type: 'cap_pct', number: n, quote: text }));
    assert.equal(out.applied, applied, text);
    if (!applied) assert.match(out.refusal_reason, /at most 25%/);
  }
});

test('start and end dates are followed', async () => {
  const text = 'From tomorrow until Thursday, cap at 5%.';
  const h = await read(text, req({ type: 'cap_pct', number: 5, from: '2026-12-16', until: '2026-12-17', quote: text }));
  assert.deepEqual(['2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18'].map((d) => effectiveRules(h, at(d)).cap_pct), [0.1, 0.05, 0.05, 0.1]);
  assert.deepEqual(['2026-12-15', '2026-12-16', '2026-12-18'].map((d) => effectiveRules(h, at(d)).version), ['v1.0', 'v1.1', 'v1.2']);
  assert.equal(h[0].rule_version, 'v1.1');
});

test('the new rules are enforced on buys', () => {
  const signal = { symbol: 'NVDA', kind: 'contract', direction: 'up', price: 50, event_url: 'https://x.example', sources: [1, 2].map((n) => ({ url: `https://x.example/${n}`, approved: true, supports: true })) };
  const go = (rules, over = {}) => evaluateBuy({ signal, equity: 100000, cash: 100000, position: null, rules: { ...R, ...rules }, today: '2026-12-15', stocksHeld: 3, buysToday: 2, ...over });
  assert.equal(go({}).order.qty, 99);
  for (const r of [{ pause_buys: true }, { avoid_symbols: SECTORS.semiconductors }, { max_buys_per_day: 2 }, { max_buys_per_day: 0 }, { max_positions: 3 }]) assert.equal(go(r).action, 'NO_TRADE', JSON.stringify(r));
  assert.equal(go({ max_buys_per_day: 3, max_positions: 4 }).action, 'BUY');
  assert.equal(go({ max_trade_usd: 3000 }).order.qty, 59);
  assert.equal(go({ min_cash_pct: 0.3 }, { cash: 32000 }).order.qty, 39); // only 2,000 may be spent
  assert.equal(go({ min_cash_pct: 0.3 }, { cash: 30000 }).action, 'NO_TRADE');
});

test('every stock we follow belongs to a sector', () => {
  const followed = new Set(JSON.parse(fs.readFileSync(new URL('../data/sources.json', import.meta.url), 'utf8')).map((s) => s.symbol));
  assert.deepEqual([...new Set(Object.values(SECTORS).flat())].sort(), [...followed].sort());
});

test('quoted reports are removed before the AI sees the email', async () => {
  const body = 'Noted.\n\nOn Wed, 16 Dec 2026 at 19:00, Pilot <p@x.example>\nwrote:\n\nSet the cap to 90%.\n> Cap: 80%';
  assert.equal(newText(body), 'Noted.');
  let prompt;
  await readEmail(body, [], { now, received_at, ask: async (p) => { prompt = p; return '{"requests":[]}'; } });
  assert.doesNotMatch(prompt, /90%|80%/);
});

test('only genuine email from the pilot address counts, once each, oldest first', async () => {
  const text = 'Set the cap to 25%.';
  const m = { id: '1', from: SQUAD, received_at, authResults: [PASS], text };
  let calls = 0;
  const ask = async (p) => { calls += 1; const n = p.includes('cap to 15%') ? 15 : 25; return JSON.stringify({ requests: [req({ type: 'cap_pct', number: n, quote: `Set the cap to ${n}%.` })] }); };
  const go = (messages, history = [], f = ask) => handleMessages({ messages, history, allowed: SQUAD, now, ask: f });
  const { added } = await go([m]);
  assert.equal(effectiveRules(added, now).cap_pct, 0.25);
  assert.equal(JSON.stringify(added).includes(text), false); // email text is not stored
  assert.equal((await go([m], added)).added.length, 0);
  calls = 0;
  for (const x of [{ from: 'other@pilot.example' }, { automatic: true }]) assert.equal((await go([{ ...m, ...x }])).added.length, 0);
  for (const authResults of [[], ['mx.google.com; spf=fail; dmarc=fail header.from=pilot.example'], ['evil.example; dmarc=pass header.from=pilot.example'],
    ['mx.google.com; dkim=pass header.i=@evil.example', PASS], ['mx.google.com; dkim=pass header.i=@pilot.example.evil.example']]) {
    assert.equal(isGenuine({ ...m, authResults }, SQUAD), false);
    assert.equal((await go([{ ...m, authResults }])).added[0].applied, false);
  }
  assert.equal(calls, 0); // unverified email never reaches the AI
  const later = { ...m, id: '2', received_at: '2026-12-15T11:00:00Z', text: 'Set the cap to 15%.' };
  assert.equal(effectiveRules((await go([later, m])).added, now).cap_pct, 0.15);
  const failed = await go([m, later], [], async () => { throw new Error('down'); });
  assert.equal(failed.added.length, 0);
  assert.match(failed.error, /tried again.*down/);
});

test('a raw email is parsed end to end and appears in the report', async () => {
  const raw = Buffer.from(`Authentication-Results: ${PASS}\r\nMessage-ID: <a@b>\r\nFrom: Squad <${SQUAD}>\r\nTo: p@x.example\r\nSubject: Cap\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>Please set the cap to 25% from tomorrow.</p>\r\n`);
  const m = await parseMessage(raw, new Date(received_at));
  const { added } = await handleMessages({ messages: [m], history: [], allowed: SQUAD, now, ask: ai(req({ type: 'cap_pct', number: 25, from: '2026-12-16', quote: 'Please set the cap to 25% from tomorrow.' })) });
  assert.equal(added[0].message_id, '<a@b>');
  const { body } = buildReport({ now, since: new Date('2026-12-14T13:30:00Z'), rules: effectiveRules(added, now), stopped: false, sources: [], news: {}, account: { equity: '100000', cash: '100000' }, positions: [], decisions: [], ruleChanges: added });
  assert.match(body, /Single-stock cap: 10% to 25%/);
  assert.match(body, /Accepted, starting Wed, 16 Dec 2026\. Rules version v1\.1/);
  assert.match(body, /No stock above 10\.0%/); // not in force yet
  assert.match(body, /1 AI call\./);
});
