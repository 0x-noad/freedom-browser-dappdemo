const path = require('path');
const fs = require('fs');
const os = require('os');

jest.mock('electron', () => {
  const store = new Map();
  return {
    app: { getPath: jest.fn(), isPackaged: false },
    safeStorage: {
      isEncryptionAvailable: () => true,
      getSelectedStorageBackend: () => 'keychain',
      encryptString: (s) => {
        const id = Buffer.from(`wrapped:${s}`);
        store.set(id.toString(), s);
        return id;
      },
      decryptString: (b) => b.toString().replace(/^wrapped:/, ''),
    },
  };
});

const { app } = require('electron');
const cs = require('./crypto-store');

let tmpDir;
beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dapp-crypto-'));
  app.getPath.mockReturnValue(tmpDir);
  cs._reset();
});
afterEach(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

test('creates a wrapped key once and reloads it', () => {
  const k1 = cs.getProfileKey();
  expect(k1.length).toBe(32);
  expect(fs.existsSync(path.join(tmpDir, 'dapp-files', 'key.enc'))).toBe(true);
  cs._reset();
  const k2 = cs.getProfileKey();
  expect(k2.equals(k1)).toBe(true);
});

test('round-trips with AAD and rejects tampering', () => {
  const key = cs.getProfileKey();
  const blob = cs.encrypt(key, Buffer.from('hello'), 'name-hash');
  expect(cs.decrypt(key, blob, 'name-hash').toString()).toBe('hello');
  expect(() => cs.decrypt(key, blob, 'other')).toThrow();
  const bad = Buffer.from(blob);
  bad[bad.length - 1] ^= 1;
  expect(() => cs.decrypt(key, bad, 'name-hash')).toThrow();
});

test('a basic_text backend still stores, reporting weak protection', () => {
  const { safeStorage } = require('electron');
  const orig = safeStorage.getSelectedStorageBackend;
  safeStorage.getSelectedStorageBackend = () => 'basic_text';
  try {
    const k = cs.getProfileKey();
    expect(k.length).toBe(32);
    expect(cs.keyProtection()).toBe('weak');
    expect(cs.storageAvailable()).toBe(true);
    const raw = fs.readFileSync(path.join(tmpDir, 'dapp-files', 'key.enc'));
    expect(raw.subarray(0, 4).toString('latin1')).toBe('FDK1');
  } finally {
    safeStorage.getSelectedStorageBackend = orig;
  }
});

test('no credential store at all still stores, reporting no protection, and reloads', () => {
  const { safeStorage } = require('electron');
  const orig = safeStorage.isEncryptionAvailable;
  safeStorage.isEncryptionAvailable = () => false;
  try {
    const k1 = cs.getProfileKey();
    expect(cs.keyProtection()).toBe('none');
    const raw = fs.readFileSync(path.join(tmpDir, 'dapp-files', 'key.enc'));
    expect(raw.subarray(0, 4).toString('latin1')).toBe('FDK0');
    cs._reset();
    expect(cs.getProfileKey().equals(k1)).toBe(true);
    expect(cs.keyProtection()).toBe('none');
  } finally {
    safeStorage.isEncryptionAvailable = orig;
  }
});

test('a plain key is wrapped the first time a credential store is available', () => {
  const { safeStorage } = require('electron');
  const orig = safeStorage.isEncryptionAvailable;
  safeStorage.isEncryptionAvailable = () => false;
  let k1;
  try {
    k1 = cs.getProfileKey();
    expect(cs.keyProtection()).toBe('none');
  } finally {
    safeStorage.isEncryptionAvailable = orig;
  }
  const keyPath = path.join(tmpDir, 'dapp-files', 'key.enc');
  expect(fs.readFileSync(keyPath).subarray(0, 4).toString('latin1')).toBe('FDK0');
  // Files written under the plain key stay readable: the key is unchanged.
  const blob = cs.encrypt(k1, Buffer.from('kept'), 'name-hash');
  cs._reset();
  const k2 = cs.getProfileKey();
  expect(k2.equals(k1)).toBe(true);
  expect(cs.keyProtection()).toBe('os');
  expect(fs.readFileSync(keyPath).subarray(0, 4).toString('latin1')).toBe('FDK1');
  expect(cs.decrypt(k2, blob, 'name-hash').toString()).toBe('kept');
  cs._reset();
  expect(cs.getProfileKey().equals(k1)).toBe(true);
  expect(cs.keyProtection()).toBe('os');
});

test('reads a wrapped key written without an envelope', () => {
  const { safeStorage } = require('electron');
  const dir = path.join(tmpDir, 'dapp-files');
  fs.mkdirSync(dir, { recursive: true });
  const key = Buffer.alloc(32, 7);
  fs.writeFileSync(path.join(dir, 'key.enc'), safeStorage.encryptString(key.toString('hex')));
  expect(cs.getProfileKey().equals(key)).toBe(true);
  expect(cs.keyProtection()).toBe('os');
});

test('a store that failed is tried again after a while, not held unavailable for the session', () => {
  const { safeStorage } = require('electron');
  const orig = safeStorage.encryptString;
  safeStorage.encryptString = () => {
    throw new Error('keychain locked');
  };
  const realNow = Date.now;
  try {
    expect(() => cs.getProfileKey()).toThrow('store_unavailable');
    expect(cs.storageAvailable()).toBe(false);
    safeStorage.encryptString = orig;
    // Still within the retry window: the failure stands.
    expect(() => cs.getProfileKey()).toThrow('store_unavailable');
    Date.now = () => realNow() + 31000;
    expect(cs.getProfileKey()).toHaveLength(32);
    expect(cs.storageAvailable()).toBe(true);
  } finally {
    safeStorage.encryptString = orig;
    Date.now = realNow;
  }
});
