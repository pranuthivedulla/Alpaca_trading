// Writes two SAMPLE reports to samples/. Invented figures, no network, nothing sent.
import fs from 'node:fs';
import { buildReport } from '../src/report.js';
import { DEFAULT_RULES as rules } from '../src/rules.js';

const out = new URL('../samples/', import.meta.url);
const sources = JSON.parse(fs.readFileSync(new URL('../data/sources.json', import.meta.url), 'utf8'));
const now = new Date('2026-12-16T14:00:00Z');
const since = new Date('2026-12-15T14:00:00Z');
const at = (t) => ({ at: t.slice(0, 10), recorded_at: t, rule_version: rules.version });
const buy = (symbol, t, qty, price, reason, final = true) => ({ ...at(t), action: 'BUY', symbol, reason, event_url: `https://example.com/${symbol.toLowerCase()}`,
  order: { qty, side: 'buy', limit_price: price }, fill: { status: final ? 'filled' : 'new', qty: final ? qty : 0, avg_price: final ? price - 0.4 : null, at: final ? t : null, final } });
const sell = (symbol, t, asked, qty, price) => ({ ...at(t), action: 'SELL', symbol, reason: `1-trading-day exit reached for ${asked} of ${asked} shares (bought 2026-12-14).`, order: { qty: asked, side: 'sell', limit_price: price - 0.6 },
  fill: { status: qty === asked ? 'filled' : 'expired', qty, avg_price: price, at: t, final: true } });
const names = { EXMA: 'Example A', EXMB: 'Example B', EXMC: 'Example C', EXMD: 'Example D', EXME: 'Example E', EXMF: 'Example F' };
const quiet = Array.from({ length: 26 }, (_, i) => ({ ...at(new Date(Date.parse('2026-12-15T14:30:00Z') + i * 900000).toISOString()), action: 'NO_TRADE', symbol: null, reason: 'No approved-source news this cycle.' }));

const busy = buildReport({
  names, now, since, rules: { ...rules, version: 'v1.1', cap_pct: 0.25 }, stopped: false,
  sources: sources.map((s) => ({ ...s, status: 'approved' })),
  news: { checked_at: '2026-12-15T20:45:00Z', errors: [{ source_id: 'ir-EXAMPLE', error: 'HTTP 403' }], ai_calls: { '2026-12-15': 4 } },
  account: { equity: '100412.50', cash: '88452.10' },
  positions: [
    { symbol: 'EXMA', qty: '99', market_value: '5098.50', unrealized_pl: '138.60' },
    { symbol: 'EXMF', qty: '33', market_value: '2178.00', unrealized_pl: '-52.80' },
    { symbol: 'EXMB', qty: '41', market_value: '4683.90', unrealized_pl: '-22.10' },
  ],
  decisions: [
    buy('EXME', '2026-12-14T15:00:00Z', 60, 82.4, 'Strong contract news with 1 approved source. Size 60 at limit 82.4 (4.9% of equity; held 0.0% before this order). News: Example E won a three-year government supply contract.'),
    buy('EXMF', '2026-12-14T15:00:00Z', 73, 68, 'Strong regulator news with 1 approved source. Size 73 at limit 68 (5.0% of equity; held 0.0% before this order). News: Example F received final approval for its new device.'),
    sell('EXME', '2026-12-15T14:36:00Z', 60, 60, 84.1),
    sell('EXMF', '2026-12-15T14:36:00Z', 73, 40, 66.2),
    buy('EXMA', '2026-12-15T15:00:00Z', 99, 50.5, 'Strong guidance news with 1 approved source. Size 99 at limit 50.5 (5.0% of equity; held 0.0% before this order). News: Example A raised its full-year outlook.'),
    ...quiet.slice(0, 23),
    buy('EXMB', '2026-12-15T15:15:00Z', 41, 115.18, 'Strong contract news with 1 approved source. Size 41 at limit 115.18 (5.0% of equity; held 0.0% before this order). News: Example B signed a five-year supply contract.'),
    { ...at('2026-12-15T16:00:00Z'), action: 'NO_TRADE', symbol: 'EXMC', event_url: 'https://example.com/exmc', reason: 'Not strong news under the approved list (kind: other, surprise: n/a). News: Example C named a new finance chief.' },
    { ...at('2026-12-15T17:00:00Z'), action: 'FLAG', symbol: 'EXMD', event_url: 'https://example.com/exmd', reason: 'Surprise of 31.0% is above 25.0%. Not bought; flagged for a person to review.' },
  ],
  ruleChanges: [
    { key: 'cap_pct', parameter: 'Single-stock cap', old_value: '10%', new_value: '25%', applied: true, rule_version: 'v1.1', received_at: '2026-12-15T17:30:00Z' },
    { parameter: 'Every position opens on a news event with its link', old_value: 'locked', new_value: null, applied: false, refusal_reason: 'This is a locked rule. It cannot be changed by email.', received_at: '2026-12-15T17:30:00Z' },
  ],
});
const nothing = buildReport({
  now, since, rules, stopped: false, sources, decisions: quiet,
  news: { checked_at: '2026-12-15T20:45:00Z', errors: [], ai_calls: {} }, account: { equity: '100000', cash: '100000' }, positions: [],
});
fs.mkdirSync(out, { recursive: true });
for (const [name, r] of [['sample-busy-day', busy], ['sample-quiet-day', nothing]]) {
  fs.writeFileSync(new URL(`${name}.txt`, out), `*** SAMPLE WITH INVENTED FIGURES AND COMPANIES. NOT SENT. ***\n\nSubject: ${r.subject}\n\n${r.body}\n`);
  fs.writeFileSync(new URL(`${name}.html`, out), r.html.replace(/(<body[^>]*>)/, '$1<p style="font-family:Arial;font-size:13px;font-weight:bold;margin:0;padding:10px;text-align:center">SAMPLE with invented figures and companies. Not a real report.</p>'));
}
