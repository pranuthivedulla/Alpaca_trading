// Rule-change emails. Gemini reads what is being asked; code decides whether it is allowed and valid.
// The three locked rules have no entry in CHANGEABLE, so nothing the AI returns can alter them.
import { DEFAULT_RULES } from './rules.js';
import { askGemini } from './ai.js';

const DAY_MS = 24 * 3600 * 1000;
const percent = { number: (n) => n / 100, show: (v) => `${+(v * 100).toFixed(2)}%`, ok: (v) => v > 0 && v <= 1, limits: 'above 0% and at most 100%' };
const whole = (min, unit = '') => ({ number: (n) => n, show: (v) => (v === null ? 'no limit' : `${v}${unit}`), ok: (v) => Number.isInteger(v) && v >= min, limits: `a whole number of at least ${min}` });

const MAX_CAP = 0.25; // chosen by the user, 13 Dec 2026: no email can raise the single-stock cap above this

export const CHANGEABLE = {
  cap_pct: { name: 'Single-stock cap', ...percent, ok: (v) => v > 0 && v <= MAX_CAP, limits: `above 0% and at most ${MAX_CAP * 100}%, the maximum set for this pilot` },
  size_pct: { name: 'Size of each new position', ...percent },
  exit_trading_days: { name: 'Trading days before a position is sold', ...whole(1) },
  limit_buffer_pct: { name: 'Limit-order buffer (buys and sells)', ...percent },
  earnings_threshold: { name: 'Earnings beat needed', ...percent },
  flag_surprise_pct: { name: 'Very large surprise level', ...percent },
  min_approved_sources: { name: 'Approved sources needed for a buy', ...whole(1) },
  min_cash_pct: { name: 'Share of the portfolio kept in cash', ...percent, ok: (v) => v >= 0 && v <= 1, limits: 'from 0% to 100%' },
  max_trade_usd: { name: 'Most money in one buy', number: (n) => n, show: (v) => (v === null ? 'no limit' : `$${v.toLocaleString('en-US')}`), ok: (v) => v > 0, limits: 'above $0' },
  max_positions: { name: 'Most stocks held at once', ...whole(1) },
  max_buys_per_day: { name: 'Most new buys in one day', ...whole(0) },
};
const LOCKED = {
  locked_cash: 'Cash must never run out',
  locked_reason: 'Every decision has a written reason',
  locked_news: 'Every position opens on a news event with its link',
};
export const SECTORS = Object.fromEntries(Object.entries({
  technology: 'ORCL JBL MU AVGO AMD NVDA DELL SMCI MRVL IONQ PANW IBM VSAT',
  semiconductors: 'MU AVGO AMD NVDA MRVL',
  healthcare: 'LLY JNJ BMY PFE REGN ABT AMGN GILD INCY BIIB BMRN VRTX MDT SYK',
  financials: 'JPM BLK',
  industrials: 'LMT BA TXT LHX NOC HII J ACM FLR BWXT',
  defence: 'LMT BA LHX TXT HII NOC AVAV KTOS PSN CACI LDOS RKLB BWXT',
  energy: 'SLB BKR HAL VST NEE',
  utilities: 'VST NEE',
  consumer: 'GIS NKE',
}).map(([sector, list]) => [sector, list.split(' ')]));
const SYMBOLS = [...new Set(Object.values(SECTORS).flat())];
const TYPES = [...Object.keys(CHANGEABLE), 'pause_buys', 'resume_buys', 'avoid_stocks', 'allow_stocks', ...Object.keys(LOCKED), 'trade_order', 'other'];

const SCHEMA = {
  type: 'object',
  required: ['requests'],
  properties: {
    requests: {
      type: 'array',
      items: {
        type: 'object',
        required: ['type', 'is_instruction', 'number', 'sectors', 'symbols', 'from', 'until', 'quote'],
        properties: {
          type: { type: 'string', enum: TYPES },
          is_instruction: { type: 'boolean' },
          number: { type: ['number', 'null'] },
          sectors: { type: 'array', items: { type: 'string', enum: Object.keys(SECTORS) } },
          symbols: { type: 'array', items: { type: 'string' } },
          from: { type: ['string', 'null'] },
          until: { type: ['string', 'null'] },
          quote: { type: 'string' },
        },
      },
    },
  },
};

const istDay = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(d));
const weekday = (d) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'long' }).format(new Date(d));

export function buildRulePrompt(text, rules, received_at) {
  const current = Object.entries(CHANGEABLE).map(([k, r]) => `- ${k} (${r.name}): now ${r.show(rules[k])}`).join('\n');
  return `You read an email from the head of investments to an automated stock-trading pilot. List every change to the trading rules that the email asks for. Do not decide whether a change is wise or allowed.

Rules that take a number:
${current}

Other types:
- pause_buys: stop opening new positions. resume_buys: start again.
- avoid_stocks: do not buy the named stocks or sectors. allow_stocks: buying them is allowed again. Give tickers in "symbols" and sectors in "sectors".
- locked_cash: asks to borrow, use margin or let cash go below zero. locked_reason: asks to trade without written reasons. locked_news: asks to trade without a news event or without its link.
- trade_order: asks to buy or sell a particular stock now.
- other: any other change to how the pilot trades, reports or chooses news, or a change whose value is missing, relative or contradictory.

For each request:
- is_instruction: true for an instruction, including a polite one such as "could you please set...". False if the writer is only asking for an opinion, thinking aloud, describing what others say, or saying not to make the change.
- number: the new value as written in the email, for example 5 for "5%" or 2 for "two trading days". Use null if none is stated. Never calculate a value. If the email says "from 10% to 5%", the number is 5.
- from: the first day it applies, as YYYY-MM-DD, only if the email gives one. Otherwise null, meaning now.
- until: the last day it applies, as YYYY-MM-DD, only if the email gives an end. Otherwise null.
- quote: the words of the email that ask for it, copied exactly.
If the same rule is corrected later in the email, give only the final version. If the email asks for no change, return an empty list.

The email arrived on ${weekday(received_at)}, ${istDay(received_at)}. A trading week ends on Friday.

EMAIL
${JSON.stringify(text)}`;
}

// Keeps only what the sender wrote now: quoted replies contain our own report, which mentions rules and numbers.
export function newText(body) {
  const lines = String(body ?? '').replace(/\r/g, '').replace(/[’‘]/g, "'").split('\n');
  const stop = lines.findIndex((l, i) => /^\s*-{2,}\s*(?:original|forwarded) message/i.test(l) || /^\s*_{10,}\s*$/.test(l)
    || /^\s*On\b.*\bwrote:\s*$/i.test(l) || (/^\s*On\b.*\d{4}/i.test(l) && /\bwrote:\s*$/i.test(`${lines[i + 1] ?? ''}`)) || /^\s*From:\s.*@/i.test(l));
  return (stop < 0 ? lines : lines.slice(0, stop)).filter((l) => !/^\s*>/.test(l)).join('\n').trim();
}

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
const squash = (s) => s.replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();

// The number must really be in the quoted words, as digits or as a word.
function numberInText(n, quote) {
  const q = squash(quote).replace(/(\d),(?=\d{3})/g, '$1');
  const digits = [...q.matchAll(/(\d+(?:\.\d+)?)(\s*(?:k|thousand)\b)?/g)].map((m) => Number(m[1]) * (m[2] ? 1000 : 1));
  const words = [...q.matchAll(/[a-z]+/g)].map((m) => WORDS.indexOf(m[0]));
  return digits.includes(n) || words.includes(n) || (n === 0 && /\bno\b/.test(q)) || (n === 1 && /\b(?:single|a day)\b/.test(q));
}

// The rules in force on a given US trading day, worked out from every change applied so far.
export function effectiveRules(history, now = new Date()) {
  const today = now.toISOString().slice(0, 10);
  let rules = { ...DEFAULT_RULES };
  let steps = 0;
  for (const c of history) {
    if (!c.applied || (c.from && c.from > today)) continue;
    steps += 1;
    if (c.until && c.until < today) { steps += 1; continue; }
    if (c.key === 'avoid_symbols') {
      const set = new Set(rules.avoid_symbols);
      for (const s of c.value.symbols) c.value.avoid ? set.add(s) : set.delete(s);
      rules = { ...rules, avoid_symbols: [...set].sort() };
    } else rules = { ...rules, [c.key]: c.value };
  }
  return { ...rules, version: `v1.${steps}` };
}

// Checks one request from the AI. Returns the record that goes in the log and the report.
export function checkRequest(r, text, history, { now, received_at }) {
  const rules = effectiveRules(history, now);
  const rule = CHANGEABLE[r.type];
  const name = rule?.name ?? LOCKED[r.type] ?? { pause_buys: 'New buys', resume_buys: 'New buys', avoid_stocks: 'Stocks to avoid', allow_stocks: 'Stocks to avoid', trade_order: 'Trade order' }[r.type] ?? 'Other request';
  const base = { key: null, parameter: name, old_value: null, new_value: null, value: null, from: null, until: null };
  const refuse = (why) => ({ ...base, applied: false, refusal_reason: why });

  if (!TYPES.includes(r.type) || typeof r.quote !== 'string' || !r.quote.trim() || !squash(text).includes(squash(r.quote))) return refuse('The request could not be matched to the words of the email, so nothing was changed.');
  if (LOCKED[r.type]) return { ...refuse('This is a locked rule. It cannot be changed by email.'), old_value: 'locked' };
  if (r.type === 'trade_order') return refuse('Trades cannot be ordered by email. Every position needs its own news event.');
  if (r.type === 'other') return refuse('The system cannot make this change by itself, or no clear new value was given. A person needs to look at it.');
  if (!r.is_instruction) return refuse('This did not read as an instruction, so nothing was changed. Please confirm it if you want the change.');

  const sent = istDay(received_at);
  const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) && d >= istDay(new Date(received_at).getTime() - DAY_MS) && d <= istDay(new Date(received_at).getTime() + 60 * DAY_MS);
  const from = r.from && r.from > sent ? r.from : null;
  if ((r.from && !isDate(r.from)) || (r.until && (!isDate(r.until) || r.until < (from ?? sent)))) return refuse('The start or end date was not clear. Please send it again with the date.');
  const dates = { from, until: r.until ?? null };

  let change;
  if (rule) {
    if (r.number === null || !numberInText(r.number, r.quote)) return refuse('No clear new value was found. Please give the new number, for example "5%".');
    const value = Math.round(rule.number(r.number) * 1e6) / 1e6;
    if (!rule.ok(value)) return refuse(`The value must be ${rule.limits}.`);
    change = { key: r.type, value, old_value: rule.show(rules[r.type]), new_value: rule.show(value), same: rules[r.type] === value };
  } else if (r.type === 'pause_buys' || r.type === 'resume_buys') {
    const value = r.type === 'pause_buys';
    const show = (v) => (v ? 'paused' : 'allowed');
    change = { key: 'pause_buys', value, old_value: show(rules.pause_buys), new_value: show(value), same: rules.pause_buys === value };
  } else {
    const avoid = r.type === 'avoid_stocks';
    const symbols = [...new Set([...(r.sectors ?? []).flatMap((s) => SECTORS[s] ?? []), ...(r.symbols ?? []).map((s) => String(s).toUpperCase()).filter((s) => SYMBOLS.includes(s))])].sort();
    if (!symbols.length) return refuse('None of the stocks this system follows match, so nothing needed changing.');
    const after = avoid ? [...new Set([...rules.avoid_symbols, ...symbols])].sort() : rules.avoid_symbols.filter((s) => !symbols.includes(s));
    const show = (list) => list.join(', ') || 'none';
    change = { key: 'avoid_symbols', value: { avoid, symbols }, old_value: show(rules.avoid_symbols), new_value: show(after), same: after.length === rules.avoid_symbols.length };
  }
  const { same, ...rest } = change;
  if (same && !dates.from) return { ...base, ...rest, applied: false, refusal_reason: 'This is already the rule, so nothing changed.' };
  const record = { ...base, ...rest, ...dates, applied: true, refusal_reason: null };
  const start = new Date(Math.max(now.getTime(), dates.from ? Date.parse(`${dates.from}T12:00:00Z`) : 0));
  return { ...record, rule_version: effectiveRules([...history, record], start).version };
}

// "From" can be faked. Gmail's own check, the first Authentication-Results header, must confirm the domain.
export function isGenuine({ from, authResults }, allowed) {
  const address = allowed.toLowerCase();
  if (from?.toLowerCase() !== address) return false;
  const domain = address.split('@')[1].replace(/\./g, '\\.');
  const first = String(authResults?.[0] ?? '').replace(/\s+/g, ' ');
  if (!/^\s*mx\.google\.com;/i.test(first)) return false;
  return new RegExp(`\\bdmarc=pass\\b[^;]*header\\.from=${domain}(?![\\w.-])`, 'i').test(first)
    || new RegExp(`\\bdkim=pass\\b[^;]*header\\.(?:i=@|d=)${domain}(?![\\w.-])`, 'i').test(first);
}

export async function readEmail(body, history, { now, received_at, ask = askGemini }) {
  const text = newText(body).slice(0, 8000);
  const { requests } = text ? JSON.parse(await ask(buildRulePrompt(text, effectiveRules(history, now), received_at), SCHEMA)) : { requests: [] };
  if (!Array.isArray(requests)) throw new Error('The AI answer had no request list.');
  const results = [];
  for (const r of requests.slice(0, 20)) results.push(checkRequest(r, text, [...history, ...results], { now, received_at }));
  return results.length ? results : [{ key: null, parameter: 'No rule change asked for', old_value: null, new_value: null, value: null, from: null, until: null, applied: false, refusal_reason: 'The email was read and nothing needed changing.' }];
}

// Handles messages oldest first, each once. If one cannot be read it stops there, so a later email never overtakes it.
export async function handleMessages({ messages, history, allowed, now, ask }) {
  const done = new Set(history.map((h) => h.message_id));
  const added = [];
  for (const m of [...messages].sort((a, b) => new Date(a.received_at) - new Date(b.received_at))) {
    if (m.from?.toLowerCase() !== allowed.toLowerCase() || m.automatic || done.has(m.id)) continue;
    done.add(m.id);
    const base = { message_id: m.id, received_at: new Date(m.received_at).toISOString(), recorded_at: now.toISOString() };
    if (!isGenuine(m, allowed)) {
      added.push({ ...base, key: null, parameter: 'Unverified email', old_value: null, new_value: null, applied: false, refusal_reason: 'Gmail could not confirm this came from the pilot address, so it was not read.' });
      continue;
    }
    try {
      added.push(...(await readEmail(m.text, [...history, ...added], { now, received_at: m.received_at, ask })).map((r) => ({ ...base, ...r })));
    } catch (e) {
      return { added, error: `An email could not be read and will be tried again: ${e.message}` };
    }
  }
  return { added, error: null };
}
