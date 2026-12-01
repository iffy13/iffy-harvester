import fs from 'node:fs';
import { INDEX, LIB } from './config.js';

export async function loadIndex() {
  try {
    const data = JSON.parse(await fs.promises.readFile(INDEX, 'utf8'));
    return Array.isArray(data.items) ? data : { items: [] };
  } catch {
    return { items: [] };
  }
}

export async function saveIndex(index) {
  await fs.promises.mkdir(LIB, { recursive: true });
  const tmp = `${INDEX}.tmp`;
  await fs.promises.writeFile(tmp, JSON.stringify(index, null, 2));
  await fs.promises.rename(tmp, INDEX);
}

export function mergeItems(index, items) {
  const byId = new Map(index.items.map((it) => [it.id, it]));
  for (const item of items) byId.set(item.id, item);
  index.items = [...byId.values()].sort((a, b) => (b.addedAt || '').localeCompare(a.addedAt || ''));
  return index;
}
