// The daily email as people see it: figures first, a bar for each gain or loss, then the reasons.
// Tables and inline styles only, because mail apps drop style sheets and change the gaps around lists. News and email text is data, so all of it is escaped.
import { addTradingDays, openLots } from './rules.js';
import { DASHBOARD_URL, START_VALUE, TARGET_TRADES, changeResult, closeLine, day, finalLines, finishedTrades, isoDay, money, orderStatus } from './report.js';

const GREEN = '#067a63', RED = '#c9202e', INK = '#16181d', QUIET = '#5b616e', LINE = '#e3e5ea';
const FONT = 'font-family:Arial,Helvetica,sans-serif';
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dollars = (n) => `$${Math.round(Math.abs(n)).toLocaleString('en-US')}`;
const signed = (n) => (Math.abs(n) < 0.005 ? '<b>no change</b>' : `<b style="color:${n < 0 ? RED : GREEN}">${n < 0 ? '−' : '+'}${money(Math.abs(n))}</b>`);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const split = (reason) => { const [rule, ...news] = String(reason ?? '').replace(/\s+/g, ' ').trim().split(' News: '); return { rule, news: news.join(' News: ') }; };

export const sourceLink = (url) => {
  if (!/^https?:\/\//i.test(url ?? '')) return '';
  let host = '';
  try { host = new URL(url).hostname; } catch { return ''; }
  return ` <a href="${esc(url)}" style="color:#1a56c4;white-space:nowrap">${/(^|\.)sec\.gov$/.test(host) ? 'SEC filing' : 'Company news'}</a>`;
};

// Each filled sale against what those shares cost, oldest purchase first (the order the system sells in).
export function saleResults(decisions) {
  const at = (d) => d.fill.at ?? d.recorded_at ?? d.at;
  const fills = decisions.filter((d) => ['BUY', 'SELL'].includes(d.action) && d.fill?.qty > 0).sort((a, b) => new Date(at(a)) - new Date(at(b)));
  const lots = {};
  const out = new Map();
  for (const d of fills) {
    const held = (lots[d.symbol] ??= []);
    if (d.action === 'BUY') { held.push({ left: d.fill.qty, price: d.fill.avg_price, buy: d }); continue; }
    let need = d.fill.qty, cost = 0, known = d.fill.avg_price > 0;
    const buys = [];
    while (need > 0 && held.length) {
      const n = Math.min(need, held[0].left);
      if (!(held[0].price > 0)) known = false;
      cost += n * held[0].price;
      buys.push(held[0].buy);
      need -= n;
      held[0].left -= n;
      if (!held[0].left) held.shift();
    }
    if (need > 0) known = false; // shares the log cannot explain: no invented result
    out.set(d, known ? { gain: d.fill.qty * d.fill.avg_price - cost, share: (d.fill.qty * d.fill.avg_price - cost) / cost, paid: cost / d.fill.qty, buys } : { gain: null, buys });
  }
  return out;
}

const PLAIN = [
  [/^Not strong news/, (n) => [`${plural(n, 'news item was', 'news items were')} not strong enough.`, 'We buy only on a regulator’s final decision, a firm contract or business deal, a raised forecast, or a raised dividend or buyback.']],
  [/^No approved-source news this cycle/, (n) => [`${plural(n, 'check')} found nothing new.`, 'We check the news every 15 minutes while the market is open.']],
  [/^AI scoring failed/, (n) => [`The AI was unavailable ${n === 1 ? 'once' : `${n} times`}.`, 'Nothing was bought on news it could not read. The system tries again at the next check.']],
  [/^No usable price/, (n) => [`No up-to-date price ${n === 1 ? 'once' : `${n} times`}.`, 'Nothing is bought without one. The system tries again at the next check.']],
];

export function buildHtml({ now, decisions, recent, equity, cash, positions, rules, stopped, checks, dueToday, overdue, ruleChanges, mailError, final, finalError, notStarted, unconfirmed, names }) {
  const nm = (s) => esc(names[s] ?? s);
  const by = (action) => recent.filter((d) => d.action === action);
  const done = (list) => list.filter((d) => d.fill?.qty > 0);
  const buys = by('BUY'), sells = by('SELL'), flags = by('FLAG'), passed = by('NO_TRADE');
  const results = saleResults(decisions);
  const table = (rows) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse">${rows.join('')}</table>`;
  const cell = (x, style = '', attrs = '') => `<td ${attrs} style="${FONT};font-size:15px;line-height:21px;color:${INK};vertical-align:top;${style}">${x}</td>`;
  const rule = `border-bottom:1px solid ${LINE}`;
  const row = (x) => `<tr>${cell(x, `padding:11px 0;${rule}`)}</tr>`;
  const pair = ([k, v]) => `<tr>${cell(k, `padding:9px 12px 9px 0;color:${QUIET};${rule}`, 'width="42%"')}${cell(v, `padding:9px 0;${rule}`)}</tr>`;
  const heading = (t, note = '') => `<tr>${cell(`${t}${note ? `<br><span style="font-size:13px;line-height:18px;font-weight:normal;color:${QUIET}">${note}</span>` : ''}`, `padding:30px 0 8px;font-size:18px;line-height:24px;font-weight:bold;border-bottom:2px solid ${INK}`)}</tr>`;
  const block = (title, inner, note) => (inner ? table([heading(title, note)]) + inner : '');
  const section = (title, items, note) => block(title, items.length ? table(items.map(row)) : '', note);
  // Bars run left for a loss and right for a gain, on one scale. Drawn with table cells, so no image has to load.
  const chart = (items) => {
    const max = Math.max(...items.map((i) => Math.abs(i.gain)), 0.01);
    const bar = (n, colour, side) => {
      const w = Math.max(2, Math.round((Math.abs(n) / max) * 100));
      return `<table role="presentation" align="${side}" width="${w}%" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${colour}" height="14" style="height:14px;line-height:14px;font-size:1px">&nbsp;</td></tr></table>`;
    };
    return table([...items].sort((x, y) => y.gain - x.gain).map((i) => `<tr>${cell(i.label, 'padding:8px 8px 8px 0;font-size:14px;line-height:18px', 'width="31%"')}${
      cell(i.gain < -0.005 ? bar(i.gain, RED, 'right') : '&nbsp;', 'padding:10px 0;font-size:1px;line-height:14px', 'width="23%"')}${
      cell(i.gain > 0.005 ? bar(i.gain, GREEN, 'left') : '&nbsp;', `padding:10px 0;font-size:1px;line-height:14px;border-left:1px solid ${QUIET}`, 'width="23%"')}${
      cell(signed(i.gain), 'padding:8px 0 8px 8px;font-size:14px;line-height:18px;text-align:right;white-space:nowrap', 'width="23%" align="right"')}</tr>`));
  };
  const quiet = (t) => `<span style="color:${QUIET}">${t}</span>`;

  const profit = equity - START_VALUE;
  const moved = Math.abs(profit) < 0.5 ? 'unchanged' : `${profit < 0 ? 'down' : 'up'} ${dollars(profit)}`;
  const did = [done(sells).length && `sold ${plural(done(sells).length, 'stock')}`, done(buys).length && `bought ${plural(done(buys).length, 'stock')}`].filter(Boolean).join(' and ');
  const title = notStarted ? 'Trading has not started yet.' : `${did ? `We ${did}` : 'No trades'}. The portfolio is ${moved}${did ? '' : ' since the start'}.`;
  const tonight = [...overdue, ...dueToday];
  const tonightNames = [...new Set(tonight.map((l) => l.symbol))].map(nm);
  const invested = positions.reduce((n, p) => n + Number(p.market_value), 0);
  const glance = [
    ['Portfolio value', `<b>${money(equity)}</b>`],
    ['Since the start', `${signed(profit)}${Math.abs(profit) < 0.005 ? '' : ` (${profit < 0 ? '−' : '+'}${Math.abs((profit / START_VALUE) * 100).toFixed(2)}%)`}`],
    ['Cash', `${money(cash)} (${equity > 0 ? Math.round((cash / equity) * 100) : 100}% of the portfolio)`],
    ['Stocks held', positions.length ? `${positions.length}, worth ${money(invested)}` : 'None'],
    ['Finished trades', `${finishedTrades(decisions).length} of ${TARGET_TRADES}`],
    ['Tonight', stopped ? `<b style="color:${RED}">Stop switch is on, no trading</b>` : tonightNames.length ? `Due to sell ${tonightNames.length > 3 ? plural(tonightNames.length, 'stock') : tonightNames.join(', ')}` : 'Nothing due to be sold'],
  ];

  const sold = sells.map((d) => {
    const r = results.get(d);
    const part = d.fill?.qty > 0 && d.fill.qty < d.order.qty ? ` ${quiet(`Only ${d.fill.qty} of ${d.order.qty} shares sold so far.`)}` : '';
    if (!r) return `<b>${nm(d.symbol)}</b><br>${esc(orderStatus(d))}`;
    const why = r.buys[0];
    const sale = r.gain == null ? `Sold ${d.fill.qty}${d.fill.avg_price ? ` at ${money(d.fill.avg_price)}` : ''}. The result cannot be worked out from the records.` : `Bought ${d.fill.qty} at ${money(r.paid)}, sold at ${money(d.fill.avg_price)} (${r.gain < 0 ? '−' : '+'}${Math.abs(r.share * 100).toFixed(1)}%).`;
    return `<b>${nm(d.symbol)}</b><br>${sale}${part}${why ? `<br>${quiet(`Bought because: ${esc(split(why.reason).news || split(why.reason).rule)}`)}${sourceLink(why.event_url)}` : ''}`;
  });
  const known = [...results.values()].filter((r) => r.gain != null);
  const soldNow = done(sells).map((d) => ({ label: nm(d.symbol), gain: results.get(d)?.gain })).filter((x) => x.gain != null);
  const total = known.length ? `All sales since the start: ${signed(known.reduce((n, r) => n + r.gain, 0))}` : '';

  const bought = buys.map((d) => {
    const { rule, news } = split(d.reason);
    const size = d.fill?.qty > 0 ? `${d.fill.qty === d.order.qty ? d.fill.qty : `${d.fill.qty} of ${d.order.qty}`} ${d.order.qty === 1 ? 'share' : 'shares'}${d.fill.avg_price ? ` at ${money(d.fill.avg_price)}` : ''}` : esc(orderStatus(d));
    return `<b>${nm(d.symbol)}</b> &nbsp;${quiet(size)}<br>${esc(news || rule)}${sourceLink(d.event_url)}`;
  });

  const fresh = new Set(buys.map((d) => d.symbol));
  const older = positions.filter((p) => !fresh.has(p.symbol)).map((p) => {
    const dates = openLots(decisions, p.symbol).map((l) => isoDay(addTradingDays(l.entry, rules.exit_trading_days)));
    return `<b>${nm(p.symbol)}</b><br>${quiet(`${plural(Number(p.qty), 'share')} from an earlier day. ${dates.length ? `Sell date: ${[...new Set(dates)].join(', ')}` : 'Not matched to a buy in the log'}.`)}`;
  });

  const groups = new Map();
  for (const d of passed) {
    const rule = split(d.reason).rule.replace(/\s*\((?:kind|surprise)[^)]*\)/, '');
    const key = PLAIN.find(([re]) => re.test(rule))?.[0].source ?? rule;
    const g = groups.get(key) ?? { n: 0, rule, symbols: new Set() };
    g.n += 1;
    if (d.symbol) g.symbols.add(d.symbol);
    groups.set(key, g);
  }
  const not = [...groups].sort(([, a], [, b]) => (b.symbols.size > 0) - (a.symbols.size > 0)).map(([, g]) => {
    const { rule } = g;
    const plain = PLAIN.find(([re]) => re.test(rule))?.[1](g.n);
    const text = plain ? `<b>${plain[0]}</b> ${plain[1]}` : `<b>${esc(rule)}</b>${g.n > 1 ? ` (${g.n} times)` : ''}`;
    return `${text}${g.symbols.size ? `<br>${quiet([...g.symbols].map(nm).join(', '))}` : ''}`;
  });
  if (not.length) not.push(`<a href="${DASHBOARD_URL}?view=karthik" style="color:#1a56c4">See every decision with its reason and news link</a>`);

  const changes = ruleChanges.map((c) => {
    const top = positions.map((p) => ({ s: p.symbol, x: equity > 0 ? Number(p.market_value) / equity : 0 })).sort((a, b) => b.x - a.x)[0];
    const effect = c.applied && c.key === 'cap_pct' ? ` Largest position now: ${top ? `${nm(top.s)} at ${(top.x * 100).toFixed(1)}%` : 'none held'}.` : '';
    return `<b>${esc(c.parameter)}${c.old_value && c.new_value ? `: ${esc(c.old_value)} to ${esc(c.new_value)}` : ''}</b><br>${esc(changeResult(c))}${effect}`;
  });

  const problems = checks.filter((c) => c.startsWith('- PROBLEM')).map((c) => esc(c.replace(/^- PROBLEM: (.)/, (_, x) => x.toUpperCase())));
  if (mailError) problems.push(`The inbox could not be read before this report, so recent requests may be missing. ${esc(mailError)}`);
  if (finalError) problems.push(`The final value could not be worked out. The next report will try again. ${esc(finalError)}`);
  const rulesNow = [
    problems.length ? null : `<b style="color:${GREEN}">✓</b> All rule checks passed.`,
    ruleChanges.length ? null : 'No rule changes by email.',
    closeLine(rules) ? `${esc(closeLine(rules))}.` : null,
    unconfirmed.length ? `${plural(unconfirmed.length, 'news link')} could not be checked automatically, because the ${unconfirmed.length === 1 ? 'site blocks' : 'sites block'} it.` : null,
  ].filter(Boolean);

  const gap = '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td height="22" style="height:22px;font-size:1px;line-height:22px">&nbsp;</td></tr></table>';
  const body = [
    table([`<tr>${cell(title, 'padding:24px 0 4px;font-size:22px;line-height:29px;font-weight:bold')}</tr>`]),
    problems.length ? `${gap}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse">${[`<b style="color:${RED}">Needs attention</b>`, ...problems].map((x) => `<tr>${cell(x, `padding:8px 14px;border-left:4px solid ${RED};background:#fdf0f1`, 'bgcolor="#fdf0f1"')}</tr>`).join('')}</table>` : '',
    block('At a glance', table(glance.map(pair))),
    final ? section('Final value of the pilot', finalLines(final, (s) => names[s] ?? s).map((l) => esc(l.slice(2)))) : '',
    section('Rule changes by email', changes),
    block('How each sale did', soldNow.length ? chart(soldNow) : '', total),
    section('What we sold', sold),
    block('How the stocks we hold are doing', positions.length ? chart(positions.map((p) => ({ label: nm(p.symbol), gain: Number(p.unrealized_pl) }))) : '', 'Gain or loss since we bought them'),
    section('What we bought, and why', bought),
    section('Still held from before', older),
    section('For a person to review', flags.map((d) => { const { rule: why, news } = split(d.reason); return `${d.symbol ? `<b>${nm(d.symbol)}</b><br>` : ''}${esc(news ? `${news} ${why}` : why)}${sourceLink(d.event_url)}`; })),
    section('What we did not buy, and why', not),
    section('Rules', rulesNow),
    gap,
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${INK}" style="background:${INK};border-radius:6px;padding:11px 18px"><a href="${DASHBOARD_URL}" style="${FONT};font-size:14px;line-height:18px;font-weight:bold;color:#ffffff;text-decoration:none">Open the dashboard</a></td></tr></table>`,
    table([`<tr>${cell('Practice money only. Running cost: $0.00.', `padding:18px 0 28px;font-size:12px;line-height:18px;color:${QUIET}`)}</tr>`]),
  ].join('\n');
  const masthead = `<tr><td bgcolor="${INK}" style="background:${INK};padding:16px 20px">${table([`<tr>${cell('<b>Anchorline Capital</b>', 'color:#ffffff;font-size:16px;line-height:20px')}${cell(`Daily report, ${esc(day(now))}`, 'color:#d5d8de;font-size:13px;line-height:20px;text-align:right', 'align="right"')}</tr>`])}</td></tr>`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Anchorline daily report</title></head><body style="margin:0;padding:0;background:#ffffff"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" align="center" style="max-width:640px;border-collapse:collapse;text-align:left">${masthead}<tr><td style="padding:0 20px">${body}</td></tr></table></td></tr></table></body></html>`;
}
