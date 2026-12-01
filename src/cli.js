import fs from 'node:fs';
import path from 'node:path';
import { ROOT, MEDIA, rel, safeId } from './config.js';
import { loadIndex, saveIndex, mergeItems } from './library.js';
import { runSearch } from './search.js';
import { makeDemoClip, extractPoster, contactSheet, probeDuration } from './media.js';

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    const eq = arg.indexOf('=');
    if (eq !== -1) {
      flags[arg.slice(2, eq)] = arg.slice(eq + 1);
    } else if (argv[i + 1] && !argv[i + 1].startsWith('--')) {
      flags[arg.slice(2)] = argv[++i];
    } else {
      flags[arg.slice(2)] = true;
    }
  }
  return { positional, flags };
}

async function cmdSearch(argv) {
  const { positional, flags } = parseArgs(argv);
  const query = positional.join(' ').trim();
  if (!query) {
    console.error('usage: npm run search -- "roblox walk cycle"');
    process.exit(1);
  }

  const summary = await runSearch(
    query,
    {
      count: flags.count,
      sources: flags.sources,
      minScore: flags['min-score'],
      subreddits: flags.subs ? String(flags.subs).split(',').map((s) => s.trim()) : undefined,
    },
    (ev) => {
      if (ev.type === 'log') {
        console.log(ev.message);
      } else if (ev.phase === 'start') {
        console.log(`[${ev.index}/${ev.total}] ${ev.source} · ${String(ev.title).slice(0, 72)}`);
      } else if (ev.phase === 'done') {
        console.log(`        ✓ ${ev.item.file} (${ev.item.duration}s)`);
      } else if (ev.phase === 'duplicate') {
        console.log('        · duplicate content, skipped');
      } else if (ev.phase === 'error') {
        console.log(`        ✗ ${ev.message}`);
      }
    }
  );

  console.log(`\n${summary.added} added · ${summary.duplicates} duplicates · ${summary.failed} failed · ${summary.librarySize} in library`);
  console.log('browse with: npm run serve');
}

async function cmdSelftest() {
  await fs.promises.mkdir(MEDIA, { recursive: true });
  const index = await loadIndex();
  const demos = [
    { pattern: 'testsrc2', freq: 440, title: 'Demo clip — testsrc2 motion' },
    { pattern: 'smptebars', freq: 330, title: 'Demo clip — SMPTE bars' },
    { pattern: 'rgbtestsrc', freq: 550, title: 'Demo clip — RGB ramp' },
  ];

  for (const [i, demo] of demos.entries()) {
    const id = `demo:${i + 1}`;
    const base = path.join(MEDIA, safeId(id));
    await makeDemoClip({ out: `${base}.mp4`, pattern: demo.pattern, seconds: 8, freq: demo.freq });
    const duration = await probeDuration(`${base}.mp4`);
    await extractPoster({ clip: `${base}.mp4`, out: `${base}.jpg`, duration });
    await contactSheet({ clip: `${base}.mp4`, out: `${base}.sheet.jpg`, duration });
    const stamp = new Date().toISOString();
    mergeItems(index, [{
      id,
      source: 'demo',
      query: 'selftest',
      title: demo.title,
      author: 'harvest',
      sourceUrl: '',
      kind: 'video',
      duration: Math.round(duration * 10) / 10,
      score: null,
      createdAt: stamp,
      addedAt: stamp,
      file: rel(`${base}.mp4`),
      poster: rel(`${base}.jpg`),
      sheet: rel(`${base}.sheet.jpg`),
      demo: true,
    }]);
    console.log(`demo ${i + 1} ok (${duration.toFixed(1)}s)`);
  }

  await saveIndex(index);
  console.log(`\nselftest passed — ${index.items.length} items in library`);
  console.log('browse with: npm run serve');
}

async function cmdServe(argv) {
  const { flags } = parseArgs(argv);
  const port = Number(flags.port ?? 4000);
  const { startServer } = await import('./serve.js');
  startServer(ROOT, port);
}

async function cmdList() {
  const index = await loadIndex();
  if (!index.items.length) {
    console.log('library is empty — run a search or "npm run selftest"');
    return;
  }
  for (const it of index.items) {
    console.log(`${String(it.duration ?? '-').padStart(5)}s  ${it.source.padEnd(7)}  ${it.title.slice(0, 80)}`);
  }
  console.log(`\n${index.items.length} items — npm run serve to browse`);
}

async function cmdSetupYtDlp() {
  const { setupYtDlp } = await import('./setup.js');
  await setupYtDlp();
}

async function cmdCheckReddit() {
  const hasCreds = Boolean(process.env.REDDIT_CLIENT_ID && process.env.REDDIT_CLIENT_SECRET);
  console.log(hasCreds
    ? 'credentials found — using reddit oauth'
    : 'no credentials — using public archive (pullpush.io), no account needed');

  const { redditSearch, resolveRedditMedia } = await import('./adapters/reddit.js');
  const { config } = await import('./config.js');
  console.log('searching "roblox walk cycle"…');

  let candidates;
  try {
    candidates = await redditSearch('roblox walk cycle', {
      count: 20,
      minScore: config.minRedditScore,
      subreddits: config.subreddits,
    });
  } catch (err) {
    console.log(`✗ ${err.message}`);
    process.exit(1);
  }

  console.log(`✓ search returned ${candidates.length} candidates`);
  const byKind = {};
  for (const c of candidates) byKind[c.kind] = (byKind[c.kind] ?? 0) + 1;
  console.log(`  ${Object.entries(byKind).map(([k, n]) => `${n} ${k}`).join(' · ') || 'none'}`);
  for (const c of candidates.slice(0, 5)) {
    console.log(`  [${c.kind}] ${String(c.score).padStart(6)}  ${c.title.slice(0, 70)}`);
  }

  const probes = [candidates.find((c) => c.kind === 'video'), candidates.find((c) => c.kind === 'image' || c.kind === 'gif')].filter(Boolean);
  for (const c of probes) {
    try {
      if (c.needsResolve) await resolveRedditMedia(c);
      const res = await fetch(c.mediaUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) harvest/0.1', Referer: 'https://www.reddit.com/', Range: 'bytes=0-1023' },
        signal: AbortSignal.timeout(20_000),
      });
      await res.body?.cancel().catch(() => {});
      console.log(res.ok || res.status === 206 ? `✓ ${c.kind} media reachable (HTTP ${res.status})` : `✗ ${c.kind} media HTTP ${res.status}`);
    } catch (err) {
      console.log(`✗ ${c.kind} media unreachable: ${err.message}`);
    }
  }

  const ok = candidates.length > 0 && (byKind.video ?? 0) + (byKind.image ?? 0) + (byKind.gif ?? 0) > 0;
  console.log(ok ? '\nreddit is ready — harvest from the gallery or: npm run search -- "your query"' : '\nsearch ran but matched no usable media — try another query');
  process.exit(ok ? 0 : 1);
}

const [command, ...rest] = process.argv.slice(2);
const commands = {
  search: cmdSearch,
  selftest: cmdSelftest,
  serve: cmdServe,
  list: cmdList,
  'setup-ytdlp': cmdSetupYtDlp,
  'check-reddit': cmdCheckReddit,
};

if (!commands[command]) {
  console.log(`harvest — personal reference-media harvester

  npm run search -- "roblox walk cycle" [--count 8] [--sources reddit,youtube] [--subs a,b] [--min-score 5]
  npm run list
  npm run serve [--port 4000]
  npm run selftest
  npm run setup:ytdlp
  npm run check:reddit`);
  process.exit(command ? 1 : 0);
}

await commands[command](rest);
