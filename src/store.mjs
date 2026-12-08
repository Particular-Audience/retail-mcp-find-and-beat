import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, chmodSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { AppError } from './errors.mjs';

const decode = row => row ? JSON.parse(row.data) : null;

export class Store {
  constructor(path, { now = Date.now } = {}) {
    this.now = now;
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path);
    if (path !== ':memory:') chmodSync(path, 0o600);
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA synchronous=FULL;
      PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, csrf TEXT NOT NULL, touched INTEGER NOT NULL, identity TEXT, identity_expires INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS products (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, data TEXT NOT NULL, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS offers (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, data TEXT NOT NULL, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS claims (id TEXT PRIMARY KEY, dedupe_key TEXT UNIQUE NOT NULL, session_id TEXT NOT NULL, customer_id TEXT NOT NULL, sku TEXT NOT NULL, offer_id TEXT NOT NULL, status TEXT NOT NULL, data TEXT NOT NULL, created INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS claims_customer_sku ON claims(customer_id, sku);
      CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, at INTEGER NOT NULL, type TEXT NOT NULL, label TEXT NOT NULL, status TEXT NOT NULL, duration_ms INTEGER);
      CREATE INDEX IF NOT EXISTS events_session_at ON events(session_id, at);
    `);
    // A previous process could have died after issuance but before recording the response.
    this.db.prepare("UPDATE claims SET status='unknown' WHERE status='pending'").run();
  }
  bindScope(config) {
    const scope = JSON.stringify([config.mode, config.currency, config.websiteId || '', config.clientShortcode || '', config.apiBaseUrl || '', config.searchBaseUrl || '', config.priceBeatBaseUrl || '', config.couponPath || '', config.couponDiscountUnit || '', [...config.productHosts].sort()]);
    const fingerprint = createHash('sha256').update(scope).digest('hex');
    const existing = this.db.prepare("SELECT value FROM metadata WHERE key='scope'").get();
    if (existing && existing.value !== fingerprint) throw new Error('This database belongs to a different retailer or integration mode. Set DB_PATH to a new database; preserve the previous claim ledger.');
    if (!existing) this.db.prepare("INSERT INTO metadata(key,value) VALUES('scope',?)").run(fingerprint);
  }
  close() { this.db.close(); }
  session(id, ttl, maxSessions = 5000) {
    const cutoff = this.now() - ttl;
    this.db.prepare('DELETE FROM sessions WHERE touched < ?').run(cutoff);
    this.db.prepare('DELETE FROM products WHERE created < ?').run(cutoff);
    this.db.prepare('DELETE FROM offers WHERE created < ?').run(cutoff);
    this.db.prepare('DELETE FROM events WHERE at < ?').run(cutoff);
    let row = id && this.db.prepare('SELECT * FROM sessions WHERE id=?').get(id);
    if (!row) {
      if (this.db.prepare('SELECT COUNT(*) AS count FROM sessions').get().count >= maxSessions) throw new AppError(503, 'BUSY', 'The app is busy. Please try again shortly.');
      row = { id: randomBytes(32).toString('hex'), csrf: randomBytes(32).toString('hex'), touched: this.now(), identity: null, identity_expires: 0 };
      this.db.prepare('INSERT INTO sessions(id,csrf,touched) VALUES(?,?,?)').run(row.id, row.csrf, row.touched);
    } else this.db.prepare('UPDATE sessions SET touched=? WHERE id=?').run(this.now(), id);
    return { id: row.id, csrf: row.csrf, identity: row.identity ? JSON.parse(row.identity) : null, identityExpires: row.identity_expires };
  }
  saveIdentity(session, identity) {
    const expiry = this.now() + Math.min(identity.durationMs, 1800000);
    this.db.prepare('UPDATE sessions SET identity=?,identity_expires=? WHERE id=?').run(JSON.stringify(identity), expiry, session.id);
    session.identity = identity; session.identityExpires = expiry;
  }
  putProduct(sessionId, product) {
    this.db.prepare('INSERT INTO products(id,session_id,data,created) VALUES(?,?,?,?)').run(product.id, sessionId, JSON.stringify(product), this.now());
  }
  product(sessionId, id) { return decode(this.db.prepare('SELECT data FROM products WHERE session_id=? AND id=?').get(sessionId, id)); }
  putOffer(sessionId, offer) { this.db.prepare('INSERT INTO offers(id,session_id,data,created) VALUES(?,?,?,?)').run(offer.id, sessionId, JSON.stringify(offer), this.now()); }
  offer(sessionId, id) { return decode(this.db.prepare('SELECT data FROM offers WHERE session_id=? AND id=?').get(sessionId, id)); }
  existingClaim(sessionId, offerId) {
    const row = this.db.prepare('SELECT * FROM claims WHERE session_id=? AND offer_id=?').get(sessionId, offerId);
    return row ? { ...decode(row), status: row.status } : null;
  }
  reserveClaim({ sessionId, customerId, sku, offer, maxPerDay, mode }) {
    const today = new Date(this.now()).toISOString().slice(0, 10);
    const dedupeKey = `${customerId}:${sku}:${today}`;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const unresolved = this.db.prepare("SELECT * FROM claims WHERE customer_id=? AND sku=? AND status IN ('pending','unknown') LIMIT 1").get(customerId, sku);
      if (unresolved) throw new AppError(409, 'CLAIM_UNCERTAIN', 'A previous claim is still unresolved. Do not request another code; ask the retailer to check it.');
      const previous = this.db.prepare('SELECT * FROM claims WHERE dedupe_key=?').get(dedupeKey);
      if (previous) {
        this.db.exec('COMMIT');
        return { existing: true, claim: { ...decode(previous), status: previous.status } };
      }
      const dayStart = Date.parse(`${today}T00:00:00.000Z`);
      const count = this.db.prepare('SELECT COUNT(*) AS count FROM claims WHERE created>=?').get(dayStart).count;
      if (count >= maxPerDay) throw new AppError(429, 'COUPON_LIMIT', 'The daily offer-claim limit has been reached. Please continue with the retailer.');
      const claim = { id: randomUUID(), offerId: offer.id, status: 'pending', code: null, discountMinor: offer.discountMinor, currency: offer.currency, productUrl: offer.productUrl, demo: mode === 'demo' };
      this.db.prepare('INSERT INTO claims(id,dedupe_key,session_id,customer_id,sku,offer_id,status,data,created) VALUES(?,?,?,?,?,?,?,?,?)').run(claim.id, dedupeKey, sessionId, customerId, sku, offer.id, 'pending', JSON.stringify(claim), this.now());
      this.db.exec('COMMIT');
      return { existing: false, claim };
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  finishClaim(claim, status, code = null) {
    const result = { ...claim, status, code };
    this.db.prepare('UPDATE claims SET status=?,data=? WHERE id=?').run(status, JSON.stringify(result), claim.id);
    return result;
  }
  event(sessionId, type, label, status = 'ok', durationMs = null) {
    this.db.prepare('INSERT INTO events(id,session_id,at,type,label,status,duration_ms) VALUES(?,?,?,?,?,?,?)').run(randomUUID(), sessionId, this.now(), type, label, status, durationMs);
  }
  activity(sessionId, currency, mode) {
    const events = this.db.prepare('SELECT * FROM events WHERE session_id=? ORDER BY at DESC LIMIT 40').all(sessionId).map(e => ({ id: e.id, at: new Date(e.at).toISOString(), type: e.type, label: e.label, status: e.status, ...(e.duration_ms !== null ? { durationMs: e.duration_ms } : {}) }));
    const counts = this.db.prepare("SELECT type,COUNT(*) AS count FROM events WHERE session_id=? AND status='ok' GROUP BY type").all(sessionId);
    const count = type => counts.find(row => row.type === type)?.count || 0;
    const issued = this.db.prepare("SELECT data FROM claims WHERE session_id=? AND status='issued'").all(sessionId).map(decode);
    return { mode, metrics: { searches: count('search'), offerChecks: count('offer'), couponsIssued: issued.length, quotedSavingsMinor: issued.reduce((sum, c) => sum + c.discountMinor, 0), currency }, events };
  }
}
