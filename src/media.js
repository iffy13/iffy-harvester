import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);

function run(args, timeout = 180_000) {
  return exec('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], {
    maxBuffer: 32 * 1024 * 1024,
    timeout,
    windowsHide: true,
  });
}

const SCALE = 'scale=min(1280\\,iw):-2';
const ENCODE = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p'];

export async function probeDuration(file) {
  try {
    const { stdout } = await exec(
      'ffprobe',
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', file],
      { timeout: 30_000, windowsHide: true }
    );
    return Number(JSON.parse(stdout)?.format?.duration) || 0;
  } catch {
    return 0;
  }
}

export async function normalizeVideo({ video, audio = null, start = 0, out, maxSeconds }) {
  const args = [];
  if (start > 0) args.push('-ss', String(start));
  args.push('-i', video);
  if (audio) {
    if (start > 0) args.push('-ss', String(start));
    args.push('-i', audio);
  }
  args.push('-t', String(maxSeconds), '-map', '0:v:0');
  if (audio) args.push('-map', '1:a:0');
  args.push(
    '-vf', SCALE,
    '-r', '30',
    ...ENCODE,
    ...(audio ? ['-c:a', 'aac', '-b:a', '128k'] : ['-an']),
    '-movflags', '+faststart',
    out
  );
  await run(args);
}

export async function gifToVideo({ input, out, maxSeconds }) {
  await run([
    '-stream_loop', '2',
    '-i', input,
    '-t', String(maxSeconds),
    '-vf', SCALE,
    '-r', '30',
    ...ENCODE,
    '-movflags', '+faststart',
    out,
  ]);
}

export async function normalizeImage({ input, out }) {
  await run(['-i', input, '-vf', SCALE, '-frames:v', '1', '-q:v', '3', out]);
}

export async function extractPoster({ clip, out, duration }) {
  const t = Math.min(1.5, Math.max(0, (duration || 2) / 2));
  await run(['-ss', String(t), '-i', clip, '-frames:v', '1', '-q:v', '3', out]);
}

export async function contactSheet({ clip, out, duration }) {
  const dur = Math.max(duration || 0, 0.5);
  const [cols, rows] = dur > 15 ? [5, 4] : [4, 3];
  const frames = cols * rows;
  const fps = Math.min(8, Math.max(0.1, (frames + 1) / dur));
  await run([
    '-i', clip,
    '-vf', `fps=${fps},scale=320:-2,tile=${cols}x${rows}:padding=6:margin=10:color=0x101216`,
    '-frames:v', '1',
    '-q:v', '3',
    out,
  ]);
}

export async function makeDemoClip({ out, pattern, seconds, freq }) {
  await run([
    '-f', 'lavfi', '-i', `${pattern}=size=960x540:rate=30`,
    '-f', 'lavfi', '-i', `sine=frequency=${freq}:sample_rate=44100`,
    '-t', String(seconds),
    ...ENCODE,
    '-c:a', 'aac', '-b:a', '128k',
    '-shortest',
    '-movflags', '+faststart',
    out,
  ]);
}
