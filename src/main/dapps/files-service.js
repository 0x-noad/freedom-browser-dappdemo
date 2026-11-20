/**
 * The Files provider (providers/files.md): a private folder per dapp key and
 * one shared pool per realm, file-shaped, flat, encrypted at rest under keys
 * derived from the identity vault (identity-keys.js, SPEC.md §8.1), with
 * hashed on-disk names and one encrypted sidecar index per root. Nothing
 * here leaves the device.
 *
 * Disk layout under `<userData>/dapp-files/`:
 *   index.private.enc                    the private index, under the private key
 *   index.shared.enc                     the shared index, under the shared key
 *   counters.json                        plain per-folder byte and file counts
 *                                        (files_getQuota and the explorer's usage
 *                                        while a root is unreadable, §8.1), and the
 *                                        tombstones of folders removed while locked
 *   private/<sha256(key)>/<sha256(name)>.bin
 *   shared/<realm>/<sha256(author NUL name)>.bin
 *
 * A root is readable only while its key is in memory (§6.11): the private
 * key from unlock to lock, the shared key from the first unlock of a session
 * to exit. A call on an unreadable root throws `4100 locked`; core.js shows
 * the unlock prompt before it gets here. An index that does not decrypt
 * under the current key belongs to a previous identity (§6.11): the root
 * reads `store_unavailable` until the user deletes it from the explorer.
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
const { app } = require('electron');
const { E } = require('./errors');
const { checkDeclaredType, matchesAnyPattern, sniff } = require('./mime-sniff');
const { isValidFileName } = require('./file-names');
const { encrypt, decrypt } = require('./files-blob');
const identityKeys = require('./identity-keys');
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

const ROOTS = ['private', 'shared'];
const SPECIAL_AUTHORS = new Set(['user', 'agent']);
// A MIME pattern in a query (providers/files.md §4): an exact type or a
// one-family wildcard; `*/*` is refused by the query rule, not here.
const MIME_PATTERN_RE = /^[a-z0-9!#$&^_.+-]+\/([a-z0-9!#$&^_.+-]+|\*)$/i;

/**
 * The providers that may hold a publication record on a file
 * (providers/files.md §8.6), each with what a valid `ref` is for it. In this
 * revision Swarm alone (providers/swarm.md §9.4: a 64-hex reference, or the
 * 128-hex form of an encrypted one).
 */
const PUBLICATION_PROVIDERS = Object.freeze({
  swarm: {
    isRef: (ref) => typeof ref === 'string' && /^[0-9a-f]{64}([0-9a-f]{64})?$/i.test(ref),
    normalise: (ref) => ref.toLowerCase(),
  },
});

function sha256hex(s) {
  return crypto.createHash('sha256').update(s).digest('hex');
}

/** The entry as a page sees it (providers/files.md §4), never the blob path or the ctime. */
function publicEntry(entry, author) {
  const pubs = entry.publications || {};
  const published = Object.keys(pubs).length > 0;
  const out = {
    name: entry.name,
    size: entry.size,
    type: entry.type,
    cid: entry.cid,
    mtime: entry.mtime,
    location: published ? 'published' : 'local',
  };
  if (author !== undefined) out.author = author;
  if (published) {
    out.publications = {};
    for (const [p, r] of Object.entries(pubs)) out.publications[p] = { ...r };
  }
  return out;
}

class FilesService extends EventEmitter {
  constructor() {
    super();
    this.index = { private: null, shared: null };
    this.keys = { private: null, shared: null };
    this.undecryptable = { private: false, shared: false };
    this.counters = null;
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

  // ---- storage plumbing -------------------------------------------------

  root() {
    return path.join(app.getPath('userData'), 'dapp-files');
  }

  /** Follows the identity vault: a root whose key changed or went is unloaded. */
  watchKeys() {
    if (this.watching) return;
    this.watching = true;
    identityKeys.onChange(() => this.syncKeys());
  }

  syncKeys() {
    for (const root of ROOTS) {
      const key = identityKeys.keyFor(root);
      const held = this.keys[root];
      if (held && (!key || !key.equals(held))) {
        this.index[root] = null;
        this.keys[root] = null;
      }
      // A different identity may read what the last one could not: the
      // flag remembers which key failed and clears when another arrives.
      const failed = this.undecryptable[root];
      if (failed && (!key || !key.equals(failed))) this.undecryptable[root] = false;
    }
  }

  /** Whether a root can be read right now: its key is in memory and its index decrypts. */
  readable(root) {
    this.watchKeys();
    this.syncKeys();
    return identityKeys.canRead(root) && !this.undecryptable[root];
  }

  /**
   * The explorer's view of each root (SPEC.md §10.5, §10.7): `open`, `locked`
   * (key not in memory), `previous-identity` (the index does not decrypt) or
   * `no-identity`.
   */
  storeState() {
    const out = {};
    const id = identityKeys.getState();
    for (const root of ROOTS) {
      if (!id.exists) out[root] = 'no-identity';
      else if (this.undecryptable[root]) out[root] = 'previous-identity';
      else if (!this.readable(root)) out[root] = 'locked';
      else out[root] = 'open';
    }
    return out;
  }

  /** Loads a root's index under its key, or throws `locked` / `store_unavailable`. */
  ensureOpen(root) {
    if (root === undefined) {
      this.ensureOpen('private');
      this.ensureOpen('shared');
      return;
    }
    this.watchKeys();
    this.syncKeys();
    if (this.index[root]) return;
    if (this.undecryptable[root]) throw E.unavailable('store_unavailable');
    const key = identityKeys.keyFor(root);
    if (!key) {
      throw E.unauthorized(identityKeys.getState().exists ? 'locked' : 'no_identity');
    }
    const file = this.indexPath(root);
    let parsed = null;
    if (fs.existsSync(file)) {
      try {
        parsed = JSON.parse(decrypt(key, fs.readFileSync(file), `index:${root}`).toString('utf8'));
      } catch (err) {
        // The index exists but is not this identity's (§6.11): shown in the
        // explorer as from a previous identity, with Delete only.
        console.error(`[dapps/files] ${root} index unreadable:`, err?.message || err);
        this.undecryptable[root] = key;
        throw E.unavailable('store_unavailable');
      }
    }
    this.keys[root] = key;
    // Every map keyed by a dapp key, an author or a file name is a
    // null-prototype object: names such as `constructor` or `__proto__` are
    // valid file names (§8.3) and must never resolve to Object.prototype.
    if (root === 'private') {
      this.index.private = bucketMap(parsed?.folders);
      this.applyPrivateTombstones();
    } else {
      const pools = parsed?.pools || {};
      this.index.shared = { web: bucketMap(pools.web), dev: bucketMap(pools.dev) };
      this.applySharedTombstones();
    }
  }

  indexPath(root) {
    return path.join(this.root(), `index.${root}.enc`);
  }

  saveIndex(root) {
    if (root === undefined) {
      for (const r of ROOTS) if (this.index[r]) this.saveIndex(r);
      return;
    }
    if (!this.index[root] || !this.keys[root]) return;
    const body =
      root === 'private'
        ? { version: 2, folders: this.index.private }
        : { version: 2, pools: this.index.shared };
    const idx = this.indexPath(root);
    const tmp = `${idx}.${process.pid}.tmp`;
    try {
      fs.mkdirSync(this.root(), { recursive: true });
      fs.writeFileSync(
        tmp,
        encrypt(this.keys[root], Buffer.from(JSON.stringify(body), 'utf8'), `index:${root}`)
      );
      fs.renameSync(tmp, idx);
    } catch (err) {
      throw ioError(err);
    }
    this.saveCounters();
  }

  // ---- plain counters (§8.1: usage stays readable while a root is not) ------

  countersPath() {
    return path.join(this.root(), 'counters.json');
  }

  loadCounters() {
    if (this.counters) return this.counters;
    let c = null;
    try {
      if (fs.existsSync(this.countersPath()))
        c = JSON.parse(fs.readFileSync(this.countersPath(), 'utf8'));
    } catch (err) {
      console.warn('[dapps/files] counters unreadable:', err?.message || err);
    }
    this.counters = {
      private: Object.assign(bucket(), c?.private || {}),
      shared: {
        web: Object.assign(bucket(), c?.shared?.web || {}),
        dev: Object.assign(bucket(), c?.shared?.dev || {}),
      },
      privateTombstones: Array.isArray(c?.privateTombstones) ? c.privateTombstones : [],
      sharedDevWipe: Boolean(c?.sharedDevWipe),
    };
    return this.counters;
  }

  /** Recomputes the counters of every loaded root and writes the file. */
  saveCounters() {
    const c = this.loadCounters();
    if (this.index.private) {
      c.private = bucket();
      for (const key of Object.keys(this.index.private)) {
        c.private[key] = sumBucket(this.index.private[key]);
      }
    }
    if (this.index.shared) {
      for (const realm of ['web', 'dev']) {
        c.shared[realm] = bucket();
        for (const author of Object.keys(this.index.shared[realm])) {
          c.shared[realm][author] = sumBucket(this.index.shared[realm][author]);
        }
      }
    }
    const p = this.countersPath();
    const tmp = `${p}.${process.pid}.tmp`;
    try {
      fs.mkdirSync(this.root(), { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify(c));
      fs.renameSync(tmp, p);
    } catch (err) {
      console.warn('[dapps/files] counters not saved:', err?.message || err);
    }
  }

  /** Folders removed while the private index was unreadable are dropped from it now. */
  applyPrivateTombstones() {
    const c = this.loadCounters();
    if (!c.privateTombstones.length) return;
    for (const key of c.privateTombstones) delete this.index.private[key];
    c.privateTombstones = [];
    this.saveIndex('private');
  }

  applySharedTombstones() {
    const c = this.loadCounters();
    if (!c.sharedDevWipe) return;
    for (const files of Object.values(this.index.shared.dev)) {
      for (const e of Object.values(files)) this.unlinkBlob(e.blob);
    }
    this.index.shared.dev = bucket();
    c.sharedDevWipe = false;
    this.saveIndex('shared');
  }

  blobPath(rel) {
    return path.join(this.root(), rel);
  }

  keyForRel(rel) {
    const root = rel.startsWith('private') ? 'private' : 'shared';
    const key = this.keys[root] || identityKeys.keyFor(root);
    if (!key) throw E.unauthorized('locked');
    return key;
  }

  /** Seals `bytes` into the blob at `rel`; resolves to their CID. */
  async writeBlob(rel, bytes) {
    const key = this.keyForRel(rel);
    try {
      return await blobs.seal(key, bytes, rel, this.blobPath(rel));
    } catch (err) {
      throw ioError(err);
    }
  }

  async readBlob(rel) {
    const key = this.keyForRel(rel);
    try {
      return await blobs.open(key, rel, this.blobPath(rel));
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
    this.ensureOpen('private');
    if (!this.index.private[key] && create) this.index.private[key] = bucket();
    return this.index.private[key] || null;
  }

  sharedPool(realm) {
    this.ensureOpen('shared');
    return this.index.shared[realm === 'dev' ? 'dev' : 'web'];
  }

  sharedAuthor(realm, author, create) {
    const pool = this.sharedPool(realm);
    if (!pool[author] && create) pool[author] = bucket();
    return pool[author] || null;
  }

  // ---- accounting (from the index when loaded, else the plain counters) ----

  privateUsage(key) {
    if (this.index.private) return sumBucket(this.index.private[key]);
    const c = this.loadCounters().private[key];
    return { used: c?.used || 0, count: c?.count || 0 };
  }

  sharedUsage(realm, author) {
    const r = realm === 'dev' ? 'dev' : 'web';
    if (this.index.shared) return sumBucket(this.index.shared[r][author]);
    const c = this.loadCounters().shared[r][author];
    return { used: c?.used || 0, count: c?.count || 0 };
  }

  poolUsage(realm) {
    const r = realm === 'dev' ? 'dev' : 'web';
    const perAuthor = this.index.shared
      ? Object.values(this.index.shared[r]).map(sumBucket)
      : Object.values(this.loadCounters().shared[r]);
    let used = 0;
    let count = 0;
    for (const a of perAuthor) {
      used += a?.used || 0;
      count += a?.count || 0;
    }
    return { used, count };
  }

  /** §8.2: works whatever the vault's state, from the counters when a root is unreadable. */
  quotaFor(ctx, root) {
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

  /** `author` as a query names it: a key, `user`, `agent`, or `self` for the caller (§4). */
  resolveAuthor(ctx, author) {
    if (author === undefined || author === null || author === 'self') return ctx.key;
    return String(author);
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
    // The grant is broad (§3): any author's file, by { author, name }.
    const a = this.resolveAuthor(ctx, author);
    const e = (this.sharedAuthor(ctx.realm, a, false) || {})[name];
    if (!e) throw E.invalidParams('not_found');
    return { entry: e, author: a, row };
  }

  // ---- methods -----------------------------------------------------------

  /**
   * The type-named query rule (providers/files.md §4): a shared `list` or
   * `subscribe` names non-empty `types` (exact or one-family patterns, never
   * the all-types pattern) unless it is the dapp's own files (`author: "self"`). Throws
   * `invalid_params` for a malformed list and `types_required` for a missing
   * one. Returns the validated patterns or null.
   */
  checkQueryTypes(root, types, author) {
    if (types !== undefined) {
      if (!Array.isArray(types) || types.some((t) => typeof t !== 'string'))
        throw E.invalidParams('invalid_params', undefined, 'types must be an array of strings');
      for (const t of types) {
        if (t === '*/*') {
          if (root === 'shared' && author !== 'self') throw E.invalidParams('types_required');
          throw E.invalidParams('invalid_params', undefined, '*/* is not a MIME pattern');
        }
        if (!MIME_PATTERN_RE.test(t))
          throw E.invalidParams('invalid_params', undefined, `${t} is not a MIME pattern`);
      }
    }
    if (root === 'shared' && author !== 'self' && (!types || !types.length))
      throw E.invalidParams('types_required');
    return types && types.length ? types : null;
  }

  list(ctx, params = {}) {
    const { root, prefix, suffix, types, author, cursor } = params;
    this.requireRoot(root);
    this.readRow(ctx, root);
    let limit = params.limit === undefined ? LIMITS.LIST_DEFAULT : Number(params.limit);
    if (!Number.isInteger(limit) || limit < 1) throw E.invalidParams('invalid_params');
    limit = Math.min(limit, LIMITS.LIST_MAX);
    const patterns = this.checkQueryTypes(root, types, author);
    if (prefix !== undefined && typeof prefix !== 'string') throw E.invalidParams('invalid_params');
    if (suffix !== undefined && typeof suffix !== 'string') throw E.invalidParams('invalid_params');
    const items = [];
    const pushIf = (entry, a) => {
      if (prefix && !entry.name.startsWith(prefix)) return;
      if (suffix && !entry.name.endsWith(suffix)) return;
      if (patterns && !matchesAnyPattern(entry.type, patterns)) return;
      items.push(publicEntry(entry, a));
    };
    if (root === 'private') {
      for (const e of Object.values(this.privateFolder(ctx.key, false) || {})) pushIf(e);
    } else {
      const pool = this.sharedPool(ctx.realm);
      const authors =
        author === undefined || author === null
          ? Object.keys(pool)
          : [this.resolveAuthor(ctx, author)];
      for (const a of authors) {
        for (const e of Object.values(pool[a] || {})) pushIf(e, a);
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
      // The same bytes keep their publication records: the references still serve them.
      publications: existing && existing.cid === cid ? existing.publications || {} : {},
      blob: rel,
    };
    files[name] = entry;
    this.saveIndex(root);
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
    let bucketNow;
    try {
      bucketNow = this.bucketFor(ctx, 'shared', false) || {};
    } catch {
      return null;
    }
    const replaced = typeof name === 'string' && bucketNow[name] ? bucketNow[name].size : 0;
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
    this.saveIndex(root);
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
    // §8.6: rename keeps the publication records.
    const next = { ...entry, name: to, blob: rel, mtime: Date.now() };
    delete after[from];
    after[to] = next;
    this.saveIndex(root);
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
      // §8.6: a copy keeps the source's publication records (the same bytes).
      publications: { ...(src.entry.publications || {}) },
      blob: rel,
    };
    files[to.name] = entry;
    this.saveIndex(to.root);
    const author = to.root === 'shared' ? ctx.key : undefined;
    this.changed(ctx, to.root, author, entry, existing ? 'modified' : 'created');
    return publicEntry(entry, author);
  }

  /**
   * providers/files.md §8.6: a dapp-reported publication record on its own
   * file, `verified: false`, one per provider, replaced by a later one.
   */
  setPublication(ctx, { root, name, provider, ref } = {}) {
    this.requireRoot(root);
    this.requireName(name);
    this.writeRow(ctx, root);
    const spec = typeof provider === 'string' ? PUBLICATION_PROVIDERS[provider] : null;
    if (!spec) throw E.invalidParams('unknown_provider');
    if (!spec.isRef(ref)) throw E.invalidParams('invalid_reference');
    const files =
      root === 'private'
        ? this.privateFolder(ctx.key, false)
        : this.sharedAuthor(ctx.realm, ctx.key, false);
    const entry = files ? files[name] : null;
    if (!entry) throw E.invalidParams('not_found');
    if (!entry.publications) entry.publications = {};
    entry.publications[provider] = { ref: spec.normalise(ref), at: Date.now(), verified: false };
    this.saveIndex(root);
    const author = root === 'shared' ? ctx.key : undefined;
    this.changed(ctx, root, author, entry, 'published', {
      publication: { ...entry.publications[provider], provider },
    });
    return publicEntry(entry, author);
  }

  getQuota(ctx, { root } = {}) {
    this.requireRoot(root);
    return this.quotaFor(ctx, root);
  }

  // ---- verified publication records (providers/files.md §8.6) ---------------

  /**
   * Writes `provider`'s record, `verified: true`, on every file of `key`
   * (either root, authored by it) whose CID matches: the provider's own
   * main-process publish path saw the bytes. A root whose key is not in
   * memory is skipped (providers/swarm.md §10 item 5).
   */
  markPublishedByCid(key, cid, ref, provider = 'swarm') {
    const spec = PUBLICATION_PROVIDERS[provider];
    if (!spec || !spec.isRef(ref)) return [];
    const realm = key.startsWith('dev:') ? 'dev' : 'web';
    const hits = [];
    const stamp = { ref: spec.normalise(ref), at: Date.now(), verified: true };
    for (const root of ROOTS) {
      if (!this.readable(root)) continue;
      let files;
      try {
        files =
          root === 'private'
            ? this.privateFolder(key, false)
            : this.sharedAuthor(realm, key, false);
      } catch {
        continue;
      }
      for (const e of Object.values(files || {})) {
        if (e.cid !== cid) continue;
        if (!e.publications) e.publications = {};
        e.publications[provider] = { ...stamp };
        hits.push({ root, entry: e });
      }
      if (hits.some((h) => h.root === root)) this.saveIndex(root);
    }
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
        publication: { ...h.entry.publications[provider], provider },
      });
    }
    return hits.map((h) => h.entry.name);
  }

  // ---- user operations (freedom://files, removal) ---------------------------

  /** Every shared file of a realm with its author, for the explorer. */
  userListShared(realm = 'web') {
    const pool = this.sharedPool(realm);
    const out = [];
    for (const [author, files] of Object.entries(pool)) {
      for (const e of Object.values(files)) out.push({ ...publicEntry(e, author), ctime: e.ctime });
    }
    return out;
  }

  /**
   * Private folders: usage per dapp key, from the index when the private
   * key is in memory and from the plain counters otherwise (§10.5), with
   * whether the contents can be opened right now.
   */
  userListPrivate() {
    const readable = this.readable('private');
    const keys = readable
      ? (this.ensureOpen('private'), Object.keys(this.index.private))
      : Object.keys(this.loadCounters().private).filter(
          (k) => !this.loadCounters().privateTombstones.includes(k)
        );
    return keys.map((key) => ({ key, ...this.privateUsage(key), readable }));
  }

  userListPrivateFiles(key) {
    return Object.values(this.privateFolder(key, false) || {}).map((e) => ({
      ...publicEntry(e),
      ctime: e.ctime,
    }));
  }

  usageFor(key) {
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
    let privateTotal = 0;
    const keys = this.index.private
      ? Object.keys(this.index.private)
      : Object.keys(this.loadCounters().private);
    for (const key of keys) {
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
    const files = this.sharedAuthor(realm, author, false);
    const entry = files ? files[name] : null;
    if (!entry) return false;
    delete files[name];
    if (Object.keys(files).length === 0) delete this.sharedPool(realm)[author];
    this.saveIndex('shared');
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
    const files = this.privateFolder(key, false);
    const entry = files ? files[name] : null;
    if (!entry) return false;
    delete files[name];
    this.saveIndex('private');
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
      publications: {},
      blob: rel,
    };
    files[name] = entry;
    this.saveIndex('shared');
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
      publications: {},
      blob: rel,
    };
    files[name] = entry;
    this.saveIndex('shared');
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
    const entry = (this.sharedAuthor(realm, author, false) || {})[name];
    return entry ? publicEntry(entry, author) : null;
  }

  /** Decrypted bytes of a file for export. */
  async userReadShared(realm, author, name) {
    const entry = (this.sharedAuthor(realm, author, false) || {})[name];
    if (!entry) return null;
    return { entry: publicEntry(entry, author), bytes: await this.readBlob(entry.blob) };
  }

  async userReadPrivate(key, name) {
    const entry = (this.privateFolder(key, false) || {})[name];
    if (!entry) return null;
    return { entry: publicEntry(entry), bytes: await this.readBlob(entry.blob) };
  }

  /**
   * Unlinks a dapp's private folder (removal, §8.4). While the private index
   * is unreadable (the vault locked or sealed) the folder's blobs go now and
   * the index entry is dropped the next time the index loads (a tombstone,
   * §6.11: no per-file events, the dapp finds it empty after unlock).
   */
  removePrivateFolder(key) {
    const realm = key.startsWith('dev:') ? 'dev' : 'web';
    if (!this.readable('private')) {
      const c = this.loadCounters();
      const had = c.private[key] ? c.private[key].count : 0;
      if (!c.private[key] && !fs.existsSync(path.join(this.root(), 'private', sha256hex(key))))
        return 0;
      delete c.private[key];
      if (!c.privateTombstones.includes(key)) c.privateTombstones.push(key);
      this.saveCounters();
      this.rmPrivateDir(key);
      return had;
    }
    const files = this.privateFolder(key, false);
    if (!files) return 0;
    const entries = Object.values(files);
    delete this.index.private[key];
    this.saveIndex('private');
    for (const e of entries) this.unlinkBlob(e.blob);
    this.rmPrivateDir(key);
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

  rmPrivateDir(key) {
    try {
      fs.rmSync(path.join(this.root(), 'private', sha256hex(key)), {
        recursive: true,
        force: true,
      });
    } catch {
      /* best effort */
    }
  }

  /** Deletes every shared file authored by `key` (removal, when the user asks). */
  removeSharedByAuthor(key) {
    const realm = key.startsWith('dev:') ? 'dev' : 'web';
    const files = this.sharedAuthor(realm, key, false);
    if (!files) return 0;
    const entries = Object.values(files);
    delete this.sharedPool(realm)[key];
    this.saveIndex('shared');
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

  /**
   * Wipes every dev-realm folder and the dev pool (§3.6). Never gated by the
   * vault (§6.11): a root whose index is unreadable is wiped through its
   * tombstone when it next loads.
   */
  wipeDev() {
    const privateKeys = this.readable('private')
      ? (this.ensureOpen('private'), Object.keys(this.index.private))
      : Object.keys(this.loadCounters().private);
    for (const key of privateKeys) {
      if (key.startsWith('dev:')) this.removePrivateFolder(key);
    }
    if (this.readable('shared')) {
      this.ensureOpen('shared');
      for (const files of Object.values(this.index.shared.dev)) {
        for (const e of Object.values(files)) this.unlinkBlob(e.blob);
      }
      this.index.shared.dev = bucket();
      this.saveIndex('shared');
    } else {
      const c = this.loadCounters();
      c.shared.dev = bucket();
      c.sharedDevWipe = true;
      this.saveCounters();
      try {
        fs.rmSync(path.join(this.root(), 'shared', 'dev'), { recursive: true, force: true });
      } catch {
        /* best effort */
      }
    }
  }

  /**
   * §6.11: a root left by a previous identity is deleted whole from the
   * explorer; the host wipes nothing on its own.
   */
  purgePreviousIdentity(root) {
    this.requireRoot(root);
    if (!this.undecryptable[root]) return false;
    try {
      fs.rmSync(this.indexPath(root), { force: true });
      fs.rmSync(path.join(this.root(), root), { recursive: true, force: true });
    } catch (err) {
      throw ioError(err);
    }
    const c = this.loadCounters();
    if (root === 'private') {
      c.private = bucket();
      c.privateTombstones = [];
    } else {
      c.shared = { web: bucket(), dev: bucket() };
      c.sharedDevWipe = false;
    }
    this.saveCounters();
    this.undecryptable[root] = false;
    this.index[root] = null;
    return true;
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
      ...extra,
    });
  }

  _reset() {
    this.index = { private: null, shared: null };
    this.keys = { private: null, shared: null };
    this.undecryptable = { private: false, shared: false };
    this.counters = null;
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

function sumBucket(files) {
  let used = 0;
  let count = 0;
  for (const e of Object.values(files || {})) {
    used += e.size;
    count++;
  }
  return { used, count };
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

module.exports = { filesService, FilesService, LIMITS, PUBLICATION_PROVIDERS, MIME_PATTERN_RE };
