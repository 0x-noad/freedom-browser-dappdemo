const path = require('path');
const fs = require('fs');
const os = require('os');

jest.mock('electron', () => ({
  app: { getPath: jest.fn(), isPackaged: false },
}));

const { app } = require('electron');
const identityKeys = require('./identity-keys');
const activity = require('./activity-log');

const OPEN = { exists: true, sealed: false, locked: false };

let tmpDir;
beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dapp-activity-'));
  app.getPath.mockReturnValue(tmpDir);
  identityKeys._reset();
  identityKeys._setForTests(OPEN);
  activity._reset();
});
afterEach(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

test('entries are kept under the shared key: a private file name is nowhere on disk in clear (§6.12, §8.1)', () => {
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
  const enc = fs.readFileSync(path.join(tmpDir, 'dapp-activity.shared.enc'));
  expect(enc.toString('latin1')).not.toContain('secret-plan');
  activity._reset();
  expect(activity.get('name.eth')).toHaveLength(1);
  activity.clear('name.eth');
  activity._reset();
  expect(activity.get('name.eth')).toEqual([]);
});

test('readable once unsealed, through a later lock; unreadable while sealed, with entries buffered and Clear still working', () => {
  activity.record('name.eth', { provider: 'files', action: 'write', target: 'private/a.txt' });
  // The lock drops the private key only: the log stays readable.
  identityKeys._setForTests({ ...OPEN, locked: true });
  expect(activity.readable()).toBe(true);
  expect(activity.get('name.eth')).toHaveLength(1);
  // Sealed: nothing can be read; a record waits in memory and lands on unseal.
  identityKeys._setForTests({ ...OPEN, sealed: true });
  expect(activity.readable()).toBe(false);
  expect(() => activity.get('name.eth')).toThrow('locked');
  activity.record('name.eth', { provider: 'core', action: 'paused' });
  identityKeys._setForTests(OPEN);
  expect(activity.get('name.eth').map((e) => e.action)).toEqual(['paused', 'write']);
  // Clear while sealed removes the file whole: nothing is readable afterwards.
  identityKeys._setForTests({ ...OPEN, sealed: true });
  activity.clear('name.eth');
  identityKeys._setForTests(OPEN);
  expect(activity.get('name.eth')).toEqual([]);
});

test('a log written by another identity starts afresh; a clear-text log of an earlier build is imported once', () => {
  activity.record('name.eth', { provider: 'files', action: 'write', target: 'private/a.txt' });
  identityKeys._setForTests({ ...OPEN, keyring: 'another phrase' });
  expect(activity.get('name.eth')).toEqual([]);
  activity._reset();
  identityKeys._reset();
  identityKeys._setForTests(OPEN);
  fs.rmSync(path.join(tmpDir, 'dapp-activity.shared.enc'), { force: true });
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
  expect(fs.existsSync(path.join(tmpDir, 'dapp-activity.shared.enc'))).toBe(true);
});
