import test from 'node:test';
import assert from 'node:assert/strict';
import { sendMail } from '../src/mail.js';
import { checkLinks } from '../src/links.js';
import { buildReport } from '../src/report.js';
import { DEFAULT_RULES as rules } from '../src/rules.js';

test('mail goes only to the given address, and refusals are errors', async () => {
  const sent = [];
  const transport = (rejected = []) => ({ createTransport: (c) => ({ sendMail: async (m) => { sent.push({ c, m }); return { messageId: 'id', rejected }; } }) });
  const opts = { from: 'a@example.com', password: 'ab cd', transport: transport() };
  assert.equal(await sendMail({ to: 'b@example.com', subject: 's', text: 't' }, opts), 'id');
  assert.equal(sent[0].m.to, 'b@example.com');
  assert.equal(sent[0].c.auth.pass, 'abcd');
  await assert.rejects(sendMail({ to: 'b@example.com' }, { ...opts, transport: transport(['b@example.com']) }), /refused/);
  await assert.rejects(sendMail({ to: 'b@example.com' }, { ...opts, password: '' }), /not set/);
  await assert.rejects(sendMail({ to: '' }, opts), /No address/);
  assert.equal(sent.length, 2);
});

test('links: open, blocked and broken are reported differently', async () => {
  const links = await checkLinks(['https://x.example/200', 'https://x.example/403', 'https://x.example/404'],
    { fetchImpl: async (u) => { const status = Number(u.slice(-3)); return { ok: status === 200, status }; } });
  const { subject, body } = buildReport({ now: new Date('2026-12-18T13:30:00Z'), since: new Date('2026-12-17T13:30:00Z'), rules, stopped: false, sources: [], news: {},
    account: { equity: '100000', cash: '100000' }, positions: [], decisions: [], links });
  assert.match(body, /PROBLEM: news links that do not open: https:\/\/x\.example\/404 \(HTTP 404\)/);
  assert.match(body, /NOT CONFIRMED.*403/);
  assert.match(subject, /rule problem/);
});
