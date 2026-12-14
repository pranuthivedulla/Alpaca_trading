// Opens the pilot Gmail inbox read-only, hands new rule emails to rule-email.js, and saves the outcome.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { handleMessages } from './rule-email.js';

const CHANGES = new URL('../data/rule-changes.json', import.meta.url);
const LOOKBACK_MS = 7 * 24 * 3600 * 1000;

export const readChanges = () => (fs.existsSync(CHANGES) ? JSON.parse(fs.readFileSync(CHANGES, 'utf8')) : []);

export async function parseMessage(source, received_at) {
  const mail = await simpleParser(source);
  const auto = String(mail.headers.get('auto-submitted') ?? 'no').toLowerCase();
  return {
    id: mail.messageId ?? createHash('sha256').update(source).digest('hex'),
    from: mail.from?.value?.length === 1 ? mail.from.value[0].address : null,
    received_at,
    automatic: !auto.startsWith('no'),
    authResults: mail.headerLines.filter((h) => h.key === 'authentication-results').map((h) => h.line.replace(/^[^:]*:/, '').trim()),
    text: mail.text ?? '',
  };
}

export async function fetchMessages({ user, pass, allowed, now }) {
  const client = new ImapFlow({ host: 'imap.gmail.com', port: 993, secure: true, auth: { user, pass }, logger: false });
  client.on('error', () => {}); // a dropped connection also fails the call below, which is handled
  await client.connect();
  try {
    await client.mailboxOpen('INBOX', { readOnly: true });
    const uids = await client.search({ from: allowed, since: new Date(now.getTime() - LOOKBACK_MS) }, { uid: true });
    const out = [];
    if (uids?.length) {
      for await (const m of client.fetch(uids, { source: true, internalDate: true }, { uid: true })) out.push(await parseMessage(m.source, m.internalDate));
    }
    return out;
  } finally {
    await client.logout().catch(() => client.close());
  }
}

// A mailbox failure never stops trading under the current rules, but it is returned so the report can say so.
export async function applyRuleEmails({ now = new Date(), env = process.env } = {}) {
  try {
    const { EMAIL_FROM: user, EMAIL_TO: allowed, EMAIL_APP_PASSWORD: pass } = env;
    if (!user || !allowed || !pass) throw new Error('EMAIL_FROM, EMAIL_TO or EMAIL_APP_PASSWORD is not set.');
    const messages = await fetchMessages({ user, pass: pass.replace(/\s/g, ''), allowed, now });
    const history = readChanges();
    const { added, error } = await handleMessages({ messages, history, allowed, now });
    if (added.length) fs.writeFileSync(CHANGES, JSON.stringify([...history, ...added], null, 2) + '\n');
    return { added, error };
  } catch (e) {
    return { added: [], error: e.responseText || e.message };
  }
}
