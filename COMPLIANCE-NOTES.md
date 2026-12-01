# Compliance notes

Everything in this file is a finding made while building the page against
`agm-eu-affiliate-landing-page-spec.md` v1.0 (1 December 2026). It is written for the person who has to
get the page past Google Ads review and past AGM's legal team — not for a developer.

---

## 1. Defects in the specification itself

These are internal inconsistencies in the brief. None of them block the build; all of them need an
answer from AGM or the affiliate before launch.

### 1.1 Product count: the brief says 19, the tables contain 18

§5 asks for "19 product records from the current source landing page (§8)". §8 contains three tables:

| Group | Heading in §8 | Rows given |
| --- | --- | --- |
| A | "Thermal Monoculars (5 models)" | 5 |
| B | "Thermal & Digital Binoculars (4 models)" | **3** |
| C | "Thermal Monoculars (10 models)" | 10 |
| | | **18 rows** |

The heading of group B claims four models but three are listed, which would bring the total to 19. One
binocular SKU is missing from the brief — almost certainly `AGM ObservIR LRF 50-640`, which §5 also
mentions ("The ObservIR LRF 50-640 price differs between offer and product pages") but which appears in
no table. **The page therefore ships 18 records, 17 of them publishable.** If AGM confirms the missing
binocular, add it to `data/catalog.json` — the card, the comparison row and the JSON-LD count all follow
from that one record.

### 1.2 Two SKUs share one official image

The image URLs in §8 for these two products return a byte-identical file:

- `AGM FUZION TM25-384` → `products/8098/images/middle/01.jpg`
- `AGM FUZION TM35-640` → `products/8100/images/middle/01.jpg`

Verified by MD5 (`a970be5a10…`) and identical size (31,800 bytes). Both URLs are 200 and both are what
AGM's own site links to, so this is AGM's mapping, not a transcription error on our side. One of the two
cards is still showing the wrong device. Flagged in `data/catalog.json` (`notes`) and surfaced as a build
notice. **AGM must confirm which photograph belongs to which SKU.**

### 1.3 The blocked SKU is genuinely blocked

`AGM Fuzion LRF TM25-384` is marked BLOCKED in §8 because the linked page title/SKU mapping did not
verify. It is `publishStatus: "blocked"` in the data, which excludes it from the cards, the comparison
table, the JSON-LD and the ad-facing count — and `check.mjs` fails the build if its name or URL appears
in the output. Its CTA is not live anywhere.

`AGM Fuzion LRF TM35-384` is included but carries the brief's "verify exact URL/image mapping" caveat.

### 1.4 The £/€ title claim is checkable, and it is true

§4's title promises "Save Up to €670". The largest live saving in the catalogue is €670
(ObservIR LRF 60-1280: €6,720 → €6,050). The build parses the title's amount and fails if it ever
exceeds the real maximum, so a price update cannot leave an inflated headline behind.

### 1.5 Prices could not be independently re-verified

Every price in `data/catalog.json` is transcribed from the brief's snapshot (dated 1 December 2026).
`www.agmglobalvision.eu` answers datacenter clients with a Cloudflare interstitial, so the figures could
not be re-scraped, and the build records this rather than pretending the data is fresh. The
`campaign.snapshotDate` drives a warning once it is more than 30 days old. **Someone must open the AGM
offer page in a normal browser on launch day and confirm all 18 pairs of prices.**

### 1.6 Shipping claim

§7 includes AGM's "free EU shipping over €350" statement but instructs that it must be verified for
affiliate-linked products and every target country. It is not verified, so the page uses the brief's
approved fallback sentence instead: *"See AGM EU for current shipping costs and delivery terms."*

---

## 2. What the page states, and on what basis

### 2.1 Specifications

The brief forbids inventing specifications. The page therefore prints only what is literally readable in
the official model designation:

| Displayed | Source | Example |
| --- | --- | --- |
| Detector resolution | the second number of the model name | `Sidewinder TM25-384` → 384 px |
| Lens / focal length | the first number of the model name | `Sidewinder TM25-384` → 25 mm |
| Laser rangefinder | presence of `LRF` in the model name | `ReachIR LRF 25-384` → yes |
| Device format | AGM's own group heading | monocular / binocular |

**Not displayed anywhere: magnification, field of view, display type, detection range, NETD, weight.**
Those are not derivable, so each comparison row links to the AGM EU product page instead — "See AGM
product page" rather than a guessed number. If AGM supplies a verified data feed, add the fields to
`catalog.json` and extend the comparison table; do not type values in by hand.

### 2.2 Policy scope: handheld devices only

The page contains no thermal scopes, no weapon-mounted devices, no clip-on systems and no digital
weapon sights — the categories Google Ads treats as prohibited gun components outside the US, as
described in §2 of the brief. The FAQ says so explicitly, in the affiliate's own words, so a reviewer
can see the scope was deliberate:

> "This page lists handheld thermal monoculars and thermal and digital binoculars only. Weapon-mounted
> devices, clip-on systems and thermal scopes shown elsewhere on AGM EU are outside the scope of this
> page and are deliberately not included."

Nothing has been renamed or euphemised to disguise a function.

### 2.3 Disclosure

The full §3 disclosure appears in a band directly under the hero, and the short form ("Authorized AGM
affiliate. Purchases are completed on AGM EU.") sits inside the hero and above every CTA cluster. The
page never claims to be the seller; "Seller of record" in the facts table names AGM EU. The commission
sentence is switched by `affiliate.receivesCommission`, so it can be removed if no commission is paid.

### 2.4 Destination behaviour

No redirect, no cloaking, no user-agent branching, no `meta refresh`, no script-driven navigation, no
history manipulation, no hidden content. Filters and compare state are *not* written to the URL, so a
crawler and a visitor always see the same document. `check.mjs` asserts the absence of the
`<meta refresh>` and `location.*` patterns. All 34 outbound links carry `rel="sponsored noopener
noreferrer"` and the four campaign parameters, with URL-encoded values.

### 2.5 Structured data

`WebSite`, `Organization`, `WebPage` + `CollectionPage`, and one `ItemList` whose `numberOfItems` equals
the number of rendered cards (asserted by `check.mjs`). No `Product`, `Offer`, `AggregateOffer` or
`FAQPage` markup — the affiliate is not the seller, and the FAQ answers are not marked up because the
brief's guidance and Google's current FAQ eligibility rules make that markup inappropriate here. ItemList
URLs are clean (no UTM parameters), as the brief requires.

### 2.6 Indexing

`robots` is currently `noindex,follow` because the build is a staging build: the affiliate legal entity,
site name, contact details and policy URLs are still placeholders. `robots.txt` never blocks Googlebot
or AdsBot, in either mode. Setting `publishing.indexable: true` also emits a sitemap; the build refuses
that combination while `approvedSkus` is empty.

---

## 3. Launch gate

Do not submit ads until each line below has a named owner and a date.

**Blocking, cannot be fixed by code**

- [ ] AGM's written authorisation covers this page, the product content, the images and the marks.
- [ ] Affiliate legal entity, contact, privacy policy, cookie policy and affiliate-disclosure URLs filled in.
- [ ] Every SKU in the live list confirmed by AGM for Google Ads eligibility **per target country**.
- [ ] `Fuzion LRF TM25-384` mapping resolved or the SKU stays excluded.
- [ ] Duplicate image between `FUZION TM25-384` and `FUZION TM35-640` resolved.
- [ ] All 18 price pairs re-verified on the AGM offer page on launch day; offer still live.
- [ ] Shipping statement confirmed, or the fallback sentence kept.
- [ ] Final affiliate domain and ad Final URLs approved and submitted.

**Engineering, already done and asserted in CI**

- [x] One `h1`; `h2`/`h3` hierarchy; no headings for excluded categories.
- [x] Deal Finder filters and sorts; comparison pins up to three; both keyboard operable.
- [x] Mobile at 390 px and desktop at 1440 px, no horizontal overflow, no hover-only information.
- [x] Core content server-rendered; no JavaScript required to read prices, names or links.
- [x] JSON-LD validates and matches the visible catalogue.
- [x] `rel="sponsored"` and UTMs on every outbound link.
- [x] `view_item_list`, `select_item`, `affiliate_outbound_click` implemented and consent-gated; no
      `purchase` event.
- [x] Strict CSP with no inline scripts or inline styles.
- [x] FAQ starts fully collapsed, native `details`/`summary`, questions visible in the HTML.

**Not claimed**

This page is not "guaranteed to pass" Google Ads review. Policy approval is Google's decision, taken on
the destination, the ad text, the creative and the account history together.

---

## 4. Design replication: what was taken from the live AGM page, and what could not be

The page now mirrors the live AGM offer page (`agmglobalvision.eu/news/agm-special-offers`, captured
2026-12-01) rather than a generic affiliate layout. Structural and visual tokens were measured from the
live page: 1180px container, white panels with a 4px `#d94a1c` cap, `#f8f8f8` accordion groups with a
10px radius, `auto-fill minmax(245px,1fr)` card grid, `#c24116` prices, `#a93623`-on-`#fff1e9` save
pills, dark `#1d1d1d → #151515` banner copy panels, Arial throughout.

Four things had to deviate, and each is deliberate:

### 4.1 The page title is the H1, not "READY FOR THE SEASON."

The live page sets `<h1>` to *"AGM Autumn & Winter 2026 Offers: Save Up to €670 on Selected Optics"* and
uses "READY FOR THE SEASON." as a lower-level heading inside the hero (mobile) and as baked artwork in
the banner. This build follows the live page, which means §4 of the brief ("H1: READY FOR THE SEASON.")
is intentionally not followed. There is exactly one `h1`, it is the visible page title, and the headline
remains an `h2` plus the banner artwork. No text is hidden from visitors or crawlers.

### 4.2 Stock Clearance cannot use AGM's own creative

AGM ships three section banners. Two are usable in principle, one is not:

| AGM creative | Baked claim | Our subset's real maximum | Verdict |
| --- | --- | --- | --- |
| `…News-11.jpg` — Special Promotion | Save up to **€670** | **€670** (ObservIR LRF 60-1280) | used |
| `…News-12.jpg` — Stock Clearance | Save up to **€660** | **€455** (Sidewinder TM35-384) | **not used** |
| `…News-3.jpg` — Night Vision Special | Save up to €380 | no night-vision SKUs in scope | not used |

Using the €660 artwork above a grid whose deepest cut is €455 would advertise a saving this page cannot
show — exactly what §14 forbids. The Stock Clearance section therefore renders the same banner *shell*
in its copy-only variant: the dark gradient panel with the orange rule, stating **Save up to €455**. If
AGM supplies a €455 creative, drop it in and set `sections[].banner` in `data/site.json`.

### 4.3 The campaign photography shows hunting with rifles

`…News-11.jpg` and `…News-12.jpg` depict hunters using rifles and a scoped setup. That is AGM's own
approved creative, and §11 allows an "AGM-approved campaign image", but a Google Ads reviewer looking at
a thermal-monocular landing page will see firearms. Before submitting ads, decide deliberately: keep the
creative (faithful to the merchant's campaign) or swap in neutral product photography. The hero banner
(`banner_autumn_winter_sale1.jpg`) is leaves and frost with no weapons and carries no such risk.

### 4.4 The live page resolves two defects in the brief

- The live page labels its groups **"(5 models)"** and **"(3 models)"** and a **"(10 models)"** group.
  That confirms §8's "Thermal & Digital Binoculars (4 models)" heading was wrong and that the true record
  count in the brief is **18, not 19** (§5).
- The live page's card for **AGM ReachIR LRF 25-384** uses `products/8272/images/middle/01.jpg`; the
  brief's table specifies `04.jpg`. Both load. The build uses the brief's `04.jpg`; confirm which file
  AGM wants.

### 4.5 What was added on top of the original layout

The original is a shop-window page: banner, three offer cards, product cards. It has no filter, no
comparison table, no disclosure and no FAQ — and without those it fails the affiliate and
insufficient-original-content requirements in the brief. The additions keep the same visual language:

- **Deal Finder** — a panel with the same orange cap, native selects and a range input.
- **Comparison table** — same hairlines, dark header row, orange savings column.
- **Affiliate disclosure** — rendered as the page's own `.ag-note` component (peach panel, orange rule).
- **FAQ** — the accordion group component, closed by default.
- **Offer-navigation card 3** — "Compare the Models", giving the three-card row the same rhythm as the
  original's three offer cards.
