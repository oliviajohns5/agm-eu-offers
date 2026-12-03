#!/usr/bin/env node
/**
 * Builds the AGM affiliate offer site into dist/ for every locale.
 *
 * Sources of truth:
 *   data/catalog.json   products, prices, campaign facts (locale-independent)
 *   data/site.json      affiliate identity, sections/structure, publishing gates
 *   data/i18n/<code>.json  every human-readable string for one locale
 *
 * Layout: English at the root, then /es /fr /de /it /pl. Each locale gets the
 * offer page plus its five policy pages, its own canonical, hreflang set,
 * og:locale, inLanguage, currency formatting and campaign artwork.
 */
import { readFile, writeFile, mkdir, cp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const DIST = join(ROOT, 'dist');
const LOCALE_ORDER = ['en', 'es', 'fr', 'de', 'it', 'pl'];

const read = async (p) => JSON.parse(await readFile(join(ROOT, p), 'utf8'));
const catalogue = await read('data/catalog.json');
const site = await read('data/site.json');
const template = await readFile(join(ROOT, 'src/template.html'), 'utf8');
const pageTemplate = await readFile(join(ROOT, 'src/page-template.html'), 'utf8');

const problems = [];
const notices = [];

/* ---------------------------------------------------------------- helpers */

const esc = (s) => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** brand tokens available to every locale string: {siteName} {domain} {email} {privacyEmail} {legalEntity} */
const brandVars = {
  siteName: site.affiliate.siteName,
  domain: site.affiliate.domain,
  email: site.affiliate.contactEmail,
  privacyEmail: site.affiliate.privacyEmail || site.affiliate.contactEmail,
  legalEntity: site.affiliate.legalEntity
};

/** fill {token} placeholders in a locale string */
const fill = (str, vars) => String(str).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));

/* ---------------------------------------------------------------- locales */

const escB = (str) => esc(String(str).replace(/\{(siteName|domain|email|privacyEmail|legalEntity)\}/g, (m, k) => brandVars[k] ?? m));

const locales = [];
for (const code of LOCALE_ORDER) {
  const file = `data/i18n/${code}.json`;
  if (!existsSync(join(ROOT, file))) {
    (code === 'en' ? problems : notices).push(`${code === 'en' ? 'MISSING' : 'skipped'} locale file: ${file}`);
    continue;
  }
  const data = JSON.parse(await readFile(join(ROOT, file), 'utf8'));
  if (data.code !== code) problems.push(`${file}: code "${data.code}" does not match the filename`);
  locales.push(data);
}
if (!locales.some((l) => l.code === 'en')) {
  console.error('\nBUILD FAILED — the English locale (data/i18n/en.json) is required.\n');
  process.exit(1);
}

/* ---------------------------------------------------------------- gating */

const blocked = catalogue.products.filter((p) => p.publishStatus === 'blocked');
const approved = new Set(site.publishing.approvedSkus || []);
const candidates = catalogue.products.filter((p) => p.publishStatus !== 'blocked');
const live = approved.size ? candidates.filter((p) => approved.has(p.sku)) : candidates;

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
  if (p.oldPrice - p.price !== p.saving) problems.push(`${p.name}: old ${p.oldPrice} - current ${p.price} != saving ${p.saving}`);
  if (!/^https:\/\/www\.agmglobalvision\.eu\//.test(p.url)) problems.push(`${p.name}: unexpected product URL ${p.url}`);
  if (!p.ctaUrl.includes('utm_source=affiliate_landing')) problems.push(`${p.name}: CTA missing utm_source`);
  for (const k of ['utm_medium', 'utm_campaign', 'utm_content']) {
    if (!p.ctaUrl.includes(k + '=')) problems.push(`${p.name}: CTA missing ${k}`);
  }
  if (!p.specs || typeof p.specs.detector !== 'number') problems.push(`${p.name}: missing detector value`);
  if (!p.section) problems.push(`${p.name}: no section assigned`);
}
const sectionIds = new Set(site.sections.map((s) => s.id));
for (const p of live) {
  if (!sectionIds.has(p.section)) problems.push(`${p.name}: section "${p.section}" is not defined in site.json`);
}

const maxSaving = Math.max(...live.map((p) => p.saving));
const minPrice = Math.min(...live.map((p) => p.price));
const maxPrice = Math.max(...live.map((p) => p.price));

/* -------------------------------------------------------------- site url */

function resolveBase() {
  const explicit = process.env.SITE_URL;
  if (explicit) return explicit.replace(/\/+$/, '');
  const configured = site.destination && site.destination.baseUrl;
  if (configured) return configured.replace(/\/+$/, '');
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
  if (vercel) return 'https://' + vercel.replace(/\/+$/, '');
  return '';
}
const base = resolveBase();
if (!base) notices.push('No SITE_URL / destination.baseUrl — canonicals and hreflang are left as placeholders.');

const robots = site.publishing.indexable ? 'index,follow' : 'noindex,follow';

const prefixOf = (loc) => (loc.code === 'en' ? '' : `/${loc.code}`);
/* Vercel runs with trailingSlash:false, so localized homes are served without a slash */
const homePath = (loc) => (loc.code === 'en' ? '/' : `/${loc.code}`);
const homeUrl = (loc) => (base ? `${base}${homePath(loc)}` : '[AFFILIATE_LANDING_URL]');
const pageUrl = (loc, slug) => `${base || ''}${prefixOf(loc)}/${slug}`;
const legalPath = (loc, slug) => `${prefixOf(loc)}/${slug}`;

/* ------------------------------------------------------------------ tags */

const GTM_ID = site.analytics && site.analytics.gtmId ? String(site.analytics.gtmId) : '';
const CONSENT_KEY = (site.analytics && site.analytics.consentStorageKey) || 'agm-consent';
const CONSENT_BANNER = !(site.analytics && site.analytics.consentBanner === false);

/* Consent Mode defaults are denied before the container loads, so the Google
   tag runs without cookies or identifiers until the visitor accepts. */
const gtmAsset = GTM_ID ? `/* Google Tag Manager bootstrap for ${GTM_ID} — generated by scripts/build.mjs. */
(function () {
  var ID = '${GTM_ID}';
  var KEY = '${CONSENT_KEY}';
  var GRANTED = { ad_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'granted', analytics_storage: 'granted' };
  var DENIED = { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', analytics_storage: 'denied' };

  window.dataLayer = window.dataLayer || [];
  function gtag() { window.dataLayer.push(arguments); }
  window.gtag = window.gtag || gtag;

  var defaults = { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', analytics_storage: 'denied', wait_for_update: 500 };
  gtag('consent', 'default', defaults);
  gtag('js', new Date());

  var stored = null;
  try { stored = window.localStorage.getItem(KEY); } catch (e) {}
  if (stored === 'granted') gtag('consent', 'update', GRANTED);

  window.agmConsentUpdate = function (granted) {
    gtag('consent', 'update', granted ? GRANTED : DENIED);
  };

  var s = document.createElement('script');
  s.async = true;
  s.src = 'https://www.googletagmanager.com/gtm.js?id=' + ID;
  document.head.appendChild(s);
})();
` : '';

const GTM_HEAD = GTM_ID ? '<script src="/assets/gtm.js"></script>' : '';
const GTM_BODY = GTM_ID
  ? `<noscript><iframe src="https://www.googletagmanager.com/ns.html?id=${GTM_ID}" height="0" width="0" style="display:none;visibility:hidden" title="Google Tag Manager"></iframe></noscript>`
  : '';

const consentBanner = (ui, cookieUrl) => (!GTM_ID || !CONSENT_BANNER ? '' : `<div class="ag-consent" id="ag-consent" role="dialog" aria-live="polite" aria-labelledby="ag-consent-title" hidden>
    <div class="ag-consent__inner">
      <p class="ag-consent__title" id="ag-consent-title">${esc(ui.consentTitle)}</p>
      <p class="ag-consent__body">${escB(ui.consentBody)}</p>
      <div class="ag-consent__actions">
        <button type="button" class="ag-consent__btn ag-consent__btn--accept" data-consent-accept>${esc(ui.consentAccept)}</button>
        <button type="button" class="ag-consent__btn" data-consent-decline>${esc(ui.consentDecline)}</button>
        <a class="ag-consent__link" href="${esc(cookieUrl)}">${esc(ui.consentLink)}</a>
      </div>
    </div>
  </div>`);


/** hreflang block for one page: every locale plus x-default */
function hreflangBlock(slug) {
  const rows = locales.map((loc) => {
    const href = slug ? pageUrl(loc, slug) : homeUrl(loc);
    return `  <link rel="alternate" hreflang="${loc.hreflang}" href="${href}">`;
  });
  const xDefault = slug ? pageUrl(locales[0], slug) : homeUrl(locales[0]);
  rows.push(`  <link rel="alternate" hreflang="x-default" href="${xDefault}">`);
  return rows.join('\n');
}

/* ----------------------------------------------------------------- images */

const IMAGE_MODE = process.env.IMAGE_MODE === 'placeholder' ? 'placeholder' : 'remote';
if (IMAGE_MODE === 'placeholder') notices.push('IMAGE_MODE=placeholder — product images swapped for the local frame. Do not deploy this build.');

/* Campaign artwork: AGM's own regional pages reuse the English creatives in every
   language (it.agmglobalvision.eu, es.…, fr.…, pl.…, de.… all show the same English
   banners), so we do the same. Only the alt text is translated. */
const heroImage = (loc) => (IMAGE_MODE === 'placeholder' && loc.code === 'en'
  ? '/assets/placeholder.svg'
  : '/assets/img/campaign/hero-aw2026.jpg');
const promoImage = (loc, fallback) => {
  if (IMAGE_MODE === 'placeholder') return '/assets/placeholder.svg';
  return fallback || '';
};

const imgSrc = (p) => (IMAGE_MODE === 'placeholder' ? '/assets/placeholder.svg'
  : site.images.strategy === 'local' ? `/assets/img/${p.sku}.jpg` : p.image);

if (site.images.strategy === 'local') {
  notices.push('images.strategy=local — serving self-hosted copies; AGM permission must cover this.');
  for (const p of candidates) {
    if (!existsSync(join(ROOT, 'src/assets/img', `${p.sku}.jpg`))) {
      problems.push(`images.strategy is "local" but src/assets/img/${p.sku}.jpg is missing (run npm run fetch-images)`);
    }
  }
}

/* ------------------------------------------------------------ per-locale render */

const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ') + 'Z';
const landingFiles = [];
const pageFiles = [];

for (const loc of locales) {
  const ui = loc.ui;
  const copy = loc.copy;
  const money = new Intl.NumberFormat(loc.intlLocale, {
    style: 'currency', currency: catalogue.campaign.currency || 'EUR', maximumFractionDigits: 0
  });
  const eur = (n) => money.format(n).replace(/\u00a0/g, ' ');

  const langSwitcher = locales.map((other) => {
    const target = homePath(other);
    const current = other.code === loc.code;
    return `      <a href="${target || '/'}" hreflang="${other.hreflang}" lang="${other.htmlLang}"${current ? ' aria-current="true"' : ''}>${other.shortLabel}</a>`;
  }).join('\n');

  const legals = {
    PRIVACY_URL: legalPath(loc, 'privacy-policy'),
    COOKIE_URL: legalPath(loc, 'cookie-policy'),
    DISCLOSURE_URL: legalPath(loc, 'affiliate-disclosure'),
    TERMS_URL: legalPath(loc, 'terms-and-conditions'),
    CONTACT_URL: legalPath(loc, 'contact')
  };

  /* ---------------- landing page components ---------------- */

  const card = (p) => {
    const href = esc(p.ctaUrl);
    return `<article class="ag-card" data-sku="${esc(p.sku)}" data-section="${esc(p.section)}" data-type="${p.type}" data-detector="${p.specs.detector}" data-lens="${p.specs.lens}" data-lrf="${p.specs.rangefinder ? 1 : 0}" data-price="${p.price}" data-saving="${p.saving}" data-name="${esc(p.name.toLowerCase())}" data-idx="${live.indexOf(p)}">
  <label class="ag-pick"><input type="checkbox" class="pick" value="${esc(p.sku)}" aria-label="${esc(fill(ui.compareLabel, { name: p.name }))}"><span>${esc(ui.compareLabel)}</span></label>
  <a class="ag-card__hit" href="${href}" rel="sponsored noopener noreferrer" data-cta data-sku="${esc(p.sku)}" aria-label="${esc(fill(ui.cardAria, { name: p.name }))}">
    <span class="ag-photo"><img src="${esc(imgSrc(p))}" alt="${esc(p.imageAlt)}" width="563" height="375" loading="lazy" decoding="async"></span>
  </a>
  <span class="ag-info">
    <h3 class="ag-name">${esc(p.name)}</h3>
    <span class="ag-prices"><del>${eur(p.oldPrice)}</del> <strong>${eur(p.price)}</strong></span>
    <em>${esc(fill(ui.savePill, { amount: eur(p.saving), pct: p.savingPct }))}</em>
  </span>
  <a class="ag-cta" href="${href}" rel="sponsored noopener noreferrer" data-cta data-sku="${esc(p.sku)}">${esc(ui.viewProduct)}</a>
</article>`;
  };

  const groupBlock = (type, list, open) => `<details class="ag-group"${open ? ' open' : ''}>
  <summary>${esc(loc.groupLabels[type])} <small>(${esc(fill(list.length === 1 ? ui.groupCountOne : ui.groupCountMany, { n: list.length }))})</small></summary>
  <div class="ag-grid">
${list.map(card).join('\n')}
  </div>
</details>`;

  const sectionHTML = (sec) => {
    const products = live.filter((p) => p.section === sec.id);
    if (!products.length) return '';
    const text = loc.sections[sec.id];
    if (!text) { problems.push(`${loc.code}: no section strings for "${sec.id}"`); return ''; }
    const saving = Math.max(...products.map((p) => p.saving));
    const banner = sec.banner ? { ...sec.banner, src: promoImage(loc, sec.banner.src), alt: text.bannerAlt || sec.banner.alt } : null;

    const copyHtml = `<p class="ag-offer-kicker">${esc(text.kicker)}</p>
      <h2 class="ag-banner-title" id="${esc(sec.id)}-h">${esc(text.title)}</h2>
      <p class="ag-saving">${esc(fill(ui.savingUpTo, { amount: eur(saving) }))}</p>
      <p>${esc(text.body)}</p>
      <p class="ag-validity">${esc(text.validity)}</p>`;

    const shell = banner
      ? `<div class="ag-banner-shell">
    <img class="ag-section-banner" src="${esc(banner.src)}" alt="${esc(banner.alt)}" width="${banner.width}" height="${banner.height}" loading="lazy" decoding="async">
    <div class="ag-banner-copy">
      ${copyHtml}
    </div>
  </div>`
      : `<div class="ag-banner-shell ag-banner-shell--copy-only">
    <div class="ag-banner-copy">
      ${copyHtml}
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
  };

  const row = (p) => `<tr data-sku="${esc(p.sku)}" data-idx="${live.indexOf(p)}">
  <th scope="row">${esc(p.name)}</th>
  <td class="fmt">${esc(loc.typeShort[p.type])}</td>
  <td class="num">${eur(p.price)}</td>
  <td class="num was">${eur(p.oldPrice)}</td>
  <td class="num sav">−${eur(p.saving)}</td>
  <td class="num">${p.specs.detector} px</td>
  <td class="num">${p.specs.lens} mm</td>
  <td>${p.specs.rangefinder ? esc(ui.lrfYes) : esc(ui.lrfNo)}</td>
  <td><a class="spec" href="${esc(p.ctaUrl)}" rel="sponsored noopener noreferrer" data-cta data-sku="${esc(p.sku)}">${esc(ui.specLink)}</a></td>
</tr>`;

  const faqHtml = copy.faq.map(({ q, a }) => `<details class="ag-faq">
  <summary>${escB(q)}</summary>
  <p>${escB(a)}</p>
</details>`).join('\n');

  const pointsHtml = copy.choosePoints.map(({ title, body }) => `<li>
    <h3>${escB(title)}</h3>
    <p>${escB(body)}</p>
  </li>`).join('\n');

  const navCards = site.sections.map((sec) => {
    const list = live.filter((p) => p.section === sec.id);
    const saving = list.length ? Math.max(...list.map((p) => p.saving)) : 0;
    const text = loc.sections[sec.id] || {};
    return `<article>
    <p class="ag-offer-kicker">${esc(text.kicker || '')}</p>
    <h3>${esc(text.title || '')} <span>${esc(fill(ui.savingUpTo, { amount: eur(saving) }))}</span></h3>
    <p>${esc(text.body || '')}</p>
    <p class="ag-offer-validity">${esc(text.validity || '')}</p>
    <a href="#${esc(sec.id)}">${esc(fill(ui.shopSection, { title: text.title || '' }))}</a>
  </article>`;
  }).join('\n');

  const offerNav = `${navCards}
  <article>
    <p class="ag-offer-kicker">${escB(copy.navCompareKicker)}</p>
    <h3>${escB(copy.navCompareTitle)} <span>${esc(fill(ui.groupCountMany, { n: live.length }))}</span></h3>
    <p>${escB(copy.navCompareBody)}</p>
    <p class="ag-offer-validity">${esc(ui.thDetector)} · ${esc(ui.thLens)} · ${esc(ui.thLrf)} · ${esc(ui.thSaving)}</p>
    <a href="#compare">${escB(copy.navCompareCta)}</a>
  </article>`;

  const spotlightSection = site.sections.find((s) => s.spotlight && s.banner);
  const spotlightList = spotlightSection ? live.filter((p) => p.section === spotlightSection.id) : [];
  const spotlightSaving = spotlightList.length ? Math.max(...spotlightList.map((p) => p.saving)) : 0;
  const spotText = spotlightSection ? loc.sections[spotlightSection.id] : null;
  const spotlightHtml = spotlightSection && spotText
    ? `<aside class="ag-spotlight" aria-label="${esc(spotText.title)}">
  <div class="ag-banner-shell">
    <img class="ag-section-banner" src="${esc(promoImage(loc, spotlightSection.banner.src))}" alt="${esc(spotText.bannerAlt || spotlightSection.banner.alt)}" width="${spotlightSection.banner.width}" height="${spotlightSection.banner.height}" fetchpriority="high" decoding="async">
    <div class="ag-banner-copy">
      <p class="ag-offer-kicker">${esc(spotText.kicker)}</p>
      <h2 class="ag-banner-title">${esc(spotText.title)}</h2>
      <p class="ag-saving">${esc(fill(ui.savingUpTo, { amount: eur(spotlightSaving) }))}</p>
      <p class="ag-validity">${esc(spotText.validity)}</p>
      <a class="ag-cta ag-spotlight__cta" href="#${esc(spotlightSection.id)}">${esc(spotText.spotlightCta || ui.jumpToCards)}</a>
    </div>
  </div>
</aside>`
    : '';

  /* JSON-LD */
  const jsonld = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        '@id': `${base || '[AFFILIATE_DOMAIN]'}${prefixOf(loc)}/#website`,
        url: homeUrl(loc),
        name: site.affiliate.siteName,
        inLanguage: loc.htmlLang
      },
      {
        '@type': 'Organization',
        '@id': `${base || '[AFFILIATE_DOMAIN]'}/#organization`,
        name: site.affiliate.legalEntity,
        url: `${base || '[AFFILIATE_DOMAIN]'}/`,
        description: copy.disclosureLine
      },
      {
        '@type': ['WebPage', 'CollectionPage'],
        '@id': `${homeUrl(loc)}#webpage`,
        url: homeUrl(loc),
        name: copy.title,
        description: copy.metaDescription,
        inLanguage: loc.htmlLang,
        isPartOf: { '@id': `${base || '[AFFILIATE_DOMAIN]'}${prefixOf(loc)}/#website` },
        publisher: { '@id': `${base || '[AFFILIATE_DOMAIN]'}/#organization` },
        about: { '@id': `${homeUrl(loc)}#itemlist` }
      },
      {
        '@type': 'ItemList',
        '@id': `${homeUrl(loc)}#itemlist`,
        name: copy.title,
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

  const bodyFlags = [
    spotlightHtml ? 'has-spotlight' : '',
    ...site.sections.map((s) => (s.spotlight ? `spotlight-${s.id}` : ''))
  ].filter(Boolean).join(' ');

  const values = {
    HTML_LANG: loc.htmlLang,
    LOCALE: loc.code,
    INTL_LOCALE: loc.intlLocale,
    OG_LOCALE: loc.ogLocale,
    HREFLANG: hreflangBlock(''),
    HREFLANG_SELF: loc.hreflang,
    LANG_SWITCHER: langSwitcher,
    TITLE: escB(copy.title),
    META_DESCRIPTION: escB(copy.metaDescription),
    OG_TITLE: escB(copy.ogTitle),
    OG_DESCRIPTION: escB(copy.ogDescription),
    OG_IMAGE: esc(`${base}${heroImage(loc)}`),
    OG_IMAGE_ALT: escB(copy.heroAlt),
    CANONICAL: esc(homeUrl(loc)),
    ROBOTS: robots,
    SITE_NAME: esc(site.affiliate.siteName),
    H1: escB(copy.h1),
    HERO_KICKER: escB(copy.heroKicker),
    HERO_HEADLINE: copy.heroHeadline,
    HERO_INTRO: escB(copy.heroIntro),
    HERO_DATES: escB(copy.heroDates),
    HERO_ALT: escB(copy.heroAlt),
    HERO_IMAGE: esc(heroImage(loc)),
    INTRO: escB(copy.intro),
    OFFER_PERIOD: esc(loc.campaign.offerPeriod),
    PERIOD_SHORT: esc(loc.campaign.periodShort),
    DISCLOSURE_LINE: escB(copy.disclosureLine),
    DISCLOSURE_FULL: escB(copy.disclosureFull),
    FINDER_HEADING: esc(copy.finderHeading),
    FINDER_INTRO: escB(copy.finderIntro),
    COMPARE_HEADING: esc(copy.compareHeading),
    COMPARE_INTRO: escB(copy.compareIntro),
    NAV_COMPARE_KICKER: escB(copy.navCompareKicker),
    CHOOSE_HEADING: esc(copy.chooseHeading),
    CHOOSE_INTRO: escB(copy.chooseIntro),
    OFFER_HEADING: esc(copy.offerHeading),
    OFFER_BODY: escB(copy.offerBody),
    SHIPPING_STATEMENT: escB(copy.shippingStatement),
    FAQ_HEADING: escB(copy.faqHeading),
    ABOUT_HEADING: esc(copy.aboutHeading),
    ABOUT_BODY: escB(copy.aboutBody),
    LEGAL_ENTITY: esc(site.affiliate.legalEntity),
    CONTACT_EMAIL: esc(site.affiliate.contactEmail),
    SOURCE_URL: esc(catalogue.campaign.sourceUrl),
    COUNT: String(live.length),
    COUNT_TEXT: esc(fill(live.length === 1 ? ui.countOne : ui.countMany, { n: live.length })),
    MIN_PRICE: String(Math.floor(minPrice / 5) * 5),
    MAX_PRICE: String(Math.ceil(maxPrice / 5) * 5),
    MIN_PRICE_LABEL: esc(eur(Math.floor(minPrice / 5) * 5)),
    MAX_PRICE_LABEL: esc(eur(Math.ceil(maxPrice / 5) * 5)),
    YEAR: String(new Date().getFullYear()),
    FOOTER_LEGAL: esc(fill(ui.footerLegal, { year: new Date().getFullYear(), entity: site.affiliate.legalEntity })),
    JS_IMAGE_FALLBACK: esc(loc.js.imageFallback),
    JS_COMPARE_PINNED: esc(loc.js.comparePinnedNote),
    JS_MODEL_ONE: esc(loc.js.modelWordOne),
    JS_MODEL_MANY: esc(loc.js.modelWordMany),
    JS_LIST_NAME: esc(loc.js.analyticsListName),
    JSONLD: JSON.stringify(jsonld, null, 2),
    GTM_HEAD,
    GTM_BODY,
    CONSENT_BANNER: consentBanner(ui, legalPath(loc, 'cookie-policy')),
    SPOTLIGHT: spotlightHtml,
    OFFER_NAV: offerNav,
    SECTIONS: site.sections.map(sectionHTML).join('\n'),
    COMPARE_ROWS: live.map(row).join('\n'),
    FAQ: faqHtml,
    CHOOSE_POINTS: pointsHtml,
    ...legals,
    ...Object.fromEntries(Object.entries(ui).map(([k, v]) => [`UI_${k.toUpperCase()}`, esc(v)]))
  };

  let html = template.replace(/\{\{([A-Z0-9_]+)\}\}/g, (m, key) => {
    if (!(key in values)) { problems.push(`${loc.code}: template placeholder without a value: ${key}`); return ''; }
    return values[key];
  });

  
/* copy strings may still carry bracketed legacy tokens */
  const tokens = {
    '[AFFILIATE LEGAL ENTITY]': site.affiliate.legalEntity,
    '[AFFILIATE SITE NAME]': site.affiliate.siteName,
    '[CONTACT EMAIL]': site.affiliate.contactEmail,
    '[CONTACT URL]': legalPath(loc, 'contact'),
    '[PRIVACY POLICY URL]': legalPath(loc, 'privacy-policy'),
    '[COOKIE POLICY URL]': legalPath(loc, 'cookie-policy'),
    '[AFFILIATE DISCLOSURE URL]': legalPath(loc, 'affiliate-disclosure')
  };
  for (const [token, value] of Object.entries(tokens)) if (value) html = html.split(token).join(value);

  html = html.replace('<body', `<body class="${bodyFlags}" data-campaign="${esc(catalogue.campaign.id)}" data-currency="${esc(catalogue.campaign.currency)}" data-analytics="${site.analytics.enabled ? 'on' : 'off'}" data-consent-required="${site.analytics.requireConsent ? 'on' : 'off'}" data-layer="${esc(site.analytics.dataLayerName)}"`);

  const landingPath = loc.code === 'en' ? 'index.html' : `${loc.code}/index.html`;
  landingFiles.push({ locale: loc.code, path: landingPath, url: homeUrl(loc), html, title: copy.h1 });

  /* ---------------- policy pages ---------------- */

  const hreflangPage = (slug) => hreflangBlock(slug);
  for (const [slug, page] of Object.entries(loc.pages)) {
    const canonical = pageUrl(loc, slug);
    const pageJsonLd = {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'WebSite',
          '@id': `${base || '[AFFILIATE_DOMAIN]'}${prefixOf(loc)}/#website`,
          url: homeUrl(loc),
          name: site.affiliate.siteName,
          inLanguage: loc.htmlLang
        },
        {
          '@type': 'WebPage',
          '@id': `${canonical}#webpage`,
          url: canonical,
          name: page.title,
          description: page.metaDescription,
          inLanguage: loc.htmlLang,
          isPartOf: { '@id': `${base || '[AFFILIATE_DOMAIN]'}${prefixOf(loc)}/#website` },
          publisher: {
            '@type': 'Organization',
            name: site.affiliate.siteName,
            url: `${base || '[AFFILIATE_DOMAIN]'}/`
          },
          dateModified: catalogue.campaign.snapshotDate
        }
      ]
    };

    const linkify = (s) => s.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, (m) => `<a href="mailto:${m}">${m}</a>`);
    const blocks = page.blocks.map((block) => {
      const paras = (block.p || []).map((t) => `  <p>${linkify(escB(t))}</p>`).join('\n');
      const list = block.list ? `\n  <ul>\n${block.list.map((li) => `    <li>${linkify(escB(li))}</li>`).join('\n')}\n  </ul>` : '';
      return `  <h2>${escB(block.h2)}</h2>\n${paras}${list}`;
    }).join('\n\n');

    const pageNavLinks = Object.entries(loc.pageNav)
      .map(([pslug, label]) => `      <a href="${legalPath(loc, pslug)}"${pslug === slug ? ' aria-current="page"' : ''}>${esc(label)}</a>`)
      .join('\n');

    const pageValues = {
      HTML_LANG: loc.htmlLang,
      LOCALE: loc.code,
      OG_LOCALE: loc.ogLocale,
      HREFLANG: hreflangPage(slug),
      HREFLANG_SELF: loc.hreflang,
      LANG_SWITCHER: langSwitcher,
      TITLE: esc(`${page.title} — ${site.affiliate.siteName}`),
      META_DESCRIPTION: escB(page.metaDescription),
      ROBOTS: robots,
      CANONICAL: esc(canonical),
      SITE_NAME: esc(site.affiliate.siteName),
      HOME_URL: esc(homeUrl(loc)),
      KICKER: esc(page.kicker),
      H1: esc(page.title),
      UPDATED_LINE: esc(fill(ui.legalUpdated, { date: loc.updated })),
      INTRO: escB(page.intro),
      LEGAL_NAV: pageNavLinks,
      BLOCKS: blocks,
      SOURCE_URL: esc(catalogue.campaign.sourceUrl),
      FOOTER_LEGAL: esc(fill(ui.footerLegal, { year: new Date().getFullYear(), entity: site.affiliate.legalEntity })),
      YEAR: String(new Date().getFullYear()),
      JSONLD: JSON.stringify(pageJsonLd, null, 2),
      GTM_HEAD,
      GTM_BODY,
      CONSENT_BANNER: consentBanner(ui, legalPath(loc, 'cookie-policy')),
      ...legals,
      ...Object.fromEntries(Object.entries(ui).map(([k, v]) => [`UI_${k.toUpperCase()}`, esc(v)]))
    };

    /* the footer line wants a real mailto, so build it after escaping */
    pageValues.LEGAL_FOOT = esc(fill(ui.legalFoot, { email: '§EMAIL§' }))
      .replace('§EMAIL§', `<a href="mailto:${esc(site.affiliate.contactEmail)}">${esc(site.affiliate.contactEmail)}</a>`)
      .replace(esc(ui.legalFootLink), `<a href="${esc(catalogue.campaign.sourceUrl)}" rel="noopener">${esc(ui.legalFootLink)}</a>`);

    let pageHtml = pageTemplate.replace(/\{\{([A-Z0-9_]+)\}\}/g, (m, key) => {
      if (!(key in pageValues)) { problems.push(`${loc.code}/${slug}: page placeholder without a value: ${key}`); return ''; }
      return pageValues[key];
    });
    for (const [token, value] of Object.entries(tokens)) if (value) pageHtml = pageHtml.split(token).join(value);

    const leftovers = pageHtml.match(/\{\{[A-Z0-9_]+\}\}/g);
    if (leftovers) problems.push(`${loc.code}/${slug}: unresolved placeholders ${[...new Set(leftovers)].join(', ')}`);

    const filePath = loc.code === 'en' ? `${slug}.html` : `${loc.code}/${slug}.html`;
    pageFiles.push({ locale: loc.code, slug, path: filePath, url: canonical, html: pageHtml, title: page.title });
  }

  /* keep the generated page HTML for the write step below */
  loc.__html = html;
  loc.__path = landingPath;
}

/* --------------------------------------------------------------- warnings */

for (const loc of locales) {
  const placeholders = [...new Set((loc.__html.match(/\[[A-Z][A-Z0-9 _]{2,}\]/g) || []))];
  if (placeholders.length) notices.push(`${loc.code}: unresolved placeholders ${placeholders.join(', ')}`);
}
if (blocked.length) notices.push(`Excluded (blocked in data): ${blocked.map((p) => p.name).join(', ')}`);
const imageDup = live.filter((p) => /duplicate/i.test(p.notes || ''));
if (imageDup.length) notices.push(`Image QA open: ${imageDup.map((p) => p.name).join(', ')} — AGM image file is shared with another SKU.`);
for (const sec of site.sections) {
  const list = live.filter((p) => p.section === sec.id);
  const saving = list.length ? Math.max(...list.map((p) => p.saving)) : 0;
  notices.push(sec.banner
    ? `Section "${sec.id}" uses AGM campaign creative; the artwork must print the same saving this build computes (${saving ? '€' + saving : 'n/a'}).`
    : `Section "${sec.id}" has no campaign creative — rendered as the gradient banner panel.`);
}
const age = (Date.now() - new Date(catalogue.campaign.snapshotDate).getTime()) / 86400000;
if (age > 30) notices.push(`Price snapshot is ${Math.round(age)} days old — re-verify against the AGM offer page before launch.`);
if (locales.length < LOCALE_ORDER.length) {
  notices.push(`Only ${locales.length} of ${LOCALE_ORDER.length} locales built (${locales.map((l) => l.code).join(', ')}).`);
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
await cp(join(ROOT, 'src/assets'), join(DIST, 'assets'), { recursive: true });
if (gtmAsset) {
  await writeFile(join(DIST, 'assets/gtm.js'), gtmAsset, 'utf8');
  notices.push(`Google Tag Manager ${GTM_ID} on every page, Consent Mode defaults denied until the banner is accepted.`);
}

for (const loc of locales) {
  const target = join(DIST, loc.__path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, loc.__html, 'utf8');
}
for (const page of pageFiles) {
  const target = join(DIST, page.path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, page.html, 'utf8');
}

await writeFile(join(DIST, 'robots.txt'), [
  '# Affiliate landing page. Never block Googlebot or AdsBot here.',
  'User-agent: *',
  'Allow: /',
  '',
  site.publishing.indexable ? `Sitemap: ${base}/sitemap.xml` : '# sitemap withheld while publishing.indexable is false',
  ''
].join('\n'));

if (site.publishing.indexable && base) {
  const urls = [...landingFiles.map((l) => l.url), ...pageFiles.map((p) => p.url)];
  await writeFile(join(DIST, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urls.map((u) => `  <url>
    <loc>${u}</loc>
    <lastmod>${catalogue.campaign.snapshotDate}</lastmod>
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
<p class="ag-intro">This page does not exist. <a href="/" style="color:#c24116;font-weight:700">Return to ${esc(site.affiliate.siteName)}</a>.</p>
</main></body></html>
`);

await writeFile(join(DIST, 'build-report.json'), JSON.stringify({
  builtAt: stamp,
  base,
  robots,
  locales: locales.map((l) => ({
    code: l.code,
    url: homeUrl(l),
    lang: l.htmlLang,
    prefix: prefixOf(l) || '/',
    pages: Object.keys(l.pages)
  })),
  publishedProducts: live.length,
  sections: site.sections.map((s) => ({
    id: s.id,
    products: live.filter((p) => p.section === s.id).length,
    maxSaving: Math.max(0, ...live.filter((p) => p.section === s.id).map((p) => p.saving)),
    creative: s.banner ? s.banner.src : 'gradient panel'
  })),
  excluded: blocked.map((p) => ({ sku: p.sku, name: p.name, reason: p.notes })),
  approvedSkus: [...approved],
  notices
}, null, 2) + '\n');

console.log(`✓ built ${landingFiles.length} localized offer pages + ${pageFiles.length} policy pages — ${live.length} products, robots "${robots}"`);
console.log(`  base: ${base}`);
console.log(`  locales: ${locales.map((l) => l.code + ' → ' + homeUrl(l)).join('  ')}`);
for (const n of notices) console.log('  ! ' + n);
