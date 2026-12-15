import test from 'node:test';
import assert from 'node:assert/strict';
import { askGemini, makeScorer, parseAnswer, provesRevision, toSignal } from '../src/ai.js';
import { runCycle } from '../src/cycle.js';
import { DEFAULT_RULES } from '../src/rules.js';

const R = { ...DEFAULT_RULES, exit_trading_days: 3, min_approved_sources: 2 }; // fixed here so the logic is tested whatever the current settings are

const RAISE = 'ABC raised its full-year revenue outlook to $12 billion.';
const item = (n, type, over = {}) => ({ id: `${type}-${n}`, source_id: `${type}-ABC`, source_type: type, symbol: 'ABC', form: 'x', title: 't', text: `Results are out. ${RAISE} Thank you.`,
  published_at: '2026-12-14T13:00:00Z', event_url: `https://x.example/${type}/${n}`, approved: true, is_new: true, ...over });
const pair = [item(1, 'company'), item(2, 'edgar')];
const event = (a, b, kind = 'guidance') => ({ events: [{ kind, summary: 'ABC raised its forecast.', change_quote: RAISE, items: [{ item: 1, direction: a }, { item: 2, direction: b }] }] });
const gemini = (answer, status = 200) => async () => ({ ok: status === 200, status, text: async () => JSON.stringify({ steps: [{ type: 'thought' }, { type: 'model_output', content: [{ type: 'text', text: typeof answer === 'string' ? answer : JSON.stringify(answer) }] }] }) });
const scorer = (answer, status) => makeScorer({ key: 'k', model: 'm', gapMs: 0, retryMs: [], fetchImpl: gemini(answer, status) });
const cycle = async (items, score, { rules = R, lastPrice = async () => 50 } = {}) => {
  const placed = [];
  const broker = { account: async () => ({ equity: '100000', cash: '100000' }), positions: async () => [], openOrders: async () => [], findOrder: async () => null,
    lastPrice, placeOrder: async (o) => { placed.push(o); return { id: '1', status: 'new' }; } };
  const out = await runCycle({ now: new Date('2026-12-14T15:00:00Z'), rules, broker, sources: async () => items, scorer: score, readDecisions: () => [] });
  return { out, placed };
};
const once = { ...R, same_company_counts_twice: false };

test('press release plus own filing: counts as two sources, or one if the setting is turned off', async () => {
  const off = await cycle(pair, scorer(event('up', 'up')), { rules: once });
  assert.equal(off.placed.length, 0);
  assert.match(off.out[0].reason, /Only 1 approved.*News: ABC raised its forecast/);
  const { out, placed } = await cycle(pair, scorer(event('up', 'up')));
  assert.equal(placed[0].qty, 99);
  assert.equal(out[0].event_url, 'https://x.example/edgar/2');
});

test('an unapproved source never supports a buy', async () => {
  const { placed } = await cycle([pair[0], { ...pair[1], approved: false }], scorer(event('up', 'up')));
  assert.equal(placed.length, 0);
});

test('the filing decides when items disagree; two press releases that disagree are a conflict', async () => {
  const s = (await scorer(event('up', 'down'))(pair))[0];
  assert.deepEqual([s.direction, s.conflict, s.filing_overrides], ['down', true, true]);
  const { out } = await cycle([item(1, 'company'), item(2, 'company')], scorer(event('up', 'down')));
  assert.match(out[0].reason, /conflict with no tie-breaker/);
  assert.equal(out[0].sources.length, 2);
});

test('earnings cannot trigger a buy without consensus', async () => {
  const { placed, out } = await cycle(pair, scorer(event('up', 'up', 'earnings')));
  assert.equal(placed.length, 0);
  assert.match(out[0].reason, /surprise: n\/a/);
});

test('a failed or malformed AI answer, or no price, is a recorded no-trade that is retried', async () => {
  for (const s of [scorer('', 429), scorer('not json'), scorer({ events: [] }), makeScorer({ key: '', model: '' })]) {
    const { out, placed } = await cycle(pair, s);
    assert.equal(placed.length, 0);
    assert.equal(out[0].action, 'NO_TRADE');
    assert.deepEqual(out[0].retry_ids, ['company-1', 'edgar-2']);
  }
  const { out, placed } = await cycle(pair, scorer(event('up', 'up')), { lastPrice: async () => { throw new Error('old'); } });
  assert.equal(placed.length, 0);
  assert.deepEqual(out[0].retry_ids, ['company-1', 'edgar-2']);
});

test('answers with made-up items or labels are refused', () => {
  const one = (e) => JSON.stringify({ events: [{ kind: 'contract', summary: 's', company_role: 'supplier', items: [{ item: 1, direction: 'up' }], ...e }] });
  assert.equal(parseAnswer(one({}), 1).length, 1);
  for (const e of [{ kind: 'buy_now' }, { summary: ' ' }, { items: [{ item: 9, direction: 'up' }] }, { items: [{ item: 1, direction: 'moon' }] }]) assert.throws(() => parseAnswer(one(e), 1));
});

test('old items give context but do not make a signal or a call on their own', async () => {
  const s = scorer(event('up', 'up'));
  assert.deepEqual(await s(pair.map((i) => ({ ...i, is_new: false }))), []);
  assert.equal(s.calls, 0);
  assert.deepEqual((await s([{ ...pair[0], is_new: false }, pair[1]]))[0].item_ids, ['edgar-2']);
});

test('guidance needs a real sentence showing an earlier forecast changed', async () => {
  const yes = [RAISE, 'We are increasing our fiscal 2027 EPS guidance to $4.20.', 'Full-year guidance was lowered to $3.5 billion.',
    'ABC now expects $12 billion, compared with its prior outlook of $11 billion.', 'The company cut its 2027 sales forecast.'];
  const no = ['First quarter fiscal year 2027 revenue guidance of approximately $38.7 billion, an increase of 100 percent from the prior year period',
    'We expect Q1 2027 consolidated revenue of $38.7 billion, an increase of 100% year-over-year.', 'The company reaffirms its full-year guidance today.'];
  for (const q of yes) assert.equal(provesRevision(q, [`Intro. ${q} End.`]), true, q);
  for (const q of no) assert.equal(provesRevision(q, [`Intro. ${q} End.`]), false, q);
  assert.equal(provesRevision(RAISE, ['Some other text.']), false); // made-up quote
  assert.equal(provesRevision(null, [RAISE]), false);
  const answer = event('up', 'up');
  answer.events[0].change_quote = 'We raised our guidance a great deal today.';
  const { out, placed } = await cycle(pair, scorer(answer));
  assert.equal(placed.length, 0);
  assert.match(out[0].reason, /kind: other.*called this guidance/);
});

test('a brief overload is retried, other errors are not', async () => {
  const run = async (statuses) => { let n = 0; const f = async () => gemini('ok', statuses[n++])(); const r = await askGemini('p', {}, { key: 'k', model: 'm', fetchImpl: f, retryMs: [0, 0] }).catch((e) => e.message); return [r, n]; };
  assert.deepEqual(await run([503, 503, 200]), ['ok', 3]);
  assert.equal((await run([503, 503, 503]))[1], 3);
  assert.equal((await run([400]))[1], 1);
});

test('a contract counts only when this company is paid to supply, or buys or sells a business', () => {
  const items = [{ id: 'a', symbol: 'ABC', source_type: 'company', approved: true, is_new: true, event_url: 'https://x.example/1', title: 't', text: 'x' }];
  const sig = (company_role) => toSignal('ABC', { kind: 'contract', summary: 'A deal.', change_quote: null, company_role, items: [{ item: 1, direction: 'up' }] }, items);
  for (const r of ['supplier', 'buys_business', 'sells_business']) assert.equal(sig(r).kind, 'contract');
  assert.equal(sig('customer').kind, 'other');
  assert.match(sig('customer').summary, /customer paying for it/);
  assert.equal(sig('other').kind, 'other');
  assert.equal(sig(undefined).kind, 'other'); // no answer means no contract, never a buy
  assert.match(sig(undefined).summary, /did not say/);
});
