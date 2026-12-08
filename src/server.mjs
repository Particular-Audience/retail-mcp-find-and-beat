import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve, extname } from 'node:path';
import { timingSafeEqual, randomUUID } from 'node:crypto';
import { loadConfig } from './config.mjs';
import { AppError, publicError } from './errors.mjs';
import { Store } from './store.mjs';
import { Commerce } from './commerce.mjs';
import { createDemoProvider } from './demo-provider.mjs';
import { createLiveProvider } from './pa-provider.mjs';

const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' https:; connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'",
  'Cache-Control': 'no-store'
};

const same = (a, b) => typeof a === 'string' && typeof b === 'string' && Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));

async function jsonBody(req) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) throw new AppError(415, 'JSON_REQUIRED', 'Send JSON to this endpoint.');
  let size = 0; const chunks = [];
  for await (const chunk of req) { size += chunk.length; if (size > 4096) throw new AppError(413, 'BODY_TOO_LARGE', 'The request is too large.'); chunks.push(chunk); }
  try { const value = JSON.parse(Buffer.concat(chunks).toString('utf8')); if (!value || Array.isArray(value) || typeof value !== 'object') throw new Error(); return value; } catch { throw new AppError(400, 'INVALID_JSON', 'Send a valid JSON object.'); }
}

export function createApp(config = loadConfig(), { provider, store, now = Date.now } = {}) {
  store ||= new Store(config.dbPath, { now });
  store.bindScope(config);
  provider ||= config.mode === 'demo' ? createDemoProvider(config) : createLiveProvider(config);
  const commerce = new Commerce(config, provider, store, { now });
  const limits = new Map();
  let active = 0;
  let nextCleanup = now() + 60000;
  function limit(key, maximum) {
    if (now() >= nextCleanup) { for (const [key, entry] of limits) if (entry.reset <= now()) limits.delete(key); nextCleanup = now() + 60000; }
    let entry = limits.get(key);
    if (!entry || entry.reset <= now()) { entry = { count: 0, reset: now() + 60000 }; limits.set(key, entry); }
    if (++entry.count > maximum) throw new AppError(429, 'RATE_LIMIT', 'Too many requests. Please wait a minute.');
  }
  const server = createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
    const requestId = randomUUID();
    let session;
    function json(status, body) { res.writeHead(status, { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'X-Request-ID': requestId }); res.end(JSON.stringify(body)); }
    let acquired = false;
    try {
      const expectedHost = new URL(config.appOrigin).host;
      if (req.headers.host !== expectedHost) throw new AppError(403, 'HOST_REJECTED', 'Unexpected request host.');
      const url = new URL(req.url, config.appOrigin);
      if (url.pathname === '/healthz' && req.method === 'GET') return json(200, { status: 'ok', mode: config.mode });
      if (url.pathname.startsWith('/api/')) {
        if (req.headers['sec-fetch-site'] === 'cross-site' || (req.headers.origin && req.headers.origin !== config.appOrigin)) throw new AppError(403, 'ORIGIN_REJECTED', 'Use the app from its configured website.');
        limit(`ip:${req.socket.remoteAddress}`, 120);
        if (active >= 20) throw new AppError(503, 'BUSY', 'The app is busy. Please try again shortly.');
        active++; acquired = true;
        const cookie = (req.headers.cookie || '').split(';').map(part => part.trim()).find(part => part.startsWith('fb_session='))?.slice(11);
        session = store.session(/^[a-f0-9]{64}$/.test(cookie || '') ? cookie : null, config.sessionTtlMs, config.maxSessions);
        res.setHeader('Set-Cookie', `fb_session=${session.id}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${config.sessionTtlMs / 1000}${config.secureCookies ? '; Secure' : ''}`);
        if (req.method === 'GET' && url.pathname === '/api/config') return json(200, { mode: config.mode, retailerName: config.retailerName, currency: config.currency, csrfToken: session.csrf, couponIssuanceEnabled: config.couponIssuanceEnabled });
        if (req.method === 'GET' && url.pathname === '/api/activity') return json(200, store.activity(session.id, config.currency, config.mode));
        if (req.method !== 'POST') throw new AppError(405, 'METHOD_NOT_ALLOWED', 'Use the documented HTTP method.');
        if (!same(req.headers['x-csrf-token'], session.csrf)) throw new AppError(403, 'SESSION_CHANGED', 'Refresh the page to renew your shopping session.');
        limit(`session:${session.id}`, 45);
        const body = await jsonBody(req);
        if (url.pathname === '/api/search') return json(200, await commerce.search(session, body));
        if (url.pathname === '/api/offers') return json(200, await commerce.offer(session, body));
        if (url.pathname === '/api/claims') { limit(`claim:${session.id}`, 10); return json(200, await commerce.claim(session, body)); }
        throw new AppError(404, 'NOT_FOUND', 'This endpoint does not exist.');
      }
      if (!['GET', 'HEAD'].includes(req.method)) throw new AppError(405, 'METHOD_NOT_ALLOWED', 'Use GET for app assets.');
      let pathname;
      try { pathname = decodeURIComponent(url.pathname); } catch { throw new AppError(400, 'BAD_PATH', 'Invalid path.'); }
      if (pathname === '/') pathname = '/index.html';
      if (!/^\/[a-zA-Z0-9_./-]+$/.test(pathname) || pathname.includes('..') || pathname.split('/').some(part => part.startsWith('.'))) throw new AppError(404, 'NOT_FOUND', 'This page does not exist.');
      const path = resolve(PUBLIC_DIR, `.${pathname}`);
      if (!path.startsWith(PUBLIC_DIR) || !TYPES[extname(path)]) throw new AppError(404, 'NOT_FOUND', 'This page does not exist.');
      let data;
      try { data = await readFile(path); } catch { throw new AppError(404, 'NOT_FOUND', 'This page does not exist.'); }
      res.writeHead(200, { ...HEADERS, 'Content-Type': TYPES[extname(path)], 'Content-Length': data.byteLength });
      res.end(req.method === 'HEAD' ? undefined : data);
    } catch (error) {
      const safe = publicError(error);
      if (session && safe.status >= 500) {
        try { store.event(session.id, 'error', 'An operation needs attention', 'error'); } catch { /* Error reporting must not replace the original error. */ }
      }
      // Do not log request bodies, URLs, customer identifiers, credentials or coupons.
      if (safe.status === 500) console.error(JSON.stringify({ requestId, code: safe.error.code }));
      if (!res.headersSent) json(safe.status, { ...safe, status: undefined, requestId });
      else res.end();
    } finally { if (acquired) active--; }
  });
  return { server, store, commerce, close: () => new Promise((resolveClose, reject) => server.close(error => { store.close(); error ? reject(error) : resolveClose(); })) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const config = loadConfig();
  const app = createApp(config);
  app.server.listen(config.port, config.host, () => console.log(`Retail Offers is running at ${config.appOrigin} (${config.mode} mode).`));
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => { app.close().then(() => process.exit(0)); });
}
