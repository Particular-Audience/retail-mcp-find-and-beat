const $ = (selector, context = document) => context.querySelector(selector);
const state = { config: null, search: null, searchVersion: 0, toastTimer: null };

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function money(amount, currency = state.config?.currency || 'GBP') {
  if (!Number.isSafeInteger(amount)) return 'Price unavailable';
  try {
    const formatter = new Intl.NumberFormat('en-GB', { style: 'currency', currency });
    const digits = formatter.resolvedOptions().maximumFractionDigits;
    return formatter.format(amount / 10 ** digits);
  } catch {
    return 'Price unavailable';
  }
}

function safeUrl(value, { image = false } = {}) {
  if (typeof value !== 'string') return null;
  if (image && /^\/assets\/[a-zA-Z0-9_-]+\.(svg|png|webp|jpe?g)$/.test(value)) return value;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    if (url.hostname === 'localhost' || url.hostname.endsWith('.invalid') || url.hostname === 'example.invalid') return null;
    return url.href;
  } catch {
    return null;
  }
}

function retailerLink(url, text, className) {
  const href = safeUrl(url);
  if (!href) return null;
  const link = element('a', className, text);
  link.href = href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

async function api(path, { body, signal } = {}) {
  const response = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
    headers: body === undefined ? { Accept: 'application/json' } : {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-CSRF-Token': state.config?.csrfToken || '',
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  let data;
  try {
    data = await response.json();
  } catch {
    const error = new Error('The service returned an unreadable response. Please check the connection.');
    error.code = 'UNREADABLE_RESPONSE';
    throw error;
  }
  if (!response.ok) {
    const error = new Error(data.error?.message || 'This request could not be completed.');
    error.code = data.error?.code || 'REQUEST_FAILED';
    error.status = response.status;
    throw error;
  }
  return data;
}

function showError(target, message) {
  target.textContent = message || '';
  target.hidden = !message;
}

function announce(message) {
  $('#results-status').textContent = message;
}

function toast(message) {
  clearTimeout(state.toastTimer);
  $('#toast').textContent = message;
  $('#toast').hidden = false;
  state.toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 3500);
}

function traceList(rows, className = 'trace-list') {
  const list = element('ol', className);
  for (const row of Array.isArray(rows) ? rows : []) {
    const item = element('li', ['ok', 'warning', 'error'].includes(row.status) ? row.status : '');
    item.append(element('span', 'trace-label', row.label || 'Request completed'));
    if (typeof row.durationMs === 'number' && Number.isFinite(row.durationMs)) {
      item.append(element('span', 'trace-time', `${Math.max(0, Math.round(row.durationMs))} ms`));
    }
    list.append(item);
  }
  return list;
}

function illustration(product) {
  const name = `${product.title || ''} ${product.description || ''}`.toLowerCase();
  if (/headphone|earphone|earbud|audio/.test(name)) return '/assets/headphones.svg';
  if (/coffee|espresso|grinder|cappuccino/.test(name)) return '/assets/coffee.svg';
  if (/running|trainer|sneaker|shoe/.test(name)) return '/assets/running.svg';
  if (/camera|lens|mirrorless/.test(name)) return '/assets/camera.svg';
  return '/assets/product.svg';
}

function productCard(product, index) {
  const card = element('article', 'product-card');
  const art = element('div', 'product-art');
  const fallback = illustration(product);
  const imageUrl = safeUrl(product.imageUrl, { image: true });
  const image = element('img', imageUrl?.startsWith('https:') ? 'remote-image' : '');
  image.src = imageUrl || fallback;
  image.alt = imageUrl ? product.title || 'Product' : 'Product category illustration, not product photography';
  image.loading = index < 3 ? 'eager' : 'lazy';
  image.width = 360;
  image.height = 250;
  const illustrationLabel = element('span', 'product-illustration-label', 'Illustration');
  illustrationLabel.hidden = Boolean(imageUrl?.startsWith('https:'));
  image.addEventListener('error', () => {
    if (image.getAttribute('src') === fallback) return;
    image.src = fallback;
    image.alt = 'Product category illustration, not product photography';
    image.classList.remove('remote-image');
    illustrationLabel.hidden = false;
  });
  art.append(element('span', 'product-rank', `FIND ${String(index + 1).padStart(2, '0')}`), image, illustrationLabel);

  const body = element('div', 'product-body');
  const title = element('h3', 'product-title', product.title || 'Product');
  body.append(element('p', 'product-brand', product.brand || state.config.retailerName || 'Selected for you'), title);
  body.append(element('p', 'product-description', product.description || 'Discover the details with the retailer.'));
  const prices = element('div', 'product-price-row');
  const price = element('div', 'product-price', money(product.priceMinor, product.currency));
  price.append(element('span', 'price-caption', 'Listed product price'));
  const stockLabel = state.config.mode === 'demo' ? 'Sample product' : product.availability === 'in_stock' || product.availability === 'instock' ? 'Reported in stock' : 'Availability at retailer';
  prices.append(price, element('span', 'stock-note', stockLabel));
  const check = element('button', 'check-button');
  check.type = 'button';
  check.append(element('span', '', 'Get offer price'), element('span', '', '↘'));
  check.setAttribute('aria-label', `Get offer price for ${product.title || 'this product'}`);
  const offerRegion = element('div', 'offer-region');
  offerRegion.setAttribute('aria-live', 'polite');
  const localError = element('p', 'inline-error');
  localError.setAttribute('role', 'alert');
  localError.hidden = true;
  let claimAttempted = false;

  check.addEventListener('click', async () => {
    if (claimAttempted) return;
    check.disabled = true;
    // A quote being replaced must not remain claimable during the next check.
    for (const claim of offerRegion.querySelectorAll('.claim-button')) claim.disabled = true;
    check.firstChild.textContent = 'Getting your offer price…';
    showError(localError, '');
    try {
      const result = await api('/api/offers', { body: { productId: product.id } });
      const panel = renderOffer(result.offer, result.trace, product, (locked = true) => {
        claimAttempted = locked;
        check.disabled = locked;
        check.firstChild.textContent = locked ? 'Offer requested' : 'Refresh offer price';
      });
      offerRegion.replaceChildren(panel);
      check.firstChild.textContent = 'Refresh offer price';
      announce(`Offer request completed for ${product.title}.`);
    } catch (error) {
      showError(localError, error.message || 'The offer price could not be retrieved.');
      check.firstChild.textContent = 'Get offer price';
    } finally {
      if (!claimAttempted) check.disabled = false;
    }
  });

  body.append(prices, check, localError, offerRegion);
  const link = retailerLink(product.url, 'View product details ↗', 'product-link');
  if (link) body.append(link);
  card.append(art, body);
  return card;
}

function renderOffer(offer, trace, product, onClaimAttempt) {
  const panel = element('section', 'offer-panel');
  panel.setAttribute('aria-label', `Offer price for ${product.title || 'product'}`);
  const eligible = offer.status === 'eligible';
  const hasOffer = eligible || offer.status === 'no_discount';
  panel.append(element('p', 'offer-kicker', hasOffer ? 'Your offer price' : 'Offer unavailable'));

  if (hasOffer && Number.isSafeInteger(offer.offerPriceMinor)) {
    const prices = element('div', 'offer-prices');
    prices.append(element('strong', 'offer-price', money(offer.offerPriceMinor, offer.currency)));
    if (Number.isSafeInteger(offer.listPriceMinor) && offer.listPriceMinor > offer.offerPriceMinor) {
      prices.append(element('span', 'old-price', money(offer.listPriceMinor, offer.currency)));
    }
    panel.append(prices);
    if (eligible && Number.isSafeInteger(offer.discountMinor) && offer.discountMinor > 0) {
      panel.append(element('span', 'saving-badge', `${money(offer.discountMinor, offer.currency)} potential saving`));
    }
  }

  if (offer.message) panel.append(element('p', 'offer-message', offer.message));
  if (Number.isSafeInteger(offer.monitoredPriceMinor)) {
    const comparison = element('details', 'offer-trace offer-comparison');
    comparison.append(
      element('summary', '', 'Price comparison details'),
      element('p', 'comparison-price', `Reported monitored price: ${money(offer.monitoredPriceMinor, offer.currency)}`),
      element('p', 'offer-detail', 'Comparison information supplied by the retailer. It does not establish a whole-market lowest price.')
    );
    panel.append(comparison);
  }
  panel.append(element('p', 'offer-detail', 'Your offer follows the retailer’s pricing and promotion rules. Final eligibility, delivery charges and availability are confirmed by the retailer.'));
  if (offer.checkedAt && Number.isFinite(Date.parse(offer.checkedAt))) {
    const time = new Date(offer.checkedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    panel.append(element('p', 'offer-detail', `Retrieved at ${time}. An offer is rechecked before a code is requested.`));
  }

  if (eligible && offer.claimable) {
    const claimButton = element('button', 'claim-button', state.config.mode === 'demo' ? 'Try a demo offer code ↗' : 'Get my offer code ↗');
    claimButton.type = 'button';
    const claimError = element('p', 'inline-error');
    claimError.setAttribute('role', 'alert');
    claimError.hidden = true;
    const claimContainer = element('div', 'claim-container');
    let submitted = false;
    claimButton.addEventListener('click', async () => {
      if (submitted) return;
      submitted = true;
      onClaimAttempt();
      claimButton.disabled = true;
      claimButton.textContent = 'Requesting your code…';
      try {
        const result = await api('/api/claims', { body: { offerId: offer.id } });
        if (result.claim.offerId !== offer.id || result.claim.discountMinor !== offer.discountMinor) {
          for (const oldAmount of panel.querySelectorAll('.offer-prices, .saving-badge, .offer-comparison, .offer-message')) oldAmount.hidden = true;
          panel.querySelector('.offer-kicker').textContent = 'Your existing offer code';
          claimContainer.append(element('p', 'offer-message', 'A code has already been issued for this product. Its original discount is shown below; a new price check does not change its terms.'));
        }
        claimContainer.append(renderClaim(result.claim));
        claimButton.hidden = true;
        announce(state.config.mode === 'demo' ? 'Demo offer code created. It cannot be redeemed.' : 'Offer code issued. Continue with the retailer to redeem it.');
        if (result.trace?.length) {
          const details = element('details', 'offer-trace');
          details.append(element('summary', '', 'Offer request details'), traceList(result.trace));
          claimContainer.append(details);
        }
      } catch (error) {
        const uncertain = /unknown|uncertain|pending|in.progress|unreadable|network|fetch/i.test(`${error.code || ''} ${error.message || ''}`);
        const beforeIssuance = ['OFFER_EXPIRED', 'OFFER_CHANGED', 'CLAIM_DISABLED', 'PRODUCT_EXPIRED', 'OFFER_NOT_FOUND', 'INVALID_OFFER'].includes(error.code);
        if (beforeIssuance) onClaimAttempt(false);
        claimButton.textContent = uncertain ? 'Request outcome needs checking' : 'Code request stopped';
        showError(claimError, `${error.message || 'The offer request could not be completed.'}${uncertain ? ' A code may have been issued. Do not repeat the request; check with the retailer.' : ''}`);
      }
    });
    panel.append(claimButton, claimError, claimContainer);
  } else if (eligible && !offer.claimable) {
    panel.append(element('p', 'offer-message', state.config.mode === 'demo' ? 'This sample offer cannot be claimed.' : 'Code issuance is not available in this app. Continue with the retailer to check redemption.'));
  }

  if (trace?.length) {
    const details = element('details', 'offer-trace');
    details.append(element('summary', '', 'How this offer was requested'), traceList(trace));
    panel.append(details);
  }
  return panel;
}

function renderClaim(claim) {
  const box = element('div', 'claim-success');
  box.append(element('h4', '', claim.demo ? 'Your demo code is ready' : 'Your offer code is ready'));
  const row = element('div', 'coupon-row');
  const code = element('code', 'coupon-code', claim.code);
  const copy = element('button', 'copy-button', 'Copy');
  copy.type = 'button';
  copy.setAttribute('aria-label', 'Copy offer code');
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(String(claim.code));
      toast(claim.demo ? 'Demo code copied. This code cannot be redeemed.' : 'Offer code copied.');
    } catch {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(code);
      selection?.removeAllRanges();
      selection?.addRange(range);
      toast('Code selected. Copy it with your keyboard or selection menu.');
    }
  });
  row.append(code, copy);
  box.append(row);
  if (Number.isSafeInteger(claim.discountMinor)) {
    box.append(element('p', '', `Code discount: ${money(claim.discountMinor, claim.currency)}. Retailer conditions apply.`));
  }
  if (claim.demo) {
    box.append(element('p', '', 'Demo only — this code cannot be redeemed. No order or payment has been made.'));
  } else {
    box.append(element('p', '', 'Use this code in the retailer’s cart. The retailer confirms its conditions and final discount. No order or payment has been made here.'));
    const link = retailerLink(claim.productUrl, 'Continue with the retailer ↗', 'continue-link');
    if (link) box.append(link);
  }
  return box;
}

function skeletons() {
  const fragment = document.createDocumentFragment();
  for (let index = 0; index < 3; index += 1) {
    const card = element('div', 'skeleton-card');
    card.setAttribute('aria-hidden', 'true');
    const lines = element('div', 'skeleton-lines');
    for (const kind of ['short', '', 'price', 'button']) lines.append(element('div', `skeleton-line ${kind}`));
    card.append(element('div', 'skeleton-art'), lines);
    fragment.append(card);
  }
  return fragment;
}

async function search(query) {
  if (!state.config) return;
  const cleaned = String(query).trim();
  if (!cleaned && state.config.mode !== 'demo') {
    $('#query').focus();
    showError($('#page-error'), 'Tell us what you are looking for first.');
    return;
  }
  state.search?.abort();
  const controller = new AbortController();
  state.search = controller;
  const version = ++state.searchVersion;
  showError($('#page-error'), '');
  $('#product-grid').replaceChildren(skeletons());
  $('#product-grid').setAttribute('aria-busy', 'true');
  $('#empty-state').hidden = true;
  $('#search-trace').hidden = true;
  $('#result-count').textContent = '';
  $('#sort-note').hidden = true;
  $('#search-submit').disabled = true;
  $('#results-title').textContent = 'Looking for your next favourite…';
  announce('Searching products.');
  for (const chip of document.querySelectorAll('[data-query]')) chip.setAttribute('aria-pressed', String(chip.dataset.query === cleaned));
  try {
    const result = await api('/api/search', { body: { query: cleaned }, signal: controller.signal });
    if (version !== state.searchVersion) return;
    const products = Array.isArray(result.products) ? result.products : [];
    const fragment = document.createDocumentFragment();
    products.forEach((product, index) => fragment.append(productCard(product, index)));
    $('#product-grid').replaceChildren(fragment);
    $('#results-title').textContent = cleaned ? `Good finds for “${cleaned}”` : 'Find something worth a closer look.';
    $('#results-eyebrow').textContent = state.config.mode === 'demo' ? 'EXPLORE THE DEMO COLLECTION' : 'FROM THE RETAILER’S CATALOGUE';
    const total = Number.isSafeInteger(result.total) ? result.total : products.length;
    $('#result-count').textContent = total > products.length ? `${products.length} of ${total.toLocaleString()} products` : `${products.length} ${products.length === 1 ? 'product' : 'products'}`;
    $('#sort-note').hidden = products.length === 0;
    $('#empty-state').hidden = products.length > 0;
    $('#empty-title').textContent = 'A different search might do it.';
    $('#empty-description').textContent = 'Try a product name, category or a shorter description. Only this retailer’s catalogue is searched.';
    const list = traceList(result.trace, '');
    list.id = 'search-trace-list';
    $('#search-trace-list').replaceWith(list);
    $('#search-trace').hidden = !result.trace?.length;
    announce(`${products.length} products displayed${total > products.length ? ` from ${total} matches` : ''}.`);
  } catch (error) {
    if (error.name === 'AbortError' || version !== state.searchVersion) return;
    $('#product-grid').replaceChildren();
    $('#results-title').textContent = 'Let’s try that again.';
    showError($('#page-error'), error.message || 'Search is temporarily unavailable.');
    announce('Search could not be completed.');
  } finally {
    if (version === state.searchVersion) {
      $('#product-grid').setAttribute('aria-busy', 'false');
      $('#search-submit').disabled = false;
    }
  }
}

async function loadActivity() {
  const refresh = $('#activity-refresh');
  refresh.disabled = true;
  showError($('#activity-error'), '');
  try {
    const result = await api('/api/activity');
    const metrics = result.metrics || {};
    const metricRows = [
      ['Searches', metrics.searches ?? 0],
      ['Offer requests', metrics.offerChecks ?? 0],
      [result.mode === 'demo' ? 'Demo codes issued' : 'Codes issued', metrics.couponsIssued ?? 0],
      ['Potential savings on issued offers', money(metrics.quotedSavingsMinor ?? 0, metrics.currency), true],
    ];
    const fragment = document.createDocumentFragment();
    for (const [label, value, highlight] of metricRows) {
      const tile = element('div', `metric-card${highlight ? ' highlight' : ''}`);
      tile.append(element('strong', 'metric-value', value), element('span', 'metric-label', label));
      fragment.append(tile);
    }
    $('#activity-metrics').replaceChildren(fragment);
    $('#activity-footnote').textContent = `${result.mode === 'demo' ? 'Illustrative demo figures. ' : ''}Potential savings relate to issued offers. They are not confirmed purchases or realised savings.`;
    const log = document.createDocumentFragment();
    for (const event of Array.isArray(result.events) ? result.events : []) {
      const row = element('li');
      const status = ['error', 'warning'].includes(event.status) ? event.status : '';
      const dot = element('span', `activity-dot ${status}`, status === 'error' ? '×' : status === 'warning' ? '!' : '✓');
      dot.setAttribute('aria-hidden', 'true');
      const content = element('div');
      content.append(element('p', 'activity-event-label', event.label || 'Activity recorded'));
      const timestamp = Number.isFinite(Date.parse(event.at)) ? new Date(event.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '';
      const duration = typeof event.durationMs === 'number' && Number.isFinite(event.durationMs) ? ` · ${Math.max(0, Math.round(event.durationMs))} ms` : '';
      content.append(element('span', 'activity-event-meta', `${timestamp}${duration}`));
      row.append(dot, content);
      log.append(row);
    }
    if (!log.childNodes.length) log.append(element('li', 'activity-empty', 'Your activity will appear here as you explore.'));
    $('#activity-log').replaceChildren(log);
  } catch (error) {
    showError($('#activity-error'), error.message || 'Activity is currently unavailable.');
  } finally {
    refresh.disabled = false;
  }
}

$('#search-form').addEventListener('submit', (event) => { event.preventDefault(); search($('#query').value); });
for (const chip of document.querySelectorAll('[data-query]')) {
  chip.addEventListener('click', () => { $('#query').value = chip.dataset.query; search(chip.dataset.query); });
}
$('#activity-toggle').addEventListener('click', () => { $('#activity-dialog').showModal(); loadActivity(); });
$('#activity-close').addEventListener('click', () => { $('#activity-dialog').close(); });
$('#activity-refresh').addEventListener('click', loadActivity);
$('#activity-dialog').addEventListener('click', (event) => {
  if (event.target !== $('#activity-dialog')) return;
  const rect = event.target.getBoundingClientRect();
  if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) event.target.close();
});

async function initialise() {
  $('#search-submit').disabled = true;
  $('#activity-toggle').disabled = true;
  try {
    state.config = await api('/api/config');
    const demo = state.config.mode === 'demo';
    $('#mode-badge').textContent = demo ? 'Demo collection' : 'Live retailer';
    $('#mode-badge').classList.toggle('live', !demo);
    if (demo) {
      const notice = $('#mode-notice');
      notice.append(element('strong', '', 'Take it for a spin. '), document.createTextNode('This demo uses sample products and simulated offers. Codes cannot be redeemed and no live retailer calls are made.'));
      notice.hidden = false;
    } else {
      $('#search-hint').textContent = `${state.config.retailerName || 'Retailer'} · Powered by ATS`;
      $('#empty-state').hidden = false;
      $('#results-title').textContent = 'What would you like to find?';
    }
    $('#search-submit').disabled = false;
    $('#activity-toggle').disabled = false;
    if (demo) await search('');
  } catch (error) {
    $('#mode-badge').textContent = 'Unavailable';
    showError($('#page-error'), error.message || 'The app could not connect. Please refresh once the service is available.');
    $('#results-title').textContent = 'We could not connect just yet.';
  }
}

initialise();
