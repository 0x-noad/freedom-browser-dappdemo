/**
 * Encryption at rest for the Files provider (SPEC.md §8.1): a random
 * 32-byte per-profile key, wrapped by Electron's safeStorage (the operating
 * system keychain: Keychain, DPAPI, libsecret) and kept as
 * `dapp-files/key.enc`; AES-256-GCM with a fresh 12-byte nonce per file and
 * the file's on-disk name hash as associated data. The key is not behind the
 * identity vault's lock (N8).
 *
 * On-disk file: 'FDF1' | nonce(12) | tag(16) | ciphertext.
 */

const { app, safeStorage } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MAGIC = Buffer.from('FDF1', 'latin1');
const KEY_FILE = 'key.enc';

let cachedKey = null;
let unavailableReason = null;

function filesRoot() {
  return path.join(app.getPath('userData'), 'dapp-files');
}

function storageAvailable() {
  try {
    if (!safeStorage?.isEncryptionAvailable?.()) return false;
    const backend = safeStorage.getSelectedStorageBackend?.();
    if (backend === 'basic_text') return false;
    return true;
  } catch {
    return false;
  }
}

/** Returns the 32-byte key, creating and wrapping it on first use. Throws when unavailable. */
function getProfileKey() {
  if (cachedKey) return cachedKey;
  if (unavailableReason) throw new Error(unavailableReason);
  if (process.env.FREEDOM_DAPP_FILES_PLAINTEXT_KEY === '1' && !app.isPackaged) {
    // Test harness only: a deterministic key so the suite needs no keychain.
    cachedKey = crypto.createHash('sha256').update('freedom-dapp-files-test-key').digest();
    return cachedKey;
  }
  if (!storageAvailable()) {
    unavailableReason = 'store_unavailable';
    throw new Error(unavailableReason);
  }
  const root = filesRoot();
  const keyPath = path.join(root, KEY_FILE);
  try {
    fs.mkdirSync(root, { recursive: true });
    if (fs.existsSync(keyPath)) {
      const hex = safeStorage.decryptString(fs.readFileSync(keyPath));
      const key = Buffer.from(hex, 'hex');
      if (key.length !== 32) throw new Error('bad key length');
      cachedKey = key;
      return cachedKey;
    }
    const key = crypto.randomBytes(32);
    const wrapped = safeStorage.encryptString(key.toString('hex'));
    const tmp = `${keyPath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, wrapped, { mode: 0o600 });
    fs.renameSync(tmp, keyPath);
    cachedKey = key;
    return cachedKey;
  } catch (err) {
    unavailableReason = 'store_unavailable';
    console.error('[dapps] cannot obtain the files key:', err?.message || err);
    throw new Error(unavailableReason, { cause: err });
  }
}

function encrypt(key, plaintext, aad) {
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
  if (aad) cipher.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([MAGIC, nonce, tag, ct]);
}

function decrypt(key, blob, aad) {
  if (!blob || blob.length < 4 + 12 + 16 || !blob.subarray(0, 4).equals(MAGIC)) {
    throw new Error('not an encrypted dapp file');
  }
  const nonce = blob.subarray(4, 16);
  const tag = blob.subarray(16, 32);
  const ct = blob.subarray(32);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, nonce);
  if (aad) decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}

function _reset() {
  cachedKey = null;
  unavailableReason = null;
}

module.exports = { getProfileKey, encrypt, decrypt, filesRoot, storageAvailable, _reset };
