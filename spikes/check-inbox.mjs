// Read-only: shows how recent squad emails would be read. Applies nothing, saves nothing.
import { fetchMessages } from '../src/inbox.js';
import { handleMessages, isGenuine } from '../src/rule-email.js';
import { loadEnv } from '../src/config.js';

loadEnv();
const { EMAIL_FROM: user, EMAIL_TO: allowed, EMAIL_APP_PASSWORD: pass } = process.env;
const now = new Date();
const messages = await fetchMessages({ user, pass: pass.replace(/\s/g, ''), allowed, now });
console.log(`Connected to ${user}. ${messages.length} email(s) from ${allowed} in the last 7 days.`);
for (const m of messages) console.log(`- ${new Date(m.received_at).toISOString()} | sender confirmed: ${isGenuine(m, allowed)} | automatic: ${m.automatic}`);
const { added, error } = await handleMessages({ messages, history: [], allowed, now });
if (error) console.log(error);
for (const a of added) console.log(`  ${a.parameter}: ${a.old_value ?? ''} -> ${a.new_value ?? ''} | would apply: ${a.applied} | ${a.refusal_reason ?? ''}`);
