// Daily report text. Pure: it takes the log and account state and returns a subject and body. It sends nothing.
import { addTradingDays, openLots } from './rules.js';

export const START_VALUE = 100000; // practice money at the start of the pilot
export const TARGET_TRADES = 20;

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

export function describeRules(r) {
  return [
    `No stock above ${pct(r.cap_pct)} of the portfolio`, `Each new position is ${pct(r.size_pct)} of the portfolio`, `Sold after ${count(r.exit_trading_days, 'trading day')}`, `At least ${count(r.min_approved_sources, 'approved source')} for a buy`,
    r.min_cash_pct > 0 && `At least ${pct(r.min_cash_pct)} of the portfolio kept in cash`, r.max_trade_usd != null && `No more than ${money(r.max_trade_usd)} in one buy`,
    r.max_positions != null && `No more than ${count(r.max_positions, 'stock')} held at once`, r.max_buys_per_day != null && `No more than ${count(r.max_buys_per_day, 'new buy')} a day`,
    r.pause_buys && 'New buys are paused', r.avoid_symbols?.length && `Not buying: ${r.avoid_symbols.join(', ')}`,
  ].filter(Boolean);
}

function section(title, lines, empty) {
  return [title.toUpperCase(), ...(lines.length ? lines : [empty]), ''].join('\n');
}

// Same stock and same reason is shown once with a count, so a quiet day is not 26 identical lines.
function grouped(list) {
  const groups = new Map();
  for (const d of list) {
    const key = `${d.symbol ?? ''}|${line(d.reason)}`;
    groups.set(key, { d, n: (groups.get(key)?.n ?? 0) + 1 });
  }
  return [...groups.values()].flatMap(({ d, n }) => [
    `- ${d.symbol ? `${d.symbol}: ` : ''}${line(d.reason)}${n > 1 ? ` (${n} times)` : ''}`,
    ...(d.event_url ? [`  News: ${d.event_url}`] : []),
  ]);
}

export function buildReport({ now, since, decisions, account, positions, news, sources, rules, stopped, links = {}, ruleChanges = [], mailError = null }) {
  const today = now.toISOString().slice(0, 10);
  const recent = decisions.filter((d) => new Date(d.recorded_at) > since && new Date(d.recorded_at) <= now);
  const by = (action) => recent.filter((d) => d.action === action);
  const equity = Number(account.equity);
  const cash = Number(account.cash);
  const holdings = positions.map((p) => ({
    symbol: p.symbol, qty: Number(p.qty), value: Number(p.market_value), share: equity > 0 ? Number(p.market_value) / equity : 0,
    gain: Number(p.unrealized_pl), lots: openLots(decisions, p.symbol),
  })).sort((a, b) => b.value - a.value);

  // Rule checks, worked out from the records and not from what the system meant to do.
  const overdue = holdings.flatMap((h) => h.lots.map((l) => ({ ...l, symbol: h.symbol, due: addTradingDays(l.entry, rules.exit_trading_days) }))).filter((l) => l.due < today);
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

  const trades = [...by('BUY'), ...by('SELL')].flatMap((d) => [
    `- ${d.action} ${d.symbol}: ${orderStatus(d)}.`,
    `  Reason: ${line(d.reason)}`,
    ...(d.event_url ? [`  News: ${d.event_url}`] : []),
    `  Rules version: ${d.rule_version}`,
  ]);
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

  const sales = decisions.filter((d) => d.action === 'SELL' && d.fill?.qty > 0).length;
  const profit = equity - START_VALUE;
  const bought = by('BUY').length;
  const sold = by('SELL').length;
  const problems = checks.filter((c) => c.startsWith('- PROBLEM')).length;
  const notStarted = !news.checked_at && !decisions.length;
  const headline = [
    notStarted ? 'This is the first report. No trading cycle has run yet. Cycles run while the US market is open, 8:00 pm to 2:30 am IST.' : null,
    stopped ? (notStarted ? 'The stop switch is ON for now.' : 'The stop switch is ON. No trading is taking place.') : null,
    notStarted ? null : bought + sold ? `${count(bought, 'buy order')} and ${count(sold, 'sell order')}.` : 'No trades.',
    problems ? `${count(problems, 'rule problem')} to look at.` : 'All rule checks passed.',
    by('FLAG').length ? `${count(by('FLAG').length, 'item')} for a person to review.` : null,
  ].filter(Boolean).join(' ');

  const body = [
    `Anchorline paper-trading pilot: daily report, ${day(now)}`,
    `Covers ${stamp(since)} to ${stamp(now)}. Practice money only.`,
    '',
    headline,
    '',
    section('Rule checks', checks),
    section('Trades', trades, '- None.'),
    section('For a person to review', grouped(by('FLAG')), '- Nothing.'),
    section('Rule changes by email', changes, '- None received.'),
    section('Rules now in force', describeRules(rules).map((r) => `- ${r}`)),
    section('Why we did not trade', grouped(by('NO_TRADE')), notStarted ? '- The first trading cycle has not run yet.' : stopped ? '- The stop switch is ON.' : '- No no-trade decisions in this period.'),
    section('What we hold', holdings.map((h) => `- ${h.symbol}: ${count(h.qty, 'share')}, ${money(h.value)} (${pct(h.share)} of the portfolio), ${h.gain < 0 ? 'down' : 'up'} ${money(Math.abs(h.gain))}.${h.lots.length ? ` Exit: ${h.lots.map((l) => `${l.qty} on ${day(addTradingDays(l.entry, rules.exit_trading_days))}`).join(', ')}.` : ' Not matched to a buy in the log.'}`), '- No shares held.'),
    section('News sources', sourceLines),
    section('Finished trades', [
      `- ${count(sales, 'sale')} filled since the start, against a target of ${TARGET_TRADES}.${sales < TARGET_TRADES ? ' Below target.' : ''}`,
      '- The committee has not yet agreed how a finished trade is counted. This counts each filled sale once.',
    ]),
    section('Running cost', [`- ${count(aiCalls, 'AI call')}. Cost $0.00 (free tier). Hosting $0.00 (free tier).`]),
    section('Profit and loss', [
      `- Portfolio ${money(equity)}, of which cash ${money(cash)}.`,
      `- ${profit === 0 ? 'No change' : `${profit < 0 ? 'Down' : 'Up'} ${money(Math.abs(profit))} (${pct(Math.abs(profit) / START_VALUE)})`} since the start.`,
    ]),
    `Rules version ${rules.version}. Stop switch: ${stopped ? 'ON' : 'off'}.`,
  ].join('\n');
  return { subject: `Anchorline daily report, ${day(now)}: ${bought + sold ? count(bought + sold, 'order') : notStarted ? 'trading has not started yet' : 'no trades'}${problems ? ', rule problem' : ''}`, body };
}
