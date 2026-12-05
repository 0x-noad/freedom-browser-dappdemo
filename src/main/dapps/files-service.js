/**
 * The Files provider's store (providers/files.md): one flat pool of files per
 * realm, each with an author and a mark, `shared` or `private`, encrypted at
 * rest under the files key (identity-keys.js, SPEC.md §8.1). The mark is
 * access control between dapps and nothing else: files of either mark are
 * readable once the vault has been unsealed. Nothing here leaves the device.
 *
 * Disk layout under `<userData>/dapp-files/<storeId>/` (identity-store.js):
 *   <realm>/index.enc        every author's files, and the held ones
 *   <realm>/<random>.bin     one file's bytes each; the index says whose
 *   counters.json            figures per author and mark, never names (§8.7)
 *   deferred.json            removals to apply at the next unseal (§8.10)
 *
 * A blob's name says nothing about its author or its name, so a rename, a
 * re-attribution or a signing-key change moves only index entries.
 *
 * Every method takes a `ctx` built by core.js from the sender frame:
 *   { key, realm, check(capabilityId) → { ok, row | reason } }
 * and returns plain data or throws a DappError (errors.js). The methods that
 * touch bytes are async: hashing and the cipher run on a worker thread
 * (files-blob-host.js). The ones that change the index run one at a time
 * (`serial`), so two writes cannot interleave around the await.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { E } = require('./errors');
const { checkDeclaredType, matchesAnyPattern, sniff } = require('./mime-sniff');
const { isValidFileName } = require('./file-names');
const { IdentityStore, ioError } = require('./identity-store');
const { realmOfKey } = require('./dapp-key');
const identityKeys = require('./identity-keys');
const blobs = require('./files-blob-host');
const grants = require('./grants-store');

const MiB = 1024 * 1024;
const LIMITS = Object.freeze({
  FILE: 512 * MiB,
  LIST_DEFAULT: 200,
  LIST_MAX: 1000,
});

const REALMS = ['web', 'dev'];
const MARKS = ['shared', 'private'];
// A MIME pattern in a query (§4): an exact type or a one-family wildcard;
// `*/*` is refused by the query rule, not here.
const MIME_PATTERN_RE = /^[a-z0-9!#$&^_.+-]+\/([a-z0-9!#$&^_.+-]+|\*)$/i;

/**
 * The providers that may hold a publication record on a file (§8.6), each
 * with what a valid `ref` is for it. In this revision Swarm alone
 * (providers/swarm.md §9.4: 64 hex, or 128 for an encrypted reference).
 */
const PUBLICATION_PROVIDERS = Object.freeze({
  swarm: {
    isRef: (ref) => typeof ref === 'string' && /^[0-9a-f]{64}([0-9a-f]{64})?$/i.test(ref),
    normalise: (ref) => ref.toLowerCase(),
  },
});

const bucket = () => Object.create(null);
const ZERO = Object.freeze({ used: 0, count: 0 });

/** The entry as a page sees it (§4), never the blob's name or the creation time. */
function publicEntry(entry, author) {
  const pubs = entry.publications || {};
  const published = Object.keys(pubs).length > 0;
  const out = {
    name: entry.name,
    author,
    visibility: entry.visibility,
    size: entry.size,
    type: entry.type,
    cid: entry.cid,
    mtime: entry.mtime,
    location: published ? 'published' : 'local',
  };
  if (published) {
    out.publications = {};
    for (const [p, r] of Object.entries(pubs)) out.publications[p] = { ...r };
  }
  return out;
}

class FilesService extends EventEmitter {
  constructor() {
    super();
    this.store = new IdentityStore('dapp-files', 'files');
    this.index = bucket();
    this.openId = null;
    this.chain = Promise.resolve();
    this.watching = false;
  }

  /** Runs `fn` after every earlier mutating call has settled. */
  serial(fn) {
    const run = this.chain.then(fn, fn);
    this.chain = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  // ---- storage plumbing ---------------------------------------------------

  /** Follows the vault: a store whose key changed is unloaded, and an unseal applies what waited for it. */
  watchKeys() {
    if (this.watching) return;
    this.watching = true;
    identityKeys.onChange(() => this.syncKeys());
  }

  syncKeys() {
    const id = identityKeys.storeIdFor('files');
    if (id === this.openId) return;
    this.index = bucket();
    this.openId = id;
    if (id) this.applyDeferred();
  }

  readable() {
    this.watchKeys();
    this.syncKeys();
    return Boolean(this.store.key());
  }

  /** The pool's standing: `no-identity`, `sealed`, `open`, or `unavailable` when its index is damaged. */
  state() {
    if (!identityKeys.getState().exists) return 'no-identity';
    if (!this.readable()) return 'sealed';
    try {
      this.load('web');
      return 'open';
    } catch {
      return 'unavailable';
    }
  }

  realmDir(realm) {
    return path.join(this.store.dir(), realm);
  }

  blobPath(realm, id) {
    return path.join(this.realmDir(realm), `${id}.bin`);
  }

  /** A realm's index, or throws `locked` / `no_identity` / `store_unavailable`. */
  load(realmName) {
    const realm = realmName === 'dev' ? 'dev' : 'web';
    this.watchKeys();
    this.syncKeys();
    this.store.requireKey();
    if (this.index[realm]) return this.index[realm];
    const parsed = this.store.readSealed(
      path.join(this.realmDir(realm), 'index.enc'),
      `files/${realm}/index`
    );
    // Every map keyed by a dapp key, an author or a file name is a
    // null-prototype object: names such as `constructor` or `__proto__` are
    // valid file names (§8.3) and must never resolve to Object.prototype.
    const authors = bucket();
    for (const [a, files] of Object.entries(parsed?.authors || {}))
      authors[a] = Object.assign(bucket(), files);
    const held = Object.assign(bucket(), parsed?.held);
    this.index[realm] = { authors, held };
    return this.index[realm];
  }

  save(realmName) {
    const realm = realmName === 'dev' ? 'dev' : 'web';
    const ix = this.index[realm];
    for (const a of Object.keys(ix.authors))
      if (Object.keys(ix.authors[a]).length === 0) delete ix.authors[a];
    for (const k of Object.keys(ix.held)) if (ix.held[k].length === 0) delete ix.held[k];
    this.store.writeSealed(path.join(this.realmDir(realm), 'index.enc'), `files/${realm}/index`, {
      version: 1,
      authors: ix.authors,
      held: ix.held,
    });
    this.saveCounters(realm);
  }

  // ---- plain counters (§8.7) ----------------------------------------------

  counters(realmName, id = this.store.currentId()) {
    const realm = realmName === 'dev' ? 'dev' : 'web';
    const c = id ? this.store.readPlain(path.join(id, 'counters.json')) : null;
    return { authors: c?.[realm]?.authors || {}, held: c?.[realm]?.held || {} };
  }

  saveCounters(realm) {
    const ix = this.index[realm];
    const authors = {};
    for (const [a, files] of Object.entries(ix.authors)) authors[a] = byMark(files);
    const held = {};
    for (const [k, list] of Object.entries(ix.held)) held[k] = sum(list);
    this.writeCounters(realm, { authors, held });
  }

  writeCounters(realm, figures) {
    const id = this.store.currentId();
    if (!id) return;
    const rel = path.join(id, 'counters.json');
    try {
      this.store.writePlain(rel, { ...this.store.readPlain(rel), [realm]: figures });
    } catch (err) {
      console.warn('[dapps/files] counters not saved:', err?.message || err);
    }
  }

  // ---- blobs ----------------------------------------------------------------

  /** Seals `bytes` into a new blob; resolves `{ id, cid }`. */
  async writeBlob(realm, bytes) {
    const key = this.store.requireKey();
    const id = crypto.randomBytes(16).toString('hex');
    try {
      const cid = await blobs.seal(key, bytes, `files/${realm}/${id}`, this.blobPath(realm, id));
      return { id, cid };
    } catch (err) {
      throw ioError(err);
    }
  }

  async readBlob(realm, id) {
    const key = this.store.requireKey();
    try {
      return await blobs.open(key, `files/${realm}/${id}`, this.blobPath(realm, id));
    } catch (err) {
      throw ioError(err);
    }
  }

  unlinkBlob(realm, id) {
    this.store.remove(this.blobPath(realm, id));
  }

  // ---- accounting (from the index when loaded, else the plain counters) -----

  figures(realm) {
    if (this.readable()) {
      try {
        const ix = this.load(realm);
        const authors = {};
        for (const [a, files] of Object.entries(ix.authors)) authors[a] = byMark(files);
        const held = {};
        for (const [k, list] of Object.entries(ix.held)) held[k] = sum(list);
        return { authors, held };
      } catch {
        /* damaged: the counters still say what was there */
      }
    }
    return this.counters(realm);
  }

  authorUsage(realm, author) {
    const f = this.figures(realm).authors[author];
    const shared = f?.shared || ZERO;
    const priv = f?.private || ZERO;
    return { shared, private: priv, used: shared.used + priv.used };
  }

  poolUsage(realm) {
    const f = this.figures(realm);
    let used = 0;
    let count = 0;
    for (const a of Object.values(f.authors))
      for (const m of MARKS) {
        used += a[m]?.used || 0;
        count += a[m]?.count || 0;
      }
    // Held files count against the cap and against no allowance (§8.11).
    for (const h of Object.values(f.held)) {
      used += h.used || 0;
      count += h.count || 0;
    }
    return { used, count };
  }

  /** §8.2: answers whatever the vault's state. `withPool` is the caller's grant (N3). */
  quotaFor(ctx, withPool) {
    const limit = grants.getAllowance(ctx.key);
    const { used } = this.authorUsage(ctx.realm, ctx.key);
    const free = Math.max(0, limit - used);
    if (!withPool) return { used, limit, free, fileLimit: LIMITS.FILE };
    const pool = this.poolUsage(ctx.realm);
    const cap = grants.getPoolCap();
    const poolFree = Math.max(0, cap - pool.used);
    return {
      used,
      limit,
      free: Math.min(free, poolFree),
      fileLimit: LIMITS.FILE,
      pool: { used: pool.used, limit: cap, free: poolFree },
    };
  }

  // ---- authorisation and addressing -----------------------------------------

  requireName(name) {
    if (!isValidFileName(name)) throw E.invalidParams('invalid_name');
  }

  requireGrant(ctx, id) {
    const r = ctx.check(id);
    if (!r.ok) throw E.unauthorized(r.reason);
  }

  requireVisibility(v) {
    if (v !== undefined && !MARKS.includes(v)) throw E.invalidParams('invalid_visibility');
  }

  /** In `read`, `stat`, `readJson` and a copy's `from`, the caller's own key means "self" (§4). */
  isOwn(ctx, author) {
    return author === undefined || author === null || author === 'self' || author === ctx.key;
  }

  own(ctx, realm = ctx.realm) {
    return this.load(realm).authors[ctx.key] || null;
  }

  /**
   * A file the caller may read, as `{ entry, author }` (§3): its own with
   * `files:own`, or with `files:read` when shared; another author's shared
   * file with `files:read`. Another author's private file and a file that
   * never existed are the same `not_found` (N4).
   */
  locate(ctx, author, name) {
    if (author !== undefined && author !== null && typeof author !== 'string')
      throw E.invalidParams('invalid_params');
    const own = this.isOwn(ctx, author);
    const read = ctx.check('files:read');
    const ownGrant = own ? ctx.check('files:own') : null;
    if (own ? !ownGrant.ok && !read.ok : !read.ok) {
      const reasons = [read.reason, ownGrant?.reason];
      throw E.unauthorized(reasons.includes('disabled') ? 'disabled' : 'unauthorized');
    }
    this.requireName(name);
    const a = own ? ctx.key : author;
    const entry = this.load(ctx.realm).authors[a]?.[name] || null;
    if (own && entry?.visibility === 'private' && !ownGrant.ok)
      throw E.unauthorized(ownGrant.reason);
    if (!entry || (!own && entry.visibility === 'private')) throw E.invalidParams('not_found');
    return { entry, author: a, own };
  }

  /** The dapp's own file, for the methods that only write; `not_found` otherwise. */
  requireOwn(ctx, name) {
    this.requireGrant(ctx, 'files:own');
    this.requireName(name);
    const entry = this.own(ctx)?.[name];
    if (!entry) throw E.invalidParams('not_found');
    return entry;
  }

  // ---- queries (§4) -----------------------------------------------------------

  /**
   * The type-named query rule: anything that is not the dapp's own
   * `author: "self"` query names non-empty `types`, exact or one-family
   * patterns, never the all-types pattern. Returns the patterns, or null for none.
   */
  checkQueryTypes(types, self) {
    if (types !== undefined) {
      if (!Array.isArray(types) || types.some((t) => typeof t !== 'string'))
        throw E.invalidParams('invalid_params', undefined, 'types must be an array of strings');
      if (!self && types.includes('*/*')) throw E.invalidParams('types_required');
      for (const t of types)
        if (t === '*/*' || !MIME_PATTERN_RE.test(t))
          throw E.invalidParams('invalid_params', undefined, `${t} is not a MIME pattern`);
    }
    if (!self && !types?.length) throw E.invalidParams('types_required');
    return types?.length ? types : null;
  }

  /** The filters of a `list` or `subscribe`, validated; `self` when it is the dapp's own query. */
  checkQuery({ prefix, suffix, types, author } = {}) {
    const self = author === 'self';
    for (const v of [prefix, suffix, author])
      if (v !== undefined && v !== null && typeof v !== 'string')
        throw E.invalidParams('invalid_params');
    return {
      self,
      types: this.checkQueryTypes(types, self),
      prefix: prefix || null,
      suffix: suffix || null,
      author: self ? null : author || null,
    };
  }

  list(ctx, params = {}) {
    const self = params.author === 'self';
    this.requireGrant(ctx, self ? 'files:own' : 'files:read');
    const q = this.checkQuery(params);
    this.requireVisibility(params.visibility);
    if (params.visibility !== undefined && !self) throw E.invalidParams('invalid_visibility');
    const { authors } = this.load(ctx.realm);
    const items = [];
    for (const a of self ? [ctx.key] : q.author ? [q.author] : Object.keys(authors)) {
      for (const e of Object.values(authors[a] || {})) {
        if (!self && e.visibility !== 'shared') continue;
        if (params.visibility && e.visibility !== params.visibility) continue;
        if (matchesQuery(q, e.name, e.type)) items.push(publicEntry(e, a));
      }
    }
    return page(items, params);
  }

  stat(ctx, { author, name } = {}) {
    const f = this.locate(ctx, author, name);
    return publicEntry(f.entry, f.author);
  }

  async read(ctx, { author, name } = {}) {
    const { entry } = this.locate(ctx, author, name);
    const bytes = await this.readBlob(ctx.realm, entry.id);
    return { bytes, type: entry.type, cid: entry.cid, size: entry.size, mtime: entry.mtime };
  }

  async readJson(ctx, params = {}) {
    const r = await this.read(ctx, params);
    let value;
    try {
      value = JSON.parse(Buffer.from(r.bytes).toString('utf8'));
    } catch {
      throw E.invalidParams('invalid_json', undefined, 'File is not JSON');
    }
    return { value, cid: r.cid };
  }

  // ---- writes (§4) --------------------------------------------------------------

  /** @param {{ name, data: Buffer, type, visibility?, ifMatch?, ifNoneMatch? }} params */
  write(ctx, params = {}) {
    return this.serial(() => this.writeNow(ctx, params));
  }

  async writeNow(ctx, { name, data, type, visibility, ifMatch, ifNoneMatch } = {}) {
    this.requireGrant(ctx, 'files:own');
    this.requireName(name);
    this.requireVisibility(visibility);
    if (!Buffer.isBuffer(data))
      throw E.invalidParams('invalid_params', undefined, 'data is required');
    const checked = checkDeclaredType(type, data);
    if (!checked.ok) throw E.invalidParams(checked.reason);
    const before = this.own(ctx)?.[name] || null;
    this.checkConditions(before, ifMatch, ifNoneMatch);
    this.checkQuota(ctx, data.length, before);
    const blob = await this.writeBlob(ctx.realm, data);
    return this.put(ctx, blob, {
      name,
      type: checked.type,
      size: data.length,
      // A new file is shared unless its writer says otherwise; an overwrite
      // that says nothing keeps the mark.
      markFor: (existing) => visibility || existing?.visibility || 'shared',
    });
  }

  /** The index step of a write or a copy, once the bytes are sealed. */
  put(ctx, blob, { name, type, size, markFor }) {
    try {
      // The grant may have gone while the bytes were sealed (the dapp was
      // removed or revoked, dev data wiped): nothing is written then.
      this.requireGrant(ctx, 'files:own');
    } catch (err) {
      this.unlinkBlob(ctx.realm, blob.id);
      throw err;
    }
    const { authors } = this.load(ctx.realm);
    const files = authors[ctx.key] || (authors[ctx.key] = bucket());
    const existing = files[name] || null;
    const now = Date.now();
    const entry = {
      id: blob.id,
      name,
      visibility: markFor(existing),
      size,
      type,
      cid: blob.cid,
      mtime: now,
      ctime: existing ? existing.ctime : now,
      // Records follow the bytes they describe (§8.6).
      publications: existing?.cid === blob.cid ? existing.publications || {} : {},
    };
    files[name] = entry;
    try {
      this.save(ctx.realm);
    } catch (err) {
      if (existing) files[name] = existing;
      else delete files[name];
      this.unlinkBlob(ctx.realm, blob.id);
      throw err;
    }
    if (existing) this.unlinkBlob(ctx.realm, existing.id);
    this.changed(ctx.realm, ctx.key, entry, existing ? 'modified' : 'created', {
      was: existing?.visibility,
    });
    return publicEntry(entry, ctx.key);
  }

  writeJson(ctx, { value, ...rest } = {}) {
    let text;
    try {
      text = JSON.stringify(value);
    } catch {
      return Promise.reject(
        E.invalidParams('invalid_params', undefined, 'value is not serialisable')
      );
    }
    if (text === undefined)
      return Promise.reject(E.invalidParams('invalid_params', undefined, 'value is required'));
    return this.write(ctx, {
      ...rest,
      data: Buffer.from(text, 'utf8'),
      type: 'application/json',
    });
  }

  checkConditions(existing, ifMatch, ifNoneMatch) {
    if (ifNoneMatch !== undefined) {
      if (ifNoneMatch !== '*')
        throw E.invalidParams('invalid_params', undefined, 'ifNoneMatch must be "*"');
      if (existing) throw E.conflict('exists');
    }
    if (ifMatch !== undefined) {
      if (typeof ifMatch !== 'string') throw E.invalidParams('invalid_params');
      if (!existing || existing.cid !== ifMatch) throw E.conflict('conflict');
    }
  }

  /** The first broken limit, in the order of §7: the dapp's own before the pool's. */
  checkQuota(ctx, size, existing) {
    if (size > LIMITS.FILE) throw E.quota('file_too_large', LIMITS.FILE, size);
    const replaced = existing ? existing.size : 0;
    const allowance = grants.getAllowance(ctx.key);
    const next = this.authorUsage(ctx.realm, ctx.key).used - replaced + size;
    if (next > allowance) throw E.quota('dapp_quota', allowance, next);
    this.checkPool(ctx.realm, size - replaced);
  }

  checkPool(realm, added) {
    const cap = grants.getPoolCap();
    const next = this.poolUsage(realm).used + added;
    if (next > cap) throw E.quota('pool_quota', cap, next);
  }

  /**
   * §8.8: what the storage prompt would show for a write of `size` bytes
   * under `name`, or null when none is due: the write fits the allowance,
   * the allowance already equals the cap, or the pool has no room either.
   */
  storagePromptFor(ctx, name, size) {
    let files;
    try {
      files = this.own(ctx) || bucket();
    } catch {
      return null;
    }
    const replaced = typeof name === 'string' ? files[name]?.size || 0 : 0;
    const allowance = grants.getAllowance(ctx.key);
    const cap = grants.getPoolCap();
    if (allowance >= cap) return null;
    const { used } = this.authorUsage(ctx.realm, ctx.key);
    const needed = used - replaced + size;
    if (needed <= allowance) return null;
    if (this.poolUsage(ctx.realm).used - replaced + size > cap) return null;
    return { allowance, used, size, cap, needed };
  }

  delete(ctx, { name } = {}) {
    const entry = this.requireOwn(ctx, name);
    this.drop(ctx.realm, ctx.key, entry);
    return {};
  }

  /** Index first, blob second: a crash in between leaves an orphan blob, never a dangling entry. */
  drop(realm, author, entry) {
    const { authors } = this.load(realm);
    delete authors[author][entry.name];
    try {
      this.save(realm);
    } catch (err) {
      (authors[author] || (authors[author] = bucket()))[entry.name] = entry;
      throw err;
    }
    this.unlinkBlob(realm, entry.id);
    this.changed(realm, author, entry, 'deleted');
  }

  rename(ctx, params = {}) {
    return this.serial(() => this.renameNow(ctx, params));
  }

  renameNow(ctx, { from, to } = {}) {
    const entry = this.requireOwn(ctx, from);
    this.requireName(to);
    if (from === to) return publicEntry(entry, ctx.key);
    const files = this.own(ctx);
    if (files[to]) throw E.conflict('exists');
    const next = { ...entry, name: to, mtime: Date.now() };
    delete files[from];
    files[to] = next;
    try {
      this.save(ctx.realm);
    } catch (err) {
      delete files[to];
      files[from] = entry;
      throw err;
    }
    this.changed(ctx.realm, ctx.key, next, 'renamed', { from });
    return publicEntry(next, ctx.key);
  }

  copy(ctx, params = {}) {
    return this.serial(() => this.copyNow(ctx, params));
  }

  async copyNow(ctx, { from, to, visibility, ifNoneMatch } = {}) {
    this.requireGrant(ctx, 'files:own');
    if (!from || typeof from !== 'object' || !to || typeof to !== 'object')
      throw E.invalidParams('invalid_params');
    const src = this.locate(ctx, from.author, from.name);
    this.requireName(to.name);
    this.requireVisibility(visibility);
    const before = this.own(ctx)?.[to.name] || null;
    this.checkConditions(before, undefined, ifNoneMatch);
    this.checkQuota(ctx, src.entry.size, before);
    const { own } = src;
    const { type, size, visibility: sourceMark } = src.entry;
    const bytes = await this.readBlob(ctx.realm, src.entry.id);
    const blob = await this.writeBlob(ctx.realm, bytes);
    return this.put(ctx, blob, {
      name: to.name,
      type,
      size,
      // An own source's mark always wins, so a private file never becomes
      // shared by being copied; another author's file is shared under a new
      // name and keeps the mark of the file it overwrites.
      markFor: (existing) => visibility || (own ? sourceMark : existing?.visibility || 'shared'),
    });
  }

  setVisibility(ctx, { name, visibility } = {}) {
    const entry = this.requireOwn(ctx, name);
    if (visibility === undefined) throw E.invalidParams('invalid_visibility');
    this.requireVisibility(visibility);
    return this.mark(ctx.realm, ctx.key, entry, visibility);
  }

  mark(realm, author, entry, visibility) {
    const was = entry.visibility;
    if (was !== visibility) {
      entry.visibility = visibility;
      try {
        this.save(realm);
      } catch (err) {
        entry.visibility = was;
        throw err;
      }
      this.changed(realm, author, entry, 'visibility', { was });
    }
    return publicEntry(entry, author);
  }

  /** §8.6: a dapp-reported record on its own file, one per provider, replaced by a later one. */
  setPublication(ctx, { name, provider, ref } = {}) {
    this.requireGrant(ctx, 'files:own');
    this.requireName(name);
    const spec =
      typeof provider === 'string' && Object.hasOwn(PUBLICATION_PROVIDERS, provider)
        ? PUBLICATION_PROVIDERS[provider]
        : null;
    if (!spec) throw E.invalidParams('unknown_provider');
    if (!spec.isRef(ref)) throw E.invalidParams('invalid_reference');
    const entry = this.requireOwn(ctx, name);
    this.publish(ctx.realm, ctx.key, entry, provider, spec.normalise(ref), false);
    return publicEntry(entry, ctx.key);
  }

  publish(realm, author, entry, provider, ref, verified) {
    const record = { ref, at: Date.now(), verified };
    entry.publications = { ...entry.publications, [provider]: record };
    this.save(realm);
    this.changed(realm, author, entry, 'published', { publication: { ...record, provider } });
  }

  /**
   * A verified record on every file of `key` whose CID matches: the
   * provider's own main-process publish path saw the bytes
   * (providers/swarm.md §10 item 5). Sealed, there is no index to match.
   */
  markPublishedByCid(key, cid, ref, provider = 'swarm') {
    const spec = PUBLICATION_PROVIDERS[provider];
    if (!spec || !spec.isRef(ref) || !this.readable()) return [];
    const realm = realmOfKey(key);
    let files;
    try {
      files = this.load(realm).authors[key];
    } catch {
      return [];
    }
    const hits = Object.values(files || {}).filter((e) => e.cid === cid);
    for (const e of hits) this.publish(realm, key, e, provider, spec.normalise(ref), true);
    return hits.map((e) => e.name);
  }

  // ---- the user's side (freedom://files, removal) ----------------------------------

  /** Every file of a realm, of every author and either mark. */
  userList(realm = 'web') {
    const out = [];
    for (const [author, files] of Object.entries(this.load(realm).authors))
      for (const e of Object.values(files)) out.push({ ...publicEntry(e, author), ctime: e.ctime });
    return out;
  }

  /** Private files a signing-key change set aside (§8.11). */
  userListHeld(realm = 'web') {
    const out = [];
    for (const [owner, list] of Object.entries(this.load(realm).held))
      for (const e of list)
        out.push({ ...publicEntry(e, undefined), owner, id: e.id, ctime: e.ctime });
    return out;
  }

  entryOf(realm, author, name) {
    return this.load(realm).authors[author]?.[name] || null;
  }

  userDelete(realm, author, name) {
    const entry = this.entryOf(realm, author, name);
    if (!entry) return false;
    this.drop(realm, author, entry);
    return true;
  }

  /**
   * The user published a file from the explorer: Freedom's own publish path
   * uploaded the bytes it read from the pool, so the record is a verified
   * one. Only while the file is still the content that was published
   * (`cid`, as read when it left the pool): a file replaced, renamed or
   * deleted since gets no record. Returns whether one was written.
   */
  userSetPublication(realm, author, name, provider, ref, { cid } = {}) {
    const spec =
      typeof provider === 'string' && Object.hasOwn(PUBLICATION_PROVIDERS, provider)
        ? PUBLICATION_PROVIDERS[provider]
        : null;
    if (!spec || !spec.isRef(ref) || typeof cid !== 'string' || !cid) return false;
    const entry = this.entryOf(realm, author, name);
    if (!entry || entry.cid !== cid) return false;
    this.publish(realm, author, entry, provider, spec.normalise(ref), true);
    return true;
  }

  async userRead(realm, author, name) {
    const entry = this.entryOf(realm, author, name);
    if (!entry) return null;
    return { entry: publicEntry(entry, author), bytes: await this.readBlob(realm, entry.id) };
  }

  heldEntry(realm, owner, id) {
    return (this.load(realm).held[owner] || []).find((e) => e.id === id) || null;
  }

  async userReadHeld(realm, owner, id) {
    const entry = this.heldEntry(realm, owner, id);
    if (!entry) return null;
    return { entry: publicEntry(entry, undefined), bytes: await this.readBlob(realm, entry.id) };
  }

  userDeleteHeld(realm, owner, id) {
    if (!this.heldEntry(realm, owner, id)) return false;
    const { held } = this.load(realm);
    held[owner] = held[owner].filter((e) => e.id !== id);
    this.save(realm);
    this.unlinkBlob(realm, id);
    return true;
  }

  /** Adds a file from disk with author `user`, shared; the dev pool is closed to it (§8.1). */
  userAdd(filePath) {
    return this.serial(async () => {
      const name = path.basename(filePath).normalize('NFC');
      if (!isValidFileName(name)) throw E.invalidParams('invalid_name');
      let data;
      try {
        data = fs.readFileSync(filePath);
      } catch (err) {
        throw ioError(err);
      }
      if (this.entryOf('web', 'user', name)) throw E.conflict('exists');
      return this.addSpecial('user', name, sniff(data) || guessTypeFromName(name), data);
    });
  }

  /**
   * **Copy to Shared** (SPEC.md §10.5, providers/files.md §9.3): a new file in
   * Shared with author `user`, as **Add** would add it, under the name given
   * (a name the user's files already have gains a numeric suffix), the
   * per-file cap and the pool cap. `type` is the copy's when the bytes bear
   * it out (a stored file's own; the content type a node gave); otherwise it
   * is settled as **Add** settles it. `publication`, `{ provider, ref }`, is
   * written on the copy as a verified record: the host read these bytes from
   * that reference itself. The development pool is closed to it (§8.1).
   */
  userAddCopy({ name, type, data, publication = null } = {}) {
    return this.serial(async () => {
      const clean = typeof name === 'string' ? name.normalize('NFC') : '';
      if (!isValidFileName(clean)) throw E.invalidParams('invalid_name');
      if (!Buffer.isBuffer(data)) throw E.invalidParams('invalid_params');
      const declared = typeof type === 'string' && type ? checkDeclaredType(type, data) : null;
      const settled = declared?.ok ? declared.type : sniff(data) || guessTypeFromName(clean);
      const free = freeName(this.load('web').authors.user || {}, clean);
      const entry = await this.addSpecial('user', free, settled, data);
      const spec =
        publication && Object.hasOwn(PUBLICATION_PROVIDERS, publication.provider)
          ? PUBLICATION_PROVIDERS[publication.provider]
          : null;
      if (!spec || !spec.isRef(publication.ref)) return entry;
      const stored = this.entryOf('web', 'user', free);
      this.publish('web', 'user', stored, publication.provider, spec.normalise(publication.ref), true);
      return publicEntry(stored, 'user');
    });
  }

  /** Freedom Agent's add (§9.4): overwrites the Agent's own file of that name and no one else's. */
  agentAdd({ name, type, data } = {}) {
    return this.serial(async () => {
      if (!isValidFileName(name)) throw E.invalidParams('invalid_name');
      if (!Buffer.isBuffer(data)) throw E.invalidParams('invalid_params');
      const checked = checkDeclaredType(type, data);
      if (!checked.ok) throw E.invalidParams(checked.reason);
      return this.addSpecial('agent', name, checked.type, data);
    });
  }

  async addSpecial(author, name, type, data) {
    if (data.length > LIMITS.FILE) throw E.quota('file_too_large', LIMITS.FILE, data.length);
    const before = this.entryOf('web', author, name);
    this.checkPool('web', data.length - (before?.size || 0));
    const blob = await this.writeBlob('web', data);
    const { authors } = this.load('web');
    const files = authors[author] || (authors[author] = bucket());
    const existing = files[name] || null;
    const now = Date.now();
    const entry = {
      id: blob.id,
      name,
      visibility: 'shared',
      size: data.length,
      type,
      cid: blob.cid,
      mtime: now,
      ctime: existing ? existing.ctime : now,
      publications: existing?.cid === blob.cid ? existing.publications || {} : {},
    };
    files[name] = entry;
    this.save('web');
    if (existing) this.unlinkBlob('web', existing.id);
    this.changed('web', author, entry, existing ? 'modified' : 'created', {
      was: existing?.visibility,
    });
    return publicEntry(entry, author);
  }

  usageFor(key) {
    const realm = realmOfKey(key);
    const u = this.authorUsage(realm, key);
    const held = this.figures(realm).held[key] || ZERO;
    return {
      sharedUsed: u.shared.used,
      sharedCount: u.shared.count,
      privateUsed: u.private.used,
      privateCount: u.private.count,
      heldUsed: held.used,
      heldCount: held.count,
      used: u.used,
      allowance: grants.getAllowance(key),
    };
  }

  summary(realm = 'web') {
    const pool = this.poolUsage(realm);
    return { poolUsed: pool.used, poolCount: pool.count, poolCap: grants.getPoolCap() };
  }

  // ---- removal and signing-key change (§8.10, §8.11) ----------------------------------

  /**
   * The dapp's private and held files go; its shared ones too when the user
   * asked. Sealed (or with a damaged index) the host cannot tell whose files
   * are whose, so this is recorded and applied at the next unseal.
   */
  removeDapp(key, { removeShared = false } = {}) {
    if (this.state() !== 'open') {
      this.defer({ op: 'remove', key, removeShared: Boolean(removeShared) });
      return { deferred: true };
    }
    const realm = realmOfKey(key);
    const ix = this.load(realm);
    const files = Object.values(ix.authors[key] || {});
    const going = files.filter((e) => removeShared || e.visibility === 'private');
    const held = ix.held[key] || [];
    if (!going.length && !held.length) return { private: 0, shared: 0, held: 0 };
    for (const e of going) delete ix.authors[key][e.name];
    delete ix.held[key];
    this.save(realm);
    for (const e of [...going, ...held]) this.unlinkBlob(realm, e.id);
    for (const e of going) this.changed(realm, key, e, 'deleted');
    return {
      private: going.filter((e) => e.visibility === 'private').length,
      shared: going.filter((e) => e.visibility === 'shared').length,
      held: held.length,
    };
  }

  /**
   * A signing-key change (§8.11): the re-added dapp owns no files. Private
   * ones are held for the user alone, outside any namespace; shared ones
   * become the user's, which their readers see as a delete and a create.
   */
  holdDapp(key) {
    if (this.state() !== 'open') {
      this.defer({ op: 'hold', key });
      return { deferred: true };
    }
    const realm = realmOfKey(key);
    const ix = this.load(realm);
    const files = Object.values(ix.authors[key] || {});
    if (!files.length) return { private: 0, shared: 0 };
    delete ix.authors[key];
    const user = ix.authors.user || (ix.authors.user = bucket());
    const moved = [];
    for (const e of files) {
      if (e.visibility === 'private') {
        (ix.held[key] || (ix.held[key] = [])).push(e);
        continue;
      }
      const name = freeName(user, e.name);
      const next = { ...e, name };
      user[name] = next;
      moved.push([e, next]);
    }
    this.save(realm);
    for (const [before, after] of moved) {
      this.changed(realm, key, before, 'deleted');
      this.changed(realm, 'user', after, 'created');
    }
    return { private: files.length - moved.length, shared: moved.length };
  }

  deferredPath() {
    const id = this.store.currentId();
    return id ? path.join(id, 'deferred.json') : null;
  }

  defer(op) {
    const rel = this.deferredPath();
    if (!rel) return;
    const ops = this.store.readPlain(rel)?.ops || [];
    this.store.writePlain(rel, { ops: [...ops, op] });
    if (op.op !== 'remove') return;
    // The figures follow at once; the files at the next unseal.
    const realm = realmOfKey(op.key);
    const c = this.counters(realm);
    delete c.held[op.key];
    if (op.removeShared) delete c.authors[op.key];
    else if (c.authors[op.key]) delete c.authors[op.key].private;
    this.writeCounters(realm, c);
  }

  applyDeferred() {
    const rel = this.deferredPath();
    const ops = rel ? this.store.readPlain(rel)?.ops : null;
    if (!ops?.length || this.state() !== 'open') return;
    try {
      for (const op of ops) {
        if (op.op === 'remove') this.removeDapp(op.key, op);
        else if (op.op === 'hold') this.holdDapp(op.key);
      }
      this.store.writePlain(rel, { ops: [] });
    } catch (err) {
      console.error('[dapps/files] deferred removal failed:', err?.message || err);
    }
  }

  /** Every dev-realm file, under every identity (SPEC.md §3.6, §10.8). */
  wipeDev() {
    const current = this.store.currentId();
    for (const id of [...(current ? [current] : []), ...this.store.previousIds()]) {
      this.store.remove(path.join(this.store.root(), id, 'dev'));
      const rel = path.join(id, 'counters.json');
      const c = this.store.readPlain(rel);
      if (c) this.store.writePlain(rel, { ...c, dev: { authors: {}, held: {} } });
    }
    delete this.index.dev;
  }

  // ---- a previous identity (SPEC.md §6.11) -----------------------------------------------

  /** What other recovery phrases encrypted: one aggregate figure, outside every quota. */
  previousIdentity() {
    const out = { used: 0, count: 0 };
    for (const id of this.store.previousIds())
      for (const realm of REALMS) {
        const c = this.counters(realm, id);
        for (const a of Object.values(c.authors))
          for (const m of MARKS) {
            out.used += a[m]?.used || 0;
            out.count += a[m]?.count || 0;
          }
        for (const h of Object.values(c.held)) {
          out.used += h.used || 0;
          out.count += h.count || 0;
        }
      }
    return out.count ? out : null;
  }

  purgePreviousIdentity() {
    for (const id of this.store.previousIds()) this.store.remove(path.join(this.store.root(), id));
  }

  // ---- events (§5) --------------------------------------------------------------------------

  /** One change; core.js decides what each subscriber may see of it. `was` is the mark before it. */
  changed(realm, author, entry, kind, { was, ...extra } = {}) {
    this.emit('changed', {
      realm,
      author,
      name: entry.name,
      kind,
      cid: entry.cid,
      type: entry.type,
      visibility: entry.visibility,
      was: was || entry.visibility,
      ...extra,
    });
  }

  _reset() {
    this.index = bucket();
    this.openId = null;
    this.store.reset();
  }
}

function sum(entries) {
  let used = 0;
  let count = 0;
  for (const e of entries) {
    used += e.size;
    count++;
  }
  return { used, count };
}

function byMark(files) {
  const out = {};
  for (const m of MARKS) out[m] = sum(Object.values(files).filter((e) => e.visibility === m));
  return out;
}

function matchesQuery(q, name, type) {
  if (q.prefix && !name.startsWith(q.prefix)) return false;
  if (q.suffix && !name.endsWith(q.suffix)) return false;
  return !q.types || matchesAnyPattern(type, q.types);
}

/** One page of a listing, sorted by author and name; offset cursors (SPEC.md §7.9). */
function page(items, { limit, cursor } = {}) {
  let n = limit === undefined ? LIMITS.LIST_DEFAULT : Number(limit);
  if (!Number.isInteger(n) || n < 1) throw E.invalidParams('invalid_params');
  n = Math.min(n, LIMITS.LIST_MAX);
  items.sort((x, y) => x.author.localeCompare(y.author) || x.name.localeCompare(y.name));
  let offset = 0;
  if (cursor !== undefined) {
    try {
      offset = JSON.parse(Buffer.from(String(cursor), 'base64url').toString('utf8')).o;
      if (!Number.isInteger(offset) || offset < 0) throw new Error('bad');
    } catch {
      throw E.invalidParams('invalid_cursor');
    }
  }
  const out = { items: items.slice(offset, offset + n) };
  if (offset + n < items.length)
    out.nextCursor = Buffer.from(JSON.stringify({ o: offset + n })).toString('base64url');
  return out;
}

/** `name`, or the first numbered variant of it that is free (§8.11). */
function freeName(files, name) {
  if (!files[name]) return name;
  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  for (let i = 2; ; i++) {
    let base = stem;
    let candidate = `${base} (${i})${ext}`;
    while (Buffer.byteLength(candidate, 'utf8') > 255 && base) {
      base = [...base].slice(0, -1).join('');
      candidate = `${base} (${i})${ext}`;
    }
    if (!files[candidate]) return candidate;
  }
}

const EXT_TYPES = {
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.json': 'application/json',
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.csv': 'text/csv',
  '.svg': 'image/svg+xml',
};
function guessTypeFromName(name) {
  return EXT_TYPES[path.extname(name).toLowerCase()] || 'application/octet-stream';
}

const filesService = new FilesService();

module.exports = {
  filesService,
  FilesService,
  LIMITS,
  PUBLICATION_PROVIDERS,
  matchesQuery,
  page,
};
