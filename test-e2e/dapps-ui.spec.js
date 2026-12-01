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
  // The label takes the slot beside the star, as far from it as the address
  // bar's other trailing icons are from each other (6 px); it moves one slot
  // left for another icon that shows, and the input's text stops short of it.
  const edges = () =>
    window.evaluate(() => {
      const box = (id) => {
        const r = document.getElementById(id).getBoundingClientRect();
        return { left: Math.round(r.left), right: Math.round(r.right) };
      };
      const input = document.getElementById('address-input');
      return {
        label: box('dapp-indicator'),
        star: box('add-bookmark-btn'),
        permission: box('permission-indicator'),
        textEnd: Math.round(
          input.getBoundingClientRect().right - parseFloat(getComputedStyle(input).paddingRight)
        ),
      };
    });
  await expect(window.locator('#add-bookmark-btn')).toBeVisible();
  let at = await edges();
  expect(at.star.left - at.label.right).toBe(6);
  expect(at.textEnd).toBeLessThan(at.label.left);
  expect(at.label.left - at.textEnd).toBeLessThanOrEqual(12);
  const showPermission = (on) =>
    window.evaluate((show) => {
      document.getElementById('permission-indicator').classList.toggle('hidden', !show);
    }, on);
  await showPermission(true);
  at = await edges();
  expect(at.star.left - at.permission.right).toBe(6);
  expect(at.permission.left - at.label.right).toBe(6);
  expect(at.textEnd).toBeLessThan(at.label.left);
  await showPermission(false);
  expect((await edges()).star.left - (await edges()).label.right).toBe(6);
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

  // freedom://dapps (R2-15A): the count, the search and the tools; the tile:
  // the icon with its state dot, then name, key and version, with the DEV tag.
  await navigate(window, 'freedom://dapps');
  const dappsPage = await pageFor(electronApp, '/pages/dapps.html');
  await expect(dappsPage.locator('[data-test="dapps-count"]')).toHaveText('1 dApp');
  await expect(dappsPage.locator('[data-test="dapps-open-log"]')).toHaveText('Log');
  await expect(dappsPage.locator('[data-test="dapps-open-files"]')).toHaveText('Files');
  const tile = dappsPage.locator('[data-test="dapp-tile"]');
  await expect(tile.locator('.dp-tile-name')).toHaveText('Files check');
  await expect(tile.locator('.dp-tile-key')).toHaveText(key);
  await expect(tile.locator('.dp-tile-meta')).toHaveText('v1.0.0DEV');
  await expect(tile.locator('.dapps-dev-tag')).toHaveText('DEV');
  // No Development heading, no badge and no provider icons: the state is the dot.
  await expect(dappsPage.locator('#launcher h2')).toHaveCount(0);
  await expect(tile.locator('.dp-dot')).toHaveAttribute('data-colour', 'purple');
  await expect(tile.locator('.dp-dot')).toHaveAttribute('aria-label', 'Connected');
  expect(await tile.locator('.dp-icon').evaluate((n) => n.getBoundingClientRect().width)).toBe(80);
  // `auto-fill, minmax(260px, 1fr)` with a 12 px gap: four across at 1280 px.
  const grid = await dappsPage.locator('[data-test="dapps-tiles"]').evaluate((n) => ({
    tracks: getComputedStyle(n).gridTemplateColumns.split(' ').map(parseFloat),
    width: n.clientWidth,
  }));
  expect(grid.tracks.length).toBe(Math.floor((grid.width + 12) / 272));
  expect(Math.min(...grid.tracks)).toBeGreaterThanOrEqual(260);
  const search = dappsPage.locator('[data-test="dapps-search"]');
  await expect(search).toHaveAttribute('placeholder', 'Search dApps…');
  await search.fill('nothing like it');
  await expect(tile).toHaveCount(0);
  await expect(dappsPage.locator('#launcher-empty')).toHaveText('No dApp matches');
  await search.fill(`files:${port}`);
  await expect(tile).toHaveCount(1);
  await search.fill('');
  await tile.click();

  // The details page (R2-16D): one screen, with no title band. The About
  // tile, always first, names the dApp: the icon with its state dot, the name
  // (whole in its title) with its tags, the key with a copy button, then
  // Pause and Launch side by side at equal width.
  await expect(dappsPage.locator('#d-key')).toHaveText(key);
  await expect(dappsPage.locator('#d-name')).toHaveText('Files check');
  await expect(dappsPage.locator('#d-name')).toHaveAttribute('title', 'Files check');
  await expect(dappsPage.locator('[data-test="dapp-title-bar"]')).toHaveCount(0);
  await expect(dappsPage.locator('.dp-band')).toHaveCount(0);
  const head = dappsPage.locator(
    '[data-test="dapp-tiles"] > :first-child[data-test="dapp-section-about"] [data-test="dapp-about-head"]'
  );
  await expect(head.locator('.dp-dot')).toHaveAttribute('aria-label', 'Connected');
  await expect(head.locator('[data-test="dapp-signed"]')).toHaveText('unsigned');
  await expect(head.locator('.dapps-dev-tag')).toHaveText('DEV');
  await expect(head.locator('#d-key')).toHaveCSS('font-family', /mono/i);
  await expect(head.locator('[data-test="dp-copy"]')).toHaveAttribute('aria-label', 'Copy the key');
  await expect(head.locator('button.dp-btn')).toHaveText(['Pause', 'Launch']);
  const actWidths = await head
    .locator('button.dp-btn')
    .evaluateAll((bs) => bs.map((b) => Math.round(b.getBoundingClientRect().width)));
  expect(actWidths[0]).toBe(actWidths[1]);
  // The icon is a square, as tall as the four rows beside it together.
  await expect
    .poll(() =>
      head.evaluate((h) => {
        const icon = h.querySelector('#d-icon .dp-icon').getBoundingClientRect();
        const rows = h.querySelector('.dp-about-id').getBoundingClientRect();
        return [Math.round(icon.width) === Math.round(icon.height), Math.abs(icon.height - rows.height) <= 1];
      })
    )
    .toEqual([true, true]);
  // The head comes before the About lines, and the way back stays at the top of the page.
  expect(
    await dappsPage
      .locator('[data-test="dapp-section-about"]')
      .evaluate(
        (box) =>
          box.querySelector('[data-test="dapp-about-head"]').getBoundingClientRect().bottom <=
          box.querySelector('[data-test="dapp-description"]').getBoundingClientRect().top
      )
  ).toBe(true);
  await expect(dappsPage.locator('#back-link')).toHaveText('← All dApps');
  expect(
    await dappsPage.evaluate(
      () =>
        document.getElementById('back-link').getBoundingClientRect().bottom <=
        document.getElementById('d-tiles').getBoundingClientRect().top
    )
  ).toBe(true);
  // Left: a tile per thing the dApp holds, each headed by a tag: About, then
  // Files; no wallet connection, no Wallet tile.
  await expect(dappsPage.locator('[data-test="dapp-tiles"] .dp-card-h .dp-ptag')).toHaveText([
    'About',
    'Files',
  ]);
  const about = dappsPage.locator('[data-test="dapp-section-about"]');
  // §4.2, §11 N12: the description, as the author's words.
  await expect(about.locator('[data-test="dapp-description"]')).toHaveText(
    'Conformance fixture for the Files provider: exercises every files_* method.'
  );
  await expect(about.locator('[data-test="dapp-description"]')).toHaveAttribute(
    'title',
    "The dApp's own words"
  );
  // The tags sit on their own line under the key: the version first, then unsigned, then DEV.
  await expect(head.locator('#d-tags > *')).toHaveText(['v1.0.0', 'unsigned', 'DEV']);
  await expect(about.locator('[data-test="dapp-version"]')).toHaveText('v1.0.0');
  expect(
    await head.evaluate(
      (h) => h.querySelector('#d-key').getBoundingClientRect().bottom <= h.querySelector('#d-tags').getBoundingClientRect().top
    )
  ).toBe(true);
  // A dev origin has no root reference and no signing key: neither row is drawn.
  await expect(about.locator('[data-test="dapp-build"]')).toHaveCount(0);
  await expect(about.locator('[data-test="dapp-signed-by"]')).toHaveCount(0);
  await expect(about).toContainText('Source');
  // Right: Permissions, Activity log and Settings, under small headers.
  await expect(dappsPage.locator('#details .dp-right .dp-sh > span')).toHaveText([
    'Permissions',
    'Activity log',
    'Settings',
  ]);
  // Usage of the allowance, with the count (providers/files.md §9.2); no split
  // by mark and no Allowance row: the allowance figure is its own control.
  const section = dappsPage.locator('[data-test="dapp-section-files"]');
  await expect(section.locator('[data-test="files-usage"]')).toHaveText('2.9 KB of 1 GB');
  await expect(section.locator('[data-test="files-counts"]')).toHaveText('2 files');
  await expect(section.locator('[data-test="files-split"]')).toHaveCount(0);
  await expect(section.locator('[data-test="dapp-storage-row"]')).toHaveCount(0);
  await expect(section).not.toContainText('shared');
  // 2.9 KB of 1 GB is 0.0003%: the bar still draws a sliver, in the accent.
  const fill = section.locator('[data-test="files-meter"] i');
  const fillWidth = () => fill.evaluate((n) => n.getBoundingClientRect().width);
  expect(await fillWidth()).toBeGreaterThanOrEqual(3);
  expect(await fillWidth()).toBeLessThan(6);
  const accent = await dappsPage.evaluate(() => {
    const probe = document.body.appendChild(document.createElement('i'));
    probe.style.background = 'var(--accent)';
    const colour = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return colour;
  });
  await expect(fill).toHaveCSS('background-color', accent);
  await expect(section).toHaveAttribute('data-active', 'true');
  await expect(section).not.toHaveClass(/idle/);
  // Two permission rows, each tagged Files with its consent string, its (i) and
  // its switch, on; a Files row has no Auto-approve.
  const permissions = dappsPage.locator('[data-test="dapp-permissions"]');
  await expect(permissions.locator('tr[data-test^="cap-row-"]')).toHaveCount(2);
  for (const id of ['files:own', 'files:read']) {
    const row = permissions.locator(`[data-test="cap-row-${id}"]`);
    await expect(row.locator('.dp-ptag')).toHaveText('Files');
    await expect(row.locator('td.t')).toContainText(cap(id).consentString);
    await expect(row.locator('[data-test="cap-switch"]')).toBeChecked();
    await expect(row.locator('[data-test="cap-auto"]')).toHaveCount(0);
    await expect(row.locator('button', { hasText: 'Revoke' })).toHaveCount(0);
  }
  // The (i) opens the registry's line under its row.
  const ownRow = permissions.locator('[data-test="cap-row-files:own"]');
  await expect(permissions.locator('.dp-note:visible')).toHaveCount(0);
  await ownRow.locator('[data-test="cap-info"]').click();
  await expect(permissions.locator('.dp-note:visible')).toHaveText(cap('files:own').mandatoryDisclosure);
  await ownRow.locator('[data-test="cap-info"]').click();
  await expect(permissions.locator('.dp-note:visible')).toHaveCount(0);
  // The switch, off: the grant is revoked now, the row stays (muted), and the
  // dApp's write is refused. On: granted again directly, with no sheet.
  const writeNow = () =>
    evalInGuest(
      window,
      url,
      'window.dapp.files.write({ name: "sw.txt", data: "s", type: "text/plain", visibility: "private" }).then(() => "ok", (e) => e.code + " " + (e.data && e.data.reason))'
    );
  await ownRow.locator('[data-test="cap-switch"]').uncheck({ force: true });
  await expect(ownRow).toHaveAttribute('data-on', 'false');
  await expect(ownRow).toHaveClass(/off/);
  await expect(ownRow.locator('[data-test="cap-switch"]')).not.toBeChecked();
  await expect(permissions.locator('tr[data-test^="cap-row-"]')).toHaveCount(2);
  expect(await writeNow()).toBe('4100 unauthorized');
  // One of the provider's two permissions is still on: its tile is not greyed.
  await expect(section).toHaveAttribute('data-active', 'true');
  await ownRow.locator('[data-test="cap-switch"]').check({ force: true });
  await expect(ownRow).toHaveAttribute('data-on', 'true');
  await expect(sheet).toBeHidden();
  expect(await writeNow()).toBe('ok');
  expect(
    await evalInGuest(window, url, 'window.dapp.files.delete({ name: "sw.txt" }).then(() => "gone")')
  ).toBe('gone');
  // Settings: three rows. Allow Freedom Agent control is on by default.
  const settings = dappsPage.locator('[data-test="dapp-section-settings"]');
  await expect(settings.locator('.dp-st')).toHaveText([
    'Allow Freedom Agent control',
    'Export this dApp’s data',
    'Remove this dApp',
  ]);
  await expect(settings.locator('.dp-help')).toHaveText([
    'Lets Freedom Agent use this dApp on tabs it holds.',
    'Its Safe and its files, private and shared, in one folder.',
    'Deletes its permissions and data. Its log entries stay.',
  ]);
  const agentControl = settings.locator('[data-test="dapp-agent-control"]');
  await expect(agentControl).toBeChecked();
  await agentControl.uncheck({ force: true });
  await expect(agentControl).not.toBeChecked();
  await agentControl.check({ force: true });
  await expect(agentControl).toBeChecked();
  // providers/files.md §8.8: the allowance is the figure after "of", in a
  // small field with two arrows that step through the presets (1, 2, 4, 8 GB),
  // never above the cap. At 1 GB there is nothing below.
  const allowance = section.locator('[data-test="files-usage"] [data-test="dapp-allowance"]');
  const up = allowance.locator('[data-test="dapp-allowance-up"]');
  const down = allowance.locator('[data-test="dapp-allowance-down"]');
  await expect(allowance).toBeVisible();
  await expect(allowance).toHaveText('1 GB');
  await expect(allowance).toHaveAttribute('data-value', String(1024 ** 3));
  await expect(allowance).toHaveAttribute(
    'title',
    'Covers its files of both marks. Total dApp storage is 8 GB, set in the dApps pane. Lowering it deletes nothing.'
  );
  await expect(down).toBeDisabled();
  await expect(up).toBeEnabled();
  // The arrows are stacked at the field's right edge, up over down.
  const arrows = await allowance.evaluate((n) => {
    const box = (sel) => n.querySelector(sel).getBoundingClientRect();
    const [f, u, d] = [n.getBoundingClientRect(), box('[data-test="dapp-allowance-up"]'), box('[data-test="dapp-allowance-down"]')];
    return { stacked: u.bottom <= d.top + 1 && Math.abs(u.left - d.left) < 1, atEdge: f.right - u.right < 3 };
  });
  expect(arrows).toEqual({ stacked: true, atEdge: true });
  const stepsUp = [];
  for (const next of ['2 GB', '4 GB', '8 GB']) {
    await up.click();
    await expect(section.locator('[data-test="files-usage"]')).toHaveText(`2.9 KB of ${next}`);
    stepsUp.push(await allowance.getAttribute('data-value'));
  }
  expect(stepsUp).toEqual([2, 4, 8].map((n) => String(n * 1024 ** 3)));
  await expect(up).toBeDisabled();
  expect(
    await evalInGuest(window, url, 'window.dapp.files.getQuota().then((q) => q.limit)')
  ).toBe(8 * 1024 ** 3);
  await down.click();
  await expect(section.locator('[data-test="files-usage"]')).toHaveText('2.9 KB of 4 GB');
  await down.click();
  await expect(section.locator('[data-test="files-usage"]')).toHaveText('2.9 KB of 2 GB');
  await expect(up).toBeEnabled();
  await expect(down).toBeEnabled();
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
  // At 2 GB under a 4 GB cap: one step up to 4 GB, and no further.
  await up.click();
  await expect(section.locator('[data-test="files-usage"]')).toHaveText('2.9 KB of 4 GB');
  await expect(allowance).toHaveAttribute(
    'title',
    'Covers its files of both marks. Total dApp storage is 4 GB, set in the dApps pane. Lowering it deletes nothing.'
  );
  await expect(up).toBeDisabled();
  await down.click();
  await expect(section.locator('[data-test="files-usage"]')).toHaveText('2.9 KB of 2 GB');
  // Remove dApp (§8.4) is asked in the pane: the dApp named, what is deleted
  // under each provider with its figures, the shared files kept by default.
  // Export and Remove are rows of the page's Settings; there is no Remove in the About tile.
  await expect(dappsPage.locator('[data-test="dapp-export"]')).toHaveText('Export');
  await expect(
    dappsPage.locator('[data-test="dapp-section-about"] button', { hasText: 'Remove' })
  ).toHaveCount(0);
  await expect(dappsPage.locator('[data-test="dapp-remove"]')).toHaveText('Remove');
  await dappsPage.locator('[data-test="dapp-remove"]').click();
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

  // The Files tile's count opens the explorer filtered to this dApp (R2-19C):
  // one table, the pool's usage in a line, the development pool's beside it.
  await section.locator('[data-test="files-open-explorer"]').click();
  const filesPage = await pageFor(electronApp, '/pages/files.html');
  const authorFilter = filesPage.locator('[data-test="files-author"]');
  await expect(authorFilter).toHaveAttribute('data-value', key);
  await expect(authorFilter).toHaveText('AuthorFiles check');
  const rows = filesPage.locator('[data-test="files-row"]');
  const sharedRow = rows.filter({ hasText: 'shared-check.json' });
  const privateRow = rows.filter({ hasText: 'p.txt' });
  await expect(rows).toHaveCount(2);
  await expect(filesPage.locator('[data-test="files-list"] thead th')).toHaveText([
    '',
    'Name',
    'Author',
    'Visibility',
    'Location',
    'Added',
    'Size',
  ]);
  // Author: a mini icon and the dApp's name, with the DEV tag of a dev author.
  await expect(sharedRow.locator('td').nth(2)).toHaveText('Files checkDEV');
  await expect(sharedRow.locator('td').nth(2).locator('.dp-mini')).toBeVisible();
  await expect(sharedRow.locator('td').nth(3)).toHaveText('shared');
  await expect(privateRow.locator('td').nth(3)).toHaveText('private');
  await expect(privateRow.locator('td').nth(3).locator('.dp-lockbadge svg')).toBeVisible();
  await expect(sharedRow.locator('td').nth(4)).toHaveText('local');
  await expect(sharedRow.locator('td').nth(6)).toHaveText('7 B');
  // providers/files.md §9.3: the cap shows as the usage line; no dev file counts in the pool's.
  await expect(filesPage.locator('[data-test="files-usage"]')).toHaveText('0 files · 0 B of 4 GB');
  await expect(filesPage.locator('[data-test="files-dev-usage"]')).toHaveText('DEV2 files · 2.9 KB');
  // No inspector, no Storage or Freedom Agent section, no per-row buttons.
  for (const gone of ['[data-test="files-inspector"]', '#allowances', '#agent-read', '#sort'])
    await expect(filesPage.locator(gone)).toHaveCount(0);
  await expect(rows.locator('button')).toHaveCount(0);
  await expect(filesPage.locator('#explorer h2')).toHaveCount(0);
  // §10.5: sortable by a column's heading; the order turns on a second click.
  const names = () => rows.locator('td:nth-child(2)').allTextContents();
  await filesPage.locator('.dp-th[data-sort="name"]').click();
  expect(await names()).toEqual(['p.txt', 'shared-check.json']);
  await filesPage.locator('.dp-th[data-sort="name"]').click();
  expect(await names()).toEqual(['shared-check.json', 'p.txt']);
  for (const by of ['author', 'visibility', 'location', 'date', 'size']) {
    await filesPage.locator(`.dp-th[data-sort="${by}"]`).click();
    await expect(rows).toHaveCount(2);
  }
  // The search, and the Visibility filter.
  await filesPage.locator('[data-test="files-search"]').fill('shared-ch');
  await expect(rows).toHaveCount(1);
  await filesPage.locator('[data-test="files-search"]').fill('');
  const markFilter = filesPage.locator('[data-test="files-mark"]');
  await markFilter.click();
  await expect(filesPage.locator('.dp-menu .dp-menu-i')).toHaveText(['All', 'shared', 'private']);
  await filesPage.locator('.dp-menu .dp-menu-i[data-value="private"]').click();
  await expect(rows).toHaveCount(1);
  await markFilter.click();
  await filesPage.locator('.dp-menu .dp-menu-i[data-value=""]').click();
  await expect(rows).toHaveCount(2);
  // The mark change, for the ticked rows: the dapp sees it happen. Delete,
  // Make private and Make shared show only while rows are ticked; Add and
  // Export are always there.
  await evalInGuest(
    window,
    url,
    'window.__ev = undefined; window.dapp.files.subscribe({ author: "self" }).then(() => { window.dapp.on("files:changed", (e) => { window.__ev = e.kind + " " + e.name + " " + e.visibility; }); }); "sent"'
  );
  await window.waitForTimeout(300);
  const selection = filesPage.locator('[data-test="files-selection"]');
  await expect(selection).toBeHidden();
  await expect(filesPage.locator('[data-test="files-add"]')).toHaveText('Add');
  await expect(filesPage.locator('[data-test="files-export"]')).toHaveText('Export');
  await sharedRow.locator('[data-test="files-select"]').check({ force: true });
  await expect(selection).toBeVisible();
  await expect(filesPage.locator('[data-test="files-selected-count"]')).toHaveText('1 selected');
  await expect(selection.locator('button')).toHaveText(['Delete', 'Make private', 'Make shared']);
  await expect(sharedRow).toHaveClass(/sel/);
  await expect(filesPage.locator('[data-test="files-make-shared"]')).toBeDisabled();
  await filesPage.locator('[data-test="files-make-private"]').click();
  await expect(sharedRow.locator('td').nth(3)).toHaveText('private');
  await expect
    .poll(() => evalInGuest(window, url, 'window.__ev'))
    .toBe('visibility shared-check.json private');
  // Both ticked, both private: Make shared takes them both at once.
  await filesPage.locator('[data-test="files-select-all"]').check({ force: true });
  await expect(filesPage.locator('[data-test="files-selected-count"]')).toHaveText('2 selected');
  await expect(filesPage.locator('[data-test="files-make-private"]')).toBeDisabled();
  await filesPage.locator('[data-test="files-make-shared"]').click();
  await expect(sharedRow.locator('td').nth(3)).toHaveText('shared');
  await expect(privateRow.locator('td').nth(3)).toHaveText('shared');
  await filesPage.locator('[data-test="files-make-private"]').click();
  await expect(privateRow.locator('td').nth(3)).toHaveText('private');
  await sharedRow.locator('[data-test="files-select"]').check({ force: true });
  await filesPage.locator('[data-test="files-select-all"]').uncheck({ force: true });
  await expect(selection).toBeHidden();
  await privateRow.click();
  await expect(filesPage.locator('[data-test="files-selected-count"]')).toHaveText('1 selected');
  await filesPage.locator('[data-test="files-make-shared"]').click();
  await expect(privateRow.locator('td').nth(3)).toHaveText('shared');
  await filesPage.locator('[data-test="files-make-private"]').click();
  await expect(privateRow.locator('td').nth(3)).toHaveText('private');
  await sharedRow.locator('[data-test="files-select"]').check({ force: true });
  await filesPage.locator('[data-test="files-make-shared"]').click();
  await expect(sharedRow.locator('td').nth(3)).toHaveText('shared');
  await filesPage.locator('[data-test="files-select-all"]').uncheck({ force: true });
  // The inspector's facts are on the file's name.
  await expect(privateRow.locator('td:nth-child(2) span')).toHaveAttribute('title', /^text\/plain\nCID \w+\nAdded /);
  // Export with nothing ticked asks which.
  await filesPage.locator('[data-test="files-export"]').click();
  await expect(filesPage.locator('.dp-menu .dp-menu-i')).toHaveText(['All 2 files']);
  await filesPage.keyboard.press('Escape');
  await expect(filesPage.locator('.dp-menu')).toHaveCount(0);
  // Delete, for the ticked row.
  await filesPage.evaluate(() => {
    window.confirm = () => true;
  });
  await privateRow.locator('[data-test="files-select"]').check({ force: true });
  await filesPage.locator('[data-test="files-delete"]').click();
  await expect(rows).toHaveCount(1);
  await expect(selection).toBeHidden();
});
