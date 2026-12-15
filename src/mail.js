// Sends email, with a plain-text version of any layout, from the pilot Gmail account. Needs an app password, never the account password.
import nodemailer from 'nodemailer';

export async function sendMail({ to, subject, text, html }, { from = process.env.EMAIL_FROM, password = process.env.EMAIL_APP_PASSWORD, transport = nodemailer } = {}) {
  if (!from || !password) throw new Error('EMAIL_FROM or EMAIL_APP_PASSWORD is not set.');
  if (!to) throw new Error('No address to send to.');
  const smtp = transport.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user: from, pass: password.replace(/\s/g, '') } });
  const info = await smtp.sendMail({ from, to, subject, text, html });
  if (info.rejected?.length) throw new Error(`Address refused: ${info.rejected.join(', ')}`);
  return info.messageId;
}
