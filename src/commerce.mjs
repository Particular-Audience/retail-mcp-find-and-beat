import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { AppError } from './errors.mjs';

const validMinor = value => Number.isSafeInteger(value) && value >= 0;

export function productUrl(value, hosts) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443') || !hosts.includes(url.hostname.toLowerCase())) return null;
    url.hash = '';
    return url.href;
  } catch { return null; }
}

function imageUrl(value) {
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password ? url.href : ''; } catch { return ''; }
}

export class Commerce {
  constructor(config, provider, store, { now = Date.now } = {}) {
    this.config = config; this.provider = provider; this.store = store; this.now = now;
    this.identities = new Map();
  }
  async identity(session) {
    if (session.identity && session.identityExpires > this.now()) return session.identity;
    if (!this.identities.has(session.id)) {
      const pending = this.provider.createIdentity({ customerId: session.identity?.customerId }).then(identity => {
        if (!identity?.customerId || !identity?.sessionId || !Number.isFinite(identity.durationMs) || identity.durationMs <= 0 || (session.identity && identity.customerId !== session.identity.customerId)) {
          throw new AppError(502, 'IDENTITY_ERROR', 'The retailer could not establish a shopping session. Please try again later.');
        }
        this.store.saveIdentity(session, identity);
        return identity;
      }).finally(() => this.identities.delete(session.id));
      this.identities.set(session.id, pending);
    }
    return this.identities.get(session.id);
  }
  async search(session, body) {
    const query = typeof body.query === 'string' ? body.query.trim() : '';
    if (typeof body.query !== 'string' || query.length > 240 || (this.config.mode === 'live' && !query)) throw new AppError(400, 'INVALID_QUERY', 'Enter a product search of up to 240 characters.');
    const started = performance.now();
    const identity = this.config.personalisationEnabled ? await this.identity(session) : null;
    const result = await this.provider.search({ query, customerId: identity?.customerId });
    const seen = new Set();
    const products = result.items.slice(0, this.config.maxResults).flatMap(item => {
      const url = productUrl(item.url, this.config.productHosts);
      if (!url || !item.sku || !item.title || seen.has(item.sku)) return [];
      seen.add(item.sku);
      const product = { id: randomUUID(), sku: String(item.sku).slice(0, 200), title: String(item.title).slice(0, 300), brand: String(item.brand || '').slice(0, 100), priceMinor: validMinor(item.priceMinor) ? item.priceMinor : null, currency: this.config.currency, url, imageUrl: imageUrl(item.imageUrl), rank: productsRank(seen), availability: 'unknown', ...(item.description ? { description: String(item.description).slice(0, 300) } : {}) };
      this.store.putProduct(session.id, product);
      return [product];
    });
    const durationMs = Math.round(performance.now() - started);
    this.store.event(session.id, 'search', `Found ${products.length} products`, 'ok', durationMs);
    return { requestId: randomUUID(), mode: this.config.mode, query, products, total: result.total, trace: [{ label: this.config.mode === 'demo' ? 'Searched sample catalogue' : 'ATS discovery', status: 'ok', durationMs }] };
  }
  async offer(session, body) {
    if (typeof body.productId !== 'string') throw new AppError(400, 'INVALID_PRODUCT', 'Choose a product from the search results.');
    const product = this.store.product(session.id, body.productId);
    if (!product) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Search for this product again before checking its price.');
    const started = performance.now();
    const price = await this.provider.getOffer({ productUrl: product.url });
    let status = 'eligible';
    let message = 'Retailer-approved offer. Shipping, stock and final eligibility are confirmed by the retailer.';
    if (!validMinor(price.priceMinor) || !validMinor(price.discountedPriceMinor) || price.discountedPriceMinor > price.priceMinor || price.discountedPriceMinor === 0 || !validMinor(product.priceMinor)) {
      status = 'unavailable'; message = 'An eligible offer could not be established. Check the current price with the retailer.';
    } else if (price.priceMinor !== product.priceMinor) {
      status = 'price_changed'; message = 'The search and pricing systems report different prices. Search again or check with the retailer before claiming.';
    } else if (price.discountedPriceMinor === price.priceMinor) {
      status = 'no_discount'; message = 'The returned offer price is the current price. No additional discount is available for this offer.';
    }
    const discountMinor = status === 'eligible' ? price.priceMinor - price.discountedPriceMinor : 0;
    const claimable = status === 'eligible' && this.config.couponIssuanceEnabled && discountMinor <= this.config.maxDiscountMinor;
    if (status === 'eligible' && !this.config.couponIssuanceEnabled) message += ' Continue with the retailer to redeem any available offer.';
    if (discountMinor > this.config.maxDiscountMinor) message = 'This offer exceeds the app’s claim limit. Please continue with the retailer.';
    const offer = { id: randomUUID(), productId: product.id, status, listPriceMinor: product.priceMinor, offerPriceMinor: ['eligible', 'no_discount'].includes(status) ? price.discountedPriceMinor : null, discountMinor, monitoredPriceMinor: validMinor(price.monitoredPriceMinor) ? price.monitoredPriceMinor : null, currency: this.config.currency, checkedAt: new Date(this.now()).toISOString(), expiresAt: new Date(this.now() + this.config.quoteTtlMs).toISOString(), claimable, message, productUrl: product.url };
    this.store.putOffer(session.id, offer);
    const durationMs = Math.round(performance.now() - started);
    this.store.event(session.id, 'offer', status === 'eligible' ? 'Eligible offer found' : status === 'no_discount' ? 'Current offer price returned' : 'Offer request needs attention', status === 'eligible' || status === 'no_discount' ? 'ok' : 'warning', durationMs);
    return { requestId: randomUUID(), offer, trace: [{ label: this.config.mode === 'demo' ? 'Requested sample offer price' : 'Requested offer price', status: ['eligible', 'no_discount'].includes(status) ? 'ok' : 'warning', durationMs }] };
  }
  async claim(session, body) {
    if (typeof body.offerId !== 'string') throw new AppError(400, 'INVALID_OFFER', 'Check an offer before claiming it.');
    const existing = this.store.existingClaim(session.id, body.offerId);
    if (existing) {
      if (existing.status === 'issued') return { requestId: randomUUID(), claim: existing, trace: [{ label: 'Returned your existing code', status: 'ok', durationMs: 0 }] };
      throw new AppError(409, 'CLAIM_UNCERTAIN', 'This claim is unresolved. Do not request another code; ask the retailer to check it.');
    }
    const offer = this.store.offer(session.id, body.offerId);
    if (!offer) throw new AppError(404, 'OFFER_NOT_FOUND', 'Check the product price again before claiming.');
    if (!offer.claimable || !this.config.couponIssuanceEnabled || offer.discountMinor > this.config.maxDiscountMinor) throw new AppError(403, 'CLAIM_DISABLED', 'Claim this offer through the retailer.');
    if (Date.parse(offer.expiresAt) <= this.now()) throw new AppError(409, 'OFFER_EXPIRED', 'Please check the price again; this offer needs to be refreshed.');
    const product = this.store.product(session.id, offer.productId);
    if (!product) throw new AppError(409, 'PRODUCT_EXPIRED', 'Please search for this product again.');
    const started = performance.now();
    const identity = await this.identity(session);
    // Re-read prices immediately before issuance. No browser-supplied discount is accepted.
    const fresh = await this.provider.getOffer({ productUrl: product.url });
    if (fresh.priceMinor !== offer.listPriceMinor || fresh.discountedPriceMinor !== offer.offerPriceMinor || fresh.priceMinor !== product.priceMinor) throw new AppError(409, 'OFFER_CHANGED', 'The offer has changed. Check the current price before claiming.');
    const reserved = this.store.reserveClaim({ sessionId: session.id, customerId: identity.customerId, sku: product.sku, offer, maxPerDay: this.config.maxCouponsPerDay, mode: this.config.mode });
    if (reserved.existing) {
      if (reserved.claim.status !== 'issued') throw new AppError(409, 'CLAIM_UNCERTAIN', 'A previous claim needs to be checked by the retailer.');
      // The same customer/product/day always returns the existing code and its original amount.
      return { requestId: randomUUID(), claim: reserved.claim, trace: [{ label: 'Returned your existing code', status: 'ok', durationMs: Math.round(performance.now() - started) }] };
    }
    let claim;
    try {
      const issued = await this.provider.issueCoupon({ discountMinor: offer.discountMinor, customerId: identity.customerId });
      if (typeof issued?.code !== 'string' || !issued.code.trim() || issued.code.length > 256 || /[\r\n\x00-\x1f]/.test(issued.code)) throw new Error('Invalid coupon response');
      claim = this.store.finishClaim(reserved.claim, 'issued', issued.code);
    } catch {
      try { this.store.finishClaim(reserved.claim, 'unknown'); } catch { /* Durable pending state remains unresolved. */ }
      try { this.store.event(session.id, 'claim', 'Claim outcome needs retailer confirmation', 'warning'); } catch { /* Best effort. */ }
      throw new AppError(502, 'CLAIM_UNCERTAIN', 'The retailer may have issued a code, but its response could not be confirmed. Do not request another code; ask the retailer to check it.');
    }
    const durationMs = Math.round(performance.now() - started);
    this.store.event(session.id, 'claim', this.config.mode === 'demo' ? 'Sample code created' : 'Offer code issued; purchase not confirmed', 'ok', durationMs);
    return { requestId: randomUUID(), claim, trace: [{ label: 'Rechecked the offer', status: 'ok', durationMs: 0 }, { label: this.config.mode === 'demo' ? 'Created a non-redeemable sample code' : 'Issued an offer code', status: 'ok', durationMs }] };
  }
}

function productsRank(seen) { return seen.size; }
