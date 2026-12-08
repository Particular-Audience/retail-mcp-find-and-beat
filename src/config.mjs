import { resolve } from 'node:path';

function integer(value, fallback, min, max, label) {
  const parsed = value === undefined || value === '' ? fallback : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) throw new Error(`Invalid ${label}.`);
  return parsed;
}

function httpsUrl(value, name, { originOnly = false } = {}) {
  let url;
  try { url = new URL(value); } catch { throw new Error(`${name} must be an HTTPS URL.`); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || (originOnly && url.pathname !== '/')) {
    throw new Error(`${name} must be a clean HTTPS ${originOnly ? 'origin' : 'URL'}.`);
  }
  return originOnly ? url.origin : url.href;
}

export function loadConfig(env = process.env) {
  const mode = env.APP_MODE || 'demo';
  if (!['demo', 'live'].includes(mode)) throw new Error('APP_MODE must be demo or live.');
  const currency = (env.RETAILER_CURRENCY || 'GBP').toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error('RETAILER_CURRENCY must be a three-letter currency code.');
  const currencyDigits = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits;
  const port = integer(env.PORT, 3000, 0, 65535, 'PORT');
  const appOrigin = env.APP_ORIGIN || `http://localhost:${port}`;
  const appUrl = new URL(appOrigin);
  if (!['http:', 'https:'].includes(appUrl.protocol) || appUrl.username || appUrl.password || appUrl.pathname !== '/' || appUrl.search || appUrl.hash) throw new Error('APP_ORIGIN must be an HTTP(S) origin.');
  if (appUrl.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(appUrl.hostname)) throw new Error('Use HTTPS for a deployed APP_ORIGIN.');
  const config = {
    mode, currency, currencyDigits, port,
    host: env.HOST || '127.0.0.1',
    appOrigin: appUrl.origin,
    secureCookies: appUrl.protocol === 'https:',
    retailerName: (env.RETAILER_NAME || (mode === 'demo' ? 'The Good Store' : 'Your retailer')).slice(0, 100),
    dbPath: env.DB_PATH === ':memory:' ? ':memory:' : resolve(env.DB_PATH || `data/find-and-beat-${mode}.sqlite`),
    couponIssuanceEnabled: mode === 'demo' || env.PA_ENABLE_COUPON_ISSUANCE === 'true',
    maxDiscountMinor: integer(env.MAX_DISCOUNT_MINOR, 5000, 1, 100000000, 'MAX_DISCOUNT_MINOR'),
    maxCouponsPerDay: integer(env.MAX_COUPONS_PER_DAY, 50, 1, 10000, 'MAX_COUPONS_PER_DAY'),
    maxResults: integer(env.MAX_SEARCH_RESULTS, 12, 1, 30, 'MAX_SEARCH_RESULTS'),
    requestTimeoutMs: integer(env.UPSTREAM_TIMEOUT_MS, 8000, 100, 30000, 'UPSTREAM_TIMEOUT_MS'),
    quoteTtlMs: integer(env.OFFER_RECHECK_SECONDS, 120, 10, 600, 'OFFER_RECHECK_SECONDS') * 1000,
    sessionTtlMs: 24 * 60 * 60 * 1000,
    maxSessions: 5000,
    productHosts: mode === 'demo' ? ['shop.example.invalid'] : (env.RETAILER_PRODUCT_HOSTS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
    priceBeatBearerToken: env.PA_PRICE_BEAT_BEARER_TOKEN || '',
    couponPath: env.PA_COUPON_PATH || '/b2b/coupon',
    couponDiscountUnit: env.PA_COUPON_DISCOUNT_UNIT || '',
    personalisationEnabled: env.PA_PERSONALISATION_ENABLED === 'true'
  };
  if (mode === 'live') {
    config.searchBaseUrl = httpsUrl(env.PA_SEARCH_BASE_URL, 'PA_SEARCH_BASE_URL', { originOnly: true });
    config.apiBaseUrl = httpsUrl(env.PA_API_BASE_URL, 'PA_API_BASE_URL', { originOnly: true });
    config.priceBeatBaseUrl = httpsUrl(env.PA_PRICE_BEAT_BASE_URL, 'PA_PRICE_BEAT_BASE_URL', { originOnly: true });
    config.websiteId = env.PA_WEBSITE_ID || '';
    config.clientShortcode = env.PA_CLIENT_SHORTCODE || '';
    config.accessToken = env.PA_ACCESS_TOKEN || '';
    config.clientId = env.PA_CLIENT_ID || '';
    config.clientSecret = env.PA_CLIENT_SECRET || '';
    if (!config.websiteId || !config.clientShortcode || !config.productHosts.length) throw new Error('Live mode needs PA_WEBSITE_ID, PA_CLIENT_SHORTCODE and RETAILER_PRODUCT_HOSTS.');
    if (config.productHosts.some(host => !/^[a-z0-9.-]+$/.test(host) || !host.includes('.') || host.startsWith('.') || host.endsWith('.'))) throw new Error('RETAILER_PRODUCT_HOSTS must contain exact hostnames, without wildcards or ports.');
    if (!config.accessToken) {
      config.authTokenUrl = httpsUrl(env.PA_AUTH_TOKEN_URL, 'PA_AUTH_TOKEN_URL');
      if (!config.clientId || !config.clientSecret) throw new Error('Live mode needs PA_ACCESS_TOKEN or PA_CLIENT_ID and PA_CLIENT_SECRET.');
    }
    if (!/^\/[a-zA-Z0-9/_-]+$/.test(config.couponPath) || config.couponPath.startsWith('//') || config.couponPath.includes('..')) throw new Error('Invalid PA_COUPON_PATH.');
    if (config.couponIssuanceEnabled && (env.PA_COUPON_CONTRACT_VERIFIED !== 'true' || !['major', 'minor'].includes(config.couponDiscountUnit))) {
      throw new Error('Before enabling live coupons, verify retailer redemption constraints and set PA_COUPON_CONTRACT_VERIFIED=true and PA_COUPON_DISCOUNT_UNIT.');
    }
  }
  return config;
}
