// Decision log: one JSON array, committed by each cycle. The dashboard reads it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const LOG_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'decisions.json');

export function readLog(file = LOG_PATH) {
  if (!fs.existsSync(file)) return [];
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function writeLog(all, file = LOG_PATH) {
  fs.writeFileSync(file, JSON.stringify(all, null, 2) + '\n');
}

export function appendDecisions(decisions, file = LOG_PATH) {
  const all = readLog(file);
  for (const d of decisions) all.push({ id: all.length + 1, ...d, recorded_at: new Date().toISOString() });
  writeLog(all, file);
  return all.length;
}
