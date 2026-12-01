import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const LIB = path.join(ROOT, 'library');
export const MEDIA = path.join(LIB, 'media');
export const INDEX = path.join(LIB, 'index.json');

try {
  process.loadEnvFile(path.join(ROOT, '.env'));
} catch {
  // .env is optional
}

export const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));

export function userAgent() {
  return process.env.REDDIT_USER_AGENT || 'harvest/0.1 (personal reference tool)';
}

export function rel(absPath) {
  return path.relative(ROOT, absPath).split(path.sep).join('/');
}

export function safeId(id) {
  return String(id).replace(/[^a-z0-9_-]/gi, '_').slice(0, 80);
}

export function htmlDecode(s) {
  return String(s)
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&#39;', "'")
    .replaceAll('&quot;', '"');
}
