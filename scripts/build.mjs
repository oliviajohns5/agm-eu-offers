#!/usr/bin/env node
/**
 * Builds the AGM affiliate offer page into dist/.
 *
 * Source of truth: data/catalog.json (products) + data/site.json (copy, links, gates).
 * Nothing about the page is hand-written into the HTML: cards, table rows, JSON-LD
 * and the FAQ are all derived, so the visible content and the structured data can
 * never drift apart.
 */
import { readFile, writeFile, mkdir, cp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const DIST = join(ROOT, 'dist');

const read = async (p) => JSON.parse(await readFile(join(ROOT, p), 'utf8'));
const catalogue = await read('data/catalog.json');
const site = await read('data/site.json');
const template = await readFile(join(ROOT, 'src/template.html'), 'utf8');

const problems = [];
const notices = [];

/* ---------------------------------------------------------------- helpers */

const esc = (s) => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

const eur = (n) => '€' + Number(n).toLocaleString('en-US');

const TYPE_LABEL = {
  monocular: 'Handheld thermal monocular',
  binocular: 'Thermal & digital binocular'
};
const TYPE_SHORT = { monocular: 'Monocular', binocular: 'Binocular' };

/* ---------------------------------------------------------------- gating */

const blocked = catalogue.products.filter((p) => p.publishStatus === 'blocked');
const approved = new Set(site.publishing.approvedSkus || []);
const candidates = catalogue.products.filter((p) => p.publishStatus !== 'blocked');
const live = approved.size
  ? candidates.filter((p) => approved.has(p.sku))
  : candidates;

if (approved.size) {
  const missing = [...approved].filter((s) => !catalogue.products.some((p) => p.sku === s));
  if (missing.length) problems.push(`approvedSkus lists unknown SKUs: ${missing.join(', ')}`);
} else {
  notices.push('publishing.approvedSkus is empty — every non-blocked product is rendered. Fill it with the SKUs AGM has approved before advertising.');
}
if (site.publishing.indexable && !approved.size) {
  problems.push('publishing.indexable is true while approvedSkus is empty — refuse to publish an unapproved catalogue as indexable.');
}
if (!live.length) problems.push('No publishable products. Check publishStatus / approvedSkus.');

/* ------------------------------------------------------------ data checks */

const skus = new Set();
for (const p of catalogue.products) {
  if (skus.has(p.sku)) problems.push(`duplicate SKU: ${p.sku}`);
  skus.add(p.sku);
  if (p.oldPrice - p.price !== p.saving) {
    problems.push(`${p.name}: old ${p.oldPrice} - current ${p.price} != saving ${p.saving}`);
  }
  if (!/^https:\/\/www\.agmglobalvision\.eu\//.test(p.url)) problems.push(`${p.name}: unexpected product URL ${p.url}`);
  if (!p.ctaUrl.includes('utm_source=affiliate_landing')) problems.push(`${p.name}: CTA missing utm_source`);
  for (const k of ['utm_medium', 'utm_campaign', 'utm_content']) {
    if (!p.ctaUrl.includes(k + '=')) problems.push(`${p.name}: CTA missing ${k}`);
  }
  if (p.ctaUrl.includes('?')) {
    const q = p.ctaUrl.split('?')[1];
    if (/[^a-z0-9_=&.-]/i.test(q)) problems.push(`${p.name}: UTM query contains unencoded characters`);
  }
  if (!p.specs || typeof p.specs.detector !== 'number') problems.push(`${p.name}: missing detector value`);
}

const maxSaving = Math.max(...live.map((p) => p.saving));
const minPrice = Math.min(...live.map((p) => p.price));
const maxPrice = Math.max(...live.map((p) => p.price));
const maxSavingRounded = Math.round(maxSaving / 10) * 10;

/* the title promises a headline saving; it must be a real saving in the catalogue */
const titleClaim = site.copy.title.match(/€([\d.,]+)/);
if (titleClaim) {
  const claimed = Number(titleClaim[1].replace(/[.,]/g, ''));
  if (claimed > maxSaving) problems.push(`title claims €${claimed} but the largest live saving is €${maxSaving}`);
}

/* --------------------------------------------------------------- site url */

function resolveUrl() {
  const explicit = process.env.SITE_URL;
  if (explicit) return explicit.replace(/\/+$/, '');
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
  if (vercel) return 'https://' + vercel.replace(/\/+$/, '');
  return '';
}
const base = resolveUrl();
const canonical = base ? base + site.destination.canonicalPath : '[AFFILIATE_LANDING_URL]';
if (!base) notices.push('No SITE_URL / VERCEL URL available — canonical left as a placeholder.');
if (base && !base.includes('vercel.app') && !/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}$/i.test(base)) {
  problems.push(`SITE_URL does not look like an absolute https URL: ${base}`);
}

const ogImage = base ? `${base}/assets/og.jpg` : '[OG IMAGE URL]';

/* Offline / layout-QA builds can swap the remote AGM images for a local frame,
   so the page can be reviewed without depending on AGM's CDN. */
const IMAGE_MODE = process.env.IMAGE_MODE === 'placeholder' ? 'placeholder' : 'remote';
if (IMAGE_MODE === 'placeholder') notices.push('IMAGE_MODE=placeholder — product images swapped for the local frame asset. Do not deploy this build.');
const IMG_STRATEGY = site.images.strategy === 'local' ? 'local' : 'remote';
const imgSrc = (p) => {
  if (IMAGE_MODE === 'placeholder') return '/assets/placeholder.svg';
  return IMG_STRATEGY === 'local' ? `/assets/img/${p.sku}.jpg` : p.image;
};
if (IMG_STRATEGY === 'local') {
  notices.push('images.strategy=local — serving self-hosted copies; AGM permission must cover this.');
  for (const p of candidates) {
    if (!existsSync(join(ROOT, 'src/assets/img', `${p.sku}.jpg`))) {
      problems.push(`images.strategy is "local" but src/assets/img/${p.sku}.jpg is missing (run npm run fetch-images)`);
    }
  }
}
const robots = site.publishing.indexable ? 'index,follow' : 'noindex,follow';

/* ------------------------------------------------------------- components */

function card(p) {
  const chips = [
    `<span class="chip">${p.specs.detector} px detector</span>`,
    `<span class="chip">${p.specs.lens} mm lens</span>`,
    p.specs.rangefinder ? '<span class="chip chip--lrf">LRF rangefinder</span>' : ''
  ].filter(Boolean).join('\n          ');

  return `<article class="card" data-sku="${esc(p.sku)}" data-type="${p.type}" data-detector="${p.specs.detector}" data-lens="${p.specs.lens}" data-lrf="${p.specs.rangefinder ? 1 : 0}" data-price="${p.price}" data-saving="${p.saving}" data-name="${esc(p.name.toLowerCase())}">
  <label class="card__pick">
    <input type="checkbox" class="pick" value="${esc(p.sku)}" aria-label="Compare ${esc(p.name)}">
    <span>Compare</span>
  </label>
  <div class="card__media">
    <img src="${esc(imgSrc(p))}" alt="${esc(p.imageAlt)}" width="563" height="375" loading="lazy" decoding="async">
  </div>
  <div class="card__body">
    <p class="card__type">${esc(TYPE_LABEL[p.type])}</p>
    <h3 class="card__name">${esc(p.name)}</h3>
    <ul class="chips">
      ${chips}
    </ul>
    <div class="card__price">
      <div class="price">
        <span class="price__now">${eur(p.price)}</span>
        <span class="price__was">${eur(p.oldPrice)}</span>
      </div>
      <span class="save">Save ${eur(p.saving)} · ${p.savingPct}%</span>
    </div>
    <a class="btn" href="${esc(p.ctaUrl)}" rel="sponsored noopener noreferrer" data-cta data-sku="${esc(p.sku)}">View product on AGM EU</a>
    <p class="card__note">Availability and final price are confirmed on AGM EU.</p>
  </div>
</article>`;
}

function row(p) {
  return `<tr data-sku="${esc(p.sku)}">
  <th scope="row">${esc(p.name)}</th>
  <td class="fmt">${esc(TYPE_SHORT[p.type])}</td>
  <td class="num">${eur(p.price)}</td>
  <td class="num was">${eur(p.oldPrice)}</td>
  <td class="num sav">−${eur(p.saving)}</td>
  <td class="num">${p.specs.detector} px</td>
  <td class="num">${p.specs.lens} mm</td>
  <td>${p.specs.rangefinder ? 'Yes' : 'No'}</td>
  <td><a class="spec" href="${esc(p.ctaUrl)}" rel="sponsored noopener noreferrer" data-cta data-sku="${esc(p.sku)}">See AGM product page</a></td>
</tr>`;
}

const faqHtml = site.copy.faq.map(({ q, a }) =>
  `<details>
  <summary>${esc(q)}</summary>
  <p>${esc(a)}</p>
</details>`).join('\n');

const pointsHtml = site.copy.choosePoints.map(({ title, body }) =>
  `<li>
    <h3>${esc(title)}</h3>
    <p>${esc(body)}</p>
  </li>`).join('\n');

const jsonld = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'WebSite',
      '@id': `${base || '[AFFILIATE_DOMAIN]'}/#website`,
      url: `${base || '[AFFILIATE_DOMAIN]'}/`,
      name: site.affiliate.siteName,
      inLanguage: 'en',
      publisher: { '@id': `${base || '[AFFILIATE_DOMAIN]'}/#organization` }
    },
    {
      '@type': 'Organization',
      '@id': `${base || '[AFFILIATE_DOMAIN]'}/#organization`,
      name: site.affiliate.legalEntity,
      url: `${base || '[AFFILIATE_DOMAIN]'}/`,
      description: 'Authorized affiliate of AGM Global Vision EU; product purchases are completed on AGM EU.'
    },
    {
      '@type': ['WebPage', 'CollectionPage'],
      '@id': `${canonical}#webpage`,
      url: canonical,
      name: site.copy.title,
      description: site.copy.metaDescription,
      inLanguage: 'en',
      isPartOf: { '@id': `${base || '[AFFILIATE_DOMAIN]'}/#website` },
      publisher: { '@id': `${base || '[AFFILIATE_DOMAIN]'}/#organization` },
      about: { '@id': `${canonical}#itemlist` }
    },
    {
      '@type': 'ItemList',
      '@id': `${canonical}#itemlist`,
      name: 'Selected AGM seasonal offers',
      numberOfItems: live.length,
      itemListOrder: 'https://schema.org/ItemListOrderAscending',
      itemListElement: live.map((p, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        item: { '@type': 'Thing', name: p.name, url: p.url }
      }))
    }
  ]
};

/* ----------------------------------------------------------------- render */

const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ') + 'Z';

const values = {
  TITLE: esc(site.copy.title),
  META_DESCRIPTION: esc(site.copy.metaDescription),
  OG_TITLE: esc(site.copy.ogTitle),
  OG_DESCRIPTION: esc(site.copy.ogDescription),
  OG_IMAGE: esc(ogImage),
  OG_IMAGE_ALT: esc('AGM Autumn & Winter 2026 offers'),
  CANONICAL: esc(canonical),
  ROBOTS: robots,
  SITE_NAME: esc(site.affiliate.siteName),
  EYEBROW: esc(site.copy.eyebrow),
  H1: esc(site.copy.h1),
  HERO_INTRO: esc(site.copy.heroIntro),
  HERO_CTA: esc(site.copy.heroCta),
  OFFER_PERIOD: esc(catalogue.campaign.offerPeriod),
  PERIOD_SHORT: esc(catalogue.campaign.periodShort || '15 Oct – 31 Dec'),
  DISCLOSURE_LINE: esc(site.copy.disclosureLine),
  DISCLOSURE_FULL: esc(site.copy.disclosureFull),
  SAVINGS_HEADLINE: esc(site.copy.savingsHeadline),
  SAVINGS_BODY: esc(site.copy.savingsBody),
  FINDER_HEADING: esc(site.copy.finderHeading),
  FINDER_INTRO: esc(site.copy.finderIntro),
  MONO_EYEBROW: 'Handheld thermal',
  BINO_EYEBROW: 'Thermal & digital',
  MONO_HEADING: esc(site.copy.monoHeading),
  MONO_INTRO: esc(site.copy.monoIntro),
  BINO_HEADING: esc(site.copy.binoHeading),
  BINO_INTRO: esc(site.copy.binoIntro),
  COMPARE_HEADING: esc(site.copy.compareHeading),
  COMPARE_INTRO: esc(site.copy.compareIntro),
  CHOOSE_HEADING: esc(site.copy.chooseHeading),
  CHOOSE_INTRO: esc(site.copy.chooseIntro),
  OFFER_HEADING: esc(site.copy.offerHeading),
  OFFER_BODY: esc(site.copy.offerBody),
  SHIPPING_STATEMENT: esc(site.copy.shippingStatement),
  FAQ_HEADING: esc(site.copy.faqHeading),
  ABOUT_HEADING: esc(site.copy.aboutHeading),
  ABOUT_BODY: esc(site.copy.aboutBody),
  LEGAL_ENTITY: esc(site.affiliate.legalEntity),
  CONTACT_EMAIL: esc(site.affiliate.contactEmail),
  CONTACT_URL: esc(site.affiliate.contactUrl),
  PRIVACY_URL: esc(site.affiliate.privacyUrl),
  COOKIE_URL: esc(site.affiliate.cookieUrl),
  DISCLOSURE_URL: esc(site.affiliate.disclosureUrl),
  SOURCE_URL: esc(catalogue.campaign.sourceUrl),
  COMMISSION_NOTE: site.affiliate.receivesCommission
    ? ' and may receive a commission from qualifying purchases'
    : '',
  COUNT: String(live.length),
  MAX_SAVING: String(maxSaving),
  MIN_PRICE: String(Math.floor(minPrice / 5) * 5),
  MAX_PRICE: String(Math.ceil(maxPrice / 5) * 5),
  MIN_PRICE_LABEL: esc(eur(Math.floor(minPrice / 5) * 5)),
  MAX_PRICE_LABEL: esc(eur(Math.ceil(maxPrice / 5) * 5)),
  SNAPSHOT_DATE: esc(catalogue.campaign.snapshotDate),
  YEAR: String(new Date().getFullYear()),
  BUILD_STAMP: esc(stamp),
  JSONLD: JSON.stringify(jsonld, null, 2),
  CARDS_MONOCULAR: live.filter((p) => p.type === 'monocular').map(card).join('\n'),
  CARDS_BINOCULAR: live.filter((p) => p.type === 'binocular').map(card).join('\n'),
  COMPARE_ROWS: live.map(row).join('\n'),
  FAQ: faqHtml,
  CHOOSE_POINTS: pointsHtml
};

let html = template.replace(/\{\{([A-Z0-9_]+)\}\}/g, (m, key) => {
  if (!(key in values)) {
    problems.push(`template placeholder without a value: ${key}`);
    return '';
  }
  return values[key];
});

/* body carries the runtime configuration for analytics */
html = html.replace('<body>', `<body data-campaign="${esc(catalogue.campaign.id)}" data-currency="${esc(catalogue.campaign.currency)}" data-analytics="${site.analytics.enabled ? 'on' : 'off'}" data-consent-required="${site.analytics.requireConsent ? 'on' : 'off'}" data-layer="${esc(site.analytics.dataLayerName)}">`);

/* --------------------------------------------------------------- warnings */

const placeholders = [...new Set((html.match(/\[[A-Z][A-Z0-9 _]{2,}\]/g) || []))];
if (placeholders.length) {
  notices.push(`Unresolved placeholders in output: ${placeholders.join(', ')}`);
}
if (blocked.length) {
  notices.push(`Excluded (blocked in data): ${blocked.map((p) => p.name).join(', ')}`);
}
const imageDup = live.filter((p) => /duplicate/i.test(p.notes || ''));
if (imageDup.length) {
  notices.push(`Image QA open: ${imageDup.map((p) => p.name).join(', ')} — AGM image file is shared with another SKU.`);
}
if (catalogue.campaign.snapshotDate) {
  const age = (Date.now() - new Date(catalogue.campaign.snapshotDate).getTime()) / 86400000;
  if (age > 30) notices.push(`Price snapshot is ${Math.round(age)} days old — re-verify against the AGM offer page before launch.`);
}

if (problems.length) {
  console.error('\nBUILD FAILED — compliance/consistency problems:\n');
  problems.forEach((p) => console.error('  ✗ ' + p));
  console.error('');
  process.exit(1);
}

/* ----------------------------------------------------------------- output */

await rm(DIST, { recursive: true, force: true });
await mkdir(DIST, { recursive: true });
await writeFile(join(DIST, 'index.html'), html, 'utf8');
await cp(join(ROOT, 'src/assets'), join(DIST, 'assets'), { recursive: true });

await writeFile(join(DIST, 'robots.txt'),
  [
    '# Affiliate landing page. Never block Googlebot or AdsBot here.',
    'User-agent: *',
    'Allow: /',
    '',
    site.publishing.indexable ? `Sitemap: ${base}/sitemap.xml` : '# sitemap withheld while publishing.indexable is false',
    ''
  ].join('\n'));

if (site.publishing.indexable && base) {
  await writeFile(join(DIST, 'sitemap.xml'),
    `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${canonical}</loc>
    <lastmod>${catalogue.campaign.snapshotDate}</lastmod>
    <changefreq>daily</changefreq>
    <priority>1.0</priority>
  </url>
</urlset>
`);
}

await writeFile(join(DIST, '404.html'), `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Page not found — AGM Autumn / Winter 2026 offers</title>
<meta name="robots" content="noindex,follow">
<link rel="stylesheet" href="/assets/styles.css"></head>
<body><main class="err wrap wrap--narrow">
<p class="eyebrow eyebrow--ink">404</p>
<h1 class="err__h">Nothing here.</h1>
<p class="lede err__p">The offer page you were looking for does not exist. <a class="err__a" href="/">Return to the AGM Autumn / Winter 2026 offers</a>.</p>
</main></body></html>
`);

await writeFile(join(DIST, 'build-report.json'), JSON.stringify({
  builtAt: stamp,
  canonical,
  robots,
  publishedProducts: live.length,
  excluded: blocked.map((p) => ({ sku: p.sku, name: p.name, reason: p.notes })),
  approvedSkus: [...approved],
  maxSaving,
  minPrice,
  maxPrice,
  notices
}, null, 2) + '\n');

console.log(`✓ built dist/index.html — ${live.length} products, robots "${robots}"`);
console.log(`  canonical: ${canonical}`);
for (const n of notices) console.log('  ! ' + n);
