(() => {
  'use strict';

  const PAGE_SIZE = 24;
  const SORT_VALUES = ['newest', 'price-asc', 'price-desc', 'factory', 'title', 'store'];
  const FILTER_KEYS = ['store', 'factory', 'brand', 'type', 'availability', 'price'];

  const state = {
    catalog: null,
    products: [],
    storesByKey: {},
    filtered: [],
    shown: 0,
    loading: true,
    includeInsurance: true,
    q: '',
    store: '',
    factory: '',
    brand: '',
    type: '',
    availability: '',
    price: '',
    sort: 'newest',
    activeUid: null,
    lastFocus: null,
    galleryIndex: 0,
    searchTimer: null,
    toastTimer: null,
  };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const els = {
    policyBar: $('#policyBar'),
    insuranceToggle: $('#insuranceToggle'),
    insuranceState: $('#insuranceState'),
    headerStats: $('#headerStats'),
    introLede: $('#introLede'),
    statProducts: $('#statProducts'),
    statImages: $('#statImages'),
    statFactory: $('#statFactory'),
    statListed: $('#statListed'),
    searchForm: $('#searchForm'),
    searchInput: $('#searchInput'),
    searchClear: $('#searchClear'),
    sortSelect: $('#sortSelect'),
    filterStore: $('#filterStore'),
    filterFactory: $('#filterFactory'),
    filterBrand: $('#filterBrand'),
    filterType: $('#filterType'),
    filterAvailability: $('#filterAvailability'),
    filterPrice: $('#filterPrice'),
    activeRow: $('#activeRow'),
    activeChips: $('#activeChips'),
    clearFilters: $('#clearFilters'),
    resultsCount: $('#resultsCount'),
    priceModeNote: $('#priceModeNote'),
    productGrid: $('#productGrid'),
    emptyState: $('#emptyState'),
    emptyClear: $('#emptyClear'),
    loadMore: $('#loadMore'),
    loadError: $('#loadError'),
    loadErrorText: $('#loadErrorText'),
    retryLoad: $('#retryLoad'),
    sourceGrid: $('#sourceGrid'),
    pricingInfoBody: $('#pricingInfoBody'),
    dataInfoBody: $('#dataInfoBody'),
    footerMeta: $('#footerMeta'),
    modalRoot: $('#modalRoot'),
    modalPanel: $('#modalPanel'),
    toast: $('#toast'),
  };

  // ---------- Utilities ----------
  const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ESC_MAP[c]);
  const fmtInt = (n) => Number(n || 0).toLocaleString('en-US');
  const fmtEUR = (n) => (n === null || n === undefined || !Number.isFinite(Number(n)) ? '—' : '€' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const fmtUSD = (n) => (n === null || n === undefined || !Number.isFinite(Number(n)) ? '—' : 'US$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const fmtDate = (value) => {
    if (!value) return '—';
    const s = String(value);
    const d = new Date(s.length === 10 ? s + 'T00:00:00Z' : s);
    if (Number.isNaN(d.getTime())) return esc(s);
    return new Intl.DateTimeFormat('bg-BG', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(d);
  };
  const safeUrl = (value) => {
    const raw = String(value ?? '').trim();
    if (!raw) return '';
    try {
      const u = new URL(raw, location.href);
      return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : '';
    } catch (err) {
      return '';
    }
  };
  const shortLabel = (p, max = 110) => {
    const label = p.label || 'Часовник';
    return label.length > max ? label.slice(0, max - 1).trimEnd() + '…' : label;
  };
  const plural = (n, one, many) => (Number(n) === 1 ? one : many);
  const normalize = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();

  function showToast(message) {
    if (!els.toast) return;
    clearTimeout(state.toastTimer);
    els.toast.textContent = message;
    els.toast.hidden = false;
    state.toastTimer = setTimeout(() => { els.toast.hidden = true; }, 3200);
  }

  // ---------- Pricing helpers ----------
  const priceFor = (p) => (state.includeInsurance ? p.pricing.customerPriceInsuredEUR : p.pricing.customerPriceUninsuredEUR);
  const basisLabel = (p) => (p.pricing.supplierOriginalBasis === 'listing_title' ? 'explicit USD amount in the listing title' : 'storefront price field');

  function priceDisplay(p) {
    if (p.priceOnRequest) {
      return {
        html: '<span class="price-value request">Цена при запитване</span><span class="price-basis"></span>',
        text: 'Цена при запитване',
      };
    }
    const value = fmtEUR(priceFor(p));
    let basis = '';
    if (state.includeInsurance) basis = '<span class="price-basis insured">С включена застраховка 6%</span>';
    else basis = '<span class="price-basis uninsured">Без застраховка</span>';
    return { html: `<span class="price-value">${value}</span>${basis}`, text: value };
  }

  // ---------- Search text ----------
  function buildSearchText(p) {
    const store = {};
    const bits = [
      p.label, p.title, p.titleDisplay, p.factory, p.productType, p.brand,
      p.reference, p.markCode, p.size, p.typeNote, ...(p.tags || []), ...(p.sizes || []),
      p.priceOnRequest ? 'price on request request' : 'priced eur',
    ];
    if (p.factory === 'Unspecified') bits.push('factory not stated unspecified');
    if (p.brand === 'Unspecified') bits.push('brand not tagged unspecified');
    return normalize(bits.join(' '));
  }

  // ---------- Filter options ----------
  function countBy(products, keyFn) {
    const counts = new Map();
    for (const p of products) {
      const k = keyFn(p);
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    return counts;
  }

  function sortedFacet(counts, labeler, unspecifiedLast = true) {
    return Array.from(counts.entries()).sort((a, b) => {
      if (unspecifiedLast) {
        const au = a[0] === 'Unspecified' ? 1 : 0;
        const bu = b[0] === 'Unspecified' ? 1 : 0;
        if (au !== bu) return au - bu;
      }
      if (b[1] !== a[1]) return b[1] - a[1];
      return labeler(a[0]).localeCompare(labeler(b[0]), 'en');
    });
  }

  function populateFilters() {
    const { meta, stores, products } = state.catalog;
    const stats = meta.stats;

    els.filterStore.innerHTML = '<option value="">Всички магазини</option>' + stores.map((s) =>
      `<option value="${esc(s.key)}">${esc(s.shopName)} · ${esc(s.label)} (${fmtInt(s.productCount)})</option>`
    ).join('');

    const factoryLabel = (v) => (v === 'Unspecified' ? 'Не е посочена' : v);
    const factoryCounts = countBy(products, (p) => p.factory || 'Unspecified');
    els.filterFactory.innerHTML = '<option value="">Всички фабрики</option>' + sortedFacet(factoryCounts, factoryLabel).map(([v, n]) =>
      `<option value="${esc(v)}">${esc(factoryLabel(v))} (${fmtInt(n)})</option>`
    ).join('');

    const brandLabel = (v) => (v === 'Unspecified' ? 'Не е посочена' : v);
    const brandCounts = countBy(products, (p) => p.brand || 'Unspecified');
    els.filterBrand.innerHTML = '<option value="">Всички марки</option>' + sortedFacet(brandCounts, brandLabel).map(([v, n]) =>
      `<option value="${esc(v)}">${esc(brandLabel(v))} (${fmtInt(n)})</option>`
    ).join('');

    const typeLabel = (v) => ({Watches:'Часовници', Jewellery:'Бижута', Bags:'Чанти'}[v] || v);
    const typeCounts = countBy(products, (p) => p.productType);
    els.filterType.innerHTML = '<option value="">Всички видове</option>' + sortedFacet(typeCounts, typeLabel, false).map(([v, n]) =>
      `<option value="${esc(v)}">${esc(typeLabel(v))} (${fmtInt(n)})</option>`
    ).join('');

    els.filterAvailability.innerHTML = [
      '<option value="">Всички</option>',
      `<option value="listed">Не е отбелязан като изчерпан (${fmtInt(stats.listedCount)})</option>`,
      `<option value="special">Специална оферта (${fmtInt(stats.specialOfferCount)})</option>`,
    ].join('');

    els.filterPrice.innerHTML = [
      '<option value="">Всички цени</option>',
      `<option value="priced">С цена (${fmtInt(stats.pricedCount)})</option>`,
      '<option value="under300">Под 300 €</option>',
      '<option value="300-600">300–600 €</option>',
      '<option value="over600">Над 600 €</option>',
      `<option value="request">Цена при запитване (${fmtInt(stats.requestCount)})</option>`,
    ].join('');
  }

  function validateStateAgainstOptions() {
    const map = {
      store: els.filterStore,
      factory: els.filterFactory,
      brand: els.filterBrand,
      type: els.filterType,
      availability: els.filterAvailability,
      price: els.filterPrice,
    };
    for (const key of FILTER_KEYS) {
      const allowed = new Set(Array.from(map[key].options).map((o) => o.value));
      if (state[key] && !allowed.has(state[key])) state[key] = '';
    }
    if (!SORT_VALUES.includes(state.sort)) state.sort = 'newest';
  }

  function readUrlState() {
    const sp = new URLSearchParams(location.search);
    state.q = sp.get('q') || '';
    for (const key of FILTER_KEYS) state[key] = sp.get(key) || '';
    const sort = sp.get('sort') || 'newest';
    state.sort = SORT_VALUES.includes(sort) ? sort : 'newest';
  }

  function syncControls() {
    if (els.searchInput.value !== state.q) els.searchInput.value = state.q;
    els.searchClear.hidden = !state.q;
    els.sortSelect.value = state.sort;
    els.filterStore.value = state.store;
    els.filterFactory.value = state.factory;
    els.filterBrand.value = state.brand;
    els.filterType.value = state.type;
    els.filterAvailability.value = state.availability;
    els.filterPrice.value = state.price;
  }

  function buildUrl() {
    const sp = new URLSearchParams();
    if (state.q.trim()) sp.set('q', state.q.trim());
    for (const key of FILTER_KEYS) if (state[key]) sp.set(key, state[key]);
    if (state.sort !== 'newest') sp.set('sort', state.sort);
    const qs = sp.toString();
    let url = location.pathname + (qs ? '?' + qs : '');
    if (state.activeUid) url += '#item/' + encodeURIComponent(state.activeUid);
    return url;
  }

  function syncUrl() {
    let url = buildUrl();
    // Keep an incoming product deep-link hash until handleLocationChange() opens the modal.
    if (!state.activeUid && location.hash.startsWith('#item/')) url += location.hash;
    history.replaceState({ uid: state.activeUid || null }, '', url);
  }

  // ---------- Insurance toggle ----------
  function updateInsuranceUI() {
    els.insuranceToggle.checked = state.includeInsurance;
    els.insuranceState.textContent = state.includeInsurance ? 'Включена' : 'Изключена';
    els.priceModeNote.classList.toggle('uninsured', !state.includeInsurance);
    els.priceModeNote.innerHTML = state.includeInsurance
      ? '<span class="mode-dot" aria-hidden="true"></span>Цени със застраховка и доставка'
      : '<span class="mode-dot" aria-hidden="true"></span>Цени без застраховка, с доставка';
  }

  function setInsurance(include) {
    if (state.includeInsurance === include) return;
    state.includeInsurance = include;
    updateInsuranceUI();
    applyFilters();
    if (state.activeUid) refreshModalPricing();
  }

  // ---------- Filtering and sorting ----------
  function hasNarrowingFilters() {
    return Boolean(state.q.trim() || FILTER_KEYS.some((k) => state[k]));
  }

  function matchesFilters(p, tokens) {
    if (state.store && p.sourceKey !== state.store) return false;
    if (state.factory && p.factory !== state.factory) return false;
    if (state.brand && p.brand !== state.brand) return false;
    if (state.type && p.productType !== state.type) return false;
    if (state.availability === 'listed' && p.isSoldOut) return false;
    if (state.availability === 'soldout' && !p.isSoldOut) return false;
    if (state.availability === 'special' && !p.isSpecialOffer) return false;
    if (state.price) {
      if (state.price === 'priced' && p.priceOnRequest) return false;
      if (state.price === 'request' && !p.priceOnRequest) return false;
      if (['under300', '300-600', 'over600'].includes(state.price)) {
        if (p.priceOnRequest) return false;
        const v = priceFor(p);
        if (state.price === 'under300' && !(v < 300)) return false;
        if (state.price === '300-600' && !(v >= 300 && v < 600)) return false;
        if (state.price === 'over600' && !(v >= 600)) return false;
      }
    }
    if (tokens.length && !tokens.every((t) => p._search.includes(t))) return false;
    return true;
  }

  function compareProducts(a, b, mode) {
    const ts = (b.timestamp || 0) - (a.timestamp || 0);
    if (mode === 'newest') return Number(a.priceOnRequest) - Number(b.priceOnRequest) || ts || a.uid.localeCompare(b.uid);
    if (mode === 'price-asc' || mode === 'price-desc') {
      const ap = a.priceOnRequest ? null : priceFor(a);
      const bp = b.priceOnRequest ? null : priceFor(b);
      if (ap === null && bp === null) return ts || a.uid.localeCompare(b.uid);
      if (ap === null) return 1;
      if (bp === null) return -1;
      if (ap !== bp) return mode === 'price-asc' ? ap - bp : bp - ap;
      return ts || a.uid.localeCompare(b.uid);
    }
    if (mode === 'factory') {
      const af = a.factory === 'Unspecified' ? '\uffff' : a.factory.toLowerCase();
      const bf = b.factory === 'Unspecified' ? '\uffff' : b.factory.toLowerCase();
      if (af !== bf) return af.localeCompare(bf, 'en');
      return ts || a.uid.localeCompare(b.uid);
    }
    if (mode === 'title') {
      const at = (a.label || '').toLowerCase();
      const bt = (b.label || '').toLowerCase();
      if (at !== bt) return at.localeCompare(bt, 'en');
      return ts || a.uid.localeCompare(b.uid);
    }
    if (mode === 'store') {
      if (a.sourceKey !== b.sourceKey) return a.sourceKey.localeCompare(b.sourceKey);
      return ts || a.uid.localeCompare(b.uid);
    }
    return ts;
  }

  function applyFilters() {
    if (state.loading) return;
    const tokens = normalize(state.q).split(' ').filter(Boolean);
    const list = state.products.filter((p) => matchesFilters(p, tokens));
    list.sort((a, b) => compareProducts(a, b, state.sort));
    state.filtered = list;
    state.shown = 0;
    renderProducts(true);
    renderActiveChips();
    updateResultsBar();
    syncUrl();
  }

  // ---------- Active filter chips ----------
  function activeFilterChips() {
    const chips = [];
    if (state.q.trim()) chips.push({ key: 'q', label: `Търсене: “${state.q.trim()}”` });
    if (state.store) {
      const s = state.storesByKey[state.store];
      chips.push({ key: 'store', label: `Магазин: ${s ? s.shopName + ' · ' + s.label : state.store}` });
    }
    if (state.factory) chips.push({ key: 'factory', label: `Фабрика: ${state.factory === 'Unspecified' ? 'Не е посочена' : state.factory}` });
    if (state.brand) chips.push({ key: 'brand', label: `Марка: ${state.brand === 'Unspecified' ? 'Не е посочена' : state.brand}` });
    if (state.type) chips.push({ key: 'type', label: `Вид: ${state.type}` });
    if (state.availability) {
      const labels = { listed: 'Не е отбелязан като изчерпан', soldout: 'Изчерпан', special: 'Специална оферта' };
      chips.push({ key: 'availability', label: `Наличност: ${labels[state.availability] || state.availability}` });
    }
    if (state.price) {
      const labels = { priced: 'С цена', request: 'Цена при запитване', under300: 'Под 300 €', '300-600': '300–600 €', over600: '€600+ (shown total)' };
      chips.push({ key: 'price', label: `Цена: ${labels[state.price] || state.price}` });
    }
    return chips;
  }

  function renderActiveChips() {
    const chips = activeFilterChips();
    els.activeRow.hidden = chips.length === 0;
    els.activeChips.innerHTML = chips.map((c) =>
      `<span class="filter-chip">${esc(c.label)} <button type="button" data-clear-filter="${esc(c.key)}" aria-label="Remove filter ${esc(c.label)}">×</button></span>`
    ).join('');
  }

  function clearFilter(key) {
    if (key === 'q') state.q = '';
    else if (FILTER_KEYS.includes(key)) state[key] = '';
    syncControls();
    applyFilters();
  }

  function clearAll() {
    state.q = '';
    for (const key of FILTER_KEYS) state[key] = '';
    syncControls();
    applyFilters();
  }

  // ---------- Rendering cards ----------
  function cardHTML(p, priority = false) {
    const first = (p.images && p.images[0]) || null;
    const price = priceDisplay(p);
    const factory = p.factory && p.factory !== 'Unspecified'
      ? `<span class="factory-chip" title="Фабрика: ${esc(p.factory)}">${esc(p.factory)}</span>`
      : '<span class="factory-chip unknown">Фабриката не е посочена</span>';
    const ref = p.reference || p.markCode || '';
    const brandText = p.brand && p.brand !== 'Unspecified' ? p.brand : 'Марката не е посочена';
    const metaText = `${brandText} · ${{Watches:'Часовници', Jewellery:'Бижута', Bags:'Чанти'}[p.productType] || p.productType}`;
    let status = '';
    if (p.isSoldOut) status = '<span class="badge badge-soldout">Изчерпан</span>';
    else if (p.isSpecialOffer) status = '<span class="badge badge-special">Специална оферта</span>';
    const imgTag = first
      ? `<img src="${esc(first.thumb)}" width="${esc(first.width)}" height="${esc(first.height)}" alt="${esc(shortLabel(p, 120))}" ${priority ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">`
      : '<span class="badge badge-store">Без снимка</span>';
    const title = esc(p.label || 'Часовник');
    const aria = esc(`Виж детайли: ${shortLabel(p, 90)}`);
    return `<article class="product-card" data-uid="${esc(p.uid)}">
      <a class="card-link" href="#item/${encodeURIComponent(p.uid)}" data-open="${esc(p.uid)}" aria-label="${aria}">
        <div class="card-media">
          ${imgTag}

          ${status}
          <span class="photo-count">${fmtInt(p.imageCount)} ${plural(p.imageCount, 'снимка', 'снимки')}</span>
        </div>
        <div class="card-body">
          <div class="card-topline">${factory}${ref ? `<span class="card-ref" title="Референция">${esc(ref)}</span>` : ''}</div>
          <h3 class="card-title" title="${title}">${title}</h3>
          <p class="card-meta">${esc(metaText)}</p>
          <div class="card-price">${price.html}</div>
        </div>
      </a>
    </article>`;
  }

  function skeletonHTML(n = 12) {
    return Array.from({ length: n }, () => `<div class="skeleton-card" aria-hidden="true">
      <div class="skeleton-media"></div>
      <div class="skeleton-line short"></div>
      <div class="skeleton-line mid"></div>
      <div class="skeleton-line last"></div>
    </div>`).join('');
  }

  function updateResultsBar() {
    const total = state.filtered.length;
    const shown = Math.min(state.shown, total);
    els.resultsCount.textContent = `${fmtInt(total)} модела · показани ${fmtInt(shown)}`;
  }

  function renderProducts(reset) {
    if (reset) {
      state.shown = 0;
      els.productGrid.innerHTML = '';
      els.productGrid.setAttribute('aria-busy', 'false');
      els.emptyState.hidden = state.filtered.length > 0;
    }
    if (!state.filtered.length) {
      els.loadMore.hidden = true;
      return;
    }
    const next = state.filtered.slice(state.shown, state.shown + PAGE_SIZE);
    if (next.length) {
      els.productGrid.insertAdjacentHTML('beforeend', next.map((p, index) => cardHTML(p, state.shown === 0 && index < 2)).join(''));
      state.shown += next.length;
    }
    const remaining = state.filtered.length - state.shown;
    if (remaining > 0) {
      const batch = Math.min(PAGE_SIZE, remaining);
      els.loadMore.hidden = false;
      els.loadMore.textContent = `Покажи още ${fmtInt(batch)}`;
    } else {
      els.loadMore.hidden = true;
    }
    updateResultsBar();
  }

  // ---------- Meta content ----------
  function renderMeta() {
    const stats = state.catalog.meta.stats;
    els.headerStats.textContent = '';
    els.statProducts.textContent = fmtInt(stats.products);
    els.statImages.textContent = fmtInt(stats.images);
    els.statFactory.textContent = fmtInt(stats.factoryKnownCount);
    els.statListed.textContent = fmtInt(stats.listedCount);
    els.introLede.textContent = '';
    els.footerMeta.textContent = '';
  }

  // ---------- Product modal ----------
  const getProduct = (uid) => state.products.find((p) => p.uid === uid) || null;

  function priceBoxInner(p) {
    if (p.priceOnRequest) return '<div class="request-price">Цена при запитване</div>';
    const ins = p.pricing.insured, un = p.pricing.uninsured;
    return `<div class="price-primary"><div><div class="price-primary-label">Крайна цена</div><div class="price-primary-value">${fmtEUR(state.includeInsurance ? ins.totalEUR : un.totalEUR)}</div></div></div>
      <div class="price-options" role="group" aria-label="Изберете застраховка">
      <button type="button" class="price-option" data-price-mode="1" aria-pressed="${state.includeInsurance}"><span class="opt-title">Със застраховка 6% <em>Препоръчва се</em></span><span class="opt-total">${fmtEUR(ins.totalEUR)}</span><span class="opt-note">Включва доставка</span></button>
      <button type="button" class="price-option" data-price-mode="0" aria-pressed="${!state.includeInsurance}"><span class="opt-title">Без застраховка</span><span class="opt-total">${fmtEUR(un.totalEUR)}</span><span class="opt-note">Включва доставка</span></button></div>`;
  }

  function specHTML(label, value, wide = false) {
    return `<div class="spec${wide ? ' wide' : ''}"><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`;
  }

  function modalHTML(p) {
    const store = {};
    const images = p.images || [];
    const n = images.length;
    const first = images[0] || null;
    const video = '';

    const statusPill = p.isSoldOut
      ? '<span class="tag-pill soldout">Изчерпан</span>'
      : p.isSpecialOffer
        ? '<span class="tag-pill special">Специална оферта</span>'
        : '<span class="tag-pill listed">Публикуван</span>';
    const factoryPill = p.factory && p.factory !== 'Unspecified'
      ? `<span class="tag-pill factory">Фабрика: ${esc(p.factory)}</span>`
      : '<span class="tag-pill unknown">Фабриката не е посочена</span>';
    const brandText = p.brand && p.brand !== 'Unspecified' ? p.brand : 'Марката не е посочена';
    const subBits = [];
    if (p.reference) subBits.push(`Ref. ${p.reference}`);
    const bgType = ({Watches:'Часовници', Jewellery:'Бижута', Bags:'Чанти'}[p.productType] || p.productType);
    subBits.push(brandText, bgType);

    const thumbs = images.map((img, i) => `<button type="button" class="thumb-btn" data-thumb-index="${i}" aria-label="Покажи снимка ${i + 1} of ${n}" aria-current="${i === 0 ? 'true' : 'false'}"><img src="${esc(img.thumb)}" width="${esc(img.width)}" height="${esc(img.height)}" alt="" loading="lazy" decoding="async"></button>`).join('');

    const specs = [];
    specs.push(specHTML('Фабрика', p.factory && p.factory !== 'Unspecified' ? p.factory : 'Не е посочена'));
    specs.push(specHTML('Марка', brandText));
    specs.push(specHTML('Вид', bgType));
    specs.push(specHTML('Наличност', p.isSoldOut ? 'Изчерпан ' : 'Не е отбелязан като изчерпан'));

    if (p.reference) specs.push(specHTML('Референция', p.reference));
    if (p.markCode) specs.push(specHTML('Код', p.markCode));
    if (p.sizes && p.sizes.length) specs.push(specHTML('Размер', p.sizes.join(', ')));
    specs.push(specHTML('Публикуван', fmtDate(p.createdAt)));
    specs.push(specHTML('Снимки', `${fmtInt(n)} ${plural(n, 'снимка', 'снимки')}${video ? ' + 1 video' : ''}`));
    if (p.tags && p.tags.length) specs.push(specHTML('Етикети', p.tags.join(', '), true));

    const rawTitle = p.titleRaw || p.title || '(no title)';
    const extraNotes = [];
    if (p.typeNote) extraNotes.push(`<p class="note-line"><strong>Note:</strong> ${esc(p.typeNote)}.</p>`);
    if (p.subTitle) extraNotes.push(`<p class="note-line"><strong>Subtitle:</strong> ${esc(p.subTitle)}</p>`);

    const videoBlock = video
      ? `<div class="gallery-video"><video controls preload="metadata" playsinline src="${esc(video)}"></video></div>`
      : '';

    return `<button type="button" class="modal-close" data-close-modal aria-label="Затвори">×</button>
      <div class="modal-grid">
        <section class="gallery" aria-label="Снимки">
          <div class="gallery-main">
            <a id="galleryMainLink" href="${first ? esc(first.full) : '#'}" target="_blank" rel="noopener" title="Отвори снимката">
              ${first ? `<img id="galleryMainImg" src="${esc(first.full)}" width="${esc(first.fullWidth)}" height="${esc(first.fullHeight)}" alt="${esc(shortLabel(p, 140))} — снимка 1" decoding="async">` : ''}
            </a>
            ${n > 1 ? `<button type="button" class="gallery-nav prev" data-gallery-step="-1" aria-label="Предишна снимка">‹</button><button type="button" class="gallery-nav next" data-gallery-step="1" aria-label="Следваща снимка">›</button>` : ''}
            <span class="gallery-counter" id="galleryCounter">1 / ${fmtInt(n)}</span>
          </div>
          ${n > 0 ? `<div class="gallery-thumbs" id="galleryThumbs" aria-label="Снимки">${thumbs}</div>` : ''}
          <p class="gallery-hint">Натиснете снимката, за да я увеличите.</p>
          ${videoBlock}
        </section>
        <section class="details">
          <div class="detail-top">

            ${statusPill}
            ${factoryPill}
            <span class="tag-pill type">${esc(bgType)}</span>
          </div>

          <h2 id="modalTitle">${esc(shortLabel(p, 118))}</h2>
          <p class="detail-sub">${esc(subBits.join(' · '))}</p>
          <div class="price-box" id="detailPriceBox">${priceBoxInner(p)}</div>
          <dl class="spec-grid">${specs.join('')}</dl>
          <div class="detail-actions" hidden>
            ${video ? `<a class="action-link" href="${esc(video)}" target="_blank" rel="noopener">Supplier video <span aria-hidden="true">↗</span></a>` : ''}
          </div>
          <details class="title-details" hidden>
            <summary>Full supplier title &amp; notes</summary>
            <p class="raw-title">${esc(rawTitle)}</p>
            ${extraNotes.join('')}
          </details>
          <p class="small-note" hidden>Factory details are parsed from the supplier's listing title when stated; brands come from store tags. Stock status is not verified in real time — confirm details with the supplier before ordering.</p>
        </section>
      </div>`;
  }

  function galleryProduct() {
    return state.activeUid ? getProduct(state.activeUid) : null;
  }

  function renderGallery() {
    const p = galleryProduct();
    if (!p) return;
    const images = p.images || [];
    if (!images.length) return;
    if (state.galleryIndex < 0) state.galleryIndex = 0;
    if (state.galleryIndex >= images.length) state.galleryIndex = images.length - 1;
    const img = images[state.galleryIndex];
    const mainImg = $('#galleryMainImg');
    const mainLink = $('#galleryMainLink');
    const counter = $('#galleryCounter');
    if (mainLink) mainLink.href = img.full;
    if (mainImg) {
      mainImg.src = img.full;
      mainImg.alt = `${shortLabel(p, 140)} — снимка ${state.galleryIndex + 1}`;
      mainImg.width = img.fullWidth;
      mainImg.height = img.fullHeight;
    }
    if (counter) counter.textContent = `${state.galleryIndex + 1} / ${images.length}`;
    $$('.thumb-btn', els.modalPanel).forEach((btn, i) => {
      const current = i === state.galleryIndex;
      btn.setAttribute('aria-current', current ? 'true' : 'false');
      if (current && typeof btn.scrollIntoView === 'function') {
        btn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    });
  }

  function stepGallery(delta) {
    const p = galleryProduct();
    if (!p || !p.images || p.images.length <= 1) return;
    const n = p.images.length;
    state.galleryIndex = (state.galleryIndex + delta + n) % n;
    renderGallery();
  }

  function refreshModalPricing() {
    if (!state.activeUid) return;
    const p = galleryProduct();
    const box = $('#detailPriceBox', els.modalPanel);
    if (p && box) box.innerHTML = priceBoxInner(p);
  }

  function getUidFromHash() {
    const hash = location.hash || '';
    if (!hash.startsWith('#item/')) return '';
    try {
      return decodeURIComponent(hash.slice('#item/'.length));
    } catch (err) {
      return '';
    }
  }

  function openModal(uid, options = {}) {
    const p = getProduct(uid);
    if (!p) return;
    const push = Boolean(options.push);
    if (!state.activeUid) state.lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    state.activeUid = uid;
    state.galleryIndex = 0;
    els.modalPanel.innerHTML = modalHTML(p);
    els.modalRoot.hidden = false;
    document.body.classList.add('modal-open');
    if (push) history.pushState({ uid }, '', buildUrl());
    renderGallery();
    requestAnimationFrame(() => {
      if (els.modalPanel) els.modalPanel.focus({ preventScroll: true });
    });
  }

  function closeModal(options = {}) {
    if (!state.activeUid) return;
    state.activeUid = null;
    els.modalRoot.hidden = true;
    els.modalPanel.innerHTML = '';
    document.body.classList.remove('modal-open');
    if (!options.skipUrl) history.replaceState({ uid: null }, '', buildUrl());
    if (state.lastFocus && document.contains(state.lastFocus)) {
      state.lastFocus.focus({ preventScroll: true });
    }
    state.lastFocus = null;
  }

  function handleLocationChange() {
    if (state.loading) return;
    const uid = getUidFromHash();
    if (uid) {
      const p = getProduct(uid);
      if (p) {
        if (state.activeUid !== uid) openModal(uid, { push: false });
      } else {
        if (state.activeUid) closeModal({ skipUrl: true });
        history.replaceState({ uid: null }, '', buildUrl());
        showToast('That listing could not be found.');
      }
      return;
    }
    if (state.activeUid) closeModal({ skipUrl: true });
  }

  function modalFocusable() {
    const nodes = $$('a[href], button:not([disabled]), summary, video[controls], [tabindex]:not([tabindex="-1"])', els.modalPanel);
    return nodes.filter((el) => {
      if (el.hasAttribute('hidden')) return false;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none') return false;
      return el.getClientRects().length > 0;
    });
  }

  function onKeyDown(e) {
    if (!state.activeUid) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      closeModal();
      return;
    }
    if (e.key === 'Tab') {
      const list = modalFocusable();
      if (!list.length) return;
      const first = list[0];
      const last = list[list.length - 1];
      const active = document.activeElement;
      if (e.shiftKey) {
        if (active === first || !els.modalPanel.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last) {
        e.preventDefault();
        first.focus();
      }
      return;
    }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const t = e.target instanceof Element ? e.target : null;
      if (t && t.closest('input, select, textarea, summary, video')) return;
      if (t && t.closest('.price-options, .detail-actions, .modal-close, .title-details')) return;
      const p = galleryProduct();
      if (!p || !p.images || p.images.length <= 1) return;
      e.preventDefault();
      stepGallery(e.key === 'ArrowLeft' ? -1 : 1);
    }
  }

  // ---------- Data loading ----------
  function initCatalog(data) {
    state.catalog = data;
    state.products = Array.isArray(data.products) ? data.products : [];
    state.storesByKey = Object.fromEntries((data.stores || []).map((s) => [s.key, s]));
    for (const p of state.products) p._search = buildSearchText(p);
    state.loading = false;
    populateFilters();
    readUrlState();
    validateStateAgainstOptions();
    syncControls();
    updateInsuranceUI();
    renderMeta();

    applyFilters();
    syncUrl();
    handleLocationChange();
  }

  function renderSkeletons(count = 12) {
    els.productGrid.setAttribute('aria-busy', 'true');
    els.productGrid.innerHTML = skeletonHTML(count);
  }

  function loadCatalog() {
    state.loading = true;
    els.loadError.hidden = true;
    els.emptyState.hidden = true;
    els.loadMore.hidden = true;
    els.resultsCount.textContent = 'Зареждане…';
    els.productGrid.hidden = false;
    renderSkeletons(12);
    fetch('data/catalog.json', { cache: 'no-store' })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (!data || !Array.isArray(data.products) || !data.meta) throw new Error('Catalog file is not in the expected format.');
        initCatalog(data);
      })
      .catch((err) => {
        state.loading = false;
        els.productGrid.innerHTML = '';
        els.productGrid.setAttribute('aria-busy', 'false');
        els.emptyState.hidden = true;
        els.loadError.hidden = false;
        els.loadMore.hidden = true;
        els.resultsCount.textContent = 'Catalog unavailable';
        els.loadErrorText.textContent = `The catalog data could not be loaded (${err && err.message ? err.message : 'network error'}). Check your connection and try again.`;
      });
  }

  // ---------- Events ----------
  function bindEvents() {
    els.searchForm.addEventListener('submit', (e) => {
      e.preventDefault();
      clearTimeout(state.searchTimer);
      state.q = els.searchInput.value;
      els.searchInput.blur();
      applyFilters();
    });

    els.searchInput.addEventListener('input', () => {
      state.q = els.searchInput.value;
      els.searchClear.hidden = !state.q;
      clearTimeout(state.searchTimer);
      state.searchTimer = setTimeout(() => applyFilters(), 180);
    });

    els.searchClear.addEventListener('click', () => {
      clearTimeout(state.searchTimer);
      state.q = '';
      syncControls();
      applyFilters();
      els.searchInput.focus();
    });

    els.sortSelect.addEventListener('change', () => {
      state.sort = SORT_VALUES.includes(els.sortSelect.value) ? els.sortSelect.value : 'newest';
      applyFilters();
    });

    const filterMap = [
      ['store', els.filterStore],
      ['factory', els.filterFactory],
      ['brand', els.filterBrand],
      ['type', els.filterType],
      ['availability', els.filterAvailability],
      ['price', els.filterPrice],
    ];
    for (const [key, el] of filterMap) {
      el.addEventListener('change', () => {
        state[key] = el.value;
        applyFilters();
      });
    }

    els.clearFilters.addEventListener('click', clearAll);
    els.emptyClear.addEventListener('click', clearAll);
    els.retryLoad.addEventListener('click', loadCatalog);
    els.loadMore.addEventListener('click', () => renderProducts(false));

    els.insuranceToggle.addEventListener('change', () => setInsurance(els.insuranceToggle.checked));

    els.productGrid.addEventListener('click', (e) => {
      const link = e.target instanceof Element ? e.target.closest('[data-open]') : null;
      if (!link) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      openModal(link.getAttribute('data-open'), { push: true });
    });

    els.activeChips.addEventListener('click', (e) => {
      const btn = e.target instanceof Element ? e.target.closest('[data-clear-filter]') : null;
      if (!btn) return;
      clearFilter(btn.getAttribute('data-clear-filter'));
    });

    els.modalRoot.addEventListener('click', (e) => {
      const t = e.target instanceof Element ? e.target : null;
      if (!t) return;
      if (t.closest('[data-close-modal]')) {
        closeModal();
        return;
      }
      const priceBtn = t.closest('[data-price-mode]');
      if (priceBtn) {
        setInsurance(priceBtn.getAttribute('data-price-mode') === '1');
        return;
      }
      const thumb = t.closest('[data-thumb-index]');
      if (thumb) {
        const idx = Number(thumb.getAttribute('data-thumb-index'));
        if (Number.isInteger(idx)) {
          state.galleryIndex = idx;
          renderGallery();
        }
        return;
      }
      const step = t.closest('[data-gallery-step]');
      if (step) {
        stepGallery(Number(step.getAttribute('data-gallery-step')) || 0);
      }
    });

    document.addEventListener('keydown', onKeyDown);

    document.addEventListener('error', (e) => {
      const t = e.target;
      if (t instanceof HTMLImageElement) t.classList.add('img-error');
    }, true);

    window.addEventListener('popstate', handleLocationChange);
    window.addEventListener('hashchange', handleLocationChange);
  }

  function init() {
    bindEvents();
    loadCatalog();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
