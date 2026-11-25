/**
 * The Safe provider's store (providers/safe.md): one small key-value store
 * per dapp key, encrypted under the safe key, which leaves memory whenever
 * the identity vault locks. Values are JSON text or bytes and are opaque:
 * JSON is parsed only to check that it is JSON.
 *
 * Disk layout under `<userData>/dapp-safe/<storeId>/` (identity-store.js):
 *   <realm>/<sha256(key)>/index.enc       the keys, kinds, sizes and etags
 *   <realm>/<sha256(key)>/<random>.bin    one value each
 *   held/<heldId>/…                       a safe a signing-key change left (§8.7)
 *   counters.json                         figures per dapp key, never key names
 *
 * A dapp's safe is a directory of its own, so it can be deleted or set aside
 * without being read (§8.6, §8.7), whatever the vault's state.
 *
 * `ctx` is `{ key, realm }` from core.js, which has already checked the grant.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { E } = require('./errors');
const { encrypt, decrypt } = require('./files-blob');
const { IdentityStore, ioError, writeAtomic } = require('./identity-store');
const identityKeys = require('./identity-keys');
const { realmOfKey } = require('./dapp-key');

const MiB = 1024 * 1024;
const SAFE_LIMITS = Object.freeze({
  BYTES: 64 * MiB,
  VALUE: 8 * MiB,
  KEYS: 1000,
  LIST_DEFAULT: 200,
  LIST_MAX: 1000,
});

const KEY_RE = /^[A-Za-z0-9._:/-]{1,128}$/;

const sha256hex = (s) => crypto.createHash('sha256').update(s).digest('hex');

function etagOf(kind, data) {
  return crypto.createHash('sha256').update(`${kind}\0`).update(data).digest('base64url');
}

function publicItem(key, e) {
  return { key, kind: e.kind, size: e.size, etag: e.etag, mtime: e.mtime };
}

function emptyCounters() {
  return { safes: {}, held: [] };
}

class SafeService extends EventEmitter {
  constructor() {
    super();
    this.store = new IdentityStore('dapp-safe', 'safe');
    this.open = new Map();
    this.openId = null;
    this.watching = false;
  }

  /** Forgets every loaded index when the key goes or changes (§8.3). */
  watchKeys() {
    if (this.watching) return;
    this.watching = true;
    identityKeys.onChange(() => this.syncKeys());
  }

  syncKeys() {
    const id = identityKeys.storeIdFor('safe');
    if (id === this.openId) return;
    this.open.clear();
    this.openId = id;
  }

  readable() {
    this.watchKeys();
    this.syncKeys();
    return Boolean(this.store.key());
  }

  // ---- storage plumbing ---------------------------------------------------

  safeDir(key, storeDir = this.store.dir()) {
    return storeDir && path.join(storeDir, realmOfKey(key), sha256hex(key));
  }

  /** The data is bound to the dapp, not to where its directory sits: a safe that is set aside still opens. */
  aad(key, what) {
    return `safe/${sha256hex(key)}/${what}`;
  }

  load(key) {
    this.watchKeys();
    this.syncKeys();
    this.store.requireKey();
    const cached = this.open.get(key);
    if (cached) return cached;
    const parsed = this.store.readSealed(
      path.join(this.safeDir(key), 'index.enc'),
      this.aad(key, 'index')
    );
    const items = Object.assign(Object.create(null), parsed?.items);
    this.open.set(key, items);
    return items;
  }

  save(key, items) {
    this.store.writeSealed(path.join(this.safeDir(key), 'index.enc'), this.aad(key, 'index'), {
      version: 1,
      items,
    });
    this.count(key, sumOf(items));
  }

  // ---- plain counters (§8.3) ----------------------------------------------

  counters(id = this.store.currentId()) {
    const c = id ? this.store.readPlain(path.join(id, 'counters.json')) : null;
    return { ...emptyCounters(), ...c };
  }

  updateCounters(fn, id = this.store.currentId()) {
    if (!id) return;
    const c = this.counters(id);
    fn(c);
    try {
      this.store.writePlain(path.join(id, 'counters.json'), c);
    } catch (err) {
      console.warn('[dapps/safe] counters not saved:', err?.message || err);
    }
  }

  count(key, figures) {
    this.updateCounters((c) => {
      if (figures && figures.count) c.safes[key] = figures;
      else delete c.safes[key];
    });
  }

  usage(key) {
    const items = this.readable() ? this.open.get(key) : null;
    const { used, count } = items ? sumOf(items) : this.counters().safes[key] || ZERO;
    return { used, count };
  }

  /** Safe bytes across the dapps of one realm (the pane's summary, §8.4). */
  totalUsed(realm) {
    let used = 0;
    for (const [key, f] of Object.entries(this.counters().safes))
      if (realmOfKey(key) === realm) used += f.used || 0;
    return used;
  }

  quotaFor(key) {
    const { used, count } = this.usage(key);
    return quotaShape(used, count);
  }

  // ---- methods (§4) ---------------------------------------------------------

  requireName(key) {
    if (typeof key !== 'string' || !KEY_RE.test(key)) throw E.invalidParams('invalid_key');
  }

  readValue(dappKey, item) {
    const file = path.join(this.safeDir(dappKey), `${item.id}.bin`);
    try {
      return decrypt(this.store.requireKey(), fs.readFileSync(file), this.aad(dappKey, item.id));
    } catch (err) {
      if (err?.code === 4100) throw err;
      throw ioError(err);
    }
  }

  /** `{ …item, data }`, data a Buffer; null when the key is absent. */
  get(ctx, { key } = {}) {
    this.requireName(key);
    const item = this.load(ctx.key)[key];
    if (!item) return null;
    return { ...publicItem(key, item), data: this.readValue(ctx.key, item) };
  }

  /** @param {{ key, kind: 'json'|'bytes', data: Buffer, ifMatch?, ifNoneMatch? }} params */
  set(ctx, { key, kind, data, ifMatch, ifNoneMatch } = {}) {
    this.requireName(key);
    if ((kind !== 'json' && kind !== 'bytes') || !Buffer.isBuffer(data))
      throw E.invalidParams('invalid_value');
    const items = this.load(ctx.key);
    const existing = items[key] || null;
    if (ifNoneMatch !== undefined) {
      if (ifNoneMatch !== '*')
        throw E.invalidParams('invalid_params', undefined, 'ifNoneMatch must be "*"');
      if (existing) throw E.conflict('exists');
    }
    if (ifMatch !== undefined) {
      if (typeof ifMatch !== 'string') throw E.invalidParams('invalid_params');
      if (!existing || existing.etag !== ifMatch) throw E.conflict('conflict');
    }
    this.checkQuota(items, data.length, existing);
    const id = crypto.randomBytes(16).toString('hex');
    const dir = this.safeDir(ctx.key);
    try {
      writeAtomic(
        path.join(dir, `${id}.bin`),
        encrypt(this.store.requireKey(), data, this.aad(ctx.key, id))
      );
    } catch (err) {
      throw ioError(err);
    }
    items[key] = { id, kind, size: data.length, etag: etagOf(kind, data), mtime: Date.now() };
    try {
      this.save(ctx.key, items);
    } catch (err) {
      // The index on disk still names the old value: so must the one in memory.
      if (existing) items[key] = existing;
      else delete items[key];
      this.store.remove(path.join(dir, `${id}.bin`));
      throw err;
    }
    if (existing) this.store.remove(path.join(dir, `${existing.id}.bin`));
    this.changed(ctx.key, key, 'set', items[key].etag);
    return publicItem(key, items[key]);
  }

  /** The first broken limit, in the order of §7. */
  checkQuota(items, size, existing) {
    if (size > SAFE_LIMITS.VALUE) throw E.quota('value_too_large', SAFE_LIMITS.VALUE, size);
    const { used, count } = sumOf(items);
    if (!existing && count + 1 > SAFE_LIMITS.KEYS)
      throw E.quota('too_many_keys', SAFE_LIMITS.KEYS, count + 1);
    const next = used - (existing ? existing.size : 0) + size;
    if (next > SAFE_LIMITS.BYTES) throw E.quota('safe_quota', SAFE_LIMITS.BYTES, next);
  }

  /** Resolves the removed item's size, or null when the key was absent. */
  delete(ctx, { key } = {}) {
    this.requireName(key);
    return this.deleteKey(ctx.key, key);
  }

  deleteKey(dappKey, key) {
    const items = this.load(dappKey);
    const item = items[key];
    if (!item) return null;
    delete items[key];
    try {
      this.save(dappKey, items);
    } catch (err) {
      items[key] = item;
      throw err;
    }
    this.store.remove(path.join(this.safeDir(dappKey), `${item.id}.bin`));
    this.changed(dappKey, key, 'deleted');
    return item.size;
  }

  keys(ctx, { prefix, limit, cursor } = {}) {
    if (prefix !== undefined && typeof prefix !== 'string') throw E.invalidParams('invalid_params');
    let n = limit === undefined ? SAFE_LIMITS.LIST_DEFAULT : Number(limit);
    if (!Number.isInteger(n) || n < 1) throw E.invalidParams('invalid_params');
    n = Math.min(n, SAFE_LIMITS.LIST_MAX);
    const items = this.load(ctx.key);
    // Keys are ASCII (KEY_RE), so the default order is code-point order.
    const names = Object.keys(items)
      .filter((k) => !prefix || k.startsWith(prefix))
      .sort();
    let after = null;
    if (cursor !== undefined) {
      try {
        after = JSON.parse(Buffer.from(String(cursor), 'base64url').toString('utf8')).after;
        if (typeof after !== 'string') throw new Error('bad');
      } catch {
        throw E.invalidParams('invalid_cursor');
      }
    }
    const rest = after === null ? names : names.filter((k) => k > after);
    const page = rest.slice(0, n);
    const out = { items: page.map((k) => publicItem(k, items[k])) };
    if (rest.length > n)
      out.nextCursor = Buffer.from(JSON.stringify({ after: page[n - 1] })).toString('base64url');
    return out;
  }

  changed(owner, key, change, etag) {
    this.emit('changed', { owner, key, change, ...(etag ? { etag } : {}) });
  }

  // ---- the user's side (§9.2, §8.6, §8.7) -----------------------------------

  /** The key list for the details page, or null while the safe cannot be opened. */
  userItems(key) {
    if (!this.readable()) return null;
    const items = this.load(key);
    return Object.keys(items)
      .sort()
      .map((k) => publicItem(k, items[k]));
  }

  /** Every value with its facts, for an export. */
  userValues(key) {
    const items = this.load(key);
    return Object.keys(items)
      .sort()
      .map((k) => ({ ...publicItem(k, items[k]), data: this.readValue(key, items[k]) }));
  }

  /** **Delete all**: works whatever the vault's state; events only for keys that can be read. */
  deleteAll(key) {
    const names = this.readable() ? Object.keys(this.load(key)) : [];
    this.store.remove(this.safeDir(key));
    this.open.delete(key);
    this.count(key, null);
    for (const k of names) this.changed(key, k, 'deleted');
  }

  /** Everything the dapp ever stored, under every identity, held safes included (§8.6). */
  removeAll(key) {
    this.open.delete(key);
    for (const id of this.allIds()) {
      const dir = path.join(this.store.root(), id);
      this.store.remove(this.safeDir(key, dir));
      this.updateCounters((c) => {
        delete c.safes[key];
        for (const h of c.held.filter((x) => x.key === key))
          this.store.remove(path.join(dir, 'held', h.id));
        c.held = c.held.filter((x) => x.key !== key);
      }, id);
    }
  }

  allIds() {
    const current = this.store.currentId();
    return [...(current ? [current] : []), ...this.store.previousIds()];
  }

  /** A signing-key change: the previous build's safe is set aside for the user (§8.7). */
  hold(key) {
    const dir = this.safeDir(key);
    this.open.delete(key);
    if (!dir || !fs.existsSync(dir)) return false;
    const { used, count } = this.counters().safes[key] || ZERO;
    if (!count) {
      this.store.remove(dir);
      return false;
    }
    const id = crypto.randomBytes(8).toString('hex');
    const target = path.join(this.store.dir(), 'held', id);
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.renameSync(dir, target);
    } catch (err) {
      throw ioError(err);
    }
    this.updateCounters((c) => {
      delete c.safes[key];
      c.held.push({ id, key, used, count, at: Date.now() });
    });
    return true;
  }

  heldFor(key) {
    return this.counters().held.filter((h) => h.key === key);
  }

  heldValues(key, id) {
    const held = this.heldFor(key).find((h) => h.id === id);
    if (!held) return null;
    const storeKey = this.store.requireKey();
    const dir = path.join(this.store.dir(), 'held', held.id);
    const items = this.store.readSealed(path.join(dir, 'index.enc'), this.aad(key, 'index'))?.items;
    return Object.keys(items || {})
      .sort()
      .map((k) => ({
        ...publicItem(k, items[k]),
        data: decrypt(
          storeKey,
          fs.readFileSync(path.join(dir, `${items[k].id}.bin`)),
          this.aad(key, items[k].id)
        ),
      }));
  }

  deleteHeld(key, id) {
    const held = this.heldFor(key).find((h) => h.id === id);
    if (!held) return false;
    this.store.remove(path.join(this.store.dir(), 'held', held.id));
    this.updateCounters((c) => {
      c.held = c.held.filter((h) => h.id !== id);
    });
    return true;
  }

  /** What other recovery phrases left of this dapp's safe: one aggregate figure (SPEC.md §6.11). */
  previousIdentity(key) {
    const out = { used: 0, count: 0 };
    for (const id of this.store.previousIds()) {
      const c = this.counters(id);
      for (const f of [c.safes[key], ...c.held.filter((h) => h.key === key)]) {
        out.used += f?.used || 0;
        out.count += f?.count || 0;
      }
    }
    return out.count ? out : null;
  }

  purgePreviousIdentity(key) {
    for (const id of this.store.previousIds()) {
      const dir = path.join(this.store.root(), id);
      this.store.remove(this.safeDir(key, dir));
      this.updateCounters((c) => {
        delete c.safes[key];
        for (const h of c.held.filter((x) => x.key === key))
          this.store.remove(path.join(dir, 'held', h.id));
        c.held = c.held.filter((x) => x.key !== key);
      }, id);
    }
  }

  /** Every dev-realm safe, under every identity (SPEC.md §3.6, §10.8). */
  wipeDev() {
    const isDev = (k) => realmOfKey(k) === 'dev';
    for (const key of [...this.open.keys()]) if (isDev(key)) this.open.delete(key);
    for (const id of this.allIds()) {
      const dir = path.join(this.store.root(), id);
      this.store.remove(path.join(dir, 'dev'));
      this.updateCounters((c) => {
        for (const k of Object.keys(c.safes)) if (isDev(k)) delete c.safes[k];
        for (const h of c.held.filter((x) => isDev(x.key)))
          this.store.remove(path.join(dir, 'held', h.id));
        c.held = c.held.filter((x) => !isDev(x.key));
      }, id);
    }
  }

  _reset() {
    this.open.clear();
    this.openId = null;
    this.store.reset();
  }
}

const ZERO = Object.freeze({ used: 0, count: 0 });

function sumOf(items) {
  let used = 0;
  let count = 0;
  for (const e of Object.values(items)) {
    used += e.size;
    count++;
  }
  return { used, count };
}

/** `safe_getQuota` (§8.2); with no figures, the host's defaults. */
function quotaShape(used = 0, count = 0) {
  return {
    used,
    limit: SAFE_LIMITS.BYTES,
    free: Math.max(0, SAFE_LIMITS.BYTES - used),
    count,
    countLimit: SAFE_LIMITS.KEYS,
    valueLimit: SAFE_LIMITS.VALUE,
  };
}

const safeService = new SafeService();

module.exports = { safeService, SafeService, SAFE_LIMITS, quotaShape };
