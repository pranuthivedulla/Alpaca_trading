import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fetchNews, filingText, parseRss, readState, saveState } from '../src/sources.js';

const now = new Date('2026-12-14T15:00:00Z');
const IR = { id: 'ir-X', type: 'company', symbol: 'X', url: 'https://ir.example.com/rss', status: 'proposed' };
const SEC = { id: 'edgar-X', type: 'edgar', symbol: 'X', cik: '0000000042', url: 'https://data.sec.gov/submissions/CIK0000000042.json', status: 'approved' };
const item = (date, link) => `<item><title><![CDATA[A & B]]></title><link>${link}</link><pubDate>${date}</pubDate><description>&lt;p&gt;Hi &amp;amp; bye&lt;/p&gt;</description></item>`;
const rss = `<rss><channel>${item('Mon, 14 Dec 26 08:00:00 -0500', 'https://ir.example.com/new')}${item('Tue, 01 Dec 2026 08:00:00 -0500', 'https://ir.example.com/old')}${item('Mon, 14 Dec 2026 08:00:00 -0500', 'javascript:alert(1)')}</channel></rss>`;
const edgar = JSON.stringify({ filings: { recent: { form: ['8-K', '4'], accessionNumber: ['0000000042-26-000001', '0000000042-26-000002'], items: ['2.02', ''], primaryDocument: ['x.htm', 'y.xml'], acceptanceDateTime: ['2026-12-14T13:00:00.000Z', '2026-12-14T13:00:00.000Z'] } } });
const filing = '<DOCUMENT><TYPE>8-K\n<TEXT><p>Cover</p></TEXT></DOCUMENT><DOCUMENT><TYPE>EX-99.1\n<TEXT><p>Results</p></TEXT></DOCUMENT>';
const fake = (over = {}) => {
  const calls = [];
  const fetchImpl = async (url, o) => {
    calls.push({ url, ua: o.headers['User-Agent'] });
    const body = { [IR.url]: rss, [SEC.url]: edgar, ...over }[url] ?? (url.endsWith('.txt') ? filing : null);
    return { ok: body !== null, status: body !== null ? 200 : 403, text: async () => body };
  };
  return { calls, opts: { now, sources: [IR, SEC], state: { seen: {} }, secContact: 'c@example.com', fetchImpl, secGapMs: 0 } };
};

test('RSS: two-digit years, entities and unsafe links are handled', () => {
  const out = parseRss(rss, IR);
  assert.equal(out.length, 2);
  assert.equal(out[0].published_at, '2026-12-14T13:00:00.000Z');
  assert.equal(out[0].title, 'A & B');
  assert.equal(out[0].text, 'Hi & bye');
});

test('filing text puts exhibit 99 before the cover page', () => assert.equal(filingText(filing), 'Results\n\nCover'));

test('only recent items return; approval follows the source status; contact goes to SEC only', async () => {
  const { calls, opts } = fake();
  const { items, errors } = await fetchNews(opts);
  assert.deepEqual(errors, []);
  assert.deepEqual(items.map((i) => [i.source_id, i.approved, i.is_new]).sort(), [['edgar-X', true, true], ['ir-X', false, true]]);
  for (const c of calls) assert.equal(c.ua.includes('c@example.com'), new URL(c.url).hostname.endsWith('.sec.gov'));
});

test('one failed source is reported, all failed throws', async () => {
  const one = await fetchNews(fake({ [IR.url]: '<html>blocked</html>' }).opts);
  assert.equal(one.errors[0].source_id, 'ir-X');
  assert.equal(one.items.length, 1);
  await assert.rejects(fetchNews(fake({ [IR.url]: null, [SEC.url]: null }).opts), /All 2 news sources failed/);
});

test('handled items are not new next cycle; a filing that failed to open is retried', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'news-')), 'state.json');
  const first = await fetchNews(fake().opts);
  first.items.find((i) => i.source_id === 'edgar-X').fetch_error = 'HTTP 403';
  saveState(first, file);
  const again = await fetchNews({ ...fake().opts, state: readState(file) });
  assert.deepEqual(again.items.filter((i) => i.is_new).map((i) => i.source_id), ['edgar-X']);
});
