// The pane at rest (SPEC §10.2, §10.7, §10.8): its two screens, the five
// sections open and collapsed, Summary, the dApps list, the Activity log,
// Settings and Developer settings.

'use strict';

const { test, expect } = require('../fixtures');

const SECTIONS = {
  summary: '#dapps-summary',
  dapps: '#dapps-list-section',
  log: '#dapps-log-section',
  settings: '#dapps-settings',
  developer: '#dapps-developer',
};

/** Opens and collapses the pane's sections: `{ summary: true, log: false, … }`; one not named is left. */
async function sections(window, want) {
  for (const [name, on] of Object.entries(want)) {
    const header = window.locator(`${SECTIONS[name]} .dapps-section-header`);
    if ((await header.getAttribute('aria-expanded')) !== String(on)) await header.click();
    await expect(header).toHaveAttribute('aria-expanded', String(on));
  }
}
const ALL_SHUT = { summary: false, dapps: false, log: false, settings: false, developer: false };
const AT_REST = { summary: true, dapps: true, log: true, settings: false, developer: false };

const vault = (g, st, info) =>
  g.main((req, a) => req('src/main/dapps/identity-keys.js')._setForTests(a.st, a.info), {
    st,
    info,
  });

/** Text of exactly `bytes` bytes. */
const text = (bytes) => `'x'.repeat(${bytes})`;

test('the pane on a new profile: at rest, collapsed, Settings, Developer settings', async ({
  g,
}) => {
  const { window } = g;
  await g.pane();
  await expect(window.locator('#dapps-banner')).toHaveAttribute('data-state', 'not-a-dapp');
  await expect(window.locator('#dapps-log')).toContainText('nothing has happened yet');
  const reach =
    'A new profile, the identity unlocked, a new tab; open the sidebar on its dApps tab.';

  await g.capture({
    surface: 'pane',
    state: 'rest-empty',
    title:
      'At rest on a new profile: no dApps, an empty Activity log, Settings and Developer settings collapsed',
    reach,
    spec: ['SPEC §10.2'],
    rows: [128, 130],
  });

  await sections(window, ALL_SHUT);
  await g.capture({
    surface: 'pane',
    state: 'sections-collapsed',
    title: 'Every section collapsed: five headers under the banner',
    reach: `${reach} Click each open section’s header.`,
    spec: ['SPEC §10.2'],
  });

  await sections(window, { settings: true });
  await g.capture({
    surface: 'pane',
    state: 'settings',
    title: 'Settings: both Agent switches off, Total dApp storage at 8 GB, Dismissed messages',
    reach: `${reach} Collapse the first three sections and open Settings.`,
    spec: ['SPEC §10.2', 'SPEC §9.3', 'providers/files.md §8.1'],
    rows: [128, 103],
  });

  await window.locator('[data-test="dapps-info-agent"]').click();
  await window.locator('[data-test="dapps-info-agent-add"]').click();
  await g.capture({
    surface: 'pane',
    state: 'settings-info',
    title: 'Settings: the (i) of each Agent switch open',
    reach: `${reach} Open Settings; click the (i) beside each of the two Agent rows.`,
    spec: ['SPEC §10.2', 'SPEC §9.3'],
    rows: [128],
  });
  await window.locator('[data-test="dapps-info-agent"]').click();
  await window.locator('[data-test="dapps-info-agent-add"]').click();

  await g.tick(20);
  await window.locator('#dapps-toggle-agent-read').check();
  await g.tick(5);
  await window.locator('#dapps-toggle-agent-add').check();
  await window.locator('#dapps-pool-cap').selectOption({ index: 2 });
  await expect(window.locator('#dapps-pool-cap')).toHaveValue(String(16 * 1024 ** 3));
  await g.capture({
    surface: 'pane',
    state: 'settings-on',
    title: 'Settings: both Agent switches on, Total dApp storage set to 16 GB',
    reach: `${reach} Open Settings; turn both switches on; choose 16 GB.`,
    spec: ['SPEC §10.2', 'SPEC §9.3', 'providers/files.md §8.1'],
    note: 'The storage chooser is a native select with four figures (4, 8, 16, 32 GB); its open list is drawn by the system and is not in the page.',
  });
  await window.locator('#dapps-toggle-agent-read').uncheck();
  await window.locator('#dapps-toggle-agent-add').uncheck();
  await window.locator('#dapps-pool-cap').selectOption({ index: 1 });

  await sections(window, { settings: false, developer: true });
  await g.capture({
    surface: 'pane',
    state: 'developer-off',
    title: 'Developer settings: Development realm off',
    reach: `${reach} Collapse the other sections and open Developer settings.`,
    spec: ['SPEC §10.8', 'SPEC §3.6'],
  });
  await window.locator('[data-test="dapps-info-dev"]').click();
  await g.capture({
    surface: 'pane',
    state: 'developer-info',
    title: 'Developer settings: the (i) of Development realm open',
    reach: `${reach} Open Developer settings; click the (i).`,
    spec: ['SPEC §10.8', 'SPEC §3.6'],
  });
  await window.locator('[data-test="dapps-info-dev"]').click();
  await g.tick(20);
  await window.locator('#dapps-toggle-dev').check();
  await expect(window.locator('[data-test="dapps-dev-on-tag"]')).toBeVisible();
  await g.capture({
    surface: 'pane',
    state: 'developer-on',
    title:
      'Developer settings: Development realm on: the DEV tag on the header, the dev figures and Wipe dev data',
    reach: `${reach} Open Developer settings; turn Development realm on.`,
    spec: ['SPEC §10.8', 'SPEC §3.6'],
    note: 'Wipe dev data asks with a system confirm (“Wipe every development-realm dApp, its grants and its files?”), which is not in the page: see unreached.',
  });
  await sections(window, { developer: false });
  await g.capture({
    surface: 'pane',
    state: 'sections-collapsed-dev',
    title: 'Every section collapsed, the developer setting on: the DEV tag stays on its header',
    reach: `${reach} Turn Development realm on; collapse every section.`,
    spec: ['SPEC §10.2', 'SPEC §10.8'],
    variantOf: 'sections-collapsed',
  });
});

test('the two screens, and the pane while locked', async ({ g }) => {
  const { window } = g;
  await g.add('weather');
  await g.pane();

  await vault(g, { exists: false, sealed: true, locked: true });
  await expect(window.locator('[data-test="dapps-identity-screen"]')).toBeVisible();
  await g.capture({
    surface: 'pane',
    state: 'identity-screen',
    title: 'The create identity screen, alone: no banner, list, figure or control',
    reach:
      'No identity vault exists (the vault’s state set from the main process); the sidebar is open on its dApps tab.',
    spec: ['SPEC §10.7', 'SPEC §6.4'],
    rows: [126, 128],
  });

  await vault(g, { exists: true, sealed: true, locked: true });
  await expect(window.locator('[data-test="dapps-unlock-screen"]')).toBeVisible();
  await g.capture({
    surface: 'pane',
    state: 'unlock-screen',
    title: 'The unlock screen, alone, before the first unlock of a session',
    reach:
      'An identity exists and has not been unlocked this session (set from the main process); the sidebar is open on its dApps tab.',
    spec: ['SPEC §10.7', 'SPEC §6.11'],
    rows: [128],
  });

  await vault(g, { exists: true, sealed: false, locked: true });
  await expect(window.locator('#dapps-open')).toBeVisible();
  await g.capture({
    surface: 'pane',
    state: 'rest-locked',
    title: 'At rest while locked, after the first unlock of the session: the pane stays open',
    reach:
      'Weather Log, added and open in the tab; the identity was unlocked once and is locked again (set from the main process).',
    spec: ['SPEC §10.7', 'SPEC §6.11'],
  });
});

test.describe('with the developer setting on', () => {
  test.use({ seedSettings: { dappsDeveloperRealm: true } });

  test('Summary and the dApps list', async ({ g }) => {
    test.setTimeout(240_000);
    const { window } = g;

    // A few dApps, with something stored.
    await g.add('notes');
    await g.pane();
    await g.done('notes', `window.dapp.safe.set({ key: 'draft', value: ${text(1800)} })`);
    await g.done(
      'notes',
      `window.dapp.files.write({ name: 'march.md', data: ${text(48 * 1024)}, type: 'text/markdown', visibility: 'shared' })`
    );
    await g.done(
      'notes',
      `window.dapp.files.write({ name: 'journal.md', data: ${text(350 * 1024)}, type: 'text/markdown', visibility: 'private' })`
    );
    await g.tick(40);
    await g.add('tides');
    await g.tick(40);
    await g.add('press');
    await sections(window, { log: false });
    await expect(window.locator('#dapps-figure-added')).toHaveText('3');
    await g.capture({
      surface: 'pane',
      state: 'summary-list-few',
      title:
        'Summary with figures, and the dApps list with three dApps: the one open in the tab has a purple dot',
      reach:
        'Field Notes (with a 1.8 KB Safe value and two files, 48 KB and 350 KB), Tide Tables and Small Press added; Small Press is open in the tab. The Activity log is collapsed.',
      spec: ['SPEC §10.2 items 2–3'],
      rows: [128],
    });

    // Every dot, and a DEV row.
    await g.tick(60);
    await g.add('chorus');
    await g.add('weather');
    await g.add('seeds');
    await g.add('sketch');
    // Tide Tables paused, from its own tab.
    await g.open('tides');
    await window.locator('#dapps-banner-pause').click();
    await expect(window.locator('#dapps-banner')).toHaveAttribute('data-state', 'paused');
    // Small Press: an update waits. Chorus: another signing key. Weather Log: a build with no manifest.
    await g.serve('press', 'v2.2', { patch: { version: '2.2.0' } });
    await g.open('press');
    await expect(window.locator('#dapps-banner')).toHaveAttribute('data-state', 'update-waiting');
    await g.serve('chorus', 'other-key', { patch: { version: '1.2.0' }, key: 'third' });
    await g.open('chorus');
    await expect(window.locator('#dapps-banner')).toHaveAttribute('data-state', 'key-change');
    await g.serve('weather', 'no-manifest', { status: 404 });
    await g.open('weather');
    await expect(window.locator('#dapps-banner')).toHaveAttribute('data-state', 'error-reading');
    await g.open('notes');
    await expect(window.locator('#dapps-banner')).toHaveAttribute('data-state', 'connected');
    await sections(window, { summary: false });
    await g.capture({
      surface: 'pane',
      state: 'list-dots',
      title:
        'The dApps list: a dot in each state’s colour over the icon, none on an idle dApp, a monogram for a dApp with no icon, a DEV row',
      reach:
        'Seven dApps added. Field Notes is open in the tab (purple); Tide Tables is paused (yellow); Small Press has an update waiting (orange); Chorus is signed by another key and Weather Log’s build has no manifest (red); Seed Swap (no icon) and Sketchbook (dev:) are idle. Summary and the Activity log are collapsed.',
      spec: ['SPEC §10.2 item 3', 'SPEC §10.1', 'SPEC §10.8'],
      note: 'Each dot’s accessible name is its state’s label; a row’s tooltip is the dApp’s key, then the label.',
    });

    // Freedom Agent holding the open tab: a blue dot.
    await g.custody('notes', true);
    await expect(
      window.locator(
        `[data-test="dapps-list-row"][data-key="${g.key('notes')}"] [data-test="dapps-list-dot"]`
      )
    ).toHaveAttribute('data-colour', 'blue');
    await g.capture({
      surface: 'pane',
      state: 'list-dots-agent',
      title: 'The dApps list: a blue dot on the dApp whose tab Freedom Agent holds',
      reach:
        'As list-dots, with Freedom Agent holding Field Notes’ tab (set from the main process).',
      spec: ['SPEC §10.2 item 3', 'SPEC §10.1'],
      variantOf: 'list-dots',
    });
    await g.custody('notes', false);

    // Enough to scroll.
    for (const id of ['reader', 'atlas', 'kiln', 'loom']) await g.add(id);
    await g.open('notes');
    await expect(window.locator('[data-test="dapps-list-row"]')).toHaveCount(11);
    await g.capture({
      surface: 'pane',
      state: 'list-scroll',
      title: 'The dApps list with eleven dApps: the list scrolls in its own box',
      reach:
        'As list-dots, with Reading Room, Atlas of Small Places, Kiln and Loom (dev:) added too.',
      spec: ['SPEC §10.2 item 3'],
    });
    await sections(window, { summary: true, log: true });
    const tall = { width: 1200, height: 1500 };
    await g.app.evaluate(({ BrowserWindow }, s) => {
      BrowserWindow.getAllWindows()
        .find((w) => w !== globalThis.__FREEDOM_GALLERY_CHECK__)
        .setContentSize(s.width, s.height);
    }, tall);
    await window.waitForFunction((h) => window.innerHeight === h, tall.height);
    await sections(window, { settings: true, developer: true });
    await window.locator('#dapps-term').evaluate((n) => {
      n.scrollTop = n.scrollHeight;
    });
    await g.capture({
      surface: 'pane',
      state: 'everything',
      title: 'The whole pane in one piece: every section open, on a window 1,500 px tall',
      reach:
        'As list-scroll, with every section open and the window made 1,500 px tall so nothing scrolls out of view.',
      spec: ['SPEC §10.2'],
      viewport: tall,
    });
  });
});

test('the Activity log in the pane', async ({ g }) => {
  test.setTimeout(240_000);
  const { window } = g;
  const log = window.locator('#dapps-log');
  await g.add('notes');
  await g.pane();
  await sections(window, { summary: false, dapps: false });

  // A visit with a few calls.
  await g.tick(20);
  await g.done(
    'notes',
    `window.dapp.files.write({ name: 'march.md', data: ${text(2048)}, type: 'text/markdown', visibility: 'shared' })`
  );
  await g.tick(4);
  await g.done('notes', `window.dapp.safe.set({ key: 'draft', value: 'one' })`);
  await g.tick(3);
  await g.done('notes', `window.dapp.files.list({ author: 'self' })`);
  // A permission given up by the dApp itself.
  await g.tick(10);
  await g.done('notes', `window.dapp.relinquish({ capabilities: ['swarm:messaging'] })`);
  // The user's settings.
  await sections(window, { settings: true });
  await g.tick(15);
  await window.locator('#dapps-toggle-agent-read').check();
  await g.tick(2);
  await window.locator('#dapps-toggle-agent-add').check();
  await sections(window, { settings: false });
  // Freedom Agent: a conversation that lists, reads and adds shared files.
  await g.tick(30);
  await g.main(async (req) => {
    const agent = req('src/main/dapps/agent-files.js');
    agent.list({ types: ['text/*'] }, 'gallery-conversation');
    await agent.read({ author: 'fieldnotes.eth', name: 'march.md' }, 'gallery-conversation');
    await agent.add(
      { name: 'summary.txt', type: 'text/plain', data: Buffer.from('A summary of March.') },
      'gallery-conversation'
    );
  });
  // A stretch of Freedom Agent holding the tab, with a write the user approved.
  await g.tick(30);
  await g.custody('notes', true);
  await g.call(
    'notes',
    `window.dapp.files.write({ name: 'april.md', data: ${text(900)}, type: 'text/markdown', visibility: 'private' })`
  );
  await g.prompt();
  await g.tick(6);
  await g.approve();
  await expect.poll(() => g.result('notes')).toHaveProperty('ok');
  await g.tick(20);
  await g.custody('notes', false);
  // Paused and resumed.
  await g.tick(30);
  await window.locator('#dapps-banner-pause').click();
  await expect(window.locator('#dapps-banner')).toHaveAttribute('data-state', 'paused');
  await g.tick(8);
  await window.locator('#dapps-banner-pause').click();
  await expect(window.locator('#dapps-banner')).toHaveAttribute('data-state', 'connected');
  // The identity locks by itself.
  await g.tick(900);
  await vault(g, { exists: true, sealed: false, locked: true }, { reason: 'idle', idleMs: 900000 });
  await g.tick(45);
  await vault(g, { exists: true, sealed: false, locked: false });
  await g.nudge();
  await expect(log).toContainText('Identity unlocked');

  const reach =
    'Field Notes added and used in one tab: three calls, a permission given up, both Agent switches turned on, an Agent conversation (a listing, a read, a file added), a stretch of the Agent holding the tab with one write the user approved, Pause and Resume, a lock and an unlock. Summary and dApps are collapsed.';
  await g.capture({
    surface: 'pane',
    state: 'log-rows',
    title: 'The Activity log with rows of each kind, the newest at the bottom',
    reach,
    spec: ['SPEC §10.2 item 4', 'SPEC §6.12'],
    rows: [130, 140, 141],
    note: 'The box scrolls; rows above the fold are in the page. Every line format is listed in strings.json and drawn on log/.',
  });

  // Rows opened.
  const heads = log.locator('[data-test="dlog-row"] [aria-expanded]');
  const count = await heads.count();
  for (let i = 0; i < count; i++) await heads.nth(i).click();
  await g.capture({
    surface: 'pane',
    state: 'log-rows-open',
    title:
      'The Activity log with every row that opens open: a visit, an Agent conversation, an Agent-held stretch',
    reach: `${reach} Click each row that has a triangle.`,
    spec: ['SPEC §10.2 item 4', 'SPEC §6.12'],
    rows: [130, 136],
  });
  await window.locator('#dapps-term').evaluate((n) => {
    n.scrollTop = 0;
  });
  await g.capture({
    surface: 'pane',
    state: 'log-rows-open-top',
    title: 'The same log, scrolled to its first lines',
    reach: `${reach} Click each row that has a triangle; scroll the box to the top.`,
    spec: ['SPEC §10.2 item 4', 'SPEC §6.12'],
    variantOf: 'log-rows-open',
  });

  // A second session: the link to the earlier ones.
  g = await g.relaunch({ seconds: 3600 });
  await g.pane();
  await sections(g.window, { summary: false, dapps: false });
  await expect(g.window.locator('#dapps-log-earlier')).toBeVisible();
  await g.capture({
    surface: 'pane',
    state: 'log-earlier',
    title:
      'The Activity log of a later session: “› view previous session logs” above the new session’s first line',
    reach: `${reach} Quit Freedom and open it again an hour later; open the sidebar on its dApps tab.`,
    spec: ['SPEC §10.2 item 4', 'SPEC §10.9'],
    rows: [130],
  });
});
