#!/usr/bin/env node
/**
 * Post-build compliance gate for every locale. Runs against dist/ the way a
 * crawler sees it. Usage: npm run build && npm run check
 */
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const DIST = join(ROOT, 'dist');

const catalogue = JSON.parse(await readFile(join(ROOT, 'data/catalog.json'), 'utf8'));
const site = JSON.parse(await readFile(join(ROOT, 'data/site.json'), 'utf8'));
const css = await readFile(join(DIST, 'assets/styles.css'), 'utf8');
const robotsTxt = await readFile(join(DIST, 'robots.txt'), 'utf8');

const ORDER = ['en', 'es', 'fr', 'de', 'it', 'pl'];
const locales = ORDER
  .filter((code) => existsSync(join(ROOT, `data/i18n/${code}.json`)))
  .map((code) => JSON.parse(readFileSync(join(ROOT, `data/i18n/${code}.json`), 'utf8')));
const base = (site.destination.baseUrl || '').replace(/\/+$/, '');
const en = locales.find((l) => l.code === 'en');

const fails = [];
const warns = [];
const pass = [];
const ok = (m) => pass.push(m);
const bad = (m) => fails.push(m);
const warn = (m) => warns.push(m);
const text = (s) => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const prefix = (loc) => (loc.code === 'en' ? '' : `/${loc.code}`);
const home = (loc) => (loc.code === 'en' ? `${base}/` : `${base}/${loc.code}`);
const landingFile = (loc) => (loc.code === 'en' ? 'index.html' : `${loc.code}/index.html`);
const legalFile = (loc, slug) => (loc.code === 'en' ? `${slug}.html` : `${loc.code}/${slug}.html`);

const live = catalogue.products.filter((p) => p.publishStatus !== 'blocked' &&
  (!site.publishing.approvedSkus.length || site.publishing.approvedSkus.includes(p.sku)));

/* ------------------------------------------------------------------ setup */

if (locales.length !== ORDER.length) bad(`only ${locales.length} of ${ORDER.length} locales built (${locales.map((l) => l.code).join(', ')})`);
else ok(`all ${locales.length} locales present: ${locales.map((l) => l.code).join(' ')}`);

if (site.affiliate.siteName && site.affiliate.siteName.trim()) ok(`site name: ${site.affiliate.siteName}`);
if (site.affiliate.domain && !/agmeuropromo|\[/.test(site.affiliate.domain)) ok(`domain: ${site.affiliate.domain}`);
else bad(`domain not set to the chosen domain: ${site.affiliate.domain}`);

/* --------------------------------------------------------- per-locale gate */

for (const loc of locales) {
  const tag = `[${loc.code}]`;
  const file = join(DIST, landingFile(loc));
  if (!existsSync(file)) { bad(`${tag} landing page missing`); continue; }
  const html = await readFile(file, 'utf8');

  /* metadata */
  html.startsWith('<!doctype html>') ? ok(`${tag} doctype ok`) : bad(`${tag} missing doctype`);
  html.includes(`<html lang="${loc.htmlLang}"`) ? ok(`${tag} html lang="${loc.htmlLang}"`) : bad(`${tag} html lang wrong`);
  const h1 = [...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => text(m[1]));
  h1.length === 1 ? ok(`${tag} single h1`) : bad(`${tag} ${h1.length} h1 elements`);
  h1[0] === text(loc.copy.h1) ? ok(`${tag} h1 matches the locale copy`) : bad(`${tag} h1 mismatch: ${h1[0]}`);

  const title = (html.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '';
  text(title) === text(loc.copy.title) ? ok(`${tag} title matches the locale copy`) : bad(`${tag} title mismatch`);
  if (loc.code !== 'en') {
    text(title) !== text(en.copy.title) ? ok(`${tag} title differs from English`) : bad(`${tag} title is still English`);
    text(h1[0]) !== text(en.copy.h1) ? ok(`${tag} h1 differs from English`) : bad(`${tag} h1 is still English`);
  }

  html.includes(`rel="canonical" href="${home(loc)}"`) ? ok(`${tag} canonical ${home(loc)}`) : bad(`${tag} canonical wrong`);

  const alternates = [...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)"/g)];
  const langs = alternates.map((m) => m[1]);
  const expected = locales.map((l) => l.hreflang).concat('x-default');
  expected.every((l) => langs.includes(l))
    ? ok(`${tag} hreflang covers ${expected.length} locales + x-default`)
    : bad(`${tag} hreflang missing: ${expected.filter((l) => !langs.includes(l)).join(', ')}`);
  const selfAlt = alternates.find((m) => m[1] === loc.hreflang);
  selfAlt && selfAlt[2] === home(loc) ? ok(`${tag} self-referential hreflang`) : bad(`${tag} hreflang self-reference wrong`);
  const xdef = alternates.find((m) => m[1] === 'x-default');
  xdef && xdef[2] === `${base}/` ? ok(`${tag} x-default points at the English page`) : bad(`${tag} x-default wrong`);

  html.includes(`og:locale" content="${loc.ogLocale}"`) ? ok(`${tag} og:locale ${loc.ogLocale}`) : bad(`${tag} og:locale missing`);
  if (loc.code === 'en') /noindex,follow/.test(html) ? ok(`${tag} staging robots`) : bad(`${tag} robots wrong`);

  /* content */
  const cards = (html.match(/<article class="ag-card"/g) || []).length;
  cards === live.length ? ok(`${tag} ${cards} product cards`) : bad(`${tag} cards ${cards} != ${live.length}`);
  const rows = (html.match(/<tr data-sku=/g) || []).length;
  rows === live.length ? ok(`${tag} ${rows} comparison rows`) : bad(`${tag} rows ${rows}`);

  const money = new Intl.NumberFormat(loc.intlLocale, { style: 'currency', currency: catalogue.campaign.currency, maximumFractionDigits: 0 });
  const fmt = (n) => money.format(n).replace(/\u00a0/g, ' ');
  const priceSample = fmt(live[0].price);
  html.includes(priceSample) ? ok(`${tag} prices formatted for ${loc.intlLocale} (e.g. ${priceSample})`) : bad(`${tag} price format ${priceSample} not found`);
  html.includes(fmt(Math.max(...live.map((p) => p.saving))))
    ? ok(`${tag} largest saving printed in locale format`) : bad(`${tag} largest saving missing`);

  /* localization leakage: any English string the locale translated must not appear */
  const pairs = [
    ['copy.h1', en.copy.h1, loc.copy.h1],
    ['copy.finderHeading', en.copy.finderHeading, loc.copy.finderHeading],
    ['copy.compareHeading', en.copy.compareHeading, loc.copy.compareHeading],
    ['copy.chooseHeading', en.copy.chooseHeading, loc.copy.chooseHeading],
    ['copy.offerHeading', en.copy.offerHeading, loc.copy.offerHeading],
    ['copy.faqHeading', en.copy.faqHeading, loc.copy.faqHeading],
    ['copy.aboutHeading', en.copy.aboutHeading, loc.copy.aboutHeading],
    ['ui.viewProduct', en.ui.viewProduct, loc.ui.viewProduct],
    ['ui.compareLabel', en.ui.compareLabel, loc.ui.compareLabel],
    ['ui.reset', en.ui.reset, loc.ui.reset],
    ['ui.specLink', en.ui.specLink, loc.ui.specLink],
    ['ui.skip', en.ui.skip, loc.ui.skip],
    ['ui.sortSaving', en.ui.sortSaving, loc.ui.sortSaving],
    ['ui.thCurrent', en.ui.thCurrent, loc.ui.thCurrent],
    ['groupLabels.monocular', en.groupLabels.monocular, loc.groupLabels.monocular],
    ['groupLabels.binocular', en.groupLabels.binocular, loc.groupLabels.binocular],
    ['typeLabels.monocular', en.typeLabels.monocular, loc.typeLabels.monocular]
  ];
  for (const sec of Object.keys(en.sections)) {
    pairs.push([`sections.${sec}.title`, en.sections[sec].title, loc.sections[sec].title]);
    pairs.push([`sections.${sec}.body`, en.sections[sec].body, loc.sections[sec].body]);
  }
  const pageText = text(html);
  const leaks = [];
  for (const [key, enVal, locVal] of pairs) {
    if (!enVal || !locVal) continue;
    if (text(enVal) === text(locVal)) continue;
    const needle = text(enVal.split('{')[0]).trim();
    // only multi-word English phrases are conclusive: single words can be legitimate
    // cognates in the target language ("Compare" is also Spanish/French imperative)
    if (needle.length < 10 || !needle.includes(' ')) continue;
    const pattern = new RegExp(`(^|[^\\p{L}])${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\p{L}]|$)`, 'u');
    if (pattern.test(pageText)) leaks.push(`${key}: "${needle.slice(0, 40)}"`);
  }
  if (loc.code === 'en') ok('[en] English baseline');
  else if (leaks.length) bad(`${tag} English left in: ${leaks.slice(0, 4).join(' | ')}`);
  else ok(`${tag} no English leftovers in ${pairs.length} checked strings`);

  /* structured data */
  const ld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  ld.length === 1 ? ok(`${tag} one JSON-LD block`) : bad(`${tag} ${ld.length} JSON-LD blocks`);
  let graph = null;
  try { graph = JSON.parse(ld[0][1])['@graph']; } catch (e) { bad(`${tag} JSON-LD parse error`); }
  if (graph) {
    const langsInLd = JSON.stringify(graph).match(/"inLanguage":"([a-z]{2})"/g) || [];
    langsInLd.every((s) => s.includes(`"${loc.htmlLang}"`)) ? ok(`${tag} JSON-LD inLanguage ${loc.htmlLang}`) : bad(`${tag} JSON-LD inLanguage wrong`);
    if (graph.some((n) => [].concat(n['@type']).some((t) => ['Product', 'Offer', 'AggregateOffer', 'FAQPage'].includes(t)))) {
      bad(`${tag} merchant/FAQPage markup in JSON-LD`);
    } else ok(`${tag} no merchant markup`);
    const list = graph.find((n) => [].concat(n['@type']).includes('ItemList'));
    list && list.numberOfItems === live.length ? ok(`${tag} ItemList ${live.length}`) : bad(`${tag} ItemList count wrong`);
  }

  /* links + policy pages */
  for (const slug of Object.keys(loc.pages)) {
    const pf = join(DIST, legalFile(loc, slug));
    if (!existsSync(pf)) { bad(`${tag} policy page /${slug} missing`); continue; }
    const page = await readFile(pf, 'utf8');
    page.includes(`<html lang="${loc.htmlLang}"`) ? ok(`${tag}/${slug} lang`) : bad(`${tag}/${slug} lang wrong`);
    const ph1 = [...page.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => text(m[1]));
    ph1.length === 1 && ph1[0] === text(loc.pages[slug].title) ? ok(`${tag}/${slug} h1 + title`) : bad(`${tag}/${slug} h1 mismatch`);
    page.includes(`rel="canonical" href="${base}${prefix(loc)}/${slug}"`) ? ok(`${tag}/${slug} canonical`) : bad(`${tag}/${slug} canonical wrong`);
    const words = text(page.replace(/<script[\s\S]*?<\/script>/g, ' ')).split(/\s+/).filter(Boolean).length;
    words > 250 ? ok(`${tag}/${slug} ${words} words`) : warn(`${tag}/${slug} only ${words} words`);
    page.includes(site.affiliate.contactEmail) ? ok(`${tag}/${slug} contact email`) : bad(`${tag}/${slug} no contact email`);
    const alt = [...page.matchAll(/<link rel="alternate" hreflang="([^"]+)"/g)].map((m) => m[1]);
    expected.every((l) => alt.includes(l)) ? ok(`${tag}/${slug} hreflang complete`) : bad(`${tag}/${slug} hreflang incomplete`);
    html.includes(`href="${prefix(loc)}/${slug}"`) ? ok(`${tag} links to /${slug}`) : bad(`${tag} does not link to /${slug}`);
    if (loc.code !== 'en' && slug === 'privacy-policy') {
      text(page).includes(text(en.pages[slug].title)) && text(en.pages[slug].title).length > 6
        ? bad(`${tag}/${slug} still shows the English title`)
        : ok(`${tag}/${slug} title translated`);
    }
  }

  /* campaign artwork: the English creatives in every language, translated alt text */
  const heroSrc = (html.match(/class="ag-hero-image">\s*<img src="([^"]+)"/) || [])[1] || '';
  heroSrc === '/assets/img/campaign/hero-aw2026.jpg'
    ? ok(`${tag} hero uses the AGM English creative`)
    : bad(`${tag} hero artwork is ${heroSrc || 'missing'}`);
  existsSync(join(DIST, 'assets/img/campaign/hero-aw2026.jpg'))
    ? ok(`${tag} hero creative on disk`) : bad(`${tag} hero creative missing from dist`);
  const spot = (html.match(/class="ag-spotlight"[\s\S]{0,400}?<img[^>]+src="([^"]+)"/) || [])[1];
  if (spot) {
    spot === '/assets/img/campaign/special-promotion.jpg'
      ? ok(`${tag} spotlight uses the AGM English creative`)
      : bad(`${tag} spotlight artwork is ${spot}`);
    existsSync(join(DIST, spot.replace(/^\//, ''))) ? ok(`${tag} spotlight creative on disk`) : bad(`${tag} spotlight creative missing from dist`);
  }
  const heroAlt = (html.match(/class="ag-hero-image">\s*<img[^>]+alt="([^"]*)"/) || [])[1] || '';
  const spotAlt = (html.match(/class="ag-spotlight"[\s\S]{0,400}?<img[^>]+alt="([^"]*)"/) || [])[1] || '';
  heroAlt === loc.copy.heroAlt ? ok(`${tag} hero alt text from the locale file`) : bad(`${tag} hero alt text wrong`);
  if (spot) {
    spotAlt === loc.sections['agm-special-promotion'].bannerAlt
      ? ok(`${tag} spotlight alt text from the locale file`) : bad(`${tag} spotlight alt text wrong`);
  }
  if (loc.code !== 'en') {
    heroAlt !== en.copy.heroAlt ? ok(`${tag} hero alt translated`) : bad(`${tag} hero alt still English`);
  }

  /* Google tag on every page, loaded at page load */
  const shouldTag = Boolean(site.analytics && site.analytics.gtmId);
  const gtmId = shouldTag ? site.analytics.gtmId : '';
  if (shouldTag) {
    html.includes('<script src="/assets/boot.js"></script>')
      ? ok(`${tag} loads /assets/boot.js`) : bad(`${tag} missing the measurement loader`);
    /<head>\s*<script src="\/assets\/boot\.js"><\/script>/.test(html)
      ? ok(`${tag} tag loader is the first element inside <head>`)
      : bad(`${tag} tag loader is not immediately after <head>`);
    html.includes(`ns.html?id=${gtmId}`)
      ? ok(`${tag} GTM noscript fallback`) : bad(`${tag} missing the GTM noscript fallback`);
    !html.includes('id="ag-consent"')
      ? ok(`${tag} no consent banner in the markup`) : bad(`${tag} still ships a consent banner`);
    !/ad_storage/.test(html) ? ok(`${tag} no consent gate in the page`) : bad(`${tag} consent gate still present`);
    /<body[^>]*data-consent-required="off"/.test(html)
      ? ok(`${tag} measurement not gated on consent`) : bad(`${tag} data-consent-required is still on`);
  }

  /* housekeeping */
  if (/\{\{[A-Z0-9_]+\}\}/.test(html)) bad(`${tag} template placeholder left in output`);
  if (/\[[A-Z][A-Z0-9 _]{3,}\]/.test(html)) bad(`${tag} bracketed placeholder left in output`);
  if (/Build \d{4}-\d{2}-\d{2}|offer snapshot/i.test(html)) bad(`${tag} build forensics in output`);
  if (/\.ag-spotlight \{ display: none; \}/.test(css) && /\.has-spotlight \.ag-spotlight \{[\s\S]{0,120}display: block/.test(css)) {
    if (loc.code === 'en') ok('mobile spotlight rules present');
  }
}

/* ---------------------------------------------------------- global checks */

const allDocs = [];
for (const loc of locales) {
  allDocs.push([`/${loc.code}`, join(DIST, landingFile(loc))]);
  for (const slug of Object.keys(loc.pages)) allDocs.push([`/${loc.code}/${slug}`, join(DIST, legalFile(loc, slug))]);
}
const broken = new Set();
for (const [where, file] of allDocs) {
  const doc = await readFile(file, 'utf8');
  for (const m of doc.matchAll(/href="(\/[^"#?]*)/g)) {
    const href = m[1];
    if (href === '/') continue;
    const clean = href.replace(/\/$/, '');
    const candidates = [join(DIST, clean), join(DIST, `${clean}.html`), join(DIST, clean, 'index.html')];
    if (!candidates.some((p) => existsSync(p))) broken.add(`${where} -> ${href}`);
  }
}
broken.size === 0 ? ok(`every internal link resolves across ${allDocs.length} pages`) : bad(`broken links: ${[...broken].join(', ')}`);

for (const p of catalogue.products.filter((p) => p.publishStatus === 'blocked')) {
  const doc = await readFile(join(DIST, landingFile(en)), 'utf8');
  if (doc.includes(p.name)) bad(`blocked product present: ${p.name}`);
}
ok('blocked SKUs absent from the English page');

const ctas = [];
for (const loc of locales) {
  const doc = await readFile(join(DIST, landingFile(loc)), 'utf8');
  ctas.push(...[...doc.matchAll(/<a [^>]*data-cta[^>]*>/g)].map((m) => m[0]));
}
const badRel = ctas.filter((a) => !/rel="[^"]*sponsored[^"]*"/.test(a)).length;
const badUtm = ctas.filter((a) => !['utm_source=affiliate_landing', 'utm_medium=referral', 'utm_campaign=', 'utm_content='].every((p) => a.includes(p))).length;
const badNoopener = ctas.filter((a) => !/noopener/.test(a)).length;
badRel === 0 ? ok(`${ctas.length} CTA links, all rel="sponsored"`) : bad(`${badRel} CTA links missing sponsored`);
badUtm === 0 ? ok('all CTA links carry the four UTM parameters') : bad(`${badUtm} CTA links missing UTMs`);
badNoopener === 0 ? ok('all CTA links carry noopener') : bad(`${badNoopener} CTA links missing noopener`);

if (site.analytics && site.analytics.gtmId) {
  const gtmFile = join(DIST, 'assets/boot.js');
  if (!existsSync(gtmFile)) bad('dist/assets/boot.js was not generated');
  else {
    const asset = await readFile(gtmFile, 'utf8');
    asset.includes(site.analytics.gtmId) ? ok(`boot.js carries ${site.analytics.gtmId}`) : bad('boot.js has the wrong container id');
    !/ad_storage|analytics_storage/.test(asset)
      ? ok('boot.js loads the container with no consent gate') : bad('boot.js still gates on consent');
    asset.includes("document.head.appendChild") ? ok('boot.js requests the container itself') : bad('boot.js never requests the container');
  }
  const conf = JSON.parse(await readFile(join(ROOT, 'vercel.json'), 'utf8'));
  const cspHeader = (conf.headers?.[0]?.headers || []).find((h) => h.key === 'Content-Security-Policy');
  const csp = cspHeader ? cspHeader.value : '';
  csp.includes('googletagmanager.com') ? ok('CSP allows the Google tag hosts') : bad('CSP blocks the Google tag');
  /frame-src[^;]*googletagmanager/.test(csp) ? ok('CSP frame-src allows the GTM noscript frame') : bad('CSP blocks the GTM frame');

  /* the published policy must describe what the page actually does */
  for (const loc of locales) {
    const cookieDoc = await readFile(join(DIST, legalFile(loc, 'cookie-policy')), 'utf8');
    const privacyDoc = await readFile(join(DIST, legalFile(loc, 'privacy-policy')), 'utf8');
    const cookieText = text(cookieDoc);
    cookieText.includes('Google Analytics')
      ? ok(`[${loc.code}] cookie policy names Google Analytics`) : bad(`[${loc.code}] cookie policy never names Google Analytics`);
    /_ga\b/.test(cookieText) ? ok(`[${loc.code}] cookie policy lists _ga`) : bad(`[${loc.code}] cookie policy has no cookie list`);
    !/consent banner|consent prompt|Einwilligungsabfrage|aviso de consentimiento|bandeau de consentement|avviso di consenso|baner zgody/i.test(cookieText)
      ? ok(`[${loc.code}] no stale consent-prompt wording`) : bad(`[${loc.code}] cookie policy still mentions a consent prompt`);
    text(privacyDoc).includes('Google')
      ? ok(`[${loc.code}] privacy policy names Google`) : bad(`[${loc.code}] privacy policy never names Google`);
  }
}

if (!/User-agent: (Googlebot|AdsBot)/i.test(robotsTxt)) ok('robots.txt does not single out Googlebot/AdsBot');
if (!/meta http-equiv="refresh"/i.test(await readFile(join(DIST, landingFile(en)), 'utf8'))) ok('no meta refresh');

const age = (Date.now() - new Date(catalogue.campaign.snapshotDate).getTime()) / 86400000;
age > 30 ? warn(`price snapshot ${Math.round(age)} days old`) : ok(`price snapshot ${Math.round(age)} days old`);

/* ------------------------------------------------------------ brand guard */

const newBrand = site.affiliate.siteName;
const newDomain = site.affiliate.domain;
const staleBrand = /theriflescope|the rifle scope/i;
let staleHits = 0;
const brandMissing = [];
for (const [where, file] of allDocs) {
  const doc = await readFile(file, 'utf8');
  if (staleBrand.test(doc)) staleHits++;
  if (!doc.includes(newBrand)) brandMissing.push(where);
  if (!doc.includes(`https://${newDomain}`)) brandMissing.push(`${where} (no ${newDomain} URL)`);
}
staleHits === 0
  ? ok('no stale "The Rifle Scope" / theriflescope references anywhere in the output')
  : bad(`${staleHits} page(s) still reference the old brand`);
brandMissing.length === 0
  ? ok(`all ${allDocs.length} pages carry ${newBrand} and ${newDomain} URLs`)
  : bad(`${brandMissing.length} page(s) missing the new brand: ${brandMissing.slice(0, 5).join(', ')}`);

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
