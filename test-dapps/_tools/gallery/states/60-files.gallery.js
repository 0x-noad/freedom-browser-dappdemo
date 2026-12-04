// freedom://files, the explorer (SPEC §10.5; providers/files.md §9): empty,
// with files of every author in every location, its Filter, its search, a
// row's menu for each kind of row, Export's choices, the screens it shows in
// place of the list, the development pool, a previous build's files and a
// previous identity's.

'use strict';

const fs = require('node:fs');
const { test, expect } = require('../fixtures');
const { text, vault, REF, notesData, notesRecords, standIn, agentFile } = require('../world');

const SPEC = ['SPEC §10.5'];

/** The explorer, in a tab of its own, the pane closed. */
async function explorer(g, { tab = true, url = 'freedom://files' } = {}) {
  await g.closePane();
  if (tab) await g.newTab();
  const page = await g.internal(url);
  await expect(page.locator('main:not(.hidden)')).toHaveCount(1);
  return page;
}

const whole = (page, g, def) => g.capturePage(page, { surface: 'files', spec: SPEC, ...def });
const part = (page, g, root, def) => whole(page, g, { root, ...def });
const row = (page, name) => page.locator(`#files-table tbody tr[data-name="${name}"]`);

test('no files; the screens in place of the list', async ({ g }) => {
  const page = await explorer(g);
  await expect(page.locator('#files-empty')).toBeVisible();
  await whole(page, g, {
    state: 'empty',
    title: 'No files yet: the usage line, the toolbar and the empty list',
    reach: 'A new profile with an identity, unlocked. Open freedom://files.',
  });

  await vault(g, { exists: true, sealed: true, locked: true });
  await g.nudge();
  await expect(page.locator('#unlock')).toBeVisible();
  await whole(page, g, {
    state: 'locked',
    title: 'Locked: before the first unlock of a session the page shows this and nothing else',
    reach:
      'The identity has not been unlocked this session (the vault’s state set from the main process). Open freedom://files.',
    spec: [...SPEC, 'SPEC §6.11', 'SPEC §10.7'],
  });

  await vault(g, { exists: false, sealed: true, locked: true });
  await g.nudge();
  await expect(page.locator('#no-identity')).toBeVisible();
  await whole(page, g, {
    state: 'identity-needed',
    title: 'Identity needed: while no identity exists the page shows this and nothing else',
    reach: 'No identity vault exists (set from the main process). Open freedom://files.',
    spec: [...SPEC, 'SPEC §10.7'],
  });
});

test('files of every author, in every location', async ({ g }, testInfo) => {
  test.setTimeout(300_000);
  const { window } = g;
  // A dApp's files: private, shared and here only, published to Swarm; two repositories it seeded.
  await g.add('notes');
  await g.tick(20);
  await notesData(g);
  await notesRecords(g, { wallet: false });
  // A dApp that was removed: its shared file stays, named by its key.
  await g.tick(40);
  await g.add('press');
  await g.done(
    'press',
    `window.dapp.files.write({ name: 'colophon.txt', data: ${text(2100)}, type: 'text/plain', visibility: 'shared' })`
  );
  await window.evaluate((key) => {
    window.dapps.requestRemove(key);
  }, g.key('press'));
  await expect(window.locator('#dapp-sheet-title')).toHaveText('Remove dApp');
  await g.prompt();
  await g.approve();
  await expect(window.locator('#sidebar-dapp-sheet')).toBeHidden();
  // Freedom Agent's file, and the user's own (Add, the system's picker stood in for).
  await g.tick(600);
  await agentFile(g, { name: 'planting-plan.md', type: 'text/markdown', bytes: 5300 });
  const mine = testInfo.outputPath('allotment-rota.txt');
  fs.writeFileSync(mine, 'x'.repeat(1480));
  await standIn(g, [mine]);
  await g.tick(900);

  const page = await explorer(g);
  await expect(page.locator('#files-table tbody tr')).toHaveCount(8);
  await page.locator('[data-test="files-add"]').click();
  await expect(row(page, 'allotment-rota.txt')).toBeVisible();
  await expect(page.locator('#files-table tbody tr')).toHaveCount(9);

  const world =
    'Field Notes, added: it wrote journal.md (private), march.md (shared), zine.pdf and map.png (shared; map.png carries a publication it reported itself). Written from the main process: a publication of zine.pdf Freedom verified, and two repositories Field Notes seeded. Small Press, added, wrote colophon.txt (shared) and was then removed, its shared files kept. Freedom Agent added planting-plan.md in a conversation. Open freedom://files and click Add; choose allotment-rota.txt (the system’s picker is stood in for).';
  await whole(page, g, {
    state: 'list',
    title:
      'Files of every author (a dApp, a removed dApp, the user, Freedom Agent) in every location (private, shared and here only, on Swarm, a Radicle folder)',
    reach: world,
    spec: [...SPEC, 'providers/files.md §9.1'],
    note: 'A name’s tooltip is the system’s own and in no picture: the file’s type, its CID, when it was added and changed, and each publication’s reference; here in the saved page as the title of each name. A folder row’s tooltip is the repository’s rad: id; a date’s, the full time.',
  });

  // The Filter, open; then one author and one place on together.
  await page.locator('[data-test="files-filter"]').click();
  await expect(page.locator('.dp-menu')).toBeVisible();
  await whole(page, g, {
    state: 'filter-open',
    title: 'The Filter open: All, the authors with a file here, the places',
    reach: `${world} Click Filter.`,
    variantOf: 'list',
  });
  await page.locator('.dp-menu [role^="menuitem"]', { hasText: 'Field Notes' }).click();
  await page.locator('[data-test="files-filter"]').click();
  await page.locator('.dp-menu [role^="menuitem"]', { hasText: 'Swarm' }).click();
  await expect(page.locator('#files-table tbody tr')).toHaveCount(2);
  await whole(page, g, {
    state: 'filtered',
    title: 'One author and one place chosen in the Filter: the button names both',
    reach: `${world} In Filter choose Field Notes, then Swarm.`,
    variantOf: 'list',
  });
  // Export, with a filter on: all the files, or the ones shown.
  await page.locator('[data-test="files-export"]').click();
  await expect(page.locator('#export-root .dp-menu')).toBeVisible();
  await part(page, g, '#files-toolbar', {
    state: 'export-choices',
    title: 'Export’s choices while a filter is on: all the files, or the ones shown',
    reach: `${world} In Filter choose Field Notes, then Swarm; click Export.`,
    note: 'With no filter and no search there is the first choice alone. Choosing one opens the system’s folder picker (unreached.js).',
  });
  await page.keyboard.press('Escape');
  await page.locator('[data-test="files-filter"]').click();
  await page.locator('.dp-menu [role^="menuitem"]', { hasText: 'All' }).first().click();
  await expect(page.locator('#files-table tbody tr')).toHaveCount(9);

  // A search.
  await page.locator('#files-search').fill('ma');
  await expect(page.locator('#files-table tbody tr')).toHaveCount(3);
  await whole(page, g, {
    state: 'search-results',
    title:
      'A search with results: the rows whose name or author holds the letters typed (two names, and the key of a removed dApp)',
    reach: `${world} Type “ma” in Search files….`,
    variantOf: 'list',
  });
  await page.locator('#files-search').fill('agent');
  await expect(page.locator('#files-table tbody tr')).toHaveCount(1);
  await part(page, g, '#files-table', {
    state: 'search-author',
    title: 'A search by who added a file: the Author cell’s word is read too',
    reach: `${world} Type “agent” in Search files….`,
    // One row: its date and size are drawn a pixel lower in the saved page, which is 0.26% of so small a picture.
    tolerance: 0.005,
  });
  await page.locator('#files-search').fill('harvest');
  await expect(page.locator('#files-empty')).toBeVisible();
  await whole(page, g, {
    state: 'search-none',
    title: 'A search with no result: “No file matches”',
    reach: `${world} Type “harvest” in Search files….`,
    variantOf: 'list',
  });
  await page.locator('#files-search').fill('');

  // A heading clicked: ascending, then descending, then the list's own order.
  await page.locator('#files-table [data-sort="size"]').click();
  await part(page, g, '#files-table', {
    state: 'sorted',
    title:
      'Sorted by a heading (Size, ascending): the arrow beside it; folders, which have no size, first',
    reach: `${world} Click the Size heading.`,
  });
  await page.locator('#files-table [data-sort="size"]').click();
  await page.locator('#files-table [data-sort="size"]').click();

  // A row's menu, for each kind of row.
  const menu = async (name, state, title, how) => {
    await row(page, name).locator('[data-test="files-more"]').click();
    await expect(page.locator('.dp-menu.float')).toBeVisible();
    await whole(page, g, {
      state,
      title,
      reach: `${world} ${how}`,
      variantOf: 'list',
    });
    await page.keyboard.press('Escape');
    await expect(page.locator('.dp-menu.float')).toHaveCount(0);
  };
  await menu(
    'journal.md',
    'menu-dapp-file',
    'The menu of a dApp’s file (a private one): Mark shared, Publish to Swarm, Copy, Delete',
    'Click the three dots of journal.md.'
  );
  await menu(
    'allotment-rota.txt',
    'menu-user-file',
    'The menu of a file the user added: Mark is greyed (such a file is always shared)',
    'Click the three dots of allotment-rota.txt.'
  );
  await menu(
    'planting-plan.md',
    'menu-agent-file',
    'The menu of a file Freedom Agent added: Mark is greyed',
    'Click the three dots of planting-plan.md.'
  );
  await menu(
    'rad:z3gqcJUoA1n9HaHKufZs5FCSGazv5',
    'menu-folder',
    'The menu of a folder row (a repository a dApp seeded): Open, Copy, Delete',
    'Click the three dots of the first folder.'
  );

  // The confirms are the system's own boxes: their words are checked here (unreached.js).
  const asks = async (name, words) => {
    await row(page, name).locator('[data-test="files-more"]').click();
    expect(
      await g.confirmWords(page, () => page.locator('[data-test="files-row-delete"]').click())
    ).toBe(words);
  };
  await asks('journal.md', 'Delete journal.md? This cannot be undone.');
  await asks(
    'march.md',
    'Delete march.md? This cannot be undone. dApps reading a shared file will see it disappear.'
  );
  await asks(
    'rad:z3gqcJUoA1n9HaHKufZs5FCSGazv5',
    'Delete rad:z3gqcJUoA1n9HaHKufZs5FCSGazv5? This unseeds the repository on this node.'
  );

  // Copy: the row's dots are a check for a moment.
  await row(page, 'march.md').locator('[data-test="files-more"]').click();
  await page.locator('[data-test="files-row-copy"]').click();
  await expect(row(page, 'march.md').locator('[data-test="files-more"]')).toHaveAttribute(
    'title',
    'Copied'
  );
});

test('a previous build’s files, and a previous identity’s', async ({ g }) => {
  test.setTimeout(300_000);
  const { window } = g;
  await g.add('notes');
  await g.done(
    'notes',
    `window.dapp.files.write({ name: 'journal.md', data: ${text(350 * 1024)}, type: 'text/markdown', visibility: 'private' })`
  );
  await g.done(
    'notes',
    `window.dapp.files.write({ name: 'march.md', data: ${text(48 * 1024)}, type: 'text/markdown', visibility: 'shared' })`
  );
  await g.tick(60);
  await g.serve('notes', 'other-key', { patch: { version: '1.5.0' }, key: 'third' });
  await g.open('notes');
  await expect(window.locator('#dapp-indicator')).toHaveAttribute('data-state', 'key-change');
  await g.review();
  await window.locator('#dapp-sheet-approve').click();
  await expect(window.locator('#dapp-sheet-title')).toHaveText('Add dApp');
  await g.prompt();
  await g.approve();
  await expect(window.locator('#dapp-indicator')).toHaveAttribute('data-state', 'connected');
  await g.tick(30);

  const page = await explorer(g);
  await expect(page.locator('#held-section')).toBeVisible();
  const held =
    'Field Notes, added at 1.4.0; it wrote journal.md (private) and march.md (shared). Its name then served 1.5.0, signed by another key; the dApp was opened, Review on the banner, Re-add… on Signing key changed and Add on the new build’s Add dApp. Open freedom://files.';
  await whole(page, g, {
    state: 'previous-build',
    title:
      'Files a signing-key change set aside: the previous build’s private file listed apart, with Export and Delete only',
    reach: held,
    spec: [...SPEC, 'providers/files.md §8.11'],
    rows: [111],
  });
  expect(
    await g.confirmWords(page, () =>
      page.locator('[data-test="files-held-row"] button', { hasText: 'Delete' }).click()
    )
  ).toBe('Delete journal.md of the previous build? This cannot be undone.');

  await vault(g, { exists: true, sealed: false, locked: false, keyring: 'second' });
  await g.nudge(g.key('notes'));
  await expect(page.locator('#previous-identity')).toBeVisible();
  await part(page, g, '#previous-identity', {
    state: 'previous-identity',
    title: 'The entry for what a previous identity encrypted: its size and file count, and Delete',
    reach: `${held} The identity is then replaced by another recovery phrase (set from the main process).`,
    spec: [...SPEC, 'SPEC §6.11'],
  });
  expect(
    await g.confirmWords(page, () => page.locator('[data-test="files-purge-previous"]').click())
  ).toBe('Delete the files a previous identity left? This cannot be undone.');
});

test.describe('with the developer setting on', () => {
  test.use({ seedSettings: { dappsDeveloperRealm: true } });

  test('the development pool', async ({ g }) => {
    await g.add('weather');
    await g.done(
      'weather',
      `window.dapp.files.write({ name: 'june.csv', data: ${text(18 * 1024)}, type: 'text/csv', visibility: 'shared' })`
    );
    await g.add('sketch');
    await g.done(
      'sketch',
      `window.dapp.files.write({ name: 'study.svg', data: ${text(6 * 1024)}, type: 'text/plain', visibility: 'shared' })`
    );
    await g.done(
      'sketch',
      `window.dapp.files.write({ name: 'palette.json', data: ${text(900)}, type: 'application/json', visibility: 'private' })`
    );
    const page = await explorer(g);
    await expect(page.locator('[data-test="files-dev-usage"]')).toBeVisible();
    await whole(page, g, {
      state: 'dev-pool',
      title:
        'The development pool: its own usage beside the pool’s, and the DEV tag on each of its files',
      reach:
        'Developer mode on (Settings). Weather Log, added, wrote june.csv; Sketchbook, a dev: dApp, added, wrote study.svg (shared) and palette.json (private). Open freedom://files.',
      spec: [...SPEC, 'SPEC §10.8'],
    });
  });
});

test('Publish to Swarm, from a row’s menu', async ({ g }) => {
  test.setTimeout(300_000);
  await g.add('weather');
  await g.done(
    'weather',
    `window.dapp.files.write({ name: 'june.csv', data: ${text(18 * 1024)}, type: 'text/csv', visibility: 'shared' })`
  );
  // No Swarm node is asked for anything: the node is stood in for by one that
  // has a usable postage batch, takes the upload and answers a reference.
  await g.main((req, ref) => {
    const { ipcMain } = req('electron');
    globalThis.__galleryPublishReady = false;
    ipcMain.removeHandler('swarm:setup-get-state');
    ipcMain.handle('swarm:setup-get-state', () => ({
      readiness: globalThis.__galleryPublishReady
        ? { ok: true }
        : { ok: false, key: 'storage-pending', message: 'Storage is still reaching the network.' },
    }));
    const bee = req('src/main/swarm/swarm-service.js').getBee();
    bee.stamp.getAll = async () => [
      {
        batchID: { toHex: () => 'ab'.repeat(32) },
        usable: true,
        remainingSize: { toBytes: () => 1e9 },
        duration: { toSeconds: () => 86400 },
      },
    ];
    bee.file.upload = async (_batch, stream) => {
      for await (const chunk of stream) void chunk;
      return { reference: { toHex: () => ref }, tagUid: undefined };
    };
  }, REF.zine);

  const page = await explorer(g);
  await row(page, 'june.csv').locator('[data-test="files-more"]').click();
  await page.locator('[data-test="files-row-publish"]').click();
  const publish = await g.pageFor('/pages/publish.html');
  await expect(publish.locator('[data-test="publish-staged"]')).toBeVisible();
  await expect(publish.locator('#publish-staged-name')).toHaveText('june.csv');
  const sent =
    'Weather Log, added, wrote june.csv (shared). Open freedom://files, click the three dots of june.csv, then Publish to Swarm: freedom://publish opens in a new tab.';
  const shipped =
    'The page is the shipped freedom://publish; what the dApps work adds to it is the file sent from freedom://files, shown in the place of its three cards.';
  // Everything else on the page is upstream's: in neither catalogue.
  const upstream = `${shipped} Nothing drawn in this state is the dApps work’s: its words and controls are upstream’s and are in neither catalogue.`;
  await whole(publish, g, {
    state: 'publish-staged',
    title:
      'Publish to Swarm, step 2: freedom://publish with the file already chosen; nothing is uploaded yet',
    reach: sent,
    spec: [...SPEC, 'providers/files.md §9.1'],
    note: `${shipped} Only that part (the file’s name and size, Publish and Cancel) is in the catalogues.`,
    own: ['publish-staged'],
  });

  // Publish while the node is not ready: nothing is uploaded and the file waits.
  await publish.locator('#publish-staged-submit').click();
  await expect(publish.locator('#publish-error-text')).toHaveText(
    'Storage is still reaching the network.'
  );
  await whole(publish, g, {
    state: 'publish-not-ready',
    title:
      'Publish pressed while the Swarm node is not ready: the page’s own message, and the file waits',
    reach: `${sent} The node is stood in for by one that answers “Storage is still reaching the network.” Click Publish.`,
    spec: [...SPEC, 'providers/files.md §9.1'],
    note: upstream,
    own: [],
  });
  await publish.locator('#publish-error-retry').click();
  await expect(publish.locator('[data-test="publish-staged"]')).toBeVisible();

  // Ready: the stood-in node takes the upload and answers a reference.
  await g.main(() => {
    globalThis.__galleryPublishReady = true;
  });
  await publish.locator('#publish-staged-submit').click();
  await expect(publish.locator('#publish-result')).toBeVisible();
  await whole(publish, g, {
    state: 'publish-result',
    title: 'Publish to Swarm, step 3: published; the reference, and the file in Recent Publishes',
    reach: `${sent} The node is stood in for by one with a usable postage batch that takes the upload and answers a reference (nothing leaves the computer). Click Publish.`,
    spec: [...SPEC, 'providers/files.md §9.1'],
    note: `${upstream} While the upload runs the page shows “Uploading file…” and a bar (unreached.js).`,
    own: [],
  });
  await g.front('Files');
  await expect(row(page, 'june.csv')).toHaveAttribute('data-location', 'swarm');
  await part(page, g, '#files-table', {
    state: 'published-row',
    title: 'The file’s row after Publish: on Swarm, a publication Freedom verified',
    reach: `${sent} Click Publish (a stood-in node answers); go back to the freedom://files tab.`,
    spec: [...SPEC, 'providers/files.md §9.1'],
    tolerance: 0.005,
  });
});
