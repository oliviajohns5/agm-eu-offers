#!/usr/bin/env node
/**
 * Local preview server for dist/ with the same security headers Vercel applies.
 * Long-cache only the hashed-invariant assets, never the HTML.
 */
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, extname, normalize } from 'node:path';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(dirname(fileURLToPath(import.meta.url))), 'dist');
const PORT = Number(process.env.PORT || 4180);
const HOST = process.env.HOST || '127.0.0.1';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8'
};

const HEADERS = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' https://www.agmglobalvision.eu data:; style-src 'self'; script-src 'self'; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'X-Frame-Options': 'DENY'
};

http.createServer(async (req, res) => {
  let path = decodeURIComponent((req.url || '/').split('?')[0]);
  if (path === '/') path = '/index.html';
  /* Vercel's cleanUrls: /privacy-policy -> privacy-policy.html, /es -> es/index.html */
  if (!extname(path)) {
    const clean = path.replace(/\/+$/, '');
    const candidates = [clean + '.html', (clean || '') + '/index.html', clean + '/index.html'];
    for (const candidate of candidates) {
      try {
        if ((await stat(join(ROOT, candidate))).isFile()) { path = candidate; break; }
      } catch { /* try the next shape */ }
    }
  }
  const file = join(ROOT, normalize(path).replace(/^(\.\.[/\\])+/, ''));

  try {
    const info = await stat(file);
    if (info.isDirectory()) throw new Error('dir');
    const body = await readFile(file);
    const ext = extname(file).toLowerCase();
    res.writeHead(200, {
      ...HEADERS,
      'Content-Type': TYPES[ext] || 'application/octet-stream',
      'Content-Length': body.length,
      /* filenames are not content-hashed, so only the fonts may be cached hard */
      'Cache-Control': ext === '.html'
        ? 'public, max-age=0, must-revalidate'
        : (file.includes('/fonts/') ? 'public, max-age=31536000, immutable' : 'public, max-age=0, must-revalidate')
    });
    res.end(body);
  } catch {
    try {
      const body = await readFile(join(ROOT, '404.html'));
      res.writeHead(404, { ...HEADERS, 'Content-Type': 'text/html; charset=utf-8' });
      res.end(body);
    } catch {
      res.writeHead(404, HEADERS);
      res.end('not found');
    }
  }
}).listen(PORT, HOST, () => {
  console.log(`preview: http://${HOST}:${PORT}/`);
});
