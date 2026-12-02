#!/usr/bin/env node
/**
 * Post-build compliance gate. Runs against dist/ the way a crawler sees it.
 *
 * Usage: npm run build && npm run check
 */
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const html = await readFile(join(ROOT, 'dist/index.html'), 'utf8');
const robotsTxt = await readFile(join(ROOT, 'dist/robots.txt'), 'utf8');
const catalogue = JSON.parse(await readFile(join(ROOT, 'data/catalog.json'), 'utf8'));
const site = JSON.parse(await readFile(join(ROOT, 'data/site.json'), 'utf8'));
const pagesData = JSON.parse(await readFile(join(ROOT, 'data/pages.json'), 'utf8'));
const { existsSync } = await import('node:fs');

const fails = [];
const warns = [];
const pass = [];
const ok = (m) => pass.push(m);
const bad = (m) => fails.push(m);
const warn = (m) => warns.push(m);

const eur = (n) => '€' + Number(n).toLocaleString('en-US');
const text = (s) => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').trim();

const live = catalogue.products.filter((p) => p.publishStatus !== 'blocked' &&
  (!site.publishing.approvedSkus.length || site.publishing.approvedSkus.includes(p.sku)));

/* ------------------------------------------------------------ structure */

const h1 = [...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)];
h1.length === 1 ? ok('exactly one <h1>') : bad(`found ${h1.length} <h1> elements`);

const h2s = [...html.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/g)].map((m) => text(m[1]).toLowerCase());
const requiredH2 = [
  'seasonal offers',
  'stock clearance',
  'deal finder',
  'compare the models',
  'how to choose a model',
  'offer details',
  'frequently asked questions',
  'about'
];
for (const needle of requiredH2) {
  h2s.some((s) => s.includes(needle)) ? ok(`H2 present: ${needle}`) : bad(`missing H2: ${needle}`);
}

const h1Text = h1.length ? text(h1[0][1]).toLowerCase() : '';
h1Text.includes('agm') && h1Text.includes('offer')
  ? ok('the h1 is the offer title')
  : bad('the h1 does not read as the offer title: ' + h1Text.slice(0, 60));

if (h2s.some((s) => s.includes('ready for'))) warn('the hero slogan is duplicated as an h2');
else ok('the hero slogan is not duplicated as a heading');

const h3s = [...html.matchAll(/<h3[^>]*>([\s\S]*?)<\/h3>/g)].map((m) => text(m[1]));
h3s.length ? ok(`${h3s.length} <h3> headings`) : bad('no <h3> headings');

/* --------------------------------------------------------------- content */

const cards = (html.match(/<article class="ag-card"/g) || []).length;
cards === live.length ? ok(`${cards} product cards rendered`) : bad(`cards ${cards} != live products ${live.length}`);

const rows = (html.match(/<tr data-sku=/g) || []).length;
rows === live.length ? ok(`${rows} comparison rows`) : bad(`comparison rows ${rows} != ${live.length}`);

for (const p of live) {
  if (!h3s.includes(p.name)) bad(`product name not an <h3>: ${p.name}`);
  if (!html.includes(eur(p.price))) bad(`${p.name}: current price ${eur(p.price)} not found`);
  if (!html.includes(eur(p.oldPrice))) bad(`${p.name}: previous price ${eur(p.oldPrice)} not found`);
}
ok('every live product name is a heading with its two prices in the HTML');

for (const p of catalogue.products) {
  if (p.publishStatus === 'blocked') {
    if (html.includes(p.name)) bad(`blocked product leaked into HTML: ${p.name}`);
    if (html.includes(p.url)) bad(`blocked product URL present: ${p.url}`);
  }
}
ok('blocked SKUs absent by name and by URL');

/* ---------------------------------------------------------------- groups */

const groups = [...html.matchAll(/<details class="ag-group"[^>]*>\s*<summary>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/g)];
groups.length ? ok(`${groups.length} product groups`) : bad('no product groups rendered');
if (groups.length && !/class="ag-group" open/.test(html)) bad('no product group is open by default');

for (const g of groups) {
  const label = text(g[1]);
  const declared = Number((label.match(/\((\d+) model/) || [])[1]);
  const actual = (g[2].match(/<article class="ag-card"/g) || []).length;
  declared === actual
    ? ok(`group "${label.replace(/\s+/g, ' ')}" declares and contains ${actual}`)
    : bad(`group "${label}" declares ${declared} but contains ${actual} cards`);
}

/* --------------------------------------------------------------- sections */

for (const sec of site.sections) {
  const list = live.filter((p) => p.section === sec.id);
  if (!list.length) { warn(`section "${sec.id}" has no live products`); continue; }
  const saving = Math.max(...list.map((p) => p.saving));
  const shown = `${sec.title.toLowerCase()}`;
  h2s.some((s) => s.includes(shown)) ? ok(`section heading present: ${sec.title}`) : bad(`missing section heading: ${sec.title}`);
  html.includes(`Save up to ${eur(saving)}`)
    ? ok(`section "${sec.id}" states save up to ${eur(saving)} (real maximum)`)
    : bad(`section "${sec.id}" does not state save up to ${eur(saving)}`);
  const hasBannerImg = new RegExp(`id="${sec.id}"[\\s\\S]{0,900}ag-section-banner`).test(html);
  if (sec.banner && !hasBannerImg) bad(`section "${sec.id}" should show its campaign creative`);
  if (sec.banner) ok(`section "${sec.id}" shows the campaign creative`);
  if (!sec.banner) ok(`section "${sec.id}" uses the gradient banner panel`);
}

/* --------------------------------------------------- mobile spotlight banner */

const pageCss = await readFile(join(ROOT, 'dist/assets/styles.css'), 'utf8');
const spot = html.indexOf('class="ag-spotlight"');
const h1pos = html.indexOf('<h1');
if (spot === -1) {
  warn('no mobile spotlight creative — the mobile page opens with the gradient hero');
} else {
  spot < h1pos ? ok('the mobile spotlight creative precedes the h1') : bad('the mobile spotlight is not the first block in main');
  const spotBlock = html.slice(spot, spot + 1200);
  const heroArt = /assets\/img\/campaign\/.+\.jpg/.test(spotBlock);
  heroArt ? ok('the mobile spotlight uses campaign creative') : bad('the mobile spotlight has no campaign image');
  /href="#agm-|href="#[a-z-]+"/.test(spotBlock) ? ok('the mobile spotlight links to its offer section') : bad('the mobile spotlight has no CTA');
  if (/\.ag-spotlight \{ display: none; \}/.test(pageCss) && /\.has-spotlight \.ag-spotlight \{[\s\S]{0,80}display: block/.test(pageCss)) {
    ok('the spotlight is mobile-only (hidden above 700px, shown below)');
  } else bad('the spotlight visibility rules are missing');
  if (/\.has-spotlight \.ag-hero-mobile \{ display: none; \}/.test(pageCss)) ok('the gradient hero steps aside when a spotlight exists');
  else warn('the gradient hero still renders with a spotlight');
  if (/\.has-spotlight \.ag-section--spotlighted \.ag-section-banner \{ display: none; \}/.test(pageCss)) {
    ok('the same photograph is not repeated inside the section on mobile');
  } else warn('the spotlighted photograph appears twice on mobile');
}

/* ------------------------------------------------------------ link policy */

const ctaLinks = [...html.matchAll(/<a [^>]*data-cta[^>]*>/g)].map((m) => m[0]);
ctaLinks.length ? ok(`${ctaLinks.length} outbound CTA links`) : bad('no data-cta outbound links');
let sponsored = 0, utmOk = 0;
for (const a of ctaLinks) {
  if (/rel="[^"]*sponsored[^"]*"/.test(a)) sponsored++;
  if (['utm_source=affiliate_landing', 'utm_medium=referral', 'utm_campaign=', 'utm_content='].every((p) => a.includes(p))) utmOk++;
}
sponsored === ctaLinks.length ? ok('every CTA has rel="sponsored"') : bad(`${ctaLinks.length - sponsored} CTA(s) missing rel="sponsored"`);
utmOk === ctaLinks.length ? ok('every CTA carries all four UTM parameters') : bad(`${ctaLinks.length - utmOk} CTA(s) missing UTM parameters`);
if (/noopener/.test(html)) ok('noopener present on outbound links'); else bad('noopener missing');
if (!/meta http-equiv="refresh"/i.test(html)) ok('no meta refresh'); else bad('page contains a meta refresh');
if (!/window\.location|location\.replace|location\.href\s*=/.test(html)) ok('no script-driven redirect'); else bad('script-driven redirect found');
if (!/User-agent: (Googlebot|AdsBot)/i.test(robotsTxt)) ok('robots.txt does not single out Googlebot/AdsBot');
else bad('robots.txt references Googlebot/AdsBot');

/* ------------------------------------------------------------------ faq */

const faq = [...html.matchAll(/<details class="ag-faq"([^>]*)>/g)];
faq.length ? ok(`${faq.length} FAQ items`) : bad('no FAQ <details> elements');
if (faq.some((d) => /\bopen\b/.test(d[1]))) bad('a FAQ item ships expanded');
else ok('all FAQ items start closed');
if (!/<details class="ag-faq">\s*<summary>[^<]+<\/summary>\s*<p>/.test(html)) warn('FAQ markup differs from the expected summary/paragraph shape');
else ok('FAQ uses native details/summary with visible question text');

/* ------------------------------------------------------------ disclosure */

if (/affiliate disclosure/i.test(html)) ok('affiliate disclosure present'); else bad('no affiliate disclosure');
if (/\[AFFILIATE LEGAL ENTITY\]/.test(html)) warn('affiliate legal entity is still a placeholder');
if (/\[AFFILIATE SITE NAME\]/.test(html)) warn('affiliate site name is still a placeholder');
if (/\[PRIVACY POLICY URL\]/.test(html)) warn('privacy policy URL is still a placeholder');
if (/completed on AGM EU|handled by AGM EU/i.test(html)) ok('page states purchases complete on AGM EU');
else bad('page does not state where the purchase happens');

/* --------------------------------------------------------- json-ld checks */

const ld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
ld.length === 1 ? ok('one JSON-LD block') : bad(`${ld.length} JSON-LD blocks`);
let graph = null;
try { graph = JSON.parse(ld[0][1])['@graph']; ok('JSON-LD parses'); }
catch (e) { bad('JSON-LD does not parse: ' + e.message); }
if (graph) {
  ok('JSON-LD types: ' + graph.map((n) => [].concat(n['@type']).join('+')).join(', '));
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
    /utm_/.test(JSON.stringify(list.itemListElement)) ? bad('ItemList URLs contain tracking parameters') : ok('ItemList URLs are clean');
    const names = list.itemListElement.map((li) => li.item.name);
    live.every((p) => names.includes(p.name)) ? ok('every visible product appears in the ItemList') : bad('ItemList is missing visible products');
  }
}

/* ------------------------------------------------- no build/tech forensics */

if (/Build \d{4}-\d{2}-\d{2}/.test(html)) bad('visible build timestamp in the HTML'); else ok('no build stamp on the page');
if (/offer snapshot/i.test(html)) bad('"offer snapshot" wording still visible'); else ok('no snapshot wording on the page');
if (/snapshot \d{4}-\d{2}-\d{2}/i.test(html)) bad('visible snapshot date in the HTML'); else ok('no snapshot date on the page');
if (/build-report|dist\/|node_modules/i.test(html)) bad('build-path references in the HTML'); else ok('no build paths in the HTML');

const brand = site.affiliate.siteName;
const brandHits = (html.match(new RegExp(brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length;
brandHits >= 3 ? ok(`site name "${brand}" appears in ${brandHits} places`) : bad(`site name "${brand}" appears only ${brandHits} time(s)`);
if (/\[AFFILIATE SITE NAME\]|\[AFFILIATE LEGAL ENTITY\]/.test(html)) bad('a site-name or legal-entity placeholder is still rendered');
else ok('site name and operator name are filled in');

/* ------------------------------------------------------------ legal pages */

const legalHtml = {};
for (const page of pagesData.pages) {
  const file = join(ROOT, 'dist', `${page.slug}.html`);
  if (!existsSync(file)) { bad(`legal page not built: /${page.slug}`); continue; }
  const doc = await readFile(file, 'utf8');
  legalHtml[page.slug] = doc;

  const pageH1 = [...doc.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => text(m[1]));
  pageH1.length === 1 && pageH1[0] === page.title
    ? ok(`/${page.slug}: single h1 "${page.title}"`)
    : bad(`/${page.slug}: h1 is ${JSON.stringify(pageH1)}`);

  const wantCanonical = `https://${site.affiliate.domain}/${page.slug}`;
  doc.includes(`rel="canonical" href="${wantCanonical}"`)
    ? ok(`/${page.slug}: canonical ${wantCanonical}`)
    : bad(`/${page.slug}: canonical missing or wrong`);

  const words = text(doc.replace(/<script[\s\S]*?<\/script>/g, ' ')).split(/\s+/).filter(Boolean).length;
  words > 250 ? ok(`/${page.slug}: ${words} words of policy text`) : warn(`/${page.slug}: only ${words} words`);

  doc.includes(pagesData.email) ? ok(`/${page.slug}: contact email present`) : bad(`/${page.slug}: no contact email`);
  doc.includes('href="/"') ? ok(`/${page.slug}: links back to the offers`) : bad(`/${page.slug}: no link back`);
  const navMatch = doc.match(/class="ag-legal-nav"[\s\S]*?<\/nav>/);
  const navLinks = navMatch ? (navMatch[0].match(/href="\/[a-z-]+"/g) || []).length : 0;
  navLinks === pagesData.pages.length
    ? ok(`/${page.slug}: policy nav links all ${navLinks} pages`)
    : bad(`/${page.slug}: policy nav has ${navLinks} of ${pagesData.pages.length} links`);
  /noindex,follow/.test(doc) === /noindex,follow/.test(html)
    ? ok(`/${page.slug}: robots matches the offer page`)
    : bad(`/${page.slug}: robots directive differs from the offer page`);
  if (/\[[A-Z][A-Z0-9 _]{3,}\]/.test(doc)) bad(`/${page.slug}: unresolved placeholder in the output`);
}

ok(`${Object.keys(legalHtml).length} of ${pagesData.pages.length} legal pages built`);

/* the offer page must link to every one of them */
for (const page of pagesData.pages) {
  html.includes(`href="/${page.slug}"`)
    ? ok(`offer page links to /${page.slug}`)
    : bad(`offer page does not link to /${page.slug}`);
}
html.includes(`href="${site.affiliate.contactUrl}"`)
  ? ok('offer page links to the contact page')
  : bad('offer page does not link to the contact page');
if (/ag-about__text/.test(pageCss) && /font-style: italic/.test(pageCss)) ok('the closing About note is set small and italic');
else bad('the About note styling is missing');

/* every internal link on every page must resolve to a built file */
const allDocs = [['/', html], ...Object.entries(legalHtml).map(([slug, doc]) => [`/${slug}`, doc])];
const broken = new Set();
for (const [where, doc] of allDocs) {
  for (const m of doc.matchAll(/href="(\/[^"#?]*)/g)) {
    const href = m[1];
    if (href === '/') continue;
    const clean = href.replace(/\/$/, '');
    const candidates = [
      join(ROOT, 'dist', clean),
      join(ROOT, 'dist', `${clean}.html`),
      join(ROOT, 'dist', clean, 'index.html')
    ];
    if (!candidates.some((p) => existsSync(p))) broken.add(`${where} -> ${href}`);
  }
}
broken.size === 0
  ? ok('every internal link resolves to a built file')
  : bad(`broken internal links: ${[...broken].join(', ')}`);

if (/\[CONTACT EMAIL\]|\[PRIVACY POLICY URL\]|\[CONTACT URL\]/.test(html)) bad('offer page still shows a URL or email placeholder');
else ok('no URL or email placeholders on the offer page');

/* ---------------------------------------------------------- housekeeping */

if (/\{\{[A-Z0-9_]+\}\}/.test(html)) bad('template placeholder left in output'); else ok('no template placeholders left');
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
dup.length ? bad('duplicate ids: ' + [...new Set(dup)].join(', ')) : ok('no duplicate element ids');
if (!/<html lang="en"/.test(html)) bad('html lang missing');
if (!/name="viewport"/.test(html)) bad('viewport meta missing');
if (/http:\/\//.test(html)) bad('page references an insecure http:// URL');
if (/(?:^|["\s])card(?:["\s])/.test((html.match(/class="[^"]*"/g) || []).join(' '))) warn('legacy .card class still in markup');
else ok('no legacy card classes in markup');
if (!/ag-hero-mobile/.test(html)) warn('mobile gradient hero block missing');

const age = (Date.now() - new Date(catalogue.campaign.snapshotDate).getTime()) / 86400000;
if (age > 30) warn(`price snapshot is ${Math.round(age)} days old — re-verify before launch`);
else ok(`price snapshot ${Math.round(age)} days old`);

/* ------------------------------------------------------------- reporting */

console.log('\npassed:');
pass.forEach((m) => console.log('  ✓ ' + m));
if (warns.length) { console.log('\nwarnings:'); warns.forEach((m) => console.log('  ! ' + m)); }
if (fails.length) {
  console.log('\nfailed:');
  fails.forEach((m) => console.log('  ✗ ' + m));
  console.log(`\n${fails.length} check(s) failed.\n`);
  process.exit(1);
}
console.log(`\nall ${pass.length} checks passed${warns.length ? `, ${warns.length} warning(s)` : ''}.\n`);
