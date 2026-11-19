/**
 * `dapp-grants.json`: the user's recorded decisions per dapp key (SPEC.md
 * §6.8): one sub-object per provider holding, per capability, its scope,
 * always-allow and enabled flags; the dapp's own enabled flag; its shared
 * allowance. Also the pool cap and the Freedom Agent shared-pool access
 * record (§9.1), which live beside the grants rather than in Settings
 * because they are grants, not preferences.
 *
 * Rows for the shipped providers are mirrored here (so the sheet, the pause
 * switch and the details page have one record) and projected into those
 * providers' own stores by core.js.
 *
 * Shape:
 * { version: 1,
 *   grants: { [key]: { enabled, providers: { [provider]: { [name]: Row } },
 *                      sharedAllowanceBytes? } },
 *   pool: { capBytes },
 *   agent: { read: { enabled, scope }, add: { enabled } } }
 *
 * Row: { scope?, alwaysAllow, enabled, grantedAt }
 */

const { createJsonStore } = require('./json-store');
const { getCapability, providerOf, tierOf } = require('./capability-registry');
const { isDevKey } = require('./dapp-key');

const GiB = 1024 * 1024 * 1024;
const DEFAULT_POOL_CAP = 8 * GiB;
const DEFAULT_ALLOWANCE = 1 * GiB;
// providers/files.md §8.8: the allowance presets of the details page and the
// storage prompt (the pane holds the cap's own, 4 / 8 / 16 / 32 GB).
const ALLOWANCE_PRESETS = [1, 2, 4, 8].map((n) => n * GiB);

const store = createJsonStore('dapp-grants.json', () => ({
  version: 1,
  grants: {},
  pool: { capBytes: DEFAULT_POOL_CAP },
  agent: { read: { enabled: false, scope: null }, add: { enabled: false } },
}));
const listeners = new Set();

function notify(key, what) {
  for (const fn of listeners) {
    try {
      fn(key, what);
    } catch (err) {
      console.error('[grants-store] listener failed:', err);
    }
  }
}

function rawEntry(key) {
  return store.load().grants[key] || null;
}

function splitId(id) {
  const provider = providerOf(id);
  return { provider, name: id.slice(provider.length + 1) };
}

/** The grant in the shape of `dapp_getCapabilities` (SPEC.md §7.4). */
function getGrant(key) {
  const entry = rawEntry(key);
  if (!entry) return { enabled: true, capabilities: [] };
  const capabilities = [];
  for (const [provider, rows] of Object.entries(entry.providers || {})) {
    for (const [name, row] of Object.entries(rows)) {
      const id = `${provider}:${name}`;
      const cap = {
        id,
        tier: tierOf(id) || 'consent',
        alwaysAllow: Boolean(row.alwaysAllow),
        enabled: row.enabled !== false,
      };
      if (row.scope) cap.scope = row.scope;
      capabilities.push(cap);
    }
  }
  return { enabled: entry.enabled !== false, capabilities };
}

/** True when the dapp holds at least one capability (it was added). */
function isAdded(key) {
  const entry = rawEntry(key);
  return Boolean(entry);
}

/** The held row for `id`, or null when not held. Ignores enabled flags. */
function heldRow(key, id) {
  const entry = rawEntry(key);
  if (!entry) return null;
  const { provider, name } = splitId(id);
  return entry.providers?.[provider]?.[name] || null;
}

/**
 * Authorisation check: `{ ok: true, row }` when the capability is held and
 * both the dapp and the row are enabled; otherwise `{ ok: false, reason }`
 * with reason `unauthorized` or `disabled`.
 */
function check(key, id) {
  const entry = rawEntry(key);
  if (!entry) return { ok: false, reason: 'unauthorized' };
  const row = heldRow(key, id);
  if (!row) return { ok: false, reason: 'unauthorized' };
  if (entry.enabled === false || row.enabled === false) return { ok: false, reason: 'disabled' };
  return { ok: true, row };
}

/**
 * Records the rows the user ticked on a sheet. `rows` is
 * [{ id, scope?, alwaysAllow? }]. Existing rows not in `rows` are kept
 * (the sheet only adds or re-confirms; revocation is explicit).
 */
function setCapabilities(key, rows) {
  store.update((data) => {
    const entry = data.grants[key] || { enabled: true, providers: {} };
    for (const r of rows) {
      if (!getCapability(r.id) && !r.allowUnknown) continue;
      const { provider, name } = splitId(r.id);
      entry.providers[provider] = entry.providers[provider] || {};
      const prev = entry.providers[provider][name] || {};
      const row = {
        alwaysAllow: Boolean(r.alwaysAllow),
        enabled: prev.enabled !== false,
        grantedAt: prev.grantedAt || Date.now(),
      };
      if (r.scope) row.scope = r.scope;
      entry.providers[provider][name] = row;
    }
    data.grants[key] = entry;
  });
  notify(key, 'grant');
}

function revoke(key, ids) {
  store.update((data) => {
    const entry = data.grants[key];
    if (!entry) return;
    for (const id of ids) {
      const { provider, name } = splitId(id);
      if (entry.providers[provider]) {
        delete entry.providers[provider][name];
        if (Object.keys(entry.providers[provider]).length === 0) delete entry.providers[provider];
      }
    }
  });
  notify(key, 'revoke');
}

function setEnabled(key, enabled) {
  store.update((data) => {
    const entry = data.grants[key];
    if (entry) entry.enabled = Boolean(enabled);
  });
  notify(key, 'enabled');
}

function setCapabilityEnabled(key, id, enabled) {
  store.update((data) => {
    const row = data.grants[key]?.providers?.[providerOf(id)]?.[splitId(id).name];
    if (row) row.enabled = Boolean(enabled);
  });
  notify(key, 'enabled');
}

function setAlwaysAllow(key, id, on) {
  store.update((data) => {
    const row = data.grants[key]?.providers?.[providerOf(id)]?.[splitId(id).name];
    if (row) row.alwaysAllow = Boolean(on);
  });
  notify(key, 'always-allow');
}

/** Drops every grant for the key (removal, §8.4). */
function remove(key) {
  store.update((data) => {
    delete data.grants[key];
  });
  notify(key, 'remove');
}

/** Marks a key as added with no rows yet (a sheet with nothing ticked). */
function ensureEntry(key) {
  store.update((data) => {
    if (!data.grants[key]) data.grants[key] = { enabled: true, providers: {} };
  });
}

function listKeys() {
  return Object.keys(store.load().grants);
}

// A recorded 0 is a real choice (no shared writes); only an unset or
// malformed value falls back to the default.
function bytesOr(value, fallback) {
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

/** The dapp's shared allowance, never above the pool cap (providers/files.md §8.8). */
function getSharedAllowance(key) {
  const entry = rawEntry(key);
  return Math.min(bytesOr(entry?.sharedAllowanceBytes, DEFAULT_ALLOWANCE), getPoolCap());
}

/** Stores the figure as asked; the cap applies on every read, so a cap raised later restores it. */
function setSharedAllowance(key, bytes) {
  if (!Number.isFinite(bytes)) return;
  store.update((data) => {
    const entry = data.grants[key];
    if (entry) entry.sharedAllowanceBytes = Math.max(0, Math.floor(bytes));
  });
  notify(key, 'allowance');
}

function getPoolCap() {
  return bytesOr(store.load().pool?.capBytes, DEFAULT_POOL_CAP);
}

function setPoolCap(bytes) {
  if (!Number.isFinite(bytes)) return;
  store.update((data) => {
    data.pool = { capBytes: Math.max(0, Math.floor(bytes)) };
  });
  notify(null, 'pool');
}

function getAgentAccess() {
  const a = store.load().agent || {};
  return {
    read: { enabled: Boolean(a.read?.enabled), scope: a.read?.scope || null },
    add: { enabled: Boolean(a.add?.enabled) },
  };
}

function setAgentAccess(patch) {
  store.update((data) => {
    const cur = data.agent || { read: { enabled: false, scope: null }, add: { enabled: false } };
    if (patch.read) cur.read = { ...cur.read, ...patch.read };
    if (patch.add) cur.add = { ...cur.add, ...patch.add };
    data.agent = cur;
  });
  notify(null, 'agent');
}

function wipeDev() {
  const keys = listKeys().filter(isDevKey);
  store.update((data) => {
    for (const k of keys) delete data.grants[k];
  });
  for (const k of keys) notify(k, 'remove');
  return keys;
}

function onChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function _reset() {
  store.reset();
}

module.exports = {
  DEFAULT_POOL_CAP,
  DEFAULT_ALLOWANCE,
  ALLOWANCE_PRESETS,
  getGrant,
  isAdded,
  heldRow,
  check,
  setCapabilities,
  revoke,
  setEnabled,
  setCapabilityEnabled,
  setAlwaysAllow,
  remove,
  ensureEntry,
  listKeys,
  getSharedAllowance,
  setSharedAllowance,
  getPoolCap,
  setPoolCap,
  getAgentAccess,
  setAgentAccess,
  wipeDev,
  onChange,
  _reset,
};
