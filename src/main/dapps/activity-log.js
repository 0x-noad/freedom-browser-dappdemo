/**
 * Per-dapp activity log (SPEC.md §6.12): every write and every action that
 * ran under always-allow, with time, action, target and size. A ring buffer
 * of 1 000 entries or 30 days per dapp key, shown on the details page with
 * Clear, never readable by pages.
 *
 * Targets name private files, so the log is kept under the Files data key
 * (`dapp-activity.enc`, the same envelope as the encrypted index): on disk a
 * private folder's names appear nowhere in clear (SPEC.md §8.1,
 * providers/files.md §8.7). Without a data key the log is kept in memory for
 * the session and nothing is written.
 */

const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const cryptoStore = require('./crypto-store');

const MAX_ENTRIES = 1000;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const FILE = 'dapp-activity.enc';
const AAD = 'activity';

let cache = null;

function filePath() {
  return path.join(app.getPath('userData'), FILE);
}

function makeDefault() {
  return { version: 1, log: {} };
}

function dataKey() {
  try {
    return cryptoStore.getProfileKey();
  } catch {
    return null;
  }
}

// The log an earlier build of this branch kept in clear; read once, then
// removed after the first encrypted save.
const LEGACY_FILE = 'dapp-activity.json';

function load() {
  if (cache !== null) return cache;
  const key = dataKey();
  let legacy = false;
  try {
    const p = filePath();
    const legacyPath = path.join(app.getPath('userData'), LEGACY_FILE);
    if (key && fs.existsSync(p)) {
      cache = JSON.parse(cryptoStore.decrypt(key, fs.readFileSync(p), AAD).toString('utf8'));
    } else if (fs.existsSync(legacyPath)) {
      cache = JSON.parse(fs.readFileSync(legacyPath, 'utf-8'));
      legacy = true;
    } else {
      cache = makeDefault();
    }
  } catch (err) {
    console.error('[dapps] failed to load the activity log:', err?.message || err);
    cache = makeDefault();
  }
  if (!cache.log || typeof cache.log !== 'object') cache.log = {};
  if (legacy && key) {
    save();
    try {
      fs.unlinkSync(path.join(app.getPath('userData'), LEGACY_FILE));
    } catch {
      /* leave it */
    }
  }
  return cache;
}

function save() {
  const key = dataKey();
  if (!key) return;
  const p = filePath();
  const tmp = `${p}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(
      tmp,
      cryptoStore.encrypt(key, Buffer.from(JSON.stringify(cache), 'utf8'), AAD)
    );
    fs.renameSync(tmp, p);
  } catch (err) {
    console.error('[dapps] failed to save the activity log:', err?.message || err);
  }
}

function prune(entries, now) {
  const cutoff = now - MAX_AGE_MS;
  let out = entries.filter((e) => e.t >= cutoff);
  if (out.length > MAX_ENTRIES) out = out.slice(out.length - MAX_ENTRIES);
  return out;
}

/**
 * @param {string} key dapp key
 * @param {{ action: string, target?: string, size?: number, auto?: boolean, provider?: string, detail?: string }} entry
 */
function record(key, entry) {
  const now = Date.now();
  const data = load();
  const list = data.log[key] || [];
  list.push({ t: now, ...entry });
  data.log[key] = prune(list, now);
  save();
}

function get(key) {
  const list = load().log[key] || [];
  return prune(list, Date.now()).slice().reverse();
}

function clear(key) {
  const data = load();
  delete data.log[key];
  save();
}

function _reset() {
  cache = null;
}

module.exports = { record, get, clear, MAX_ENTRIES, MAX_AGE_MS, _reset };
