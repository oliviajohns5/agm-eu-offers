#!/usr/bin/env node
/**
 * Builds the AGM affiliate offer page into dist/.
 *
 * Source of truth: data/catalog.json (products) + data/site.json (copy, sections, gates).
 * The page mirrors the AGM EU offer page: banner, offer-navigation cards, panels with a
 * 4px orange cap, accordion product groups and a 245px card grid. Cards, table rows,
 * JSON-LD and the FAQ all come from the same filtered list, so what a visitor reads and
 * what a crawler parses cannot drift apart.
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
const GROUP_LABEL = { monocular: 'Thermal Monoculars', binocular: 'Thermal & Digital Binoculars' };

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
  if (!p.section) problems.push(`${p.name}: no section assigned`);
}

const sectionIds = new Set((site.sections || []).map((s) => s.id));
for (const p of live) {
  if (!sectionIds.has(p.section)) problems.push(`${p.name}: section "${p.section}" is not defined in site.json`);
}

const maxSaving = Math.max(...live.map((p) => p.saving));
const minPrice = Math.min(...live.map((p) => p.price));
const maxPrice = Math.max(...live.map((p) => p.price));

const titleClaim = site.copy.title.match(/€([\d.,]+)/);
if (titleClaim) {
  const claimed = Number(titleClaim[1].replace(/[.,]/g, ''));
  if (claimed > maxSaving) problems.push(`title claims €${claimed} but the largest live saving is €${maxSaving}`);
}

/* --------------------------------------------------------------- site url */

function resolveUrl() {
  const explicit = process.env.SITE_URL;
  if (explicit) return explicit.replace(/\/+$/, '');
  const configured = site.destination && site.destination.baseUrl;
  if (configured) return configured.replace(/\/+$/, '');
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
  if (vercel) return 'https://' + vercel.replace(/\/+$/, '');
  return '';
}
const base = resolveUrl();
const canonical = base ? base + site.destination.canonicalPath : '[AFFILIATE_LANDING_URL]';
if (!base) notices.push('No SITE_URL / VERCEL URL available — canonical left as a placeholder.');

const ogImage = base ? `${base}/assets/og.jpg` : '[OG IMAGE URL]';
const robots = site.publishing.indexable ? 'index,follow' : 'noindex,follow';

/* Offline / layout-QA builds: swap the remote AGM images for a local frame. */
const IMAGE_MODE = process.env.IMAGE_MODE === 'placeholder' ? 'placeholder' : 'remote';
if (IMAGE_MODE === 'placeholder') notices.push('IMAGE_MODE=placeholder — product images swapped for the local frame asset. Do not deploy this build.');
const imgSrc = (p) => {
  if (IMAGE_MODE === 'placeholder') return '/assets/placeholder.svg';
  const local = `/assets/img/${p.sku}.jpg`;
  return site.images.strategy === 'local' ? local : p.image;
};
if (site.images.strategy === 'local') {
  notices.push('images.strategy=local — serving self-hosted copies; AGM permission must cover this.');
  for (const p of candidates) {
    if (!existsSync(join(ROOT, 'src/assets/img', `${p.sku}.jpg`))) {
      problems.push(`images.strategy is "local" but src/assets/img/${p.sku}.jpg is missing (run npm run fetch-images)`);
    }
  }
}

/* ------------------------------------------------------------- components */

function card(p) {
  const href = esc(p.ctaUrl);
  return `<article class="ag-card" data-sku="${esc(p.sku)}" data-section="${esc(p.section)}" data-type="${p.type}" data-detector="${p.specs.detector}" data-lens="${p.specs.lens}" data-lrf="${p.specs.rangefinder ? 1 : 0}" data-price="${p.price}" data-saving="${p.saving}" data-name="${esc(p.name.toLowerCase())}" data-idx="${live.indexOf(p)}">
  <label class="ag-pick"><input type="checkbox" class="pick" value="${esc(p.sku)}" aria-label="Compare ${esc(p.name)}"><span>Compare</span></label>
  <a class="ag-card__hit" href="${href}" rel="sponsored noopener noreferrer" data-cta data-sku="${esc(p.sku)}" aria-label="${esc(p.name)} — view on AGM EU">
    <span class="ag-photo"><img src="${esc(imgSrc(p))}" alt="${esc(p.imageAlt)}" width="563" height="375" loading="lazy" decoding="async"></span>
  </a>
  <span class="ag-info">
    <h3 class="ag-name">${esc(p.name)}</h3>
    <span class="ag-prices"><del>${eur(p.oldPrice)}</del> <strong>${eur(p.price)}</strong></span>
    <em>Save ${eur(p.saving)} · ${p.savingPct}%</em>
  </span>
  <a class="ag-cta" href="${href}" rel="sponsored noopener noreferrer" data-cta data-sku="${esc(p.sku)}">View product on AGM EU</a>
</article>`;
}

function groupBlock(type, list, open) {
  return `<details class="ag-group"${open ? ' open' : ''}>
  <summary>${GROUP_LABEL[type]} <small>(${list.length} model${list.length === 1 ? '' : 's'})</small></summary>
  <div class="ag-grid">
${list.map(card).join('\n')}
  </div>
</details>`;
}

function sectionHTML(sec, products) {
  if (!products.length) return '';
  const saving = Math.max(...products.map((p) => p.saving));

  const copy = `<p class="ag-offer-kicker">${esc(sec.kicker)}</p>
      <h2 class="ag-banner-title" id="${esc(sec.id)}-h">${esc(sec.title)}</h2>
      <p class="ag-saving">Save up to ${eur(saving)}</p>
      <p>${esc(sec.body)}</p>
      <p class="ag-validity">${esc(sec.validity)}</p>`;

  const shell = sec.banner
    ? `<div class="ag-banner-shell">
    <img class="ag-section-banner" src="${esc(sec.banner.src)}" alt="${esc(sec.banner.alt)}" width="${sec.banner.width}" height="${sec.banner.height}" loading="lazy" decoding="async">
    <div class="ag-banner-copy">
      ${copy}
    </div>
  </div>`
    : `<div class="ag-banner-shell ag-banner-shell--copy-only">
    <div class="ag-banner-copy">
      ${copy}
    </div>
  </div>`;

  const groups = ['monocular', 'binocular']
    .map((t) => ({ t, list: products.filter((p) => p.type === t) }))
    .filter((g) => g.list.length)
    .map((g, i) => groupBlock(g.t, g.list, i === 0))
    .join('\n  ');

  return `<section class="ag-section${sec.spotlight ? ' ag-section--spotlighted' : ''}" id="${esc(sec.id)}" aria-labelledby="${esc(sec.id)}-h">
  ${shell}
  ${groups}
</section>`;
}

function row(p) {
  return `<tr data-sku="${esc(p.sku)}" data-idx="${live.indexOf(p)}">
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
  `<details class="ag-faq">
  <summary>${esc(q)}</summary>
  <p>${esc(a)}</p>
</details>`).join('\n');

const pointsHtml = site.copy.choosePoints.map(({ title, body }) =>
  `<li>
    <h3>${esc(title)}</h3>
    <p>${esc(body)}</p>
  </li>`).join('\n');

/* offer navigation: two offer sections plus the comparison tool */
const navCards = site.sections.map((sec) => {
  const list = live.filter((p) => p.section === sec.id);
  const saving = list.length ? Math.max(...list.map((p) => p.saving)) : 0;
  return `<article>
    <p class="ag-offer-kicker">${esc(sec.kicker)}</p>
    <h3>${esc(sec.title)} <span>Save Up to ${eur(saving)}</span></h3>
    <p>${esc(sec.body)}</p>
    <p class="ag-offer-validity">${esc(sec.validity)}</p>
    <a href="#${esc(sec.id)}">Shop ${esc(sec.title)}</a>
  </article>`;
}).join('\n');
const offerNav = `${navCards}
  <article>
    <p class="ag-offer-kicker">${esc(site.copy.navCompareKicker)}</p>
    <h3>${esc(site.copy.navCompareTitle)} <span>${live.length} models</span></h3>
    <p>${esc(site.copy.navCompareBody)}</p>
    <p class="ag-offer-validity">Detector, lens, rangefinder and saving, side by side</p>
    <a href="#compare">${esc(site.copy.navCompareCta)}</a>
  </article>`;

/* Mobile spotlight: the flagship campaign creative leads the page on small screens. */
const spotlightSection = site.sections.find((s) => s.spotlight && s.banner);
const spotlightList = spotlightSection ? live.filter((p) => p.section === spotlightSection.id) : [];
const spotlightSaving = spotlightList.length ? Math.max(...spotlightList.map((p) => p.saving)) : 0;
const spotlightHtml = spotlightSection
  ? `<aside class="ag-spotlight" aria-label="${esc(spotlightSection.title)}">
  <div class="ag-banner-shell">
    <img class="ag-section-banner" src="${esc(spotlightSection.banner.src)}" alt="${esc(spotlightSection.banner.alt)}" width="${spotlightSection.banner.width}" height="${spotlightSection.banner.height}" fetchpriority="high" decoding="async">
    <div class="ag-banner-copy">
      <p class="ag-offer-kicker">${esc(spotlightSection.kicker)}</p>
      <h2 class="ag-banner-title">${esc(spotlightSection.title)}</h2>
      <p class="ag-saving">Save up to ${eur(spotlightSaving)}</p>
      <p class="ag-validity">${esc(spotlightSection.validity)}</p>
      <a class="ag-cta ag-spotlight__cta" href="#${esc(spotlightSection.id)}">${esc(spotlightSection.spotlightCta || 'View the offers')}</a>
    </div>
  </div>
</aside>`
  : '';

const sectionsHtml = site.sections
  .map((sec) => sectionHTML(sec, live.filter((p) => p.section === sec.id)))
  .join('\n');


/* Copy strings may still carry bracketed tokens; resolve them to the configured values. */
const tokens = {
  '[AFFILIATE LEGAL ENTITY]': site.affiliate.legalEntity,
  '[AFFILIATE SITE NAME]': site.affiliate.siteName,
  '[CONTACT EMAIL]': site.affiliate.contactEmail,
  '[CONTACT URL]': site.affiliate.contactUrl,
  '[PRIVACY POLICY URL]': site.affiliate.privacyUrl,
  '[COOKIE POLICY URL]': site.affiliate.cookieUrl,
  '[AFFILIATE DISCLOSURE URL]': site.affiliate.disclosureUrl,
  '[AFFILIATE_LANDING_URL]': base ? canonical : '[AFFILIATE_LANDING_URL]',
  '[AFFILIATE_DOMAIN]': base || '[AFFILIATE_DOMAIN]'
};
const bodyFlags = [
  spotlightHtml ? 'has-spotlight' : '',
  ...site.sections.map((s) => (s.spotlight ? `spotlight-${s.id}` : ''))
].filter(Boolean).join(' ');

/* ------------------------------------------------------------ legal pages */

const pagesData = await read('data/pages.json');
const pageTemplate = await readFile(join(ROOT, 'src/page-template.html'), 'utf8');

const legalNav = (current) => pagesData.pages
  .map((p) => `      <a href="/${p.slug}"${p.slug === current ? ' aria-current="page"' : ''}>${esc(p.title)}</a>`)
  .join('\n');

/* email addresses in policy prose become real mailto links */
const linkify = (escaped) => escaped.replace(
  /[\w.+-]+@[\w-]+\.[\w.-]+/g,
  (m) => `<a href="mailto:${m}">${m}</a>`
);

const pageBlocks = (page) => page.blocks.map((block) => {
  const paras = (block.p || []).map((t) => `  <p>${linkify(esc(t))}</p>`).join('\n');
  const list = block.list
    ? `\n  <ul>\n${block.list.map((li) => `    <li>${linkify(esc(li))}</li>`).join('\n')}\n  </ul>`
    : '';
  return `  <h2>${esc(block.h2)}</h2>\n${paras}${list}`;
}).join('\n\n');

const pageFiles = [];
for (const page of pagesData.pages) {
  const pageUrl = `${base || '[AFFILIATE_LANDING_URL]'}/${page.slug}`;
  const pageJsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        '@id': `${base || '[AFFILIATE_DOMAIN]'}/#website`,
        url: `${base || '[AFFILIATE_DOMAIN]'}/`,
        name: site.affiliate.siteName,
        inLanguage: 'en'
      },
      {
        '@type': 'WebPage',
        '@id': `${pageUrl}#webpage`,
        url: pageUrl,
        name: page.title,
        description: page.metaDescription,
        inLanguage: 'en',
        isPartOf: { '@id': `${base || '[AFFILIATE_DOMAIN]'}/#website` },
        publisher: {
          '@type': 'Organization',
          name: site.affiliate.siteName,
          url: `${base || '[AFFILIATE_DOMAIN]'}/`
        },
        dateModified: catalogue.campaign.snapshotDate
      }
    ]
  };

  const pageValues = {
    TITLE: esc(`${page.title} — ${site.affiliate.siteName}`),
    META_DESCRIPTION: esc(page.metaDescription),
    ROBOTS: robots,
    CANONICAL: esc(pageUrl),
    SITE_NAME: esc(site.affiliate.siteName),
    LEGAL_ENTITY: esc(site.affiliate.legalEntity),
    DOMAIN: esc(site.affiliate.domain || ''),
    KICKER: esc(page.kicker),
    H1: esc(page.title),
    UPDATED: esc(pagesData.updated),
    INTRO: esc(page.intro),
    LEGAL_NAV: legalNav(page.slug),
    BLOCKS: pageBlocks(page),
    EMAIL: esc(pagesData.email),
    SOURCE_URL: esc(catalogue.campaign.sourceUrl),
    PRIVACY_URL: esc(site.affiliate.privacyUrl),
    COOKIE_URL: esc(site.affiliate.cookieUrl),
    DISCLOSURE_URL: esc(site.affiliate.disclosureUrl),
    TERMS_URL: esc(site.affiliate.termsUrl),
    CONTACT_URL: esc(site.affiliate.contactUrl),
    YEAR: String(new Date().getFullYear()),
    JSONLD: JSON.stringify(pageJsonLd, null, 2)
  };

  let pageHtml = pageTemplate.replace(/\{\{([A-Z0-9_]+)\}\}/g, (m, key) => {
    if (!(key in pageValues)) {
      problems.push(`page template placeholder without a value: ${key}`);
      return '';
    }
    return pageValues[key];
  });

  for (const [token, value] of Object.entries(tokens)) {
    if (value && !value.startsWith('[')) pageHtml = pageHtml.split(token).join(value);
  }

  const leftovers = pageHtml.match(/\{\{[A-Z0-9_]+\}\}/g);
  if (leftovers) problems.push(`${page.slug}: unresolved placeholders ${[...new Set(leftovers)].join(', ')}`);

  pageFiles.push({ slug: page.slug, file: `${page.slug}.html`, html: pageHtml, url: pageUrl, title: page.title });
}

/* --------------------------------------------------------------- json-ld */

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
  H1: esc(site.copy.h1),
  HERO_KICKER: esc(site.copy.heroKicker),
  HERO_HEADLINE: site.copy.heroHeadline,
  HERO_INTRO: esc(site.copy.heroIntro),
  HERO_DATES: esc(site.copy.heroDates),
  HERO_ALT: esc(site.copy.heroAlt),
  HERO_IMAGE: esc(IMAGE_MODE === 'placeholder' ? '/assets/placeholder.svg' : '/assets/img/campaign/hero-aw2026.jpg'),
  INTRO: esc(site.copy.intro),
  OFFER_PERIOD: esc(catalogue.campaign.offerPeriod),
  PERIOD_SHORT: esc(catalogue.campaign.periodShort || '15 Oct – 31 Dec'),
  DISCLOSURE_LINE: esc(site.copy.disclosureLine),
  DISCLOSURE_FULL: esc(site.copy.disclosureFull),
  FINDER_HEADING: esc(site.copy.finderHeading),
  FINDER_INTRO: esc(site.copy.finderIntro),
  COMPARE_HEADING: esc(site.copy.compareHeading),
  COMPARE_INTRO: esc(site.copy.compareIntro),
  NAV_COMPARE_KICKER: esc(site.copy.navCompareKicker),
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
  TERMS_URL: esc(site.affiliate.termsUrl || '/terms-and-conditions'),
  DOMAIN: esc(site.affiliate.domain || ''),
  PRIVACY_EMAIL: esc(site.affiliate.privacyEmail || site.affiliate.contactEmail),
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
  YEAR: String(new Date().getFullYear()),
  JSONLD: JSON.stringify(jsonld, null, 2),
  OFFER_NAV: offerNav,
  SPOTLIGHT: spotlightHtml,
  SECTIONS: sectionsHtml,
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

for (const [token, value] of Object.entries(tokens)) {
  if (value && !value.startsWith('[')) html = html.split(token).join(value);
}

html = html.replace('<body>', `<body class="${bodyFlags}" data-campaign="${esc(catalogue.campaign.id)}" data-currency="${esc(catalogue.campaign.currency)}" data-analytics="${site.analytics.enabled ? 'on' : 'off'}" data-consent-required="${site.analytics.requireConsent ? 'on' : 'off'}" data-layer="${esc(site.analytics.dataLayerName)}">`);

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
for (const sec of site.sections) {
  const list = live.filter((p) => p.section === sec.id);
  const saving = list.length ? Math.max(...list.map((p) => p.saving)) : 0;
  if (sec.banner) {
    notices.push(`Section "${sec.id}" uses AGM campaign creative; confirm the saving printed in the artwork (${saving ? eur(saving) : 'n/a'} in this build) matches the file.`);
  } else {
    notices.push(`Section "${sec.id}" has no campaign creative — rendered as the gradient banner panel with save up to ${eur(saving)}.`);
  }
}
const age = (Date.now() - new Date(catalogue.campaign.snapshotDate).getTime()) / 86400000;
if (age > 30) notices.push(`Price snapshot is ${Math.round(age)} days old — re-verify against the AGM offer page before launch.`);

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
for (const page of pageFiles) {
  await writeFile(join(DIST, page.file), page.html, 'utf8');
}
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
${pageFiles.map((p) => `  <url>
    <loc>${p.url}</loc>
    <lastmod>${catalogue.campaign.snapshotDate}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.3</priority>
  </url>`).join('\n')}
</urlset>
`);
}

await writeFile(join(DIST, '404.html'), `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Page not found — ${esc(site.affiliate.siteName)}</title>
<meta name="robots" content="noindex,follow">
<link rel="stylesheet" href="/assets/styles.css"></head>
<body><header class="topbar"><div class="ag-wrap"><p class="topbar__site">${esc(site.affiliate.siteName)}</p></div></header>
<main class="ag-wrap" style="padding:80px 16px">
<p class="ag-offer-kicker">404</p>
<h1 style="font-size:clamp(24px,4vw,38px);margin:0 0 14px">Nothing here.</h1>
<p class="ag-intro">The offer page you were looking for does not exist. <a href="/" style="color:#c24116;font-weight:700">Return to ${esc(site.affiliate.siteName)}</a>.</p>
</main></body></html>
`);

await writeFile(join(DIST, 'build-report.json'), JSON.stringify({
  builtAt: stamp,
  canonical,
  robots,
  publishedProducts: live.length,
  sections: site.sections.map((s) => ({
    id: s.id,
    products: live.filter((p) => p.section === s.id).length,
    maxSaving: Math.max(0, ...live.filter((p) => p.section === s.id).map((p) => p.saving)),
    creative: s.banner ? s.banner.src : 'gradient panel'
  })),
  excluded: blocked.map((p) => ({ sku: p.sku, name: p.name, reason: p.notes })),
  legalPages: pageFiles.map((p) => ({ slug: p.slug, url: p.url, title: p.title })),
  approvedSkus: [...approved],
  maxSaving,
  minPrice,
  maxPrice,
  notices
}, null, 2) + '\n');

console.log(`✓ built dist/index.html — ${live.length} products, robots "${robots}"`);
console.log(`  legal pages: ${pageFiles.map((p) => '/' + p.slug).join(', ')}`);
console.log(`  canonical: ${canonical}`);
for (const n of notices) console.log('  ! ' + n);
