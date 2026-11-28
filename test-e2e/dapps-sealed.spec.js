// "Sealed: unlock first" (SPEC.md §6.11, §10.1, §10.2, §10.7) under the
// harness: until the first unlock of a session an added dapp is not
// connected and no dApps surface opens. The dApp indicator is grey with a
// dot, the pane, freedom://dapps, freedom://files and freedom://dapps/log
// show the unlock screen alone, and every call beyond the public tier, on
// window.dapp and on window.swarm, waits on the unlock prompt drawn over the
// pane's unlock screen; dismissing it is `4100 locked`. A site without a
// record still gets its consent sheet, over that screen. The session log
// (§6.12, §10.2, §10.9) is the second half of this file. The vault's state is
// set from the main process (identity-keys `_setForTests`), so the unlock is
// the state changing, as an unlock from any other source settles a waiting
// prompt.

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

test('sealed: grey indicator with a dot, the unlock screen alone, the unlock first on window.dapp and window.swarm', async ({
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
  await expect(indicator).toContainText('dApp');
  await expect(indicator).toHaveAttribute('aria-label', `dApp ${key}: connected`);
  // The pane's list marks it connected in an open tab.
  const row = window.locator(`[data-test="dapps-list-row"][data-key="${key}"]`);
  await expect(row).toHaveAttribute('data-connected', 'true');

  await setVault(electronApp, SEALED);
  await expect(indicator).toHaveAttribute('data-state', 'grey');
  await expect(indicator).toHaveAttribute('data-waiting', 'true');
  await expect(indicator).toHaveAttribute('aria-label', /unlock your identity/);
  // §10.7: the pane is its unlock screen and nothing else: no banner, list, figure or control.
  const screen = window.locator('[data-test="dapps-unlock-screen"]');
  await expect(screen).toBeVisible();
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
  const unlock = window.locator('#sidebar-vault-unlock');
  await expect(unlock).toBeVisible({ timeout: 10000 });
  await expect(window.locator('.sidebar-tab[data-tab="dapps"]')).toHaveClass(/active/);
  await expect(window.locator('#sidebar-dapp-sheet')).toBeHidden();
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
  await window.locator('#vault-unlock-cancel').click();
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

test('the pane: five collapsible sections, kept across reloads; the dev tag on its header', async ({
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
  await expect(window.locator('[data-test="dapps-list"]')).toHaveText('No dapps added yet');
  await expect(window.locator('[data-test="dapps-pool-cap"]')).toBeHidden();
  await header('settings').click();
  await expect(window.locator('[data-test="dapps-pool-cap"]')).toBeVisible();
  await header('summary').click();
  await expect(window.locator('#dapps-summary-grid')).toBeHidden();
  await window.reload();
  await window.waitForLoadState('domcontentloaded');
  await openPane();
  await expect(header('settings')).toHaveAttribute('aria-expanded', 'true');
  await expect(header('summary')).toHaveAttribute('aria-expanded', 'false');
  await expect(window.locator('[data-test="sidebar-tab-dapps"]')).toHaveText('dApps');
});

test('the session log: visits, changes and the Agent switch in the pane, on the details page and on its own page', async ({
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

  // The pane: the New session line, then one row per entry or group, each
  // naming its type in a word; the visit expands to its entries.
  const log = window.locator('[data-test="dapps-log"]');
  await expect(log.locator('[data-test="dlog-new-session"]')).toContainText('New session');
  await expect(window.locator('[data-test="dapps-log-earlier"]')).toBeHidden();
  const added = log.locator('[data-test="dlog-row"][data-type="change"]').first();
  await expect(added).toContainText('Change');
  await expect(added).toContainText('Added, with files:own');
  await expect(added).toContainText('by you');
  const visit = log.locator('[data-test="dlog-row"][data-type="visit"]');
  await expect(visit).toHaveCount(1);
  await expect(visit).toContainText('Dapp');
  await expect(visit).toContainText('3 actions');
  await visit.locator('button').click();
  const entries = visit.locator('[data-test="dlog-entry"]');
  await expect(entries).toHaveCount(2);
  await expect(entries.nth(0)).toContainText('files_write');
  await expect(entries.nth(0)).toContainText('log-a.txt');
  await expect(entries.nth(0)).toContainText('×2');
  await expect(entries.nth(0)).toContainText('by its grant');
  await expect(entries.nth(1)).toContainText('log-b.txt');

  // Changes and Freedom Agent's switch are rows of their own type.
  await window.locator('[data-test="dapps-header-settings"]').click();
  await window.locator('#dapps-toggle-agent-read').check();
  await expect(log.locator('[data-test="dlog-row"][data-type="agent"]')).toContainText(
    'Shared read turned on'
  );
  // The expanded visit stays expanded across the refresh.
  await expect(entries).toHaveCount(2);
  await window.screenshot({ path: testInfo.outputPath('pane-session-log.png') });

  // The details page: the same entries, newest first and grouped by visit,
  // with a filter by provider; Clear empties this list only.
  await navigate(window, `freedom://dapps/${encodeURIComponent(key)}`);
  const page = await pageFor(electronApp, '/pages/dapps.html');
  const visits = page.locator('[data-test="dapp-visit"]');
  await expect(visits).toHaveCount(1);
  await expect(visits.locator('[data-test="dlog-entry"]')).toHaveCount(2);
  await expect(visits.locator('[data-test="dlog-entry"]').nth(0)).toContainText('log-b.txt');
  await expect(page.locator('[data-test="dapp-activity-provider"] option')).toHaveText(['All', 'files']);
  await page.locator('[data-test="dapp-activity"]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('details-activity.png') });
  await page.locator('[data-test="dapp-activity-clear"]').click();
  await expect(visits.locator('[data-test="dlog-entry"]')).toHaveCount(0);

  // Its own page: every session, the same rows; the cleared entries are still here.
  await page.evaluate(() => {
    location.hash = 'log';
  });
  const logPage = page.locator('[data-test="dapps-log-page"]');
  await expect(logPage).toBeVisible();
  await expect(logPage.locator('[data-test="dlog-session"]')).toHaveCount(1);
  await expect(logPage.locator('[data-test="dlog-row"][data-type="visit"]')).toContainText('3 actions');
  await expect(logPage).toContainText('Activity list cleared on its details page');
  await logPage.locator('[data-test="dlog-row"][data-type="visit"] button').click();
  await page.screenshot({ path: testInfo.outputPath('log-page.png'), fullPage: true });
  // Filters by type and by dapp.
  await page.locator('[data-test="log-filter-type"]').selectOption('agent');
  await expect(logPage.locator('[data-test="dlog-row"]')).toHaveCount(1);
  await page.locator('[data-test="log-filter-type"]').selectOption('');
  await page.locator('[data-test="log-filter-dapp"]').selectOption(key);
  await expect(logPage.locator('[data-test="dlog-row"][data-type="agent"]')).toHaveCount(0);
  await page.locator('[data-test="log-filter-dapp"]').selectOption('');

  // Removing the dapp leaves its rows, under the name and key recorded at the time.
  await electronApp.evaluate((_e, k) => {
    const req = process.mainModule.require;
    req(req('path').join(process.cwd(), 'src/main/dapps/core.js')).removeDapp(k);
  }, key);
  await expect(logPage.locator('[data-test="dlog-row"][data-type="visit"]')).toContainText('removed');
  await expect(logPage).toContainText('its shared files were kept');

  // Clear deletes the whole store after a confirm and leaves a "log cleared" entry.
  page.once('dialog', (d) => d.accept());
  await page.locator('[data-test="log-clear"]').click();
  await expect(logPage.locator('[data-test="dlog-row"]')).toHaveCount(1);
  await expect(logPage.locator('[data-test="dlog-row"]')).toContainText('Log cleared');
});

test('a visit is one document: loading the dapp again ends one visit and starts another', async ({
  electronApp,
  window,
}) => {
  await allowRealHttp(electronApp);
  const url = `http://files.localhost:${port}/`;
  await addDapp(electronApp, window, url, [{ id: 'files:own' }]);
  const visits = window.locator('[data-test="dapps-log"] [data-test="dlog-row"][data-type="visit"]');
  await expect(visits).toHaveCount(1);
  await expect(visits).toContainText('open');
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
  await expect(visits.nth(1)).toContainText('1 action');
  await expect(visits).toHaveCount(2);
  await expect(visits.nth(0)).not.toContainText('open');
  await expect(visits.nth(0)).toContainText('0 actions');
  // Pausing the dapp ends its visit; resuming starts the next.
  await window.locator('#dapps-banner-actions button', { hasText: 'Pause' }).click();
  await expect(visits.nth(1)).not.toContainText('open');
  await window.locator('#dapps-banner-actions button', { hasText: 'Resume' }).click();
  await expect(visits).toHaveCount(3);
  await expect(visits.nth(2)).toContainText('open');
});
