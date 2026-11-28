const path = require('path');
const fs = require('fs');
const os = require('os');

jest.mock('electron', () => ({ app: { getPath: jest.fn() } }));

const { app } = require('electron');
const uiStore = require('./ui-store');

let tmpDir;
beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dapp-ui-'));
  app.getPath.mockReturnValue(tmpDir);
  uiStore._reset();
});
afterEach(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

describe('dismissed standing notes, kept per profile', () => {
  test('a dismissal is remembered across a reload, once; Restore brings every note back', () => {
    expect(uiStore.dismissedNotes()).toEqual([]);
    expect(uiStore.dismissNote('permissions-settings')).toEqual(['permissions-settings']);
    expect(uiStore.dismissNote('permissions-settings')).toEqual(['permissions-settings']);
    expect(uiStore.dismissNote('log-entries-stay')).toEqual([
      'permissions-settings',
      'log-entries-stay',
    ]);
    uiStore._reset();
    expect(uiStore.dismissedNotes()).toEqual(['permissions-settings', 'log-entries-stay']);
    expect(JSON.parse(fs.readFileSync(path.join(tmpDir, 'dapp-ui.json'), 'utf8'))).toEqual({
      version: 1,
      dismissedNotes: ['permissions-settings', 'log-entries-stay'],
    });
    expect(uiStore.restoreNotes()).toEqual([]);
    uiStore._reset();
    expect(uiStore.dismissedNotes()).toEqual([]);
  });

  test('only a note id is kept: nothing else a page sends', () => {
    for (const bad of [undefined, null, 7, '', 'Has Spaces', '<b>', 'x'.repeat(65), { id: 'a' }])
      expect(uiStore.dismissNote(bad)).toEqual([]);
    expect(fs.existsSync(path.join(tmpDir, 'dapp-ui.json'))).toBe(false);
  });
});
