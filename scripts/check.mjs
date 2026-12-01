#!/usr/bin/env node
/**
 * Post-build compliance gate. Runs against dist/ the way a crawler sees it:
 * no duplicate IDs, one H1, closed-by-default FAQ, sponsored links with UTMs,
 * valid JSON-LD that matches the visible catalogue, no weapon-mounted products,
 * no price that disagrees with the catalogue, no leftover template markers.
 *
 * Usage: npm run build && npm run check
 */
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const html = await readFile(join(ROOT, 'dist/index.html'), 'utf8');
const catalogue = JSON.parse(await readFile(join(ROOT, 'data/catalog.json'), 'utf8'));
const site = JSON.parse(await readFile(join(ROOT, 'data/site.json'), 'utf8'));

const fails = [];
const warns = [];
const pass = [];
const ok = (m) => pass.push(m);
const bad = (m) => fails.push(m);
const warn = (m) => warns.push(m);

/* ------------------------------------------------------------ structure */

const h1 = [...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)];
h1.length === 1 ? ok('exactly one <h1>') : bad(`found ${h1.length} <h1> elements`);

const h2s = [...html.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/g)].map((m) => m[1]
  .replace(/<[^>]+>/g, '')
  .replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ')
  .trim());
const requiredH2 = [
  'Seasonal Offers Save Up to €670',
  'Selected Thermal Monoculars',
  'Thermal & digital binoculars'.toLowerCase(),
  'Compare the Models',
  'How to Choose a Model',
  'Offer Details',
  'Frequently Asked Questions',
  'About This Affiliate Website'
];
const h2lower = h2s.map((s) => s.toLowerCase());
requiredH2.forEach((needle) => {
  const hit = h2lower.some((s) => s.includes(needle.toLowerCase()) || needle.toLowerCase().includes(s));
  hit ? ok(`H2 present: ${needle}`) : bad(`missing H2: ${needle}`);
});

if (!/<\/h2>[\s\S]*<h3/.test(html)) bad('no <h3> after an <h2>');
const h3 = [...html.matchAll(/<h3[^>]*>/g)].length;
h3 ? ok(`${h3} <h3> headings`) : bad('no <h3> headings');

/* --------------------------------------------------------------- content */

const live = catalogue.products.filter((p) => p.publishStatus !== 'blocked' &&
  (!site.publishing.approvedSkus.length || site.publishing.approvedSkus.includes(p.sku)));

const cardCount = (html.match(/<article class="card"/g) || []).length;
cardCount === live.length ? ok(`${cardCount} product cards rendered`) : bad(`cards ${cardCount} != live products ${live.length}`);

const tableRows = (html.match(/<tr data-sku=/g) || []).length;
tableRows === live.length ? ok(`${tableRows} comparison rows`) : bad(`comparison rows ${tableRows} != ${live.length}`);

for (const p of catalogue.products) {
  const isLive = live.includes(p);
  const appears = html.includes(p.name);
  if (isLive && !appears) bad(`live product missing from HTML: ${p.name}`);
  if (!isLive && p.publishStatus === 'blocked') {
    if (appears) bad(`blocked product leaked into HTML: ${p.name}`);
    if (html.includes(p.url)) bad(`blocked product URL present: ${p.url}`);
  }
  if (isLive) {
    const now = '€' + p.price.toLocaleString('en-US');
    const was = '€' + p.oldPrice.toLocaleString('en-US');
    if (!html.includes(now)) bad(`${p.name}: current price ${now} not found`);
    if (!html.includes(was)) bad(`${p.name}: previous price ${was} not found`);
  }
}

/* ------------------------------------------------------------ link policy */

const ctaLinks = [...html.matchAll(/<a [^>]*data-cta[^>]*>/g)].map((m) => m[0]);
ctaLinks.length ? ok(`${ctaLinks.length} outbound CTA links`) : bad('no data-cta outbound links');

let sponsored = 0, utmOk = 0;
for (const a of ctaLinks) {
  if (/rel="[^"]*sponsored[^"]*"/.test(a)) sponsored++;
  const params = ['utm_source=affiliate_landing', 'utm_medium=referral', 'utm_campaign=', 'utm_content='];
  if (params.every((p) => a.includes(p))) utmOk++;
}
sponsored === ctaLinks.length ? ok('every CTA has rel="sponsored"') : bad(`${ctaLinks.length - sponsored} CTA(s) missing rel="sponsored"`);
utmOk === ctaLinks.length ? ok('every CTA carries all four UTM parameters') : bad(`${ctaLinks.length - utmOk} CTA(s) missing UTM parameters`);

if (/rel="[^"]*noopener/.test(html)) ok('noopener present on outbound links'); else bad('noopener missing');
if (!/wa\.me|calendly|autoredirect|meta http-equiv="refresh"/i.test(html)) ok('no meta refresh / auto-redirect'); else bad('page contains an automatic redirect');
if (!/window\.location|location\.replace|location\.href\s*=/.test(html)) ok('no script-driven redirect'); else bad('script-driven redirect found');
if (!/User-agent: (Googlebot|AdsBot)/i.test(await readFile(join(ROOT, 'dist/robots.txt'), 'utf8'))) ok('robots.txt does not single out Googlebot/AdsBot');
else bad('robots.txt references Googlebot/AdsBot');

/* ------------------------------------------------------------------ faq */

const details = [...html.matchAll(/<details([^>]*)>/g)];
details.length ? ok(`${details.length} FAQ items`) : bad('no FAQ <details> elements');
if (details.some((d) => /\bopen\b/.test(d[1]))) bad('a FAQ item ships expanded (must start closed)');
else ok('all FAQ items start closed');
if (!/<details>\s*<summary>[^<]+<\/summary>\s*<p>/.test(html)) warn('FAQ markup differs from the expected summary/paragraph shape');
else ok('FAQ uses native details/summary with visible question text');

/* ------------------------------------------------------------ disclosure */

if (/affiliate disclosure/i.test(html)) ok('affiliate disclosure present'); else bad('no affiliate disclosure');
if (/\[AFFILIATE LEGAL ENTITY\]/.test(html)) warn('affiliate legal entity is still a placeholder');
if (/\[AFFILIATE SITE NAME\]/.test(html)) warn('affiliate site name is still a placeholder');
if (/\[PRIVACY POLICY URL\]/.test(html)) warn('privacy policy URL is still a placeholder');
if (/handled by AGM EU|completed on AGM EU/i.test(html)) ok('page states purchases complete on AGM EU');
else bad('page does not state where the purchase happens');

/* --------------------------------------------------------- json-ld checks */

const ldBlocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
ldBlocks.length === 1 ? ok('one JSON-LD block') : bad(`${ldBlocks.length} JSON-LD blocks`);
let graph = null;
try {
  graph = JSON.parse(ldBlocks[0][1])['@graph'];
  ok('JSON-LD parses');
} catch (e) {
  bad('JSON-LD does not parse: ' + e.message);
}
if (graph) {
  const types = graph.map((n) => [].concat(n['@type']).join('+'));
  ok('JSON-LD types: ' + types.join(', '));
  if (graph.some((n) => [].concat(n['@type']).some((t) => ['Product', 'Offer', 'AggregateOffer', 'FAQPage'].includes(t)))) {
    bad('JSON-LD contains merchant or FAQPage markup');
  } else ok('no Product / Offer / AggregateOffer / FAQPage markup');
  const list = graph.find((n) => [].concat(n['@type']).includes('ItemList'));
  if (!list) bad('no ItemList in JSON-LD');
  else {
    list.numberOfItems === live.length
      ? ok(`ItemList numberOfItems matches the ${live.length} rendered products`)
      : bad(`ItemList numberOfItems ${list.numberOfItems} != ${live.length}`);
    if (list.itemListElement.length !== list.numberOfItems) bad('ItemList element count != numberOfItems');
    const withUtm = list.itemListElement.filter((li) => /utm_/.test(li.item.url));
    withUtm.length ? bad(`${withUtm.length} ItemList URLs contain tracking parameters`) : ok('ItemList URLs are clean');
    const names = list.itemListElement.map((li) => li.item.name);
    const visible = live.every((p) => names.includes(p.name));
    visible ? ok('every visible product appears in the ItemList') : bad('ItemList is missing visible products');
  }
}

/* ---------------------------------------------------------- housekeeping */

if (/\{\{[A-Z0-9_]+\}\}/.test(html)) bad('template placeholder left in output');
else ok('no template placeholders left');
const dupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
const dup = dupIds.filter((id, i) => dupIds.indexOf(id) !== i);
dup.length ? bad('duplicate ids: ' + [...new Set(dup)].join(', ')) : ok('no duplicate element ids');

if (!/<html lang="en"/.test(html)) bad('html lang missing');
if (!/name="viewport"/.test(html)) bad('viewport meta missing');
if (!/loading="lazy"/.test(html)) warn('product images are not lazy-loaded');
if (/http:\/\//.test(html)) bad('page references an insecure http:// URL');

/* price snapshot freshness */
const age = (Date.now() - new Date(catalogue.campaign.snapshotDate).getTime()) / 86400000;
if (age > 30) warn(`price snapshot is ${Math.round(age)} days old — re-verify before launch`);
else ok(`price snapshot ${Math.round(age)} days old`);

/* ------------------------------------------------------------- reporting */

console.log('\npassed:');
pass.forEach((m) => console.log('  ✓ ' + m));
if (warns.length) {
  console.log('\nwarnings:');
  warns.forEach((m) => console.log('  ! ' + m));
}
if (fails.length) {
  console.log('\nfailed:');
  fails.forEach((m) => console.log('  ✗ ' + m));
  console.log(`\n${fails.length} check(s) failed.\n`);
  process.exit(1);
}
console.log(`\nall ${pass.length} checks passed${warns.length ? `, ${warns.length} warning(s)` : ''}.\n`);
