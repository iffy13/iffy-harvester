import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './config.js';

export async function setupYtDlp() {
  const isWin = process.platform === 'win32';
  const url = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp${isWin ? '.exe' : ''}`;
  const dest = path.join(ROOT, 'bin', isWin ? 'yt-dlp.exe' : 'yt-dlp');
  await fs.promises.mkdir(path.dirname(dest), { recursive: true });

  console.log(`downloading yt-dlp → ${dest}`);
  const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(180_000) });
  if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  await fs.promises.writeFile(dest, buf);
  if (!isWin) await fs.promises.chmod(dest, 0o755);
  console.log(`ok — ${(buf.length / 1e6).toFixed(1)} MB`);
}
