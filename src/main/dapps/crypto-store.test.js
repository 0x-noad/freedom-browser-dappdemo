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
