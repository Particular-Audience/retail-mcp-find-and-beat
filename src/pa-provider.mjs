import { AppError } from './errors.mjs';

// Public contracts reviewed 2026-12-08:
// https://docs.particularaudience.com/Search/search_query
// https://docs.particularaudience.com/authentication
// https://docs.particularaudience.com/config
// https://docs.particularaudience.com/Price%20Beat/API/price-beat
// https://docs.particularaudience.com/Price%20Beat/API/coupon
// Quote prices and coupon d units must be verified against the retailer contract.

const MAX_RESPONSE_BYTES = 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;

const invalidResponse = () => new AppError(
  502, 'UPSTREAM_INVALID_RESPONSE', 'The retail service returned data we could not verify.',
);
const configError = () => new AppError(
  503, 'PA_CONFIGURATION_ERROR', 'The retailer connection is not fully configured.',
);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function boundedString(value, maximum = 512) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maximum
    && !/[\u0000-\u001f\u007f]/.test(value);
}

function httpsUrl(value, errorFactory = invalidResponse) {
  try {
    if (!boundedString(value, 8192)) throw new Error('invalid URL');
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error('invalid URL');
    return parsed;
  } catch {
    throw errorFactory();
  }
}

function successPayload(data) {
  if (!isObject(data) || data.type !== 1 || data.code !== 0) throw invalidResponse();
  return data.payload;
}

function moneyToMinor(value, digits, required = false) {
  if (value === undefined || value === null) {
    if (required) throw invalidResponse();
    return null;
  }
  if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value))) {
    throw invalidResponse();
  }
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) throw invalidResponse();
  // Round the number's decimal representation, avoiding 10.075 * 100 rounding
  // down through binary floating-point error. The string is bounded by Number.
  const [coefficient, exponentText = '0'] = String(amount).split('e');
  const [whole, fraction = ''] = coefficient.split('.');
  const magnitude = BigInt(whole + fraction);
  const shift = digits + Number(exponentText) - fraction.length;
  let minor;
  if (shift >= 0) {
    minor = magnitude * (10n ** BigInt(shift));
  } else {
    const divisor = 10n ** BigInt(-shift);
    minor = magnitude / divisor + (magnitude % divisor * 2n >= divisor ? 1n : 0n);
  }
  if (minor > BigInt(Number.MAX_SAFE_INTEGER)) throw invalidResponse();
  return Number(minor);
}

async function readBoundedJson(response) {
  const length = response.headers?.get('content-length');
  if (length !== null && length !== undefined && Number(length) > MAX_RESPONSE_BYTES) {
    await response.body?.cancel().catch(() => {});
    throw invalidResponse();
  }
  if (!response.body || typeof response.body.getReader !== 'function') throw invalidResponse();
  const reader = response.body.getReader();
  const chunks = [];
  let lengthRead = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      lengthRead += value.byteLength;
      if (lengthRead > MAX_RESPONSE_BYTES) {
        await reader.cancel().catch(() => {});
        throw invalidResponse();
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(lengthRead);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw invalidResponse();
  } finally {
    reader.releaseLock();
  }
}

/**
 * Retailer-owned adapter. Call only from server-side code with trusted config.
 * Products/customer identities must come from server-held search/session state.
 * No operations retry automatically, including the effectful GET coupon call.
 */
export function createLiveProvider(config, { fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  const digits = config.currencyDigits;
  if (![0, 2, 3].includes(digits) || !/^[A-Z]{3}$/.test(config.currency ?? '')) throw configError();
  if (!Number.isInteger(config.maxResults) || config.maxResults < 1 || config.maxResults > 100) throw configError();
  if (!Number.isFinite(config.requestTimeoutMs) || config.requestTimeoutMs <= 0) throw configError();
  const searchOrigin = httpsUrl(config.searchBaseUrl, configError);
  const apiOrigin = httpsUrl(config.apiBaseUrl, configError);
  const priceBeatOrigin = httpsUrl(config.priceBeatBaseUrl, configError);
  if (!boundedString(config.websiteId, 128) || !boundedString(config.clientShortcode, 128)) throw configError();
  if (config.accessToken && !boundedString(config.accessToken, 16384)) throw configError();
  if (config.priceBeatBearerToken && !boundedString(config.priceBeatBearerToken, 16384)) throw configError();
  const authUrl = config.accessToken ? null : httpsUrl(config.authTokenUrl, configError);
  if (!config.accessToken && (!boundedString(config.clientId, 512) || !boundedString(config.clientSecret, 4096))) {
    throw configError();
  }

  let cachedToken;
  let tokenPromise;

  async function requestJson(url, options = {}) {
    const controller = new AbortController();
    let timer;
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new AppError(504, 'UPSTREAM_TIMEOUT', 'The retail service took too long to respond.'));
      }, config.requestTimeoutMs);
    });
    try {
      return await Promise.race([
        (async () => {
          const response = await fetchImpl(url.toString(), {
            ...options,
            headers: { Accept: 'application/json', ...options.headers },
            redirect: 'error',
            cache: 'no-store',
            signal: controller.signal,
          });
          if (!response.ok) {
            await response.body?.cancel().catch(() => {});
            throw new AppError(502, 'UPSTREAM_UNAVAILABLE', 'The retail service could not complete this request.');
          }
          return readBoundedJson(response);
        })(),
        deadline,
      ]);
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (controller.signal.aborted) {
        throw new AppError(504, 'UPSTREAM_TIMEOUT', 'The retail service took too long to respond.');
      }
      throw new AppError(502, 'UPSTREAM_UNAVAILABLE', 'The retail service could not complete this request.');
    } finally {
      clearTimeout(timer);
    }
  }

  async function getToken() {
    if (config.accessToken) return config.accessToken;
    if (cachedToken && now() < cachedToken.expiresAt) return cachedToken.value;
    if (!tokenPromise) {
      tokenPromise = (async () => {
        const result = await requestJson(authUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: config.clientId,
            client_secret: config.clientSecret,
            grant_type: 'client_credentials',
          }).toString(),
        });
        if (!isObject(result) || !boundedString(result.access_token, 16384)
          || typeof result.token_type !== 'string' || result.token_type.toLowerCase() !== 'bearer'
          || !Number.isFinite(result.expires_in) || result.expires_in <= 0) throw invalidResponse();
        const duration = result.expires_in * 1000;
        if (!Number.isFinite(duration)) throw invalidResponse();
        const buffer = Math.min(60_000, duration / 10);
        cachedToken = {
          value: result.access_token,
          expiresAt: now() + Math.min(DAY_MS, duration - buffer),
        };
        return cachedToken.value;
      })().finally(() => { tokenPromise = undefined; });
    }
    return tokenPromise;
  }

  function priceBeatHeaders() {
    return config.priceBeatBearerToken ? { Authorization: `Bearer ${config.priceBeatBearerToken}` } : {};
  }

  function validateIdentity(value) {
    if (!boundedString(value, 128) || !/^[A-Za-z0-9_-]+$/.test(value)) throw invalidResponse();
    return value;
  }

  return {
    async search({ query, customerId }) {
      if (!boundedString(query, 1000)) throw new AppError(400, 'INVALID_INPUT', 'Enter a valid product search.');
      const body = {
        website_id: config.websiteId,
        client: config.clientShortcode,
        q: query,
        start: 0,
        size: config.maxResults,
        scope: {},
      };
      if (customerId !== undefined) body.customer_id = validateIdentity(customerId);
      const payload = successPayload(await requestJson(new URL('/v1.4/search', searchOrigin), {
        method: 'POST',
        headers: { Authorization: `Bearer ${await getToken()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }));
      if (!isObject(payload)) throw invalidResponse();
      // Current docs use singular result. Older public MCP source used results.
      const rows = payload.result === undefined ? payload.results : payload.result;
      if (!Array.isArray(rows)) throw invalidResponse();
      const total = payload.total_results === undefined ? rows.length : payload.total_results;
      if (!Number.isSafeInteger(total) || total < rows.length) throw invalidResponse();
      const items = rows.slice(0, config.maxResults).map(row => {
        if (!isObject(row) || !boundedString(row.sku_id, 256) || !boundedString(row.title, 2000)) {
          throw invalidResponse();
        }
        const attributes = isObject(row.attributes) ? row.attributes : {};
        const price = attributes.sale_price ?? attributes.price ?? row.price ?? attributes.org_price;
        let imageUrl = null;
        if (row.image_link) {
          try { imageUrl = httpsUrl(row.image_link).href; } catch { /* An invalid image never becomes executable markup. */ }
        }
        return {
          sku: row.sku_id,
          title: row.title,
          brand: boundedString(attributes.brand, 240) ? attributes.brand : '',
          priceMinor: moneyToMinor(price, digits),
          currency: config.currency,
          url: httpsUrl(row.link).href,
          imageUrl,
          availability: 'unknown',
        };
      });
      return { items, total };
    },

    async createIdentity({ customerId } = {}) {
      const url = new URL('/3.0/config', apiOrigin);
      if (customerId !== undefined) url.searchParams.set('customerId', validateIdentity(customerId));
      const payload = successPayload(await requestJson(url, {
        method: 'GET',
        headers: { Authorization: `Bearer ${await getToken()}` },
      }));
      if (!isObject(payload) || !isObject(payload.session)
        || !Number.isSafeInteger(payload.session.duration) || payload.session.duration <= 0) throw invalidResponse();
      const returnedCustomerId = validateIdentity(payload.customerId);
      if (customerId !== undefined && returnedCustomerId !== customerId) throw invalidResponse();
      return {
        customerId: returnedCustomerId,
        sessionId: validateIdentity(payload.session.id),
        durationMs: payload.session.duration,
      };
    },

    async getOffer({ productUrl }) {
      const url = new URL('/price-beat', priceBeatOrigin);
      url.searchParams.set('retailer', config.clientShortcode);
      url.searchParams.set('url', httpsUrl(productUrl).href);
      const data = await requestJson(url, { method: 'GET', headers: priceBeatHeaders() });
      if (!isObject(data)) throw invalidResponse();
      if (data.type !== undefined || data.code !== undefined) successPayload(data);
      return {
        priceMinor: moneyToMinor(data.price, digits, true),
        monitoredPriceMinor: moneyToMinor(data.bestPrice, digits),
        discountedPriceMinor: moneyToMinor(data.discountedPrice, digits),
      };
    },

    async issueCoupon({ discountMinor, customerId }) {
      if (!Number.isSafeInteger(discountMinor) || discountMinor <= 0) {
        throw new AppError(400, 'INVALID_INPUT', 'The requested discount is not valid.');
      }
      if (!['major', 'minor'].includes(config.couponDiscountUnit)
        || typeof config.couponPath !== 'string' || !/^\/[A-Za-z0-9/_.-]+$/.test(config.couponPath)
        || config.couponPath.startsWith('//') || config.couponPath.split('/').includes('..')) throw configError();
      const url = new URL(config.couponPath, priceBeatOrigin);
      const amount = config.couponDiscountUnit === 'minor'
        ? String(discountMinor)
        : (discountMinor / (10 ** digits)).toFixed(digits);
      url.searchParams.set('d', amount);
      url.searchParams.set('client', config.clientShortcode);
      url.searchParams.set('c', validateIdentity(customerId));
      // This GET allocates/retrieves a coupon. Never automatically retry it.
      const code = successPayload(await requestJson(url, { method: 'GET', headers: priceBeatHeaders() }));
      if (!boundedString(code, 512)) throw invalidResponse();
      return { code };
    },
  };
}
