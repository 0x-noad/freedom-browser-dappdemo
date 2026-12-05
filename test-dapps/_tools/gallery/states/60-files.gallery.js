// freedom://files, the explorer (SPEC §10.5; providers/files.md §9,
// providers/swarm.md §9.4, providers/radicle.md §9.3): its folders, closed
// as the page opens and open, with files of every author and what the
// user's two nodes hold (the nodes stood in for: none is asked for
// anything); the one flat list of its Filter and its search; an entry's menu
// for each place an entry can be; Copy to Shared; a node that is not
// running; Export's choices; the screens it shows in place of the list; the
// development pool; a previous build's files.

'use strict';

const fs = require('node:fs');
const { test, expect } = require('../fixtures');
const { openFolders, lookAgain } = require('../../../../test-e2e/dapps-helpers');
const {
  text,
  vault,
  REF,
  SITE,
  notesData,
  notesRecords,
  nodes,
  held,
  standIn,
  agentFile,
} = require('../world');

const SPEC = ['SPEC §10.5'];
const NODES = [...SPEC, 'providers/swarm.md §9.4', 'providers/radicle.md §9.3'];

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
const rows = (page) => page.locator('#files-table tbody tr');
/** An entry by its name: a file of Files, a Swarm entry (`pin`), a repository (`repo`) or a previous build's file (`held`). */
const row = (page, name, kind = '') =>
  page.locator(
    `#files-table tbody tr[data-test="files-${kind ? `${kind}-` : ''}row"][data-name="${name}"]`
  );
const folder = (page, id) => page.locator(`[data-test="files-folder"][data-folder="${id}"]`);

/**
 * Leaves open the folders named, and no other. A row's menu is placed
 * against the window: with one folder open the page does not scroll under it.
 */
async function showFolders(page, ids) {
  const open = page.locator('[data-test="files-folder"][data-open="true"]');
  while (await open.count()) {
    const id = await open.first().getAttribute('data-folder');
    await folder(page, id).locator('[data-test="files-folder-twist"]').click();
    await expect(folder(page, id)).toHaveAttribute('data-open', 'false');
  }
  await openFolders(page, ids);
}

test('no files; the screens in place of the list', async ({ g }) => {
  // Both nodes run and hold nothing.
  await nodes(g, { swarm: { pins: [] }, radicle: { repos: [] } });
  const page = await explorer(g);
  await expect(rows(page)).toHaveCount(3);
  const fresh =
    'A new profile with an identity, unlocked; the Swarm and the Radicle node run and hold nothing (both stood in for). Open freedom://files.';
  await whole(page, g, {
    state: 'empty',
    title:
      'No files yet: the usage line, the toolbar, and the folders the page always has (Shared, and one for each node), closed as the page opens them',
    reach: fresh,
    spec: NODES,
  });
  await openFolders(page);
  await expect(page.locator('[data-test="files-folder-note"]')).toHaveCount(3);
  await whole(page, g, {
    state: 'empty-open',
    title: 'The same, every folder opened: the one line of a folder with nothing in it',
    reach: `${fresh} Click each folder.`,
    spec: NODES,
    variantOf: 'empty',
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

test('the folders: files of every author, and what the nodes hold', async ({ g }, testInfo) => {
  test.setTimeout(420_000);
  const { window } = g;
  // A dApp's files: one private, three shared, one of them published to Swarm.
  await g.add('notes');
  await g.tick(20);
  await notesData(g);
  await notesRecords(g, { wallet: false });
  // A site that was never added: it connected to Radicle the shipped way and its
  // approved seed began a repository's seeding, so the repository is recorded as its own.
  await g.main(
    (req, a) => {
      const rp = req('src/main/radicle/radicle-permissions.js');
      rp.grantPermission(a.site);
      rp.recordSeed(a.site, a.rid);
    },
    { site: SITE, rid: REF.rad4 }
  );
  // A dApp that was removed: its shared file stays, and so does what it published.
  await g.tick(40);
  await g.add('press');
  await g.done(
    'press',
    `window.dapp.files.write({ name: 'colophon.txt', data: ${text(2100)}, type: 'text/plain', visibility: 'shared' })`
  );
  // What the two nodes hold (world.js `held`), each publish at its own time.
  const now = held(g);
  for (let n = 3; n <= now.swarm.pins.length; n++) {
    await g.tick(90);
    await nodes(g, { swarm: { pins: now.swarm.pins.slice(0, n) }, radicle: now.radicle });
  }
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
  // Shared, the two nodes, and the one dApp with a private file.
  await expect(rows(page)).toHaveCount(4);
  await page.locator('[data-test="files-add"]').click();
  await expect(page.locator('[data-test="files-usage"]')).toHaveText(/^7 files/);
  const notesFolder = `dapp:${g.key('notes')}`;

  const world =
    'Field Notes, added: it wrote journal.md (private), march.md (shared), zine.pdf and map.png (shared; map.png carries a publication it reported itself). Written from the main process: a publication of zine.pdf Freedom verified, and two repositories Field Notes asked to seed. Small Press, added, wrote colophon.txt (shared) and was then removed, its shared files kept. Freedom Agent added planting-plan.md in a conversation. The two nodes are stood in for. The Swarm node has pinned: Field Notes’ two publishes (zine.pdf and march.md), a file the user published on freedom://publish, one Small Press published, a folder of files a site that was never added published, one Freedom Agent published, and three pins put on the node outside Freedom (one file, a folder of files, and a lone chunk, which is not listed). The Radicle node seeds Field Notes’ two repositories (it has a name for one), one the site that was never added asked to seed, and one the user seeded by hand. Open freedom://files and click Add; choose allotment-rota.txt (the system’s picker is stood in for).';
  await whole(page, g, {
    state: 'folders',
    title:
      'The page as it opens: its folders, every one closed. Shared, one for each node (Swarm, Radicle), and one for each dApp that holds a private file',
    reach: world,
    spec: [...NODES, 'providers/files.md §9.1'],
    note: 'A folder’s row has its icon, its name, the dApp in Author for a dApp’s folder, and the size of what is in it for Shared and for a dApp’s folder; no Location, no date and no menu. Its twist’s accessible name is “Open <name>”, and “Close <name>” while it is open.',
  });
  await openFolders(page);
  await expect(row(page, 'allotment-rota.txt')).toBeVisible();
  await expect(page.locator('[data-test="files-pin-row"]')).toHaveCount(8);
  await expect(page.locator('[data-test="files-repo-row"]')).toHaveCount(4);
  // The site's repository is named as its Swarm entry is: by its address, not added.
  const sitesRepo = row(page, 'seed-catalogue', 'repo').locator('[data-test="files-author-cell"]');
  await expect(sitesRepo).toHaveAttribute('data-state', 'unknown');
  await expect(sitesRepo.locator('.dp-who')).toHaveAttribute('title', `${SITE} (not added)`);
  await whole(page, g, {
    state: 'folders-open',
    title:
      'Every folder opened: files of every author (a dApp, a removed dApp, the user, Freedom Agent), what the Swarm node has pinned and what the Radicle node seeds, each with who put it there (a site that was never added and “Added outside Freedom” among them), and the node that holds it in Location',
    reach: `${world} Click each folder.`,
    spec: [...NODES, 'providers/files.md §9.1'],
    note: 'A published file is listed twice: in Shared, with the Swarm icon in Location, and in the Swarm folder as the node’s own entry. Tooltips are the system’s own and in no picture; they are in the saved page as titles: a file’s name (its type, its CID, when it was added and changed, each publication’s reference), a Swarm entry’s name (its bzz:// address), a repository’s row (its rad: id), a date (the full time), an author (the dApp’s name; “(removed)”, “(not added)” or “Added outside Freedom” where that applies).',
    variantOf: 'folders',
  });

  // The Filter, open; then one author and one place on together: one flat list.
  await showFolders(page, []);
  await page.locator('[data-test="files-filter"]').click();
  await expect(page.locator('.dp-menu')).toBeVisible();
  await whole(page, g, {
    state: 'filter-open',
    title:
      'The Filter open: All; the authors with an entry here (each dApp by name, one removed or never added saying so, then Agent and User); the places (the two marks of Files, then each node)',
    reach: `${world} Click Filter.`,
    variantOf: 'folders',
  });
  await page.locator('.dp-menu [role^="menuitem"]', { hasText: 'Field Notes' }).click();
  await page.locator('[data-test="files-filter"]').click();
  await page.locator('.dp-menu [role^="menuitem"]', { hasText: 'Swarm' }).click();
  await expect(page.locator('#files-table')).toHaveAttribute('data-view', 'flat');
  await expect(rows(page)).toHaveCount(2);
  await whole(page, g, {
    state: 'filtered',
    title:
      'One author and one place chosen in the Filter: one flat list in place of the folders, and the button names both',
    reach: `${world} In Filter choose Field Notes, then Swarm.`,
    note: 'zine.pdf is the file in Shared: the Swarm entry it is tied to is not listed apart. march.md is a Swarm entry (Field Notes published those bytes itself; the file of that name in Files carries no record Freedom verified).',
    variantOf: 'folders',
  });
  // Export, with a filter on: all the files, or the ones shown.
  await page.locator('[data-test="files-export"]').click();
  await expect(page.locator('#export-root .dp-menu')).toBeVisible();
  await part(page, g, '#files-toolbar', {
    state: 'export-choices',
    title: 'Export’s choices while a filter is on: all the files, or the ones shown',
    reach: `${world} In Filter choose Field Notes, then Swarm; click Export.`,
    note: 'With no filter and no search there is the first choice alone. Export is of Files entries: what a node holds is in neither choice. Choosing one opens the system’s folder picker (unreached.js).',
  });
  await page.keyboard.press('Escape');
  await page.locator('[data-test="files-filter"]').click();
  await page.locator('.dp-menu [role^="menuitem"]', { hasText: 'All' }).first().click();
  await expect(page.locator('#files-table')).toHaveAttribute('data-view', 'folders');

  // A search.
  await page.locator('#files-search').fill('ma');
  await expect(page.locator('#files-table')).toHaveAttribute('data-view', 'flat');
  await expect(row(page, 'map.png')).toBeVisible();
  await whole(page, g, {
    state: 'search-results',
    title:
      'A search with results: one flat list of the entries whose name, address or author holds the letters typed (names, and the name of a removed dApp)',
    reach: `${world} Type “ma” in Search files….`,
    variantOf: 'folders',
  });
  await page.locator('#files-search').fill('agent');
  await expect(rows(page)).toHaveCount(2);
  await part(page, g, '#files-table', {
    state: 'search-author',
    title: 'A search by who put an entry there: the Author cell’s word is read too',
    reach: `${world} Type “agent” in Search files….`,
    // Two rows: a date and a size are drawn a pixel lower in the saved page, a fraction of a percent of so small a picture.
    tolerance: 0.005,
  });
  await page.locator('#files-search').fill('harvest');
  await expect(page.locator('#files-empty')).toBeVisible();
  await whole(page, g, {
    state: 'search-none',
    title: 'A search with no result: “No file matches”',
    reach: `${world} Type “harvest” in Search files….`,
    variantOf: 'folders',
  });
  await page.locator('#files-search').fill('');

  // A heading clicked: ascending, then descending, then each folder's own order.
  await showFolders(page, ['swarm']);
  await page.locator('#files-table [data-sort="size"]').click();
  await part(page, g, '#files-table', {
    state: 'sorted',
    title:
      'Sorted by a heading (Size, ascending): the arrow beside it. The entries are sorted inside each folder (what has no size first); the folders keep their order',
    reach: `${world} Click the Swarm folder, then the Size heading.`,
    spec: NODES,
  });
  await page.locator('#files-table [data-sort="size"]').click();
  await page.locator('#files-table [data-sort="size"]').click();

  // An entry's menu, by where the entry is. A row's menu is placed against
  // the window, so the page must not scroll under it: one folder is open at
  // a time, and an entry of the Swarm folder (too long for one screenful) is
  // found by a search.
  const menu = async (open, entry, state, title, how, spec = SPEC) => {
    if (open.find) await page.locator('#files-search').fill(open.find);
    else await showFolders(page, [open]);
    await entry.locator('[data-test="files-more"]').click();
    await expect(page.locator('.dp-menu.float')).toBeVisible();
    await whole(page, g, { state, title, reach: `${world} ${how}`, spec, variantOf: 'folders' });
    await page.keyboard.press('Escape');
    await expect(page.locator('.dp-menu.float')).toHaveCount(0);
    if (open.find) await page.locator('#files-search').fill('');
  };
  await menu(
    'shared',
    row(page, 'march.md'),
    'menu-shared-file',
    'The menu of a file in Shared, while the Swarm node runs: Publish to Swarm, Copy, Delete',
    'Click Shared, then the three dots of march.md.',
    [...SPEC, 'providers/files.md §9.3']
  );
  await menu(
    'shared',
    row(page, 'zine.pdf'),
    'menu-shared-published',
    'The menu of a file in Shared that the Swarm node already holds: no Publish to Swarm',
    'Click Shared, then the three dots of zine.pdf.',
    [...SPEC, 'providers/files.md §9.3']
  );
  await menu(
    notesFolder,
    row(page, 'journal.md'),
    'menu-private-file',
    'The menu of a file in a dApp’s folder (a private file): Copy to Shared, Copy, Delete',
    'Click the folder Field Notes, then the three dots of journal.md.',
    [...SPEC, 'providers/files.md §9.3']
  );
  await menu(
    { find: 'poster' },
    row(page, 'allotment-poster.pdf', 'pin'),
    'menu-swarm-file',
    'The menu of a Swarm entry that is one file: Open, Copy to Shared, Copy, Delete',
    'Type “poster” in Search files…, then click the three dots of allotment-poster.pdf.',
    [...SPEC, 'providers/swarm.md §9.4']
  );
  await menu(
    { find: 'seed-swap' },
    row(page, 'seed-swap', 'pin'),
    'menu-swarm-folder',
    'The menu of a Swarm entry that is a folder of files: Open, Copy, Delete (the pool has no folders: no Copy to Shared)',
    'Type “seed-swap” in Search files…, then click the three dots of seed-swap.',
    [...SPEC, 'providers/swarm.md §9.4']
  );
  await menu(
    'radicle',
    row(page, 'field-notes', 'repo'),
    'menu-repository',
    'The menu of a repository: Open, Copy, Delete',
    'Click Radicle, then the three dots of field-notes.',
    [...SPEC, 'providers/radicle.md §9.3']
  );

  // The confirms are the system's own boxes: their words are checked here (unreached.js).
  const asks = async (open, entry, words) => {
    await showFolders(page, [open]);
    await entry.locator('[data-test="files-more"]').click();
    expect(
      await g.confirmWords(page, () => page.locator('[data-test="files-row-delete"]').click())
    ).toBe(words);
  };
  await asks(notesFolder, row(page, 'journal.md'), 'Delete journal.md? This cannot be undone.');
  await asks(
    'shared',
    row(page, 'march.md'),
    'Delete march.md? This cannot be undone. dApps reading a shared file will see it disappear.'
  );
  await asks(
    'shared',
    row(page, 'zine.pdf'),
    'Delete zine.pdf? This cannot be undone. dApps reading a shared file will see it disappear. The copy on your Swarm node stays.'
  );
  await asks(
    'swarm',
    row(page, 'allotment-poster.pdf', 'pin'),
    'Delete allotment-poster.pdf? This removes it from your Swarm node. It stays on the Swarm network until its postage runs out.'
  );
  await asks(
    'radicle',
    row(page, 'field-notes', 'repo'),
    'Delete field-notes? This unseeds the repository on this node.'
  );

  // Copy: the row's dots are a check for a moment.
  await showFolders(page, ['shared']);
  await row(page, 'march.md').locator('[data-test="files-more"]').click();
  await page.locator('[data-test="files-row-copy"]').click();
  await expect(row(page, 'march.md').locator('[data-test="files-more"]')).toHaveAttribute(
    'title',
    'Copied'
  );

  // Copy to Shared: a dApp's private file, then the one file a Swarm entry is.
  await g.tick(120);
  await showFolders(page, [notesFolder]);
  await row(page, 'journal.md').locator('[data-test="files-more"]').click();
  await page.locator('[data-test="files-row-to-shared"]').click();
  await expect(page.locator('[data-test="files-usage"]')).toHaveText(/^8 files/);
  await g.tick(120);
  await showFolders(page, ['swarm']);
  await row(page, 'allotment-poster.pdf', 'pin').locator('[data-test="files-more"]').click();
  await page.locator('[data-test="files-row-to-shared"]').click();
  await expect(page.locator('[data-test="files-usage"]')).toHaveText(/^9 files/);
  await showFolders(page, ['shared', notesFolder]);
  await expect(row(page, 'allotment-poster.pdf')).toHaveAttribute('data-location', 'swarm');
  await expect(page.locator('#files-table tbody tr[data-name="journal.md"]')).toHaveCount(2);
  await whole(page, g, {
    state: 'copied-to-shared',
    title:
      'After Copy to Shared: the copy is the user’s file in Shared, and the original stays where it was. A copy read from the Swarm node is tied to its entry there: it has the Swarm icon',
    reach: `${world} Click the folder Field Notes, the three dots of journal.md, then Copy to Shared; click Swarm, the three dots of allotment-poster.pdf, then Copy to Shared. Close Swarm; open Shared and Field Notes.`,
    spec: [...SPEC, 'providers/files.md §9.3', 'providers/swarm.md §9.4'],
    note: 'A copy takes the original’s name; were the name taken in Shared it would gain a number. Copying a dApp’s private file asks for the identity to be unlocked first, when it is locked.',
    variantOf: 'folders',
  });
  await showFolders(page, ['swarm']);
  await row(page, 'allotment-poster.pdf', 'pin').locator('[data-test="files-more"]').click();
  await expect(page.locator('.dp-menu.float')).toBeVisible();
  await expect(page.locator('[data-test="files-row-to-shared"]')).toHaveCount(0);
  await page.keyboard.press('Escape');

  // Both nodes stop: each folder has its one line, and a file the host put
  // on Swarm itself keeps the icon, dimmed.
  await nodes(g, { swarm: null, radicle: null });
  await lookAgain(page);
  await openFolders(page);
  await expect(page.locator('[data-test="files-folder-note"]')).toHaveCount(2);
  await expect(row(page, 'zine.pdf').locator('.dp-place.off')).toHaveCount(1);
  await whole(page, g, {
    state: 'nodes-not-running',
    title:
      'Neither node runs: each node’s folder is listed, empty, with the one line that says so; a file that carries Freedom’s own record of a publish to Swarm keeps the icon, dimmed, with that line as its tooltip',
    reach: `${world} After the two copies above, both nodes are stopped (stood in for) and the page is looked at again (it asks the nodes when it regains focus). Click each folder.`,
    spec: NODES,
    note: 'While the Swarm node does not run, the menu of a file in Shared has no Publish to Swarm.',
    variantOf: 'folders',
  });
});

test('a previous build’s files', async ({ g }) => {
  test.setTimeout(300_000);
  const { window } = g;
  await nodes(g, { swarm: { pins: [] }, radicle: { repos: [] } });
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
  // The new build writes a private file of its own.
  await g.done(
    'notes',
    `window.dapp.files.write({ name: 'april.md', data: ${text(12 * 1024)}, type: 'text/markdown', visibility: 'private' })`
  );
  await g.tick(30);

  const page = await explorer(g);
  const notesFolder = `dapp:${g.key('notes')}`;
  const heldFolder = `held:${g.key('notes')}`;
  await openFolders(page, [notesFolder, heldFolder]);
  await expect(row(page, 'journal.md', 'held')).toBeVisible();
  const left =
    'Field Notes, added at 1.4.0; it wrote journal.md (private) and march.md (shared). Its name then served 1.5.0, signed by another key; the dApp was opened, Review on the banner, Re-add… on Signing key changed and Add on the new build’s Add dApp. The new build wrote april.md (private). Open freedom://files; click the folder Field Notes, then the folder inside it.';
  await whole(page, g, {
    state: 'held-folder',
    title:
      'Files a signing-key change set aside: a folder of their own at the end of the dApp’s folder, “<dApp> (previous build)”, its files a second step in',
    reach: left,
    spec: [...SPEC, 'providers/files.md §8.11'],
    note: 'The dApp’s folder counts what the previous build left in its size. A dApp with such files and no private file of its own still has its folder.',
    rows: [111],
  });
  await row(page, 'journal.md', 'held').locator('[data-test="files-more"]').click();
  await expect(page.locator('.dp-menu.float')).toBeVisible();
  await whole(page, g, {
    state: 'menu-held-file',
    title: 'The menu of a file of a previous build: Copy to Shared, Export, Delete',
    reach: `${left} Click the three dots of journal.md.`,
    spec: [...SPEC, 'providers/files.md §8.11'],
    variantOf: 'held-folder',
  });
  expect(
    await g.confirmWords(page, () => page.locator('[data-test="files-row-delete"]').click())
  ).toBe('Delete journal.md of the previous build? This cannot be undone.');
  // In the flat list a held file says what it is after its name.
  await page.locator('#files-search').fill('journal');
  await expect(page.locator('[data-test="files-row-tag"]')).toHaveText('previous build');
  await part(page, g, '#files-table', {
    state: 'held-flat',
    title: 'A previous build’s file in the flat list: the words “previous build” after its name',
    reach: `${left} Type “journal” in Search files….`,
    spec: [...SPEC, 'providers/files.md §8.11'],
    tolerance: 0.005,
  });

  // Delete on the previous build's file, then on one of the dApp's own: a
  // line of the log each, of two kinds that do not fold together.
  const remove = async (name, kind) => {
    await page.locator('#files-search').fill(name);
    await row(page, name, kind).locator('[data-test="files-more"]').click();
    page.once('dialog', (dialog) => dialog.accept());
    await page.locator('[data-test="files-row-delete"]').click();
    await expect(row(page, name, kind)).toHaveCount(0);
  };
  await g.tick(20);
  await remove('journal.md', 'held');
  await g.tick(20);
  await remove('april.md');
  const log = await g.internal('freedom://dapps/log');
  await expect(log.locator('#log-sessions')).toContainText('(previous build)');
  await g.capturePage(log, {
    surface: 'log',
    root: '#log-sessions',
    state: 'previous-build-delete',
    title:
      'A previous build’s file deleted on freedom://files: its own line, “… (previous build)”, apart from the delete of the dApp’s own file',
    reach: `${left} On freedom://files, Delete on journal.md of the previous build, then on april.md; open freedom://dapps/log.`,
    spec: ['SPEC §6.12', 'SPEC §10.5', 'SPEC §10.9'],
  });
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
    await nodes(g, { swarm: { pins: [] }, radicle: { repos: [] } });
    const page = await explorer(g);
    await expect(page.locator('[data-test="files-dev-usage"]')).toBeVisible();
    await openFolders(page);
    await expect(row(page, 'palette.json')).toBeVisible();
    await whole(page, g, {
      state: 'dev-pool',
      title:
        'The development pool: its own usage beside the pool’s, and the DEV tag on each of its files and on the folder of a dev: dApp',
      reach:
        'Developer mode on (Settings). Weather Log, added, wrote june.csv; Sketchbook, a dev: dApp, added, wrote study.svg (shared) and palette.json (private). Both nodes run and hold nothing (stood in for). Open freedom://files and click each folder.',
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
  // runs, holds nothing, has a usable postage batch, takes the upload, pins
  // it and answers a reference.
  await nodes(g, { swarm: { pins: [] }, radicle: { repos: [] } });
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
      const chunks = [];
      for await (const chunk of stream) chunks.push(Buffer.from(chunk));
      globalThis.__nodes.swarm.pins.push({
        ref,
        name: 'june.csv',
        text: Buffer.concat(chunks).toString(),
      });
      return { reference: { toHex: () => ref }, tagUid: undefined };
    };
  }, REF.zine);

  const page = await explorer(g);
  await openFolders(page, ['shared']);
  await row(page, 'june.csv').locator('[data-test="files-more"]').click();
  await page.locator('[data-test="files-row-publish"]').click();
  const publish = await g.pageFor('/pages/publish.html');
  await expect(publish.locator('[data-test="publish-staged"]')).toBeVisible();
  await expect(publish.locator('#publish-staged-name')).toHaveText('june.csv');
  const sent =
    'Weather Log, added, wrote june.csv (shared). The Swarm node runs (stood in for). Open freedom://files, click Shared, the three dots of june.csv, then Publish to Swarm: freedom://publish opens in a new tab.';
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
  await openFolders(page, ['swarm']);
  await expect(row(page, 'june.csv', 'pin')).toHaveAttribute('data-author', 'user');
  await part(page, g, '#files-table', {
    state: 'published-row',
    title:
      'After Publish: the file in Shared has the Swarm icon in Location, and the Swarm folder has the node’s entry, the user’s (who published it)',
    reach: `${sent} Click Publish (a stood-in node answers); go back to the freedom://files tab and click Swarm.`,
    spec: [...SPEC, 'providers/files.md §9.1', 'providers/swarm.md §9.4'],
    tolerance: 0.005,
  });
});
