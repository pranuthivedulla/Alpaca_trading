// Dashboard pages as plain HTML. Pure: data in, page out. Everything is readable without JavaScript.
import { addTradingDays, openLots } from './rules.js';
import { START_VALUE, TARGET_TRADES, finishedTrades, aiCallsByDay, changeResult, closeLine, day, describeRules, isoDay, money, orderStatus, pct, stamp } from './report.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const link = (url, text = 'Read the news') => (/^https?:\/\//i.test(url ?? '') ? `<a href="${esc(url)}" rel="noopener noreferrer">${text}</a>` : '<span class="quiet">None</span>');
const short = (d) => day(d).replace(/ \d{4}$/, '');
const chip = (text, kind = '') => `<span class="chip ${kind}">${esc(text)}</span>`;
const side = (action) => chip(action === 'BUY' ? 'Buy' : 'Sell', action === 'BUY' ? 'buy' : 'sell');

// A change always shows its sign, so the colour is never the only clue.
function change(n, base) {
  const sign = n > 0 ? '+' : n < 0 ? '−' : '';
  const share = base > 0 ? ` (${sign}${Math.abs((n / base) * 100).toFixed(2)}%)` : '';
  return `<span class="${n > 0 ? 'up' : n < 0 ? 'down' : 'quiet'}">${sign}${money(Math.abs(n))}${share}</span>`;
}

// Round badge with the first letters of the ticker. The colour only tells badges apart; it has no meaning.
const BADGES = ['#1e53e5', '#0b7a75', '#7e3ff2', '#b3261e', '#1f2a5c', '#8a5a00', '#0f6e9c', '#a3276b'];
const badge = (s) => `<span class="badge" style="background:${BADGES[[...s].reduce((n, c) => n + c.charCodeAt(0), 0) % BADGES.length]}" aria-hidden="true">${esc(s.slice(0, 2))}</span>`;
const stock = (names, s) => `<span class="stock">${badge(s)}<span><span class="name">${esc(names[s] ?? s)}</span>${chip(s)}</span></span>`;

// A heading that starts with # is a number column.
const table = (heads, rows, empty) => (rows.length
  ? `<div class="scroll"><table><thead><tr>${heads.map((h) => `<th${h.startsWith('#') ? ' class="n"' : ''}>${esc(h.replace(/^#/, ''))}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td${heads[i].startsWith('#') ? ' class="n"' : ''}>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
  : `<p class="quiet empty">${empty}</p>`);
const tile = (label, value, note = '') => `<div class="card tile"><div class="quiet">${label}</div><div class="value">${value}</div><div class="quiet">${note}</div></div>`;
const section = (title, body, note = '') => `<section><h2>${title}</h2>${note ? `<p class="quiet">${note}</p>` : ''}<div class="card">${body}</div></section>`;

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
  if (history.length < 2) return '<p class="quiet empty">The progress chart appears after two trading cycles.</p>';
  const every = Math.ceil(history.length / 300);
  const pts = history.filter((_, i) => i % every === 0 || i === history.length - 1).map((h) => ({ at: h.at, v: h.equity * scale }));
  const start = START_VALUE * scale;
  const values = [...pts.map((p) => p.v), start];
  const spread = Math.max(Math.max(...values) - Math.min(...values), start * 0.005);
  const ys = ticks(Math.min(...values) - spread * 0.1, Math.max(...values) + spread * 0.1);
  const [W, H, L, R, T, B] = [800, 360, 0, 110, 16, 34];
  const x = (i) => L + (i / (pts.length - 1)) * (W - L - R);
  const y = (v) => T + (1 - (v - ys[0]) / (ys.at(-1) - ys[0])) * (H - T - B);
  const firstOfDay = pts.map((p, i) => ({ i, d: p.at.slice(0, 10) })).filter((p, i, a) => i === 0 || a[i - 1].d !== p.d);
  const gap = Math.ceil(firstOfDay.length / 5);
  const whole = (v) => `$${v.toLocaleString('en-US', { maximumFractionDigits: ys[1] - ys[0] < 1 ? 2 : 0 })}`;
  const last = pts.at(-1);
  const trend = last.v < start ? 'down' : 'up';
  const line = pts.map((p, i) => `${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
  const points = JSON.stringify(pts.map((p, i) => [+(x(i) / W).toFixed(4), money(p.v), stamp(p.at)]));
  const daily = [...new Map(pts.map((p) => [p.at.slice(0, 10), p])).values()];
  return `<figure class="${trend}line"><div class="plot"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Value after each trading cycle, now ${money(last.v)}" data-points="${esc(points)}">
<defs><linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="s0"/><stop offset="1" class="s1"/></linearGradient></defs>
<polygon points="${x(0)},${H - B} ${line} ${x(pts.length - 1)},${H - B}" fill="url(#fade)"/>
${ys.map((v) => `<text x="${W - R + 14}" y="${y(v) + 4}">${whole(v)}</text>`).join('')}
${firstOfDay.filter((_, n) => n % gap === 0).map((p) => `<text x="${p.i === 0 ? 20 : x(p.i)}" y="${H - 8}" text-anchor="${p.i === 0 ? 'start' : x(p.i) > W - R - 50 ? 'end' : 'middle'}">${short(pts[p.i].at)}</text>`).join('')}
<line x1="0" x2="${W - R}" y1="${y(start)}" y2="${y(start)}" class="ref"/>
<polyline points="${line}" class="line"/><circle cx="${x(pts.length - 1)}" cy="${y(last.v)}" r="4.5" class="dot"/></svg><div class="cross" hidden></div><div class="tip" hidden><strong></strong><span></span></div></div>
<figcaption><span><i class="key"></i>Value after each trading cycle</span><span><i class="key ref2"></i>${startLabel}: ${money(start)}</span></figcaption></figure>
<details class="pad"><summary>Show the last value for each day</summary>${table(['Day', '#Value'], daily.map((p) => [short(p.at), money(p.v)]), '')}</details>`;
}

// The top of each view: value and chart on the left, what is held on the right.
function summary({ mark, name, tag, value, gain, base, body, side: list }) {
  return `<div class="summary"><div class="card chart"><div class="lead"><span class="badge big" aria-hidden="true">${esc(mark)}</span><div><div><strong>${esc(name)}</strong> ${chip(tag)}</div><div class="hero">${value}</div>${gain === null ? '' : `<div class="gain">${change(gain, base)} since the start</div>`}</div></div>${body}</div><div class="card list">${list}</div></div>`;
}

const rows = (title, items, empty) => `<h2>${title}</h2>${items.length ? `<ul class="rows">${items.map(([left, a, b]) => `<li>${left}<span class="nums"><span>${a}</span><span>${b}</span></span></li>`).join('')}</ul>` : `<p class="quiet empty">${empty}</p>`}`;

const SCRIPT = `document.querySelectorAll('.plot').forEach(function(p){var s=p.querySelector('svg'),d=JSON.parse(s.dataset.points),c=p.querySelector('.cross'),t=p.querySelector('.tip');
p.addEventListener('pointermove',function(e){var r=s.getBoundingClientRect(),f=(e.clientX-r.left)/r.width,b=d[0];d.forEach(function(q){if(Math.abs(q[0]-f)<Math.abs(b[0]-f))b=q});
c.hidden=t.hidden=false;c.style.left=b[0]*100+'%';t.style.left=Math.min(Math.max(b[0]*r.width,86),r.width-86)+'px';t.querySelector('strong').textContent=b[1];t.querySelector('span').textContent=b[2]});
p.addEventListener('pointerleave',function(){c.hidden=t.hidden=true})});`;

const CSS = `:root{color-scheme:light;--sheet:#fff;--card:#fff;--ink:#0f0f0f;--soft:#5d606b;--rule:#e8e8ea;--chip:#f0f0f1;--up:#067a63;--down:#c9202e;--link:#1e53e5;--warn:#fff4e0;--warnink:#6b4300}
@media(prefers-color-scheme:dark){:root{color-scheme:dark;--sheet:#0f0f0f;--card:#161616;--ink:#ededed;--soft:#a0a3ad;--rule:#2c2c2e;--chip:#2a2a2d;--up:#2cb59c;--down:#ff6b73;--link:#7aa2ff;--warn:#33270f;--warnink:#ffd48a}}
*{box-sizing:border-box}body{margin:0;background:#000;color:var(--ink);font:16px/1.5 -apple-system,BlinkMacSystemFont,"Trebuchet MS",Roboto,Ubuntu,sans-serif}.wrap{max-width:1240px;margin:auto;padding:0 24px}
header .wrap{display:flex;flex-wrap:wrap;align-items:center;gap:8px 32px;padding-top:14px;padding-bottom:14px;color:#fff}.brand{display:flex;align-items:center;gap:10px;font-size:20px;font-weight:700}.brand i{width:26px;height:26px;border-radius:6px 6px 6px 0;background:#fff;color:#000;font:700 16px/26px inherit;font-style:normal;text-align:center}
nav{display:flex;flex-wrap:wrap;gap:4px}nav a{padding:8px 14px;border-radius:20px;color:#d6d6d6;text-decoration:none}nav a:hover{background:#262626}nav a[aria-current]{background:#333;color:#fff;font-weight:600}:focus-visible{outline:2px solid var(--link);outline-offset:2px}
main{background:var(--sheet);border-radius:32px 32px 0 0;padding:36px 0 8px}footer{background:var(--sheet);padding:8px 0 32px}h1{font-size:32px;line-height:1.2;margin:0 0 4px;text-wrap:balance}h2{font-size:24px;line-height:1.25;margin:0 0 6px}section{margin:36px 0}section>.card{margin-top:12px;padding:6px 20px}p{margin:0 0 10px}
.quiet,footer{color:var(--soft);font-size:14px}.empty{padding:14px 0;margin:0}.up{color:var(--up)}.down{color:var(--down)}a{color:var(--link)}
.banner{background:var(--warn);color:var(--warnink);border-radius:12px;padding:12px 16px;margin:16px 0 0;font-weight:600}
.card{background:var(--card);border:1px solid var(--rule);border-radius:16px;min-width:0}.summary{display:grid;grid-template-columns:minmax(0,2fr) minmax(280px,1fr);gap:20px;margin:20px 0}.chart{overflow:hidden}.lead{display:flex;gap:14px;padding:18px 20px 6px}.list{padding:18px 20px}.list h2{font-size:18px}
.hero{font-size:36px;font-weight:700;line-height:1.2}.gain{font-weight:600}.value{font-size:24px;font-weight:700}.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:20px}.tile{padding:16px 20px}
.badge{flex:none;display:inline-grid;place-items:center;width:36px;height:36px;border-radius:50%;color:#fff;font-size:13px;font-weight:700}.big{width:56px;height:56px;font-size:20px;background:#1f2a5c}.chip{display:inline-block;background:var(--chip);border-radius:6px;padding:1px 8px;font-size:12px;font-weight:700;white-space:nowrap}.buy{color:var(--up)}.sell{color:var(--down)}
.stock{display:flex;align-items:center;gap:10px}.stock>span:last-child{display:flex;flex-direction:column;align-items:flex-start;gap:2px}.name{line-height:1.25}td .name{white-space:nowrap}.rows{list-style:none;margin:0;padding:0}.rows li{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 0;border-bottom:1px solid var(--rule)}.rows li:last-child{border:0}.nums{display:flex;flex-direction:column;text-align:right;font-variant-numeric:tabular-nums;font-size:15px}.nums span:last-child{font-size:14px}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:14px}th{color:var(--soft);font-weight:400}td,th{text-align:left;vertical-align:top;padding:12px 16px 12px 0;border-bottom:1px solid var(--rule)}tbody tr:last-child td{border:0}td .quiet{display:block}.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}td.why{min-width:300px}.d{white-space:nowrap}
.plain{margin:0;padding:10px 0 10px 18px}.pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,440px),1fr));gap:0 20px}.pair section{min-width:0}details{padding:8px 0}.pad{padding:0 20px 14px}summary{cursor:pointer;color:var(--link);font-size:14px;font-weight:600}
figure{margin:0}.plot{position:relative}svg{display:block;width:100%;height:auto;font-size:13px}svg text{fill:var(--ink)}.upline{--line:var(--up)}.downline{--line:var(--down)}.s0{stop-color:var(--line);stop-opacity:.28}.s1{stop-color:var(--line);stop-opacity:0}.ref{stroke:var(--soft);stroke-width:1.5;stroke-dasharray:6 4}.line{fill:none;stroke:var(--line);stroke-width:2;stroke-linejoin:round;stroke-linecap:round}.dot{fill:var(--line);stroke:var(--card);stroke-width:2}
figcaption{display:flex;flex-wrap:wrap;gap:4px 18px;color:var(--soft);font-size:14px;padding:8px 20px}.key{display:inline-block;width:18px;vertical-align:middle;margin-right:6px;border-top:2px solid var(--line)}.ref2{border-top:2px dashed var(--soft)}.cross{position:absolute;top:0;bottom:9%;border-left:1px dashed var(--soft);pointer-events:none}.tip{position:absolute;top:0;transform:translateX(-50%);background:var(--card);border:1px solid var(--rule);border-radius:10px;box-shadow:0 2px 10px #0002;padding:6px 12px;font-size:13px;pointer-events:none;white-space:nowrap}.tip[hidden],.cross[hidden]{display:none}.tip span{display:block;color:var(--soft)}
@media(max-width:860px){.summary{grid-template-columns:minmax(0,1fr)}}@media(max-width:560px){.wrap{padding-left:16px;padding-right:16px}main{border-radius:24px 24px 0 0;padding-top:24px}svg{font-size:22px}h1{font-size:26px}.hero{font-size:30px}.big{width:44px;height:44px;font-size:16px}nav a{padding:8px 11px}}`;

const VIEWS = { karthik: 'Karthik', family: 'Family', anand: 'Mr Anand' };

function page(view, title, intro, body, { portfolio, status }) {
  const stop = status?.stopped ? `<div class="banner">■ Trading is stopped (since ${stamp(status.since)}).</div>` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} | Anchorline pilot</title><style>${CSS}</style></head><body>
<header><div class="wrap"><div class="brand"><i aria-hidden="true">A</i>Anchorline Capital</div><nav aria-label="Views">${Object.entries(VIEWS).map(([k, v]) => `<a href="?view=${k}"${k === view ? ' aria-current="page"' : ''}>${v}</a>`).join('')}</nav></div></header>
<main><div class="wrap"><h1>${esc(title)}</h1><p class="quiet">${intro}${portfolio ? ` Updated ${stamp(portfolio.at)}.` : ''}</p>${stop}${body}</div></main>
<footer><div class="wrap">Practice money in a paper-trading account. Not investment advice. Times are Indian Standard Time.</div></footer><script>${SCRIPT}</script></body></html>`;
}

const exitDates = ({ log, rules }, symbol) => openLots(log, symbol).map((l) => short(addTradingDays(l.entry, rules.exit_trading_days))).join(', ') || 'not in the log';
const finished = (log) => tile('Finished trades', `${finishedTrades(log).length} of ${TARGET_TRADES}`, 'A sale counts once, when every share is sold. A part sale does not count.');
const closeTile = (rules, final) => (final && final.close_date === rules?.close_date ? tile('Final value', money(final.value), `${final.unsold.length ? `${final.unsold.length} unsold at the close, counted at the closing price` : 'Every stock was sold'}. Pilot closed ${esc(isoDay(final.close_date))}`) : rules?.close_date ? tile('Pilot close', esc(closeLine(rules).split('. ')[0].replace('Pilot closes ', '')), esc(closeLine(rules).split('. ').slice(1).join('. '))) : '');
const stopTile = (status) => tile('Stop switch', !status ? 'Not known yet' : status.stopped ? '■ Stopped' : '✓ Trading allowed', status ? `Since ${stamp(status.since)}` : 'Shown after the first cycle');
const noFigures = '<p class="quiet empty pad">No account figures yet. They appear after the first trading cycle or daily report.</p>';
const cashTile = (p) => (p ? tile('Cash', money(p.cash), `${pct(p.cash / p.equity)} of the portfolio`) : '');
const held = (p) => (p?.positions ?? []).slice().sort((a, b) => b.value - a.value);

// News first, because that is why the trade happened. The rule check follows in small text.
function why(d) {
  const [rule, ...news] = d.reason.split(' News: ');
  return news.length ? `${esc(news.join(' News: '))}<span class="quiet">${esc(rule)}</span>` : esc(rule);
}

function portfolioSummary(data) {
  const { portfolio: p, names = {} } = data;
  return summary({
    mark: 'AC', name: 'Pilot portfolio', tag: 'PAPER', value: p ? money(p.equity) : 'Not started', gain: p ? p.equity - START_VALUE : null, base: START_VALUE,
    body: p ? chart(p.history, 1, 'Starting value') : noFigures,
    side: rows('Holdings', held(p).map((h) => [stock(names, h.symbol), money(h.value), change(h.gain, h.value - h.gain)]), 'No shares held.'),
  });
}

function karthik(data) {
  const { log, portfolio: p, rules, status, news, sources, changes, families, names = {} } = data;
  const recent = [...log].reverse();
  const trades = recent.filter((d) => d.action === 'BUY' || d.action === 'SELL');
  const others = recent.filter((d) => d.action === 'NO_TRADE' || d.action === 'FLAG')
    .map((d) => [`<span class="d">${esc(d.recorded_at ? stamp(d.recorded_at) : day(d.at))}</span>`, chip(d.action === 'FLAG' ? 'For review' : 'No trade'), d.symbol ? stock(names, d.symbol) : 'All', why(d), link(d.event_url)]);
  const otherHeads = ['Time', 'Decision', 'Stock', 'Why', 'News'];
  const calls = Object.entries(aiCallsByDay(news, changes)).sort().reverse();
  const body = [
    portfolioSummary(data),
    `<div class="tiles">${cashTile(p)}${finished(log)}${stopTile(status)}${closeTile(rules, data.final)}</div>`,
    section('Every trade', table(['Date', 'Stock', 'Action', 'Result', 'Why', 'News', 'Rules'], trades.map((d) => [`<span class="d">${esc(short(d.at))}</span>`, stock(names, d.symbol), side(d.action), esc(orderStatus(d)), why(d), link(d.event_url), esc(d.rule_version)]), 'No trades yet.')),
    section('Holdings in detail', table(['Stock', '#Shares', '#Value', '#Share of portfolio', '#Gain or loss', 'Sell date'], held(p).map((h) => [stock(names, h.symbol), h.qty, money(h.value), pct(h.value / p.equity), change(h.gain, h.value - h.gain), esc(exitDates(data, h.symbol))]), 'No shares held.')),
    section('Decisions not to trade', table(otherHeads, others.slice(0, 10), 'None recorded yet.') + (others.length > 10 ? `<details><summary>Show earlier decisions (${others.length - 10})</summary>${table(otherHeads, others.slice(10), '')}</details>` : '')),
    `<div class="pair">${section('Rules in force', `<ul class="plain">${describeRules(rules).map((r) => `<li>${esc(r)}</li>`).join('')}<li>Locked: cash never runs out, every decision has a written reason, and every buy has a news link</li></ul>`, `Version ${esc(rules.version)}`)}
${section('Daily running cost', table(['Day', '#AI calls', '#AI cost', '#Hosting cost', '#Total'], calls.map(([d, n]) => [esc(short(d)), n, '$0.00', '$0.00', '$0.00']), 'No running days yet.'), 'The AI and hosting are on free plans.')}</div>`,
    section('Rule changes by email', table(['Received', 'Rule', 'Change', 'Result'], [...changes].reverse().map((c) => [esc(stamp(c.received_at)), esc(c.parameter), c.old_value && c.new_value ? `${esc(c.old_value)} to ${esc(c.new_value)}` : '', esc(changeResult(c))]), 'None received.')),
    section('Client families', table(['Family', 'Business', '#Share', '#Value'], families.families.map((f) => [esc(f.name), esc(f.business), pct(f.share), p ? money(p.equity * f.share) : 'Not yet']), ''), esc(families.note)),
    section('News sources', `<details><summary>Show all ${sources.length} sources</summary>${table(['Stock', 'Type', 'Status', 'Address'], sources.map((s) => [stock(names, s.symbol), s.type === 'edgar' ? 'SEC filings' : 'Company news', s.status === 'approved' ? 'Approved' : s.status === 'proposed' ? 'Waiting for approval' : 'Rejected', link(s.url, 'Open')]), 'None.')}</details>`),
  ].join('');
  return page('karthik', 'Full picture', 'Every trade, its reason, and what the system costs to run.', body, data);
}

function family(data) {
  const { log, portfolio: p, families, names = {} } = data;
  const f = families.families.find((x) => x.name === families.shown);
  const trades = [...log].reverse().filter((d) => (d.action === 'BUY' || d.action === 'SELL') && d.fill?.qty > 0).slice(0, 10);
  const parts = p ? [...held(p).map((h) => [stock(names, h.symbol), money(h.value * f.share), `<span class="quiet">${pct(h.value / p.equity)}</span>`]), ['<span class="name">Cash</span>', money(p.cash * f.share), `<span class="quiet">${pct(p.cash / p.equity)}</span>`]] : [];
  const body = [
    summary({
      mark: f.name.slice(0, 1), name: `Your share: ${pct(f.share)} of the pilot`, tag: 'PAPER', value: p ? money(p.equity * f.share) : 'Not started', gain: p ? (p.equity - START_VALUE) * f.share : null, base: START_VALUE * f.share,
      body: p ? chart(p.history, f.share, 'Your starting amount') : noFigures, side: rows('Where your share is invested', parts, 'Nothing yet.'),
    }),
    section('Latest trades', table(['Date', 'Stock', 'What happened', 'Why', 'News'], trades.map((d) => [`<span class="d">${esc(short(d.at))}</span>`, stock(names, d.symbol), side(d.action), esc(d.reason.split(' News: ')[1] ?? d.reason), link(d.event_url)]), 'No trades yet. The system trades only on strong news.')),
  ].join('');
  return page('family', `The ${f.name} family`, `${esc(f.business)}. A fictional family, shown as an example for the 14 client families.`, body, data);
}

function anand(data) {
  const { log, portfolio: p, status, rules } = data;
  const worth = held(p).reduce((n, h) => n + h.value, 0);
  const body = `${portfolioSummary(data)}<div class="tiles">${cashTile(p)}${p ? tile('Stocks held', p.positions.length, `Worth ${money(worth)}`) : ''}${finished(log)}${stopTile(status)}${closeTile(rules, data.final)}</div>`;
  return page('anand', 'Portfolio summary', 'How the pilot is doing overall.', body, data);
}

export const render = (view, data) => (view === 'family' ? family : view === 'anand' ? anand : karthik)(data);
