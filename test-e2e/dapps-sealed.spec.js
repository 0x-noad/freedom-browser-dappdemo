// "Sealed: unlock first" (SPEC.md §6.11, §10.1, §10.2, §10.7) under the
// harness: until the first unlock of a session an added dapp is not
// connected and no dApps surface opens. The dApp indicator is orange
// (Locked), the pane, freedom://dapps, freedom://files and freedom://dapps/log
// show the unlock screen alone, and every call beyond the public tier, on
// window.dapp and on window.swarm, waits on the unlock prompt drawn over the
// pane's unlock screen; dismissing it is `4100 locked`. A site without a
// record still gets its consent sheet, over that screen. The session log
// (§6.12, §10.2, §10.9) is the second half of this file. The vault's state is
// set from the main process (identity-keys `_setForTests`), so the unlock is
// the state changing, as an unlock from any other source settles a waiting
// prompt.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, expect } = require('./fixtures');
const { start } = require('../test-dapps/serve');
const {
  allowRealHttp,
  navigate,
  waitForGuest,
  evalInGuest,
  addDapp,
  pageFor,
} = require('./dapps-helpers');

test.use({ seedSettings: { dappsDeveloperRealm: true } });

let server;
let port;
test.beforeAll(async () => {
  ({ server, port } = await start(0));
});
test.afterAll(async () => {
  await new Promise((r) => server.close(r));
});

function setVault(electronApp, state) {
  return electronApp.evaluate((_electron, st) => {
    const req = process.mainModule.require;
    req(req('path').join(process.cwd(), 'src/main/dapps/identity-keys.js'))._setForTests(st);
  }, state);
}
const SEALED = { exists: true, sealed: true, locked: true };
const OPEN = { exists: true, sealed: false, locked: false };

test('sealed: an orange Locked indicator, the unlock screen alone, the unlock first on window.dapp and window.swarm', async ({
  electronApp,
  window,
}, testInfo) => {
  test.setTimeout(90000);
  await allowRealHttp(electronApp);
  const url = `http://swarm.localhost:${port}/`;
  const key = `dev:swarm:${port}`;
  const caps = [{ id: 'files:own' }, { id: 'swarm:publish' }];
  await addDapp(electronApp, window, url, caps);
  const indicator = window.locator('#dapp-indicator');
  await expect(indicator).toHaveAttribute('data-state', 'connected');
  await expect(indicator).toHaveAttribute('data-colour', 'purple');
  await expect(indicator).toContainText('dApp');
  // §10.1: the indicator's accessible name is the state's label.
  await expect(indicator).toHaveAttribute('aria-label', 'Connected');
  // The pane's list marks it connected in an open tab: a purple dot over its
  // icon, named by the state's label; a `dev:` dApp carries the DEV tag.
  const row = window.locator(`[data-test="dapps-list-row"][data-key="${key}"]`);
  await expect(row).toHaveAttribute('data-connected', 'true');
  await expect(row.locator('[data-test="dapps-list-dot"]')).toHaveAttribute('data-colour', 'purple');
  await expect(row.locator('[data-test="dapps-list-dot"]')).toHaveAttribute('aria-label', 'Connected');
  await expect(row.locator('[data-test="dapps-list-dev"]')).toHaveText('DEV');
  await expect(window.locator('[data-test="dapps-list"] .dapps-list-heading')).toHaveCount(0);

  await setVault(electronApp, SEALED);
  // §10.1: an added dApp before the first unlock is orange, Locked. No dot.
  await expect(indicator).toHaveAttribute('data-state', 'locked');
  await expect(indicator).toHaveAttribute('data-colour', 'orange');
  await expect(indicator).toHaveAttribute('aria-label', 'Locked');
  // §10.7: the pane is its unlock screen and nothing else: no banner, list, figure or control.
  const screen = window.locator('[data-test="dapps-unlock-screen"]');
  await expect(screen).toBeVisible();
  await expect(screen.locator('h3')).toHaveText('Locked');
  await expect(screen).toContainText('Unlock your identity to use dApps');
  await expect(screen.locator('[data-test="dapps-unlock-screen-btn"]')).toHaveText('Unlock');
  for (const hidden of ['#dapps-banner', '[data-test="dapps-list"]', '#dapps-summary-grid', '[data-test="dapps-header-settings"]'])
    await expect(window.locator(hidden)).toBeHidden();
  await window.screenshot({ path: testInfo.outputPath('pane-unlock-screen.png') });

  // A silent reconnect waits on the unlock, drawn over the dApps pane.
  await evalInGuest(
    window,
    url,
    `window.__g = window.dapp.requestCapabilities({ capabilities: ${JSON.stringify(caps)} }).then((g) => g.capabilities.length, (e) => e.code + " " + e.data.reason); "sent"`
  );
  const unlock = window.locator('#sidebar-dapp-sheet[data-kind="unlock"]');
  await expect(unlock).toBeVisible({ timeout: 10000 });
  await expect(window.locator('.sidebar-tab[data-tab="dapps"]')).toHaveClass(/active/);
  // The unlock prompt names what it is for: this dApp, by its key.
  await expect(window.locator('#dapp-sheet-title')).toHaveText('Unlock');
  await expect(window.locator('.dapps-origin-title')).toHaveText('Unlock your identity');
  await expect(window.locator('[data-test="dapp-unlock-for"]')).toHaveText(`for ${key}`);
  await expect(window.locator('#dapp-sheet-reject')).toHaveText('Cancel');
  await expect(window.locator('#dapp-sheet-approve')).toHaveText('Unlock');
  await setVault(electronApp, OPEN);
  await expect.poll(() => evalInGuest(window, url, 'window.__g')).toBe(2);
  await expect(unlock).toBeHidden();
  await expect(indicator).toHaveAttribute('data-state', 'connected');
  await expect(screen).toBeHidden();
  await expect(row).toHaveAttribute('data-connected', 'true');

  // window.swarm too: its access request shows the unlock first; Cancel is
  // `4100 locked`, and the pane stays usable beneath.
  await setVault(electronApp, SEALED);
  await navigate(window, url);
  await waitForGuest(electronApp, url);
  await evalInGuest(
    window,
    url,
    'window.__a = window.swarm.requestAccess().then(() => "connected", (e) => e.code + " " + (e.data && e.data.reason)); "sent"'
  );
  await expect(unlock).toBeVisible({ timeout: 10000 });
  await window.locator('#dapp-sheet-reject').click();
  await expect.poll(() => evalInGuest(window, url, 'window.__a')).toBe('4100 locked');
  await expect(unlock).toBeHidden();
  // Dismissing the prompt leaves the unlock screen.
  await expect(window.locator('#tab-dapps')).toBeVisible();
  await expect(screen).toBeVisible();

  // A site without a record is untouched: its request opens the consent
  // sheet, drawn over the unlock screen; it learns nothing of the vault.
  const other = `http://files.localhost:${port}/`;
  await navigate(window, other);
  await waitForGuest(electronApp, other);
  expect(await evalInGuest(window, other, 'window.dapp.getIdentityState()')).toEqual({
    exists: true,
    locked: false,
    sealed: false,
  });
  await evalInGuest(
    window,
    other,
    'window.__g = window.dapp.requestCapabilities({ capabilities: [{ id: "files:own" }] }).then(() => "ok", (e) => e.code + " " + e.data.reason); "sent"'
  );
  await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 10000 });
  await window.locator('#dapp-sheet-reject').click();
  await expect.poll(() => evalInGuest(window, other, 'window.__g')).toBe('4001 user_rejected');
  await expect(screen).toBeVisible();

  // The pages too: the unlock screen and nothing else, until the unlock.
  await navigate(window, 'freedom://dapps');
  const dapps = await pageFor(electronApp, '/pages/dapps.html');
  await expect(dapps.locator('[data-test="dapps-page-unlock"]')).toBeVisible();
  // R2-20A: the padlock, Locked, the one line and the button; no page title.
  await expect(dapps.locator('[data-test="dapps-page-unlock"] h2')).toHaveText('Locked');
  await expect(dapps.locator('[data-test="dapps-page-unlock"] p')).toHaveText('Unlock your identity to use dApps');
  await expect(dapps.locator('[data-test="dapps-page-unlock-btn"]')).toHaveText('Unlock');
  await expect(dapps.locator('h1:visible')).toHaveCount(0);
  await expect(dapps.locator('#launcher')).toBeHidden();
  await dapps.screenshot({ path: testInfo.outputPath('page-unlock-screen.png') });
  await dapps.evaluate(() => {
    location.hash = 'log';
  });
  await expect(dapps.locator('[data-test="dapps-page-unlock"]')).toBeVisible();
  await expect(dapps.locator('[data-test="dapps-log-page"]')).toBeHidden();
  await dapps.evaluate((k) => {
    location.hash = encodeURIComponent(k);
  }, key);
  await expect(dapps.locator('[data-test="dapps-page-unlock"]')).toBeVisible();
  await expect(dapps.locator('[data-test="dapp-details"]')).toBeHidden();
  await setVault(electronApp, OPEN);
  await expect(dapps.locator('[data-test="dapp-details"]')).toBeVisible();
  await expect(dapps.locator('[data-test="dapps-page-unlock"]')).toBeHidden();
  await setVault(electronApp, SEALED);
  await expect(dapps.locator('[data-test="dapps-page-unlock"]')).toBeVisible();

  // Unlocked: the same request is answered from the held rows.
  await setVault(electronApp, OPEN);
  await expect(screen).toBeHidden();
  await navigate(window, url);
  await waitForGuest(electronApp, url);
  await evalInGuest(
    window,
    url,
    'window.__a = window.swarm.requestAccess().then(() => "connected", (e) => e.code + " " + (e.data && e.data.reason)); "sent"'
  );
  await expect.poll(() => evalInGuest(window, url, 'window.__a')).toBe('connected');
});

test('no identity: the create identity screen alone, in the pane and on every page, until an identity exists (§10.7)', async ({
  electronApp,
  window,
}, testInfo) => {
  test.setTimeout(90000);
  await allowRealHttp(electronApp);
  const url = `http://files.localhost:${port}/`;
  const key = `dev:files:${port}`;
  await addDapp(electronApp, window, url, [{ id: 'files:own' }]);
  const indicator = window.locator('#dapp-indicator');
  await expect(indicator).toHaveAttribute('data-colour', 'purple');

  // The vault is gone (deleted): what it left behind is not reachable.
  const NONE = { exists: false, sealed: true, locked: true };
  await setVault(electronApp, NONE);
  // §10.1: every dApp is orange, Identity needed; the indicator is still shown.
  await expect(indicator).toBeVisible();
  await expect(indicator).toHaveAttribute('data-state', 'identity-needed');
  await expect(indicator).toHaveAttribute('data-colour', 'orange');
  await expect(indicator).toHaveAttribute('aria-label', 'Identity needed');
  // The pane: the screen and nothing else: no banner, list, figure or control.
  const screen = window.locator('[data-test="dapps-identity-screen"]');
  await expect(screen).toBeVisible();
  await expect(screen.locator('h3')).toHaveText('Identity needed');
  await expect(screen).toContainText('Create an identity to use dApps');
  await expect(screen.locator('[data-test="dapps-identity-screen-btn"]')).toHaveText('Create identity');
  await expect(screen.locator('[data-test="dapps-identity-import"]')).toHaveText('Import a recovery phrase');
  await expect(window.locator('[data-test="dapps-unlock-screen"]')).toBeHidden();
  for (const hidden of ['#dapps-banner', '[data-test="dapps-list"]', '#dapps-summary-grid', '[data-test="dapps-header-settings"]', '[data-test="dapps-log"]'])
    await expect(window.locator(hidden)).toBeHidden();
  await window.screenshot({ path: testInfo.outputPath('pane-identity-screen.png') });
  // Nothing answers behind it, the narrowing controls included.
  expect(await window.evaluate((k) => window.dapps.setEnabled(k, false), key)).toMatchObject({
    refused: 'no_identity',
  });
  expect(await window.evaluate((k) => window.dapps.get(k), key)).toBeNull();

  // Create identity is the host's onboarding; Import opens it on its import step.
  const onboarding = window.locator('#onboarding-modal');
  await screen.locator('[data-test="dapps-identity-screen-btn"]').click();
  await expect(onboarding).toBeVisible();
  await window.locator('#onboarding-close').click();
  await expect(onboarding).toBeHidden();
  await screen.locator('[data-test="dapps-identity-import"]').click();
  await expect(onboarding).toBeVisible();
  await expect(window.locator('#import-mnemonic')).toBeVisible();
  await window.locator('#onboarding-close').click();
  await expect(onboarding).toBeHidden();
  await expect(screen).toBeVisible();

  // The pages too: freedom://dapps, the log, a details page and freedom://files.
  await navigate(window, 'freedom://dapps');
  const dapps = await pageFor(electronApp, '/pages/dapps.html');
  const pageScreen = dapps.locator('[data-test="dapps-page-identity"]');
  await expect(pageScreen).toBeVisible();
  // The same treatment as the locked page: the key, the state, one line, one button.
  await expect(pageScreen.locator('h2')).toHaveText('Identity needed');
  await expect(pageScreen.locator('p')).toHaveText('Create an identity to use dApps');
  await expect(dapps.locator('[data-test="dapps-page-identity-btn"]')).toHaveText('Create identity');
  await expect(dapps.locator('h1:visible')).toHaveCount(0);
  await expect(dapps.locator('#launcher')).toBeHidden();
  await expect(dapps.locator('[data-test="dapps-page-unlock"]')).toBeHidden();
  await dapps.screenshot({ path: testInfo.outputPath('page-identity-screen.png') });
  await dapps.evaluate(() => {
    location.hash = 'log';
  });
  await expect(pageScreen).toBeVisible();
  await expect(dapps.locator('[data-test="dapps-log-page"]')).toBeHidden();
  await dapps.evaluate((k) => {
    location.hash = encodeURIComponent(k);
  }, key);
  await expect(pageScreen).toBeVisible();
  await expect(dapps.locator('[data-test="dapp-details"]')).toBeHidden();
  // The page's Create identity asks its window for the onboarding.
  await dapps.locator('[data-test="dapps-page-identity-btn"]').click();
  await expect(onboarding).toBeVisible({ timeout: 10000 });
  await expect(window.locator('#sidebar-dapp-sheet')).toBeHidden();
  await window.locator('#onboarding-close').click();
  await expect(onboarding).toBeHidden();
  await expect(pageScreen).toBeVisible();

  await navigate(window, 'freedom://files');
  const files = await pageFor(electronApp, '/pages/files.html');
  await expect(files.locator('[data-test="files-page-identity"]')).toBeVisible();
  await expect(files.locator('[data-test="files-page-unlock"]')).toBeHidden();
  for (const id of ['#add-files', '#files-search', '[data-test="files-list"]', '[data-test="files-usage"]'])
    await expect(files.locator(id)).toBeHidden();

  // An identity exists (and is unlocked, as one just created is): everything is listed again.
  await setVault(electronApp, OPEN);
  await expect(files.locator('[data-test="files-page-identity"]')).toBeHidden();
  await expect(files.locator('#add-files')).toBeVisible();
  await expect(screen).toBeHidden();
  await expect(window.locator('#dapps-open')).toBeVisible();
  await expect(window.locator(`[data-test="dapps-list-row"][data-key="${key}"]`)).toBeVisible();
});

test('the pane: five collapsible sections, kept across reloads; the DEV tag on its header', async ({
  window,
}) => {
  const openPane = async () => {
    await window.locator('#wallet-toggle-btn').click();
    await window.locator('[data-test="sidebar-tab-dapps"]').click();
  };
  await openPane();
  const header = (id) => window.locator(`[data-test="dapps-header-${id}"]`);
  await expect(header('summary')).toHaveAttribute('aria-expanded', 'true');
  await expect(header('dapps')).toHaveAttribute('aria-expanded', 'true');
  await expect(header('log')).toHaveAttribute('aria-expanded', 'true');
  await expect(header('settings')).toHaveAttribute('aria-expanded', 'false');
  const dev = window.locator('[data-test="dapps-dev-group"]');
  await expect(dev).toHaveAttribute('aria-expanded', 'false');
  await expect(window.locator('[data-test="dapps-dev-on-tag"]')).toBeVisible();
  // §10.2, §10.8: the DEV tag on the Developer settings header while the setting is on.
  await expect(window.locator('[data-test="dapps-dev-on-tag"]')).toHaveText('DEV');
  await expect(window.locator('[data-test="dapps-list"]')).toHaveText('No dApps added yet');
  // §10.2: the Summary is three figures and nothing else; the first and the third are links.
  await expect(window.locator('#dapps-summary-grid .dapps-tile-k')).toHaveText([
    'Added dApps',
    'Safe storage',
    'Files storage',
  ]);
  await expect(window.locator('[data-test="dapps-figure-added"]')).toHaveText('0');
  await expect(window.locator('[data-test="dapps-figure-files"]')).toHaveText('0 B of 8 GB');
  await expect(window.locator('#dapps-open-log')).toHaveCount(0);
  // A site that is not a dApp: the grey state row alone.
  await expect(window.locator('#dapps-banner-state')).toHaveText('Not a dApp');
  await expect(window.locator('#dapps-banner')).toHaveAttribute('data-colour', 'grey');
  await expect(window.locator('#dapps-banner-body')).toBeHidden();
  await expect(window.locator('[data-test="dapps-pool-cap"]')).toBeHidden();
  await header('settings').click();
  await expect(window.locator('[data-test="dapps-pool-cap"]')).toBeVisible();
  await expect(window.locator('#dapps-section-settings .dapps-row-label')).toHaveText([
    /^Agent can read shared files/,
    /^Agent can add shared files/,
    'Total dApp storage',
    'Dismissed messages',
  ]);
  // The (i) beside a row opens its help beneath it.
  const agentNote = window.locator('[data-test="dapps-note-agent"]');
  await expect(agentNote).toBeHidden();
  await window.locator('[data-test="dapps-info-agent"]').click();
  await expect(agentNote).toBeVisible();
  await expect(agentNote).toHaveText(
    'If allowed, Freedom Agent can list and read all dApp files marked shared. It can never directly access a dApp’s private files or Safe. Whatever actions it performs are recorded in the activity log.'
  );
  await window.locator('[data-test="dapps-info-agent"]').click();
  await expect(agentNote).toBeHidden();
  const addNote = window.locator('[data-test="dapps-note-agent-add"]');
  await window.locator('[data-test="dapps-info-agent-add"]').click();
  await expect(addNote).toHaveText(
    'Files added by the agent are given the agent author tag, and can be managed on the freedom://files page.'
  );
  await expect(addNote.locator('[data-test="dapps-note-files-link"]')).toHaveText('freedom://files');
  await window.locator('[data-test="dapps-info-agent-add"]').click();
  await expect(addNote).toBeHidden();
  // Every Settings row is as tall as a toggle row.
  const rowHeights = await window
    .locator('#dapps-section-settings .dapps-row')
    .evaluateAll((rows) => rows.map((r) => Math.round(r.getBoundingClientRect().height)));
  expect(new Set(rowHeights).size).toBe(1);
  // Dismissed messages: a dismissed standing note is remembered for the
  // profile and comes back with Restore.
  expect(await window.evaluate(() => window.dapps.dismissNote('harness-note'))).toEqual(['harness-note']);
  expect(await window.evaluate(() => window.dapps.dismissedNotes())).toEqual(['harness-note']);
  await window.locator('[data-test="dapps-restore-notes"]').click();
  await expect.poll(() => window.evaluate(() => window.dapps.dismissedNotes())).toEqual([]);
  await header('summary').click();
  await expect(window.locator('#dapps-summary-grid')).toBeHidden();
  await window.reload();
  await window.waitForLoadState('domcontentloaded');
  await openPane();
  await expect(header('settings')).toHaveAttribute('aria-expanded', 'true');
  await expect(header('summary')).toHaveAttribute('aria-expanded', 'false');
  await expect(window.locator('[data-test="sidebar-tab-dapps"]')).toHaveText('dApps');
});

/** An attribute of every element a locator matches, in order. */
const attrs = (locator, name) => locator.evaluateAll((els, n) => els.map((e) => e.getAttribute(n)), name);

/**
 * The log's grid, in characters: where a row's actor and its second column
 * (the label and the action) start, counted from its time.
 */
const logColumns = (row) =>
  row.evaluate((li) => {
    const left = (cls) => li.querySelector(cls).getBoundingClientRect().left;
    const probe = document.createElement('span');
    probe.style.cssText = 'display:inline-block;width:1ch';
    li.querySelector('.dlog-what').appendChild(probe);
    const ch = probe.getBoundingClientRect().width;
    probe.remove();
    const actor = li.querySelector('.dlog-actor');
    return {
      actor: Math.round((left('.dlog-actor') - left('.dlog-time')) / ch),
      message: Math.round((left('.dlog-what') - left('.dlog-time')) / ch),
      actorFits: actor.scrollWidth <= actor.clientWidth,
    };
  });
// On the pages, `13:58  User      Session: …`: the actor two characters after the time, the label ten after that.
const LOG_GRID = { actor: 7, message: 17, actorFits: true };
// In the pane the columns are as tight as they go: one space after the time, two after "Browser".
const PANE_LOG_GRID = { actor: 6, message: 15, actorFits: true };

/** The inks of a row's parts as its page computes them, and that of the colour token `token`. */
const logInks = (row, token) =>
  row.evaluate((li, name) => {
    const ink = (cls) => getComputedStyle(li.querySelector(cls)).color;
    const probe = document.createElement('i');
    probe.style.color = `var(${name})`;
    li.appendChild(probe);
    const wanted = getComputedStyle(probe).color;
    probe.remove();
    return {
      time: ink('.dlog-time'),
      actor: ink('.dlog-actor'),
      label: ink('.dlog-label'),
      text: ink('.dlog-text'),
      line: ink('.dlog-row-head'),
      token: wanted,
    };
  }, token);
/** The time is muted, the actor and the action are in the line's own ink, the label takes its kind's colour. */
const expectInks = (inks) => {
  expect(inks.actor).toBe(inks.text);
  expect(inks.actor).not.toBe(inks.time);
  expect(inks.label).toBe(inks.token);
  expect(inks.text).toBe(inks.line);
  expect(inks.label).not.toBe(inks.text);
  expect(inks.label).not.toBe(inks.actor);
};

test('the session log: visits, settings and the Agent switch in the pane, on the details page and on its own page', async ({
  electronApp,
  window,
}, testInfo) => {
  test.setTimeout(90000);
  await allowRealHttp(electronApp);
  const url = `http://files.localhost:${port}/`;
  const key = `dev:files:${port}`;
  await addDapp(electronApp, window, url, [{ id: 'files:own' }]);
  const write = (name) =>
    evalInGuest(
      window,
      url,
      `window.dapp.files.write({ name: ${JSON.stringify(name)}, data: "hello", type: "text/plain" }).then((r) => r.name)`
    );
  expect(await write('log-a.txt')).toBe('log-a.txt');
  expect(await write('log-a.txt')).toBe('log-a.txt');
  expect(await write('log-b.txt')).toBe('log-b.txt');

  // The pane: the New session line, then one row per entry or group; the
  // visit expands to its entries.
  const log = window.locator('[data-test="dapps-log"]');
  // The log reads as a terminal: its time and who acted, then a label and what happened.
  await expect(log.locator('[data-test="dlog-new-session"]')).toContainText('new session');
  await expect(window.locator('[data-test="dapps-log-earlier"]')).toBeHidden();
  // Every line reads who, then Label: action. The label says what kind of
  // thing it is: adding a dApp is the dApp's own line, its name the label and
  // not repeated in the words (surfaces/log.md §3.4.2). There is no type column.
  const added = log.locator('[data-test="dlog-row"][data-type="dapp"][data-kind="change"]').first();
  await expect(added.locator('.dlog-actor')).toHaveText('User');
  await expect(added.locator('.dlog-label')).toHaveText('Files check');
  await expect(added.locator('.dlog-what')).toHaveText('Files check (DEV): Added with files:own');
  await expect(added).toHaveAttribute('data-actor', 'user');
  await expect(log.locator('.dlog-type')).toHaveCount(0);
  await expect(log.locator('.dlog-who')).toHaveCount(0);
  // Only the label is coloured (a dApp's: the connected purple); the time and the actor are muted.
  expectInks(await logInks(added, '--dapp-connected'));
  // A `dev:` dApp's name is followed by "(DEV)" as text in the state yellow: no chip in a log line.
  await expect(added.locator('.dlog-dev')).toHaveText('(DEV)');
  await expect(added.locator('.dlog-dev')).toHaveCSS('color', 'rgb(234, 179, 8)');
  await expect(log.locator('.dapps-dev-tag')).toHaveCount(0);
  // The first column is of a fixed width, so every label starts at the same place.
  expect(await logColumns(added)).toEqual(PANE_LOG_GRID);
  // A dApp's own row: the user was using it, and its name is the label, in the dApp's purple.
  const visit = log.locator('[data-test="dlog-row"][data-type="dapp"][data-kind="visit"]');
  await expect(visit).toHaveCount(1);
  await expect(visit.locator('.dlog-actor')).toHaveText('User');
  await expect(visit).toHaveAttribute('data-actor', 'user');
  await expect(visit.locator('.dlog-label')).toHaveText('Files check');
  expectInks(await logInks(visit, '--dapp-connected'));
  expect(await logColumns(visit)).toEqual(PANE_LOG_GRID);
  await expect(visit.locator('.dlog-what')).toHaveText(/^▸ Files check \(DEV\): 3 calls, \d\d:\d\d to now$/);
  await visit.locator('button').click();
  await expect(visit.locator('.dlog-what')).toHaveText(/^▾ Files check \(DEV\): 3 calls, \d\d:\d\d to now$/);
  const entries = visit.locator('[data-test="dlog-entry"]');
  await expect(entries).toHaveCount(2);
  // A call under the dApp's grant says no more than what it did.
  await expect(entries.nth(0)).toHaveText('files_write ×2 log-a.txt · shared · overwritten · 10 B');
  await expect(entries.nth(0)).toHaveAttribute('data-outcome', 'ok');
  await expect(entries.nth(1)).toHaveText('files_write log-b.txt · shared · created · 5 B');
  // The opened lines are indented under the second column, a rule's width (1 px) inside it.
  const indent = await visit.evaluate((li) => {
    const left = (cls) => li.querySelector(cls).getBoundingClientRect().left;
    return left('.dlog-entry') - left('.dlog-what');
  });
  expect(indent).toBeGreaterThanOrEqual(0);
  expect(indent).toBeLessThanOrEqual(1.5);

  // Freedom Agent's switch is a setting the user turned on, not something the
  // Agent did: a Settings row by User. No row has an "agent" label.
  await window.locator('[data-test="dapps-header-settings"]').click();
  await window.locator('#dapps-toggle-agent-read').check();
  const switched = log.locator('[data-test="dlog-row"][data-kind="agent"]');
  await expect(switched).toHaveAttribute('data-type', 'settings');
  await expect(switched).toHaveAttribute('data-actor', 'user');
  await expect(switched.locator('.dlog-actor')).toHaveText('User');
  await expect(switched.locator('.dlog-what')).toHaveText('Settings: "Agent can read shared files" turned on');
  // Settings' label is the beige.
  expectInks(await logInks(switched, '--dapp-log-settings'));
  await expect(log.locator('[data-test="dlog-row"][data-type="agent"]')).toHaveCount(0);
  // The first column is User, Agent or Browser, never a dApp; the second
  // starts with its label, and its action with a capital (or a count).
  for (const who of await log.locator('[data-test="dlog-row"] .dlog-actor').allTextContents())
    expect(['User', 'Agent', 'Browser']).toContain(who);
  for (const text of await log.locator('[data-test="dlog-row"] .dlog-what').allTextContents()) {
    expect(text).not.toMatch(/· you$/);
    expect(text).toMatch(/^(▸ |▾ )?(Session|Settings|Files|Safe|Files check \(DEV\)): [A-Z0-9"]/);
  }
  // The expanded visit stays expanded across the refresh.
  await expect(entries).toHaveCount(2);
  await window.screenshot({ path: testInfo.outputPath('pane-session-log.png') });

  // The details page: its latest visits, drawn as the session log draws a
  // visit, the latest open, its calls newest first; no filter and no Clear
  // there, and a link to the session log.
  await navigate(window, `freedom://dapps/${encodeURIComponent(key)}`);
  const page = await pageFor(electronApp, '/pages/dapps.html');
  const visits = page.locator('[data-test="dapp-visit"]');
  await expect(visits).toHaveCount(1);
  // Every row there is this dApp's: who was using it, then "Visit" in the dApp's colour.
  await expect(visits.locator('.dlog-actor')).toHaveText('User');
  await expect(visits).toHaveAttribute('data-actor', 'user');
  await expect(visits.locator('.dlog-label')).toHaveText('Visit');
  await expect(visits.locator('.dlog-what')).toHaveText(/^▾ Visit: 3 calls, today, \d\d:\d\d to now$/);
  await expect(visits.locator('.dlog-type')).toHaveCount(0);
  expectInks(await logInks(visits, '--dapp-connected'));
  expect(await logColumns(visits)).toEqual(LOG_GRID);
  await expect(visits.locator('[data-test="dlog-entry"]')).toHaveCount(2);
  await expect(visits.locator('[data-test="dlog-entry"]').nth(0)).toContainText('log-b.txt');
  await visits.locator('button').click();
  await expect(visits.locator('[data-test="dlog-entry"]').first()).toBeHidden();
  await visits.locator('button').click();
  await expect(page.locator('[data-test="dapp-activity-provider"]')).toHaveCount(0);
  await expect(page.locator('[data-test="dapp-activity-clear"]')).toHaveCount(0);
  await expect(page.locator('[data-test="dapp-open-log"]')).toHaveText('History');
  await page.locator('[data-test="dapp-activity"]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('details-activity.png') });

  // History opens the log in a new tab with the dApp's name already in its
  // search (§10.4, §10.9): the address carries the name, and the page puts it
  // in the field once.
  // The request for the tab is kept in place of being answered, for the rest
  // of this test: the page under test stays the one in front.
  await electronApp.evaluate(({ ipcMain }) => {
    globalThis.__opened = [];
    ipcMain.removeHandler('internal:open-url-in-new-tab');
    ipcMain.handle('internal:open-url-in-new-tab', (_e, target) => {
      globalThis.__opened.push(target);
    });
  });
  await page.locator('[data-test="dapp-open-log"]').click();
  await expect
    .poll(() => electronApp.evaluate(() => globalThis.__opened))
    .toEqual(['freedom://dapps/log/Files%20check']);
  await page.evaluate(() => {
    location.hash = 'log/Files%20check';
  });
  await expect(page.locator('#log-search')).toHaveValue('Files check');
  await expect(page.locator('[data-test="dlog-row"]').first()).toContainText('Files check');
  await page.locator('#log-search').fill('');

  // Its own page: the same rows, in one box, under the session's line.
  await page.evaluate(() => {
    location.hash = 'log';
  });
  const logPage = page.locator('[data-test="dapps-log-page"]');
  await expect(logPage).toBeVisible();
  await expect(page.locator('#log-search')).toHaveValue('');
  await expect(logPage.locator('.dp-back')).toHaveText('← All dApps');
  await expect(logPage.locator('h1')).toHaveText('Activity Log');
  await expect(logPage.locator('.dp-sub')).toHaveText('Kept 90 days');
  await expect(logPage.locator('[data-test="log-sessions"]')).toHaveCount(1);
  await expect(logPage.locator('[data-test="dlog-session"]')).toHaveCount(1);
  await expect(logPage.locator('[data-test="dlog-new-session"]')).toContainText('new session');
  const rows = logPage.locator('[data-test="dlog-row"]');
  const all = await rows.count();
  await expect(logPage.locator('[data-test="dlog-row"][data-type="dapp"][data-kind="visit"]')).toContainText('3 calls');
  await expect(rows.first().locator('.dlog-actor')).toHaveText('User');
  await expect(rows.first().locator('.dlog-what')).toHaveText('Files check (DEV): Added with files:own');
  await expect(rows.first().locator('.dlog-dev')).toHaveCSS('color', 'rgb(234, 179, 8)');
  await expect(logPage.locator('.dapps-dev-tag')).toHaveCount(0);
  await expect(logPage.locator('.dlog-type')).toHaveCount(0);
  expectInks(await logInks(rows.first(), '--dapp-connected'));
  expect(await logColumns(rows.first())).toEqual(LOG_GRID);
  const users = await logPage.locator('[data-test="dlog-row"][data-actor="user"]').count();
  expect(users).toBeGreaterThanOrEqual(3);
  await logPage.locator('[data-test="dlog-row"][data-type="dapp"][data-kind="visit"] button').click();
  await page.screenshot({ path: testInfo.outputPath('log-page.png'), fullPage: true });
  // Type: a dropdown of All, Session, Settings, Files, Safe and dApp, each
  // with its dot. It filters on the label; there is no Agent choice.
  const menu = page.locator('.dp-menu');
  const typeFilter = page.locator('[data-test="log-filter-type"]');
  await expect(typeFilter).toHaveText('TypeAll');
  await typeFilter.click();
  await expect(menu.locator('.dp-menu-i')).toHaveText(['All', 'Session', 'Settings', 'Files', 'Safe', 'dApp']);
  await expect(menu.locator('.dp-menu-i[data-value="agent"]')).toHaveCount(0);
  await expect(menu.locator('.dp-menu-dot')).toHaveCount(5);
  // Each dot is its label's colour: Files and Safe their providers', and no two alike.
  const dotColours = await menu
    .locator('.dp-menu-dot')
    .evaluateAll((dots) => dots.map((d) => getComputedStyle(d).backgroundColor));
  expect(new Set(dotColours).size).toBe(5);
  const tokenColour = (name) =>
    page.evaluate((token) => {
      const probe = document.createElement('i');
      probe.style.color = `var(${token})`;
      document.body.appendChild(probe);
      const c = getComputedStyle(probe).color;
      probe.remove();
      return c;
    }, name);
  expect(dotColours.slice(1)).toEqual([
    await tokenColour('--dapp-log-settings'),
    await tokenColour('--dapp-provider-files'),
    await tokenColour('--dapp-provider-safe'),
    await tokenColour('--dapp-connected'),
  ]);
  await page.screenshot({ path: testInfo.outputPath('log-page-type.png') });
  // Settings: the Agent's switch, the user's. The dApp added is not there: it is the dApp's own line.
  await menu.locator('.dp-menu-i[data-value="settings"]').click();
  await expect(menu).toHaveCount(0);
  await expect(typeFilter).toHaveText('TypeSettings');
  await expect(rows).toHaveCount(1);
  await expect(rows.locator('.dlog-label')).toHaveText(['Settings']);
  await expect(rows.nth(0)).toContainText('Settings: "Agent can read shared files" turned on');
  // Files: what is done to stored files, and what the Agent itself did,
  // which is nothing yet. Its switch is not there. Safe: nothing either.
  for (const [value, label] of [
    ['files', 'Files'],
    ['safe', 'Safe'],
  ]) {
    await typeFilter.click();
    await menu.locator(`.dp-menu-i[data-value="${value}"]`).click();
    await expect(typeFilter).toHaveText(`Type${label}`);
    await expect(rows).toHaveCount(0);
    await expect(logPage).toContainText('Nothing matches');
  }
  // dApp: every row labelled with a dApp's name: its being added, and its visit.
  await typeFilter.click();
  await menu.locator('.dp-menu-i[data-value="dapp"]').click();
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toHaveAttribute('data-kind', 'change');
  await expect(rows.nth(1)).toHaveAttribute('data-kind', 'visit');
  // Who: All, User, Agent and Browser, filtering on the first column. It
  // stands where Provider stood, and works with Type.
  await expect(page.locator('[data-test="log-filter-provider"]')).toHaveCount(0);
  const whoFilter = page.locator('[data-test="log-filter-who"]');
  await expect(whoFilter).toHaveText('WhoAll');
  await whoFilter.click();
  await expect(menu.locator('.dp-menu-i')).toHaveText(['All', 'User', 'Agent', 'Browser']);
  await expect(menu.locator('.dp-menu-dot')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('log-page-who.png') });
  await menu.locator('.dp-menu-i[data-value="user"]').click();
  await expect(menu).toHaveCount(0);
  await expect(whoFilter).toHaveText('WhoUser');
  // With Type still on dApp: the dApp added and the visit, both the user's.
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toHaveAttribute('data-kind', 'visit');
  await whoFilter.click();
  await menu.locator('.dp-menu-i[data-value="agent"]').click();
  await expect(rows).toHaveCount(0);
  await expect(logPage).toContainText('Nothing matches');
  await typeFilter.click();
  await menu.locator('.dp-menu-i[data-value=""]').click();
  // The Agent did nothing itself: its switch is the user's row.
  await expect(whoFilter).toHaveText('WhoAgent');
  await expect(rows).toHaveCount(0);
  await whoFilter.click();
  await menu.locator('.dp-menu-i[data-value="user"]').click();
  await expect(rows).toHaveCount(users);
  await expect.poll(async () => new Set(await attrs(rows, 'data-actor'))).toEqual(new Set(['user']));
  await whoFilter.click();
  await menu.locator('.dp-menu-i[data-value="browser"]').click();
  await expect(rows).toHaveCount(all - users);
  await whoFilter.click();
  await menu.locator('.dp-menu-i[data-value=""]').click();
  await expect(whoFilter).toHaveText('WhoAll');
  await expect(rows).toHaveCount(all);
  // No dApp filter: the search finds a dApp by its name or its key, and a row by its text.
  await expect(page.locator('[data-test="log-filter-dapp"]')).toHaveCount(0);
  // The search has no button: the field filters as it is typed.
  const search = page.locator('[data-test="log-search"]');
  await expect(search).toHaveAttribute('placeholder', 'Search…');
  await expect(page.locator('[data-test="log-search-btn"]')).toHaveCount(0);
  await expect(logPage.locator('.dp-toolbar form')).toHaveCount(0);
  await expect(logPage.locator('.dp-toolbar button')).toHaveText(['TypeAll', 'WhoAll', 'Export', 'Clear all']);
  await search.pressSequentially('files check');
  await expect(rows).toHaveCount(2);
  for (const text of await rows.locator('.dlog-what').allTextContents()) expect(text).toContain('Files check');
  await expect(logPage.locator('[data-test="dlog-row"][data-kind="agent"]')).toHaveCount(0);
  const named = await rows.count();
  await search.fill(key);
  await expect(rows).toHaveCount(named);
  await search.fill('log-b.txt');
  await expect(rows).toHaveCount(1);
  await expect(rows).toHaveAttribute('data-type', 'dapp');
  await search.fill('agent can read');
  await expect(rows).toHaveCount(1);
  await expect(rows).toHaveAttribute('data-type', 'settings');
  await expect(rows).toHaveAttribute('data-kind', 'agent');
  // The search reads the actor's word too, and works with the filters.
  await search.fill('user');
  await expect(rows).toHaveCount(users);
  await search.fill('user files check');
  await expect(rows).toHaveCount(2);
  // Both are the dApp's own lines (its being added, its visit): Settings has none of them.
  await typeFilter.click();
  await menu.locator('.dp-menu-i[data-value="dapp"]').click();
  await expect(rows).toHaveCount(2);
  await typeFilter.click();
  await menu.locator('.dp-menu-i[data-value="settings"]').click();
  await expect(rows).toHaveCount(0);
  await typeFilter.click();
  await menu.locator('.dp-menu-i[data-value=""]').click();
  await search.fill('');
  await expect(rows).toHaveCount(all);

  // Export: the store as JSON lines, one entry a line, to the file the user picks.
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'log-export-')), 'log.jsonl');
  await electronApp.evaluate(({ dialog }, file) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
  }, out);
  await expect(page.locator('[data-test="log-export"]')).toHaveText('Export');
  await page.locator('[data-test="log-export"]').click();
  await expect.poll(() => fs.existsSync(out)).toBe(true);
  const lines = fs
    .readFileSync(out, 'utf8')
    .trimEnd()
    .split('\n')
    .map((l) => JSON.parse(l));
  expect(lines[0]).toMatchObject({ type: 'session', event: 'new' });
  expect(lines.filter((l) => l.type === 'dapp').map((l) => [l.action, l.target, l.count || 1])).toEqual([
    ['files_write', 'log-a.txt', 2],
    ['files_write', 'log-b.txt', 1],
  ]);
  expect(lines.find((l) => l.type === 'visit')).toMatchObject({ dapp: { key, name: 'Files check' } });
  expect(lines.some((l) => l.type === 'agent' && l.event === 'switch')).toBe(true);
  fs.rmSync(path.dirname(out), { recursive: true, force: true });
  // An export is something done with stored data: a Files row by User, in the Files provider's colour.
  const exportedRow = logPage.locator('[data-test="dlog-row"][data-type="files"]');
  await expect(exportedRow.locator('.dlog-actor')).toHaveText('User');
  await expect(exportedRow.locator('.dlog-label')).toHaveText('Files');
  await expect(exportedRow.locator('.dlog-what')).toHaveText('Files: Exported the log');
  expectInks(await logInks(exportedRow, '--dapp-provider-files'));

  // Removing the dapp leaves its rows, under the name and key recorded at the time.
  await electronApp.evaluate((_e, k) => {
    const req = process.mainModule.require;
    req(req('path').join(process.cwd(), 'src/main/dapps/core.js')).removeDapp(k);
  }, key);
  await expect(logPage.locator('[data-test="dlog-row"][data-type="dapp"][data-kind="visit"] .dlog-what')).toHaveText(
    /^▾ Files check \(DEV\) \(removed\): 3 calls, \d\d:\d\d( to (now|\d\d:\d\d))?$/
  );
  await expect(logPage.locator('[data-test="dlog-row"]').last().locator('.dlog-what')).toHaveText(
    'Files check (DEV): Removed; its shared files were kept'
  );

  // Clear deletes the whole store after a confirm and leaves one entry saying so.
  await expect(page.locator('[data-test="log-clear"]')).toHaveText('Clear all');
  page.once('dialog', (d) => d.accept());
  await page.locator('[data-test="log-clear"]').click();
  await expect(logPage.locator('[data-test="dlog-row"]')).toHaveCount(1);
  await expect(logPage.locator('[data-test="dlog-row"]')).toHaveAttribute('data-type', 'settings');
  await expect(logPage.locator('[data-test="dlog-row"] .dlog-actor')).toHaveText('User');
  await expect(logPage.locator('[data-test="dlog-row"] .dlog-what')).toHaveText('Settings: Cleared the log');
});

test('the log page is one window: the latest session open at the bottom, earlier ones a line each, a box 560 px tall', async ({
  electronApp,
  window,
}, testInfo) => {
  test.setTimeout(90000);
  await allowRealHttp(electronApp);
  const url = `http://files.localhost:${port}/`;
  await addDapp(electronApp, window, url, [{ id: 'files:own' }]);
  expect(
    await evalInGuest(
      window,
      url,
      'window.dapp.files.write({ name: "w.txt", data: "x", type: "text/plain" }).then((r) => r.name)'
    )
  ).toBe('w.txt');

  // Two earlier sessions, written as the store keeps them (one file a session,
  // under the files key), and enough lines in this one to fill the box.
  const day = (back, h, m) => {
    const d = new Date(Date.now() - back * 86400000);
    d.setHours(h, m, 0, 0);
    return d.getTime();
  };
  const atlas = { key: 'atlas.eth', name: 'Atlas', version: '1.0.0' };
  const older = { start: day(3, 9, 12), end: day(3, 11, 40) };
  const overnight = { start: day(2, 22, 10), end: day(1, 0, 40) };
  const earlier = [
    {
      ...older,
      entries: [
        { id: 'e1', type: 'change', time: older.start + 60000, event: 'dapp-paused', by: 'user', dapp: atlas },
        // An idle lock of a build that did not keep the idle limit.
        { id: 'e2', type: 'session', time: older.start + 120000, event: 'locked', by: 'host', reason: 'idle' },
        // An entry of a build that did not say who locked.
        { id: 'e3', type: 'session', time: older.start + 180000, event: 'unlocked' },
        // An idle lock as it is stored now, with the limit that ran out.
        {
          id: 'e4',
          type: 'session',
          time: older.start + 240000,
          event: 'locked',
          by: 'host',
          reason: 'idle',
          idleMs: 15 * 60 * 1000,
        },
      ],
    },
    {
      ...overnight,
      // A visit on a tab Freedom Agent held: its call was answered under custody.
      visits: [
        { id: 'v1', ...atlas, start: overnight.start + 30000, end: overnight.start + 90000, agent: true },
      ],
      entries: [
        {
          id: 'e0',
          type: 'dapp',
          time: overnight.start + 40000,
          dapp: atlas,
          visit: 'v1',
          provider: 'files',
          action: 'files_write',
          target: 'a.txt',
          outcome: 'ok',
          via: 'custody',
        },
        // A capability the dApp gave up in that visit.
        {
          id: 'e1',
          type: 'change',
          time: overnight.start + 60000,
          event: 'capability-relinquished',
          by: 'dapp',
          visit: 'v1',
          dapp: atlas,
          detail: { capabilities: ['files:read'] },
        },
        { id: 'e2', type: 'agent', time: overnight.start + 120000, event: 'switch', detail: { switch: 'add', on: false } },
      ],
    },
  ];
  await electronApp.evaluate(
    ({ app }, { sessions, dapp }) => {
      const req = process.mainModule.require;
      const path = req('path');
      const fs = req('fs');
      const at = (file) => req(path.join(process.cwd(), 'src/main/dapps', file));
      const keys = at('identity-keys.js');
      const { encrypt } = at('files-blob.js');
      const activity = at('activity-log.js');
      const dir = path.join(app.getPath('userData'), 'dapp-log', keys.storeIdFor('files'));
      fs.mkdirSync(dir, { recursive: true });
      sessions.forEach((s, n) => {
        const id = `${s.start}-00000${n}`;
        const body = { v: 1, id, start: s.start, end: s.end, visits: s.visits || [], groups: [], entries: s.entries };
        fs.writeFileSync(
          path.join(dir, `${id}.enc`),
          encrypt(keys.keyFor('files'), Buffer.from(JSON.stringify(body), 'utf8'), `dapp-log/${id}`)
        );
      });
      for (let n = 0; n < 80; n++)
        activity.recordChange({ event: n % 2 ? 'dapp-resumed' : 'dapp-paused', dapp: { ...dapp, name: `Filler ${n}` } });
    },
    { sessions: earlier, dapp: { key: 'filler.eth', version: '1.0.0' } }
  );

  await navigate(window, 'freedom://dapps');
  const page = await pageFor(electronApp, '/pages/dapps.html');
  await page.evaluate(() => {
    location.hash = 'log';
  });
  const logPage = page.locator('[data-test="dapps-log-page"]');
  await expect(logPage).toBeVisible();
  // The frame is as it was: back link, title, the count's line, Export and Clear all; no search button.
  await expect(logPage.locator('.dp-back')).toHaveText('← All dApps');
  await expect(logPage.locator('h1')).toHaveText('Activity Log');
  await expect(logPage.locator('.dp-sub')).toHaveText('Kept 90 days');
  await expect(page.locator('[data-test="log-export"]')).toHaveText('Export');
  await expect(page.locator('[data-test="log-clear"]')).toHaveText('Clear all');
  await expect(page.locator('[data-test="log-search"]')).toHaveAttribute('placeholder', 'Search…');
  await expect(page.locator('[data-test="log-search-btn"]')).toHaveCount(0);

  // One box holds every session, oldest at the top: two earlier ones, a line
  // each, then the latest, open under its "new session" line.
  const box = page.locator('[data-test="log-sessions"]');
  await expect(box).toHaveCount(1);
  await expect(logPage.locator('.dp-term')).toHaveCount(1);
  const sessions = box.locator('[data-test="dlog-session"]');
  await expect(sessions).toHaveCount(3);
  const stamp = (t) => {
    const d = new Date(t);
    const date = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    const clock = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
    return { date, clock };
  };
  const a = { start: stamp(older.start), end: stamp(older.end) };
  const b = { start: stamp(overnight.start), end: stamp(overnight.end) };
  const past = box.locator('[data-test="dlog-past-session"]');
  // Its start date and time and its end time; the end's date too when it is another day.
  const lineA = `session  ${a.start.date} 09:12 – 11:40`;
  const lineB = `session  ${b.start.date} 22:10 – ${b.end.date} 00:40`;
  await expect.poll(() => past.allTextContents()).toEqual([`▸ ${lineA}`, `▸ ${lineB}`]);
  expect(a.start.clock).toBe('09:12');
  expect(b.end.date).not.toBe(b.start.date);
  await expect.poll(() => attrs(past, 'aria-expanded')).toEqual(['false', 'false']);
  await expect(sessions.nth(0).locator('[data-test="dlog-row"]')).toHaveCount(0);
  await expect(sessions.nth(1).locator('[data-test="dlog-row"]')).toHaveCount(0);
  await expect(sessions.nth(2).locator('[data-test="dlog-past-session"]')).toHaveCount(0);
  await expect(sessions.nth(2).locator('[data-test="dlog-new-session"]')).toContainText('new session');
  await expect(box.locator('[data-test="dlog-new-session"]')).toHaveCount(1);
  const rows = box.locator('[data-test="dlog-row"]');
  const latestRows = await rows.count();
  expect(latestRows).toBeGreaterThanOrEqual(82);
  await expect(rows.last().locator('.dlog-actor')).toHaveText('User');
  await expect(rows.last().locator('.dlog-what')).toHaveText('Settings: Resumed Filler 79 (removed)');

  // The box is a fixed 560 px tall whatever the window's height: it scrolls
  // inside itself and opens at its bottom. In a window shorter than the page
  // the box's foot is below the fold, so "shown" is judged inside the box.
  const shownInBox = (locator) =>
    locator.evaluate((el) => {
      const view = el.closest('[data-test="log-sessions"]').getBoundingClientRect();
      const r = el.getBoundingClientRect();
      return r.height > 0 && r.top >= view.top && r.bottom <= view.bottom;
    });
  const measure = () =>
    page.evaluate(() => {
      const el = document.querySelector('[data-test="log-sessions"]');
      return {
        height: Math.round(el.getBoundingClientRect().height),
        scrolls: el.scrollHeight > el.clientHeight + 100,
        fromBottom: Math.round(el.scrollHeight - el.scrollTop - el.clientHeight),
        inner: window.innerHeight,
        overflow: getComputedStyle(el).overflowY,
      };
    });
  const first = await measure();
  expect(first).toMatchObject({ height: 560, scrolls: true, overflow: 'auto' });
  expect(first.fromBottom).toBeLessThanOrEqual(1);
  expect(await shownInBox(rows.last())).toBe(true);
  // A line scrolled out of the box is not shown.
  expect(await shownInBox(rows.first())).toBe(false);
  await page.screenshot({ path: testInfo.outputPath('log-page-one-window.png') });
  const size = await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getContentSize());
  const resize = (dy) =>
    electronApp.evaluate(
      ({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h),
      [size[0], size[1] + dy]
    );
  await resize(-100);
  await expect.poll(async () => (await measure()).inner).toBe(first.inner - 100);
  const shorter = await measure();
  expect(shorter).toMatchObject({ height: 560, scrolls: true });
  // Still on its newest line.
  expect(shorter.fromBottom).toBeLessThanOrEqual(1);
  await resize(0);
  await expect.poll(async () => (await measure()).inner).toBe(first.inner);

  // It stays at the bottom as lines arrive, unless the user has scrolled up.
  await window.locator('[data-test="dapps-header-settings"]').click();
  await window.locator('#dapps-toggle-agent-read').check();
  await expect(rows).toHaveCount(latestRows + 1);
  await expect(rows.last().locator('.dlog-what')).toHaveText('Settings: "Agent can read shared files" turned on');
  expect((await measure()).fromBottom).toBeLessThanOrEqual(1);
  await expect.poll(() => shownInBox(rows.last())).toBe(true);

  // The very top is the first session kept. An earlier session opens in place
  // on a click, and closes again.
  await box.evaluate((el) => {
    el.scrollTop = 0;
  });
  await expect(past.first()).toBeInViewport();
  await window.locator('#dapps-toggle-agent-read').uncheck();
  await expect(rows).toHaveCount(latestRows + 2);
  expect(await box.evaluate((el) => el.scrollTop)).toBe(0);
  await past.first().click();
  await expect(past.first()).toHaveAttribute('aria-expanded', 'true');
  expect(await past.first().textContent()).toBe(`▾ ${lineA}`);
  const opened = sessions.nth(0).locator('[data-test="dlog-row"]');
  await expect(opened.locator('.dlog-actor')).toHaveText(['User', 'Browser', 'User', 'Browser']);
  await expect(opened.locator('.dlog-label')).toHaveText(['Settings', 'Session', 'Session', 'Session']);
  // An idle lock shows the idle limit that caused it; one stored without it says "idle" alone.
  await expect(opened.locator('.dlog-what')).toHaveText([
    'Settings: Paused Atlas (removed)',
    'Session: Identity locked (idle)',
    'Session: Identity unlocked',
    'Session: Identity locked (15 min idle)',
  ]);
  expect(await attrs(opened, 'data-type')).toEqual(['settings', 'session', 'session', 'session']);
  // "Browser" is the longest actor: it fits its column, and the label after it starts where every label does.
  expect(await logColumns(opened.nth(1))).toEqual(LOG_GRID);
  expect(await logColumns(opened.nth(0))).toEqual(LOG_GRID);
  // Session is the grey it was, which on this page is the muted ink; the action is still the line's own.
  const sessionInks = await logInks(opened.nth(1), '--text-muted');
  expect(sessionInks.label).toBe(sessionInks.token);
  expect(sessionInks.actor).toBe(sessionInks.text);
  expect(sessionInks.text).toBe(sessionInks.line);
  expect(sessionInks.text).not.toBe(sessionInks.label);
  // In place: still the first of the three, above the others, which did not change.
  await expect(sessions).toHaveCount(3);
  await expect(past.nth(1)).toHaveAttribute('aria-expanded', 'false');
  await expect(sessions.nth(1).locator('[data-test="dlog-row"]')).toHaveCount(0);
  await expect(sessions.nth(2).locator('[data-test="dlog-row"]')).toHaveCount(latestRows + 2);
  expect(
    await box.evaluate((el) => {
      const [one, two] = el.querySelectorAll('[data-test="dlog-session"]');
      return one.getBoundingClientRect().bottom <= two.getBoundingClientRect().top;
    })
  ).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('log-page-earlier-open.png') });
  // It stays open across a refresh of the log.
  await window.locator('#dapps-toggle-agent-read').check();
  await expect(rows).toHaveCount(latestRows + 3 + 4);
  await expect(past.first()).toHaveAttribute('aria-expanded', 'true');
  await past.first().click();
  await expect(past.first()).toHaveAttribute('aria-expanded', 'false');
  await expect(opened.first()).toBeHidden();
  expect(await past.first().textContent()).toBe(`▸ ${lineA}`);
  // The second: a visit on a tab the Agent held is the Agent's, under the
  // dApp's name, and so is the capability the dApp gave up in it; no dApp is
  // an actor. The Agent's switch is the user's setting.
  await past.nth(1).click();
  const second = sessions.nth(1).locator('[data-test="dlog-row"]');
  await expect(second.locator('.dlog-actor')).toHaveText(['Agent', 'Agent', 'User']);
  await expect(second.locator('.dlog-what')).toHaveText([
    '▸ Atlas (removed): 1 call, 22:10 to 22:11',
    'Atlas (removed): Gave up files:read',
    'Settings: "Agent can add shared files" turned off',
  ]);
  await expect(second.locator('.dlog-label')).toHaveText(['Atlas', 'Atlas', 'Settings']);
  expect(await attrs(second, 'data-actor')).toEqual(['agent', 'agent', 'user']);
  expect(await attrs(second, 'data-type')).toEqual(['dapp', 'dapp', 'settings']);
  expectInks(await logInks(second.nth(1), '--dapp-connected'));
  // The visit opens to its call, which says it was answered on the Agent's tab.
  await second.nth(0).locator('button').click();
  await expect(second.nth(0).locator('[data-test="dlog-entry"]')).toHaveText(['files_write a.txt · you approved (Agent tab)']);
  await second.nth(0).locator('button').click();

  // A search or a filter: each session with a matching line is open with those
  // lines only, and the sessions with none are not shown.
  const search = page.locator('[data-test="log-search"]');
  await search.pressSequentially('atlas');
  await expect(sessions).toHaveCount(2);
  await expect.poll(() => attrs(past, 'aria-expanded')).toEqual(['true', 'true']);
  await expect(box.locator('[data-test="dlog-new-session"]')).toHaveCount(0);
  await expect(rows.locator('.dlog-what')).toHaveText([
    'Settings: Paused Atlas (removed)',
    '▸ Atlas (removed): 1 call, 22:10 to 22:11',
    'Atlas (removed): Gave up files:read',
  ]);
  await search.fill('gave up');
  await expect(sessions).toHaveCount(1);
  await expect.poll(() => past.allTextContents()).toEqual([`▾ ${lineB}`]);
  await expect(rows).toHaveCount(1);
  // The search reads the actor's word: the two idle locks are the browser's.
  await search.fill('browser');
  await expect(rows.locator('.dlog-what')).toHaveText([
    'Session: Identity locked (idle)',
    'Session: Identity locked (15 min idle)',
  ]);
  await search.fill('browser 15 min');
  await expect(rows).toHaveCount(1);
  await search.fill('');
  const menu = page.locator('.dp-menu');
  const typeFilter = page.locator('[data-test="log-filter-type"]');
  const whoFilter = page.locator('[data-test="log-filter-who"]');
  const pick = async (filter, value) => {
    await filter.click();
    await menu.locator(`.dp-menu-i[data-value="${value}"]`).click();
    await expect(menu).toHaveCount(0);
  };
  await pick(typeFilter, 'session');
  await expect(sessions).toHaveCount(1);
  await expect(rows.locator('.dlog-what')).toHaveText([
    'Session: Identity locked (idle)',
    'Session: Identity unlocked',
    'Session: Identity locked (15 min idle)',
  ]);
  // Who works with Type: of the session lines, the browser's are the idle locks.
  await pick(whoFilter, 'browser');
  await expect(rows.locator('.dlog-what')).toHaveText([
    'Session: Identity locked (idle)',
    'Session: Identity locked (15 min idle)',
  ]);
  await pick(whoFilter, 'user');
  await expect(rows.locator('.dlog-what')).toHaveText(['Session: Identity unlocked']);
  await pick(whoFilter, '');
  // dApp: every row labelled with a dApp's name, in the two sessions that have one.
  await pick(typeFilter, 'dapp');
  await expect(sessions).toHaveCount(2);
  await expect(box.locator('[data-test="dlog-new-session"]')).toHaveCount(1);
  await expect.poll(() => past.allTextContents()).toEqual([`▾ ${lineB}`]);
  await expect(rows).toHaveCount(4);
  await expect(rows.locator('.dlog-what')).toHaveText([
    '▸ Atlas (removed): 1 call, 22:10 to 22:11',
    'Atlas (removed): Gave up files:read',
    'Files check (DEV): Added with files:own',
    /^▸ Files check \(DEV\): 1 call, \d\d:\d\d( to (now|\d\d:\d\d))?$/,
  ]);
  // Of those, the Agent was using Atlas and the user Files check.
  await pick(whoFilter, 'agent');
  await expect(sessions).toHaveCount(1);
  await expect(box.locator('[data-test="dlog-new-session"]')).toHaveCount(0);
  await expect(rows.locator('.dlog-actor')).toHaveText(['Agent', 'Agent']);
  await expect(rows.locator('.dlog-label')).toHaveText(['Atlas', 'Atlas']);
  await pick(whoFilter, 'user');
  await expect(sessions).toHaveCount(1);
  await expect(box.locator('[data-test="dlog-new-session"]')).toHaveCount(1);
  await expect(rows).toHaveCount(2);
  await expect(rows.locator('.dlog-actor')).toHaveText(['User', 'User']);
  await expect(rows.locator('.dlog-what')).toHaveText([
    'Files check (DEV): Added with files:own',
    /^▸ Files check \(DEV\): 1 call, \d\d:\d\d( to (now|\d\d:\d\d))?$/,
  ]);
  // Who alone: everything the Agent did, whatever its label.
  await pick(typeFilter, '');
  await pick(whoFilter, 'agent');
  await expect(rows.locator('.dlog-what')).toHaveText([
    '▸ Atlas (removed): 1 call, 22:10 to 22:11',
    'Atlas (removed): Gave up files:read',
  ]);
  await pick(whoFilter, '');
  await pick(typeFilter, 'files');
  await expect(sessions).toHaveCount(0);
  await expect(box).toHaveText('Nothing matches');
  // Cleared, the box is as it opened: the latest open, the rest a line each, at the bottom.
  await typeFilter.click();
  await menu.locator('.dp-menu-i[data-value=""]').click();
  await expect(sessions).toHaveCount(3);
  await expect.poll(() => attrs(past, 'aria-expanded')).toEqual(['false', 'false']);
  await expect(rows).toHaveCount(latestRows + 3);
  expect((await measure()).fromBottom).toBeLessThanOrEqual(1);
  await expect.poll(() => shownInBox(rows.last())).toBe(true);
});

test('a visit is one document: loading the dapp again ends one visit and starts another', async ({
  electronApp,
  window,
}) => {
  await allowRealHttp(electronApp);
  const url = `http://files.localhost:${port}/`;
  await addDapp(electronApp, window, url, [{ id: 'files:own' }]);
  const visits = window.locator('[data-test="dapps-log"] [data-test="dlog-row"][data-type="dapp"][data-kind="visit"]');
  await expect(visits).toHaveCount(1);
  await expect(visits).toContainText('to now');
  await navigate(window, url);
  await waitForGuest(electronApp, url);
  expect(
    await evalInGuest(
      window,
      url,
      'window.dapp.files.write({ name: "v.txt", data: "x", type: "text/plain" }).then((r) => r.name)'
    )
  ).toBe('v.txt');
  // The first visit has its end; the second holds the write. No empty visit in between.
  await expect(visits.nth(1)).toContainText('1 call');
  await expect(visits).toHaveCount(2);
  await expect(visits.nth(0)).not.toContainText('to now');
  await expect(visits.nth(0)).toContainText('0 calls');
  // Pausing the dapp ends its visit; resuming starts the next.
  const banner = window.locator('#dapps-banner');
  await banner.getByRole('button', { name: 'Pause' }).click();
  await expect(visits.nth(1)).not.toContainText('to now');
  // Paused shows on the list as a yellow dot, in place of the purple one.
  const dot = window.locator('[data-test="dapps-list-row"] [data-test="dapps-list-dot"]');
  await expect(dot).toHaveAttribute('data-colour', 'yellow');
  await expect(dot).toHaveAttribute('aria-label', 'Paused');
  await banner.getByRole('button', { name: 'Resume' }).click();
  await expect(visits).toHaveCount(3);
  await expect(visits.nth(2)).toContainText('to now');
  await expect(dot).toHaveAttribute('data-colour', 'purple');
});
