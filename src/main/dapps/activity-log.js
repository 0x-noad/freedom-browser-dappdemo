/**
 * Per-dapp activity log (SPEC.md §6.12): every write and every action that
 * ran under always-allow, with time, action, target and size. A ring buffer
 * of 1 000 entries or 30 days per dapp key, shown on the details page with
 * Clear, never readable by pages.
 */

const { createJsonStore } = require('./json-store');

const MAX_ENTRIES = 1000;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

const store = createJsonStore('dapp-activity.json', () => ({ version: 1, log: {} }));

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
  store.update((data) => {
    const list = data.log[key] || [];
    list.push({ t: now, ...entry });
    data.log[key] = prune(list, now);
  });
}

function get(key) {
  const list = store.load().log[key] || [];
  return prune(list, Date.now()).slice().reverse();
}

function clear(key) {
  store.update((data) => {
    delete data.log[key];
  });
}

function _reset() {
  store.reset();
}

module.exports = { record, get, clear, MAX_ENTRIES, MAX_AGE_MS, _reset };
