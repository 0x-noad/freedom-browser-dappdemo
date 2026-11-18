/**
 * Encryption at rest for the Files provider (SPEC.md §8.1): a random
 * 32-byte per-profile data key, wrapped by Electron's safeStorage (the
 * operating system credential store: Keychain, DPAPI, libsecret, kwallet)
 * and kept beside the data as `dapp-files/key.enc`; AES-256-GCM with a fresh
 * 12-byte nonce per file and the file's on-disk name hash as associated
 * data. A weak (basic_text) or absent credential store does not make the
 * provider unavailable: the key is stored anyway and the surfaces show a
 * persistent "not protected by the OS keychain" warning (keyProtection()).
 * The key is not behind the identity vault's lock (N8).
 *
 * On-disk file: 'FDF1' | nonce(12) | tag(16) | ciphertext.
 */

const { app, safeStorage } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// The AES-GCM envelope (`FDF1`) is files-blob.js's, shared with the worker.
const { encrypt, decrypt } = require('./files-blob');
const KEY_FILE = 'key.enc';

let cachedKey = null;
let cachedProtection = null;
let unavailableReason = null;
// When the store last failed: a keychain that was locked or a prompt the
// user dismissed is tried again after this long, not held for the session.
let unavailableSince = 0;
const RETRY_MS = 30000;

// Key-file envelopes: 'FDK1' + a safeStorage blob (the credential store wraps
// the key); 'FDK0' + the key in hex when the host has no credential store at
// all (SPEC.md §8.1: store anyway, warn persistently; wrapped on the first
// start with a store). A file with neither prefix is an early wrapped key
// written without an envelope.
const ENVELOPE_WRAPPED = Buffer.from('FDK1', 'latin1');
const ENVELOPE_PLAIN = Buffer.from('FDK0', 'latin1');

function filesRoot() {
  return path.join(app.getPath('userData'), 'dapp-files');
}

/**
 * What protects the data key (SPEC.md §8.1): 'os' when the credential store
 * really encrypts, 'weak' on Electron's basic_text backend, 'none' when no
 * credential store is available. The provider stays available in all three;
 * the surfaces warn on 'weak' and 'none'.
 */
function keyProtection() {
  return cachedProtection || storeProtection();
}

/** The credential store's protection right now, ignoring what the key file says. */
function storeProtection() {
  // The harness asks for a weak or absent store to see the §8.1 warnings;
  // honoured only where the test harness itself may run (test-mode.js).
  const forced = process.env.FREEDOM_TEST_CREDENTIAL_STORE;
  if (
    (forced === 'weak' || forced === 'none') &&
    require('../test-mode').isTestModeRequested()
  ) {
    return forced;
  }
  try {
    if (!safeStorage?.isEncryptionAvailable?.()) return 'none';
    const backend = safeStorage.getSelectedStorageBackend?.();
    return backend === 'basic_text' ? 'weak' : 'os';
  } catch {
    return 'none';
  }
}

/** True unless the key file or the store itself failed (store_unavailable). */
function storageAvailable() {
  return !unavailableReason;
}

function readKeyFile(raw) {
  if (raw.length > 4 && raw.subarray(0, 4).equals(ENVELOPE_PLAIN)) {
    return { key: Buffer.from(raw.subarray(4).toString('latin1'), 'hex'), protection: 'none' };
  }
  const blob =
    raw.length > 4 && raw.subarray(0, 4).equals(ENVELOPE_WRAPPED) ? raw.subarray(4) : raw;
  const hex = safeStorage.decryptString(Buffer.from(blob));
  return { key: Buffer.from(hex, 'hex'), protection: storeProtection() };
}

function writeKeyFile(keyPath, key) {
  const protection = storeProtection();
  let body;
  if (protection === 'none') {
    body = Buffer.concat([ENVELOPE_PLAIN, Buffer.from(key.toString('hex'), 'latin1')]);
  } else {
    body = Buffer.concat([
      ENVELOPE_WRAPPED,
      Buffer.from(safeStorage.encryptString(key.toString('hex'))),
    ]);
  }
  const tmp = `${keyPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, body, { mode: 0o600 });
  fs.renameSync(tmp, keyPath);
  return protection;
}

/** Returns the 32-byte key, creating and wrapping it on first use. Throws when unavailable. */
function getProfileKey() {
  if (cachedKey) return cachedKey;
  // The harness asks for an unusable store (a key file that cannot be read)
  // to see the store_unavailable surfaces; honoured where the test harness
  // itself may run (test-mode.js).
  if (
    process.env.FREEDOM_TEST_CREDENTIAL_STORE === 'unavailable' &&
    require('../test-mode').isTestModeRequested()
  ) {
    unavailableReason = 'store_unavailable';
    unavailableSince = Date.now();
    throw new Error(unavailableReason);
  }
  if (unavailableReason) {
    if (Date.now() - unavailableSince < RETRY_MS) throw new Error(unavailableReason);
    unavailableReason = null;
  }
  if (process.env.FREEDOM_DAPP_FILES_PLAINTEXT_KEY === '1' && !app.isPackaged) {
    // Test harness only: a deterministic key so the suite needs no keychain.
    cachedKey = crypto.createHash('sha256').update('freedom-dapp-files-test-key').digest();
    cachedProtection = 'os';
    return cachedKey;
  }
  const root = filesRoot();
  const keyPath = path.join(root, KEY_FILE);
  try {
    fs.mkdirSync(root, { recursive: true });
    if (fs.existsSync(keyPath)) {
      const { key, protection } = readKeyFile(fs.readFileSync(keyPath));
      if (key.length !== 32) throw new Error('bad key length');
      cachedKey = key;
      cachedProtection = protection;
      // A key kept plain because no credential store existed (FDK0) is
      // wrapped the first time one is available (SPEC.md §8.1: the envelope
      // says which form the key is in so the host can upgrade it). The key
      // itself does not change, so nothing stored needs re-encrypting.
      if (protection === 'none' && storeProtection() !== 'none') {
        try {
          cachedProtection = writeKeyFile(keyPath, key);
          console.info(
            `[dapps] files key now wrapped by the credential store (${cachedProtection})`
          );
        } catch (err) {
          console.warn('[dapps] could not wrap the plain files key:', err?.message || err);
        }
      }
      return cachedKey;
    }
    const key = crypto.randomBytes(32);
    cachedProtection = writeKeyFile(keyPath, key);
    cachedKey = key;
    if (cachedProtection !== 'os') {
      console.warn(`[dapps] files key is not protected by the OS keychain (${cachedProtection})`);
    }
    return cachedKey;
  } catch (err) {
    unavailableReason = 'store_unavailable';
    unavailableSince = Date.now();
    console.error('[dapps] cannot obtain the files key:', err?.message || err);
    throw new Error(unavailableReason, { cause: err });
  }
}

function _reset() {
  cachedKey = null;
  cachedProtection = null;
  unavailableReason = null;
}

module.exports = {
  getProfileKey,
  encrypt,
  decrypt,
  filesRoot,
  storageAvailable,
  keyProtection,
  _reset,
};
