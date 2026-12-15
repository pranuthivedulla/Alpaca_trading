// Daily report. Pure: it takes the log and account state and returns a subject, the email layout (html) and a
// full plain-text version (body) for mail apps that do not show layouts. It sends nothing.
import { addTradingDays, lastBuyDay, openLots } from './rules.js';
import { buildHtml } from './report-html.js';

export const START_VALUE = 100000; // practice money at the start of the pilot
export const TARGET_TRADES = 20;
// A finished trade is a sale that sold every share it asked to sell. A part sale is not one; shares bought
// in more than one go and sold together are one trade (both agreed 15 Dec).
export const finishedTrades = (decisions) => decisions.filter((d) => d.action === 'SELL' && d.fill?.status === 'filled');

export const money = (n) => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const pct = (x) => `${(x * 100).toFixed(1)}%`;
const line = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const ist = (d, opts) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', ...opts }).format(new Date(d));
export const day = (d) => ist(d, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
export const stamp = (d) => `${ist(d, { day: 'numeric', month: 'short' })}, ${ist(d, { hour: 'numeric', minute: '2-digit', hour12: true })} IST`;
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function orderStatus(d) {
  const f = d.fill;
  const asked = d.order.qty;
  if (!f || (f.qty === 0 && !f.final)) return `order placed for ${asked} at a limit of ${money(d.order.limit_price)}, not filled yet`;
  const got = f.qty === asked ? `${f.qty} filled` : `${f.qty} of ${asked} filled`;
  return `${got}${f.avg_price ? ` at an average of ${money(f.avg_price)}` : ''}`;
}

// AI calls per day: news scoring, plus one for each rule email read.
export function aiCallsByDay(news, changes) {
  const out = { ...(news?.ai_calls ?? {}) };
  for (const id of new Set(changes.map((c) => c.message_id).filter(Boolean))) {
    const d = changes.find((c) => c.message_id === id).recorded_at.slice(0, 10);
    out[d] = (out[d] ?? 0) + 1;
  }
  return out;
}

export function changeResult(c) {
  if (!c.applied) return `Not applied. ${line(c.refusal_reason)}`;
  return `${c.from ? `Accepted, starting ${day(c.from)}` : 'Applied'}${c.until ? `, until ${day(c.until)}` : ''}. Rules version ${c.rule_version}.`;
}

// "2026-12-20" -> "Sun, 20 Dec 2026". Noon UTC is the same date in India.
export const isoDay = (iso) => day(new Date(`${iso}T12:00:00Z`));

// One line on the pilot close, or null when no close date is set.
export function closeLine(r) {
  if (!r.close_date) return null;
  const last = lastBuyDay(r.close_date, r.exit_trading_days);
  if (!last) return `The close date setting "${r.close_date}" is not a date, so new buys are held`;
  return `Pilot closes ${isoDay(r.close_date)}. Last buys ${isoDay(last)}, so every stock is due to be sold by the close. Any left unsold count at that day's closing price`;
}

// GitHub can start a scheduled run many hours late, which would use up the day's one email. Returns why not to send, or null.
// Weekdays: nothing before 7:00 pm IST. Weekends: only a run started by hand (to see the final value early).
export function notYet(now, event) {
  const t = new Date(now.getTime() + 330 * 60000); // India time, read through the UTC getters
  if ([0, 6].includes(t.getUTCDay())) return event === 'schedule' ? 'A scheduled run started late, on a weekend. No report sent.' : null;
  return t.getUTCHours() * 60 + t.getUTCMinutes() < 19 * 60 ? 'It is before 7:00 pm IST. No report sent.' : null;
}

// The final value and how it is made up.
export function finalLines(f, name = (s) => s) {
  const gain = f.value - START_VALUE;
  return [
    `- Final value: ${money(f.value)}, ${gain < 0 ? 'down' : 'up'} ${money(Math.abs(gain))} (${(Math.abs(gain) / START_VALUE * 100).toFixed(2)}%) since the start.`,
    `- Cash after all sales up to the close on ${isoDay(f.session)}: ${money(f.cash)}.`,
    ...(f.unsold.length ? f.unsold.map((u) => `- Not sold by the close: ${u.qty} ${name(u.symbol)}, valued at the closing price of ${money(u.price)} each.`) : ['- Every stock was sold, so nothing is estimated.']),
  ];
}

export function describeRules(r) {
  return [
    `No stock above ${pct(r.cap_pct)} of the portfolio`, `Each new position is ${pct(r.size_pct)} of the portfolio`, `Sold after ${count(r.exit_trading_days, 'trading day')}`, `At least ${count(r.min_approved_sources, 'approved source')} for a buy`,
    r.min_cash_pct > 0 && `At least ${pct(r.min_cash_pct)} of the portfolio kept in cash`, r.max_trade_usd != null && `No more than ${money(r.max_trade_usd)} in one buy`,
    r.max_positions != null && `No more than ${count(r.max_positions, 'stock')} held at once`, r.max_buys_per_day != null && `No more than ${count(r.max_buys_per_day, 'new buy')} a day`,
    r.pause_buys && 'New buys are paused', r.avoid_symbols?.length && `Not buying: ${r.avoid_symbols.join(', ')}`, closeLine(r),
  ].filter(Boolean);
}

export const DASHBOARD_URL = 'https://alpacatrading-brown.vercel.app/';

function section(title, lines, empty) {
  return [title.toUpperCase(), ...(lines.length ? lines : [empty]), ''].join('\n');
}

// A stored reason is "rule check. News: what happened". The report puts what happened first and keeps the rule check word for word.
const split = (reason) => {
  const [rule, ...news] = line(reason).split(' News: ');
  return { rule, news: news.join(' News: ') };
};

// Same stock and same reason is shown once with a count, so a quiet day is not 26 identical lines.
function grouped(list, name) {
  const groups = new Map();
  for (const d of list) {
    const key = `${d.symbol ?? ''}|${line(d.reason)}`;
    groups.set(key, { d, n: (groups.get(key)?.n ?? 0) + 1 });
  }
  return [...groups.values()].flatMap(({ d, n }) => {
    const { rule, news } = split(d.reason);
    return [
      `- ${d.symbol ? `${name(d.symbol)}: ` : ''}${news || rule}${n > 1 ? ` (${n} times)` : ''}`,
      ...(news ? [`  Decision: ${rule}`] : []),
      ...(d.event_url ? [`  News: ${d.event_url}`] : []),
    ];
  });
}

// No-trade decisions, grouped by the rule that stopped them: one short line per news item, no links.
// The full written reason and the link of each decision stay on the dashboard.
const clip = (t, n = 110) => (t.length > n ? `${t.slice(0, n - 1).replace(/\s+\S*$/, '')}…` : t);
function noTrades(list, name) {
  const groups = new Map();
  for (const d of list) {
    const { rule, news } = split(d.reason);
    const key = rule.replace(/\s*\((?:kind|surprise)[^)]*\)/, '');
    const g = groups.get(key) ?? { n: 0, items: new Map() };
    g.n += 1;
    if (news) g.items.set(`${d.symbol}|${news}`, `  ${d.symbol ? `${name(d.symbol)}: ` : ''}${clip(news)}`);
    groups.set(key, g);
  }
  return [...groups.entries()].flatMap(([rule, g]) => (g.items.size
    ? [`- ${rule.replace(/\.$/, '')} (${g.n}):`, ...g.items.values()]
    : [`- ${rule}${g.n > 1 ? ` (${g.n} times)` : ''}`]));
}

export function buildReport({ now, since, decisions, account, positions, news, sources, rules, stopped, links = {}, ruleChanges = [], mailError = null, names = {}, final = null, finalError = null }) {
  const today = now.toISOString().slice(0, 10);
  const name = (sym) => (names[sym] ? `${names[sym]} (${sym})` : sym);
  const recent = decisions.filter((d) => new Date(d.recorded_at) > since && new Date(d.recorded_at) <= now);
  const by = (action) => recent.filter((d) => d.action === action);
  const equity = Number(account.equity);
  const cash = Number(account.cash);
  const holdings = positions.map((p) => ({
    symbol: p.symbol, qty: Number(p.qty), value: Number(p.market_value), share: equity > 0 ? Number(p.market_value) / equity : 0,
    gain: Number(p.unrealized_pl), lots: openLots(decisions, p.symbol),
  })).sort((a, b) => b.value - a.value);
  const invested = holdings.reduce((n, h) => n + h.value, 0);

  // Rule checks, worked out from the records and not from what the system meant to do.
  const lots = holdings.flatMap((h) => h.lots.map((l) => ({ ...l, symbol: h.symbol, due: addTradingDays(l.entry, rules.exit_trading_days) })));
  const overdue = lots.filter((l) => l.due < today);
  const dueToday = lots.filter((l) => l.due === today);
  const noReason = recent.filter((d) => !line(d.reason));
  const noLink = by('BUY').filter((d) => !d.event_url);
  const over = holdings.filter((h) => h.share > rules.cap_pct);
  const broken = Object.entries(links).filter(([, v]) => v !== 'opens' && v !== 'unconfirmed');
  const unconfirmed = Object.keys(links).filter((u) => links[u] === 'unconfirmed');
  const check = (ok, good, bad) => `- ${ok ? 'OK' : 'PROBLEM'}: ${ok ? good : bad}`;
  const checks = [
    check(cash >= 0, `cash is ${money(cash)}, above zero.`, `cash is ${money(cash)}, below zero.`),
    check(!noReason.length, !recent.length ? 'no decisions to check in this period.' : `all ${count(recent.length, 'decision')} in this period ${recent.length === 1 ? 'has' : 'have'} a written reason.`, `${count(noReason.length, 'decision')} without a written reason.`),
    check(!noLink.length, 'every buy names a news event with its link.', `buys without a news link: ${noLink.map((d) => d.symbol).join(', ')}.`),
    ...(Object.keys(links).length ? [check(!broken.length, `${count(Object.keys(links).length - unconfirmed.length, 'news link')} checked and opening.`, `news links that do not open: ${broken.map(([u, v]) => `${u} (${v})`).join(', ')}.`)] : []),
    ...unconfirmed.map((u) => `- NOT CONFIRMED: this site refuses automated checks, so please open it by hand: ${u}`),
    check(!over.length, `no stock is above the ${pct(rules.cap_pct)} cap${holdings.length ? ` (largest: ${holdings[0].symbol} at ${pct(holdings[0].share)})` : ''}.`, `above the ${pct(rules.cap_pct)} cap: ${over.map((h) => `${h.symbol} at ${pct(h.share)}`).join(', ')}. New buys in it are blocked; nothing is sold because of this.`),
    check(!overdue.length, `no shares are held past the ${rules.exit_trading_days}-trading-day exit.`, `held past the exit date: ${overdue.map((l) => `${l.qty} ${l.symbol} (due ${l.due})`).join(', ')}.`),
  ];

  const trades = [...by('BUY'), ...by('SELL')].flatMap((d) => {
    const { rule, news } = split(d.reason);
    return [
      `- ${d.action === 'BUY' ? 'Bought' : 'Sold'} ${name(d.symbol)}: ${orderStatus(d)}.`,
      ...(news ? [`  What happened: ${news}`] : []),
      `  Rule check: ${rule}`,
      ...(d.event_url ? [`  News: ${d.event_url}`] : []),
      `  Rules version: ${d.rule_version}`,
    ];
  });
  const changes = ruleChanges.flatMap((c) => [
    `- ${c.parameter}${c.old_value && c.new_value ? `: ${c.old_value} to ${c.new_value}` : ''} (email of ${stamp(c.received_at)}).`,
    `  ${changeResult(c)}${c.applied && c.key === 'cap_pct' ? ` Largest position now: ${holdings.length ? `${holdings[0].symbol} at ${pct(holdings[0].share)}` : 'none held'}.` : ''}`,
  ]);
  if (mailError) changes.push(`- PROBLEM: the inbox could not be read before this report (${line(mailError)}). Recent requests may be missing.`);

  const waiting = sources.filter((s) => s.status === 'proposed');
  const approved = sources.filter((s) => s.status === 'approved');
  const aiCalls = Object.entries(aiCallsByDay(news, ruleChanges)).filter(([d]) => d >= since.toISOString().slice(0, 10) && d <= today).reduce((n, [, c]) => n + c, 0);
  const sourceLines = [
    `- ${approved.length} of ${sources.length} sources approved.${waiting.length ? ` ${count(waiting.length, 'source')} waiting for the committee; ${waiting.length === 1 ? 'it' : 'they'} cannot support a buy.` : ''}`,
    ...(news.checked_at ? [`- Last checked ${stamp(news.checked_at)}.`] : ['- News has not been checked yet.']),
    ...(news.errors ?? []).map((e) => `- Problem at the last check: ${e.source_id} (${line(e.error)}).`),
  ];

  const sales = finishedTrades(decisions).length;
  const profit = equity - START_VALUE;
  const bought = by('BUY').length;
  const sold = by('SELL').length;
  const flags = by('FLAG').length;
  const problems = checks.filter((c) => c.startsWith('- PROBLEM')).length;
  const notStarted = !news.checked_at && !decisions.length;
  const change = profit === 0 ? 'no change' : `${profit < 0 ? 'down' : 'up'} ${money(Math.abs(profit))} (${(Math.abs(profit) / START_VALUE * 100).toFixed(2)}%)`;

  const headline = [
    notStarted ? 'This is the first report. No trading cycle has run yet. Cycles run while the US market is open, 8:00 pm to 2:30 am IST.' : null,
    stopped ? (notStarted ? 'The stop switch is ON for now.' : 'The stop switch is ON. No trading is taking place.') : null,
    notStarted ? null : bought + sold ? `${count(bought, 'buy order')} and ${count(sold, 'sell order')}.` : 'No trades.',
    problems ? `${count(problems, 'rule problem')} to look at.` : 'All rule checks passed.',
    flags ? `${count(flags, 'item')} for a person to review.` : null,
  ].filter(Boolean).join(' ');

  const glance = [
    `- Portfolio value: ${money(equity)}, ${change} since the start.`,
    `- Cash: ${money(cash)} (${pct(equity > 0 ? cash / equity : 1)} of the portfolio).`,
    `- Stocks held: ${holdings.length ? `${holdings.length}, worth ${money(invested)}` : 'none'}.`,
    `- Finished trades: ${sales} of ${TARGET_TRADES}.`,
    `- Stop switch: ${stopped ? 'ON, no trading' : 'off, trading allowed'}.`,
    rules?.close_date ? `- ${closeLine(rules)}.` : null,
  ].filter(Boolean);
  const next = [
    ...dueToday.map((l) => `- Sell ${l.qty} ${name(l.symbol)}, bought ${day(l.entry)}.`),
    ...overdue.map((l) => `- Sell ${l.qty} ${name(l.symbol)}, overdue since ${day(l.due)}.`),
  ];

  const body = [
    `Anchorline paper-trading pilot: daily report, ${day(now)}`,
    `Covers ${stamp(since)} to ${stamp(now)}. Practice money only.`,
    '',
    headline,
    '',
    ...(final || finalError ? [section('Final value of the pilot', final ? finalLines(final, name) : [`- PROBLEM: could not be worked out (${line(finalError)}). The next report will try again.`])] : []),
    section('At a glance', glance),
    ...(next.length ? [section(`Due to be sold in tonight's session (${rules.exit_trading_days}-trading-day rule)`, next)] : []),
    section('Trades', trades, '- None.'),
    section('What we hold', holdings.map((h) => `- ${name(h.symbol)}: ${count(h.qty, 'share')}, ${money(h.value)} (${pct(h.share)} of the portfolio), ${h.gain < 0 ? 'down' : 'up'} ${money(Math.abs(h.gain))} since bought.${h.lots.length ? ` Sell date: ${h.lots.map((l) => `${l.qty} on ${day(addTradingDays(l.entry, rules.exit_trading_days))}`).join(', ')}.` : ' Not matched to a buy in the log.'}`), '- No shares held.'),
    section('Rule checks', checks),
    ...(flags ? [section('For a person to review', grouped(by('FLAG'), name))] : []),
    section('Rule changes by email', changes, '- None received.'),
    section('Rules now in force', [...describeRules(rules).map((r) => `- ${r}`), `- Rules version ${rules.version}.`]),
    section('Why we did not trade', noTrades(by('NO_TRADE'), name).concat(by('NO_TRADE').length ? [`Full reasons and news links: ${DASHBOARD_URL}?view=karthik`] : []), notStarted ? '- The first trading cycle has not run yet.' : stopped ? '- The stop switch is ON.' : '- No no-trade decisions in this period.'),
    section('Finished trades', [
      `- ${count(sales, 'sale')} fully filled since the start, against a target of ${TARGET_TRADES}.${sales < TARGET_TRADES ? ' Below target.' : ''}`,
      '- A sale counts only when every share it asked to sell was sold. A part sale does not count. Shares bought in more than one go and sold together count as one trade.',
    ]),
    section('News sources and running cost', [...sourceLines, `- ${count(aiCalls, 'AI call')}. Cost $0.00 (free tier). Hosting $0.00 (free tier).`]),
    `Live dashboard: ${DASHBOARD_URL}`,
  ].join('\n');
  const html = buildHtml({ now, decisions, recent, equity, cash, positions, rules, stopped, checks, dueToday, overdue, ruleChanges, mailError, final, finalError, notStarted, unconfirmed, names });
  const tail = [bought && count(bought, 'buy'), sold && count(sold, 'sale')].filter(Boolean).join(', ');
  const what = tail || (notStarted ? 'trading has not started yet' : 'no trades');
  return { subject: `Anchorline daily report, ${day(now)}: ${money(equity)}, ${what}${problems ? ', rule problem' : ''}`, body, html };
}
