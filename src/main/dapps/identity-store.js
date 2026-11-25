/**
 * Where a provider's encrypted store lives (SPEC.md §6.11, §8.1): one
 * directory per recovery phrase under `<userData>/<dirName>/`, named by the
 * store id of its key (identity-keys.js). `current.json` records the id last
 * opened, so usage figures show while the vault is sealed; every other
 * directory was encrypted under a previous identity, unreadable but whole,
 * and is read again if its phrase is imported back.
 *
 * Everything kept in clear beside the data goes through `readPlain` and
 * `writePlain`: the counters (figures keyed by dapp key, never names) and the
 * removals waiting for the next unseal.
 */

const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const { encrypt, decrypt } = require('./files-blob');
const { E } = require('./errors');
const identityKeys = require('./identity-keys');

const ID_RE = /^[0-9a-f]{16}$/;

/** A fixed message to the page; the system's own text (it carries paths) goes to the log only. */
function ioError(err) {
  console.warn('[dapps] store I/O error:', err?.message || err);
  if (err?.code === 'ENOSPC') return E.internal('disk_full', 'The disk is full');
  return E.internal('io_error', 'The store could not complete the operation');
}

function writeAtomic(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

class IdentityStore {
  /**
   * @param {string} dirName under userData
   * @param {'safe'|'files'} store the key it is encrypted under
   */
  constructor(dirName, store) {
    this.dirName = dirName;
    this.store = store;
    this.recorded = undefined;
  }

  root() {
    return path.join(app.getPath('userData'), this.dirName);
  }

  key() {
    return identityKeys.keyFor(this.store);
  }

  /** The key, or the `4100` a call without it gets. */
  requireKey() {
    const key = this.key();
    if (!key) throw E.unauthorized(identityKeys.getState().exists ? 'locked' : 'no_identity');
    return key;
  }

  /** The id last opened, remembered across sessions; null before any store exists. */
  recordedId() {
    if (this.recorded === undefined) {
      const id = this.readPlain('current.json')?.id;
      this.recorded = ID_RE.test(id || '') ? id : null;
    }
    return this.recorded;
  }

  /** The id the store answers for now: the live key's, else the one last opened. */
  currentId() {
    const live = identityKeys.storeIdFor(this.store);
    if (!live) return this.recordedId();
    if (live !== this.recordedId()) {
      this.recorded = live;
      try {
        this.writePlain('current.json', { id: live });
      } catch (err) {
        console.warn('[dapps] current store id not recorded:', err?.message || err);
      }
    }
    return live;
  }

  /** The current store's directory, or null when there is none yet. */
  dir() {
    const id = this.currentId();
    return id ? path.join(this.root(), id) : null;
  }

  /** The ids of stores other recovery phrases encrypted. */
  previousIds() {
    const current = this.currentId();
    if (!current) return [];
    let names;
    try {
      names = fs.readdirSync(this.root());
    } catch {
      return [];
    }
    return names.filter((n) => ID_RE.test(n) && n !== current);
  }

  readPlain(rel) {
    try {
      return JSON.parse(fs.readFileSync(path.join(this.root(), rel), 'utf8'));
    } catch {
      return null;
    }
  }

  writePlain(rel, value) {
    writeAtomic(path.join(this.root(), rel), JSON.stringify(value));
  }

  /** Opens an encrypted JSON file; null when absent, `store_unavailable` when damaged. */
  readSealed(file, aad) {
    const key = this.requireKey();
    if (!fs.existsSync(file)) return null;
    try {
      return JSON.parse(decrypt(key, fs.readFileSync(file), aad).toString('utf8'));
    } catch (err) {
      console.error('[dapps] store unreadable:', err?.message || err);
      throw E.unavailable('store_unavailable');
    }
  }

  writeSealed(file, aad, value) {
    const key = this.requireKey();
    try {
      writeAtomic(file, encrypt(key, Buffer.from(JSON.stringify(value), 'utf8'), aad));
    } catch (err) {
      throw ioError(err);
    }
  }

  remove(target) {
    if (!target) return;
    try {
      fs.rmSync(target, { recursive: true, force: true });
    } catch (err) {
      console.warn('[dapps] removal failed:', err?.message || err);
    }
  }

  reset() {
    this.recorded = undefined;
  }
}

module.exports = { IdentityStore, ioError, writeAtomic };
