/**
 * Per-dapp activity log (SPEC.md §6.12): every write and every action that
 * ran under always-allow, with time, action, target and size. A ring buffer
 * of 1 000 entries or 30 days per dapp key, shown on the details page with
 * Clear, never readable by pages. The Freedom Agent's own log shares the
 * file under the `agent` key.
 *
 * Both logs are stored under the **shared** data key (SPEC.md §6.12, §8.1):
 * readable once the vault is unsealed, through every later lock, and
 * unreadable while sealed, when the surfaces show Unlock in their place.
 * An entry recorded while the key is not in memory waits in memory and is
 * written when it arrives; Clear works at any time, since it needs no key.
 */

const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const { encrypt, decrypt } = require('./files-blob');
const identityKeys = require('./identity-keys');

const MAX_ENTRIES = 1000;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const FILE = 'dapp-activity.shared.enc';
const AAD = 'activity/shared/1';
// The clear-text log one build of this branch kept; read once, re-saved
// under the key, then removed.
const LEGACY_PLAIN = 'dapp-activity.json';

let cache = null;
let cacheKey = null;
let watching = false;
// Entries recorded while the key was not in memory, oldest first.
const pending = [];

function filePath() {
  return path.join(app.getPath('userData'), FILE);
}

function makeDefault() {
  return { version: 2, log: {} };
}

function key() {
  return identityKeys.keyFor('shared');
}

function watch() {
  if (watching) return;
  watching = true;
  identityKeys.onChange(() => {
    const k = key();
    // A different identity (or none): forget what the last one could read.
    if (cache && (!k || !cacheKey || !k.equals(cacheKey))) {
      cache = null;
      cacheKey = null;
    }
    if (k && pending.length) flushPending();
  });
}

/** True while the log can be read: the shared key is in memory (§6.12). */
function readable() {
  watch();
  return key() !== null;
}

function load() {
  watch();
  const k = key();
  if (!k) throw new Error('locked');
  if (cache && cacheKey && cacheKey.equals(k)) return cache;
  const p = filePath();
  const legacy = path.join(app.getPath('userData'), LEGACY_PLAIN);
  let migrated = false;
  try {
    if (fs.existsSync(p)) {
      cache = JSON.parse(decrypt(k, fs.readFileSync(p), AAD).toString('utf8'));
    } else if (fs.existsSync(legacy)) {
      cache = JSON.parse(fs.readFileSync(legacy, 'utf-8'));
      migrated = true;
    } else {
      cache = makeDefault();
    }
  } catch (err) {
    // Written by another identity, or unreadable: start afresh; the file is
    // replaced on the next save.
    console.error('[dapps] failed to load the activity log:', err?.message || err);
    cache = makeDefault();
  }
  if (!cache.log || typeof cache.log !== 'object') cache.log = {};
  cacheKey = k;
  if (migrated) {
    save();
    try {
      fs.unlinkSync(legacy);
    } catch {
      /* leave it */
    }
  }
  return cache;
}

function save() {
  if (!cache || !cacheKey) return;
  const p = filePath();
  const tmp = `${p}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(tmp, encrypt(cacheKey, Buffer.from(JSON.stringify(cache), 'utf8'), AAD));
    fs.renameSync(tmp, p);
  } catch (err) {
    console.error('[dapps] failed to save the activity log:', err?.message || err);
  }
}

function prune(entries, now) {
  const cutoff = now - MAX_AGE_MS;
  let out = entries.filter((e) => e && typeof e.t === 'number' && e.t >= cutoff);
  if (out.length > MAX_ENTRIES) out = out.slice(out.length - MAX_ENTRIES);
  return out;
}

function append(data, dappKey, entry, now) {
  const list = data.log[dappKey] || [];
  list.push(entry);
  data.log[dappKey] = prune(list, now);
}

function flushPending() {
  let data;
  try {
    data = load();
  } catch {
    return;
  }
  const now = Date.now();
  for (const { key: dappKey, entry } of pending.splice(0)) append(data, dappKey, entry, now);
  save();
}

/**
 * @param {string} dappKey dapp key
 * @param {{ action: string, target?: string, size?: number, auto?: boolean, provider?: string, detail?: string }} entry
 */
function record(dappKey, entry) {
  const now = Date.now();
  const stamped = { t: now, ...entry };
  if (!readable()) {
    pending.push({ key: dappKey, entry: stamped });
    return;
  }
  const data = load();
  append(data, dappKey, stamped, now);
  save();
}

/** The log, newest first; throws `locked` while the shared key is not in memory. */
function get(dappKey) {
  const list = load().log[dappKey] || [];
  return prune(list, Date.now()).slice().reverse();
}

/** Clear is never gated (§6.11): with the key the entry goes; without it, the whole file. */
function clear(dappKey) {
  for (let i = pending.length - 1; i >= 0; i--)
    if (pending[i].key === dappKey) pending.splice(i, 1);
  if (!readable()) {
    try {
      fs.rmSync(filePath(), { force: true });
    } catch {
      /* best effort */
    }
    cache = null;
    cacheKey = null;
    return;
  }
  const data = load();
  delete data.log[dappKey];
  save();
}

function _reset() {
  cache = null;
  cacheKey = null;
  pending.length = 0;
}

module.exports = { record, get, clear, readable, MAX_ENTRIES, MAX_AGE_MS, _reset };
