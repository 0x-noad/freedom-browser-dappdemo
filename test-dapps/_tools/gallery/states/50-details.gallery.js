// freedom://dapps/<key>, a dApp's details page (SPEC §10.4; providers' §9.2):
// the page whole for a dApp that holds everything, one that was just added,
// one with a single permission, a `dev:` one, a blocked one and a key that is
// no dApp's; and its parts alone where one part is what changes (a tile, the
// Permissions list, the note over it, Settings, the activity log).

'use strict';

const { test, expect } = require('../fixtures');
const { text, vault, notesData, notesRecords, set, NOTES_FULL } = require('../world');

const SPEC = ['SPEC §10.4'];
// The most one Safe value may hold (safe-service SAFE_LIMITS.VALUE).
const SAFE_VALUE = 8 * 1024 * 1024;
const tile = (id) => `[data-test="dapp-section-${id}"]`;
const detailsUrl = (g, id) => `freedom://dapps/${encodeURIComponent(g.key(id))}`;

/** The details page of a dApp, in a tab of its own, the pane closed. */
async function details(g, id, { tab = true } = {}) {
  await g.closePane();
  if (tab) await g.newTab();
  const page = await g.internal(detailsUrl(g, id));
  await expect(page.locator('#d-name')).toHaveText(g.cast.CAST[id].name);
  return page;
}

/** The page again, after something changed in main that no page heard of. */
async function again(g, page, id) {
  await g.nudge(g.key(id));
  await page.waitForTimeout(150);
}

const part = (page, g, root, def) =>
  g.capturePage(page, { surface: 'details', spec: SPEC, root, ...def });

test('a dApp that holds everything', async ({ g }) => {
  test.setTimeout(300_000);
  const key = g.key('notes');
  const note = {
    text: 'Search is faster, and a notebook can be exported as one file.\nFixed: the last heading of an export was dropped.',
    url: 'https://fieldnotes.example/releases/1.4.0',
  };
  await g.serve('notes', 'base', { patch: { releaseNote: note } });
  await g.add('notes');
  await g.tick(20);
  await notesData(g);
  await g.tick(5);
  await g.done('notes', `window.dapp.files.list({ author: 'self' })`);
  // A later visit: a write made twice, one a limit stops, a publish the user refuses.
  await g.tick(2 * 3600);
  await g.go(`http://localhost:${g.cast.PORT}/`);
  await g.tick(1800);
  await g.open('notes');
  await g.tick(4);
  for (let i = 0; i < 2; i++)
    await g.done('notes', `window.dapp.safe.set({ key: 'draft', value: ${text(1800 + i)} })`);
  await g.tick(6);
  await g.call('notes', `window.dapp.safe.set({ key: 'archive', value: ${text(SAFE_VALUE + 1)} })`);
  await expect.poll(() => g.result('notes')).toBeTruthy();
  await g.tick(9);
  await g.call(
    'notes',
    `window.swarm.publishData({ data: ${text(2048)}, contentType: 'text/markdown', name: 'april.md' })`
  );
  await g.prompt();
  await g.tick(5);
  await g.reject();
  await expect.poll(() => g.result('notes')).toBeTruthy();
  await notesRecords(g);
  await g.tick(30);

  const page = await details(g, 'notes');
  await expect(page.locator('[data-test="wallet-account"]')).toBeVisible();
  await expect(page.locator('[data-test="swarm-feed"]')).toHaveCount(1);
  // The feed identity's address, cut short: its feed's owner.
  await expect(page.locator('[data-test="swarm-identity"]')).toContainText('0x5c1f…a953');
  // Auto-approve on for one permission.
  await set(page, '[data-test="cap-row-swarm:feeds"] [data-test="cap-auto"]', true);
  const full = `${NOTES_FULL} Its build carries a release note. Two visits: the first with its writes, the second, two and a half hours later, with a Safe value written twice, a write the Safe’s limit for one value stops and a publish refused at its prompt. Open freedom://dapps and click its tile; tick Auto-approve on “Create and update Feeds”.`;
  await g.capturePage(page, {
    surface: 'details',
    state: 'full',
    title:
      'A dApp that holds every permission, with data under all four providers, a wallet connection and a release note',
    reach: full,
    spec: [
      ...SPEC,
      'SPEC §6.14',
      'providers/safe.md §9.2',
      'providers/files.md §9.2',
      'providers/swarm.md §9.2',
      'providers/radicle.md §9.2',
    ],
    rows: [112, 113, 114, 131, 132, 133, 134, 135, 136],
    note: 'The page is taller than its tab shows (1,200 × 712): the picture is the page whole.',
  });

  // Every visit open, and a permission's note.
  const closed = page.locator('#d-activity [aria-expanded="false"]');
  while (await closed.count()) await closed.first().click();
  await part(page, g, '[data-test="dapp-section-activity"]', {
    state: 'activity-open',
    title:
      'The activity log with both visits open: calls made more than once, one a limit stopped, one refused',
    reach: `${full} Click the earlier visit’s line.`,
    spec: [...SPEC, 'SPEC §6.12'],
    variantOf: 'full',
  });
  await page.locator('[data-test="cap-row-files:read"] [data-test="cap-info"]').click();
  await page.locator('[data-test="cap-row-swarm:publish"] [data-test="cap-info"]').click();
  await part(page, g, '[data-test="dapp-section-permissions"]', {
    state: 'permissions-info-open',
    title: 'Permissions with the (i) of two rows open',
    reach: `${full} Click the (i) of “Read files other dApps shared” and of “Publish from your node”.`,
    variantOf: 'full',
  });

  // Rows switched off: the row stays, muted, and a provider with no row on has its tile greyed.
  for (const id of [
    'swarm:publish',
    'swarm:feeds',
    'swarm:signing',
    'swarm:messaging',
    'files:read',
  ]) {
    await set(page, `[data-test="cap-row-${id}"] [data-test="cap-switch"]`, false);
    await expect(page.locator(`[data-test="cap-row-${id}"]`)).toHaveAttribute('data-on', 'false');
  }
  await expect(page.locator(tile('swarm'))).toHaveAttribute('data-active', 'false');
  await g.capturePage(page, {
    surface: 'details',
    state: 'permissions-off',
    title:
      'Permissions with rows switched off (the four of Swarm, one of Files): the rows stay, muted, and the Swarm tile is greyed',
    reach: `${full} Switch off the four Swarm rows and “Read files other dApps shared”.`,
    spec: SPEC,
    rows: [112, 134],
    variantOf: 'full',
  });

  // Settings: Agent control off hides the two boxes; on, they can be ticked.
  await set(page, '[data-test="dapp-agent-auto-add"]', true);
  await part(page, g, '[data-test="dapp-section-settings"]', {
    state: 'settings-agent-auto',
    title: 'Settings with Freedom Agent control on and “Auto-approve adding files” ticked',
    reach: `${full} Tick Auto-approve adding files.`,
    spec: [...SPEC, 'SPEC §9.2'],
  });
  await set(page, '[data-test="dapp-agent-control"]', false);
  await expect(page.locator('[data-test="dapp-agent-auto"]')).toBeHidden();
  await part(page, g, '[data-test="dapp-section-settings"]', {
    state: 'settings-agent-off',
    title: 'Settings with Freedom Agent control off: the two Auto-approve boxes are gone',
    reach: `${full} Switch off Allow Freedom Agent control.`,
    spec: [...SPEC, 'SPEC §9.2'],
  });

  // Paused: Resume in place of Pause, the dot grey.
  await page.locator('[data-test="dapp-pause"]').click();
  await expect(page.locator('[data-test="dapp-pause"]')).toHaveText('Resume');
  await part(page, g, tile('about'), {
    state: 'about-paused',
    title: 'The About tile of a paused dApp: Resume in place of Pause, and the state’s dot',
    reach: `${full} Click Pause.`,
    spec: [...SPEC, 'SPEC §6.9'],
  });

  // The confirms are the system's own boxes: their words are checked here (unreached.js).
  const asked = await g.confirmWords(page, () =>
    page.locator('[data-test="safe-delete-all"]').click()
  );
  expect(asked).toBe('Delete everything Field Notes keeps in its safe? This cannot be undone.');
  // One value asks too, by its key.
  const first = await page.locator('[data-test="safe-key"]').first().getAttribute('data-key');
  expect(
    await g.confirmWords(page, () =>
      page.locator('[data-test="safe-key"] [data-test="safe-delete"]').first().click()
    )
  ).toBe(`Delete ${first}? This cannot be undone.`);
  await expect(page.locator('[data-test="safe-key"]')).toHaveCount(3);

  // The vault locked: the Safe tile has Unlock in place of its keys and of Export.
  await vault(g, { exists: true, sealed: false, locked: true }, { reason: 'user' });
  await again(g, page, 'notes');
  await expect(page.locator('[data-test="safe-unlock"]')).toBeVisible();
  await part(page, g, tile('safe'), {
    state: 'tile-safe-locked',
    title:
      'The Safe tile while the identity is locked: its usage, Unlock, and one line in place of the keys',
    reach: `${full} Lock the identity (set from the main process).`,
    spec: [...SPEC, 'SPEC §10.7', 'providers/safe.md §9.2'],
  });
  await vault(g, { exists: true, sealed: false, locked: false });
  await again(g, page, 'notes');
  await expect(page.locator('[data-test="safe-key"]')).toHaveCount(3);

  // Another recovery phrase: what the first one encrypted is one entry, the user's to delete.
  await vault(g, { exists: true, sealed: false, locked: false, keyring: 'second' });
  await again(g, page, 'notes');
  await expect(page.locator('[data-test="safe-previous"]')).toBeVisible();
  const second =
    'The identity is then replaced by another recovery phrase (set from the main process): what the first one encrypted stays on disk, unreadable.';
  await part(page, g, tile('safe'), {
    state: 'tile-safe-previous-identity',
    title: 'The Safe tile after the identity was replaced: the entry “From a previous identity”',
    reach: `${full} ${second}`,
    spec: [...SPEC, 'SPEC §6.11', 'providers/safe.md §9.2'],
  });
  expect(
    await g.confirmWords(page, () => page.locator('[data-test="safe-previous"] button').click())
  ).toBe('Delete what a previous identity left of this safe? This cannot be undone.');

  // Remove dApp for it: the row the pane's sheet adds.
  await page.locator('[data-test="dapp-remove"]').click();
  await expect(g.window.locator('#dapp-sheet-title')).toHaveText('Remove dApp');
  await g.prompt();
  await g.captureSheet({
    surface: 'sheet-remove',
    state: 'previous-identity',
    title: 'Remove dApp for a dApp with a Safe kept from a previous identity',
    reach: `${full} ${second} On its details page, click Remove.`,
    spec: ['SPEC §8.4', 'SPEC §6.11'],
    rows: [111, 127],
  });
  await g.reject();
  expect(key).toBe('fieldnotes.eth');
});

test('a dApp just added, one with a single permission, and a key that is no dApp’s', async ({
  g,
}) => {
  await g.add('weather');
  let page = await details(g, 'weather');
  await g.capturePage(page, {
    surface: 'details',
    state: 'no-data',
    title:
      'A dApp just added, with nothing stored: its tiles without data, one open visit with no calls',
    reach:
      'Weather Log (Safe and Files), added a moment ago. Open freedom://dapps and click its tile.',
    spec: [...SPEC, 'providers/safe.md §9.2', 'providers/files.md §9.2'],
    rows: [131],
  });

  await g.add('reader');
  page = await details(g, 'reader', { tab: false });
  await g.capturePage(page, {
    surface: 'details',
    state: 'one-permission',
    title: 'A dApp that holds a single permission: About and the tile of its one provider',
    reach:
      'Reading Room (Read files other dApps shared), added. Open freedom://dapps and click its tile.',
    spec: SPEC,
  });

  // A build that asks for a newer specification than this Freedom has: marked, nothing blocked.
  await g.serve('atlas', 'base', { patch: { minSpecVersion: '9' } });
  await g.add('atlas');
  page = await details(g, 'atlas', { tab: false });
  await expect(page.locator('[data-test="dapp-min-spec"]')).toBeVisible();
  await part(page, g, tile('about'), {
    state: 'about-needs-newer',
    title: 'The About tile of a dApp whose build asks for a newer Freedom: the line “Needs spec”',
    reach:
      'Atlas of Small Places, its manifest saying minSpecVersion "9", added. Open freedom://dapps and click its tile.',
    spec: [...SPEC, 'SPEC §4.2'],
    variantOf: 'full',
  });

  // Addresses of the author's that Freedom does not open (SPEC §4.2): text, never a link.
  await g.serve('kiln', 'base', {
    patch: {
      homepage: 'freedom://settings',
      source: 'ftp://kiln.example/src',
      author: { name: 'Kiln Works', url: 'file:///Users/Shared/kiln.html' },
      releaseNote: { text: 'Firing schedules can be shared.', url: 'freedom://dapps/log' },
    },
  });
  await g.add('kiln');
  page = await details(g, 'kiln', { tab: false });
  for (const id of ['dapp-homepage', 'dapp-source', 'dapp-release-note-url'])
    await expect(page.locator(`[data-test="${id}"]`)).not.toHaveClass(/dp-link/);
  await expect(page.locator('[data-test="dapp-author-link"]')).toHaveCount(0);
  await part(page, g, tile('about'), {
    state: 'about-urls-not-opened',
    title:
      'The About tile of a dApp whose manifest gives addresses Freedom does not open: each is text, none a link',
    reach:
      'Kiln, its manifest giving homepage freedom://settings, source ftp://kiln.example/src, an author url file:///Users/Shared/kiln.html and a release note whose url is freedom://dapps/log, added. Open freedom://dapps and click its tile.',
    spec: [...SPEC, 'SPEC §4.2'],
    rows: [152],
    variantOf: 'full',
  });

  const missing = await g.internal('freedom://dapps/nothing.eth');
  await expect(missing.locator('[data-test="dapp-missing"]')).toBeVisible();
  await g.capturePage(missing, {
    surface: 'details',
    state: 'missing',
    title: 'The details page of a key that is no added dApp’s: “No such dApp”',
    reach: 'Open freedom://dapps/nothing.eth.',
    spec: SPEC,
  });
});

test('the activity log of a dApp with no visit kept', async ({ g }) => {
  await g.add('reader');
  // Its tab leaves it: the visit ends. Then the whole log is cleared.
  await g.go(`http://localhost:${g.cast.PORT}/`);
  await g.closePane();
  await g.newTab();
  const log = await g.internal('freedom://dapps/log');
  log.once('dialog', (dialog) => dialog.accept());
  await log.locator('[data-test="log-clear"]').click();
  await expect(log.locator('[data-test="dlog-session"]')).toHaveCount(1);
  const page = await g.internal(detailsUrl(g, 'reader'));
  await expect(page.locator('#d-name')).toHaveText(g.cast.CAST.reader.name);
  await expect(page.locator('#d-activity .dlog-none')).toHaveText('No activity yet');
  await part(page, g, '[data-test="dapp-section-activity"]', {
    state: 'activity-empty',
    title: 'The activity log of a dApp with no visit kept: “No activity yet”',
    reach:
      'Reading Room, added; its tab then goes to another site. On freedom://dapps/log click Clear all and confirm. Open the dApp’s details page.',
    spec: [...SPEC, 'SPEC §10.9'],
    variantOf: 'activity-open',
  });
});

test('waiting on an update, on a key change, blocked, re-added after a key change, unsigned', async ({
  g,
}) => {
  test.setTimeout(300_000);
  const { window } = g;
  const indicator = window.locator('#dapp-indicator');
  const state = (id) => expect(indicator).toHaveAttribute('data-state', id, { timeout: 15_000 });

  // In the dApps' own tab, one after the other: what each is left waiting on.
  await g.add('press');
  await g.tick(60);
  await g.serve('press', 'v2.2', { patch: { version: '2.2.0' } });
  await g.open('press');
  await state('update-waiting');

  await g.add('chorus');
  await g.tick(60);
  await g.serve('chorus', 'other-key', { patch: { version: '1.2.0' }, key: 'third' });
  await g.open('chorus');
  await state('key-change');

  await g.add('weather');
  await g.done('weather', `window.dapp.safe.set({ key: 'station', value: ${text(640)} })`);
  await g.done(
    'weather',
    `window.dapp.files.write({ name: 'june.csv', data: ${text(18 * 1024)}, type: 'text/csv', visibility: 'private' })`
  );
  await g.tick(60);
  await g.serve('weather', 'no-manifest', { status: 404 });
  await g.open('weather');
  await state('error-reading');

  await g.add('notes');
  await g.done('notes', `window.dapp.safe.set({ key: 'draft', value: ${text(1800)} })`);
  await g.done(
    'notes',
    `window.dapp.files.write({ name: 'journal.md', data: ${text(350 * 1024)}, type: 'text/markdown', visibility: 'private' })`
  );
  await g.tick(60);
  await g.serve('notes', 'other-key', { patch: { version: '1.5.0' }, key: 'third' });
  await g.open('notes');
  await state('key-change');
  await g.review();
  await window.locator('#dapp-sheet-approve').click();
  await expect(window.locator('#dapp-sheet-title')).toHaveText('Add dApp');
  await g.prompt();
  await g.approve();
  await state('connected');
  await g.tick(30);

  await g.add('tides');

  // Their pages, in one tab.
  let page = await details(g, 'press');
  await expect(page.locator('#d-pending')).toBeVisible();
  await part(page, g, '#d-pending', {
    state: 'note-update-waiting',
    title:
      'The note over Permissions while an update waits: the two versions, and where to review it',
    reach:
      'Small Press, added at 2.1.0; its name now serves 2.2.0 (same signing key) and the dApp was loaded again. Open freedom://dapps and click its tile.',
    spec: [...SPEC, 'SPEC §5.4'],
  });

  page = await details(g, 'chorus', { tab: false });
  await expect(page.locator('#d-pending')).toBeVisible();
  await part(page, g, '#d-pending', {
    state: 'note-key-change',
    title: 'The note over Permissions after the signing key changed',
    reach:
      'Chorus, added; its name now serves a build signed by a key the first did not endorse, and the dApp was loaded again. Open freedom://dapps and click its tile.',
    spec: [...SPEC, 'SPEC §5.7'],
  });

  page = await details(g, 'weather', { tab: false });
  await expect(page.locator('#d-pending')).toBeVisible();
  await expect(page.locator('#d-permissions')).toHaveClass(/dp-blocked/);
  await g.capturePage(page, {
    surface: 'details',
    state: 'blocked',
    title:
      'A dApp blocked by a failed update: the note, Permissions and Freedom Agent control greyed and inert, its data still listed',
    reach:
      'Weather Log, added, with one Safe value and one private file; its name now serves a build with no freedom-manifest.json, and the dApp was loaded again. Open freedom://dapps and click its tile.',
    spec: [...SPEC, 'SPEC §5.6'],
    rows: [124, 159],
  });

  page = await details(g, 'notes', { tab: false });
  await expect(page.locator('[data-test="safe-held"]')).toBeVisible();
  const held =
    'Field Notes, added at 1.4.0; it wrote one Safe value and one private file. Its name then served 1.5.0, signed by another key; the dApp was opened, Review on the banner, Re-add… on Signing key changed and Add on the new build’s Add dApp. Open freedom://dapps and click its tile.';
  await part(page, g, tile('safe'), {
    state: 'tile-safe-previous-build',
    title:
      'The Safe tile of a dApp re-added after a key change: the previous build’s safe, set apart',
    reach: held,
    spec: [...SPEC, 'SPEC §5.7', 'providers/safe.md §9.2'],
    rows: [111],
  });
  await part(page, g, tile('files'), {
    state: 'tile-files-previous-build',
    title: 'The Files tile of a dApp re-added after a key change: “previous build” and its size',
    reach: held,
    spec: [...SPEC, 'SPEC §5.7', 'providers/files.md §9.2'],
    rows: [111],
  });
  expect(
    await g.confirmWords(page, () =>
      page.locator('[data-test="safe-held"] button', { hasText: 'Delete' }).click()
    )
  ).toBe('Delete the safe of the previous build? This cannot be undone.');

  page = await details(g, 'tides', { tab: false });
  await expect(page.locator('[data-test="dapp-signed"]')).toHaveText('unsigned');
  await part(page, g, tile('about'), {
    state: 'about-unsigned',
    title: 'The About tile of an unsigned dApp: the red “unsigned” tag, and no Signed by',
    reach: 'Tide Tables (unsigned), added. Open freedom://dapps and click its tile.',
    spec: [...SPEC, 'SPEC §4.6'],
  });
});

test.describe('with the developer setting on', () => {
  test.use({ seedSettings: { dappsDeveloperRealm: true } });

  test('a dev: dApp', async ({ g }) => {
    await g.add('sketch');
    await g.done('sketch', `window.dapp.safe.set({ key: 'page', value: ${text(900)} })`);
    await g.done(
      'sketch',
      `window.dapp.files.write({ name: 'study.svg', data: ${text(6 * 1024)}, type: 'text/plain', visibility: 'shared' })`
    );
    const page = await details(g, 'sketch');
    await g.capturePage(page, {
      surface: 'details',
      state: 'dev',
      title:
        'A dev: dApp: the DEV tag, its key with the port, unsigned; tiles of providers it holds no data under',
      reach:
        'Developer mode on (Settings). Sketchbook, served from this computer (sketch.localhost), added, with one Safe value and one shared file. Open freedom://dapps and click its tile.',
      spec: [...SPEC, 'SPEC §7'],
    });
  });
});
