const path = require('path');
const fs = require('fs');
const os = require('os');

jest.mock('electron', () => ({
  app: { getPath: jest.fn(), isPackaged: false },
}));

const { app } = require('electron');
const activity = require('./activity-log');

let tmpDir;
beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dapp-activity-'));
  app.getPath.mockReturnValue(tmpDir);
  activity._reset();
});
afterEach(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

test('entries are kept in clear in the profile directory and survive a reload; Clear empties them', () => {
  activity.record('name.eth', {
    provider: 'files',
    action: 'write',
    target: 'private/plan.txt',
    size: 3,
  });
  expect(activity.get('name.eth')[0]).toMatchObject({
    action: 'write',
    target: 'private/plan.txt',
  });
  // SPEC.md §6.11: logs are never gated by the vault, so the file needs no data key.
  expect(fs.existsSync(path.join(tmpDir, 'dapp-activity.json'))).toBe(true);
  activity._reset();
  expect(activity.get('name.eth')).toHaveLength(1);
  activity.clear('name.eth');
  activity._reset();
  expect(activity.get('name.eth')).toEqual([]);
});

test('a log an earlier build kept encrypted is left alone and an empty log starts', () => {
  fs.writeFileSync(path.join(tmpDir, 'dapp-activity.enc'), Buffer.from('FDF1garbage'));
  expect(activity.get('name.eth')).toEqual([]);
  expect(fs.existsSync(path.join(tmpDir, 'dapp-activity.enc'))).toBe(true);
});
