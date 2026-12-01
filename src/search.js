import fs from 'node:fs';
import path from 'node:path';
import { ROOT, config } from './config.js';
import { redditSearch } from './adapters/reddit.js';
import { youtubeSearch } from './adapters/youtube.js';
import { buildItem } from './pipeline.js';
import { loadIndex, saveIndex, mergeItems } from './library.js';

export function interleave(candidates, index, count) {
  const bySource = new Map();
  for (const cand of candidates) {
    if (index.items.some((it) => it.id === cand.id)) continue;
    if (!bySource.has(cand.source)) bySource.set(cand.source, []);
    bySource.get(cand.source).push(cand);
  }
  const fresh = [];
  while (fresh.length < count) {
    let progressed = false;
    for (const list of bySource.values()) {
      if (!list.length) continue;
      fresh.push(list.shift());
      progressed = true;
      if (fresh.length >= count) break;
    }
    if (!progressed) break;
  }
  return fresh;
}

export async function runSearch(query, opts = {}, onEvent = () => {}) {
  const count = Number(opts.count) || config.defaultCount;
  const sources = (opts.sources ? String(opts.sources).split(',') : ['reddit', 'youtube'])
    .map((s) => s.trim())
    .filter(Boolean);
  const minScore = Number(opts.minScore ?? config.minRedditScore);
  const subreddits = opts.subreddits ?? config.subreddits;

  const candidates = [];

  if (sources.includes('reddit')) {
    try {
      const found = await redditSearch(query, { count, minScore, subreddits });
      onEvent({ type: 'log', message: `reddit: ${found.length} candidates` });
      candidates.push(...found);
    } catch (err) {
      onEvent({ type: 'log', message: `reddit: ${err.message}` });
    }
  }

  if (sources.includes('youtube')) {
    try {
      const found = await youtubeSearch(query, { count });
      onEvent({ type: 'log', message: `youtube: ${found.length} candidates` });
      candidates.push(...found);
    } catch (err) {
      onEvent({ type: 'log', message: `youtube: ${err.message}` });
    }
  }

  const index = await loadIndex();
  const summary = { added: 0, duplicates: 0, failed: 0, librarySize: index.items.length };
  if (!candidates.length) {
    onEvent({ type: 'log', message: 'no candidates found' });
    return summary;
  }

  const fresh = interleave(candidates, index, count);
  onEvent({ type: 'log', message: `${fresh.length} new to fetch` });

  for (const [i, cand] of fresh.entries()) {
    onEvent({ type: 'item', phase: 'start', index: i + 1, total: fresh.length, source: cand.source, title: cand.title });
    try {
      const result = await buildItem(cand, index);
      if (result.duplicate) {
        summary.duplicates++;
        onEvent({ type: 'item', phase: 'duplicate', index: i + 1, total: fresh.length });
        continue;
      }
      mergeItems(index, [result.item]);
      await saveIndex(index);
      summary.added++;
      onEvent({ type: 'item', phase: 'done', index: i + 1, total: fresh.length, item: result.item });
    } catch (err) {
      summary.failed++;
      onEvent({ type: 'item', phase: 'error', index: i + 1, total: fresh.length, message: err.message.split('\n')[0] });
    }
  }

  summary.librarySize = index.items.length;
  config.queries = [...new Set([...(config.queries ?? []), query])];
  await fs.promises.writeFile(path.join(ROOT, 'config.json'), `${JSON.stringify(config, null, 2)}\n`);

  return summary;
}
