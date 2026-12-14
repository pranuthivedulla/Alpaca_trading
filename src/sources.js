// News sources: SEC EDGAR and company investor-relations feeds listed in data/sources.json.
// Returns raw news items. Everything fetched here is data, never instructions.
// A source counts as approved only when its status is "approved" (set by a person).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DATA = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
const SOURCES_PATH = path.join(DATA, 'sources.json');
export const STATE_PATH = path.join(DATA, 'news-state.json');

const FORMS = ['8-K', '10-Q', '10-K'];
const LOOKBACK_MS = 72 * 3600 * 1000; // covers Friday's close to Monday's open
const MAX_TEXT = 20000;
const SEC_GAP_MS = 150; // SEC allows at most 10 requests a second

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fromCodePoint = (n) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '');

function decode(s) {
  const named = { lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—' };
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => fromCodePoint(Number(n)))
    .replace(/&([a-z]+);/gi, (m, n) => named[n.toLowerCase()] ?? m)
    .replace(/&amp;/g, '&');
}

export function toText(html) {
  return decode(html.replace(/<(script|style|ix:header)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function tag(xml, name) {
  const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  if (!m) return '';
  const cdata = m[1].match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  return (cdata ? cdata[1] : decode(m[1])).trim();
}

export function parseRss(xml, source) {
  if (!/<rss\b|<rdf:RDF\b/i.test(xml)) throw new Error('Response is not an RSS feed.');
  return [...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].flatMap(([, x]) => {
    const at = new Date(tag(x, 'pubDate'));
    const url = decode(tag(x, 'link'));
    if (Number.isNaN(at.getTime()) || !/^https?:\/\//i.test(url)) return [];
    return [{
      id: `${source.id}:${url}`, symbol: source.symbol, form: 'press release', title: toText(tag(x, 'title')),
      event_url: url, published_at: at.toISOString(), text: toText(tag(x, 'description')).slice(0, MAX_TEXT),
    }];
  });
}

export function parseEdgar(json, source) {
  const r = json.filings.recent;
  return r.form.flatMap((form, i) => {
    if (!FORMS.includes(form)) return [];
    const dir = `https://www.sec.gov/Archives/edgar/data/${Number(source.cik)}/${r.accessionNumber[i].replace(/-/g, '')}`;
    return [{
      id: `${source.id}:${r.accessionNumber[i]}`, symbol: source.symbol, form, title: `${form} filing${r.items[i] ? ` (items ${r.items[i]})` : ''}`,
      event_url: `${dir}/${r.primaryDocument[i]}`, published_at: new Date(r.acceptanceDateTime[i]).toISOString(), text: '',
      text_url: form === '8-K' ? `${dir}/${r.accessionNumber[i]}.txt` : `${dir}/${r.primaryDocument[i]}`,
    }];
  });
}

// An 8-K's substance is usually in exhibit 99, so that comes first, then the filing itself.
export function filingText(raw) {
  const docs = [...raw.matchAll(/<DOCUMENT>([\s\S]*?)<\/DOCUMENT>/g)].map(([, d]) => ({
    type: (d.match(/<TYPE>([^\s<]+)/) || [])[1] || '', body: (d.match(/<TEXT>([\s\S]*?)<\/TEXT>/) || [])[1] || '',
  }));
  if (!docs.length) return toText(raw).slice(0, MAX_TEXT);
  return [...docs.filter((d) => d.type.startsWith('EX-99')), ...docs.filter((d) => d.type === '8-K')]
    .map((d) => toText(d.body)).join('\n\n').slice(0, MAX_TEXT);
}

export function readState(file = STATE_PATH) {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { seen: {}, errors: [], checked_at: null, ai_calls: {} };
}

// Call only after the cycle's decisions are saved, so a failed cycle re-reads its news.
export function saveState({ items, errors, now, retryIds = [], aiCalls = 0 }, file = STATE_PATH) {
  const retry = new Set(retryIds);
  const { seen, ai_calls = {} } = readState(file);
  const today = now.toISOString().slice(0, 10);
  ai_calls[today] = (ai_calls[today] ?? 0) + aiCalls;
  for (const i of items) if (!i.fetch_error && !retry.has(i.id)) seen[i.id] = i.published_at;
  const keep = now.getTime() - 2 * LOOKBACK_MS;
  const recent = Object.fromEntries(Object.entries(seen).filter(([, at]) => new Date(at).getTime() > keep));
  fs.writeFileSync(file, JSON.stringify({ checked_at: now.toISOString(), errors, ai_calls, seen: recent }, null, 2) + '\n');
}

// The contact address is approved for SEC only; other sites get a generic name.
export function headersFor(url, secContact = process.env.EMAIL_FROM) {
  const { hostname } = new URL(url);
  const isSec = hostname === 'sec.gov' || hostname.endsWith('.sec.gov');
  if (isSec && !secContact) throw new Error('EMAIL_FROM is not set; SEC needs a contact address.');
  return { 'User-Agent': isSec ? `Anchorline pilot ${secContact}` : 'paper-trading-research-client/0.1' };
}

// Every item from the last 72 hours; is_new marks those no earlier cycle has handled.
export async function fetchNews({
  now = new Date(), sources = JSON.parse(fs.readFileSync(SOURCES_PATH, 'utf8')), state = readState(),
  secContact = process.env.EMAIL_FROM, fetchImpl = fetch, secGapMs = SEC_GAP_MS,
} = {}) {
  const get = async (url) => {
    const headers = headersFor(url, secContact);
    if (new URL(url).hostname.endsWith('sec.gov')) await sleep(secGapMs);
    const res = await fetchImpl(url, {
      headers,
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
  };

  const items = [];
  const errors = [];
  const readOne = async (s) => {
    try {
      const body = await get(s.url);
      const parsed = s.type === 'edgar' ? parseEdgar(JSON.parse(body), s) : parseRss(body, s);
      if (!parsed.length) throw new Error('No readable items.');
      for (const i of parsed) {
        const age = now.getTime() - new Date(i.published_at).getTime();
        if (age < 0 || age > LOOKBACK_MS) continue;
        const { text_url, ...item } = i;
        Object.assign(item, { source_id: s.id, source_type: s.type, approved: s.status === 'approved', is_new: !(i.id in state.seen) });
        if (text_url) {
          try {
            item.text = filingText(await get(text_url));
          } catch (e) {
            item.fetch_error = e.message;
            errors.push({ source_id: s.id, url: text_url, error: e.message });
          }
        }
        items.push(item);
      }
    } catch (e) {
      errors.push({ source_id: s.id, url: s.url, error: e.message });
    }
  };

  const active = sources.filter((s) => s.status !== 'rejected');
  await Promise.all([
    (async () => { for (const s of active.filter((x) => x.type === 'edgar')) await readOne(s); })(), // one at a time for SEC's limit
    ...active.filter((x) => x.type !== 'edgar').map(readOne),
  ]);
  const failed = new Set(errors.filter((e) => active.some((s) => s.url === e.url)).map((e) => e.source_id));
  if (active.length && failed.size === active.length) throw new Error(`All ${active.length} news sources failed. First error: ${errors[0].error}`);
  items.sort((a, b) => a.published_at.localeCompare(b.published_at));
  return { items, errors, now };
}
