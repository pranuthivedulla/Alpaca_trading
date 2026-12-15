// Sends the daily report. With --test it sends the busy-day SAMPLE to the pilot's own address and nowhere else.
import fs from 'node:fs';
import { loadEnv, brokerFromEnv } from './config.js';
import { isStopped } from './rules.js';
import { savePortfolio, saveStopState } from './portfolio.js';
import { refresh } from './cycle.js';
import { readLog, writeLog } from './log.js';
import { readState } from './sources.js';
import { effectiveRules } from './rule-email.js';
import { applyRuleEmails, readChanges } from './inbox.js';
import { checkLinks } from './links.js';
import { START_VALUE, buildReport, notYet } from './report.js';
import { finalValue } from './final.js';
import { sendMail } from './mail.js';

loadEnv();

if (process.argv.includes('--test')) {
  const text = fs.readFileSync(new URL('../samples/sample-busy-day.txt', import.meta.url), 'utf8');
  const html = fs.readFileSync(new URL('../samples/sample-busy-day.html', import.meta.url), 'utf8');
  const id = await sendMail({ to: process.env.EMAIL_FROM, subject: '[TEST] Anchorline daily report: sample with invented figures', text, html });
  console.log(`Test accepted by Gmail for ${process.env.EMAIL_FROM}: ${id}`);
  process.exit(0);
}

const stateFile = new URL('../data/report-state.json', import.meta.url);
const last = fs.existsSync(stateFile) ? new Date(JSON.parse(fs.readFileSync(stateFile, 'utf8')).last_sent_at) : null;
const now = new Date();
const early = notYet(now, process.env.GITHUB_EVENT_NAME);
if (early) {
  console.log(early);
  process.exit(0);
}
const istDay = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d);
if (last && istDay(last) === istDay(now)) {
  console.log('Today\'s report has already been sent.');
  process.exit(0);
}
const since = last ?? new Date(now.getTime() - 24 * 3600 * 1000);

const mail = await applyRuleEmails({ now });
const broker = brokerFromEnv();
const decisions = await refresh(readLog(), broker); // orders may have filled or expired after the last cycle
writeLog(decisions);
const recentLinks = decisions.filter((d) => d.event_url && new Date(d.recorded_at) > since).map((d) => d.event_url);
const account = await broker.account();
const positions = await broker.positions();
savePortfolio({ now, account, positions });
const closeDate = process.env.CLOSE_DATE?.trim() || null;
saveStopState(isStopped(process.env.STOP_SWITCH), new Date(), closeDate);
let final = null;
let finalError = null;
try {
  final = await finalValue({ now, closeDate, decisions, start: START_VALUE, closePrice: broker.closePrice });
  if (final) fs.writeFileSync(new URL('../data/final-value.json', import.meta.url), JSON.stringify({ close_date: closeDate, ...final }, null, 1) + '\n');
} catch (e) {
  finalError = e.message; // the report still goes out; the next one tries again
}
const { subject, body, html } = buildReport({
  now, since, decisions,
  account,
  positions,
  news: readState(),
  sources: JSON.parse(fs.readFileSync(new URL('../data/sources.json', import.meta.url), 'utf8')),
  rules: { ...effectiveRules(readChanges(), now), close_date: closeDate },
  final,
  finalError,
  stopped: isStopped(process.env.STOP_SWITCH),
  ruleChanges: readChanges().filter((c) => new Date(c.recorded_at) > since),
  mailError: mail.error,
  links: await checkLinks(recentLinks),
  names: JSON.parse(fs.readFileSync(new URL('../data/companies.json', import.meta.url), 'utf8')),
});
await sendMail({ to: process.env.EMAIL_TO, subject, text: body, html });
fs.writeFileSync(stateFile, JSON.stringify({ last_sent_at: now.toISOString() }) + '\n');
console.log(`Report sent: ${subject}`);
