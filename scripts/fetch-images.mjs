#!/usr/bin/env node
/**
 * Downloads the official AGM product images into src/assets/img/<sku>.jpg.
 *
 * RUN THIS ONLY IF AGM HAS GRANTED WRITTEN PERMISSION to host their product
 * images on the affiliate domain. Without that permission the page keeps
 * hotlinking the official URLs (site.json -> images.strategy: "remote").
 *
 *   npm run fetch-images
 *   # then set "strategy": "local" in data/site.json and rebuild
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const OUT = join(ROOT, 'src/assets/img');
const catalogue = JSON.parse(await readFile(join(ROOT, 'data/catalog.json'), 'utf8'));
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

await mkdir(OUT, { recursive: true });

let ok = 0;
const failed = [];
for (const p of catalogue.products) {
  if (p.publishStatus === 'blocked') {
    console.log(`skip ${p.sku} (blocked)`);
    continue;
  }
  const res = await fetch(p.image, {
    headers: { 'User-Agent': UA, Referer: 'https://www.agmglobalvision.eu/', Accept: 'image/avif,image/webp,image/jpeg,*/*' }
  });
  const type = res.headers.get('content-type') || '';
  if (!res.ok || !type.startsWith('image/')) {
    failed.push(`${p.sku}: HTTP ${res.status} ${type}`);
    continue;
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 4000) {
    failed.push(`${p.sku}: suspiciously small file (${buf.length} bytes)`);
    continue;
  }
  await writeFile(join(OUT, `${p.sku}.jpg`), buf);
  console.log(`✓ ${p.sku} ${(buf.length / 1024).toFixed(0)} kB`);
  ok++;
}

console.log(`\n${ok} image(s) written to src/assets/img/`);
if (failed.length) {
  console.error('failed:\n  ' + failed.join('\n  '));
  process.exitCode = 1;
}
console.log('Next: set data/site.json -> images.strategy to "local" and run npm run verify.');
