const path = require('path');
const fs = require('fs');
const os = require('os');

jest.mock('electron', () => ({
  app: { getPath: jest.fn(), isPackaged: false },
  safeStorage: {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'keychain',
    encryptString: (s) => Buffer.from(`w:${s}`),
    decryptString: (b) => b.toString().slice(2),
  },
}));

const { app } = require('electron');
const cryptoStore = require('./crypto-store');
const activity = require('./activity-log');

let tmpDir;
beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dapp-activity-'));
  app.getPath.mockReturnValue(tmpDir);
  cryptoStore._reset();
  activity._reset();
});
afterEach(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

test('entries are kept under the data key: a private file name is nowhere on disk in clear', () => {
  activity.record('name.eth', {
    provider: 'files',
    action: 'write',
    target: 'private/secret-plan.txt',
    size: 3,
  });
  expect(activity.get('name.eth')[0]).toMatchObject({
    action: 'write',
    target: 'private/secret-plan.txt',
  });
  const enc = fs.readFileSync(path.join(tmpDir, 'dapp-activity.enc'));
  expect(enc.toString('latin1')).not.toContain('secret-plan');
  expect(fs.existsSync(path.join(tmpDir, 'dapp-activity.json'))).toBe(false);
  activity._reset();
  expect(activity.get('name.eth')).toHaveLength(1);
  activity.clear('name.eth');
  activity._reset();
  expect(activity.get('name.eth')).toEqual([]);
});

test('a log an earlier build kept in clear is imported once and removed', () => {
  const legacy = path.join(tmpDir, 'dapp-activity.json');
  fs.writeFileSync(
    legacy,
    JSON.stringify({
      version: 1,
      log: { 'name.eth': [{ t: Date.now(), action: 'write', target: 'private/old.txt' }] },
    })
  );
  expect(activity.get('name.eth')[0].target).toBe('private/old.txt');
  expect(fs.existsSync(legacy)).toBe(false);
  expect(fs.existsSync(path.join(tmpDir, 'dapp-activity.enc'))).toBe(true);
});
