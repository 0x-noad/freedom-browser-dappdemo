// The fixture pages' "manual checks" that the harness can make for the core
// and Files fixtures (test-dapps/core, test-dapps/files): the indicator's
// states, the shipped Swarm connect prompt before and after Add, the
// developer setting going off, the sheet's header and scope line, the
// launcher tile, the details page's usage and capability rows, the shared
// file's author in freedom://files with the sort control, and the remove
// confirm's bytes, export and shared-files question.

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
  await expect(indicator).toBeVisible();
  await expect(indicator).toHaveAttribute('data-state', 'grey');
  await expect(indicator).toHaveAttribute('data-waiting', 'false');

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

  // The sheet waits: the indicator shows its dot. Add: blue.
  await evalInGuest(
    window,
    url,
    'window.__g = window.dapp.requestCapabilities({ capabilities: [{ id: "files:private" }] }).then(() => "ok", (e) => e.code); "sent"'
  );
  await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 10000 });
  await expect(indicator).toHaveAttribute('data-waiting', 'true');
  await window.locator('#dapp-sheet-approve').click();
  await expect.poll(() => evalInGuest(window, url, 'window.__g')).toBe('ok');
  await expect(indicator).toHaveAttribute('data-state', 'blue');
  await expect(indicator).toHaveAttribute('data-waiting', 'false');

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

test('files: sheet header and scope line, launcher tile, details usage and rows, explorer author and sort, remove confirm', async ({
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
  // Three Files rows, the read-shared disclosure verbatim, the scope line, no always-allow.
  const rows = window.locator('#dapp-sheet-rows .dapps-sheet-row');
  await expect(rows).toHaveCount(3);
  await expect(
    window.locator('.dapps-sheet-row[data-id="files:read-shared"] .dapps-sheet-row-disclosure')
  ).toHaveText(cap('files:read-shared').mandatoryDisclosure);
  await expect(
    window.locator('.dapps-sheet-row[data-id="files:read-shared"] .dapps-sheet-row-scope')
  ).toContainText('image/*, application/json');
  for (const id of ['files:private', 'files:write-shared']) {
    await expect(window.locator(`.dapps-sheet-row[data-id="${id}"]`)).toContainText(
      cap(id).consentString
    );
  }
  // providers/files.md §9.1: a scoped read row says its scope in plain words.
  await expect(window.locator('.dapps-sheet-row[data-id="files:read-shared"]')).toContainText(
    'Read images and JSON files in your shared folder'
  );
  expect(await window.locator('#dapp-sheet-rows input[data-role="always-allow"]').count()).toBe(0);
  await window.locator('#dapp-sheet-approve').click();
  await expect(sheet).toBeHidden();

  // A private file and a shared one, so the pages have figures to show.
  await evalInGuest(
    window,
    url,
    'window.__w = Promise.all([window.dapp.files.write({ root: "private", name: "p.txt", data: "x".repeat(3000), type: "text/plain" }), window.dapp.files.write({ root: "shared", name: "shared-check.json", data: "{\\"a\\":1}", type: "application/json" })]).then(() => "ok", (e) => e.code); "sent"'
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
  // exactly two headers, Info and Settings.
  await expect(dappsPage.locator('#d-description')).toHaveText(
    'Conformance fixture for the Files provider: exercises every files_* method.'
  );
  await expect(dappsPage.locator('#d-description')).toHaveClass(/author-text/);
  await expect(dappsPage.locator('#d-name')).toHaveClass(/author-text/);
  await expect(dappsPage.locator('#details h2.section-title')).toHaveText(['Info', 'Settings']);
  await expect(dappsPage.locator('#d-facts')).toContainText('Version1.0.0');
  await expect(dappsPage.locator('[data-test="dapp-enabled"]')).toBeChecked();
  // Private usage of 512 MB, shared usage of the allowance.
  await expect(dappsPage.locator('#d-data')).toContainText('2.9 KB of 512 MB · 1 files');
  await expect(dappsPage.locator('#d-data')).toContainText('7 B of 1.0 GB allowance · 1 files');
  // Three capability rows, each with its enabled toggle and Revoke.
  for (const id of ['files:private', 'files:read-shared', 'files:write-shared']) {
    const row = dappsPage.locator(`[data-test="cap-row-${id}"]`);
    await expect(row).toBeVisible();
    await expect(row.locator('input[type="checkbox"]')).toBeChecked();
    await expect(row.locator('button', { hasText: 'Revoke' })).toBeVisible();
  }
  // providers/files.md §8.8, §9.2: the allowance as presets under Settings →
  // Storage, never above the cap; choosing 2 GB shows in the Info figures.
  const allowance = dappsPage.locator('#d-allowance');
  await expect(allowance).toBeVisible();
  expect(await allowance.locator('option').evaluateAll((o) => o.map((x) => x.textContent))).toEqual(
    ['1.0 GB', '2.0 GB', '4.0 GB', '8.0 GB']
  );
  await expect(allowance).toHaveValue(String(1024 ** 3));
  await allowance.selectOption(String(2 * 1024 ** 3));
  await expect(dappsPage.locator('#d-data')).toContainText('7 B of 2.0 GB allowance · 1 files');
  // The pool cap is set in the Dapps pane's summary (SPEC §10.2); lowering it
  // to 4 GB hides the 8 GB allowance preset.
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
  // The remove confirm (§8.4): bytes, export, the shared-files question with keep.
  await dappsPage.locator('#d-remove').click();
  await expect(dappsPage.locator('#rc-title')).toHaveText('Remove Files check?');
  await expect(dappsPage.locator('#rc-body')).toContainText(
    `${key} holds 2.9 KB in its private folder (1 files) and authored 1 shared files (7 B)`
  );
  await expect(dappsPage.locator('#rc-export')).toBeVisible();
  await expect(dappsPage.locator('#rc-shared')).toBeVisible();
  await expect(dappsPage.locator('#rc-shared')).not.toBeChecked();
  await expect(dappsPage.locator('#rc-shared-label')).toContainText(
    'Also remove its 1 shared files (7 B)'
  );
  await dappsPage.locator('#rc-cancel').click();
  await expect(dappsPage.locator('#remove-confirm')).toBeHidden();

  // freedom://files: the shared file under this dapp's key, sortable.
  await navigate(window, 'freedom://files');
  const filesPage = await pageFor(electronApp, '/pages/files.html');
  await filesPage.locator('#realm').selectOption('dev');
  const sharedRow = filesPage.locator('[data-test="files-shared"] tbody tr', {
    hasText: 'shared-check.json',
  });
  await expect(sharedRow).toHaveCount(1);
  await expect(sharedRow.locator('td').nth(2)).toHaveText(key);
  // providers/files.md §9.3: the cap and the allowance are shown here and set elsewhere.
  await expect(filesPage.locator('[data-test="files-pool-cap"]')).toContainText(
    '4.0 GB cap · 7 B used · set in the Dapps pane'
  );
  await expect(filesPage.locator('#allowances')).toContainText('Set on the details page');
  expect(await filesPage.locator('#allowances input').count()).toBe(0);
  const options = await filesPage.locator('#sort option').evaluateAll((o) => o.map((x) => x.value));
  expect(options).toEqual(expect.arrayContaining(['author', 'date', 'location']));
  for (const by of ['author', 'date', 'location', 'name']) {
    await filesPage.locator('#sort').selectOption(by);
    await expect(sharedRow).toHaveCount(1);
  }
  await filesPage.locator('[data-test="files-author"]').selectOption(key);
  await expect(sharedRow).toHaveCount(1);
});
