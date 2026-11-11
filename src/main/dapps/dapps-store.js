/**
 * `dapps.json`: one record per added (or pending) dapp key (SPEC.md §6.8,
 * Appendix A). The record holds the manifest record (version, root
 * reference, manifest hash, re-encoded icon, signing key), the enabled
 * flag, timestamps and, while an update notice is up, the pending build.
 *
 * Shape: { version: 1, dapps: { [key]: Record } }
 *
 * Record:
 *   { key, scheme, realm, origin, name, manifest, manifestHash, capabilityIds,
 *     unknownProviders, reference, icon, publicKey, enabled, addedAt,
 *     updatedAt, pending }
 *
 * pending: null | { kind: 'update'|'missing'|'invalid'|'key-change',
 *                   manifest?, manifestHash?, capabilityIds?, unknownProviders?,
 *                   reference, publicKey?, icon?, errors?, raisedAt }
 */

const { createJsonStore } = require('./json-store');
const { isDevKey } = require('./dapp-key');

const store = createJsonStore('dapps.json', () => ({ version: 1, dapps: {} }));
const listeners = new Set();

function notify(key) {
  for (const fn of listeners) {
    try {
      fn(key);
    } catch (err) {
      console.error('[dapps-store] listener failed:', err);
    }
  }
}

function get(key) {
  return store.load().dapps[key] || null;
}

function list() {
  return Object.values(store.load().dapps);
}

function upsert(key, patch) {
  const rec = store.update((data) => {
    const prev = data.dapps[key] || { key, enabled: true, pending: null, addedAt: null };
    data.dapps[key] = { ...prev, ...patch, key, updatedAt: Date.now() };
    return data.dapps[key];
  });
  notify(key);
  return rec;
}

function remove(key) {
  store.update((data) => {
    delete data.dapps[key];
  });
  notify(key);
}

function setPending(key, pending) {
  return upsert(key, { pending });
}

function wipeDev() {
  const keys = list()
    .filter((r) => isDevKey(r.key))
    .map((r) => r.key);
  store.update((data) => {
    for (const k of keys) delete data.dapps[k];
  });
  for (const k of keys) notify(k);
  return keys;
}

function onChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function _reset() {
  store.reset();
}

module.exports = { get, list, upsert, remove, setPending, wipeDev, onChange, _reset };
