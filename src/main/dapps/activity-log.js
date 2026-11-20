/**
 * Per-dapp activity log (SPEC.md §6.12): every write and every action that
 * ran under always-allow, with time, action, target and size. A ring buffer
 * of 1 000 entries or 30 days per dapp key, shown on the details page with
 * Clear, never readable by pages.
 *
 * Kept in clear under the profile directory: reads of logs are never gated by
 * the identity vault (SPEC.md §6.11), and the dapp data keys exist only while
 * the vault is open (§8.1), so the log cannot live under them.
 */

const { app } = require('electron');
const fs = require('fs');
const path = require('path');

const MAX_ENTRIES = 1000;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const FILE = 'dapp-activity.json';

let cache = null;

function filePath() {
  return path.join(app.getPath('userData'), FILE);
}

function makeDefault() {
  return { version: 1, log: {} };
}

// The log an earlier build of this branch kept encrypted under the profile
// key that no longer exists; it is unreadable and left where it is.
function load() {
  if (cache !== null) return cache;
  try {
    const p = filePath();
    cache = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf-8')) : makeDefault();
  } catch (err) {
    console.error('[dapps] failed to load the activity log:', err?.message || err);
    cache = makeDefault();
  }
  if (!cache.log || typeof cache.log !== 'object') cache.log = {};
  return cache;
}

function save() {
  const p = filePath();
  const tmp = `${p}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(cache), 'utf-8');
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
