import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiveProvider } from '../src/pa-provider.mjs';
import { AppError } from '../src/errors.mjs';

const base = {
  authTokenUrl: 'https://auth.example.test/custom/connect/token',
  searchBaseUrl: 'https://search.example.test',
  apiBaseUrl: 'https://api.example.test',
  priceBeatBaseUrl: 'https://offers.example.test',
  websiteId: 'website-123',
  clientShortcode: 'shop-test',
  clientId: 'oauth-456',
  clientSecret: 'test-only-client-secret',
  accessToken: 'test-only-bearer',
  couponPath: '/b2b/coupon',
  couponDiscountUnit: 'major',
  currency: 'GBP',
  currencyDigits: 2,
  maxResults: 12,
  requestTimeoutMs: 1000,
};
const json = data => new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } });
const envelope = payload => ({ type: 1, code: 0, payload });
const product = (overrides = {}) => ({
  sku_id: 'sku-1', title: 'Camera', link: 'https://shop.example.test/p/camera',
  image_link: 'https://images.example.test/camera.jpg', availability: -1,
  attributes: { org_price: 100, sale_price: 89.99, brand: 'Sample' }, ...overrides,
});
const invalid = error => error instanceof AppError && error.status === 502
  && error.code === 'UPSTREAM_INVALID_RESPONSE';

test('ATS uses documented authenticated payload and normalises prices without inventing stock', async () => {
  let request;
  const provider = createLiveProvider(base, { fetchImpl: async (url, options) => {
    request = { url, options };
    return json(envelope({ result: [product()], total_results: 27 }));
  } });
  const result = await provider.search({ query: 'camera & lens', customerId: 'customer-1' });
  assert.equal(request.url, 'https://search.example.test/v1.4/search');
  assert.equal(request.options.method, 'POST');
  assert.equal(request.options.headers.Authorization, 'Bearer test-only-bearer');
  assert.equal(request.options.redirect, 'error');
  assert.equal(request.options.cache, 'no-store');
  assert.deepEqual(JSON.parse(request.options.body), {
    website_id: 'website-123', client: 'shop-test', q: 'camera & lens', start: 0,
    size: 12, scope: {}, customer_id: 'customer-1',
  });
  assert.equal(result.total, 27);
  assert.deepEqual(result.items[0], {
    sku: 'sku-1', title: 'Camera', brand: 'Sample', priceMinor: 8999, currency: 'GBP',
    url: 'https://shop.example.test/p/camera', imageUrl: 'https://images.example.test/camera.jpg',
    availability: 'unknown',
  });
});

test('ATS supports the public MCP plural variant, caps output and retains unknown prices', async () => {
  const provider = createLiveProvider({ ...base, maxResults: 1 }, { fetchImpl: async (_url, options) => {
    assert.equal(JSON.parse(options.body).customer_id, undefined);
    return json(envelope({ results: [product({ attributes: {}, image_link: 'javascript:alert(1)' }), product()], total_results: 2 }));
  } });
  const result = await provider.search({ query: 'camera' });
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].priceMinor, null);
  assert.equal(result.items[0].imageUrl, null);
});

test('OAuth uses the full configured URL, is single-flight, and refreshes before expiry', async () => {
  let clock = 10_000;
  let authentications = 0;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const provider = createLiveProvider({ ...base, accessToken: undefined }, {
    now: () => clock,
    fetchImpl: async (url, options) => {
      if (url === base.authTokenUrl) {
        authentications++;
        assert.deepEqual(Object.fromEntries(new URLSearchParams(options.body)), {
          client_id: base.clientId, client_secret: base.clientSecret, grant_type: 'client_credentials',
        });
        assert.equal(options.headers['Content-Type'], 'application/x-www-form-urlencoded');
        await gate;
        return json({ access_token: 'cached-token', token_type: 'Bearer', expires_in: 120 });
      }
      assert.equal(options.headers.Authorization, 'Bearer cached-token');
      if (new URL(url).pathname === '/3.0/config') {
        return json(envelope({ customerId: 'customer-1', session: { id: 'session-1', duration: 1800000 } }));
      }
      return json(envelope({ result: [], total_results: 0 }));
    },
  });
  const calls = [provider.search({ query: 'one' }), provider.search({ query: 'two' }), provider.createIdentity()];
  assert.equal(authentications, 1);
  release();
  await Promise.all(calls);
  await provider.search({ query: 'three' });
  assert.equal(authentications, 1);
  clock += 109_000; // 120 seconds less a 12-second refresh buffer.
  await provider.search({ query: 'four' });
  assert.equal(authentications, 2);
});

test('identity renewal preserves the trusted customer and rejects an unexpected identity', async () => {
  let wrongCustomer = false;
  const provider = createLiveProvider(base, { fetchImpl: async url => {
    assert.equal(url, 'https://api.example.test/3.0/config?customerId=customer-1');
    return json(envelope({ customerId: wrongCustomer ? 'customer-2' : 'customer-1', session: { id: 'session-2', duration: 1800000 } }));
  } });
  assert.deepEqual(await provider.createIdentity({ customerId: 'customer-1' }), {
    customerId: 'customer-1', sessionId: 'session-2', durationMs: 1800000,
  });
  wrongCustomer = true;
  await assert.rejects(provider.createIdentity({ customerId: 'customer-1' }), invalid);
});

test('Price Beat encodes product URLs and never forwards the ATS bearer', async () => {
  const productUrl = 'https://shop.example.test/p/camera?variant=red&size=large#details';
  const provider = createLiveProvider(base, { fetchImpl: async (input, options) => {
    const url = new URL(input);
    assert.equal(url.origin, base.priceBeatBaseUrl);
    assert.equal(url.pathname, '/price-beat');
    assert.equal(url.searchParams.get('retailer'), base.clientShortcode);
    assert.equal(url.searchParams.get('url'), productUrl);
    assert.equal(options.headers.Authorization, undefined);
    return json({ price: 100, bestPrice: 95.5, discountedPrice: 94.99 });
  } });
  assert.deepEqual(await provider.getOffer({ productUrl }), {
    priceMinor: 10000, monitoredPriceMinor: 9550, discountedPriceMinor: 9499,
  });
});

test('missing competitor or discount data remains unknown, while malformed money fails closed', async () => {
  let response = { price: 100 };
  const provider = createLiveProvider(base, { fetchImpl: async () => json(response) });
  const args = { productUrl: 'https://shop.example.test/p/camera' };
  assert.deepEqual(await provider.getOffer(args), { priceMinor: 10000, monitoredPriceMinor: null, discountedPriceMinor: null });
  for (const bad of [-1, 'Infinity', '9.99oops', {}, null]) {
    response = { price: bad };
    await assert.rejects(provider.getOffer(args), invalid);
  }
});

test('currency conversion rounds decimal amounts without binary half-cent errors', async () => {
  for (const [currency, currencyDigits, value, expected] of [
    ['GBP', 2, 10.075, 1008], ['GBP', 2, 1.005, 101],
    ['JPY', 0, 10.5, 11], ['KWD', 3, 1.2345, 1235],
  ]) {
    const provider = createLiveProvider({ ...base, currency, currencyDigits }, {
      fetchImpl: async () => json({ price: value }),
    });
    assert.equal((await provider.getOffer({ productUrl: 'https://shop.example.test/p/camera' })).priceMinor, expected);
  }
});

test('coupon issuance uses configured units and only its explicitly configured bearer', async () => {
  for (const [unit, expected] of [['major', '12.34'], ['minor', '1234']]) {
    const provider = createLiveProvider({ ...base, couponDiscountUnit: unit, priceBeatBearerToken: 'offer-only-token' }, {
      fetchImpl: async (input, options) => {
        const url = new URL(input);
        assert.equal(url.pathname, '/b2b/coupon');
        assert.deepEqual(Object.fromEntries(url.searchParams), { d: expected, client: base.clientShortcode, c: 'customer-1' });
        assert.equal(options.method, 'GET');
        assert.equal(options.headers.Authorization, 'Bearer offer-only-token');
        assert.equal(options.redirect, 'error');
        return json(envelope('TEST-COUPON'));
      },
    });
    assert.deepEqual(await provider.issueCoupon({ discountMinor: 1234, customerId: 'customer-1' }), { code: 'TEST-COUPON' });
  }
});

test('coupon request never retries HTTP failures and hides the upstream message', async () => {
  let calls = 0;
  const provider = createLiveProvider(base, { fetchImpl: async () => {
    calls++;
    return new Response('private tenant stack trace SECRET', { status: 503 });
  } });
  await assert.rejects(provider.issueCoupon({ discountMinor: 100, customerId: 'customer-1' }), error => {
    assert.equal(error.status, 502);
    assert.doesNotMatch(error.message, /SECRET|tenant|stack/);
    return true;
  });
  assert.equal(calls, 1);
});

test('coupon issuance refuses unverified units before making a request', async () => {
  let calls = 0;
  const provider = createLiveProvider({ ...base, couponDiscountUnit: undefined }, { fetchImpl: async () => { calls++; } });
  await assert.rejects(provider.issueCoupon({ discountMinor: 100, customerId: 'customer-1' }), error => error.status === 503);
  assert.equal(calls, 0);
});

test('HTTP 200 logical errors fail across search, identity and coupon contracts', async () => {
  const provider = createLiveProvider(base, { fetchImpl: async () => json({ type: -1, code: 5, message: 'private' }) });
  await assert.rejects(provider.search({ query: 'camera' }), invalid);
  await assert.rejects(provider.createIdentity(), invalid);
  await assert.rejects(provider.issueCoupon({ discountMinor: 100, customerId: 'customer-1' }), invalid);
});

test('deadline applies even when an injected transport does not honour abort', async () => {
  let signal;
  let calls = 0;
  const provider = createLiveProvider({ ...base, requestTimeoutMs: 15 }, { fetchImpl: async (_url, options) => {
    signal = options.signal;
    calls++;
    return new Promise(() => {});
  } });
  await assert.rejects(provider.issueCoupon({ discountMinor: 100, customerId: 'customer-1' }), error => error.status === 504);
  assert.equal(signal.aborted, true);
  assert.equal(calls, 1);
});

test('oversized streamed upstream responses are rejected without reflecting their body', async () => {
  const provider = createLiveProvider(base, { fetchImpl: async () => new Response('x'.repeat(1024 * 1024 + 1)) });
  await assert.rejects(provider.getOffer({ productUrl: 'https://shop.example.test/p/camera' }), invalid);
});

test('network and redirect failures never leak transport details', async () => {
  const provider = createLiveProvider(base, { fetchImpl: async (_url, options) => {
    assert.equal(options.redirect, 'error');
    throw new TypeError('redirect to https://private.example.test/?token=SECRET');
  } });
  await assert.rejects(provider.search({ query: 'camera' }), error => {
    assert.equal(error.code, 'UPSTREAM_UNAVAILABLE');
    assert.doesNotMatch(error.message, /SECRET|private/);
    return true;
  });
});
