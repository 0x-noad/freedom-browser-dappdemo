/**
 * Per-dapp activity log (SPEC.md §6.12): every write and every action that
 * ran under always-allow, with time, action, target and size. A ring buffer
 * of 1 000 entries or 30 days per dapp key, shown on the details page with
 * Clear, never readable by pages. The Freedom Agent's own log is kept the
 * same way under the `agent` key.
 *
 * The logs are encrypted under the files key (§8.1): readable once the vault
 * is unsealed, through every later lock, and unreadable while sealed, when
 * the surfaces show Unlock in their place. Safe entries carry no key names,
 * so nothing a locked safe holds is readable here. One file per log, so Clear
 * needs no key and touches no other dapp's entries. An entry recorded while
 * sealed waits in memory and is written at the next unseal. A log another
 * recovery phrase encrypted is dropped (§6.11).
 */

const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { encrypt, decrypt } = require('./files-blob');
const { writeAtomic } = require('./identity-store');
const identityKeys = require('./identity-keys');

const MAX_ENTRIES = 1000;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const DIR = 'dapp-activity';

const cache = new Map();
let cacheId = null;
let watching = false;
// Entries recorded while sealed, per dapp key, oldest first.
const waiting = new Map();

function filePath(key) {
  const name = crypto.createHash('sha256').update(key).digest('hex');
  return path.join(app.getPath('userData'), DIR, `${name}.enc`);
}

const aad = (key) => `activity/${key}`;

function watch() {
  if (watching) return;
  watching = true;
  identityKeys.onChange(sync);
}

function sync() {
  const id = identityKeys.storeIdFor('files');
  if (id !== cacheId) {
    cache.clear();
    cacheId = id;
  }
  if (!id) return;
  for (const [key, entries] of [...waiting]) {
    waiting.delete(key);
    append(key, entries);
  }
}

/** True while the logs can be read (§6.12): the files key is in memory. */
function readable() {
  watch();
  if (!identityKeys.keyFor('files')) return false;
  sync();
  return true;
}

function load(key) {
  if (!readable()) throw new Error('locked');
  if (cache.has(key)) return cache.get(key);
  let entries = [];
  try {
    const p = filePath(key);
    if (fs.existsSync(p)) {
      const parsed = JSON.parse(
        decrypt(identityKeys.keyFor('files'), fs.readFileSync(p), aad(key)).toString('utf8')
      );
      if (Array.isArray(parsed)) entries = parsed;
    }
  } catch (err) {
    // Another identity's, or damaged: the next entry starts it afresh.
    console.warn('[dapps] activity log dropped:', err?.message || err);
  }
  cache.set(key, entries);
  return entries;
}

function prune(entries, now) {
  const cutoff = now - MAX_AGE_MS;
  const out = entries.filter((e) => e && typeof e.t === 'number' && e.t >= cutoff);
  return out.length > MAX_ENTRIES ? out.slice(out.length - MAX_ENTRIES) : out;
}

function append(key, entries) {
  const next = prune([...load(key), ...entries], Date.now());
  cache.set(key, next);
  try {
    const sealed = encrypt(
      identityKeys.keyFor('files'),
      Buffer.from(JSON.stringify(next), 'utf8'),
      aad(key)
    );
    writeAtomic(filePath(key), sealed);
  } catch (err) {
    console.error('[dapps] failed to save the activity log:', err?.message || err);
  }
}

/**
 * @param {string} key dapp key
 * @param {{ action: string, target?: string, size?: number, auto?: boolean, provider?: string, detail?: string }} entry
 */
function record(key, entry) {
  const stamped = { t: Date.now(), ...entry };
  if (readable()) append(key, [stamped]);
  else waiting.set(key, [...(waiting.get(key) || []), stamped]);
}

/** The log, newest first; throws while sealed. */
function get(key) {
  return prune(load(key), Date.now()).slice().reverse();
}

/** Never gated (§6.11). */
function clear(key) {
  waiting.delete(key);
  cache.delete(key);
  try {
    fs.rmSync(filePath(key), { force: true });
  } catch (err) {
    console.warn('[dapps] activity log not cleared:', err?.message || err);
  }
}

function _reset() {
  cache.clear();
  waiting.clear();
  cacheId = null;
}

module.exports = { record, get, clear, readable, watch, MAX_ENTRIES, MAX_AGE_MS, _reset };
