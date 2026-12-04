# Night Vision Database™ — AGM Autumn / Winter 2026 affiliate offer site, six languages

A single, campaign-specific landing page for European visitors: **17 selected handheld AGM thermal
monoculars and thermal / digital binoculars**, the seasonal price, the previous price, and an honest
comparison tool. Every purchase path leaves for AGM EU.

Built to the specification `agm-eu-affiliate-landing-page-spec.md` (v1.0). Static HTML out of the box —
no framework, no runtime, no third-party scripts, no cookies.

**Live:** https://agm-eu-offers.vercel.app

| | |
| --- | --- |
| Banner first, then title, disclosure and offer cards | `docs/01-hero.jpg` |
| Section banner shell, accordion group, product cards | `docs/02-grid.jpg` |
| Selection guide, full-width justified text | `docs/03-guide.jpg` |
| Mobile 390 px — gradient hero | `docs/04-mobile.jpg` |
| Mobile 390 px — product rows | `docs/05-mobile-cards.jpg` |
| Policy page — desktop | `docs/07-legal-page.jpg` |
| Policy page — mobile | `docs/06-legal-mobile.jpg` |

Page order: banner → title → intro → disclosure → offer cards → Special Promotion → Stock Clearance →
Deal Finder → comparison → terms → selection guide → FAQ → about. The banner leads the page (no title
band above it), the offer photography sits directly under the offer cards, and the Deal Finder sits below
the grids it filters, with a link back up to the results.

## Design

The layout replicates the live AGM offer page rather than imitating it loosely: measured from
`agmglobalvision.eu/news/agm-special-offers` and rebuilt as its own CSS. 1180px container, white panels
capped with a 4px `#d94a1c` rule, `#f8f8f8` accordion groups `(N models)`, an
`auto-fill minmax(245px,1fr)` card grid, `#c24116` prices with struck-through previous prices and peach
`Save €X · Y%` pills, dark `#1d1d1d → #151515` banner copy panels, Arial throughout — plus the same
mobile behaviour: the hero photograph is replaced by the gradient hero block below 700px and cards
collapse to an 88px thumbnail row.

What the original does not have, and this page needs: the Deal Finder, the comparison table, the
affiliate disclosure and the FAQ. All four are rendered with the same components. `COMPLIANCE-NOTES.md`
§4 records the four deliberate deviations — the page title is the `h1` (as on AGM's page), the Stock
Clearance section cannot use AGM's €660 creative because this subset's deepest cut is €455, the campaign
photography shows hunting with rifles (a policy decision for the advertiser), and the live page confirms
the brief's product count was wrong.

## What is in the box

| Path | What it is |
| --- | --- |
| `data/catalog.json` | The catalogue: 18 product records, prices, official URLs, images, publish status |
| `data/site.json` | Copy, offer sections (incl. campaign creative), affiliate identity and policy URLs, publishing gates, analytics switches |
| `data/pages.json` | Text of the five policy pages (privacy, cookies, disclosure, terms, contact) |
| `src/page-template.html` | Shell for the policy pages: top strip, single panel, policy nav, footer |
| `src/template.html` | The page shell with `{{PLACEHOLDERS}}` |
| `src/assets/styles.css` | Design system, mobile-first, no inline styles (strict CSP) |
| `src/assets/app.js` | Deal Finder, comparison pinning, consent-gated measurement |
| `scripts/build.mjs` | Renders `dist/` from data, fails the build on inconsistency |
| `scripts/check.mjs` | Post-build compliance gate — 34 assertions |
| `scripts/serve.mjs` | Local preview with the same security headers as production |
| `COMPLIANCE-NOTES.md` | Spec defects found, data provenance, launch gate |

## Commands

```bash
npm run build     # data -> dist/ (index.html, robots.txt, 404.html, build-report.json)
npm run check     # compliance + consistency gate against the built HTML
npm run verify    # both
npm run serve     # http://127.0.0.1:4180/ with production headers

IMAGE_MODE=placeholder npm run build   # offline build: product images swapped for a local frame
```

The build refuses to produce a page when:

- a price does not equal `previous − current`,
- a CTA lacks a UTM parameter or a sponsored `rel`,
- the headline saving in the title exceeds the largest live saving,
- `publishing.indexable` is `true` while `publishing.approvedSkus` is still empty,
- a placeholder in the template has no value,
- a blocked product would appear on the page.

## How the page is put together

**Server-rendered first.** All 17 products, prices, comparison rows, the disclosure and the FAQ
questions are in `index.html`. The Deal Finder, sorting and compare-pinning are enhancements on top of
that HTML, so a crawler — and a visitor with JavaScript off — sees the whole offer.

**One source of truth.** Cards, comparison rows and the `ItemList` JSON-LD are generated from
`catalog.json` in the same pass, so the structured data cannot drift from the page. `check.mjs` then
verifies the rendered counts against the data.

**Deal Finder** filters on device format, detector resolution, laser rangefinder and maximum price, and
sorts by offer order, saving, price or name — the default is the merchant's own order, so the page opens
exactly like AGM's. It stays in sync with the comparison table. Every control is a native
`select` / `input[type=range]`, so keyboard and screen-reader use work without custom key handling.

**Compare up to three.** Ticking a card pins it; the comparison table then shows only pinned models.
Unticked, the table follows the filtered list. The fourth box is disabled rather than silently ignored.

**Measurement without surveillance.** `app.js` pushes `view_item_list`, `select_item` and
`affiliate_outbound_click` into a `dataLayer`, and only after `window.agmConsent(true)` is called from
your consent setup. Nothing leaves the browser on its own. No `purchase` event exists on this domain —
checkout happens on AGM EU.

## Publish gates (read before advertising)

The page ships as a **staging** build: `robots` is `noindex,follow`, the canonical and the legal entity
(contact and legal URLs) are still placeholders and no SKU is marked approved. To go live:

1. `data/site.json` → the site name and operator are already `AGMEUROPROMO`; still fill `affiliate.contactEmail`, `contactUrl`, `privacyUrl`, `cookieUrl` and `disclosureUrl`
   and set `destination.baseUrl` if you are not deploying to Vercel (the build otherwise derives the
   canonical from `SITE_URL` or `VERCEL_PROJECT_PRODUCTION_URL`).
2. `publishing.approvedSkus` → list the SKUs AGM has approved in writing. Leave it empty and every
   non-blocked product renders; fill it and only those SKUs render.
3. `publishing.indexable` → `true` only if the page passes original-content review and you want it indexed.
4. `publishing.publishMode` → `live`.
5. Re-verify every price against AGM EU (`data/catalog.json` → `campaign.snapshotDate` is checked by
   the build and warns once it is more than 30 days old).

Full checklist and the defects found in the specification are in `COMPLIANCE-NOTES.md`.

## Deploy

Vercel runs `node scripts/build.mjs` and serves `dist/`:

```bash
vercel link --yes --scope <team-slug> --project agm-eu-offers
vercel deploy --prod --yes
```

`vercel.json` sets the response headers: CSP (self + AGM images only), HSTS, `nosniff`, referrer policy,
permissions policy, `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy: same-origin`. Fonts are cached
for a year; HTML and unhashed assets revalidate, so a price change is never stranded in a cache.

## Licences and assets

Page code and copy: this repository. Fonts: Archivo and IBM Plex Mono (SIL Open Font License 1.1),
self-hosted from `src/assets/fonts/`.

**Product images are AGM's property and are included here for the authorised affiliate page only.**
`src/assets/img/` holds copies of the official files downloaded from `www.agmglobalvision.eu` by
`npm run fetch-images`. Hosting them on the affiliate domain requires AGM's written permission; if that
permission is not granted:

```bash
# data/site.json -> images.strategy: "remote"   (link the official URLs instead)
rm -rf src/assets/img && npm run verify
```

With `remote`, images may be blocked or throttled by AGM's CDN; each card then falls back to a labelled
frame rather than a broken picture (`app.js`, 12s timeout plus the `error` handler).

Fonts: Archivo and IBM Plex Mono, self-hosted, SIL OFL 1.1. `src/assets/og.jpg` is generated from
`src/assets/_og-card.html`, which uses nothing but those fonts and CSS.

## Presentation rules

The rendered page carries no build forensics: no build stamp, no snapshot date, no model count in the
terms table, no repository or framework references. Campaign dates on the page are the offer's real
dates, not file dates. `npm run check` fails the build if a build timestamp, snapshot date, build path or
unresolved site-name placeholder reaches the HTML.

The site name and operator name are a single config value — `affiliate.siteName` and
`affiliate.legalEntity` in `data/site.json`, both `AGMEUROPROMO`. It is rendered in the top strip, the
footer, the about panel, the disclosure, the FAQ, the JSON-LD organization, `og:site_name` and the 404
page. Change it in one place.

## Policy pages

Five standalone pages are built from `data/pages.json`, each with its own `h1`, description, canonical,
policy nav, `mailto` contacts and a link back to the offers:

| Page | URL |
| --- | --- |
| Privacy Policy | `/privacy-policy` |
| Cookie Policy | `/cookie-policy` |
| Affiliate Disclosure | `/affiliate-disclosure` |
| Terms & Conditions | `/terms-and-conditions` |
| Contact | `/contact` |

They are real files in `dist/` (`privacy-policy.html` etc.), resolved by Vercel's `cleanUrls`, so the URLs
work without an extension. The offer page footer, the About panel and the disclosure note all link to
them; `npm run check` resolves every internal `href` against the built files and fails if a link points at
something that does not exist.

The text is written to match what the build actually does: no cookies are set, no third-party scripts run,
interaction events are consent-gated, and AGM EU is the seller for every product. Edit `data/pages.json`
and the pages rebuild — nothing is hardcoded in the templates.

**Before publishing**, have a lawyer in the operator's jurisdiction review `/terms-and-conditions` and
`/privacy-policy`: they identify the operator by trade name only, state that the postal address is
available on request, and defer to the law of the operator's member state. Those three points should be
replaced with the registered entity details once known.

## Localization

Six locales are built from `data/i18n/<code>.json`. Nothing human-readable lives in the
templates, so adding a language means adding one file.

| Locale | Landing | Policy pages | `html lang` | hreflang | og:locale | Prices |
| --- | --- | --- | --- | --- | --- | --- |
| English | `/` | `/privacy-policy` … | `en` | `en` | `en_GB` | €435 |
| Spanish | `/es` | `/es/privacy-policy` … | `es` | `es` | `es_ES` | 435 € |
| French | `/fr` | `/fr/privacy-policy` … | `fr` | `fr` | `fr_FR` | 435 € |
| German | `/de` | `/de/privacy-policy` … | `de` | `de` | `de_DE` | 435 € |
| Italian | `/it` | `/it/privacy-policy` … | `it` | `it` | `it_IT` | 435 € |
| Polish | `/pl` | `/pl/privacy-policy` … | `pl` | `pl` | `pl_PL` | 435 € |

What is translated, per locale: every page string (title, description, Open Graph, H1, intro, disclosure,
offer cards, filter labels, table headers, FAQ, selection guide, terms, About), all five policy pages in
full, the campaign artwork (banner text is re-rendered inside the JPEG), JSON-LD `inLanguage`, currency
formatting via `Intl.NumberFormat`, and the JavaScript strings (result count, compare note, image
fallback, analytics list name).

Cross-linking: every page carries six `<link rel="alternate" hreflang>` entries plus `x-default` pointing
at the English page, a self-referencing hreflang, and a language switcher in the top strip. Policy URLs use
the same slugs in every language.

Campaign artwork is the English creative in every language, because AGM does exactly that on its own
regional pages (`it.`, `es.`, `fr.`, `pl.`, `de.agmglobalvision.eu/news/agm-special-offers` all show the same
English banners). Only the `alt` text of the hero and the Special Promotion banner is translated per locale,
and the surrounding page copy carries the message in the local language. Generating localized versions of the
banners was tried and dropped: AGM's headline is baked into the JPEG, and no re-composition of the photography
looked as good as the original creative.

`npm run check` runs 393 assertions: per-locale `lang`, canonical, hreflang completeness, self-reference,
`x-default`, `og:locale`, price formatting, card/row counts, policy-page h1 + canonical + hreflang + word
count, the English campaign creative plus its translated alt text on every locale, JSON-LD `inLanguage`,
and an English-leakage detector that fails the
build if a translated string is still printing its English original.

## Google Tag Manager and consent

`site.json` owns the tag: `analytics.gtmId` (`GTM-53488JGJ`), `analytics.consentBanner`,
`analytics.consentStorageKey` (`agm-consent`). `scripts/build.mjs` generates `dist/assets/boot.js`
from those values and both page templates load it in `<head>`, followed by the usual
`ns.html?id=…` noscript frame after `<body>`.

It is not the raw snippet. The site's own Cookie Policy says no third-party scripts and no cookies
are used, so the tag ships under **Google Consent Mode v2**:

1. `boot.js` sets `ad_storage`, `ad_user_data`, `ad_personalization` and `analytics_storage` to
   `denied` *before* requesting the container, so the container runs with no cookies and no identifiers.
2. A banner (localized, six languages) offers Accept / Decline plus a link to the Cookie Policy.
   The answer is stored in `localStorage` under `agm-consent` and applied on the next visit.
3. Accepting pushes `gtag('consent','update', … granted)` and the container may then store
   `_ga`, `_ga_*` and `_gcl_au`. Declining keeps everything denied; the offers, filters and
   comparison keep working either way.

The Content-Security-Policy in `vercel.json` allows the Google hosts in `script-src`,
`img-src`, `connect-src` and `frame-src`; without that the tag is silently blocked.
The Cookie Policy and Privacy Policy were rewritten in all six locales to describe exactly this,
including the new cookie list — do not reintroduce a "loads no third-party scripts" claim.

The loader is deliberately **not** named `gtm.js`: ad blockers commonly filter first-party files by
that filename, which silently killed the tag for blocking visitors. `boot.js` is the same code.
