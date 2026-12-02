import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { runSearch } from './search.js';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

const jobs = new Map();
let activeJobId = null;

function sendJson(res, code, body) {
  const data = JSON.stringify(body);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
  });
  res.end(data);
}

function readBody(req, limit = 100_000) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function startJob(query, body) {
  const id = crypto.randomUUID();
  const job = { id, query, status: 'running', events: [], summary: null, error: null };
  jobs.set(id, job);
  activeJobId = id;

  runSearch(query, { count: body.count, sources: body.sources, minScore: body.minScore }, (event) => {
    job.events.push(event);
    if (job.events.length > 300) job.events.shift();
  })
    .then((summary) => {
      job.status = 'done';
      job.summary = summary;
    })
    .catch((err) => {
      job.status = 'error';
      job.error = err.message.split('\n')[0];
    })
    .finally(() => {
      if (activeJobId === id) activeJobId = null;
    });

  return job;
}

export function startServer(root, port) {
  const resolvedRoot = path.resolve(root);

  const server = http.createServer(async (req, res) => {
    let url;
    let pathname;
    try {
      url = new URL(req.url, 'http://localhost');
      pathname = decodeURIComponent(url.pathname);
    } catch {
      res.writeHead(400).end('bad request');
      return;
    }

    const accessKey = process.env.HARVEST_KEY || '';
    if (accessKey) {
      const given = url.searchParams.get('key');
      const cookie = decodeURIComponent(
        (req.headers.cookie || '').match(/(?:^|;\s*)harvest_key=([^;]+)/)?.[1] ?? ''
      );
      if (given && given !== accessKey) {
        const body = 'wrong key';
        res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': Buffer.byteLength(body) }).end(body);
        return;
      }
      if (given === accessKey && cookie !== accessKey) {
        url.searchParams.delete('key');
        const rest = url.searchParams.toString();
        res.writeHead(302, {
          Location: `${url.pathname}${rest ? `?${rest}` : ''}`,
          'Set-Cookie': `harvest_key=${encodeURIComponent(accessKey)}; Path=/; SameSite=Lax; Max-Age=31536000`,
        }).end();
        return;
      }
      if (cookie !== accessKey) {
        if (pathname.startsWith('/api/')) return sendJson(res, 401, { error: 'locked — open the gallery link with your key' });
        const body = 'this gallery is locked — open the link that includes your key (?key=…)';
        res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': Buffer.byteLength(body) }).end(body);
        return;
      }
    }

    if (pathname === '/api/search' && req.method === 'POST') {
      try {
        const body = JSON.parse((await readBody(req)) || '{}');
        const query = String(body.query ?? '').trim();
        if (!query) return sendJson(res, 400, { error: 'query required' });
        if (activeJobId && jobs.get(activeJobId)?.status === 'running') {
          return sendJson(res, 409, { error: 'a harvest is already running' });
        }
        return sendJson(res, 200, { jobId: startJob(query, body).id });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (pathname === '/api/active' && req.method === 'GET') {
      const job = activeJobId ? jobs.get(activeJobId) : null;
      return sendJson(res, 200, job ? { jobId: job.id, query: job.query } : { jobId: null });
    }

    if (pathname.startsWith('/api/job/') && req.method === 'GET') {
      const job = jobs.get(pathname.slice('/api/job/'.length));
      if (!job) return sendJson(res, 404, { error: 'unknown job' });
      return sendJson(res, 200, {
        status: job.status,
        events: job.events.slice(-12),
        summary: job.summary,
        error: job.error,
      });
    }

    if (pathname.startsWith('/api/')) return sendJson(res, 404, { error: 'not found' });

    if (pathname === '/') pathname = '/gallery.html';

    const file = path.resolve(resolvedRoot, `.${pathname}`);
    if (!file.startsWith(resolvedRoot + path.sep)) {
      res.writeHead(403).end('forbidden');
      return;
    }

    fs.stat(file, (err, stat) => {
      if (err || !stat.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain' }).end('not found');
        return;
      }
      const type = MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
      const range = req.headers.range;

      if (range) {
        const match = /bytes=(\d*)-(\d*)/.exec(range);
        const start = match?.[1] ? Number(match[1]) : 0;
        const end = match?.[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
        if (start >= stat.size || start > end) {
          res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }).end();
          return;
        }
        res.writeHead(206, {
          'Content-Type': type,
          'Content-Length': end - start + 1,
          'Content-Range': `bytes ${start}-${end}/${stat.size}`,
          'Accept-Ranges': 'bytes',
        });
        fs.createReadStream(file, { start, end }).pipe(res);
        return;
      }

      res.writeHead(200, {
        'Content-Type': type,
        'Content-Length': stat.size,
        'Accept-Ranges': 'bytes',
      });
      fs.createReadStream(file).pipe(res);
    });
  });

  server.listen(port, () => {
    console.log(`harvest gallery → http://localhost:${port}`);
    console.log('ctrl+c to stop');
  });
  return server;
}
