import { existsSync } from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readdir } from 'node:fs/promises';
import { ROOT } from '../config.js';

const exec = promisify(execFile);

export function ytDlpBin() {
  const local = path.join(ROOT, 'bin', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
  return existsSync(local) ? local : 'yt-dlp';
}

function baseArgs() {
  const args = ['--js-runtimes', 'node'];
  if (process.env.YTDLP_COOKIES_FROM_BROWSER) {
    args.push('--cookies-from-browser', process.env.YTDLP_COOKIES_FROM_BROWSER);
  }
  return args;
}

async function runYt(args, timeout) {
  const opts = { maxBuffer: 128 * 1024 * 1024, timeout, windowsHide: true };
  try {
    return await exec(ytDlpBin(), [...baseArgs(), ...args], opts);
  } catch (err) {
    // The bundled onefile exe is large; antivirus scans can delay or briefly lock the first spawn.
    if (err.code === 'ENOENT' || err.code === 'EPERM' || err.code === 'EACCES' || err.killed) {
      await new Promise((r) => setTimeout(r, 800));
      return exec(ytDlpBin(), [...baseArgs(), ...args], opts);
    }
    throw err;
  }
}

function youtubeError(err) {
  if (err.code === 'ENOENT') {
    return new Error('yt-dlp not found — run: npm run setup:ytdlp');
  }
  if (err.killed || err.signal) {
    return new Error('yt-dlp timed out (antivirus scanning the exe is the usual cause)');
  }
  const stderr = String(err.stderr || '');
  if (/Account authentication is required|Could not copy Chrome cookie database|Use --cookies-from-browser/i.test(stderr)) {
    return new Error(
      'Reddit needs your logged-in browser session for videos. Fully close Chrome, set YTDLP_COOKIES_FROM_BROWSER=chrome in .env, and restart the server.'
    );
  }
  if (/Sign in to confirm|not a bot/i.test(stderr)) {
    return new Error(
      'YouTube is bot-checking this network. Close Chrome, then set YTDLP_COOKIES_FROM_BROWSER=chrome in .env and retry.'
    );
  }
  if (/HTTP Error 429/.test(stderr)) {
    return new Error('YouTube rate-limited this network (429). Wait a few minutes or add YTDLP_COOKIES_FROM_BROWSER.');
  }
  return err;
}

export async function youtubeSearch(query, { count }) {
  let stdout;
  try {
    ({ stdout } = await runYt(['--flat-playlist', '--no-warnings', '-J', `ytsearch${count * 2}:${query}`], 180_000));
  } catch (err) {
    throw new Error(`yt-dlp search failed — ${youtubeError(err).message.split('\n')[0]}`);
  }

  const entries = JSON.parse(stdout).entries ?? [];
  return entries
    .filter((e) => e?.id)
    .map((e) => ({
      id: `youtube:${e.id}`,
      source: 'youtube',
      query,
      title: e.title || '(untitled)',
      author: e.channel || e.uploader || '',
      sourceUrl: `https://www.youtube.com/watch?v=${e.id}`,
      kind: 'video',
      mediaUrl: null,
      duration: Number(e.duration) || null,
      score: e.view_count ?? null,
      createdAt: null,
      youtubeId: e.id,
    }));
}

export async function ytDlpDownloadVideo(url, { tmpDir, timeout = 600_000 }) {
  try {
    await runYt([
      '--no-playlist',
      '--no-warnings',
      '--quiet',
      '--no-progress',
      '--retries', '2',
      '-f', 'bv*[height<=720][ext=mp4]+ba[ext=m4a]/bv*[height<=720]+ba/b[height<=720]/b',
      '--merge-output-format', 'mp4',
      '-o', path.join(tmpDir, 'clip.%(ext)s'),
      url,
    ], timeout);
  } catch (err) {
    throw youtubeError(err);
  }

  const mp4 = (await readdir(tmpDir)).find((f) => f.endsWith('.mp4'));
  if (!mp4) throw new Error('yt-dlp produced no mp4 (post may be removed or region-locked)');
  return path.join(tmpDir, mp4);
}

export async function youtubeDownloadClip(candidate, { tmpDir, maxSeconds }) {
  const duration = candidate.duration || 0;
  let start = 0;
  let end = maxSeconds;
  if (duration > maxSeconds + 4) {
    start = Math.min(Math.round(duration * 0.2), Math.floor(duration - maxSeconds));
    end = start + maxSeconds;
  } else if (duration) {
    end = Math.max(1, Math.floor(duration));
  }

  try {
    await runYt([
      '--no-playlist',
      '--no-warnings',
      '--quiet',
      '--no-progress',
      '--retries', '2',
      '-f', 'bv*[height<=720][ext=mp4]+ba[ext=m4a]/bv*[height<=720]+ba/b[height<=720]/b',
      '--download-sections', `*${start}-${end}`,
      '--merge-output-format', 'mp4',
      '-o', path.join(tmpDir, 'clip.%(ext)s'),
      candidate.sourceUrl,
    ], 600_000);
  } catch (err) {
    throw youtubeError(err);
  }

  const mp4 = (await readdir(tmpDir)).find((f) => f.endsWith('.mp4'));
  if (!mp4) throw new Error('yt-dlp produced no mp4 (video may be age/region restricted)');
  return path.join(tmpDir, mp4);
}
