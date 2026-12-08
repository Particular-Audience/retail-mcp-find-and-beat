import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.mjs';
import { createLiveProvider } from '../src/pa-provider.mjs';
import { Commerce } from '../src/commerce.mjs';
import { Store } from '../src/store.mjs';

// Scenario names describe retailer deployment configurations. Only the monetary
// response is simulated: these fixtures do not prove upstream funding decisions,
// campaign attribution, competitor matching or settlement. No funding fields or
// new API flags are invented, and every HTTP request uses the injected transport.
const scenarios = [
  {
    name: 'offer price without a competitor comparison',
    response: { price: 100, discountedPrice: 90, bestPrice: null },
    discountMinor: 1000,
  },
  {
    name: 'Price Beat with an optional competitor comparison',
    response: { price: 100, discountedPrice: 94, bestPrice: 95 },
    discountMinor: 600,
  },
  {
    name: 'supplier-funded deployment fixture, monetary result only',
    response: { price: 100, discountedPrice: 80, bestPrice: null },
    discountMinor: 2000,
  },
  {
    name: 'unchanged offer price without a competitor comparison',
    response: { price: 100, discountedPrice: 100, bestPrice: null },
    discountMinor: 0,
  },
];

const json = value => new Response(JSON.stringify(value), {
  headers: { 'Content-Type': 'application/json' },
});
const envelope = payload => ({ type: 1, code: 0, payload });

test('the live adapter and commerce workflow support retailer-configured offer outcomes', async t => {
  for (const scenario of scenarios) {
    await t.test(scenario.name, async child => {
      const config = loadConfig({
        APP_MODE: 'live',
        DB_PATH: ':memory:',
        RETAILER_CURRENCY: 'GBP',
        RETAILER_PRODUCT_HOSTS: 'shop.example.test',
        PA_SEARCH_BASE_URL: 'https://search.example.test',
        PA_API_BASE_URL: 'https://api.example.test',
        PA_PRICE_BEAT_BASE_URL: 'https://offers.example.test',
        PA_WEBSITE_ID: 'fixture-website',
        PA_CLIENT_SHORTCODE: 'fixture-retailer',
        PA_ACCESS_TOKEN: 'fixture-only-access-token',
        PA_ENABLE_COUPON_ISSUANCE: 'true',
        PA_COUPON_CONTRACT_VERIFIED: 'true',
        PA_COUPON_DISCOUNT_UNIT: 'major',
      });
      const now = () => Date.parse('2026-12-08T12:00:00Z');
      const productUrl = 'https://shop.example.test/products/fixture-sku';
      const operations = [];
      let couponRequests = 0;
      const provider = createLiveProvider(config, {
        now,
        fetchImpl: async (input, options) => {
          const url = new URL(input);
          if (url.origin === config.searchBaseUrl && url.pathname === '/v1.4/search') {
            operations.push('search');
            assert.equal(options.method, 'POST');
            assert.equal(options.headers.Authorization, 'Bearer fixture-only-access-token');
            assert.equal(JSON.parse(options.body).website_id, 'fixture-website');
            return json(envelope({
              result: [{
                sku_id: 'fixture-sku', title: 'Fixture product', link: productUrl,
                attributes: { org_price: 100, sale_price: 100 },
              }],
              total_results: 1,
            }));
          }
          if (url.origin === config.priceBeatBaseUrl && url.pathname === '/price-beat') {
            operations.push('offer');
            assert.equal(options.method, 'GET');
            assert.deepEqual(Object.fromEntries(url.searchParams), {
              retailer: 'fixture-retailer', url: productUrl,
            });
            return json(scenario.response);
          }
          if (url.origin === config.apiBaseUrl && url.pathname === '/3.0/config') {
            operations.push('identity');
            return json(envelope({
              customerId: 'fixture-customer',
              session: { id: 'fixture-session', duration: 1800000 },
            }));
          }
          if (url.origin === config.priceBeatBaseUrl && url.pathname === config.couponPath) {
            operations.push('coupon');
            couponRequests++;
            assert.deepEqual(operations, ['search', 'offer', 'identity', 'offer', 'coupon']);
            assert.equal(options.method, 'GET');
            assert.deepEqual(Object.fromEntries(url.searchParams), {
              d: (scenario.discountMinor / 100).toFixed(2),
              client: 'fixture-retailer', c: 'fixture-customer',
            });
            return json(envelope('FIXTURE-APPROVED-CODE'));
          }
          assert.fail(`Unexpected fixture request: ${url.origin}${url.pathname}`);
        },
      });
      const store = new Store(':memory:', { now });
      store.bindScope(config);
      child.after(() => store.close());
      const commerce = new Commerce(config, provider, store, { now });
      const session = store.session(null, config.sessionTtlMs);

      const { products } = await commerce.search(session, { query: 'fixture product' });
      assert.equal(products.length, 1);
      assert.equal(products[0].priceMinor, 10000);
      const { offer } = await commerce.offer(session, { productId: products[0].id });
      assert.equal(offer.discountMinor, scenario.discountMinor);
      assert.equal(offer.offerPriceMinor, scenario.response.discountedPrice * 100);
      assert.equal(offer.monitoredPriceMinor, scenario.response.bestPrice === null ? null : scenario.response.bestPrice * 100);

      if (scenario.discountMinor === 0) {
        assert.equal(offer.status, 'no_discount');
        assert.equal(offer.claimable, false);
        await assert.rejects(commerce.claim(session, { offerId: offer.id }), error => error.code === 'CLAIM_DISABLED');
        assert.equal(couponRequests, 0);
        assert.deepEqual(operations, ['search', 'offer']);
        return;
      }

      assert.equal(offer.status, 'eligible');
      assert.equal(offer.claimable, true);
      const first = await commerce.claim(session, { offerId: offer.id });
      const repeated = await commerce.claim(session, { offerId: offer.id });
      assert.equal(first.claim.status, 'issued');
      assert.equal(first.claim.code, 'FIXTURE-APPROVED-CODE');
      assert.equal(first.claim.discountMinor, scenario.discountMinor);
      assert.equal(first.claim.demo, false);
      assert.equal(repeated.claim.id, first.claim.id);
      assert.equal(couponRequests, 1);
      assert.deepEqual(operations, ['search', 'offer', 'identity', 'offer', 'coupon']);
    });
  }
});
