/**
 * The dapp data keys (SPEC.md §6.11, §8.1): one key per provider store, each
 * derived from the identity vault's secret with HKDF-SHA256 over the BIP-39
 * seed of the vault's mnemonic (empty passphrase) and a fixed info string, so
 * the same recovery phrase on another install yields the same keys. No key
 * is written to disk and no operating-system credential store is involved.
 *
 * Three states follow the vault (§6.11): from launch until the first unlock
 * of the session the vault is **sealed** and neither key is in memory; the
 * first unlock derives both; the idle lock afterwards leaves it **locked**,
 * dropping the safe key while the files key stays until the browser exits. A
 * sealed vault is reported as locked with `sealed: true`. Without a vault
 * (`exists: false`) nothing can be added (§6.4, `no_identity`).
 *
 * `storeIdFor` names the key without revealing it: each store keeps its data
 * under that id, so what another recovery phrase encrypted is told apart from
 * a damaged store, and importing the first phrase again finds its data.
 *
 * The test harness runs its dapps specs without a vault: in test mode, while
 * no vault file exists and FREEDOM_TEST_IDENTITY is not `real`, a stand-in
 * identity reports itself unlocked with deterministic keys, so the fixtures
 * need no password. A spec that wants the real behaviour seeds a vault or
 * sets FREEDOM_TEST_IDENTITY=real.
 */

const crypto = require('crypto');
const EventEmitter = require('events');

const STORES = ['safe', 'files'];
const INFO = {
  safe: 'freedom-dapp-safe/1',
  files: 'freedom-dapp-files/1',
};

const emitter = new EventEmitter();
const state = { sealed: true, locked: true, keys: { safe: null, files: null } };
let attached = false;
// Unit tests set the vault's state directly: { exists, sealed, locked } with
// the stub keys where a store is readable; null means the real vault.
let testOverride = null;

function identity() {
  return require('../identity');
}

function identityDataDir() {
  return require('../profile-paths').getIdentityDataDir();
}

function vaultExists() {
  try {
    return identity().vaultExists(identityDataDir());
  } catch {
    return false;
  }
}

/**
 * The harness's stand-in identity: test mode (or FREEDOM_TEST_IDENTITY=stub
 * in an unpackaged build, for the live specs, which run without test mode),
 * no vault on disk, not opted out with FREEDOM_TEST_IDENTITY=real.
 */
function usingStub() {
  if (testOverride) return false;
  const asked = process.env.FREEDOM_TEST_IDENTITY;
  if (asked === 'real') return false;
  let allowed;
  try {
    allowed = require('../test-mode').isTestModeRequested();
  } catch {
    allowed = false;
  }
  if (!allowed && asked === 'stub') {
    try {
      allowed = !require('electron').app.isPackaged;
    } catch {
      allowed = false;
    }
  }
  if (!allowed) return false;
  return !vaultExists();
}

function stubKey(name) {
  return crypto.createHash('sha256').update(`freedom-dapp-data-test-key:${name}`).digest();
}

function derive(seed, store) {
  return Buffer.from(crypto.hkdfSync('sha256', seed, Buffer.alloc(0), INFO[store], 32));
}

/** Takes a key out of memory: the bytes are overwritten, not just dropped. */
function forget(store) {
  if (state.keys[store]) state.keys[store].fill(0);
  state.keys[store] = null;
}

function deriveFromVault() {
  const mnemonic = identity().getMnemonic();
  if (!mnemonic) return false;
  const seed = Buffer.from(identity().getSeed(mnemonic));
  for (const store of STORES) {
    const key = derive(seed, store);
    // The files key survives a lock, so it may already be here: a different
    // one means another recovery phrase was imported.
    if (state.keys[store] && state.keys[store].equals(key)) key.fill(0);
    else {
      forget(store);
      state.keys[store] = key;
    }
  }
  seed.fill(0);
  state.sealed = false;
  state.locked = false;
  return true;
}

/**
 * Listeners hear the state and, for a lock, why (`{ reason: 'idle' | 'user' }`,
 * and `idleMs`, the limit that ran out, with an idle one): the log names who
 * locked (§6.12).
 */
function emitChange(info = {}) {
  emitter.emit('changed', getState(), info);
}

function onUnlock() {
  if (deriveFromVault()) emitChange();
}

function onLock(reason, idleMs) {
  // §8.1: the safe key leaves memory; the files key stays until exit.
  forget('safe');
  state.locked = true;
  if (reason !== 'idle') emitChange({ reason: 'user' });
  else emitChange(Number.isFinite(idleMs) && idleMs > 0 ? { reason: 'idle', idleMs } : { reason: 'idle' });
}

function onDelete() {
  for (const store of STORES) forget(store);
  state.sealed = true;
  state.locked = true;
  emitChange();
}

/** Follows the vault from now on; derives at once when it is already open. */
function attach() {
  if (attached) return;
  attached = true;
  try {
    const vault = require('../identity/vault');
    vault.onVaultEvent('unlock', onUnlock);
    vault.onVaultEvent('lock', onLock);
    vault.onVaultEvent('delete', onDelete);
    if (vault.isUnlocked()) deriveFromVault();
  } catch (err) {
    console.error('[dapps] identity keys could not follow the vault:', err?.message || err);
  }
}

/** `{ exists, locked, sealed }` (§7.4); `sealed` implies `locked`. */
function getState() {
  if (testOverride) {
    const { exists, sealed, locked } = testOverride;
    return { exists, locked: !exists || locked || sealed, sealed: !exists || sealed };
  }
  if (usingStub()) return { exists: true, locked: false, sealed: false };
  const exists = vaultExists();
  return {
    exists,
    locked: !exists || state.locked,
    sealed: !exists || state.sealed,
  };
}

/** The 32-byte key of a store, or null while it is not in memory. */
function keyFor(store) {
  if (!STORES.includes(store)) return null;
  if (testOverride) {
    const s = getState();
    if (!s.exists || s.sealed) return null;
    if (store === 'safe' && s.locked) return null;
    return stubKey(testOverride.keyring ? `${testOverride.keyring}:${store}` : store);
  }
  if (usingStub()) return stubKey(store);
  if (!vaultExists()) return null;
  return state.keys[store];
}

/** A name for the store's current key that says nothing about it, or null while it is not in memory. */
function storeIdFor(store) {
  const key = keyFor(store);
  if (!key) return null;
  return crypto
    .createHmac('sha256', key)
    .update('freedom-dapp-store-id')
    .digest('hex')
    .slice(0, 16);
}

function onChange(fn) {
  emitter.on('changed', fn);
  return () => emitter.off('changed', fn);
}

/**
 * Tests: stand in for the vault. `{ exists, sealed, locked, keyring? }`
 * (a different `keyring` is a different recovery phrase) or null for the
 * real one; listeners hear the change, with `info` as a lock would give it
 * (`{ reason: 'idle', idleMs: 900000 }`).
 */
function _setForTests(override, info) {
  testOverride = override ? { ...override } : null;
  emitChange(info);
}

/** Tests: forget everything (the stub's keys come back on demand). */
function _reset() {
  state.sealed = true;
  state.locked = true;
  for (const store of STORES) state.keys[store] = null;
  testOverride = null;
}

module.exports = {
  attach,
  getState,
  keyFor,
  storeIdFor,
  onChange,
  derive,
  INFO,
  _setForTests,
  _reset,
};
