import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { MEDIA, config, rel, safeId } from './config.js';
import {
  probeDuration,
  normalizeVideo,
  gifToVideo,
  normalizeImage,
  extractPoster,
  contactSheet,
} from './media.js';
import { youtubeDownloadClip, ytDlpDownloadVideo } from './adapters/youtube.js';
import { resolveRedditMedia } from './adapters/reddit.js';

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) harvest/0.1';

async function download(url, dest, { headers = {}, maxBytes }) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(180_000) });
  if (!res.ok) throw new Error(`download HTTP ${res.status}`);
  const declared = Number(res.headers.get('content-length') || 0);
  if (declared > maxBytes) throw new Error(`too large (${Math.round(declared / 1e6)} MB)`);

  const handle = await fs.promises.open(dest, 'w');
  let total = 0;
  try {
    for await (const chunk of res.body) {
      total += chunk.length;
      if (total > maxBytes) throw new Error('too large');
      await handle.write(chunk);
    }
  } finally {
    await handle.close();
  }
  if (!total) throw new Error('empty response');
  return total;
}

async function sha1(file) {
  const hash = crypto.createHash('sha1');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

export async function buildItem(candidate, index) {
  const maxClip = config.maxClipSeconds;
  const maxBytes = config.maxFileMB * 1e6;
  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'harvest-'));
  await fs.promises.mkdir(MEDIA, { recursive: true });
  const base = path.join(MEDIA, safeId(candidate.id));

  try {
    let file;
    let poster;
    let sheet = null;
    let duration = null;

    if (candidate.kind === 'image') {
      const src = path.join(tmpDir, 'src');
      await download(candidate.mediaUrl, src, { headers: { 'User-Agent': BROWSER_UA }, maxBytes });
      file = `${base}.jpg`;
      await normalizeImage({ input: src, out: file });
      poster = file;
    } else {
      let rawVideo;
      let rawAudio = null;
      let start = 0;
      const redditHeaders = { 'User-Agent': BROWSER_UA, Referer: 'https://www.reddit.com/' };

      if (candidate.source === 'youtube') {
        rawVideo = await youtubeDownloadClip(candidate, { tmpDir, maxSeconds: maxClip });
      } else if (candidate.kind === 'video' && process.env.YTDLP_COOKIES_FROM_BROWSER) {
        rawVideo = await ytDlpDownloadVideo(candidate.sourceUrl, { tmpDir });
      } else {
        if (candidate.needsResolve) await resolveRedditMedia(candidate);
        rawVideo = path.join(tmpDir, 'video.mp4');
        try {
          await download(candidate.mediaUrl, rawVideo, { headers: redditHeaders, maxBytes });
        } catch (err) {
          if (candidate.kind === 'video') {
            throw new Error(
              `Reddit blocks anonymous video downloads (${err.message}). Fully close Chrome, set YTDLP_COOKIES_FROM_BROWSER=chrome in .env, and retry.`
            );
          }
          throw err;
        }
        if (candidate.audioUrl) {
          rawAudio = path.join(tmpDir, 'audio.mp4');
          try {
            await download(candidate.audioUrl, rawAudio, { headers: redditHeaders, maxBytes: 20e6 });
          } catch {
            rawAudio = null;
          }
        }
      }

      const rawDuration = await probeDuration(rawVideo);
      duration = rawDuration || Number(candidate.duration) || 0;
      if (duration > maxClip + 4) {
        start = Math.min(Math.round(duration * 0.2), Math.floor(duration - maxClip));
      }

      file = `${base}.mp4`;
      if (candidate.kind === 'gif') {
        await gifToVideo({ input: rawVideo, out: file, maxSeconds: maxClip });
      } else {
        await normalizeVideo({ video: rawVideo, audio: rawAudio, start, out: file, maxSeconds: maxClip });
      }

      const clipDuration = await probeDuration(file);
      duration = clipDuration;
      poster = `${base}.jpg`;
      sheet = `${base}.sheet.jpg`;
      await extractPoster({ clip: file, out: poster, duration: clipDuration });
      await contactSheet({ clip: file, out: sheet, duration: clipDuration });
    }

    const digest = await sha1(file);
    const duplicate = index.items.find((it) => it.sha1 === digest);
    if (duplicate) {
      for (const f of [file, poster, sheet]) if (f) await fs.promises.rm(f, { force: true });
      return { duplicate: duplicate.id };
    }

    return {
      item: {
        id: candidate.id,
        source: candidate.source,
        query: candidate.query,
        title: candidate.title,
        author: candidate.author,
        sourceUrl: candidate.sourceUrl,
        kind: candidate.kind === 'gif' ? 'video' : candidate.kind,
        duration: Math.round((duration || 0) * 10) / 10,
        score: candidate.score ?? null,
        createdAt: candidate.createdAt ?? null,
        addedAt: new Date().toISOString(),
        file: rel(file),
        poster: rel(poster),
        sheet: sheet ? rel(sheet) : null,
        sha1: digest,
        demo: Boolean(candidate.demo),
      },
    };
  } finally {
    await fs.promises.rm(tmpDir, { recursive: true, force: true });
  }
}
