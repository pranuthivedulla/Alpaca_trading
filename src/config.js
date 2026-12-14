// Settings shared by the cycle and the report: .env for local runs, the rule set, and the paper broker.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeBroker } from './alpaca.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

// Values already set (as in GitHub Actions) are kept.
export function loadEnv() {
  const file = path.join(ROOT, '.env');
  if (fs.existsSync(file)) process.loadEnvFile(file);
}

export function brokerFromEnv() {
  return makeBroker({ keyId: process.env.ALPACA_KEY_ID, secret: process.env.ALPACA_SECRET_KEY, base: process.env.ALPACA_BASE_URL || undefined });
}
