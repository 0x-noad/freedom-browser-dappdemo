// The fixture pages' "manual checks" that the harness can make for the core
// and Files fixtures (test-dapps/core, test-dapps/files): the indicator's
// states, the shipped Swarm connect prompt before and after Add, the
// developer setting going off, the sheet's header, the launcher tile, the
// details page's sections, usage and capability rows, freedom://files (marks,
// filters, sort, the mark change), and the remove confirm's bytes, export and
// shared-files question.

const fs = require('fs');
const path = require('path');
const { test, expect } = require('./fixtures');
const { start } = require('../test-dapps/serve');
const { allowRealHttp, navigate, waitForGuest, evalInGuest, pageFor } = require('./dapps-helpers');

test.use({ seedSettings: { dappsDeveloperRealm: true } });

const registry = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'src/main/dapps/registry.json'), 'utf8')
);
const cap = (id) => registry.capabilities.find((c) => c.id === id);

let server;
let port;
test.beforeAll(async () => {
  ({ server, port } = await start(0));
});
test.afterAll(async () => {
  await new Promise((r) => server.close(r));
});

test('core: indicator states, shipped connect prompt before Add and 4100 after, developer setting off', async ({
  electronApp,
  window,
}) => {
  await allowRealHttp(electronApp);
  const url = `http://core.localhost:${port}/`;
  await navigate(window, url);
  await waitForGuest(electronApp, url);
  const indicator = window.locator('#dapp-indicator');
  // SPEC §10.1: the label takes the colour of the tab's state, and its
  // accessible name is the state's label. Not added: yellow.
  await expect(indicator).toBeVisible();
  await expect(indicator).toHaveAttribute('data-colour', 'yellow');
  await expect(indicator).toHaveAttribute('data-state', 'not-connected');
  await expect(indicator).toHaveAttribute('aria-label', 'Not connected');
  // The colours are the specification's fixed values (the button's colour eases in).
  const inkOf = () => indicator.evaluate((n) => getComputedStyle(n).color);
  await expect.poll(inkOf).toBe('rgb(234, 179, 8)');
  // The label opens the pane. Its banner takes the same colour and shows the
  // state's exact label, its helper line and its one action; the dApp's three
  // buttons are there and disabled until it is added (§10.2).
  await indicator.click();
  const banner = window.locator('#dapps-banner');
  await expect(banner).toBeVisible();
  await expect(banner).toHaveAttribute('data-colour', 'yellow');
  await expect(window.locator('#dapps-banner-state')).toHaveText('Not connected');
  await expect(window.locator('#dapps-banner-help')).toHaveText('Add this dApp to connect it.');
  await expect(banner.getByRole('button', { name: 'Add' })).toBeVisible();
  await expect(window.locator('#dapps-banner-key')).toHaveText(`dev:core:${port}`);
  await expect(banner.locator('[data-test="dapps-banner-dev"]')).toHaveText('DEV');
  for (const name of ['Details', 'Pause', 'Files'])
    await expect(banner.getByRole('button', { name })).toBeDisabled();

  // Before Add this is a site without a record: swarm_requestAccess shows the
  // shipped connect prompt (providers/swarm.md §3), which only the user settles.
  await evalInGuest(
    window,
    url,
    'window.__a = undefined; window.swarm.requestAccess().then((r) => { window.__a = "connected"; }, (e) => { window.__a = "rejected " + e.code + " " + (e.data && e.data.reason || ""); }); "sent"'
  );
  await expect(window.locator('#sidebar-swarm-connect')).toBeVisible({ timeout: 10000 });
  await expect(window.locator('#sidebar-dapp-sheet')).toBeHidden();
  await window.locator('#swarm-connect-reject').click();
  await expect.poll(() => evalInGuest(window, url, 'window.__a')).toMatch(/^rejected 4001/);

  // The sheet waits: orange, Action required. Add: purple, Connected.
  await evalInGuest(
    window,
    url,
    'window.__g = window.dapp.requestCapabilities({ capabilities: [{ id: "files:own" }] }).then(() => "ok", (e) => e.code); "sent"'
  );
  await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 10000 });
  await expect(indicator).toHaveAttribute('data-colour', 'orange');
  await expect(indicator).toHaveAttribute('aria-label', 'Action required');
  await expect.poll(inkOf).toBe('rgb(249, 115, 22)');
  // The waiting dot is gone: the colour says it.
  await expect(indicator.locator('.dapp-indicator-waiting')).toHaveCount(0);
  // Back leaves the request waiting: the banner says so, and Show brings the sheet back.
  await window.locator('#dapp-sheet-back').click();
  await expect(window.locator('#sidebar-dapp-sheet')).toBeHidden();
  await expect(banner).toHaveAttribute('data-colour', 'orange');
  await expect(window.locator('#dapps-banner-state')).toHaveText('Action required');
  await expect(window.locator('#dapps-banner-help')).toHaveText('Answer this dApp’s request.');
  await banner.getByRole('button', { name: 'Show' }).click();
  await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible();
  await window.locator('#dapp-sheet-approve').click();
  await expect.poll(() => evalInGuest(window, url, 'window.__g')).toBe('ok');
  await expect(banner).toHaveAttribute('data-colour', 'purple');
  await expect(window.locator('#dapps-banner-state')).toHaveText('Connected');
  await expect(window.locator('#dapps-banner-help')).toBeHidden();
  await expect(window.locator('#dapps-banner-go')).toBeHidden();
  await expect(window.locator('#dapps-banner-name')).toContainText('· 1.0.0');
  for (const name of ['Details', 'Pause', 'Files'])
    await expect(banner.getByRole('button', { name })).toBeEnabled();
  await expect(indicator).toHaveAttribute('data-state', 'connected');
  await expect(indicator).toHaveAttribute('data-colour', 'purple');
  await expect(indicator).toHaveAttribute('aria-label', 'Connected');
  await expect.poll(inkOf).toBe('rgb(139, 92, 246)');

  // Added, but the manifest declares no Swarm row: 4100 not_in_manifest, no
  // sheet and no connect prompt (providers/swarm.md §3, P33).
  await evalInGuest(
    window,
    url,
    'window.__a = undefined; window.swarm.requestAccess().then((r) => { window.__a = "connected"; }, (e) => { window.__a = "rejected " + e.code + " " + (e.data && e.data.reason || ""); }); "sent"'
  );
  await expect
    .poll(() => evalInGuest(window, url, 'window.__a'))
    .toBe('rejected 4100 not_in_manifest');
  await expect(window.locator('#sidebar-dapp-sheet')).toBeHidden();
  await expect(window.locator('#sidebar-swarm-connect')).toBeHidden();

  // The developer setting off: on reload the origin is an ordinary http page.
  await window.evaluate(async () => {
    const current = await window.electronAPI.getSettings();
    await window.electronAPI.saveSettings({ ...current, dappsDeveloperRealm: false });
  });
  await expect(window.locator('[data-test="dapps-toggle-dev"]')).not.toBeChecked();
  await navigate(window, url);
  await waitForGuest(electronApp, url);
  expect(await evalInGuest(window, url, 'typeof window.dapp')).toBe('undefined');
  await expect(indicator).toBeHidden();
});

test('files: sheet header, launcher tile, details sections, explorer marks and filters, remove confirm', async ({
  electronApp,
  window,
}) => {
  await allowRealHttp(electronApp);
  const url = `http://files.localhost:${port}/`;
  const key = `dev:files:${port}`;
  await navigate(window, url);
  await waitForGuest(electronApp, url);
  await evalInGuest(window, url, 'document.querySelector("#connect").click(); "clicked"');
  const sheet = window.locator('#sidebar-dapp-sheet');
  await expect(sheet).toBeVisible({ timeout: 10000 });
  // Header: the key, with the icon and name beneath it (SPEC §6.5).
  await expect(window.locator('#dapp-sheet-key')).toHaveText(key);
  await expect(window.locator('#dapp-sheet-name')).toHaveText('Files check');
  expect(
    await window
      .locator('#dapp-sheet-icon')
      .evaluate(
        (n) =>
          n.querySelector('img')?.getAttribute('src')?.length > 0 ||
          n.style.backgroundImage.length > 0
      )
  ).toBe(true);
  // Two Files rows, tagged, with their strings and disclosures verbatim, their
  // toggles on and nothing else to tick: no always-allow on a sheet.
  await expect(window.locator('#dapp-sheet-body .dapps-perm')).toHaveCount(2);
  for (const id of ['files:own', 'files:read']) {
    const row = window.locator(`.dapps-perm[data-id="${id}"]`);
    await expect(row.locator('.dapps-provider')).toHaveText('Files');
    await expect(row.locator('.dapps-perm-text')).toContainText(cap(id).consentString);
    await expect(row.locator('.dapps-note')).toHaveText(cap(id).mandatoryDisclosure);
    await expect(row.locator('input[data-role="grant"]')).toBeChecked();
  }
  expect(await window.locator('#dapp-sheet-body input').count()).toBe(2);
  await window.locator('#dapp-sheet-approve').click();
  await expect(sheet).toBeHidden();

  // A private file and a shared one, so the pages have figures to show.
  await evalInGuest(
    window,
    url,
    'window.__w = Promise.all([window.dapp.files.write({ name: "p.txt", data: "x".repeat(3000), type: "text/plain", visibility: "private" }), window.dapp.files.write({ name: "shared-check.json", data: "{\\"a\\":1}", type: "application/json" })]).then(() => "ok", (e) => e.code); "sent"'
  );
  await expect.poll(() => evalInGuest(window, url, 'window.__w')).toBe('ok');

  // freedom://dapps: the tile, then the details page.
  await navigate(window, 'freedom://dapps');
  const dappsPage = await pageFor(electronApp, '/pages/dapps.html');
  await expect(dappsPage.locator('[data-test="dapp-tile"] .key')).toHaveText(key);
  await dappsPage.locator('[data-test="dapp-tile"]').click();
  await expect(dappsPage.locator('#d-key')).toHaveText(key);
  await expect(dappsPage.locator('#d-name')).toHaveText('Files check');
  // SPEC §10.4: a title bar with the description as author text (N12), then
  // the sections: Dapp, one per provider; no wallet connection, no Wallet.
  await expect(dappsPage.locator('#d-description')).toHaveText(
    'Conformance fixture for the Files provider: exercises every files_* method.'
  );
  await expect(dappsPage.locator('#d-description')).toHaveClass(/author-text/);
  await expect(dappsPage.locator('#d-name')).toHaveClass(/author-text/);
  await expect(dappsPage.locator('#details h2.section-title:visible')).toHaveText([
    'dApp',
    'Files',
  ]);
  await expect(dappsPage.locator('#d-facts')).toContainText('Version1.0.0');
  await expect(dappsPage.locator('[data-test="dapp-enabled"]')).toBeChecked();
  // Usage of the allowance, split by mark with counts (providers/files.md §9.2).
  const section = dappsPage.locator('[data-test="dapp-section-files"]');
  await expect(section).toContainText('Used2.9 KB of 1.0 GB');
  await expect(section).toContainText('Shared7 B · 1 file');
  await expect(section).toContainText('Private2.9 KB · 1 file');
  // Two capability rows, each with its enabled toggle and Revoke.
  for (const id of ['files:own', 'files:read']) {
    const row = section.locator(`[data-test="cap-row-${id}"]`);
    await expect(row.locator('input[type="checkbox"]')).toBeChecked();
    await expect(row.locator('button', { hasText: 'Revoke' })).toBeVisible();
  }
  // providers/files.md §8.8: the allowance as presets, never above the cap.
  const allowance = dappsPage.locator('#d-allowance');
  await expect(allowance).toBeVisible();
  expect(await allowance.locator('option').evaluateAll((o) => o.map((x) => x.textContent))).toEqual(
    ['1.0 GB', '2.0 GB', '4.0 GB', '8.0 GB']
  );
  await expect(allowance).toHaveValue(String(1024 ** 3));
  await allowance.selectOption(String(2 * 1024 ** 3));
  await expect(section).toContainText('Used2.9 KB of 2.0 GB');
  // The pool cap is set in the dApps pane's Settings (SPEC §10.2); lowering it
  // to 4 GB hides the 8 GB allowance preset.
  const settingsHeader = window.locator('[data-test="dapps-header-settings"]');
  if ((await settingsHeader.getAttribute('aria-expanded')) !== 'true') await settingsHeader.click();
  const poolCap = window.locator('[data-test="dapps-pool-cap"]');
  await expect(poolCap).toHaveValue(String(8 * 1024 ** 3));
  expect(await poolCap.locator('option').evaluateAll((o) => o.map((x) => x.textContent))).toEqual([
    '4 GB',
    '8 GB',
    '16 GB',
    '32 GB',
  ]);
  await poolCap.selectOption(String(4 * 1024 ** 3));
  await expect(window.locator('#dapps-summary-grid')).toContainText('of 4 GB');
  await expect(dappsPage.locator('#d-allowance option')).toHaveText(['1.0 GB', '2.0 GB', '4.0 GB']);
  // Remove dApp (§8.4) is asked in the pane: the dApp named, what is deleted
  // under each provider with its figures, the shared files kept by default.
  // The export has its own button on the page.
  await expect(dappsPage.locator('#d-export')).toBeVisible();
  await dappsPage.locator('#d-remove').click();
  await expect(sheet).toBeVisible({ timeout: 10000 });
  await expect(window.locator('#dapp-sheet-title')).toHaveText('Remove dApp');
  await expect(window.locator('#dapp-sheet-name')).toHaveText('Files check');
  await expect(window.locator('#dapp-sheet-key')).toHaveText(key);
  await expect(window.locator('[data-test="dapp-remove-table"] .dapps-kv-row')).toHaveText([
    'ActionDelete dApp & data',
    'Safe0 keys0 B',
    'Files1 private file2.9 KB',
    'Files1 shared file7 B',
  ]);
  for (const id of ['safe', 'private']) {
    await expect(window.locator(`[data-test="dapp-remove-${id}"]`)).toBeChecked();
    await expect(window.locator(`[data-test="dapp-remove-${id}"]`)).toBeDisabled();
  }
  await expect(window.locator('[data-test="dapp-remove-shared"]')).not.toBeChecked();
  await expect(window.locator('[data-test="dapp-remove-shared"]')).toBeEnabled();
  // It seeds no repository: no Radicle row.
  await expect(window.locator('[data-test="dapp-remove-seeds"]')).toHaveCount(0);
  await window.locator('#dapp-sheet-reject').click();
  await expect(sheet).toBeHidden();
  await expect(dappsPage.locator('#d-key')).toHaveText(key);

  // The Files section's link opens the explorer filtered to this dapp.
  await section.locator('a', { hasText: 'Open in freedom://files' }).click();
  const filesPage = await pageFor(electronApp, '/pages/files.html');
  await expect(filesPage.locator('[data-test="files-author"]')).toHaveValue(key);
  const rows = filesPage.locator('[data-test="files-dev-list"] tbody tr');
  const sharedRow = rows.filter({ hasText: 'shared-check.json' });
  const privateRow = rows.filter({ hasText: 'p.txt' });
  await expect(rows).toHaveCount(2);
  await expect(sharedRow.locator('td').nth(2)).toHaveText(key);
  await expect(sharedRow.locator('td').nth(3)).toHaveText('shared');
  await expect(privateRow.locator('td').nth(3)).toHaveText('private');
  // providers/files.md §9.3: the cap and the allowance are shown here and set elsewhere.
  await expect(filesPage.locator('[data-test="files-pool-cap"]')).toContainText(
    '4.0 GB cap · 0 B used · set in the dApps pane'
  );
  await expect(filesPage.locator('#allowances')).toContainText('Set on the details page');
  expect(await filesPage.locator('#allowances input').count()).toBe(0);
  const options = await filesPage.locator('#sort option').evaluateAll((o) => o.map((x) => x.value));
  expect(options).toEqual(expect.arrayContaining(['author', 'date', 'visibility', 'location']));
  for (const by of options) {
    await filesPage.locator('#sort').selectOption(by);
    await expect(rows).toHaveCount(2);
  }
  // The mark filter, and the mark change per file: the dapp sees it happen.
  await filesPage.locator('[data-test="files-mark"]').selectOption('private');
  await expect(rows).toHaveCount(1);
  await filesPage.locator('[data-test="files-mark"]').selectOption('');
  await evalInGuest(
    window,
    url,
    'window.__ev = undefined; window.dapp.files.subscribe({ author: "self" }).then(() => { window.dapp.on("files:changed", (e) => { window.__ev = e.kind + " " + e.name + " " + e.visibility; }); }); "sent"'
  );
  await window.waitForTimeout(300);
  await sharedRow.locator('[data-test="files-mark-change"]').click();
  await expect(sharedRow.locator('td').nth(3)).toHaveText('private');
  await expect
    .poll(() => evalInGuest(window, url, 'window.__ev'))
    .toBe('visibility shared-check.json private');
  await sharedRow.locator('[data-test="files-mark-change"]').click();
  await expect(sharedRow.locator('td').nth(3)).toHaveText('shared');
  // The inspector names the mark.
  await privateRow.locator('button.link-btn').click();
  await expect(filesPage.locator('[data-test="files-inspector"]')).toContainText('Visibilityprivate');
  // Delete, per row.
  await filesPage.evaluate(() => {
    window.confirm = () => true;
  });
  await privateRow.locator('button', { hasText: 'Delete' }).click();
  await expect(rows).toHaveCount(1);
});
