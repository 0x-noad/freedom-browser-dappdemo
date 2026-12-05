/**
 * Radicle Provider Permissions
 *
 * Manages which origins may act on the user's Radicle node. Two tiers per
 * origin, mirroring the Swarm provider's connection/feed split:
 *  - connection (the permission record existing)
 *  - signing grant (identity disclosure + COB writes)
 *
 * Persisted to disk. Schema per origin:
 *   { origin, connectedAt, lastUsed, signing: false,
 *     autoApprove: { node: false, signing: false }, seeds?: [rid] }
 *
 * `seeds` are the origin's seed records (providers/radicle.md §8). They
 * outlive the connection: a revoke leaves `{ origin, seeds }`, an entry with
 * no `connectedAt`, which is no connection and is read by the seed-record
 * functions alone.
 */

const { app, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const IPC = require('../../shared/ipc-channels');
const { normalizeOrigin } = require('../../shared/origin-utils');

const PERMISSIONS_FILE = 'radicle-permissions.json';

let permissionsCache = null;

function getPermissionsPath() {
  return path.join(app.getPath('userData'), PERMISSIONS_FILE);
}

function loadPermissions() {
  if (permissionsCache !== null) {
    return permissionsCache;
  }

  try {
    const filePath = getPermissionsPath();
    if (fs.existsSync(filePath)) {
      permissionsCache = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    } else {
      permissionsCache = {};
    }
  } catch (err) {
    console.error('[RadiclePermissions] Failed to load permissions:', err);
    permissionsCache = {};
  }

  return permissionsCache;
}

function savePermissions() {
  try {
    fs.writeFileSync(getPermissionsPath(), JSON.stringify(permissionsCache, null, 2), 'utf-8');
  } catch (err) {
    console.error('[RadiclePermissions] Failed to save permissions:', err);
  }
}

const VALID_AUTO_APPROVE_TYPES = new Set(['node', 'signing']);
const DEFAULT_AUTO_APPROVE = () => ({ node: false, signing: false });

/** The entry under `key` when it is a connection, else null (seed records kept after a revoke are none). */
function connectionOf(permissions, key) {
  const entry = permissions[key];
  return entry && entry.connectedAt ? entry : null;
}

/** @returns {Object|null} Permission data or null */
function getPermission(origin) {
  return connectionOf(loadPermissions(), normalizeOrigin(origin));
}

/** Grant connection permission to an origin. */
function grantPermission(origin) {
  const permissions = loadPermissions();
  const key = normalizeOrigin(origin);
  const now = Date.now();

  const permission = {
    origin: key,
    connectedAt: now,
    lastUsed: now,
    signing: false,
    autoApprove: DEFAULT_AUTO_APPROVE(),
  };
  // The origin's seed records are not the connection's to lose (§8).
  const seeds = permissions[key]?.seeds;
  if (Array.isArray(seeds) && seeds.length) permission.seeds = seeds.slice();

  permissions[key] = permission;
  permissionsCache = permissions;
  savePermissions();

  console.log('[RadiclePermissions] Granted permission to:', key);
  return permission;
}

/** @returns {boolean} True if permission was revoked */
function revokePermission(origin) {
  const permissions = loadPermissions();
  const key = normalizeOrigin(origin);

  const entry = connectionOf(permissions, key);
  if (entry) {
    // providers/radicle.md §8: the seed records are kept through a revoke, so
    // the repositories stay the origin's and can still be unseeded as its own.
    if (Array.isArray(entry.seeds) && entry.seeds.length) {
      permissions[key] = { origin: key, seeds: entry.seeds.slice() };
    } else {
      delete permissions[key];
    }
    permissionsCache = permissions;
    savePermissions();
    console.log('[RadiclePermissions] Revoked permission for:', key);
    return true;
  }

  return false;
}

/** @returns {Object[]} All permissions, sorted by lastUsed desc */
function getAllPermissions() {
  return Object.values(loadPermissions())
    .filter((entry) => entry.connectedAt)
    .sort((a, b) => b.lastUsed - a.lastUsed);
}

/** @returns {boolean} True if updated */
function updateLastUsed(origin) {
  const permissions = loadPermissions();
  const key = normalizeOrigin(origin);

  if (connectionOf(permissions, key)) {
    const now = Date.now();
    // lastUsed is a coarse "when was this dApp active" signal — skip the
    // disk write while it's fresh, so cheap polling methods (seed status)
    // don't rewrite the JSON every couple of seconds.
    if (now - (permissions[key].lastUsed || 0) < 60000) return true;
    permissions[key].lastUsed = now;
    permissionsCache = permissions;
    savePermissions();
    return true;
  }

  return false;
}

/** Signing tier: identity disclosure + COB writes. Requires connection. */
function hasSigningGrant(origin) {
  return getPermission(origin)?.signing === true;
}

/** @returns {boolean} True if granted (false when origin not connected) */
function grantSigning(origin) {
  const permissions = loadPermissions();
  const key = normalizeOrigin(origin);
  if (!connectionOf(permissions, key)) return false;

  permissions[key].signing = true;
  permissionsCache = permissions;
  savePermissions();
  console.log('[RadiclePermissions] Signing grant for:', key);
  return true;
}

/** Drops the signing grant and keeps the connection (a `radicle:signing` row revoked on its own). */
function revokeSigning(origin) {
  const permissions = loadPermissions();
  const key = normalizeOrigin(origin);
  if (!connectionOf(permissions, key)?.signing) return false;

  permissions[key].signing = false;
  permissionsCache = permissions;
  savePermissions();
  console.log('[RadiclePermissions] Signing grant revoked for:', key);
  return true;
}

function getAutoApprove(origin, type) {
  if (!VALID_AUTO_APPROVE_TYPES.has(type)) return false;
  return getPermission(origin)?.autoApprove?.[type] === true;
}

function setAutoApprove(origin, type, enabled) {
  if (!VALID_AUTO_APPROVE_TYPES.has(type)) return false;

  const permissions = loadPermissions();
  const key = normalizeOrigin(origin);
  if (!connectionOf(permissions, key)) return false;

  if (!permissions[key].autoApprove) {
    permissions[key].autoApprove = DEFAULT_AUTO_APPROVE();
  }
  permissions[key].autoApprove[type] = enabled;
  permissionsCache = permissions;
  savePermissions();

  console.log(
    `[RadiclePermissions] Auto-approve ${type} ${enabled ? 'enabled' : 'disabled'} for:`,
    key
  );
  return true;
}

function registerRadiclePermissionsIpc() {
  ipcMain.handle(IPC.RADICLE_GET_PERMISSION, (_event, origin) => getPermission(origin));
  ipcMain.handle(IPC.RADICLE_GRANT_PERMISSION, (_event, origin) => grantPermission(origin));
  ipcMain.handle(IPC.RADICLE_REVOKE_PERMISSION, (_event, origin) => revokePermission(origin));
  ipcMain.handle(IPC.RADICLE_GET_ALL_PERMISSIONS, () => getAllPermissions());
  ipcMain.handle(IPC.RADICLE_UPDATE_LAST_USED, (_event, origin) => updateLastUsed(origin));
  ipcMain.handle(IPC.RADICLE_HAS_SIGNING_GRANT, (_event, origin) => hasSigningGrant(origin));
  ipcMain.handle(IPC.RADICLE_GRANT_SIGNING, (_event, origin) => grantSigning(origin));
  ipcMain.handle(IPC.RADICLE_GET_AUTO_APPROVE, (_event, origin, type) =>
    getAutoApprove(origin, type)
  );
  ipcMain.handle(IPC.RADICLE_SET_AUTO_APPROVE, (_event, origin, type, enabled) =>
    setAutoApprove(origin, type, enabled)
  );
  ipcMain.handle(IPC.RADICLE_SEED_OWNER, (_event, rid, asker) => seedOwner(rid, asker));

  console.log('[RadiclePermissions] IPC handlers registered');
}

/**
 * Seed records (providers/radicle.md §8): the key of the connected origin, a
 * dapp or a site that was never added, recorded against each RID whose
 * seeding its approved `radicle_seed` began. An unseed of a repo that has no
 * record of the origin that asks always prompts, whatever the auto-approve
 * says: the user seeded it by hand, or another origin did (§3). A record
 * goes when the repo is unseeded by anyone, never with the connection.
 */
function recordSeed(origin, rid) {
  const permissions = loadPermissions();
  const key = normalizeOrigin(origin);
  const entry = connectionOf(permissions, key);
  if (!entry || typeof rid !== 'string') return false;
  entry.seeds = Array.from(new Set([...(entry.seeds || []), rid]));
  permissionsCache = permissions;
  savePermissions();
  return true;
}

/** Drops the record for `rid` from every origin (unseeded by anyone). */
function removeSeedRecord(rid) {
  const permissions = loadPermissions();
  let changed = false;
  for (const [key, entry] of Object.entries(permissions)) {
    if (Array.isArray(entry.seeds) && entry.seeds.includes(rid)) {
      entry.seeds = entry.seeds.filter((r) => r !== rid);
      // Records kept after a revoke: the entry goes with its last one.
      if (!entry.seeds.length && !entry.connectedAt) delete permissions[key];
      changed = true;
    }
  }
  if (changed) {
    permissionsCache = permissions;
    savePermissions();
  }
  return changed;
}

/**
 * The key recorded against `rid`, or null for a user-seeded repo. Where
 * more than one key has a record of it, `asker`'s own is the answer when it
 * has one: what is asked is whether the repo is that dapp's seed (§3).
 */
function seedOwner(rid, asker = null) {
  const permissions = loadPermissions();
  const has = (entry) => Array.isArray(entry?.seeds) && entry.seeds.includes(rid);
  if (typeof asker === 'string' && asker) {
    const own = normalizeOrigin(asker);
    if (has(permissions[own])) return own;
  }
  for (const [key, entry] of Object.entries(permissions)) {
    if (has(entry)) return key;
  }
  return null;
}

/** The origin's seed records, its connection there or not. */
function listSeeds(origin) {
  const entry = loadPermissions()[normalizeOrigin(origin)];
  return entry && Array.isArray(entry.seeds) ? entry.seeds.slice() : [];
}

// Exported for testing
function _resetCache() {
  permissionsCache = null;
}

module.exports = {
  getPermission,
  grantPermission,
  revokePermission,
  getAllPermissions,
  updateLastUsed,
  hasSigningGrant,
  grantSigning,
  revokeSigning,
  getAutoApprove,
  setAutoApprove,
  recordSeed,
  removeSeedRecord,
  seedOwner,
  listSeeds,
  registerRadiclePermissionsIpc,
  _resetCache,
};
