/**
 * The dapp data keys (SPEC.md §6.11, §8.1): one key per Files root, each
 * derived from the identity vault's secret with HKDF-SHA256 over the BIP-39
 * seed of the vault's mnemonic (empty passphrase) and a fixed info string, so
 * the same recovery phrase on another install yields the same keys. No key
 * is written to disk and no operating-system credential store is involved.
 *
 * Three states follow the vault (§6.11): from launch until the first unlock
 * of the session the vault is **sealed** and neither key is in memory; the
 * first unlock derives both; the idle lock afterwards leaves it **locked**,
 * dropping the private key while the shared key stays until the browser
 * exits. A sealed vault is reported as locked with `sealed: true`. Without a
 * vault (`exists: false`) nothing can be added (§6.4, `no_identity`).
 *
 * The test harness runs its dapps specs without a vault: in test mode, while
 * no vault file exists and FREEDOM_TEST_IDENTITY is not `real`, a stand-in
 * identity reports itself unlocked with deterministic keys, so the fixtures
 * need no password. A spec that wants the real behaviour seeds a vault or
 * sets FREEDOM_TEST_IDENTITY=real.
 */

const crypto = require('crypto');
const EventEmitter = require('events');

const INFO = {
  private: 'freedom-dapp-files/private/1',
  shared: 'freedom-dapp-files/shared/1',
};

const emitter = new EventEmitter();
const state = { sealed: true, locked: true, privateKey: null, sharedKey: null };
let attached = false;
// Unit tests set the vault's state directly: { exists, sealed, locked } with
// the stub keys where a root is readable; null means the real vault.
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

function stubKey(root) {
  return crypto.createHash('sha256').update(`freedom-dapp-files-test-key:${root}`).digest();
}

function derive(seed, root) {
  return Buffer.from(crypto.hkdfSync('sha256', seed, Buffer.alloc(0), INFO[root], 32));
}

function deriveFromVault() {
  const mnemonic = identity().getMnemonic();
  if (!mnemonic) return false;
  const seed = Buffer.from(identity().getSeed(mnemonic));
  state.privateKey = derive(seed, 'private');
  state.sharedKey = derive(seed, 'shared');
  seed.fill(0);
  state.sealed = false;
  state.locked = false;
  return true;
}

function emitChange() {
  emitter.emit('changed', getState());
}

function onUnlock() {
  if (deriveFromVault()) emitChange();
}

function onLock() {
  // §8.1: the private key leaves memory; the shared key stays until exit.
  state.privateKey = null;
  state.locked = true;
  emitChange();
}

function onDelete() {
  state.privateKey = null;
  state.sharedKey = null;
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

/** The 32-byte key of a root, or null while it is not in memory. */
function keyFor(root) {
  if (root !== 'private' && root !== 'shared') return null;
  if (testOverride) {
    const s = getState();
    if (!s.exists || s.sealed) return null;
    if (root === 'private' && s.locked) return null;
    return stubKey(testOverride.keyring ? `${testOverride.keyring}:${root}` : root);
  }
  if (usingStub()) return stubKey(root);
  if (!vaultExists()) return null;
  return root === 'private' ? state.privateKey : state.sharedKey;
}

/** True when the root's key is in memory right now. */
function canRead(root) {
  return keyFor(root) !== null;
}

function onChange(fn) {
  emitter.on('changed', fn);
  return () => emitter.off('changed', fn);
}

/**
 * Tests: stand in for the vault. `{ exists, sealed, locked, keyring? }`
 * (a different `keyring` is a different recovery phrase) or null for the
 * real one; listeners hear the change.
 */
function _setForTests(override) {
  testOverride = override ? { ...override } : null;
  emitChange();
}

/** Tests: forget everything (the stub's keys come back on demand). */
function _reset() {
  state.sealed = true;
  state.locked = true;
  state.privateKey = null;
  state.sharedKey = null;
  testOverride = null;
}

module.exports = {
  attach,
  getState,
  keyFor,
  canRead,
  onChange,
  derive,
  INFO,
  _setForTests,
  _reset,
};
