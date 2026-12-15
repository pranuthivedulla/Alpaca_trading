// Vercel function: one link, three views (?view=karthik | family | anand). No login, rendered on the server.
import fs from 'node:fs';
import path from 'node:path';
import { render } from '../src/dashboard.js';
import { effectiveRules } from '../src/rule-email.js';

const read = (name, fallback) => {
  const file = path.join(process.env.DASHBOARD_DATA || path.join(process.cwd(), 'data'), name);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback;
};

export default function handler(req, res) {
  const html = render(new URL(req.url, 'http://x').searchParams.get('view'), {
    log: read('decisions.json', []), portfolio: read('portfolio.json', null), status: read('status.json', null), final: read('final-value.json', null), news: read('news-state.json', null),
    sources: read('sources.json', []), changes: read('rule-changes.json', []), families: read('families.json', null), names: read('companies.json', {}), rules: { ...effectiveRules(read('rule-changes.json', [])), close_date: read('status.json', null)?.close_date ?? null },
  });
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(html);
}
