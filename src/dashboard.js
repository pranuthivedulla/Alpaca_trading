// Dashboard pages as plain HTML. Pure: data in, page out. Everything is readable without JavaScript.
import { addTradingDays, openLots } from './rules.js';
import { START_VALUE, TARGET_TRADES, aiCallsByDay, changeResult, day, describeRules, money, orderStatus, pct, stamp } from './report.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const link = (url) => (/^https?:\/\//i.test(url ?? '') ? `<a href="${esc(url)}" rel="noopener noreferrer">Read the news</a>` : 'None');
const change = (n) => (n === 0 ? 'No change' : `${n > 0 ? '▲ Up' : '▼ Down'} ${money(Math.abs(n))}`);
const short = (d) => day(d).replace(/ \d{4}$/, '');
// A heading that starts with # is a number column.
const table = (heads, rows, empty) => (rows.length
  ? `<div class="scroll"><table><thead><tr>${heads.map((h) => `<th${h.startsWith('#') ? ' class="n"' : ''}>${esc(h.replace(/^#/, ''))}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td${heads[i].startsWith('#') ? ' class="n"' : ''}>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
  : `<p class="quiet">${empty}</p>`);
const tile = (label, value, note = '') => `<div class="tile"><div class="label">${label}</div><div class="value">${value}</div><div class="note">${note}</div></div>`;
const section = (title, body, note = '') => `<section><h2>${title}</h2>${note ? `<p class="quiet">${note}</p>` : ''}${body}</section>`;

function ticks(lo, hi) {
  const raw = (hi - lo) / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  const out = [];
  for (let v = Math.floor(lo / step) * step; v < hi + step; v += step) out.push(Math.round(v * 100) / 100);
  return out;
}

// One line: value after each cycle. Points are evenly spaced because the market is shut most of the day.
function chart(history, scale, startLabel) {
  if (history.length < 2) return '<p class="quiet">The progress chart appears after two trading cycles.</p>';
  const every = Math.ceil(history.length / 300);
  const pts = history.filter((_, i) => i % every === 0 || i === history.length - 1).map((h) => ({ at: h.at, v: h.equity * scale }));
  const start = START_VALUE * scale;
  const values = [...pts.map((p) => p.v), start];
  const spread = Math.max(Math.max(...values) - Math.min(...values), start * 0.005);
  const ys = ticks(Math.min(...values) - spread * 0.1, Math.max(...values) + spread * 0.1);
  const [W, H, L, R, T, B] = [800, 260, 108, 20, 16, 30];
  const x = (i) => L + (i / (pts.length - 1)) * (W - L - R);
  const y = (v) => T + (1 - (v - ys[0]) / (ys.at(-1) - ys[0])) * (H - T - B);
  const firstOfDay = pts.map((p, i) => ({ i, d: p.at.slice(0, 10) })).filter((p, i, a) => i === 0 || a[i - 1].d !== p.d);
  const gap = Math.ceil(firstOfDay.length / 6);
  const whole = (v) => `$${v.toLocaleString('en-US', { maximumFractionDigits: ys[1] - ys[0] < 1 ? 2 : 0 })}`;
  const last = pts.at(-1);
  const points = JSON.stringify(pts.map((p, i) => [+(x(i) / W).toFixed(4), money(p.v), stamp(p.at)]));
  const daily = [...new Map(pts.map((p) => [p.at.slice(0, 10), p])).values()];
  return `<figure><div class="plot"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Value after each trading cycle, now ${money(last.v)}" data-points="${esc(points)}">
${ys.map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${whole(v)}</text>`).join('')}
${firstOfDay.filter((_, n) => n % gap === 0).map((p) => `<text x="${x(p.i)}" y="${H - 8}" text-anchor="${p.i === 0 ? 'start' : x(p.i) > W - 60 ? 'end' : 'middle'}">${short(pts[p.i].at)}</text>`).join('')}
<line x1="${L}" x2="${W - R}" y1="${y(start)}" y2="${y(start)}" class="ref"/>
<polyline points="${pts.map((p, i) => `${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ')}" class="line"/>
<circle cx="${x(pts.length - 1)}" cy="${y(last.v)}" r="4" class="dot"/></svg><div class="cross" hidden></div><div class="tip" hidden><strong></strong><span></span></div></div>
<figcaption><span><i class="key"></i>Value after each trading cycle</span><span><i class="key ref2"></i>${startLabel}: ${money(start)}</span></figcaption></figure>
<details><summary>Show the last value for each day</summary>${table(['Day', '#Value'], daily.map((p) => [short(p.at), money(p.v)]), '')}</details>`;
}

const SCRIPT = `document.querySelectorAll('.plot').forEach(function(p){var s=p.querySelector('svg'),d=JSON.parse(s.dataset.points),c=p.querySelector('.cross'),t=p.querySelector('.tip');
p.addEventListener('pointermove',function(e){var r=s.getBoundingClientRect(),f=(e.clientX-r.left)/r.width,b=d[0];d.forEach(function(q){if(Math.abs(q[0]-f)<Math.abs(b[0]-f))b=q});
c.hidden=t.hidden=false;c.style.left=b[0]*100+'%';t.style.left=Math.min(Math.max(b[0]*r.width,80),r.width-80)+'px';t.querySelector('strong').textContent=b[1];t.querySelector('span').textContent=b[2]});
p.addEventListener('pointerleave',function(){c.hidden=t.hidden=true})});`;

const CSS = `:root{color-scheme:light;--bg:#f6f6f4;--card:#fff;--ink:#191919;--soft:#5c5c5c;--rule:#e4e4e0;--series:#257de0;--link:#1b64be;--bad:#b3261e}
@media(prefers-color-scheme:dark){:root{color-scheme:dark;--bg:#111;--card:#191919;--ink:#efefef;--soft:#a3a3a3;--rule:#333;--series:#338ced;--link:#6aabf1;--bad:#ff8a80}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,sans-serif}main,header,footer{max-width:1080px;margin:auto;padding:0 16px}
header{padding-top:20px}.brand{font-weight:600}nav{display:flex;flex-wrap:wrap;gap:4px;margin:12px 0}nav a{padding:8px 14px;border-radius:8px;border:1px solid transparent;color:var(--soft);text-decoration:none}nav a[aria-current]{background:var(--card);color:var(--ink);font-weight:600;border-color:var(--rule)}
h1{font-size:26px;margin:16px 0 4px;text-wrap:balance}h2{font-size:18px;margin:0 0 8px}section{background:var(--card);border:1px solid var(--rule);border-radius:12px;padding:18px;margin:16px 0}section p:last-child{margin-bottom:0}
.quiet,.note,footer{color:var(--soft);font-size:14px}.quiet{margin:0 0 10px}.banner{border:1px solid var(--bad);color:var(--bad);border-radius:8px;padding:10px 14px;margin:12px 0;font-weight:600}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin:16px 0}.tile{background:var(--card);border:1px solid var(--rule);border-radius:12px;padding:14px 16px}.label{color:var(--soft);font-size:14px}.value{font-size:24px;font-weight:600}.hero{font-size:48px;font-weight:600;line-height:1.15}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:14px}th{color:var(--soft);font-weight:500}td,th{text-align:left;vertical-align:top;padding:8px 14px 8px 0;border-bottom:1px solid var(--rule)}.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
a{color:var(--link)}ul{margin:0;padding-left:20px}details{margin-top:10px}summary{cursor:pointer;color:var(--soft);font-size:14px}figure{margin:0}.plot{position:relative}svg{display:block;width:100%;height:auto;font-size:12px}svg text{fill:var(--soft)}.grid{stroke:var(--rule)}.ref{stroke:var(--soft);stroke-width:1.5;stroke-dasharray:6 4}.line{fill:none;stroke:var(--series);stroke-width:2;stroke-linejoin:round;stroke-linecap:round}.dot{fill:var(--series);stroke:var(--card);stroke-width:2}
figcaption{display:flex;flex-wrap:wrap;gap:4px 18px;color:var(--soft);font-size:14px}.key{display:inline-block;width:18px;vertical-align:middle;margin-right:6px;border-top:2px solid var(--series)}.ref2{border-top:2px dashed var(--soft)}.cross{position:absolute;top:0;bottom:10%;border-left:1px solid var(--soft);pointer-events:none}.tip{position:absolute;top:0;transform:translateX(-50%);background:var(--card);border:1px solid var(--rule);border-radius:8px;padding:6px 10px;font-size:13px;pointer-events:none;white-space:nowrap}.tip[hidden],.cross[hidden]{display:none}.tip span{display:block;color:var(--soft)}
@media(max-width:560px){svg{font-size:22px}.hero{font-size:38px}td,th{min-width:84px}}`;

const VIEWS = { karthik: 'Karthik: full picture', family: 'Family', anand: 'Mr Anand: summary' };

function page(view, title, intro, body, { portfolio, status }) {
  const stop = status?.stopped ? `<div class="banner">■ Trading is stopped (since ${stamp(status.since)}).</div>` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} | Anchorline pilot</title><style>${CSS}</style></head><body>
<header><div class="brand">Anchorline Capital: US news trading pilot</div><nav>${Object.entries(VIEWS).map(([k, v]) => `<a href="?view=${k}"${k === view ? ' aria-current="page"' : ''}>${v}</a>`).join('')}</nav></header>
<main><h1>${esc(title)}</h1><p class="quiet">${intro}${portfolio ? ` Updated ${stamp(portfolio.at)}.` : ''}</p>${stop}${body}</main>
<footer><p>Practice money in a paper-trading account. Not investment advice. Times are Indian Standard Time.</p></footer><script>${SCRIPT}</script></body></html>`;
}

const waiting = '<section><p>No account figures yet. They appear after the first trading cycle.</p></section>';
const sales = (log) => log.filter((d) => d.action === 'SELL' && d.fill?.qty > 0);
const exitDates = ({ log, rules }, symbol) => openLots(log, symbol).map((l) => short(addTradingDays(l.entry, rules.exit_trading_days))).join(', ') || 'Not in the log';
const finished = (log) => tile('Finished trades', `${sales(log).length} of ${TARGET_TRADES}`, 'Each filled sale counts once. This definition is not agreed yet.');
const stopTile = (status) => tile('Stop switch', !status ? 'Not known yet' : status.stopped ? '■ Stopped' : '✓ Trading allowed', status ? `Since ${stamp(status.since)}` : 'Shown after the first cycle');

function karthik(data) {
  const { log, portfolio: p, rules, status, news, sources, changes, families } = data;
  const recent = [...log].reverse();
  const trades = recent.filter((d) => d.action === 'BUY' || d.action === 'SELL');
  const others = recent.filter((d) => d.action === 'NO_TRADE' || d.action === 'FLAG')
    .map((d) => [esc(d.recorded_at ? stamp(d.recorded_at) : day(d.at)), d.action === 'FLAG' ? 'For review' : 'No trade', esc(d.symbol ?? 'All'), esc(d.reason), link(d.event_url)]);
  const otherHeads = ['Time', 'Decision', 'Stock', 'Why', 'News'];
  const calls = Object.entries(aiCallsByDay(news, changes)).sort().reverse();
  const body = [
    `<div class="tiles">${p ? tile('Portfolio value', money(p.equity), `${change(p.equity - START_VALUE)} since the start`) + tile('Cash', money(p.cash), `${pct(p.cash / p.equity)} of the portfolio`) : ''}${finished(log)}${stopTile(status)}</div>`,
    p ? section('Progress', chart(p.history, 1, 'Starting value')) : waiting,
    section('Every trade', table(['Date', 'Action', 'Stock', 'Result', 'Why', 'News', 'Rules'], trades.map((d) => [esc(short(d.at)), d.action === 'BUY' ? 'Buy' : 'Sell', esc(d.symbol), esc(orderStatus(d)), esc(d.reason), link(d.event_url), esc(d.rule_version)]), 'No trades yet.')),
    section('Holdings', table(['Stock', '#Shares', '#Value', '#Share of portfolio', '#Gain or loss', 'Sell date'], (p?.positions ?? []).map((h) => [esc(h.symbol), h.qty, money(h.value), pct(h.value / p.equity), change(h.gain), esc(exitDates(data, h.symbol))]), 'No shares held.')),
    section('Decisions not to trade', table(otherHeads, others.slice(0, 10), 'None recorded yet.') + (others.length > 10 ? `<details><summary>Show earlier decisions (${others.length - 10})</summary>${table(otherHeads, others.slice(10), '')}</details>` : '')),
    section('Daily running cost', table(['Day', '#AI calls', '#AI cost', '#Hosting cost', '#Total'], calls.map(([d, n]) => [esc(short(d)), n, '$0.00', '$0.00', '$0.00']), 'No running days yet.'), 'The AI and hosting are on free plans.'),
    section('Rules in force', `<ul>${describeRules(rules).map((r) => `<li>${esc(r)}</li>`).join('')}<li>Locked: cash never runs out, every decision has a written reason, and every buy has a news link</li></ul>`, `Version ${esc(rules.version)}`),
    section('Rule changes by email', table(['Received', 'Rule', 'Change', 'Result'], [...changes].reverse().map((c) => [esc(stamp(c.received_at)), esc(c.parameter), c.old_value && c.new_value ? `${esc(c.old_value)} to ${esc(c.new_value)}` : '', esc(changeResult(c))]), 'None received.')),
    section('News sources', `<details><summary>Show all ${sources.length} sources</summary>${table(['Stock', 'Type', 'Status', 'Address'], sources.map((s) => [esc(s.symbol), s.type === 'edgar' ? 'SEC filings' : 'Company news', s.status === 'approved' ? 'Approved' : s.status === 'proposed' ? 'Waiting for approval' : 'Rejected', `<a href="${esc(s.url)}" rel="noopener noreferrer">Open</a>`]), 'None.')}</details>`),
    section('Client families', table(['Family', 'Business', '#Share', '#Value'], families.families.map((f) => [esc(f.name), esc(f.business), pct(f.share), p ? money(p.equity * f.share) : 'Not yet']), ''), esc(families.note)),
  ].join('');
  return page('karthik', 'Full picture', 'Every trade, its reason, and what the system costs to run.', body, data);
}

function family(data) {
  const { log, portfolio: p, families } = data;
  const f = families.families.find((x) => x.name === families.shown);
  const start = START_VALUE * f.share;
  const trades = [...log].reverse().filter((d) => (d.action === 'BUY' || d.action === 'SELL') && d.fill?.qty > 0).slice(0, 10);
  const body = p ? [
    section('Your share today', `<div class="hero">${money(p.equity * f.share)}</div><p class="note">${change((p.equity - START_VALUE) * f.share)} from ${money(start)} at the start (${pct(Math.abs(p.equity / START_VALUE - 1))}).</p>${chart(p.history, f.share, 'Your starting amount')}`, `Your family holds ${pct(f.share)} of the pilot portfolio.`),
    section('Where your share is invested', table(['Holding', '#Your part', '#Share of portfolio'], [...p.positions.map((h) => [esc(h.symbol), money(h.value * f.share), pct(h.value / p.equity)]), ['Cash', money(p.cash * f.share), pct(p.cash / p.equity)]], '')),
    section('Latest trades', table(['Date', 'What happened', 'Why', 'News'], trades.map((d) => [esc(short(d.at)), `${d.action === 'BUY' ? 'Bought' : 'Sold'} ${esc(d.symbol)}`, esc(d.reason.split(' News: ')[1] ?? d.reason), link(d.event_url)]), 'No trades yet. The system trades only on strong news.')),
  ].join('') : waiting;
  return page('family', `The ${f.name} family`, `${esc(f.business)}. A fictional family, shown as an example for the 14 client families.`, body, data);
}

function anand(data) {
  const { log, portfolio: p, status } = data;
  const body = [
    p ? section('Portfolio value', `<div class="hero">${money(p.equity)}</div><p class="note">${change(p.equity - START_VALUE)} since the start (${pct(Math.abs(p.equity / START_VALUE - 1))}).</p>${chart(p.history, 1, 'Starting value')}`) : waiting,
    `<div class="tiles">${p ? tile('Cash', money(p.cash), `${pct(p.cash / p.equity)} of the portfolio`) + tile('Stocks held', p.positions.length, `Worth ${money(p.positions.reduce((n, h) => n + h.value, 0))}`) : ''}${finished(log)}${stopTile(status)}</div>`,
    section('What we hold', table(['Stock', '#Value', '#Share of portfolio', '#Gain or loss'], (p?.positions ?? []).map((h) => [esc(h.symbol), money(h.value), pct(h.value / p.equity), change(h.gain)]), 'No shares held.')),
  ].join('');
  return page('anand', 'Portfolio summary', 'How the pilot is doing overall.', body, data);
}

export const render = (view, data) => (view === 'family' ? family : view === 'anand' ? anand : karthik)(data);
