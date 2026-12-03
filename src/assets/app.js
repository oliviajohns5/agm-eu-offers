/* ==========================================================================
   AGM Autumn / Winter 2026 — offer page behaviour
   Progressive enhancement only: every product, price and link is in the HTML.
   ========================================================================== */
(function () {
  'use strict';

  var root = document.documentElement;
  var cards = Array.prototype.slice.call(document.querySelectorAll('.ag-card'));
  var rows = Array.prototype.slice.call(document.querySelectorAll('#cmp-body tr'));
  var form = document.getElementById('deal-finder');
  var countEl = document.getElementById('result-count');
  var noteEl = document.getElementById('compare-note');
  var grids = Array.prototype.slice.call(document.querySelectorAll('.ag-grid'));

  /* ---------- consent banner -------------------------------------------
     The Google tag is loaded by /assets/gtm.js with Consent Mode defaults
     set to denied. This only flips storage to granted after an explicit
     "Accept", and remembers the answer so we do not ask on every page.
     ------------------------------------------------------------------- */

  function consentUpdate(granted) {
    if (typeof window.agmConsentUpdate === 'function') window.agmConsentUpdate(granted);
  }

  (function consentBanner() {
    var KEY = document.body.getAttribute('data-consent-key') || 'agm-consent';
    var banner = document.getElementById('ag-consent');
    if (!banner) return;
    var accept = banner.querySelector('[data-consent-accept]');
    var decline = banner.querySelector('[data-consent-decline]');

    function stored() {
      try { return window.localStorage.getItem(KEY); } catch (e) { return null; }
    }
    function remember(value) {
      try { window.localStorage.setItem(KEY, value); } catch (e) {}
    }
    function apply(granted) {
      root.setAttribute('data-consent', granted ? 'granted' : 'denied');
      consentUpdate(granted);
      banner.hidden = true;
      if (granted && form) trackList();
    }

    var prior = stored();
    if (prior === 'granted') {
      root.setAttribute('data-consent', 'granted');
      consentUpdate(true);
    } else if (prior === 'denied') {
      root.setAttribute('data-consent', 'denied');
    } else {
      banner.hidden = false;
    }

    if (accept) accept.addEventListener('click', function () { remember('granted'); apply(true); });
    if (decline) decline.addEventListener('click', function () { remember('denied'); apply(false); });
  })();

  if (!form || !cards.length) return;


  var els = {
    type: document.getElementById('f-type'),
    detector: document.getElementById('f-det'),
    lrf: document.getElementById('f-lrf'),
    max: document.getElementById('f-max'),
    maxOut: document.getElementById('f-max-out'),
    sort: document.getElementById('f-sort')
  };

  var body = document.body;
  var campaign = body.getAttribute('data-campaign') || 'agm_autumn_winter_2026';
  var currency = body.getAttribute('data-currency') || 'EUR';

  /* ---------- analytics -------------------------------------------------
     No third-party script, no cookies: events go to a dataLayer that the
     site owner connects to their own consent-aware tag setup. Nothing is
     sent anywhere by this file.
     --------------------------------------------------------------------- */
  var ANALYTICS = {
    enabled: body.getAttribute('data-analytics') !== 'off',
    requireConsent: body.getAttribute('data-consent-required') !== 'off',
    layer: body.getAttribute('data-layer') || 'dataLayer'
  };

  function hasConsent() {
    return root.getAttribute('data-consent') === 'granted';
  }

  function track(event, payload) {
    if (!ANALYTICS.enabled) return;
    if (ANALYTICS.requireConsent && !hasConsent()) return;
    var w = window;
    w[ANALYTICS.layer] = w[ANALYTICS.layer] || [];
    var record = { event: event };
    for (var k in payload) {
      if (Object.prototype.hasOwnProperty.call(payload, k)) record[k] = payload[k];
    }
    w[ANALYTICS.layer].push(record);
  }

  /* Consent hook: call window.agmConsent(true) from your CMP once the visitor
     has agreed to measurement. Kept deliberately explicit rather than assumed. */
  window.agmConsent = function (granted) {
    root.setAttribute('data-consent', granted ? 'granted' : 'denied');
    if (granted) trackList();
  };

  var intlLocale = body.getAttribute('data-intl') || 'en-IE';

  /* localized UI strings come from the build, English is the fallback */
  var I18N = {
    countOne: body.getAttribute('data-count-one') || '{n} model shown',
    countMany: body.getAttribute('data-count-many') || '{n} models shown',
    compareEmpty: body.getAttribute('data-compare-empty') || '',
    comparePinned: body.getAttribute('data-compare-pinned') || '',
    modelOne: body.getAttribute('data-model-one') || 'model',
    modelMany: body.getAttribute('data-model-many') || 'models',
    imageFallback: body.getAttribute('data-image-fallback') || 'Product image pending approval',
    listName: body.getAttribute('data-list-name') || ''
  };

  function massage(str, vars) {
    return String(str).replace(/\{(\w+)\}/g, function (m, k) {
      return Object.prototype.hasOwnProperty.call(vars, k) ? vars[k] : m;
    });
  }

  var eur = new Intl.NumberFormat(intlLocale, {
    style: 'currency',
    currency: currency,
    maximumFractionDigits: 0
  });

  function price(n) { return eur.format(Number(n)); }

  /* ---------- filter state ---------------------------------------------- */

  var pinned = [];

  function state() {
    return {
      type: els.type.value,
      detector: els.detector.value,
      lrf: els.lrf.value,
      max: Number(els.max.value),
      sort: els.sort.value
    };
  }

  function matches(card, s) {
    if (s.type !== 'all' && card.dataset.type !== s.type) return false;
    if (s.detector !== 'all' && card.dataset.detector !== s.detector) return false;
    if (s.lrf !== 'all' && card.dataset.lrf !== s.lrf) return false;
    if (Number(card.dataset.price) > s.max) return false;
    return true;
  }

  function comparator(s) {
    if (s.sort === 'price') {
      return function (a, b) { return Number(a.dataset.price) - Number(b.dataset.price); };
    }
    if (s.sort === 'source') {
      return function (a, b) { return Number(a.dataset.idx) - Number(b.dataset.idx); };
    }
    if (s.sort === 'name') {
      return function (a, b) { return a.dataset.name.localeCompare(b.dataset.name); };
    }
    return function (a, b) {
      return Number(b.dataset.saving) - Number(a.dataset.saving) ||
             Number(a.dataset.price) - Number(b.dataset.price);
    };
  }

  function visibleSkus() {
    var out = {};
    cards.forEach(function (c) {
      if (!c.hidden) out[c.dataset.sku] = true;
    });
    return out;
  }

  function apply() {
    var s = state();
    var shown = 0;
    var sort = comparator(s);

    cards.forEach(function (card) {
      var ok = matches(card, s);
      card.hidden = !ok;
      if (ok) shown++;
    });

    /* keep each grid in the requested order without touching the serverside HTML order */
    grids.forEach(function (grid) {
      var items = Array.prototype.slice.call(grid.querySelectorAll('.ag-card'));
      items.sort(sort).forEach(function (card) { grid.appendChild(card); });
      var empty = items.every(function (c) { return c.hidden; });
      var group = grid.closest('.ag-group');
      if (group) group.hidden = empty;
      else grid.hidden = empty;
      var section = grid.closest('section');
      if (section && !group) section.hidden = empty;
    });

    /* a section survives only while one of its groups still has a match */
    Array.prototype.slice.call(document.querySelectorAll('.ag-section[id]')).forEach(function (section) {
      if (section.id === 'finder' || section.id === 'compare') return;
      var groups = Array.prototype.slice.call(section.querySelectorAll('.ag-group'));
      if (!groups.length) return;
      section.hidden = groups.every(function (g) { return g.hidden; });
    });

    rows.sort(function (a, b) {
      var ca = bySku(a.dataset.sku), cb = bySku(b.dataset.sku);
      return sort(ca, cb);
    }).forEach(function (row) {
      document.getElementById('cmp-body').appendChild(row);
    });

    var vis = visibleSkus();
    rows.forEach(function (row) {
      var sku = row.dataset.sku;
      var inPinned = pinned.indexOf(sku) !== -1;
      row.classList.toggle('is-pinned', inPinned);
      row.classList.toggle('is-out', pinned.length ? !inPinned : !vis[sku]);
    });

    if (countEl) {
      countEl.textContent = massage(shown === 1 ? I18N.countOne : I18N.countMany, { n: shown });
    }
    if (noteEl) {
      noteEl.textContent = pinned.length
        ? massage(I18N.comparePinned, { n: pinned.length, modelWord: pinned.length === 1 ? I18N.modelOne : I18N.modelMany })
        : I18N.compareEmpty;
    }
    syncPicks();
  }

  var map = {};
  cards.forEach(function (c) { map[c.dataset.sku] = c; });
  function bySku(sku) { return map[sku]; }

  /* ---------- compare selection ---------------------------------------- */

  function syncPicks() {
    var full = pinned.length >= 3;
    document.querySelectorAll('.pick').forEach(function (box) {
      var on = pinned.indexOf(box.value) !== -1;
      box.checked = on;
      box.disabled = full && !on;
      var card = box.closest('.ag-card');
      if (card) card.classList.toggle('is-pinned', on);
    });
  }

  /* the compare boxes live inside the product cards, not inside the filter form,
     so listen at document level and branch on which control changed */
  function onPick(box) {
    var sku = box.value;
    if (box.checked) {
      if (pinned.indexOf(sku) !== -1) return;
      if (pinned.length >= 3) { box.checked = false; return; }
      pinned.push(sku);
      var card = map[sku];
      track('select_item', {
        campaign: campaign,
        item_id: sku,
        item_name: card ? card.dataset.name : sku,
        price: card ? Number(card.dataset.price) : undefined,
        currency: currency
      });
    } else {
      pinned = pinned.filter(function (s) { return s !== sku; });
    }
  }

  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t && t.classList && t.classList.contains('pick')) {
      onPick(t);
      apply();
      return;
    }
    if (form.contains(t)) apply();
  });

  document.addEventListener('input', function (e) {
    if (e.target !== els.max) return;
    if (els.maxOut) els.maxOut.textContent = price(els.max.value);
    apply();
  });

  form.addEventListener('submit', function (e) { e.preventDefault(); });

  form.addEventListener('reset', function () {
    pinned = [];
    window.setTimeout(function () {
      if (els.maxOut) els.maxOut.textContent = price(els.max.value);
      apply();
    }, 0);
  });

  /* ---------- outbound measurement ------------------------------------- */

  document.addEventListener('click', function (e) {
    var a = e.target.closest ? e.target.closest('a[data-cta]') : null;
    if (!a) return;
    var card = a.closest('.ag-card');
    track('affiliate_outbound_click', {
      campaign: campaign,
      item_id: a.getAttribute('data-sku') || '',
      item_name: card ? card.dataset.name : '',
      price: card ? Number(card.dataset.price) : undefined,
      currency: currency,
      target_url: a.href,
      outbound: true,
      ts: new Date().toISOString()
    });
  });

  /* ---------- image fallback -------------------------------------------
     AGM image hotlinking depends on AGM's permission and their CDN rules.
     If a file does not load, label the frame instead of showing a broken img.
     --------------------------------------------------------------------- */
  document.addEventListener('error', function (e) {
    var img = e.target;
    if (!img || img.tagName !== 'IMG' || !img.closest) return;
    var media = img.closest('.ag-photo');
    if (!media) return;
    media.setAttribute('data-fallback', I18N.imageFallback);
    img.style.display = 'none';
  }, true);

  /* A stalled image request (blocked hotlink, flaky network) should never look
     broken: after 12s the frame is labelled instead. */
  window.setTimeout(function () {
    document.querySelectorAll('.ag-photo img').forEach(function (img) {
      if (img.complete && img.naturalWidth > 0) return;
      var media = img.closest('.ag-photo');
      if (!media) return;
      media.setAttribute('data-fallback', I18N.imageFallback);
      img.style.display = 'none';
    });
  }, 12000);

  /* ---------- view_item_list ------------------------------------------- */

  function trackList() {
    var vis = visibleSkus();
    var items = cards.filter(function (c) { return vis[c.dataset.sku]; }).map(function (c) {
      return {
        item_id: c.dataset.sku,
        item_name: c.dataset.name,
        price: Number(c.dataset.price),
        currency: currency
      };
    });
    track('view_item_list', {
      campaign: campaign,
      item_list_name: I18N.listName,
      currency: currency,
      items: items
    });
  }

  apply();

  if ('IntersectionObserver' in window) {
    var seen = false;
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting && !seen) {
          seen = true;
          trackList();
          io.disconnect();
        }
      });
    }, { rootMargin: '200px' });
    var firstGrid = document.querySelector('.ag-section');
    if (firstGrid) io.observe(firstGrid);
  } else {
    trackList();
  }
})();
