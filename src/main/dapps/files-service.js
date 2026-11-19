/**
 * The Files provider (providers/files.md): a private folder per dapp key and
 * one shared pool per realm, file-shaped, flat, encrypted at rest under the
 * per-profile key (crypto-store.js), with hashed on-disk names and an
 * encrypted sidecar index. Nothing here leaves the device.
 *
 * Disk layout under `<userData>/dapp-files/`:
 *   key.enc                              the wrapped per-profile key
 *   index.enc                            the encrypted index (names, CIDs, types…)
 *   private/<sha256(key)>/<sha256(name)>.bin
 *   shared/<realm>/<sha256(author NUL name)>.bin
 *
 * Every method takes a `ctx` built by core.js from the sender frame:
 *   { key, realm, check(capabilityId) → { ok, row | reason } }
 * and returns plain data or throws a DappError (errors.js).
 *
 * The methods that touch a file's bytes (write, writeJson, rename, copy, read,
 * readJson and the user and Agent adds and reads) are async: hashing,
 * encrypting and decrypting run on a worker thread (files-blob-host.js), so a
 * large write never holds Electron's main thread. The ones that mutate the
 * index run one at a time (`serial`), so two writes cannot interleave around
 * the await. Everything else is synchronous and runs on the index alone.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { E } = require('./errors');
const { checkDeclaredType, matchesAnyPattern, sniff } = require('./mime-sniff');
const { isValidFileName } = require('./file-names');
const cryptoStore = require('./crypto-store');
const blobs = require('./files-blob-host');
const grants = require('./grants-store');

const MiB = 1024 * 1024;
const LIMITS = Object.freeze({
  PRIVATE_LIMIT: 512 * MiB,
  PRIVATE_FILE: 64 * MiB,
  PRIVATE_COUNT: 1000,
  SHARED_FILE: 512 * MiB,
  LIST_DEFAULT: 200,
  LIST_MAX: 1000,
});

const SWARM_REF_RE = /^[0-9a-f]{64}([0-9a-f]{64})?$/i;
const SPECIAL_AUTHORS = new Set(['user', 'agent']);

function sha256hex(s) {
  return crypto.createHash('sha256').update(s).digest('hex');
}

function publicEntry(entry, author) {
  const out = {
    name: entry.name,
    size: entry.size,
    type: entry.type,
    cid: entry.cid,
    mtime: entry.mtime,
    location: entry.published ? 'published' : 'local',
  };
  if (author !== undefined) out.author = author;
  if (entry.published) out.published = { ...entry.published };
  return out;
}

class FilesService extends EventEmitter {
  constructor() {
    super();
    this.index = null;
    this.key = null;
    this.chain = Promise.resolve();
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

  // ---- storage plumbing -------------------------------------------------

  root() {
    return cryptoStore.filesRoot();
  }

  ensureOpen() {
    if (this.index) return;
    let key;
    try {
      key = cryptoStore.getProfileKey();
    } catch {
      throw E.unavailable('store_unavailable');
    }
    this.key = key;
    const idx = path.join(this.root(), 'index.enc');
    if (fs.existsSync(idx)) {
      try {
        const plain = cryptoStore.decrypt(key, fs.readFileSync(idx), 'index');
        this.index = JSON.parse(plain.toString('utf8'));
      } catch (err) {
        console.error('[dapps/files] index unreadable:', err?.message || err);
        throw E.unavailable('store_unavailable');
      }
    } else {
      this.index = { version: 1 };
    }
    // Every map keyed by a dapp key, an author or a file name is a
    // null-prototype object: names such as `constructor` or `__proto__` are
    // valid file names (§8.3) and must never resolve to Object.prototype.
    const shared = this.index.shared || {};
    this.index.shared = {
      web: bucketMap(shared.web),
      dev: bucketMap(shared.dev),
    };
    this.index.private = bucketMap(this.index.private);
  }

  saveIndex() {
    const idx = path.join(this.root(), 'index.enc');
    const tmp = `${idx}.${process.pid}.tmp`;
    try {
      fs.mkdirSync(this.root(), { recursive: true });
      fs.writeFileSync(
        tmp,
        cryptoStore.encrypt(this.key, Buffer.from(JSON.stringify(this.index), 'utf8'), 'index')
      );
      fs.renameSync(tmp, idx);
    } catch (err) {
      throw ioError(err);
    }
  }

  blobPath(rel) {
    return path.join(this.root(), rel);
  }

  /** Seals `bytes` into the blob at `rel`; resolves to their CID. */
  async writeBlob(rel, bytes) {
    try {
      return await blobs.seal(this.key, bytes, rel, this.blobPath(rel));
    } catch (err) {
      throw ioError(err);
    }
  }

  async readBlob(rel) {
    try {
      return await blobs.open(this.key, rel, this.blobPath(rel));
    } catch (err) {
      throw ioError(err);
    }
  }

  /** The caller's bucket for a root, created on demand. */
  bucketFor(ctx, root, create) {
    return root === 'private'
      ? this.privateFolder(ctx.key, create)
      : this.sharedAuthor(ctx.realm, ctx.key, create);
  }

  /**
   * The bucket a write lands in once its bytes are sealed. A folder removed
   * meanwhile (the dapp was removed, dev data wiped) is not recreated: the
   * blob goes and the write fails.
   */
  bucketAfterWrite(ctx, root, hadBucket, rel) {
    const files = this.bucketFor(ctx, root, false);
    if (hadBucket && !files) {
      this.unlinkBlob(rel);
      throw E.unauthorized('unauthorized');
    }
    return files || this.bucketFor(ctx, root, true);
  }

  unlinkBlob(rel) {
    try {
      fs.rmSync(this.blobPath(rel), { force: true });
    } catch (err) {
      console.warn('[dapps/files] unlink failed:', err?.message || err);
    }
  }

  privateRel(key, name) {
    return path.join('private', sha256hex(key), `${sha256hex(name)}.bin`);
  }

  sharedRel(realm, author, name) {
    return path.join('shared', realm, `${sha256hex(`${author}\u0000${name}`)}.bin`);
  }

  // ---- index access -------------------------------------------------------

  privateFolder(key, create) {
    this.ensureOpen();
    if (!this.index.private[key] && create) this.index.private[key] = bucket();
    return this.index.private[key] || null;
  }

  sharedPool(realm) {
    this.ensureOpen();
    return this.index.shared[realm === 'dev' ? 'dev' : 'web'];
  }

  sharedAuthor(realm, author, create) {
    const pool = this.sharedPool(realm);
    if (!pool[author] && create) pool[author] = bucket();
    return pool[author] || null;
  }

  // ---- accounting ---------------------------------------------------------

  privateUsage(key) {
    const folder = this.privateFolder(key, false) || {};
    let used = 0;
    let count = 0;
    for (const e of Object.values(folder)) {
      used += e.size;
      count++;
    }
    return { used, count };
  }

  sharedUsage(realm, author) {
    const files = this.sharedAuthor(realm, author, false) || {};
    let used = 0;
    let count = 0;
    for (const e of Object.values(files)) {
      used += e.size;
      count++;
    }
    return { used, count };
  }

  poolUsage(realm) {
    const pool = this.sharedPool(realm);
    let used = 0;
    let count = 0;
    for (const files of Object.values(pool)) {
      for (const e of Object.values(files)) {
        used += e.size;
        count++;
      }
    }
    return { used, count };
  }

  quotaFor(ctx, root) {
    this.ensureOpen();
    if (root === 'private') {
      const { used, count } = this.privateUsage(ctx.key);
      return {
        used,
        limit: LIMITS.PRIVATE_LIMIT,
        free: Math.max(0, LIMITS.PRIVATE_LIMIT - used),
        count,
        countLimit: LIMITS.PRIVATE_COUNT,
        fileLimit: LIMITS.PRIVATE_FILE,
      };
    }
    const allowance = grants.getSharedAllowance(ctx.key);
    const { used } = this.sharedUsage(ctx.realm, ctx.key);
    const pool = this.poolUsage(ctx.realm);
    const cap = grants.getPoolCap();
    const poolFree = Math.max(0, cap - pool.used);
    return {
      used,
      limit: allowance,
      free: Math.min(Math.max(0, allowance - used), poolFree),
      fileLimit: LIMITS.SHARED_FILE,
      pool: { used: pool.used, limit: cap, free: poolFree },
    };
  }

  // ---- authorisation helpers ---------------------------------------------

  requireRoot(root) {
    if (root !== 'private' && root !== 'shared') throw E.invalidParams('invalid_root');
  }

  requireName(name, reason = 'invalid_name') {
    if (!isValidFileName(name)) throw E.invalidParams(reason);
  }

  authorise(ctx, id) {
    const r = ctx.check(id);
    if (!r.ok) throw E.unauthorized(r.reason);
    return r.row;
  }

  /** The read grant row for a root, or throws 4100. */
  readRow(ctx, root) {
    return this.authorise(ctx, root === 'private' ? 'files:private' : 'files:read-shared');
  }

  writeRow(ctx, root) {
    return this.authorise(ctx, root === 'private' ? 'files:private' : 'files:write-shared');
  }

  inScope(row, author, type) {
    const scope = row?.scope || {};
    if (Array.isArray(scope.authors) && scope.authors.length && !scope.authors.includes(author)) {
      return false;
    }
    if (Array.isArray(scope.types) && scope.types.length && !matchesAnyPattern(type, scope.types)) {
      return false;
    }
    return true;
  }

  /** Resolves a readable file: returns { entry, author } or throws not_found (N4). */
  locate(ctx, root, author, name) {
    this.requireRoot(root);
    this.requireName(name);
    const row = this.readRow(ctx, root);
    if (root === 'private') {
      const e = (this.privateFolder(ctx.key, false) || {})[name];
      if (!e) throw E.invalidParams('not_found');
      return { entry: e, author: undefined, row };
    }
    const a = author === undefined || author === null ? ctx.key : String(author);
    const e = (this.sharedAuthor(ctx.realm, a, false) || {})[name];
    if (!e || !this.inScope(row, a, e.type)) throw E.invalidParams('not_found');
    return { entry: e, author: a, row };
  }

  // ---- methods -----------------------------------------------------------

  list(ctx, params = {}) {
    const { root, prefix, types, author, cursor } = params;
    this.requireRoot(root);
    const row = this.readRow(ctx, root);
    let limit = params.limit === undefined ? LIMITS.LIST_DEFAULT : Number(params.limit);
    if (!Number.isInteger(limit) || limit < 1) throw E.invalidParams('invalid_params');
    limit = Math.min(limit, LIMITS.LIST_MAX);
    if (
      types !== undefined &&
      (!Array.isArray(types) || types.some((t) => typeof t !== 'string'))
    ) {
      throw E.invalidParams('invalid_params');
    }
    const items = [];
    const pushIf = (entry, a) => {
      if (prefix && !entry.name.startsWith(String(prefix))) return;
      if (types && types.length && !matchesAnyPattern(entry.type, types)) return;
      items.push(publicEntry(entry, a));
    };
    if (root === 'private') {
      for (const e of Object.values(this.privateFolder(ctx.key, false) || {})) pushIf(e);
    } else {
      const pool = this.sharedPool(ctx.realm);
      const authors =
        author === undefined || author === null ? Object.keys(pool) : [String(author)];
      for (const a of authors) {
        for (const e of Object.values(pool[a] || {})) {
          if (this.inScope(row, a, e.type)) pushIf(e, a);
        }
      }
    }
    items.sort(
      (x, y) => (x.author || '').localeCompare(y.author || '') || x.name.localeCompare(y.name)
    );
    let offset = 0;
    if (cursor !== undefined) {
      try {
        const c = JSON.parse(Buffer.from(String(cursor), 'base64url').toString('utf8'));
        if (!Number.isInteger(c.o) || c.o < 0) throw new Error('bad');
        offset = c.o;
      } catch {
        throw E.invalidParams('invalid_cursor');
      }
    }
    const page = items.slice(offset, offset + limit);
    const out = { items: page };
    if (offset + limit < items.length) {
      out.nextCursor = Buffer.from(JSON.stringify({ o: offset + limit })).toString('base64url');
    }
    return out;
  }

  stat(ctx, { root, author, name } = {}) {
    const { entry, author: a } = this.locate(ctx, root, author, name);
    return publicEntry(entry, a);
  }

  async read(ctx, { root, author, name } = {}) {
    const { entry } = this.locate(ctx, root, author, name);
    const bytes = await this.readBlob(entry.blob);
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

  /**
   * @param {object} ctx
   * @param {{ root, name, data: Buffer, type, ifMatch?, ifNoneMatch? }} params (data already a Buffer)
   */
  write(ctx, params = {}) {
    return this.serial(() => this.writeNow(ctx, params));
  }

  async writeNow(ctx, { root, name, data, type, ifMatch, ifNoneMatch } = {}) {
    this.requireRoot(root);
    this.requireName(name);
    this.writeRow(ctx, root);
    if (!Buffer.isBuffer(data))
      throw E.invalidParams('invalid_params', undefined, 'data is required');
    const checked = checkDeclaredType(type, data);
    if (!checked.ok) throw E.invalidParams(checked.reason);
    const author = root === 'shared' ? ctx.key : undefined;
    const hadBucket = Boolean(this.bucketFor(ctx, root, false));
    const before = this.bucketFor(ctx, root, true)[name] || null;
    this.checkConditions(before, ifMatch, ifNoneMatch);
    this.checkQuota(ctx, root, data.length, before);
    const rel =
      root === 'private'
        ? this.privateRel(ctx.key, name)
        : this.sharedRel(ctx.realm, ctx.key, name);
    const cid = await this.writeBlob(rel, data);
    const files = this.bucketAfterWrite(ctx, root, hadBucket, rel);
    const existing = files[name] || null;
    const now = Date.now();
    const entry = {
      name,
      size: data.length,
      type: checked.type,
      cid,
      mtime: now,
      ctime: existing ? existing.ctime : now,
      // The same bytes keep their publish record: the reference still serves them.
      published: existing && existing.cid === cid ? existing.published : null,
      blob: rel,
    };
    files[name] = entry;
    this.saveIndex();
    this.changed(ctx, root, author, entry, existing ? 'modified' : 'created');
    return publicEntry(entry, author);
  }

  writeJson(ctx, { root, name, value, ifMatch, ifNoneMatch } = {}) {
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
      root,
      name,
      data: Buffer.from(text, 'utf8'),
      type: 'application/json',
      ifMatch,
      ifNoneMatch,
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

  /**
   * A write that breaks several limits reports the first of
   * `file_too_large`, `too_many_files`, `dapp_quota`, `pool_quota`
   * (providers/files.md §7): the dapp's own limits before the pool's, since
   * the dapp can act on its own files while the pool cap needs the user.
   */
  checkQuota(ctx, root, size, existing) {
    const replaced = existing ? existing.size : 0;
    if (root === 'private') {
      if (size > LIMITS.PRIVATE_FILE) throw E.quota('file_too_large', LIMITS.PRIVATE_FILE, size);
      const { used, count } = this.privateUsage(ctx.key);
      if (!existing && count + 1 > LIMITS.PRIVATE_COUNT)
        throw E.quota('too_many_files', LIMITS.PRIVATE_COUNT, count + 1);
      const next = used - replaced + size;
      if (next > LIMITS.PRIVATE_LIMIT) throw E.quota('dapp_quota', LIMITS.PRIVATE_LIMIT, next);
      return;
    }
    if (size > LIMITS.SHARED_FILE) throw E.quota('file_too_large', LIMITS.SHARED_FILE, size);
    const allowance = grants.getSharedAllowance(ctx.key);
    const { used } = this.sharedUsage(ctx.realm, ctx.key);
    const next = used - replaced + size;
    if (next > allowance) throw E.quota('dapp_quota', allowance, next);
    const cap = grants.getPoolCap();
    const pool = this.poolUsage(ctx.realm).used - replaced + size;
    if (pool > cap) throw E.quota('pool_quota', cap, pool);
  }

  /**
   * providers/files.md §8.8: what the storage prompt would show for a shared
   * write of `size` bytes under `name` (replacing a file of that name if one
   * exists), or null when no prompt is due: the write fits the allowance, the
   * allowance already equals the cap (the cap is set in the pane), or the
   * write would not fit the pool either. Whether the user was asked recently
   * or has touched the page is the caller's question.
   */
  storagePromptFor(ctx, name, size) {
    const bucket = this.bucketFor(ctx, 'shared', false) || {};
    const replaced = typeof name === 'string' && bucket[name] ? bucket[name].size : 0;
    const allowance = grants.getSharedAllowance(ctx.key);
    const cap = grants.getPoolCap();
    if (allowance >= cap) return null;
    const { used } = this.sharedUsage(ctx.realm, ctx.key);
    const needed = used - replaced + size;
    if (needed <= allowance) return null;
    const pool = this.poolUsage(ctx.realm).used - replaced + size;
    if (pool > cap) return null;
    return { allowance, used, size, cap, needed };
  }

  delete(ctx, { root, name } = {}) {
    this.requireRoot(root);
    this.requireName(name);
    this.writeRow(ctx, root);
    const files =
      root === 'private'
        ? this.privateFolder(ctx.key, false)
        : this.sharedAuthor(ctx.realm, ctx.key, false);
    const entry = files ? files[name] : null;
    if (!entry) throw E.invalidParams('not_found');
    // Index first, blob second: a crash in between leaves an orphan blob,
    // never an index entry pointing at nothing.
    delete files[name];
    this.saveIndex();
    this.unlinkBlob(entry.blob);
    this.changed(ctx, root, root === 'shared' ? ctx.key : undefined, entry, 'deleted');
    return {};
  }

  rename(ctx, params = {}) {
    return this.serial(() => this.renameNow(ctx, params));
  }

  async renameNow(ctx, { root, from, to } = {}) {
    this.requireRoot(root);
    this.requireName(from);
    this.requireName(to);
    this.writeRow(ctx, root);
    const files = this.bucketFor(ctx, root, false);
    const entry = files ? files[from] : null;
    if (!entry) throw E.invalidParams('not_found');
    const author = root === 'shared' ? ctx.key : undefined;
    if (from === to) return publicEntry(entry, author);
    if (files[to]) throw E.conflict('exists');
    // The blob is bound to its path (AAD), so a rename re-seals the bytes.
    const bytes = await this.readBlob(entry.blob);
    const rel =
      root === 'private' ? this.privateRel(ctx.key, to) : this.sharedRel(ctx.realm, ctx.key, to);
    await this.writeBlob(rel, bytes);
    const after = this.bucketAfterWrite(ctx, root, true, rel);
    if (after[from] !== entry || after[to]) {
      // The source went or the target appeared while the bytes were sealed.
      this.unlinkBlob(rel);
      throw E.conflict(after[to] ? 'exists' : 'conflict');
    }
    const next = { ...entry, name: to, blob: rel, mtime: Date.now() };
    delete after[from];
    after[to] = next;
    this.saveIndex();
    this.unlinkBlob(entry.blob);
    this.changed(ctx, root, author, next, 'renamed', { from });
    return publicEntry(next, author);
  }

  copy(ctx, params = {}) {
    return this.serial(() => this.copyNow(ctx, params));
  }

  async copyNow(ctx, { from, to, ifNoneMatch } = {}) {
    if (!from || !to) throw E.invalidParams('invalid_params');
    const src = this.locate(ctx, from.root, from.author, from.name);
    this.requireRoot(to.root);
    this.requireName(to.name);
    this.writeRow(ctx, to.root);
    const hadBucket = Boolean(this.bucketFor(ctx, to.root, false));
    const before = this.bucketFor(ctx, to.root, true)[to.name] || null;
    this.checkConditions(before, undefined, ifNoneMatch);
    this.checkQuota(ctx, to.root, src.entry.size, before);
    const bytes = await this.readBlob(src.entry.blob);
    const rel =
      to.root === 'private'
        ? this.privateRel(ctx.key, to.name)
        : this.sharedRel(ctx.realm, ctx.key, to.name);
    await this.writeBlob(rel, bytes);
    const files = this.bucketAfterWrite(ctx, to.root, hadBucket, rel);
    const existing = files[to.name] || null;
    const now = Date.now();
    const entry = {
      name: to.name,
      size: bytes.length,
      type: src.entry.type,
      cid: src.entry.cid,
      mtime: now,
      ctime: existing ? existing.ctime : now,
      published: null,
      blob: rel,
    };
    files[to.name] = entry;
    this.saveIndex();
    const author = to.root === 'shared' ? ctx.key : undefined;
    this.changed(ctx, to.root, author, entry, existing ? 'modified' : 'created');
    return publicEntry(entry, author);
  }

  setPublished(ctx, { root, name, bzz } = {}) {
    this.requireRoot(root);
    this.requireName(name);
    this.writeRow(ctx, root);
    if (typeof bzz !== 'string' || !SWARM_REF_RE.test(bzz))
      throw E.invalidParams('invalid_reference');
    const files =
      root === 'private'
        ? this.privateFolder(ctx.key, false)
        : this.sharedAuthor(ctx.realm, ctx.key, false);
    const entry = files ? files[name] : null;
    if (!entry) throw E.invalidParams('not_found');
    entry.published = { bzz: bzz.toLowerCase(), at: Date.now(), verified: false };
    this.saveIndex();
    const author = root === 'shared' ? ctx.key : undefined;
    this.changed(ctx, root, author, entry, 'published');
    return publicEntry(entry, author);
  }

  getQuota(ctx, { root } = {}) {
    this.requireRoot(root);
    return this.quotaFor(ctx, root);
  }

  // ---- the publish hook (providers/files.md §8.6) --------------------------

  /** Marks every file of `key` (both roots, authored by it) whose CID matches as published and verified. */
  markPublishedByCid(key, cid, bzz) {
    try {
      this.ensureOpen();
    } catch {
      return [];
    }
    const realm = key.startsWith('dev:') ? 'dev' : 'web';
    const hits = [];
    const stamp = { bzz: String(bzz).toLowerCase(), at: Date.now(), verified: true };
    for (const e of Object.values(this.privateFolder(key, false) || {})) {
      if (e.cid === cid) {
        e.published = { ...stamp };
        hits.push({ root: 'private', entry: e });
      }
    }
    for (const e of Object.values(this.sharedAuthor(realm, key, false) || {})) {
      if (e.cid === cid) {
        e.published = { ...stamp };
        hits.push({ root: 'shared', entry: e });
      }
    }
    if (hits.length) {
      this.saveIndex();
      for (const h of hits) {
        this.emit('changed', {
          realm,
          root: h.root,
          owner: key,
          author: key,
          name: h.entry.name,
          kind: 'published',
          cid: h.entry.cid,
          type: h.entry.type,
          published: { ...h.entry.published },
        });
      }
    }
    return hits.map((h) => h.entry.name);
  }

  // ---- user operations (freedom://files, removal) ---------------------------

  /** Every shared file of a realm with its author, for the explorer. */
  userListShared(realm = 'web') {
    this.ensureOpen();
    const pool = this.sharedPool(realm);
    const out = [];
    for (const [author, files] of Object.entries(pool)) {
      for (const e of Object.values(files)) out.push({ ...publicEntry(e, author), ctime: e.ctime });
    }
    return out;
  }

  /** Private folders: usage per dapp key. */
  userListPrivate() {
    this.ensureOpen();
    return Object.keys(this.index.private).map((key) => ({ key, ...this.privateUsage(key) }));
  }

  userListPrivateFiles(key) {
    this.ensureOpen();
    return Object.values(this.privateFolder(key, false) || {}).map((e) => ({
      ...publicEntry(e),
      ctime: e.ctime,
    }));
  }

  usageFor(key) {
    this.ensureOpen();
    const realm = key.startsWith('dev:') ? 'dev' : 'web';
    const p = this.privateUsage(key);
    const s = this.sharedUsage(realm, key);
    return {
      privateUsed: p.used,
      privateCount: p.count,
      privateLimit: LIMITS.PRIVATE_LIMIT,
      sharedUsed: s.used,
      sharedCount: s.count,
      sharedAllowance: grants.getSharedAllowance(key),
    };
  }

  summary(realm = 'web') {
    this.ensureOpen();
    let privateTotal = 0;
    for (const key of Object.keys(this.index.private)) {
      if ((key.startsWith('dev:') ? 'dev' : 'web') === realm)
        privateTotal += this.privateUsage(key).used;
    }
    const pool = this.poolUsage(realm);
    return {
      privateTotal,
      poolUsed: pool.used,
      poolCount: pool.count,
      poolCap: grants.getPoolCap(),
    };
  }

  userDeleteShared(realm, author, name) {
    this.ensureOpen();
    const files = this.sharedAuthor(realm, author, false);
    const entry = files ? files[name] : null;
    if (!entry) return false;
    delete files[name];
    if (Object.keys(files).length === 0) delete this.sharedPool(realm)[author];
    this.saveIndex();
    this.unlinkBlob(entry.blob);
    this.emit('changed', {
      realm,
      root: 'shared',
      author,
      name: entry.name,
      kind: 'deleted',
      cid: entry.cid,
      type: entry.type,
    });
    return true;
  }

  userDeletePrivate(key, name) {
    this.ensureOpen();
    const files = this.privateFolder(key, false);
    const entry = files ? files[name] : null;
    if (!entry) return false;
    delete files[name];
    this.saveIndex();
    this.unlinkBlob(entry.blob);
    this.emit('changed', {
      realm: key.startsWith('dev:') ? 'dev' : 'web',
      root: 'private',
      owner: key,
      author: key,
      name: entry.name,
      kind: 'deleted',
      cid: entry.cid,
      type: entry.type,
    });
    return true;
  }

  /** Adds a file from disk to the shared pool with author `user` (or `agent`). */
  userAddShared(realm, filePath, author = 'user') {
    return this.serial(() => this.userAddSharedNow(realm, filePath, author));
  }

  async userAddSharedNow(realm, filePath, author) {
    this.ensureOpen();
    if (!SPECIAL_AUTHORS.has(author)) throw E.invalidParams('invalid_params');
    const name = path.basename(filePath).normalize('NFC');
    if (!isValidFileName(name)) throw E.invalidParams('invalid_name');
    let data;
    try {
      data = fs.readFileSync(filePath);
    } catch (err) {
      throw ioError(err);
    }
    if (data.length > LIMITS.SHARED_FILE)
      throw E.quota('file_too_large', LIMITS.SHARED_FILE, data.length);
    const files = this.sharedAuthor(realm, author, true);
    if (files[name]) throw E.conflict('exists');
    const cap = grants.getPoolCap();
    const pool = this.poolUsage(realm).used + data.length;
    if (pool > cap) throw E.quota('pool_quota', cap, pool);
    const type = sniff(data) || guessTypeFromName(name);
    const rel = this.sharedRel(realm, author, name);
    const cid = await this.writeBlob(rel, data);
    if (files[name]) {
      this.unlinkBlob(rel);
      throw E.conflict('exists');
    }
    const now = Date.now();
    const entry = {
      name,
      size: data.length,
      type,
      cid,
      mtime: now,
      ctime: now,
      published: null,
      blob: rel,
    };
    files[name] = entry;
    this.saveIndex();
    this.emit('changed', {
      realm,
      root: 'shared',
      author,
      name,
      kind: 'created',
      cid: entry.cid,
      type,
    });
    return publicEntry(entry, author);
  }

  /**
   * Freedom Agent's add (providers/files.md §9.4): author `agent`, pool quota
   * only, create-only unless the existing file is the Agent's own.
   */
  agentAddShared(realm, params = {}) {
    return this.serial(() => this.agentAddSharedNow(realm, params));
  }

  async agentAddSharedNow(realm, { name, type, data } = {}) {
    this.ensureOpen();
    if (!isValidFileName(name)) throw E.invalidParams('invalid_name');
    if (!Buffer.isBuffer(data)) throw E.invalidParams('invalid_params');
    const checked = checkDeclaredType(type, data);
    if (!checked.ok) throw E.invalidParams(checked.reason);
    if (data.length > LIMITS.SHARED_FILE)
      throw E.quota('file_too_large', LIMITS.SHARED_FILE, data.length);
    const author = 'agent';
    // Create-only across authors: a name another dapp or the user holds is a
    // clash (§9.4), whatever the Agent's own bucket says.
    const pool = this.sharedPool(realm);
    for (const other of Object.keys(pool)) {
      if (other !== author && pool[other][name]) throw E.conflict('exists');
    }
    const files = this.sharedAuthor(realm, author, true);
    const existing = files[name] || null;
    const cap = grants.getPoolCap();
    const poolNext = this.poolUsage(realm).used - (existing ? existing.size : 0) + data.length;
    if (poolNext > cap) throw E.quota('pool_quota', cap, poolNext);
    const rel = this.sharedRel(realm, author, name);
    const cid = await this.writeBlob(rel, data);
    const now = Date.now();
    const entry = {
      name,
      size: data.length,
      type: checked.type,
      cid,
      mtime: now,
      ctime: existing ? existing.ctime : now,
      published: null,
      blob: rel,
    };
    files[name] = entry;
    this.saveIndex();
    this.emit('changed', {
      realm,
      root: 'shared',
      author,
      name,
      kind: existing ? 'modified' : 'created',
      cid: entry.cid,
      type: entry.type,
    });
    return publicEntry(entry, author);
  }

  /** The index entry of a shared file without its bytes, or null. */
  userStatShared(realm, author, name) {
    this.ensureOpen();
    const entry = (this.sharedAuthor(realm, author, false) || {})[name];
    return entry ? publicEntry(entry, author) : null;
  }

  /** Decrypted bytes of a file for export. */
  async userReadShared(realm, author, name) {
    this.ensureOpen();
    const entry = (this.sharedAuthor(realm, author, false) || {})[name];
    if (!entry) return null;
    return { entry: publicEntry(entry, author), bytes: await this.readBlob(entry.blob) };
  }

  async userReadPrivate(key, name) {
    this.ensureOpen();
    const entry = (this.privateFolder(key, false) || {})[name];
    if (!entry) return null;
    return { entry: publicEntry(entry), bytes: await this.readBlob(entry.blob) };
  }

  /** Unlinks a dapp's private folder (removal, §8.4). */
  removePrivateFolder(key) {
    this.ensureOpen();
    const files = this.privateFolder(key, false);
    if (!files) return 0;
    const entries = Object.values(files);
    delete this.index.private[key];
    this.saveIndex();
    for (const e of entries) this.unlinkBlob(e.blob);
    try {
      fs.rmSync(path.join(this.root(), 'private', sha256hex(key)), {
        recursive: true,
        force: true,
      });
    } catch {
      /* best effort */
    }
    const realm = key.startsWith('dev:') ? 'dev' : 'web';
    for (const e of entries) {
      this.emit('changed', {
        realm,
        root: 'private',
        owner: key,
        author: key,
        name: e.name,
        kind: 'deleted',
        cid: e.cid,
        type: e.type,
      });
    }
    return entries.length;
  }

  /** Deletes every shared file authored by `key` (removal, when the user asks). */
  removeSharedByAuthor(key) {
    this.ensureOpen();
    const realm = key.startsWith('dev:') ? 'dev' : 'web';
    const files = this.sharedAuthor(realm, key, false);
    if (!files) return 0;
    const entries = Object.values(files);
    delete this.sharedPool(realm)[key];
    this.saveIndex();
    for (const e of entries) this.unlinkBlob(e.blob);
    for (const e of entries) {
      this.emit('changed', {
        realm,
        root: 'shared',
        author: key,
        name: e.name,
        kind: 'deleted',
        cid: e.cid,
        type: e.type,
      });
    }
    return entries.length;
  }

  /** Wipes every dev-realm folder and the dev pool (§3.6). */
  wipeDev() {
    this.ensureOpen();
    for (const key of Object.keys(this.index.private)) {
      if (key.startsWith('dev:')) this.removePrivateFolder(key);
    }
    for (const files of Object.values(this.index.shared.dev)) {
      for (const e of Object.values(files)) this.unlinkBlob(e.blob);
    }
    this.index.shared.dev = {};
    this.saveIndex();
  }

  changed(ctx, root, author, entry, kind, extra = {}) {
    this.emit('changed', {
      realm: ctx.realm,
      root,
      owner: ctx.key,
      author: root === 'shared' ? author : ctx.key,
      name: entry.name,
      kind,
      cid: entry.cid,
      type: entry.type,
      ...(entry.published && kind === 'published' ? { published: { ...entry.published } } : {}),
      ...extra,
    });
  }

  _reset() {
    this.index = null;
    this.key = null;
  }
}

/** A fixed message to the page; the system's own text (it carries paths) goes to the log only. */
function ioError(err) {
  const code = err && err.code;
  console.warn('[dapps/files] I/O error:', err?.message || err);
  if (code === 'ENOSPC') return E.internal('disk_full', 'The disk is full');
  return E.internal('io_error', 'The file store could not complete the operation');
}

function bucket() {
  return Object.create(null);
}

/** A null-prototype copy of a map of maps (keys → buckets) read from JSON. */
function bucketMap(obj) {
  const out = bucket();
  if (!obj || typeof obj !== 'object') return out;
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    if (!v || typeof v !== 'object') continue;
    out[k] = Object.assign(bucket(), v);
  }
  return out;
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

module.exports = { filesService, FilesService, LIMITS };
