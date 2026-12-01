/**
 * Plaintext copies of pool files, made at the user's own request in
 * freedom://files and kept for as short a time as the request needs.
 *
 * The pool is encrypted at rest, and two actions of a file's row need its
 * bytes in the clear, in a file of their own:
 *
 *   - **Publish to Swarm** stages the file for freedom://publish. The files
 *     page is handed an opaque id, never a path; the publish page trades the
 *     id for the file's name and size, and for the upload itself once the
 *     user presses Publish. An id is:
 *       - single use: redeeming it removes it, whether or not the publish works;
 *       - short-lived: it expires STAGED_TTL_MS after it was made;
 *       - bound to the kind of page it was made for (`page`): a lookup from
 *         any other page finds nothing, and a redeem from one spends it.
 *   - **Copy** puts the file on the system clipboard as a file. The clipboard
 *     holds a reference, not the bytes, so that copy stays until the next
 *     Copy replaces it or the app quits.
 *
 * Every copy is the only file of a fresh directory (mode 0700) under one
 * per-launch directory in the profile's temp area, named by the file's
 * portable name, mode 0600. Used and expired copies are deleted at once, and
 * all of them when the app quits; what a crash left is deleted by the next
 * launch's first copy.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { portableName } = require('./dapp-export');

// Between **Publish to Swarm** and **Publish** there is one look at a name
// and a size; ten minutes covers a readiness check and a setup detour.
const STAGED_TTL_MS = 10 * 60 * 1000;
const ROOT_PREFIX = 'dapp-files';
// The kind of page a staged file is for.
const PUBLISH_PAGE = 'publish';

/** This launch's directory in the profile's temp area; an earlier launch's is deleted first. */
function profileRoot() {
  const { getProfileTempDir, createProfileTempDir } = require('../profile-paths');
  const parent = getProfileTempDir();
  // One profile runs in one process (profile-lock.js), so a directory with
  // this prefix that is not ours was left by a launch that did not quit cleanly.
  for (const name of fs.readdirSync(parent)) {
    if (!name.startsWith(`${ROOT_PREFIX}-`)) continue;
    fs.rmSync(path.join(parent, name), { recursive: true, force: true });
  }
  return createProfileTempDir(ROOT_PREFIX);
}

function createPlainCopies({
  now = () => Date.now(),
  ttlMs = STAGED_TTL_MS,
  makeRoot = profileRoot,
} = {}) {
  let root = null;
  let timer = null;
  let onClipboard = null;
  const staged = new Map();

  const rootDir = () => {
    if (!root || !fs.existsSync(root)) root = makeRoot();
    return root;
  };

  const removeDir = (dir) => {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* already gone, or the quit sweep takes it */
    }
  };

  /** Writes `bytes` as the one file of a fresh directory; resolves `{ dir, path }`. */
  function writeCopy(name, bytes) {
    if (!Buffer.isBuffer(bytes)) throw new Error('bytes are required');
    if (typeof name !== 'string' || !name) throw new Error('name is required');
    const dir = fs.mkdtempSync(path.join(rootDir(), 'f-'));
    const file = path.join(dir, portableName(name));
    try {
      fs.writeFileSync(file, bytes, { mode: 0o600, flag: 'wx' });
    } catch (err) {
      removeDir(dir);
      throw err;
    }
    return { dir, path: file };
  }

  function sweep() {
    const t = now();
    for (const [id, entry] of staged) {
      if (entry.expiresAt > t) continue;
      staged.delete(id);
      removeDir(entry.dir);
    }
  }

  // An expired copy is deleted when it expires, not at the next lookup.
  function arm() {
    if (timer || staged.size === 0) return;
    timer = setTimeout(() => {
      timer = null;
      sweep();
      arm();
    }, ttlMs + 50);
    timer.unref?.();
  }

  /** Stages a pool file for `page`; returns the id that names it. */
  function stage({ bytes, name, type = null, author = null, realm = 'web', cid = null, page }) {
    if (typeof page !== 'string' || !page) throw new Error('page is required');
    sweep();
    const copy = writeCopy(name, bytes);
    const id = crypto.randomBytes(32).toString('hex');
    staged.set(id, {
      id,
      dir: copy.dir,
      path: copy.path,
      name,
      size: bytes.length,
      type,
      author,
      realm,
      cid,
      page,
      expiresAt: now() + ttlMs,
    });
    arm();
    return id;
  }

  const lookup = (id, page) => {
    sweep();
    const entry = typeof id === 'string' ? staged.get(id) : undefined;
    return entry && entry.page === page ? entry : null;
  };

  /** What `id` names, for the page it was made for: `{ name, size }`, or null. Spends nothing. */
  function describe(id, { page } = {}) {
    const entry = lookup(id, page);
    return entry ? { name: entry.name, size: entry.size } : null;
  }

  /**
   * Trades `id` for its entry (`path` included), once. Returns the entry or
   * `{ error }`. The id is spent on any redeem that finds it, so an attempt
   * from the wrong kind of page cannot be retried either; the caller deletes
   * a redeemed entry's file with `release` when it is done with it.
   */
  function redeem(id, { page } = {}) {
    sweep();
    const entry = typeof id === 'string' ? staged.get(id) : undefined;
    if (!entry) return { error: 'invalid' };
    staged.delete(id);
    if (entry.page !== page) {
      removeDir(entry.dir);
      return { error: 'invalid' };
    }
    return { ...entry };
  }

  /** Deletes a redeemed entry's file. */
  function release(entry) {
    if (entry && typeof entry.dir === 'string') removeDir(entry.dir);
  }

  /** The user cancelled: the staged file goes. */
  function discard(id, { page } = {}) {
    const entry = lookup(id, page);
    if (!entry) return false;
    staged.delete(id);
    removeDir(entry.dir);
    return true;
  }

  /**
   * A copy for the system clipboard. `keep()` once the clipboard names it:
   * the copy it named before is deleted. `drop()` when the clipboard refused.
   */
  function clipboardCopy({ bytes, name }) {
    const copy = writeCopy(name, bytes);
    return {
      path: copy.path,
      keep() {
        const previous = onClipboard;
        onClipboard = copy;
        if (previous && previous.dir !== copy.dir) removeDir(previous.dir);
      },
      drop() {
        removeDir(copy.dir);
      },
    };
  }

  /** The app is quitting: every copy goes, and this launch's directory with them. */
  function clear() {
    if (timer) clearTimeout(timer);
    timer = null;
    for (const entry of staged.values()) removeDir(entry.dir);
    staged.clear();
    if (onClipboard) removeDir(onClipboard.dir);
    onClipboard = null;
    if (root) removeDir(root);
    root = null;
  }

  return {
    stage,
    describe,
    redeem,
    release,
    discard,
    clipboardCopy,
    clear,
    size: () => staged.size,
    clipboardPath: () => (onClipboard ? onClipboard.path : null),
  };
}

const plainCopies = createPlainCopies();

module.exports = { plainCopies, createPlainCopies, STAGED_TTL_MS, PUBLISH_PAGE, ROOT_PREFIX };
