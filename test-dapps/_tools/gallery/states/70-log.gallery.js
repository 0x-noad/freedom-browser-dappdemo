// freedom://dapps/log, the session log's own page (SPEC §10.9, §6.12): empty,
// with three sessions (the latest open, the earlier ones a line each), a row
// of every kind and of every actor, each Type and Who filter, a search, the
// file Export writes and what Clear all leaves.

'use strict';

const fs = require('node:fs');
const { test, expect } = require('../fixtures');
const { openFolders } = require('../../../../test-e2e/dapps-helpers');
const { text, standIn, paneSections, set, threeDays, nodes, REF, THREE_DAYS } = require('../world');

const SPEC = ['SPEC §10.9', 'SPEC §6.12'];
const BOX = '#log-sessions';

const whole = (page, g, def) => g.capturePage(page, { surface: 'log', spec: SPEC, ...def });
const box = (page, g, def) => whole(page, g, { root: BOX, ...def });
/** Clicks every row of a session that is open (`'true'`) or closed (`'false'`), one at a time. */
async function toggleAll(session, expanded) {
  const heads = session.locator(`[data-test="dlog-row"] [aria-expanded="${expanded}"]`);
  while (await heads.count()) await heads.first().click();
}

test('nothing has happened yet', async ({ g }) => {
  await g.closePane();
  await g.newTab();
  const page = await g.internal('freedom://dapps/log');
  await expect(page.locator(`${BOX} > *`).first()).toBeVisible();
  await whole(page, g, {
    state: 'empty',
    title: 'A new profile: the session’s own line, and “nothing has happened yet” under it',
    reach: 'A new profile with an identity, unlocked. Open freedom://dapps/log.',
  });
});

test('a session that runs past midnight', async ({ g }) => {
  await g.add('notes');
  // 09:30 on 2 November, then 00:33 on the 3rd, in the same session.
  await g.tick(15 * 3600 + 180);
  await g.add('weather', ['safe:store']);
  await g.closePane();
  await g.newTab();
  const page = await g.internal('freedom://dapps/log');
  await expect(page.locator('[data-test="dlog-row"][data-day="other"]').first()).toBeVisible();
  await box(page, g, {
    state: 'another-day',
    title:
      'A session that runs past midnight: a line of another day than the session’s has the day and month before its time',
    reach:
      'A new profile with an identity, unlocked. Add Field Notes at 09:30 on 2 November; leave Freedom open; add Weather Log at 00:33 on the 3rd. Open freedom://dapps/log.',
    spec: [...SPEC, 'SPEC §10'],
  });
});

test('three sessions, the filters, the search, Export and Clear all', async ({ g }, testInfo) => {
  test.setTimeout(420_000);
  g = await threeDays(g);
  // What the user does to stored data from the browser's own pages: a Safe
  // value copied on the dApp's details page; on freedom://files a file
  // added, a dApp's private file copied to Shared and an entry deleted from
  // the Swarm node (the system's picker and clipboard, and both nodes, stood
  // in for: no node is asked for anything).
  // One pick of three files, the first with a name longer than a line shows
  // whole: "Added allotment-rota-for-the-spring-s… and 2 more" (surfaces/log.md
  // §3.4.3, §3.4.7).
  const long = testInfo.outputPath('allotment-rota-for-the-spring-season.txt');
  const mine = testInfo.outputPath('allotment-rota.txt');
  const order = testInfo.outputPath('seed-order.csv');
  fs.writeFileSync(long, 'x'.repeat(2200));
  fs.writeFileSync(mine, 'x'.repeat(1480));
  fs.writeFileSync(order, 'seed,count\nkale,2\n');
  await standIn(g, [long, mine, order]);
  await g.closePane();
  await g.newTab();
  const details = await g.internal(`freedom://dapps/${encodeURIComponent(g.key('notes'))}`);
  await details.locator('[data-test="safe-key"] [data-test="safe-copy"]').first().click();
  await g.tick(40);
  await nodes(g, {
    swarm: {
      pins: [
        {
          ref: REF.poster,
          name: 'allotment-poster.pdf',
          size: 310 * 1024,
          text: '%PDF-1.4\n',
          contentType: 'application/pdf',
        },
      ],
    },
    radicle: { repos: [] },
  });
  const files = await g.internal('freedom://files');
  await openFolders(files);
  await files.locator('[data-test="files-add"]').click();
  await expect(files.locator('tr[data-name="allotment-rota.txt"]')).toBeVisible();
  await expect(files.locator('tr[data-name="seed-order.csv"]')).toBeVisible();
  await g.tick(20);
  await files
    .locator('tr[data-test="files-row"][data-name="may.md"] [data-test="files-more"]')
    .click();
  await files.locator('[data-test="files-row-to-shared"]').click();
  await expect(files.locator('tr[data-test="files-row"][data-name="may.md"]')).toHaveCount(2);
  await g.tick(20);
  // Delete on the Swarm node's entry: the page's own confirm is accepted, and the stood-in node unpins.
  files.once('dialog', (dialog) => dialog.accept());
  await files
    .locator(
      'tr[data-test="files-pin-row"][data-name="allotment-poster.pdf"] [data-test="files-more"]'
    )
    .click();
  await files.locator('[data-test="files-row-delete"]').click();
  await expect(files.locator('tr[data-test="files-pin-row"]')).toHaveCount(0);
  await g.tick(60);

  const page = await g.internal('freedom://dapps/log');
  await expect(page.locator('#log')).toBeVisible();
  const sessions = page.locator('[data-test="dlog-session"]');
  await expect(sessions).toHaveCount(3);
  await expect(page.locator(BOX)).toContainText('Copied may.md from Field Notes to Shared');
  await expect(page.locator(BOX)).toContainText('Deleted allotment-poster.pdf from the Swarm node');
  const cutName = page.locator(`${BOX} .dlog-file`, { hasText: 'allotment-rota-for-the-spring-s…' });
  await expect(cutName).toHaveAttribute('title', 'allotment-rota-for-the-spring-season.txt');
  await expect(page.locator(BOX)).toContainText('Added allotment-rota-for-the-spring-s… and 2 more');
  const open = `${THREE_DAYS} Then, on Field Notes’ details page, copy of a Safe value; on freedom://files, Add (three files in one pick, the first allotment-rota-for-the-spring-season.txt, a name longer than 32 characters), Copy to Shared on Field Notes’ private file may.md, and Delete on allotment-poster.pdf in the Swarm folder, a file the user had published (the system’s picker and clipboard, and both nodes, are stood in for). Open freedom://dapps/log.`;

  await whole(page, g, {
    state: 'sessions',
    title:
      'Three sessions: each earlier one is a line that opens in place; the latest is open, with a row of every kind and of every actor',
    reach: open,
    rows: [130, 140, 141],
  });

  // An earlier session opened in place.
  await page.locator('[data-test="dlog-past-session"]').nth(1).click();
  await box(page, g, {
    state: 'earlier-open',
    title: 'An earlier session opened in place: its rows under its line',
    reach: `${open} Click the second session’s line.`,
  });
  await page.locator('[data-test="dlog-past-session"]').nth(1).click();

  // Every row that opens, open: a visit, the Agent's conversation, a tab it held.
  await toggleAll(sessions.last(), 'false');
  await box(page, g, {
    state: 'rows-open',
    title:
      'The latest session with every row that opens open: a visit’s calls, the Agent’s conversation, the tab it held',
    reach: `${open} Click each row of the latest session that has a triangle.`,
  });
  await toggleAll(sessions.last(), 'true');

  // The two filters.
  const choose = async (which, label) => {
    await page.locator(`[data-test="log-filter-${which}"]`).click();
    await page.locator('.dp-menu [role^="menuitem"]', { hasText: label }).first().click();
    await expect(page.locator('.dp-menu')).toHaveCount(0);
  };
  await page.locator('[data-test="log-filter-type"]').click();
  await expect(page.locator('.dp-menu')).toBeVisible();
  await whole(page, g, {
    state: 'type-open',
    title: 'The Type filter open: All and the five kinds of label, each with its colour',
    reach: `${open} Click Type.`,
    variantOf: 'sessions',
  });
  await page.keyboard.press('Escape');
  for (const [value, label] of [
    ['session', 'Session'],
    ['settings', 'Settings'],
    ['files', 'Files'],
    ['safe', 'Safe'],
    ['dapp', 'dApp'],
  ]) {
    await choose('type', label);
    await (value === 'settings' ? whole : box)(page, g, {
      state: `type-${value}`,
      title: `Type: ${label}. The sessions that have such a row are open, with those rows alone`,
      reach: `${open} In Type choose ${label}.`,
    });
  }
  await choose('type', 'All');

  await page.locator('[data-test="log-filter-who"]').click();
  await expect(page.locator('.dp-menu')).toBeVisible();
  await whole(page, g, {
    state: 'who-open',
    title: 'The Who filter open: All, User, Agent, Browser',
    reach: `${open} Click Who.`,
    variantOf: 'sessions',
  });
  await page.keyboard.press('Escape');
  for (const who of ['User', 'Agent', 'Browser']) {
    await choose('who', who);
    await box(page, g, {
      state: `who-${who.toLowerCase()}`,
      title: `Who: ${who}. The rows that actor made, in the sessions that have one`,
      reach: `${open} In Who choose ${who}.`,
    });
  }
  await choose('who', 'All');

  // A search: every word typed must be in the row, its dApp or one of its entries.
  await page.locator('#log-search').fill('march');
  await whole(page, g, {
    state: 'search',
    title: 'A search: the rows that hold the word, an entry of a closed row counting too',
    reach: `${open} Type “march” in Search….`,
    variantOf: 'sessions',
  });
  await page.locator('#log-search').fill('harvest');
  await expect(page.locator(BOX)).toHaveText('Nothing matches');
  await box(page, g, {
    state: 'search-none',
    title: 'A search, or a filter, that no row passes: “Nothing matches”',
    reach: `${open} Type “harvest” in Search….`,
  });
  await page.locator('#log-search').fill('');

  // Opened by History on a dApp's details page: the dApp's name is already
  // in the search. History opens the address in a new tab; the gallery gives
  // the same address to the tab it has.
  await page.evaluate(() => {
    location.hash = 'log/Field%20Notes';
  });
  await expect(page.locator('#log-search')).toHaveValue('Field Notes');
  await whole(page, g, {
    state: 'from-history',
    title:
      'Opened by History on a dApp’s details page: the dApp’s name already in the search, and its rows alone',
    reach: `${open} On Field Notes’ details page click History: a new tab opens at freedom://dapps/log/Field%20Notes (the gallery shows that address in its own tab).`,
    spec: [...SPEC, 'SPEC §10.4'],
    variantOf: 'search',
  });
  await page.locator('#log-search').fill('');

  // Export: the file it writes (the system's save box stood in for), as text.
  const file = testInfo.outputPath('freedom-session-log.jsonl');
  await standIn(g, []);
  await g.main((req, to) => {
    req('electron').dialog.showSaveDialog = async () => ({ canceled: false, filePath: to });
  }, file);
  await page.locator('[data-test="log-export"]').click();
  await expect.poll(() => fs.existsSync(file)).toBe(true);
  await expect(page.locator(BOX)).toContainText('Exported the log');
  const lines = fs
    .readFileSync(file, 'utf8')
    .replace(/(\d{13})-[0-9a-f]{6}/g, '$1-000000')
    .split('\n')
    .filter(Boolean);
  // The file whole: every line of the three sessions the pages above show.
  g.text('log', 'export-sample.jsonl', `${lines.join('\n')}\n`);

  // Clear all: the confirm is the system's own box (unreached.js); then what it leaves.
  expect(await g.confirmWords(page, () => page.locator('[data-test="log-clear"]').click())).toBe(
    'Clear the whole log? Every session and every dApp’s activity is deleted. This cannot be undone.'
  );
  page.once('dialog', (dialog) => dialog.accept());
  await page.locator('[data-test="log-clear"]').click();
  await expect(sessions).toHaveCount(1);
  await whole(page, g, {
    state: 'cleared',
    title: 'After Clear all: one session, and the line that says the log was cleared',
    reach: `${open} Click Clear all and confirm.`,
  });
});

test('what the user changes, a line each', async ({ g }, testInfo) => {
  test.setTimeout(240_000);
  const folder = testInfo.outputPath('exported');
  fs.mkdirSync(folder, { recursive: true });
  const file = testInfo.outputPath('freedom-session-log.jsonl');
  await standIn(g, [folder]);
  await g.main((req, to) => {
    req('electron').dialog.showSaveDialog = async () => ({ canceled: false, filePath: to });
  }, file);

  await g.add('notes');
  await g.tick(20);
  await g.done('notes', `window.dapp.safe.set({ key: 'draft', value: ${text(1800)} })`);
  await g.done('notes', `window.dapp.safe.set({ key: 'outline', value: ${text(700)} })`);
  await g.tick(40);
  // A dApp asks for one permission more, and the sheet is declined.
  await g.add('weather', ['safe:store']);
  await g.tick(15);
  await g.request('weather', ['files:own']);
  await g.prompt();
  await g.tick(6);
  await g.reject();
  await expect.poll(() => g.result('weather')).toBeTruthy();
  await g.tick(30);
  // The pane's own settings: Total dApp storage, the development realm.
  await g.pane();
  await paneSections(g, { settings: true, developer: true });
  await g.window.locator('#dapps-pool-cap').selectOption({ index: 2 });
  await g.tick(10);
  await set(g.window, '#dapps-toggle-dev', true);
  await g.tick(4);
  await set(g.window, '#dapps-toggle-dev', false);
  await paneSections(g, { settings: false, developer: false });
  await g.tick(50);

  // Field Notes' details page: a permission off and on, Auto-approve, the
  // allowance, Freedom Agent's control, the Safe's values, the exports.
  await g.closePane();
  await g.newTab();
  const details = await g.internal(`freedom://dapps/${encodeURIComponent(g.key('notes'))}`);
  const cap = (id, what) => `[data-test="cap-row-${id}"] [data-test="${what}"]`;
  await set(details, cap('swarm:messaging', 'cap-switch'), false);
  await g.tick(7);
  await set(details, cap('swarm:messaging', 'cap-switch'), true);
  await g.tick(12);
  await set(details, cap('swarm:feeds', 'cap-auto'), true);
  await g.tick(5);
  await set(details, cap('swarm:feeds', 'cap-auto'), false);
  await g.tick(18);
  await details.locator('[data-test="dapp-allowance-up"]').click();
  await expect(details.locator('[data-test="dapp-allowance-up"]')).toBeVisible();
  await g.tick(22);
  await set(details, '[data-test="dapp-agent-auto-add"]', true);
  await g.tick(6);
  await set(details, '[data-test="dapp-agent-control"]', false);
  await g.tick(9);
  await set(details, '[data-test="dapp-agent-control"]', true);
  await g.tick(25);
  await details.locator('[data-test="safe-export"]').click();
  await g.tick(14);
  await details.locator('[data-test="dapp-export"]').click();
  await g.tick(31);
  // One value and Delete all each ask first.
  details.once('dialog', (dialog) => dialog.accept());
  await details.locator('[data-test="safe-key"] [data-test="safe-delete"]').first().click();
  await expect(details.locator('[data-test="safe-key"]')).toHaveCount(1);
  await g.tick(8);
  details.once('dialog', (dialog) => dialog.accept());
  await details.locator('[data-test="safe-delete-all"]').click();
  await expect(details.locator('[data-test="safe-key"]')).toHaveCount(0);
  await g.tick(45);

  // Weather Log is removed: its earlier rows then say so beside its name.
  const weather = await g.internal(`freedom://dapps/${encodeURIComponent(g.key('weather'))}`);
  await weather.locator('[data-test="dapp-remove"]').click();
  await expect(g.window.locator('#dapp-sheet-title')).toHaveText('Remove dApp');
  await g.prompt();
  await g.tick(5);
  await g.approve();
  await g.tick(20);

  const page = await g.internal('freedom://dapps/log');
  await page.locator('[data-test="log-export"]').click();
  await expect.poll(() => fs.existsSync(file)).toBe(true);
  await expect(page.locator(BOX)).toContainText('Exported the log');
  await expect(page.locator(BOX)).toContainText('Weather Log: Removed; its shared files were kept');
  await whole(page, g, {
    state: 'changes',
    title:
      'The lines of what the user changes: permissions, Auto-approve, storage, Freedom Agent’s control, deletions, exports, a declined request, a removal',
    reach:
      'In one session. Field Notes is added and writes two Safe values. Weather Log is added with one of its two permissions, asks for the other, and the sheet is declined. In the pane: Total dApp storage is set to 16 GB, the development realm is turned on and off. On Field Notes’ details page: Messaging is switched off and on; Auto-approve for Feeds is ticked and cleared; the allowance is raised a step; “Auto-approve adding files” under Freedom Agent is ticked, Freedom Agent’s control switched off and on; the Safe and the dApp’s data are exported (the system’s folder box stood in for); one Safe value is deleted, then all. Weather Log is removed from its details page. Open freedom://dapps/log and click Export (the system’s save box stood in for).',
    variantOf: 'sessions',
    rows: [],
  });
});
