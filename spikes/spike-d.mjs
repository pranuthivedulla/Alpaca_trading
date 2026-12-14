// Spike D: ONE Gemini call on Broadcom's 9 Dec 2026 results. Reads news, places nothing, saves nothing.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fetchNews } from '../src/sources.js';
import { buildPrompt, makeScorer } from '../src/ai.js';

process.loadEnvFile(fileURLToPath(new URL('../.env', import.meta.url)));
const sources = JSON.parse(fs.readFileSync(new URL('../data/sources.json', import.meta.url), 'utf8')).filter((s) => s.symbol === 'AVGO');
const { items, errors } = await fetchNews({ now: new Date('2026-12-10T15:00:00Z'), sources, state: { seen: {} } });
if (errors.length) console.log('Source errors:', errors);
for (const i of items) console.log(`${i.source_id} | ${i.title} | ${i.text.length} characters | ${i.event_url}`);
console.log(`Model ${process.env.GEMINI_MODEL || '(blank)'}, prompt ${buildPrompt('AVGO', items).length} characters.`);
if (!process.env.GEMINI_API_KEY || !process.env.GEMINI_MODEL) {
  console.log('GEMINI_API_KEY or GEMINI_MODEL is blank in .env. No AI call made.');
  process.exit(1);
}
const scorer = makeScorer();
const started = Date.now();
console.log(JSON.stringify(await scorer(items), null, 2));
console.log(`${scorer.calls} AI call in ${((Date.now() - started) / 1000).toFixed(1)}s.`);
