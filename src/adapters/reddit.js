import { fetchJson, sleep } from '../http.js';
import { userAgent, htmlDecode } from '../config.js';

let tokenCache = null;

async function getToken() {
  const id = process.env.REDDIT_CLIENT_ID;
  const secret = process.env.REDDIT_CLIENT_SECRET;
  if (!id || !secret) return null;
  if (tokenCache && tokenCache.expires > Date.now() + 60_000) return tokenCache.token;

  const res = await fetch('https://www.reddit.com/api/v1/access_token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': userAgent(),
    },
    body: 'grant_type=client_credentials',
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    throw new Error(`Reddit auth failed (HTTP ${res.status}) — check REDDIT_CLIENT_ID / REDDIT_CLIENT_SECRET in .env`);
  }
  const json = await res.json();
  tokenCache = { token: json.access_token, expires: Date.now() + (json.expires_in ?? 3600) * 1000 };
  return tokenCache.token;
}

function listingUrls({ query, subreddits, authed }) {
  const q = encodeURIComponent(query);
  const host = authed ? 'https://oauth.reddit.com' : 'https://www.reddit.com';
  const ext = authed ? '' : '.json';
  const urls = [`${host}/search${ext}?q=${q}&limit=100&sort=top&t=year&raw_json=1`];
  for (const sub of subreddits.slice(0, 4)) {
    urls.push(`${host}/r/${encodeURIComponent(sub)}/search${ext}?q=${q}&restrict_sr=1&limit=50&sort=top&t=year&raw_json=1`);
  }
  return urls;
}

const IMAGE_RE = /\.(jpe?g|png|webp)(\?|$)/i;
const GIF_RE = /\.gif(\?|$)/i;
const EXTERNAL_RE = /(?:youtube\.com|youtu\.be|vimeo\.com|streamable\.com|giphy\.com|tenor\.com|imgur\.com\/gallery)/i;
const MEDIA_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) harvest/0.1',
  Referer: 'https://www.reddit.com/',
};

function extractCandidates(post, query) {
  const d = post.data;
  if (!d || d.over_18 || d.spoiler || d.stickied) return [];

  const base = {
    source: 'reddit',
    query,
    title: (d.title || '').trim() || '(untitled)',
    author: d.author ? `u/${d.author}` : '',
    sourceUrl: `https://www.reddit.com${d.permalink}`,
    score: d.score ?? 0,
    createdAt: d.created_utc ? new Date(d.created_utc * 1000).toISOString() : null,
  };

  const direct = d.url_overridden_by_dest || d.url || '';

  if (d.is_video) {
    const rv = d.media?.reddit_video;
    const videoId =
      rv?.fallback_url?.match(/v\.redd\.it\/([^/]+)\//)?.[1] ??
      direct.match(/v\.redd\.it\/([^/?]+)/)?.[1];
    if (videoId) {
      return [{
        ...base,
        id: `reddit:${d.id}`,
        kind: 'video',
        videoId,
        mediaUrl: rv?.fallback_url ?? null,
        audioUrl: rv?.has_audio ? `https://v.redd.it/${videoId}/DASH_AUDIO_128.mp4` : null,
        duration: rv?.duration ?? null,
        needsResolve: !rv?.fallback_url,
      }];
    }
  }

  if (d.is_gallery && d.media_metadata) {
    const images = Object.values(d.media_metadata)
      .filter((m) => m.status === 'valid' && (m.s?.u || m.s?.gif))
      .slice(0, 3)
      .map((m, i) => ({
        ...base,
        id: `reddit:${d.id}:${i}`,
        kind: 'image',
        mediaUrl: htmlDecode(m.s.u || m.s.gif),
      }));
    if (images.length) return images;
  }

  if (EXTERNAL_RE.test(direct)) return [];
  if (IMAGE_RE.test(direct)) return [{ ...base, id: `reddit:${d.id}`, kind: 'image', mediaUrl: direct }];
  if (GIF_RE.test(direct)) return [{ ...base, id: `reddit:${d.id}`, kind: 'gif', mediaUrl: direct }];
  return [];
}

const ARCTIC = 'https://arctic-shift.photon-reddit.com/api/posts/search';
const PULLPUSH = 'https://api.pullpush.io/reddit/search/submission/';

async function arcticQuery(sub, query) {
  const url = `${ARCTIC}?subreddit=${encodeURIComponent(sub)}&query=${encodeURIComponent(query)}&limit=100&sort=desc`;
  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const json = await fetchJson(url, { headers: { 'User-Agent': userAgent() }, tries: 1, timeout: 45_000 });
      return json?.data ?? [];
    } catch (err) {
      lastError = err;
      await sleep(6_000);
    }
  }
  throw lastError;
}

async function pullpushQuery(sub, query, after) {
  const subParam = sub ? `&subreddit=${encodeURIComponent(sub)}` : '';
  const url = `${PULLPUSH}?q=${encodeURIComponent(query)}${subParam}&size=100&sort=desc&sort_type=score&after=${after}`;
  const json = await fetchJson(url, { headers: { 'User-Agent': userAgent() }, tries: 2, timeout: 45_000 });
  return json?.data ?? [];
}

async function archiveSearch(query, { count, minScore, subreddits }) {
  const after = Math.floor(Date.now() / 1000) - 366 * 86400;
  const seen = new Set();
  const candidates = [];
  let responded = 0;
  let lastError;

  const core = query.replace(/\b(roblox|minecraft|mc)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  const variants = [query];
  if (core && core.toLowerCase() !== query.toLowerCase()) variants.push(core);
  if (!/animation/i.test(query)) variants.push(`${core || query} animation`);

  const run = async (sub, variant) => {
    let posts = null;
    try {
      posts = await arcticQuery(sub, variant);
    } catch (err) {
      lastError = err;
      try {
        posts = await pullpushQuery(sub, variant, after);
      } catch (err2) {
        lastError = err2;
      }
    }
    if (!posts) return;
    responded++;
    for (const d of posts) {
      if (!d?.id || seen.has(d.id)) continue;
      seen.add(d.id);
      if ((d.score ?? 0) < minScore) continue;
      candidates.push(...extractCandidates({ data: d }, query));
    }
  };

  const subs = subreddits.slice(0, 4);
  for (const [i, sub] of subs.entries()) {
    await run(sub, variants[0]);
    if (i < subs.length - 1) await sleep(1_500);
  }

  if (candidates.length < count) {
    for (const sub of subs.slice(0, 3)) {
      for (const variant of variants.slice(1)) {
        await run(sub, variant);
        if (candidates.length >= count * 2) break;
        await sleep(1_500);
      }
      if (candidates.length >= count * 2) break;
    }
  }

  if (!responded) throw new Error(`Reddit archive search failed: ${lastError?.message ?? 'no response'}`);
  candidates.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  return candidates.slice(0, count * 2);
}

async function listingSearch(query, { count, minScore, subreddits }, token) {
  const headers = { 'User-Agent': userAgent() };
  if (token) headers.Authorization = `Bearer ${token}`;

  const seen = new Set();
  const candidates = [];
  let responded = 0;
  let lastError;

  for (const url of listingUrls({ query, subreddits, authed: Boolean(token) })) {
    try {
      const json = await fetchJson(url, { headers });
      responded++;
      for (const post of json?.data?.children ?? []) {
        const d = post?.data;
        if (!d || seen.has(d.id)) continue;
        seen.add(d.id);
        if ((d.score ?? 0) < minScore) continue;
        candidates.push(...extractCandidates(post, query));
      }
    } catch (err) {
      lastError = err;
    }
    await sleep(350);
  }

  if (!responded) {
    const hint = token
      ? ''
      : ' Add REDDIT_CLIENT_ID / REDDIT_CLIENT_SECRET to .env for direct access (see .env.example).';
    throw new Error(`Reddit search failed: ${lastError?.message ?? 'no response'}.${hint}`);
  }

  candidates.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  return candidates.slice(0, count * 2);
}

export async function redditSearch(query, opts) {
  const token = await getToken();
  if (token) {
    try {
      return await listingSearch(query, opts, token);
    } catch {
      return archiveSearch(query, opts);
    }
  }
  try {
    return await archiveSearch(query, opts);
  } catch (err) {
    try {
      return await listingSearch(query, opts, null);
    } catch (listErr) {
      throw new Error(`${err.message}. Fallback: ${listErr.message}`);
    }
  }
}

export async function resolveRedditMedia(candidate) {
  if (!candidate.needsResolve) return candidate;
  const id = candidate.videoId;
  if (!id) throw new Error('reddit video id missing');

  const exists = async (url) => {
    try {
      const res = await fetch(url, { headers: MEDIA_HEADERS, signal: AbortSignal.timeout(15_000) });
      await res.body?.cancel().catch(() => {});
      return res.ok;
    } catch {
      return false;
    }
  };

  for (const h of [1080, 720, 480, 360, 240]) {
    const url = `https://v.redd.it/${id}/DASH_${h}.mp4`;
    if (await exists(url)) {
      candidate.mediaUrl = url;
      break;
    }
  }
  if (!candidate.mediaUrl) {
    throw new Error('v.redd.it blocks anonymous video downloads — close Chrome, set YTDLP_COOKIES_FROM_BROWSER=chrome in .env, restart');
  }

  const audio = `https://v.redd.it/${id}/DASH_AUDIO_128.mp4`;
  candidate.audioUrl = (await exists(audio)) ? audio : null;
  candidate.needsResolve = false;
  return candidate;
}
