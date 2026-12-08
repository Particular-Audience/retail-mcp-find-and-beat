import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../src/config.mjs';
import { Store } from '../src/store.mjs';
import { Commerce, productUrl } from '../src/commerce.mjs';
import { createDemoProvider } from '../src/demo-provider.mjs';
import { createApp } from '../src/server.mjs';
import { AppError } from '../src/errors.mjs';

function fixture(t, overrides = {}) {
  let clock = Date.parse('2026-12-08T12:00:00Z');
  const now = () => clock;
  const config = { ...loadConfig({ DB_PATH: ':memory:' }), ...overrides };
  const store = new Store(':memory:', { now });
  store.bindScope(config);
  t.after(() => store.close());
  const provider = createDemoProvider(config);
  const commerce = new Commerce(config, provider, store, { now });
  const session = store.session(null, config.sessionTtlMs);
  return { config, store, provider, commerce, session, advance: ms => { clock += ms; } };
}

async function offered(f) {
  const search = await f.commerce.search(f.session, { query: 'headphones' });
  const product = search.products[0];
  const { offer } = await f.commerce.offer(f.session, { productId: product.id });
  return { product, offer };
}

test('complete demo flow reports potential saving, not a purchase, and ignores forged discount fields', async t => {
  const f = fixture(t); const { offer } = await offered(f);
  const result = await f.commerce.claim(f.session, { offerId: offer.id, discountMinor: 9999999, customerId: 'attacker' });
  assert.equal(result.claim.discountMinor, 3000);
  assert.match(result.claim.code, /^DEMO-/);
  assert.equal(result.claim.demo, true);
  const activity = f.store.activity(f.session.id, f.config.currency, f.config.mode);
  assert.equal(activity.metrics.couponsIssued, 1);
  assert.equal(activity.metrics.quotedSavingsMinor, 3000);
  assert.equal(activity.metrics.revenue, undefined);
});

test('a product and an offer cannot be used by another browser session', async t => {
  const f = fixture(t); const { product, offer } = await offered(f);
  const other = f.store.session(null, f.config.sessionTtlMs);
  await assert.rejects(f.commerce.offer(other, { productId: product.id }), e => e.code === 'PRODUCT_NOT_FOUND');
  await assert.rejects(f.commerce.claim(other, { offerId: offer.id }), e => e.code === 'OFFER_NOT_FOUND');
});

test('unknown, zero, mismatched and higher prices never become claimable offers', async t => {
  const f = fixture(t);
  const { products } = await f.commerce.search(f.session, { query: 'headphones' });
  for (const quote of [
    { priceMinor: 17900, discountedPriceMinor: null },
    { priceMinor: 17900, discountedPriceMinor: 0 },
    { priceMinor: 18000, discountedPriceMinor: 14900 },
    { priceMinor: 17900, discountedPriceMinor: 18000 }
  ]) {
    f.provider.getOffer = async () => quote;
    const { offer } = await f.commerce.offer(f.session, { productId: products[0].id });
    assert.equal(offer.claimable, false); assert.equal(offer.discountMinor, 0);
  }
});

test('local offer expiry prevents an upstream coupon call', async t => {
  const f = fixture(t); const { offer } = await offered(f);
  let count = 0; f.provider.issueCoupon = async () => { count++; return { code: 'NEVER' }; };
  f.advance(f.config.quoteTtlMs + 1);
  await assert.rejects(f.commerce.claim(f.session, { offerId: offer.id }), e => e.code === 'OFFER_EXPIRED');
  assert.equal(count, 0);
});

test('a changed quote is caught immediately before issuance', async t => {
  const f = fixture(t); const { offer } = await offered(f);
  let count = 0; f.provider.issueCoupon = async () => { count++; return { code: 'NEVER' }; };
  f.provider.getOffer = async () => ({ priceMinor: 17900, discountedPriceMinor: 15500 });
  await assert.rejects(f.commerce.claim(f.session, { offerId: offer.id }), e => e.code === 'OFFER_CHANGED');
  assert.equal(count, 0);
});

test('concurrent claim requests issue once; later repeat returns the same code', async t => {
  const f = fixture(t); const { offer } = await offered(f);
  let count = 0;
  f.provider.issueCoupon = async () => { count++; await new Promise(r => setTimeout(r, 20)); return { code: 'ONE-CODE' }; };
  const results = await Promise.allSettled([f.commerce.claim(f.session, { offerId: offer.id }), f.commerce.claim(f.session, { offerId: offer.id })]);
  assert.equal(count, 1); assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  const again = await f.commerce.claim(f.session, { offerId: offer.id });
  assert.equal(again.claim.code, 'ONE-CODE'); assert.equal(count, 1);
});

test('ambiguous issuance never retries, even after another quote or a new day', async t => {
  const f = fixture(t); const { product, offer } = await offered(f);
  let count = 0; f.provider.issueCoupon = async () => { count++; throw new Error('connection lost after issuing'); };
  await assert.rejects(f.commerce.claim(f.session, { offerId: offer.id }), e => e.code === 'CLAIM_UNCERTAIN');
  await assert.rejects(f.commerce.claim(f.session, { offerId: offer.id }), e => e.code === 'CLAIM_UNCERTAIN');
  f.advance(86400001);
  const refreshed = await f.commerce.offer(f.session, { productId: product.id });
  await assert.rejects(f.commerce.claim(f.session, { offerId: refreshed.offer.id }), e => e.code === 'CLAIM_UNCERTAIN');
  assert.equal(count, 1);
});

test('repeated same-product searches do not bypass the daily claim deduplication', async t => {
  const f = fixture(t); let count = 0;
  f.provider.issueCoupon = async () => ({ code: `CODE-${++count}` });
  const first = await offered(f); const claim1 = await f.commerce.claim(f.session, { offerId: first.offer.id });
  const second = await offered(f); const claim2 = await f.commerce.claim(f.session, { offerId: second.offer.id });
  assert.equal(claim1.claim.code, claim2.claim.code); assert.equal(count, 1);
});

test('the daily issue limit includes outstanding reservations', async t => {
  const f = fixture(t, { maxCouponsPerDay: 1 });
  const first = await offered(f); await f.commerce.claim(f.session, { offerId: first.offer.id });
  const { products } = await f.commerce.search(f.session, { query: 'camera' });
  const { offer } = await f.commerce.offer(f.session, { productId: products[0].id });
  await assert.rejects(f.commerce.claim(f.session, { offerId: offer.id }), e => e.code === 'COUPON_LIMIT');
});

test('a durable pending claim becomes unresolved after process restart', t => {
  const dir = mkdtempSync(join(tmpdir(), 'find-beat-test-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'claims.sqlite'); let store = new Store(path);
  const offer = { id: 'offer', discountMinor: 3000, currency: 'GBP', productUrl: 'https://shop.example.invalid/product' };
  store.reserveClaim({ sessionId: 'session', customerId: 'customer', sku: 'sku', offer, maxPerDay: 10, mode: 'live' }); store.close();
  store = new Store(path); t.after(() => store.close());
  assert.equal(store.existingClaim('session', 'offer').status, 'unknown');
  assert.throws(() => store.reserveClaim({ sessionId: 'session', customerId: 'customer', sku: 'sku', offer: { ...offer, id: 'new' }, maxPerDay: 10, mode: 'live' }), e => e.code === 'CLAIM_UNCERTAIN');
});

test('a database cannot mix demo/live, currencies or retailers', t => {
  const f = fixture(t);
  assert.throws(() => f.store.bindScope({ ...f.config, mode: 'live' }), /different retailer/);
  assert.throws(() => f.store.bindScope({ ...f.config, currency: 'USD' }), /different retailer/);
  assert.throws(() => f.store.bindScope({ ...f.config, websiteId: 'another-retailer' }), /different retailer/);
});

test('product URL allowlist blocks lookalikes, credentials, alternate ports and non-HTTPS', () => {
  const hosts = ['retailer.example'];
  for (const url of ['https://retailer.example.attacker.test/p', 'https://retailer.example@attacker.test/p', 'http://retailer.example/p', 'https://retailer.example:8080/p', 'javascript:alert(1)']) assert.equal(productUrl(url, hosts), null);
  assert.equal(productUrl('https://retailer.example/p#fragment', hosts), 'https://retailer.example/p');
});

test('live coupon configuration requires verified contract and units', () => {
  const env = { APP_MODE: 'live', PA_SEARCH_BASE_URL: 'https://search.example', PA_API_BASE_URL: 'https://api.example', PA_PRICE_BEAT_BASE_URL: 'https://pricing.example', PA_WEBSITE_ID: 'website', PA_CLIENT_SHORTCODE: 'client', RETAILER_PRODUCT_HOSTS: 'shop.example', PA_ACCESS_TOKEN: 'example-token', PA_ENABLE_COUPON_ISSUANCE: 'true' };
  assert.throws(() => loadConfig(env), /verify retailer redemption/);
  assert.equal(loadConfig({ ...env, PA_COUPON_CONTRACT_VERIFIED: 'true', PA_COUPON_DISCOUNT_UNIT: 'major' }).couponIssuanceEnabled, true);
});

test('HTTP flow enforces CSRF, origin, session isolation and never exposes configured secrets', async t => {
  const config = loadConfig({ PORT: '0', DB_PATH: ':memory:' });
  const app = createApp(config);
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  config.appOrigin = `http://127.0.0.1:${app.server.address().port}`;
  t.after(() => app.close());
  const bootstrap = await fetch(`${config.appOrigin}/api/config`); const boot = await bootstrap.json();
  const cookie = bootstrap.headers.get('set-cookie').split(';')[0];
  assert.match(bootstrap.headers.get('set-cookie'), /HttpOnly/);
  assert.equal(boot.accessToken, undefined);
  const send = (path, body, headers = {}) => fetch(`${config.appOrigin}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-CSRF-Token': boot.csrfToken, ...headers }, body: JSON.stringify(body) });
  assert.equal((await send('/api/search', { query: 'camera' }, { 'X-CSRF-Token': 'wrong' })).status, 403);
  assert.equal((await send('/api/search', { query: 'camera' }, { Origin: 'https://attacker.example' })).status, 403);
  const search = await (await send('/api/search', { query: 'camera' })).json();
  assert.equal(search.products.length, 2);
  const offer = await (await send('/api/offers', { productId: search.products[0].id })).json();
  const claim = await (await send('/api/claims', { offerId: offer.offer.id })).json();
  assert.equal(claim.claim.status, 'issued');
  assert.match(claim.claim.code, /^DEMO-/);
  const activity = await (await fetch(`${config.appOrigin}/api/activity`, { headers: { Cookie: cookie } })).json();
  assert.equal(activity.metrics.couponsIssued, 1);
  assert.equal((await fetch(`${config.appOrigin}/.env`)).status, 404);
  assert.equal((await fetch(`${config.appOrigin}/src/config.mjs`)).status, 404);
});

test('a failed error-log write cannot crash the HTTP error response', async t => {
  const config = loadConfig({ PORT: '0', DB_PATH: ':memory:' });
  const provider = createDemoProvider(config);
  provider.search = async () => { throw new AppError(502, 'UPSTREAM_UNAVAILABLE', 'The retailer is temporarily unavailable.'); };
  const app = createApp(config, { provider });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  config.appOrigin = `http://127.0.0.1:${app.server.address().port}`;
  t.after(() => app.close());
  const bootstrap = await fetch(`${config.appOrigin}/api/config`); const boot = await bootstrap.json();
  const cookie = bootstrap.headers.get('set-cookie').split(';')[0];
  app.store.event = () => { throw new Error('simulated full disk'); };
  const response = await fetch(`${config.appOrigin}/api/search`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-CSRF-Token': boot.csrfToken }, body: JSON.stringify({ query: 'camera' }) });
  assert.equal(response.status, 502);
  assert.equal((await response.json()).error.code, 'UPSTREAM_UNAVAILABLE');
});
