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

const logs = () => {
  try {
    return fs.readdirSync(path.join(tmpDir, 'dapp-activity'));
  } catch {
    return [];
  }
};

test('entries are kept under the files key: a file name is nowhere on disk in clear (§6.12, §8.1)', () => {
  activity.record('name.eth', { provider: 'files', action: 'write', target: 'secret-plan.txt', mark: 'private' });
  expect(activity.get('name.eth')[0]).toMatchObject({
    action: 'write',
    target: 'secret-plan.txt',
    mark: 'private',
  });
  const [file] = logs();
  expect(file).not.toContain('name');
  const enc = fs.readFileSync(path.join(tmpDir, 'dapp-activity', file), 'latin1');
  expect(enc).not.toContain('secret-plan');
  activity._reset();
  expect(activity.get('name.eth')).toHaveLength(1);
  activity.clear('name.eth');
  activity._reset();
  expect(activity.get('name.eth')).toEqual([]);
});

test('readable through a lock; sealed, entries wait in memory and land at the next unseal', () => {
  activity.record('name.eth', { provider: 'files', action: 'write', target: 'a.txt' });
  identityKeys._setForTests({ ...OPEN, locked: true });
  expect(activity.readable()).toBe(true);
  expect(activity.get('name.eth')).toHaveLength(1);
  identityKeys._setForTests({ ...OPEN, sealed: true });
  expect(activity.readable()).toBe(false);
  expect(() => activity.get('name.eth')).toThrow('locked');
  activity.record('name.eth', { provider: 'core', action: 'paused' });
  identityKeys._setForTests(OPEN);
  expect(activity.get('name.eth').map((e) => e.action)).toEqual(['paused', 'write']);
});

test("Clear while sealed takes one dapp's log and leaves the others", () => {
  activity.record('a.eth', { provider: 'files', action: 'write', target: 'a.txt' });
  activity.record('b.eth', { provider: 'files', action: 'write', target: 'b.txt' });
  identityKeys._setForTests({ ...OPEN, sealed: true });
  activity.record('a.eth', { provider: 'core', action: 'paused' });
  activity.clear('a.eth');
  identityKeys._setForTests(OPEN);
  expect(activity.get('a.eth')).toEqual([]);
  expect(activity.get('b.eth')).toHaveLength(1);
});

test('a log written by another identity starts afresh; a damaged one is dropped', () => {
  activity.record('name.eth', { provider: 'files', action: 'write', target: 'a.txt' });
  identityKeys._setForTests({ ...OPEN, keyring: 'another phrase' });
  expect(activity.get('name.eth')).toEqual([]);
  activity.record('name.eth', { provider: 'files', action: 'write', target: 'b.txt' });
  expect(activity.get('name.eth')).toHaveLength(1);
  fs.writeFileSync(path.join(tmpDir, 'dapp-activity', logs()[0]), 'garbage');
  activity._reset();
  expect(activity.get('name.eth')).toEqual([]);
});

test('a ring of 1 000 entries, none older than 30 days', () => {
  for (let i = 0; i < 1003; i++) activity.record('n.eth', { provider: 'files', action: 'write', target: `f${i}` });
  const log = activity.get('n.eth');
  expect(log).toHaveLength(activity.MAX_ENTRIES);
  expect(log[0].target).toBe('f1002');
  expect(log.at(-1).target).toBe('f3');
  const real = Date.now;
  Date.now = () => real() + activity.MAX_AGE_MS + 1000;
  try {
    expect(activity.get('n.eth')).toEqual([]);
  } finally {
    Date.now = real;
  }
});
