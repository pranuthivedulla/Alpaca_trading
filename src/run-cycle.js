// Entry point for the GitHub Actions schedule. Gates: stop switch, trading window (UTC).
import { isStopped } from './rules.js';
import { loadEnv, brokerFromEnv } from './config.js';
import { fetchNews, saveState } from './sources.js';
import { makeScorer } from './ai.js';
import { appendDecisions, readLog, writeLog } from './log.js';
import { effectiveRules } from './rule-email.js';
import { applyRuleEmails, readChanges } from './inbox.js';
import { savePortfolio, saveStopState } from './portfolio.js';
import { runCycle } from './cycle.js';

loadEnv();

const closeDate = process.env.CLOSE_DATE?.trim() || null;
saveStopState(isStopped(process.env.STOP_SWITCH), new Date(), closeDate);
if (isStopped(process.env.STOP_SWITCH)) {
  console.log('STOP_SWITCH is not set to "off". No cycle run.');
  process.exit(0);
}

const now = new Date();
const day = now.getUTCDay();
const minutes = now.getUTCHours() * 60 + now.getUTCMinutes();
// 8 pm to 2:30 am IST = 14:30 to 21:00 UTC, weekdays (US regular session).
const inWindow = day >= 1 && day <= 5 && minutes >= 870 && minutes < 1260;
if (!inWindow && process.env.FORCE_CYCLE !== '1') {
  console.log('Outside the trading window. No cycle run.');
  process.exit(0);
}

const mail = await applyRuleEmails({ now }); // changes apply from this cycle on
for (const c of mail.added) console.log(`Rule email: ${c.parameter}: ${c.applied ? `applied, now ${c.new_value}` : 'not applied'}`);
if (mail.error) console.log(`Rule emails could not be read: ${mail.error}`);
const rules = { ...effectiveRules(readChanges(), now), close_date: closeDate };
const broker = brokerFromEnv();

let news;
const scorer = makeScorer();
const decisions = await runCycle({
  now,
  rules,
  broker,
  sources: async () => {
    news = await fetchNews({ now });
    for (const e of news.errors) console.log(`Source problem: ${e.source_id}: ${e.error}`);
    return news.items; // the scorer uses older items only as context for new ones
  },
  scorer,
  readDecisions: readLog,
  saveDecisions: (all) => writeLog(all),
});
const total = appendDecisions(decisions);
saveState({ ...news, retryIds: decisions.flatMap((d) => d.retry_ids ?? []), aiCalls: scorer.calls });
console.log(`Cycle done: ${decisions.length} decision(s) recorded. Log size ${total}.`);
savePortfolio({ now, account: await broker.account(), positions: await broker.positions() });
