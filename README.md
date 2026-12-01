# AGM Autumn / Winter 2026 — affiliate offer landing page

A single, campaign-specific landing page for European visitors: **17 selected handheld AGM thermal
monoculars and thermal / digital binoculars**, the seasonal price, the previous price, and an honest
comparison tool. Every purchase path leaves for AGM EU.

Built to the specification `agm-eu-affiliate-landing-page-spec.md` (v1.0). Static HTML out of the box —
no framework, no runtime, no third-party scripts, no cookies.

**Live:** https://agm-eu-offers.vercel.app

| | |
| --- | --- |
| Hero | `docs/01-hero.jpg` |
| Deal Finder + cards | `docs/05-grid.jpg` |
| Comparison table | `docs/02-compare.jpg` |
| FAQ + legal | `docs/03-faq.jpg` |
| Mobile 390 px | `docs/04-mobile.jpg` |

## What is in the box

| Path | What it is |
| --- | --- |
| `data/catalog.json` | The catalogue: 18 product records, prices, official URLs, images, publish status |
| `data/site.json` | Copy, affiliate placeholders, publishing gates, analytics switches |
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
sorts by saving, price or name. It stays in sync with the comparison table. Every control is a native
`select` / `input[type=range]`, so keyboard and screen-reader use work without custom key handling.

**Compare up to three.** Ticking a card pins it; the comparison table then shows only pinned models.
Unticked, the table follows the filtered list. The fourth box is disabled rather than silently ignored.

**Measurement without surveillance.** `app.js` pushes `view_item_list`, `select_item` and
`affiliate_outbound_click` into a `dataLayer`, and only after `window.agmConsent(true)` is called from
your consent setup. Nothing leaves the browser on its own. No `purchase` event exists on this domain —
checkout happens on AGM EU.

## Publish gates (read before advertising)

The page ships as a **staging** build: `robots` is `noindex,follow`, the canonical and the legal entity
are still placeholders, and no SKU is marked approved. To go live:

1. `data/site.json` → fill `affiliate` (legal entity, site name, contact, privacy, cookie, disclosure URLs)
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
