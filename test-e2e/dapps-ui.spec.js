// The fixture pages' "manual checks" that the harness can make for the core
// and Files fixtures (test-dapps/core, test-dapps/files): the indicator's
// states, the shipped Swarm connect prompt before and after Add, the
// developer setting going off, the sheet's header, the launcher tile, the
// details page's sections, usage and capability rows, freedom://files (the
// two usage figures on one line, the icon of what a row is, the author's
// icon and word and a dApp's link, the Location icons, filters, sort, a row's menu:
// Publish to Swarm, Copy and Delete; the folders, those of the user's Swarm
// and Radicle nodes with what each holds, stood in for here: Open, Copy,
// Copy to Shared and Delete on an entry), and the remove confirm's bytes, export and
// shared-files question.

const fs = require('fs');
const path = require('path');
const { test, expect } = require('./fixtures');
const { start } = require('../test-dapps/serve');
const {
  allowRealHttp,
  navigate,
  waitForGuest,
  evalInGuest,
  pageFor,
  addDapp,
  standInNodes,
  nodesAsked,
  lookAgain,
  openFolders,
} = require('./dapps-helpers');

test.use({ seedSettings: { dappsDeveloperRealm: true } });

const registry = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'src/main/dapps/registry.json'), 'utf8')
);
const cap = (id) => registry.capabilities.find((c) => c.id === id);
// A registry string as the host draws it: words between backticks as code,
// without the backticks, and a plain apostrophe typographically.
const drawn = (text) => text.replaceAll('`', '').replaceAll("'", '’');
/**
 * SPEC §12.2: Swarm and Radicle are marked with the specification's own
 * icon: an image of the registry's file, loaded, with nothing laid over its
 * colours. What `within` holds: `[provider, file, loaded, filter]`.
 */
const specIconIn = (within) =>
  within.locator('img').evaluate((img) => [
    img.dataset.icon,
    new URL(img.src).pathname.split('/assets/dapps/')[1],
    img.complete && img.naturalWidth > 0,
    getComputedStyle(img).filter,
  ]);
const specIcon = (id) => [id, registry.providers[id].icon, true, 'none'];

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
  // The banner names the dApp and nothing else: no version beside the name.
  await expect(window.locator('#dapps-banner-name')).not.toContainText('1.0.0');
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
    // Words between backticks are drawn as code, without the backticks.
    await expect(row.locator('.dapps-note')).toHaveText(
      drawn(cap(id).info)
    );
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
  await expect(permissions.locator('.dp-note:visible')).toHaveText(
    drawn(cap('files:own').info)
  );
  await expect(permissions.locator('.dp-note:visible code')).toHaveText(['shared', 'private']);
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
  // Under it, indented: what the Agent's tabs do with its files unasked. Off.
  await expect(settings.locator('[data-test="dapp-agent-auto"] .dp-subcheck')).toHaveText([
    'Auto-approve adding files',
    'Auto-approve copying files',
  ]);
  const autoAdd = settings.locator('[data-test="dapp-agent-auto-add"]');
  const autoCopy = settings.locator('[data-test="dapp-agent-auto-copy"]');
  await expect(autoAdd).not.toBeChecked();
  await expect(autoCopy).not.toBeChecked();
  await autoAdd.check({ force: true });
  await expect(autoAdd).toBeChecked();
  await expect(autoCopy).not.toBeChecked();
  // Agent control off: both are cleared and gone, and come back off with it.
  await agentControl.uncheck({ force: true });
  await expect(agentControl).not.toBeChecked();
  await expect(settings.locator('[data-test="dapp-agent-auto"]')).toBeHidden();
  await agentControl.check({ force: true });
  await expect(agentControl).toBeChecked();
  await expect(settings.locator('[data-test="dapp-agent-auto"]')).toBeVisible();
  await expect(autoAdd).toBeEnabled();
  await expect(autoAdd).not.toBeChecked();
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
    /^ActionDelete dApp & datai/,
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
  // (The user's nodes are stood in for: both run and hold nothing.)
  await standInNodes(electronApp, { swarm: { pins: [] }, radicle: { repos: [] } });
  await section.locator('[data-test="files-open-explorer"]').click();
  const filesPage = await pageFor(electronApp, '/pages/files.html');
  // The link's author is on in the toolbar's one dropdown, Filter.
  const filter = filesPage.locator('[data-test="files-filter"]');
  await expect(filter).toHaveAttribute('data-author', key);
  await expect(filter).toHaveAttribute('data-place', '');
  await expect(filter).toHaveText('FilterFiles check');
  const rows = filesPage.locator('[data-test="files-row"]');
  const sharedRow = rows.filter({ hasText: 'shared-check.json' });
  const privateRow = rows.filter({ hasText: 'p.txt' });
  await expect(rows).toHaveCount(2);
  await expect(filesPage.locator('[data-test="files-list"] thead th')).toHaveText([
    '',
    'Name',
    'Author',
    'Location',
    'Added',
    'Size',
    '',
  ]);
  const tokenColour = (name) =>
    filesPage.evaluate((token) => {
      const probe = document.createElement('span');
      probe.style.color = `var(${token})`;
      document.body.appendChild(probe);
      const colour = getComputedStyle(probe).color;
      probe.remove();
      return colour;
    }, name);
  // No tick boxes: the first column is the icon of what the row is, chosen
  // from the file's type, each family in its own tint, in both themes.
  const firstHead = filesPage.locator('[data-test="files-list"] thead th').first();
  await expect(firstHead).toHaveClass('kind');
  await expect(firstHead).toHaveAttribute('aria-label', 'Type');
  for (const gone of ['.dp-check', 'input[type="checkbox"]', '[data-test="files-select"]', '[data-test="files-select-all"]'])
    await expect(filesPage.locator(gone)).toHaveCount(0);
  const kindOf = (row) => row.locator('td').first().locator('.dp-ficon');
  await expect(kindOf(sharedRow)).toHaveAttribute('data-kind', 'code');
  await expect(kindOf(sharedRow)).toHaveAttribute('role', 'img');
  await expect(kindOf(sharedRow)).toHaveAttribute('aria-label', 'Code');
  await expect(kindOf(privateRow)).toHaveAttribute('data-kind', 'text');
  await expect(kindOf(privateRow)).toHaveAttribute('aria-label', 'Document');
  await expect(rows.locator('td:first-child img')).toHaveCount(0);
  expect(
    await kindOf(sharedRow)
      .locator('svg')
      .evaluate((n) => {
        const r = n.getBoundingClientRect();
        return [r.width, r.height, n.getAttribute('fill'), n.getAttribute('stroke')];
      })
  ).toEqual([18, 18, 'none', 'currentColor']);
  const iconTheme = await filesPage.evaluate(() => document.documentElement.dataset.theme || '');
  const tints = [];
  for (const theme of ['dark', 'light']) {
    await filesPage.evaluate((t) => {
      document.documentElement.dataset.theme = t;
    }, theme);
    const [code, text] = [await tokenColour('--dapp-file-code'), await tokenColour('--dapp-file-text')];
    await expect(kindOf(sharedRow)).toHaveCSS('color', code);
    await expect(kindOf(privateRow)).toHaveCSS('color', text);
    expect(code).not.toBe(text);
    tints.push(code, text);
  }
  expect(new Set(tints).size).toBe(4);
  await filesPage.evaluate((t) => {
    if (t) document.documentElement.dataset.theme = t;
    else delete document.documentElement.dataset.theme;
  }, iconTheme);
  // Author: an icon and one word. A dApp's is its own small icon and the
  // word "dApp" (never its name, and no DEV tag); the dApp's name, with
  // "(DEV)" for a dev dApp, is the tooltip and accessible name of the link
  // the icon and the word are.
  const authorCell = (row) => row.locator('[data-test="files-author-cell"]');
  const authorLink = authorCell(sharedRow).locator('[data-test="files-author-link"]');
  await expect(sharedRow.locator('td').nth(2)).toHaveAttribute('data-test', 'files-author-cell');
  await expect(authorCell(sharedRow)).toHaveAttribute('data-who', 'dapp');
  await expect(authorCell(sharedRow).locator('.dp-who-word')).toHaveText('dApp');
  await expect(authorCell(sharedRow)).not.toContainText('Files check');
  await expect(authorLink).toHaveAttribute('title', 'Files check (DEV)');
  await expect(authorLink).toHaveAttribute('aria-label', 'Files check (DEV)');
  await expect(authorLink.locator('.dp-mini')).toBeVisible();
  expect(
    await authorLink.evaluate((a) => [...a.children].map((n) => n.getAttribute('class')))
  ).toEqual(['dp-mini', 'dp-who-word', 'dp-who-go']);
  await expect(rows.locator('[data-test="files-author-cell"] .dapps-dev-tag')).toHaveCount(0);
  await expect(sharedRow).toHaveAttribute('data-realm', 'dev');
  // §10.8: a file of the development pool has the yellow DEV tag right after
  // its name, on the name's line; the Name cell holds the name and the tag.
  for (const row of [sharedRow, privateRow]) {
    const devTag = row.locator('td').nth(1).locator('[data-test="files-row-dev"]');
    await expect(devTag).toHaveCount(1);
    await expect(devTag).toHaveText('DEV');
    await expect(devTag).toHaveClass('dapps-dev-tag');
    await expect(devTag).toBeVisible();
    expect(
      await row.locator('td').nth(1).evaluate((td) => [...td.querySelectorAll('.dp-name > *')].map((n) => n.className))
    ).toEqual(['mono dp-name-text', 'dapps-dev-tag']);
  }
  await expect(rows.locator('.dapps-dev-tag')).toHaveCount(2);
  await expect(sharedRow.locator('.dp-name-text')).toHaveText('shared-check.json');
  await expect(sharedRow.locator('.dapps-dev-tag')).toHaveCSS('color', await tokenColour('--dapp-state-yellow'));
  const nameLine = (row) =>
    row.evaluate((tr) => {
      const box = (n) => n.getBoundingClientRect();
      const [cell, name, tag] = [box(tr.querySelector('td.name')), box(tr.querySelector('.dp-name-text')), box(tr.querySelector('[data-test="files-row-dev"]'))];
      return {
        gap: tag.left - name.right,
        offCentre: Math.abs((tag.top + tag.bottom) / 2 - (name.top + name.bottom) / 2),
        tagWidth: tag.width,
        tagInCell: tag.left >= cell.left && tag.right <= cell.right,
        cut: tr.querySelector('.dp-name-text').scrollWidth > tr.querySelector('.dp-name-text').clientWidth + 1,
        table: box(tr.closest('table')).width,
      };
    });
  const shortName = await nameLine(sharedRow);
  expect(shortName.gap).toBeGreaterThan(0);
  expect(shortName.gap).toBeLessThanOrEqual(12);
  expect(shortName.offCentre).toBeLessThanOrEqual(1.5);
  expect(shortName.tagInCell).toBe(true);
  expect(shortName.cut).toBe(false);
  // A name too long for the column is cut short before the tag: the tag
  // keeps its width and its place in the cell, and the table is no wider.
  // (The row's own name is put back at once.)
  const longName = await sharedRow.evaluate((tr) => {
    const text = tr.querySelector('.dp-name-text');
    const tag = tr.querySelector('[data-test="files-row-dev"]');
    const box = (n) => n.getBoundingClientRect();
    const was = text.textContent;
    const pageWas = document.documentElement.scrollWidth;
    text.textContent = `${'a-long-name-'.repeat(60)}.json`;
    const [cell, name, mark] = [box(tr.querySelector('td.name')), box(text), box(tag)];
    const out = {
      cut: text.scrollWidth > text.clientWidth + 1,
      ellipsis: getComputedStyle(text).textOverflow,
      nameWidth: name.width,
      gap: mark.left - name.right,
      tagWidth: mark.width,
      tagInCell: mark.left >= cell.left && mark.right <= cell.right,
      table: box(tr.closest('table')).width,
      pageNoWider: document.documentElement.scrollWidth === pageWas,
    };
    text.textContent = was;
    return out;
  });
  expect(longName.cut).toBe(true);
  expect(longName.ellipsis).toBe('ellipsis');
  expect(longName.nameWidth).toBeGreaterThan(100);
  expect(longName.gap).toBeCloseTo(shortName.gap, 1);
  expect(longName.tagWidth).toBeCloseTo(shortName.tagWidth, 1);
  expect(longName.tagInCell).toBe(true);
  expect(longName.table).toBeCloseTo(shortName.table, 1);
  expect(longName.pageNoWider).toBe(true);
  expect(await nameLine(sharedRow)).toEqual(shortName);
  // The arrow after the word shows on hover and on keyboard focus only.
  const arrow = authorLink.locator('.dp-who-go');
  await expect(arrow).toHaveCount(1);
  await expect(arrow).toBeHidden();
  await authorLink.hover();
  await expect(arrow).toBeVisible();
  await filesPage.locator('.dp-h1').hover();
  await expect(arrow).toBeHidden();
  await filesPage.keyboard.press('Shift');
  await authorLink.focus();
  expect(await authorLink.evaluate((a) => [document.activeElement === a, a.matches(':focus-visible')])).toEqual([
    true,
    true,
  ]);
  await expect(arrow).toBeVisible();
  await authorLink.evaluate((a) => a.blur());
  await expect(arrow).toBeHidden();
  // Location is the node that holds an entry now: a file that is in Files
  // alone has no icon there, whatever its mark, and the cell holds no word.
  // No Visibility column and no padlock: a private file is in its dApp's folder.
  const whereOf = (row) => row.locator('[data-test="files-location-cell"]');
  for (const row of [sharedRow, privateRow]) {
    await expect(whereOf(row)).toHaveText('');
    await expect(whereOf(row).locator('.dp-place')).toHaveCount(0);
    await expect(row).toHaveAttribute('data-location', '');
    await expect(whereOf(row)).not.toHaveAttribute('aria-label', /.*/);
  }
  await expect(sharedRow).toHaveAttribute('data-visibility', 'shared');
  await expect(privateRow).toHaveAttribute('data-visibility', 'private');
  for (const gone of ['.dp-place[data-place="private"]', '.dp-place[data-place="files"]', '.dp-lockbadge'])
    await expect(filesPage.locator(gone)).toHaveCount(0);
  await expect(sharedRow.locator('td').nth(5)).toHaveText('7 B');
  // providers/files.md §9.3: the cap shows as the usage line; no dev file counts in the pool's.
  await expect(filesPage.locator('[data-test="files-usage"]')).toHaveText('0 files · 0 B of 4 GB');
  await expect(filesPage.locator('[data-test="files-dev-usage"]')).toHaveText('DEV2 files · 2.9 KB');
  // The two figures are on one line: the same font on the same baseline, the
  // DEV tag centred on its figures.
  const usageLine = await filesPage.evaluate(() => {
    const textBox = (node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const r = range.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, size: getComputedStyle(node).fontSize };
    };
    const dev = document.getElementById('dev-usage');
    const tag = dev.querySelector('.dapps-dev-tag').getBoundingClientRect();
    const [pool, figures] = [textBox(document.getElementById('pool-usage')), textBox(dev.querySelector('.dp-dev-figures'))];
    return {
      sameFont: pool.size === figures.size,
      top: Math.abs(pool.top - figures.top),
      bottom: Math.abs(pool.bottom - figures.bottom),
      tagOffCentre: Math.abs((tag.top + tag.bottom) / 2 - (figures.top + figures.bottom) / 2),
      tagAfterPool: tag.left > document.getElementById('pool-usage').getBoundingClientRect().right,
    };
  });
  expect(usageLine.sameFont).toBe(true);
  expect(usageLine.top).toBeLessThan(0.1);
  expect(usageLine.bottom).toBeLessThan(0.1);
  expect(usageLine.tagOffCentre).toBeLessThanOrEqual(1);
  expect(usageLine.tagAfterPool).toBe(true);
  // No inspector, no Storage or Freedom Agent section; a row's one button is its menu.
  for (const gone of ['[data-test="files-inspector"]', '#allowances', '#agent-read', '#sort'])
    await expect(filesPage.locator(gone)).toHaveCount(0);
  await expect(rows.locator('button')).toHaveCount(2);
  for (const row of [sharedRow, privateRow]) {
    const more = row.locator('td').nth(6).locator('button');
    await expect(more).toHaveAttribute('data-test', 'files-more');
    await expect(more).toHaveAttribute('aria-haspopup', 'menu');
    await expect(more.locator('svg circle')).toHaveCount(3);
  }
  await expect(sharedRow.locator('[data-test="files-more"]')).toHaveAttribute(
    'aria-label',
    'Actions for shared-check.json'
  );
  await expect(filesPage.locator('#explorer h2')).toHaveCount(0);
  // §10.5: sortable by a column's heading, in three states: the first click
  // sorts ascending, the second turns the order, and the third clears the
  // sort: no arrow, no aria-sort, and the list in its own order again.
  const names = () => rows.locator('td:nth-child(2) .dp-name-text').allTextContents();
  const heading = (by) => filesPage.locator(`.dp-th[data-sort="${by}"]`);
  const sorted = filesPage.locator('th[aria-sort]');
  const sortArrows = filesPage.locator('#files-table .dp-sort');
  const ownOrder = await names();
  expect(ownOrder.slice().sort()).toEqual(['p.txt', 'shared-check.json']);
  await expect(sorted).toHaveCount(0);
  await expect(sortArrows).toHaveCount(0);
  await heading('name').click();
  expect(await names()).toEqual(['p.txt', 'shared-check.json']);
  await expect(sorted).toHaveAttribute('aria-sort', 'ascending');
  await expect(heading('name').locator('.dp-sort')).toHaveText(' ↑');
  await heading('name').click();
  expect(await names()).toEqual(['shared-check.json', 'p.txt']);
  await expect(sorted).toHaveAttribute('aria-sort', 'descending');
  await expect(heading('name').locator('.dp-sort')).toHaveText(' ↓');
  await expect(sortArrows).toHaveCount(1);
  await heading('name').click();
  await expect(sorted).toHaveCount(0);
  await expect(sortArrows).toHaveCount(0);
  expect(await names()).toEqual(ownOrder);
  // A fourth click starts over; a click on another heading starts that one
  // ascending, whatever state the first was in.
  await heading('name').click();
  expect(await names()).toEqual(['p.txt', 'shared-check.json']);
  await expect(sorted).toHaveAttribute('aria-sort', 'ascending');
  await heading('name').click();
  await expect(sorted).toHaveAttribute('aria-sort', 'descending');
  await expect(filesPage.locator('.dp-th[data-sort="visibility"]')).toHaveCount(0);
  for (const by of ['author', 'location', 'date', 'size']) {
    await heading(by).click();
    await expect(rows).toHaveCount(2);
    await expect(sorted).toHaveCount(1);
    await expect(sorted).toHaveAttribute('aria-sort', 'ascending');
    await expect(sorted.locator('.dp-th')).toHaveAttribute('data-sort', by);
  }
  // Location sorts what a node holds first, then what is in Files alone:
  // these two are both the latter, so by name.
  await heading('location').click();
  expect(await names()).toEqual(['p.txt', 'shared-check.json']);
  await expect(sorted).toHaveAttribute('aria-sort', 'ascending');
  await heading('location').click();
  expect(await names()).toEqual(['shared-check.json', 'p.txt']);
  await expect(sorted).toHaveAttribute('aria-sort', 'descending');
  // The search, and the toolbar's one dropdown, Filter, which stands where
  // Author and Location did: All, the authors under their heading, then the
  // places under theirs (the two marks of Files, then each node), each with
  // its icon.
  await filesPage.locator('[data-test="files-search"]').fill('shared-ch');
  await expect(rows).toHaveCount(1);
  await filesPage.locator('[data-test="files-search"]').fill('');
  await expect(filesPage.locator('#files-toolbar .dp-select')).toHaveCount(1);
  await expect(filesPage.locator('#files-toolbar .dp-select .k')).toHaveText(['Filter']);
  for (const gone of ['[data-test="files-author"]', '[data-test="files-location"]'])
    await expect(filesPage.locator(gone)).toHaveCount(0);
  await expect(filter).toHaveText('FilterFiles check');
  await expect(filter.locator('.k')).toHaveCSS('color', await tokenColour('--text-muted'));
  await expect(filter.locator('svg')).toHaveCount(1);
  await filter.click();
  const menu = filesPage.locator('.dp-menu');
  const choices = menu.locator('.dp-menu-i');
  await expect(choices).toHaveText(['All', 'Files check', 'Files (shared)', 'Files (private)', 'Swarm', 'Radicle']);
  // The menu in order: All, the Author heading and its authors, the Location
  // heading and its places.
  const AUTHOR = `author:${key}`;
  expect(
    await menu.evaluate((m) =>
      [...m.querySelectorAll('.dp-menu-h, .dp-menu-i')].map((n) =>
        n.matches('.dp-menu-h') ? `# ${n.textContent}` : n.dataset.value
      )
    )
  ).toEqual(['', '# Author', AUTHOR, '# Location', 'place:shared', 'place:private', 'place:swarm', 'place:radicle']);
  // A heading is the page's small uppercase muted header and no item: it
  // names its group, and a click on it picks nothing and leaves the menu open.
  const headings = menu.locator('.dp-menu-h');
  await expect(headings).toHaveText(['Author', 'Location']);
  const sectionHeader = await filesPage.evaluate(() => {
    const probe = document.createElement('div');
    probe.className = 'dp-sh';
    document.body.appendChild(probe);
    const cs = getComputedStyle(probe);
    const style = [cs.fontSize, cs.fontWeight, cs.letterSpacing, cs.textTransform, cs.color];
    probe.remove();
    return style;
  });
  expect(sectionHeader.slice(0, 4)).toEqual(['11px', '600', '0.6px', 'uppercase']);
  expect(sectionHeader[4]).toBe(await tokenColour('--text-muted'));
  for (const n of [0, 1]) {
    expect(
      await headings.nth(n).evaluate((h) => {
        const cs = getComputedStyle(h);
        return [cs.fontSize, cs.fontWeight, cs.letterSpacing, cs.textTransform, cs.color];
      })
    ).toEqual(sectionHeader);
    expect(
      await headings.nth(n).evaluate((h) => [h.tagName, h.getAttribute('role'), h.tabIndex, h.closest('button')])
    ).toEqual(['DIV', null, -1, null]);
  }
  await expect(menu.locator('[role="group"]')).toHaveCount(2);
  await expect(menu.locator('[role="group"][aria-label="Author"] .dp-menu-i')).toHaveText(['Files check']);
  await expect(menu.locator('[role="group"][aria-label="Location"] .dp-menu-i')).toHaveText([
    'Files (shared)',
    'Files (private)',
    'Swarm',
    'Radicle',
  ]);
  await expect(menu.locator('[role="menuitemradio"]')).toHaveCount(6);
  await headings.first().click();
  await headings.last().click();
  await expect(menu).toBeVisible();
  await expect(filter).toHaveAttribute('data-author', key);
  await expect(filter).toHaveAttribute('data-place', '');
  const choice = (value) => filesPage.locator(`.dp-menu .dp-menu-i[data-value="${value}"]`);
  const choiceIcon = (value) => choice(value).locator('svg:not(.dp-menu-check)');
  // What is on has the menu's check: the link's author, and nothing else.
  const checked = () =>
    menu.locator('.dp-menu-i[aria-checked="true"]').evaluateAll((list) =>
      list.map((n) => [n.dataset.value, n.classList.contains('on'), n.querySelectorAll('svg.dp-menu-check').length])
    );
  expect(await checked()).toEqual([[AUTHOR, true, 1]]);
  await expect(menu.locator('svg.dp-menu-check')).toHaveCount(1);
  await expect(choice('')).toHaveAttribute('aria-checked', 'false');
  for (const value of ['', AUTHOR]) await expect(choiceIcon(value)).toHaveCount(0);
  // Files (shared) carries the Files provider's icon, in its colour; Files
  // (private) the padlocked folder, in the state blue of both themes.
  await expect(choiceIcon('place:shared')).toHaveCSS('color', await tokenColour('--dapp-provider-files'));
  await expect(choiceIcon('place:private')).toHaveCSS('color', 'rgb(59, 130, 246)');
  expect(await choiceIcon('place:private').evaluate((n) => n.innerHTML)).not.toBe(
    await choiceIcon('place:shared').evaluate((n) => n.innerHTML)
  );
  // Swarm and Radicle carry the specification's own icons, as they are: no
  // drawing of this page's, and so no colour of its own.
  for (const id of ['swarm', 'radicle']) {
    await expect(choiceIcon(`place:${id}`)).toHaveCount(0);
    expect(await specIconIn(choice(`place:${id}`))).toEqual(specIcon(id));
  }
  // A place with the author: both are on, the button reads both, and the
  // menu closes on the pick.
  await choice('place:private').click();
  await expect(menu).toHaveCount(0);
  await expect(filter).toHaveAttribute('aria-expanded', 'false');
  await expect(filter).toHaveText('FilterFiles check · Files (private)');
  await expect(filter.locator('.v')).toHaveText('Files check · Files (private)');
  await expect(filter).toHaveAttribute('data-author', key);
  await expect(filter).toHaveAttribute('data-place', 'private');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('p.txt');
  await filter.click();
  expect(await checked()).toEqual([
    [AUTHOR, true, 1],
    ['place:private', true, 1],
  ]);
  // Each group is single-choice: another place takes the first one's.
  await choice('place:shared').click();
  await expect(menu).toHaveCount(0);
  await expect(filter).toHaveText('FilterFiles check · Files (shared)');
  await expect(filter).toHaveAttribute('data-place', 'shared');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('shared-check.json');
  await filter.click();
  expect(await checked()).toEqual([
    [AUTHOR, true, 1],
    ['place:shared', true, 1],
  ]);
  await filesPage.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  for (const place of ['swarm', 'radicle']) {
    await filter.click();
    await choice(`place:${place}`).click();
    await expect(filter).toHaveAttribute('data-place', place);
    await expect(rows).toHaveCount(0);
    await expect(filesPage.locator('#files-empty-text')).toHaveText('No file matches');
  }
  // The item that is on clears its own group and leaves the other.
  await filter.click();
  await choice('place:radicle').click();
  await expect(filter).toHaveText('FilterFiles check');
  await expect(filter).toHaveAttribute('data-author', key);
  await expect(filter).toHaveAttribute('data-place', '');
  await expect(rows).toHaveCount(2);
  await filter.click();
  await choice('place:private').click();
  await filter.click();
  await choice(AUTHOR).click();
  await expect(filter).toHaveText('FilterFiles (private)');
  await expect(filter).toHaveAttribute('data-author', '');
  await expect(filter).toHaveAttribute('data-place', 'private');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('p.txt');
  // All clears both, and is the one checked while nothing is set.
  await filter.click();
  await choice(AUTHOR).click();
  await expect(filter).toHaveText('FilterFiles check · Files (private)');
  await filter.click();
  await choice('').click();
  await expect(menu).toHaveCount(0);
  await expect(filter).toHaveText('FilterAll');
  await expect(filter).toHaveAttribute('data-author', '');
  await expect(filter).toHaveAttribute('data-place', '');
  // With nothing on and no search the page is its folders again, closed as
  // they open: Shared, the two nodes, then the dApp's own folder.
  const table = filesPage.locator('#files-table');
  await expect(table).toHaveAttribute('data-view', 'folders');
  await expect(table).toHaveClass(/dp-tree/);
  await expect(rows).toHaveCount(0);
  expect(
    await filesPage
      .locator('#files-table tbody tr')
      .evaluateAll((list) => list.map((tr) => [tr.dataset.test, tr.dataset.folder, tr.dataset.open]))
  ).toEqual([
    ['files-folder', 'shared', 'false'],
    ['files-folder', 'swarm', 'false'],
    ['files-folder', 'radicle', 'false'],
    ['files-folder', `dapp:${key}`, 'false'],
  ]);
  await filter.click();
  expect(await checked()).toEqual([['', true, 1]]);
  // The author again, as the link left it.
  await choice(AUTHOR).click();
  await expect(filter).toHaveText('FilterFiles check');
  await expect(filter).toHaveAttribute('data-author', key);
  await expect(table).toHaveAttribute('data-view', 'flat');
  await expect(table).not.toHaveClass(/dp-tree/);
  await expect(rows).toHaveCount(2);
  // Nothing is ticked or selected on this page: the toolbar's own buttons are
  // Add and Export, always, with no count, no Delete and no divider; a click
  // on a row does nothing. No bulk mark buttons.
  await expect(filesPage.locator('[data-test="files-add"]')).toHaveText('Add');
  await expect(filesPage.locator('[data-test="files-export"]')).toHaveText('Export');
  await expect(filesPage.locator('#files-toolbar .right button')).toHaveText(['Add', 'Export']);
  await expect(filesPage.locator('#files-toolbar .right > *')).toHaveCount(2);
  for (const gone of [
    '[data-test="files-selection"]',
    '[data-test="files-selected-count"]',
    '[data-test="files-delete"]',
    '#delete-selected',
    '.dp-vrule',
    '#make-private',
    '#make-shared',
    '[data-test="files-make-private"]',
    '[data-test="files-make-shared"]',
    '[data-test="files-row-mark"]',
  ])
    await expect(filesPage.locator(gone)).toHaveCount(0);
  const rowsBefore = await filesPage.locator('[data-test="files-list"] tbody').innerHTML();
  await privateRow.locator('td').nth(4).click();
  await sharedRow.locator('td').nth(1).click();
  await sharedRow.locator('td').first().click();
  expect(await filesPage.locator('[data-test="files-list"] tbody').innerHTML()).toBe(rowsBefore);
  await expect(filesPage.locator('.dp-menu')).toHaveCount(0);
  // A row's menu, under its "⋯": Publish to Swarm (a file in Shared, while
  // the Swarm node runs) and Copy, then Delete, after a rule, in the danger
  // colour. No item changes a file's mark.
  const menuItems = filesPage.locator('.dp-menu .dp-menu-i');
  const menuItem = (id) => filesPage.locator(`.dp-menu [data-test="files-row-${id}"]`);
  const openMenu = async (row) => {
    await row.locator('[data-test="files-more"]').click();
    await expect(filesPage.locator('.dp-menu')).toHaveCount(1);
  };
  await openMenu(sharedRow);
  await expect(sharedRow.locator('[data-test="files-more"]')).toHaveAttribute('aria-expanded', 'true');
  await expect(filesPage.locator('.dp-menu')).toHaveAttribute('role', 'menu');
  await expect(menuItems).toHaveText(['Publish to Swarm', 'Copy', 'Delete']);
  for (const n of [0, 1, 2]) await expect(menuItems.nth(n)).toHaveAttribute('role', 'menuitem');
  // Delete is last, alone after the one rule, its word and icon in the danger colour.
  const deleteItem = menuItem('delete');
  expect(
    await filesPage
      .locator('.dp-menu > *')
      .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('role') + (n.dataset.test ? ` ${n.dataset.test}` : '')))
  ).toEqual(['menuitem files-row-publish', 'menuitem files-row-copy', 'separator', 'menuitem files-row-delete']);
  for (const absent of ['mark', 'to-shared', 'open', 'export']) await expect(menuItem(absent)).toHaveCount(0);
  await expect(deleteItem).toHaveCSS('color', await tokenColour('--danger'));
  await expect(deleteItem.locator('svg')).toHaveCSS('color', await tokenColour('--danger'));
  await expect(menuItem('copy')).not.toHaveCSS('color', await tokenColour('--danger'));
  // Publish to Swarm carries the specification's Swarm icon, as it is.
  await expect(menuItem('publish').locator('svg')).toHaveCount(0);
  expect(await specIconIn(menuItem('publish'))).toEqual(specIcon('swarm'));
  // The menu is the page's own (the kit's), drawn whole inside the window:
  // the table's rounded edge does not clip it.
  const placed = await filesPage.locator('.dp-menu').evaluate((n) => {
    const r = n.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.bottom - 6);
    return {
      inside: r.top >= 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
      onTop: n.contains(hit),
    };
  });
  expect(placed).toEqual({ inside: true, onTop: true });
  // Escape closes it, as it closes the page's dropdowns; so does a click elsewhere.
  await filesPage.keyboard.press('Escape');
  await expect(filesPage.locator('.dp-menu')).toHaveCount(0);
  await expect(sharedRow.locator('[data-test="files-more"]')).toHaveAttribute('aria-expanded', 'false');
  await openMenu(sharedRow);
  await filesPage.locator('.dp-h1').click();
  await expect(filesPage.locator('.dp-menu')).toHaveCount(0);
  // One menu at a time: another row's replaces it. (The lower row's first:
  // a menu hangs over the rows beneath its own.) A dApp's private file is
  // not published from here, and one of the development realm is not copied
  // to Shared either (§10.8): Copy and Delete.
  await openMenu(privateRow);
  await expect(menuItems).toHaveText(['Copy', 'Delete']);
  await openMenu(sharedRow);
  await expect(menuItems).toHaveText(['Publish to Swarm', 'Copy', 'Delete']);
  await expect(privateRow.locator('[data-test="files-more"]')).toHaveAttribute('aria-expanded', 'false');
  await filesPage.keyboard.press('Escape');
  // While the Swarm node does not run, the page offers no publish to it.
  await standInNodes(electronApp, { swarm: null, radicle: { repos: [] } });
  await lookAgain(filesPage);
  await expect(async () => {
    await filesPage.keyboard.press('Escape');
    await openMenu(sharedRow);
    await expect(menuItems).toHaveText(['Copy', 'Delete'], { timeout: 500 });
  }).toPass();
  await filesPage.keyboard.press('Escape');
  // The inspector's facts are on the file's name.
  await expect(privateRow.locator('td:nth-child(2) .dp-name-text')).toHaveAttribute('title', /^text\/plain\nCID \w+\nAdded /);
  // Export asks which: all the files, and the ones shown while a filter or
  // the search leaves fewer.
  await filesPage.locator('[data-test="files-export"]').click();
  await expect(filesPage.locator('.dp-menu .dp-menu-i')).toHaveText(['All 2 files']);
  await filesPage.keyboard.press('Escape');
  await expect(filesPage.locator('.dp-menu')).toHaveCount(0);
  await filesPage.locator('[data-test="files-search"]').fill('p.tx');
  await expect(rows).toHaveCount(1);
  await filesPage.locator('[data-test="files-export"]').click();
  await expect(filesPage.locator('.dp-menu .dp-menu-i')).toHaveText(['All 2 files', 'The 1 file shown']);
  await filesPage.keyboard.press('Escape');
  await filesPage.locator('[data-test="files-search"]').fill('');
  await expect(rows).toHaveCount(2);
  // Delete, in the row's menu: it asks first, naming the file (and, for a
  // shared one, that dApps reading it will see it go); Cancel keeps the file.
  await filesPage.evaluate(() => {
    window.__confirms = [];
    window.__confirmAnswer = false;
    window.confirm = (text) => {
      window.__confirms.push(text);
      return window.__confirmAnswer;
    };
  });
  await openMenu(sharedRow);
  await deleteItem.click();
  await expect(filesPage.locator('.dp-menu')).toHaveCount(0);
  await expect
    .poll(() => filesPage.evaluate(() => window.__confirms))
    .toEqual([
      'Delete shared-check.json? This cannot be undone. dApps reading a shared file will see it disappear.',
    ]);
  await expect(rows).toHaveCount(2);
  await filesPage.evaluate(() => {
    window.__confirmAnswer = true;
  });
  await openMenu(privateRow);
  await deleteItem.click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('shared-check.json');
  expect((await filesPage.evaluate(() => window.__confirms))[1]).toBe('Delete p.txt? This cannot be undone.');
  // The file is gone from the pool, for its dApp too, and the removal is in the log.
  expect(
    await evalInGuest(
      window,
      url,
      'window.dapp.files.stat({ name: "p.txt" }).then(() => "there", (e) => e.data && e.data.reason)'
    )
  ).toBe('not_found');
  await expect(filesPage.locator('[data-test="files-dev-usage"]')).toHaveText('DEV1 file · 7 B');
});

test('files: Add is green; a row’s Copy puts the file on the clipboard; Publish to Swarm stages it for freedom://publish, Cancel discards it and Publish records it', async ({
  electronApp,
  window,
}, testInfo) => {
  await allowRealHttp(electronApp);
  const url = `http://files.localhost:${port}/`;
  const key = `dev:files:${port}`;
  await addDapp(electronApp, window, url, [{ id: 'files:own' }]);
  await evalInGuest(
    window,
    url,
    'window.__w = Promise.all([window.dapp.files.write({ name: "p.txt", data: "kept private", type: "text/plain", visibility: "private" }), window.dapp.files.write({ name: "s.json", data: "{\\"a\\":1}", type: "application/json" })]).then(() => "ok", (e) => e.code); "sent"'
  );
  await expect.poll(() => evalInGuest(window, url, 'window.__w')).toBe('ok');

  // Nothing here leaves the machine or touches the host's own state: the
  // clipboard is a recorder, the Add dialog answers with a file of this
  // test's, and the node is a stub that takes the upload from the stream and
  // answers a reference. No Swarm node is asked for anything.
  const REF = 'c0ffee'.repeat(10) + 'abcd';
  const REF2 = 'decade'.repeat(10) + 'ef01';
  const userFile = testInfo.outputPath('mine.txt');
  fs.writeFileSync(userFile, 'mine');
  await electronApp.evaluate(
    ({ clipboard, dialog, ipcMain }, { file, refs }) => {
      const req = process.mainModule.require;
      const at = (rel) => req('path').join(process.cwd(), rel);
      globalThis.__fileCopies = [];
      globalThis.__textCopies = [];
      clipboard.write = async (items) => {
        for (const item of items) {
          const entry = {};
          for (const type of item.types)
            entry[type] = Buffer.from(await (await item.getType(type)).arrayBuffer()).toString('base64');
          globalThis.__fileCopies.push(entry);
        }
      };
      clipboard.writeText = async (text) => {
        globalThis.__textCopies.push(text);
      };
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
      globalThis.__publishReady = false;
      ipcMain.removeHandler('swarm:setup-get-state');
      ipcMain.handle('swarm:setup-get-state', () => ({
        readiness: globalThis.__publishReady
          ? { ok: true }
          : { ok: false, key: 'storage-pending', message: 'Storage is still reaching the network.' },
      }));
      globalThis.__uploads = [];
      const bee = req(at('src/main/swarm/swarm-service.js')).getBee();
      bee.stamp.getAll = async () => [
        {
          batchID: { toHex: () => 'ab'.repeat(32) },
          usable: true,
          remainingSize: { toBytes: () => 1e9 },
          duration: { toSeconds: () => 86400 },
        },
      ];
      bee.file.upload = async (batchId, stream, name, options) => {
        const chunks = [];
        for await (const chunk of stream) chunks.push(chunk);
        const text = Buffer.concat(chunks).toString();
        globalThis.__uploads.push({ batchId, name, text, contentType: options.contentType });
        // A publish is pinned (publish-service.js): the stood-in node holds it from here on.
        const ref = refs[globalThis.__uploads.length - 1];
        globalThis.__nodes.swarm.pins.push({ ref, name, text });
        return { reference: { toHex: () => ref }, tagUid: undefined };
      };
    },
    { file: userFile, refs: [REF, REF2] }
  );
  // The Swarm node runs and holds nothing yet; the Radicle node does not run.
  await standInNodes(electronApp, { swarm: { pins: [] }, radicle: null });
  // What main holds of the plaintext copies: how many are staged, the file
  // the clipboard names, and every file in the profile's temp area.
  const copies = () =>
    electronApp.evaluate(({ app }) => {
      const req = process.mainModule.require;
      const fsm = req('fs');
      const pathm = req('path');
      const { plainCopies } = req(pathm.join(process.cwd(), 'src/main/dapps/plain-copies.js'));
      const root = pathm.join(app.getPath('userData'), 'tmp');
      const walk = (d) =>
        fsm.existsSync(d)
          ? fsm
              .readdirSync(d, { withFileTypes: true })
              .flatMap((x) => (x.isDirectory() ? walk(pathm.join(d, x.name)) : [pathm.join(d, x.name)]))
          : [];
      const clip = plainCopies.clipboardPath();
      return {
        staged: plainCopies.size(),
        clipboard: clip && {
          name: pathm.basename(clip),
          text: fsm.readFileSync(clip, 'utf8'),
          mode: fsm.statSync(clip).mode & 0o777,
          inTemp: !pathm.relative(root, clip).startsWith('..'),
        },
        files: walk(root)
          .filter((f) => pathm.relative(root, f).startsWith('dapp-files-'))
          .map((f) => pathm.basename(f))
          .sort(),
      };
    });

  await navigate(window, 'freedom://files');
  const filesPage = await pageFor(electronApp, '/pages/files.html');
  // Every folder open: the shared file in Shared, the private one in its dApp's.
  await openFolders(filesPage);
  const rows = filesPage.locator('[data-test="files-row"]');
  await expect(rows).toHaveCount(2);
  const pinRows = filesPage.locator('[data-test="files-pin-row"]');
  await expect(pinRows).toHaveCount(0);
  const rowOf = (name) => rows.filter({ hasText: name });
  const more = (name) => rowOf(name).locator('[data-test="files-more"]');
  const item = (id) => filesPage.locator(`.dp-menu [data-test="files-row-${id}"]`);
  const whereOf = (name) => rowOf(name).locator('[data-test="files-location-cell"]');
  const tokenColour = (page, name) =>
    page.evaluate((token) => {
      const probe = document.createElement('span');
      probe.style.color = `var(${token})`;
      document.body.appendChild(probe);
      const colour = getComputedStyle(probe).color;
      probe.remove();
      return colour;
    }, name);

  // Add and Export: plain toolbar buttons, drawn alike in both themes.
  const add = filesPage.locator('[data-test="files-add"]');
  const exportBtn = filesPage.locator('[data-test="files-export"]');
  const paint = (button) =>
    button.evaluate((n) => {
      const s = getComputedStyle(n);
      return {
        ink: s.color,
        icon: getComputedStyle(n.querySelector('svg')).stroke,
        border: s.borderTopColor,
        ground: s.backgroundColor,
      };
    });
  const greens = [];
  const startTheme = await filesPage.evaluate(() => document.documentElement.dataset.theme || '');
  for (const theme of ['dark', 'light']) {
    await filesPage.evaluate((t) => {
      document.documentElement.dataset.theme = t;
    }, theme);
    // Add and Export are drawn alike, in the toolbar buttons' own ink: no green, no accent.
    const green = await tokenColour(filesPage, '--success');
    const [a, e] = [await paint(add), await paint(exportBtn)];
    expect([theme, a.ink, a.icon]).toEqual([theme, e.ink, e.icon]);
    expect([theme, a.border, a.ground]).toEqual([theme, e.border, e.ground]);
    expect(a.ink).not.toBe(green);
    greens.push(green);
  }
  expect(greens[0]).not.toBe(greens[1]);
  await filesPage.evaluate((t) => {
    if (t) document.documentElement.dataset.theme = t;
    else delete document.documentElement.dataset.theme;
  }, startTheme);

  // Add (the OS dialog stubbed): the file is the user's, in Shared.
  await add.click();
  await expect(rows).toHaveCount(3);
  await expect(rowOf('mine.txt')).toHaveAttribute('data-author', 'user');
  // The log names the file the pick added, and the line folds with nothing.
  const added = await electronApp.evaluate(() => {
    const req = process.mainModule.require;
    const activity = req(req('path').join(process.cwd(), 'src/main/dapps/activity-log.js'));
    return activity
      .currentSession()
      .rows.filter((r) => r.kind === 'change' && r.event === 'files-added')
      .map((r) => [r.detail.name, r.detail.files, r.count || 1]);
  });
  expect(added).toEqual([['mine.txt', 1, 1]]);
  // It is in the pool, not the development pool: no DEV tag after its name,
  // where the test dApp's two files have one.
  await expect(rowOf('mine.txt')).toHaveAttribute('data-realm', 'web');
  await expect(rowOf('mine.txt').locator('[data-test="files-row-dev"]')).toHaveCount(0);
  await expect(rowOf('mine.txt').locator('.dapps-dev-tag')).toHaveCount(0);
  await expect(rowOf('mine.txt').locator('td:nth-child(2)')).toHaveText('mine.txt');
  for (const name of ['p.txt', 's.json']) {
    await expect(rowOf(name)).toHaveAttribute('data-realm', 'dev');
    await expect(rowOf(name).locator('td:nth-child(2) [data-test="files-row-dev"]')).toHaveText('DEV');
    await expect(rowOf(name).locator('td:nth-child(2)')).toHaveText(`${name}DEV`);
  }
  await expect(rows.locator('[data-test="files-row-dev"]')).toHaveCount(2);
  // The folder of a `dev:` dApp has the tag after its name too.
  await expect(
    filesPage.locator(`[data-test="files-folder"][data-folder="dapp:${key}"] td.name`)
  ).toHaveText('Files checkDEV');
  // A dApp's folder has no Author: its name is the link to the dApp's details
  // page, underlined with the arrow after it on hover, and opening the page
  // leaves the folder as it is.
  const dappFolder = filesPage.locator(`[data-test="files-folder"][data-folder="dapp:${key}"]`);
  await expect(dappFolder.locator('td').nth(2)).toHaveText('');
  await expect(dappFolder.locator('[data-test="files-author-cell"]')).toHaveCount(0);
  const folderLink = dappFolder.locator('[data-test="files-folder-link"]');
  await expect(folderLink).toHaveAttribute('title', 'Files check (DEV)');
  await expect(folderLink.locator('.dp-fname')).toHaveText('Files check');
  await expect(folderLink.locator('.dp-who-go')).toBeHidden();
  await folderLink.hover();
  await expect(folderLink.locator('.dp-who-go')).toBeVisible();
  expect(await folderLink.locator('.dp-fname').evaluate((n) => getComputedStyle(n).textDecorationLine)).toBe(
    'underline'
  );
  const openBefore = await dappFolder.getAttribute('data-open');
  await folderLink.click();
  const detailsPage = await pageFor(electronApp, '/pages/dapps.html');
  await expect(detailsPage.locator('#d-key')).toHaveText(key);
  await window.evaluate(() => {
    const wv = [...document.querySelectorAll('webview')].find((w) => /\/pages\/files\.html/.test(w.getURL()));
    document.querySelector(`.tab[data-tab-id="${wv.dataset.tabId}"]`).click();
  });
  await expect(dappFolder).toHaveAttribute('data-open', openBefore);
  await filesPage.mouse.move(0, 0);
  // Its Author cell is a person and the word "User": no link and no arrow.
  // The icon is the size of a dApp's, so the words line up down the column.
  const userCell = rowOf('mine.txt').locator('[data-test="files-author-cell"]');
  await expect(userCell).toHaveText('User');
  await expect(userCell).toHaveAttribute('data-who', 'user');
  await expect(userCell.locator('.dp-mini svg circle')).toHaveCount(1);
  for (const absent of ['a', '.dp-who-go', '[title]', 'img']) await expect(userCell.locator(absent)).toHaveCount(0);
  const authorBox = (name) =>
    rowOf(name)
      .locator('[data-test="files-author-cell"]')
      .evaluate((td) => {
        const cell = td.getBoundingClientRect();
        const icon = td.querySelector('.dp-mini').getBoundingClientRect();
        const word = td.querySelector('.dp-who-word').getBoundingClientRect();
        return [icon.width, icon.height, icon.left - cell.left, word.left - cell.left];
      });
  const userBox = await authorBox('mine.txt');
  expect(userBox.slice(0, 2)).toEqual([18, 18]);
  expect(await authorBox('s.json')).toEqual(userBox);
  await expect(rowOf('s.json').locator('.dp-who-word')).toHaveText('dApp');
  await expect(rowOf('mine.txt').locator('.dp-ficon')).toHaveAttribute('data-kind', 'text');
  await expect(rowOf('s.json').locator('.dp-ficon')).toHaveAttribute('data-kind', 'code');
  await expect(rowOf('s.json').locator('[data-test="files-author-link"]')).toHaveAttribute(
    'title',
    'Files check (DEV)'
  );
  await expect(rowOf('mine.txt')).toHaveClass(/dp-child/);
  expect(
    await filesPage
      .locator('#files-table tbody tr')
      .evaluateAll((list) => list.map((tr) => tr.dataset.folder || tr.dataset.name || tr.textContent))
  ).toEqual(['shared', 'mine.txt', 's.json', 'swarm', 'Empty', 'radicle', 'Radicle node is not running', `dapp:${key}`, 'p.txt']);
  await more('mine.txt').click();
  await expect(filesPage.locator('.dp-menu .dp-menu-i')).toHaveText(['Publish to Swarm', 'Copy', 'Delete']);
  await expect(item('mark')).toHaveCount(0);
  await expect(item('publish')).toBeEnabled();
  await expect(item('copy')).toBeEnabled();
  await filesPage.screenshot({ path: testInfo.outputPath('files-row-menu.png'), fullPage: true });
  await filesPage.keyboard.press('Escape');

  // Copy: main writes a plaintext copy in the profile's temp area and names
  // it on the clipboard as a file (never as text); the row's button shows a
  // check for a moment. No path and no bytes come back to the page.
  await more('p.txt').click();
  await item('copy').click();
  await expect(filesPage.locator('.dp-menu')).toHaveCount(0);
  await expect(more('p.txt')).toHaveClass(/done/);
  await expect(more('p.txt')).toHaveAttribute('aria-label', 'p.txt copied');
  await expect(more('p.txt').locator('svg circle')).toHaveCount(0);
  await expect(more('p.txt')).not.toHaveClass(/done/, { timeout: 5000 });
  await expect(more('p.txt').locator('svg circle')).toHaveCount(3);
  let held = await copies();
  expect(held.clipboard).toEqual({
    name: 'p.txt',
    text: 'kept private',
    mode: process.platform === 'win32' ? held.clipboard.mode : 0o600,
    inTemp: true,
  });
  expect(held.files).toEqual(['p.txt']);
  const written = await electronApp.evaluate(() => globalThis.__fileCopies);
  expect(written).toHaveLength(1);
  const decoded = Object.values(written[0])
    .map((b64) => {
      const bytes = Buffer.from(b64, 'base64');
      return `${bytes.toString()}\n${bytes.toString('utf16le')}`;
    })
    .join('\n');
  // What went to the clipboard names the file; it is not the file's text.
  expect(decoded).toContain('p.txt');
  expect(decoded).not.toContain('kept private');
  expect(await electronApp.evaluate(() => globalThis.__textCopies)).toEqual([]);
  expect(
    await filesPage.evaluate((k) => window.freedomAPI.filesCopy({ realm: 'dev', author: k, name: 'nope.txt' }), key)
  ).toEqual({ ok: false, missing: true });
  // The next Copy replaces the copy the clipboard named.
  expect(
    await filesPage.evaluate((k) => window.freedomAPI.filesCopy({ realm: 'dev', author: k, name: 's.json' }), key)
  ).toEqual({ ok: true, name: 's.json', size: 7 });
  held = await copies();
  expect(held.clipboard).toMatchObject({ name: 's.json', text: '{"a":1}' });
  expect(held.files).toEqual(['s.json']);
  // Where the clipboard cannot take a file, the page is told, and no text is copied instead.
  await electronApp.evaluate(({ clipboard }) => {
    globalThis.__realWrite = clipboard.write;
    clipboard.write = async () => {
      throw new Error('no pasteboard');
    };
  });
  await filesPage.evaluate(() => {
    window.__alerts = [];
    window.alert = (message) => window.__alerts.push(message);
  });
  await more('p.txt').click();
  await item('copy').click();
  await expect
    .poll(() => filesPage.evaluate(() => window.__alerts))
    .toEqual(['This file could not be put on the clipboard. Use Export instead.']);
  await expect(more('p.txt')).not.toHaveClass(/done/);
  expect(await electronApp.evaluate(() => globalThis.__textCopies)).toEqual([]);
  expect((await copies()).files).toEqual(['s.json']);
  await electronApp.evaluate(({ clipboard }) => {
    clipboard.write = globalThis.__realWrite;
  });

  // Publish to Swarm: freedom://publish opens in a new tab with the file
  // already chosen, in the place its text view uses. Nothing is uploaded.
  // (A file in Shared: a dApp's private file is copied to Shared first.)
  await more('p.txt').click();
  await expect(filesPage.locator('.dp-menu .dp-menu-i')).toHaveText(['Copy', 'Delete']);
  await filesPage.keyboard.press('Escape');
  await more('mine.txt').click();
  await item('publish').click();
  const publish = await pageFor(electronApp, '/pages/publish.html');
  const staged = publish.locator('[data-test="publish-staged"]');
  await expect(staged).toBeVisible();
  await expect(publish.locator('#publish-staged-name')).toHaveText('mine.txt');
  await expect(publish.locator('#publish-staged-size')).toHaveText('4 B');
  await expect(staged.locator('button')).toHaveText(['Publish', 'Cancel']);
  await publish.screenshot({ path: testInfo.outputPath('publish-staged.png'), fullPage: true });
  for (const hidden of ['#publish-actions', '#publish-text-input', '#publish-progress', '#publish-result', '#publish-error'])
    await expect(publish.locator(hidden)).toBeHidden();
  await expect(publish.locator('#publish-history-list')).toHaveText('No publishes yet');
  expect(await electronApp.evaluate(() => globalThis.__uploads)).toEqual([]);
  held = await copies();
  expect(held.staged).toBe(1);
  expect(held.files).toEqual(['mine.txt', 's.json']);
  // The id was read and left the page's address; it is in no element of the page.
  await expect.poll(() => publish.url()).not.toContain('staged');
  expect(await publish.evaluate(() => /[0-9a-f]{64}/.test(document.body.innerHTML))).toBe(false);
  // The file's row is unchanged: staging is not publishing.
  await expect(rowOf('mine.txt')).toHaveAttribute('data-location', '');
  await expect(pinRows).toHaveCount(0);

  // Cancel: back to the three action cards, and the staged copy is deleted.
  await publish.locator('#publish-staged-cancel').click();
  await expect(staged).toBeHidden();
  await expect(publish.locator('#publish-actions')).toBeVisible();
  await expect(publish.locator('#publish-actions .publish-action-card')).toHaveCount(3);
  await expect.poll(async () => (await copies()).staged).toBe(0);
  expect((await copies()).files).toEqual(['s.json']);
  expect(await electronApp.evaluate(() => globalThis.__uploads)).toEqual([]);

  // Sent again: the publish page's tab is reused. Publish runs the page's
  // readiness check first; not ready, nothing is uploaded and the file waits.
  await more('mine.txt').click();
  await item('publish').click();
  await expect(staged).toBeVisible();
  await expect(publish.locator('#publish-staged-name')).toHaveText('mine.txt');
  expect(electronApp.windows().filter((w) => w.url().includes('/pages/publish.html'))).toHaveLength(1);
  await publish.locator('#publish-staged-submit').click();
  await expect(publish.locator('#publish-error-text')).toHaveText('Storage is still reaching the network.');
  expect(await electronApp.evaluate(() => globalThis.__uploads)).toEqual([]);
  expect((await copies()).staged).toBe(1);
  await publish.locator('#publish-error-retry').click();
  await expect(staged).toBeVisible();

  // Ready: Publish uploads the staged copy (to the stub), shows the result,
  // writes the history entry by the file's name and deletes the copy.
  await electronApp.evaluate(() => {
    globalThis.__publishReady = true;
  });
  await publish.locator('#publish-staged-submit').click();
  await expect(publish.locator('#publish-result')).toBeVisible();
  await expect(publish.locator('#publish-result-url')).toHaveText(`bzz://${REF}`);
  await expect(publish.locator('#publish-result-ref')).toHaveText(REF);
  expect(await electronApp.evaluate(() => globalThis.__uploads)).toEqual([
    { batchId: 'ab'.repeat(32), name: 'mine.txt', text: 'mine', contentType: 'text/plain' },
  ]);
  await expect(publish.locator('.publish-history-item-name')).toHaveText(/mine\.txt$/);
  await expect(publish.locator('.publish-history-item-status')).toHaveText('completed');
  held = await copies();
  expect(held.staged).toBe(0);
  expect(held.files).toEqual(['s.json']);

  // The file in the pool is on Swarm now: the node is asked again for the
  // new record and the explorer redraws by itself, with the specification's
  // Swarm icon in Location, which is the node's own answer.
  await expect(rowOf('mine.txt')).toHaveAttribute('data-location', 'swarm');
  const onSwarm = whereOf('mine.txt').locator('.dp-place[data-place="swarm"]');
  await expect(onSwarm).toHaveAttribute('aria-label', 'On Swarm');
  await expect(onSwarm).toHaveAttribute('title', 'On Swarm');
  await expect(onSwarm).not.toHaveClass(/off/);
  expect(await specIconIn(onSwarm)).toEqual(specIcon('swarm'));
  await expect(whereOf('mine.txt').locator('.dp-place')).toHaveCount(1);
  await expect(whereOf('mine.txt')).toHaveText('');
  await expect(rowOf('mine.txt').locator('td:nth-child(2) .dp-name-text')).toHaveAttribute(
    'title',
    new RegExp(`Swarm ${REF} \\(verified by Freedom\\)`)
  );
  expect(
    await filesPage.evaluate(async () => {
      const f = (await window.freedomAPI.filesList()).items.find((x) => x.name === 'mine.txt');
      return [f.publications.swarm.ref, f.publications.swarm.verified];
    })
  ).toEqual([REF, true]);
  // The node's copy is an entry of the Swarm folder: the same file, by the
  // name it was published under, with the user as its author. It is in
  // Shared already, so its menu has no Copy to Shared.
  await expect(pinRows).toHaveCount(1);
  await expect(pinRows).toHaveAttribute('data-ref', REF);
  await expect(pinRows).toHaveAttribute('data-name', 'mine.txt');
  await expect(pinRows).toHaveAttribute('data-author', 'user');
  await expect(pinRows).toHaveAttribute('data-location', 'swarm');
  await expect(pinRows.locator('.dp-name-text')).toHaveAttribute('title', `bzz://${REF}/`);
  await pinRows.locator('[data-test="files-more"]').click();
  await expect(filesPage.locator('.dp-menu .dp-menu-i')).toHaveText(['Open', 'Copy', 'Delete']);
  await filesPage.keyboard.press('Escape');
  // Once the node holds the file, Publish to Swarm is not offered for it again.
  await more('mine.txt').click();
  await expect(filesPage.locator('.dp-menu .dp-menu-i')).toHaveText(['Copy', 'Delete']);
  await filesPage.keyboard.press('Escape');
  // The Filter is one flat list. Swarm finds the file by its Location icon
  // (the pin it is tied to is not listed apart); each mark of Files is a place.
  const filter = filesPage.locator('[data-test="files-filter"]');
  const pick = async (value) => {
    await filter.click();
    await filesPage.locator(`.dp-menu .dp-menu-i[data-value="${value}"]`).click();
  };
  await pick('place:swarm');
  await expect(filter).toHaveText('FilterSwarm');
  await expect(filesPage.locator('#files-table')).toHaveAttribute('data-view', 'flat');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('mine.txt');
  await expect(pinRows).toHaveCount(0);
  await expect(filesPage.locator('[data-test="files-folder"]')).toHaveCount(0);
  await pick('place:private');
  await expect(filter).toHaveAttribute('data-place', 'private');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('p.txt');
  await pick('place:shared');
  await expect(rows).toHaveCount(2);
  await expect(rows.locator('td:nth-child(2) .dp-name-text')).toHaveText(['mine.txt', 's.json']);
  // With an author too: the user's one file is shared, as the dApp's other
  // is; nothing of the user's is private.
  await pick('author:user');
  await expect(filter).toHaveText('FilterUser · Files (shared)');
  await expect(filter).toHaveAttribute('data-author', 'user');
  await expect(filter).toHaveAttribute('data-place', 'shared');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('mine.txt');
  await pick('place:private');
  await expect(filter).toHaveText('FilterUser · Files (private)');
  await expect(rows).toHaveCount(0);
  await pick(`author:${key}`);
  await expect(filter).toHaveText('FilterFiles check · Files (private)');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('p.txt');
  await pick('');
  await expect(filter).toHaveText('FilterAll');
  await expect(filter).toHaveAttribute('data-author', '');
  await expect(filter).toHaveAttribute('data-place', '');
  // The folders again, open as they were left.
  await expect(filesPage.locator('#files-table')).toHaveAttribute('data-view', 'folders');
  await expect(rows).toHaveCount(3);
  await expect(pinRows).toHaveCount(1);
  // The dApp's shared file, published too. In one flat list (the search),
  // Location sorts what a node holds first, then what is in Files alone.
  await more('s.json').click();
  await item('publish').click();
  await expect(publish.locator('#publish-staged-name')).toHaveText('s.json');
  await publish.locator('#publish-staged-submit').click();
  await expect(publish.locator('#publish-result')).toBeVisible();
  await expect(rowOf('s.json')).toHaveAttribute('data-location', 'swarm');
  await expect(pinRows).toHaveCount(2);
  // The Swarm entry's author is who published it: the user, on
  // freedom://publish, though the file in Files is the dApp's.
  await expect(pinRows.filter({ hasText: 's.json' })).toHaveAttribute('data-author', 'user');
  await expect(rowOf('s.json')).toHaveAttribute('data-author', key);
  await filesPage.locator('[data-test="files-search"]').fill('.');
  await expect(rows).toHaveCount(3);
  await filesPage.locator('.dp-th[data-sort="location"]').click();
  expect(await rows.locator('td:nth-child(2) .dp-name-text').allTextContents()).toEqual(['mine.txt', 's.json', 'p.txt']);
  await filesPage.locator('.dp-th[data-sort="location"]').click();
  await filesPage.locator('.dp-th[data-sort="location"]').click();
  await expect(filesPage.locator('th[aria-sort]')).toHaveCount(0);
  await filesPage.locator('[data-test="files-search"]').fill('');
  await expect(pinRows).toHaveCount(2);
  // The explorer's tab to the front, for a picture of it in both themes.
  await window.evaluate(() => {
    const wv = [...document.querySelectorAll('webview')].find((w) => /\/pages\/files\.html/.test(w.getURL()));
    document.querySelector(`.tab[data-tab-id="${wv.dataset.tabId}"]`).click();
  });
  await more('p.txt').click();
  for (const theme of ['dark', 'light']) {
    await filesPage.evaluate((t) => {
      document.documentElement.dataset.theme = t;
    }, theme);
    await filesPage.screenshot({
      path: testInfo.outputPath(`files-published-${theme}.png`),
      fullPage: true,
    });
  }
  await filesPage.evaluate((t) => {
    if (t) document.documentElement.dataset.theme = t;
    else delete document.documentElement.dataset.theme;
  }, startTheme);
  await filesPage.keyboard.press('Escape');
  // The session log has what the user did, in words.
  const log = await electronApp.evaluate(() => {
    const req = process.mainModule.require;
    const activity = req(req('path').join(process.cwd(), 'src/main/dapps/activity-log.js'));
    return activity
      .currentSession()
      .rows.filter((r) => r.kind === 'change' && /^file-(copied|published)$/.test(r.event))
      .map((r) => [r.event, r.detail.name, r.detail.mark || r.detail.provider]);
  });
  expect(log).toEqual([
    ['file-copied', 'p.txt', 'private'],
    ['file-copied', 's.json', 'shared'],
    ['file-published', 'mine.txt', 'swarm'],
    ['file-published', 's.json', 'swarm'],
  ]);

  // An id that names nothing (used, cancelled, expired, made up) shows no
  // staged view; the files page cannot look one up or publish it.
  await publish.locator('#publish-another').click();
  await expect(publish.locator('#publish-actions')).toBeVisible();
  await publish.evaluate(() => {
    window.location.hash = `staged/${'f'.repeat(64)}`;
  });
  await expect.poll(() => publish.url()).not.toContain('staged');
  await expect(staged).toBeHidden();
  await expect(publish.locator('#publish-actions')).toBeVisible();
  expect(
    await filesPage.evaluate(() =>
      window.freedomAPI.swarm.stagedInfo('f'.repeat(64)).then(
        () => 'answered',
        (e) => e.message
      )
    )
  ).toMatch(/only available on freedom:\/\/publish/);
  expect(
    await publish.evaluate(() =>
      window.freedomAPI.filesStagePublish({ name: 'p.txt' }).then(
        () => 'answered',
        (e) => e.message
      )
    )
  ).toMatch(/only available on freedom:\/\/dapps and freedom:\/\/files/);
  expect((await electronApp.evaluate(() => globalThis.__uploads)).map((u) => u.name)).toEqual(['mine.txt', 's.json']);
});

test('files: the folders of the Swarm and Radicle nodes: what each holds now and who put it there; a node that is not running; Open, Copy, Copy to Shared and Delete on an entry; an author’s icon opens its details page', async ({
  electronApp,
  window,
}, testInfo) => {
  test.setTimeout(120000);
  await allowRealHttp(electronApp);
  const radicleUrl = `http://radicle.localhost:${port}/`;
  const radicleKey = `dev:radicle:${port}`;
  const filesUrl = `http://files.localhost:${port}/`;
  const filesKey = `dev:files:${port}`;
  await addDapp(electronApp, window, radicleUrl, [{ id: 'radicle:node' }]);
  await addDapp(electronApp, window, filesUrl, [{ id: 'files:own' }]);
  await evalInGuest(
    window,
    filesUrl,
    'window.__w = window.dapp.files.write({ name: "notes.md", data: "# notes", type: "text/markdown" }).then(() => "ok", (e) => e.code); "sent"'
  );
  await expect.poll(() => evalInGuest(window, filesUrl, 'window.__w')).toBe('ok');

  // No node is run or asked for anything, and nothing leaves the machine:
  // both nodes are stood in for (what each holds, an unpin, a download, an
  // unseed), the seed records are written to the profile's own store, and
  // the clipboard is a recorder.
  const NAMED = 'rad:z3gqcJUoA1n9HaHKufZs5FCSGazv5';
  const UNNAMED = 'rad:z4V1sjrXqjvFdnCUbxPFqd5p4DtH5';
  const BY_HAND = 'rad:z2u2CP3ZJzB7ZqE8jHrau19yjcfCQ';
  const REPOS = [{ rid: NAMED, name: 'heartwood' }, { rid: UNNAMED }, { rid: BY_HAND, name: 'by-hand' }];
  const ref = (pair) => pair.repeat(32);
  const SITE = 'https://press.example';
  const PINS = [
    // Published on freedom://publish, by the user.
    { ref: ref('a1'), name: 'photo.txt', origin: 'freedom://publish', text: 'a picture' },
    // A folder of files a site that was never added published.
    { ref: ref('b2'), name: 'press-site', type: 'directory', origin: SITE, size: 2048 },
    // Published by the dev dApp.
    { ref: ref('c3'), name: 'report.txt', origin: filesKey, text: 'a report' },
    // The host's own publish, which the node no longer gives.
    { ref: ref('d4'), name: 'lost.bin', origin: 'freedom://publish', size: 3 },
    // Pinned outside Freedom: one file, a folder of files, and a lone chunk.
    { ref: ref('e5'), outside: true, files: ['readme.txt'], text: 'read me' },
    { ref: ref('f6'), outside: true, files: ['a.txt', 'b.txt'] },
    { ref: ref('07'), outside: true },
  ];
  await electronApp.evaluate(
    ({ clipboard }, { key, named, unnamed }) => {
      const req = process.mainModule.require;
      const rp = req(req('path').join(process.cwd(), 'src/main/radicle/radicle-permissions.js'));
      rp.recordSeed(key, named);
      rp.recordSeed(key, unnamed);
      globalThis.__textCopies = [];
      clipboard.writeText = async (text) => {
        globalThis.__textCopies.push(text);
      };
      // What the chrome is asked to open is recorded; no page is loaded.
      globalThis.__opened = [];
    },
    { key: radicleKey, named: NAMED, unnamed: UNNAMED }
  );
  const seedsInMain = () =>
    electronApp.evaluate((_electron, key) => {
      const req = process.mainModule.require;
      return req(req('path').join(process.cwd(), 'src/main/radicle/radicle-permissions.js')).listSeeds(key);
    }, radicleKey);
  expect(await seedsInMain()).toEqual([NAMED, UNNAMED]);
  await standInNodes(electronApp, { swarm: null, radicle: null });

  await navigate(window, 'freedom://files');
  const filesPage = await pageFor(electronApp, '/pages/files.html');
  const table = filesPage.locator('#files-table');
  const fileRows = filesPage.locator('[data-test="files-row"]');
  const pinRows = filesPage.locator('[data-test="files-pin-row"]');
  const repoRows = filesPage.locator('[data-test="files-repo-row"]');
  const folderOf = (id) => filesPage.locator(`[data-test="files-folder"][data-folder="${id}"]`);
  const pin = (pair) => filesPage.locator(`[data-test="files-pin-row"][data-ref="${ref(pair)}"]`);
  const repo = (rid) => filesPage.locator(`[data-test="files-repo-row"][data-rid="${rid}"]`);
  const nameOf = (row) => row.locator('td').nth(1);
  const nameText = (row) => nameOf(row).locator('.dp-name-text');
  const authorOf = (row) => row.locator('[data-test="files-author-cell"]');
  const whereOf = (row) => row.locator('[data-test="files-location-cell"] .dp-place');
  // Each row of the table, as one word: a folder's id, an entry's name, a note's line.
  const drawn = () =>
    filesPage
      .locator('#files-table tbody tr')
      .evaluateAll((list) => list.map((tr) => tr.dataset.folder || tr.dataset.name || tr.textContent));
  const namesIn = (rows) => rows.evaluateAll((list) => list.map((tr) => tr.dataset.name));
  const tokenColour = (name) =>
    filesPage.evaluate((token) => {
      const probe = document.createElement('span');
      probe.style.color = `var(${token})`;
      document.body.appendChild(probe);
      const colour = getComputedStyle(probe).color;
      probe.remove();
      return colour;
    }, name);

  // The page opens on its folders, every one closed: Shared, then one for
  // each node. (Neither dApp has a private file: no folder of a dApp's.)
  await expect(table).toHaveAttribute('data-view', 'folders');
  expect(await drawn()).toEqual(['shared', 'swarm', 'radicle']);
  await expect(filesPage.locator('[data-test="files-folder"] .dp-fname')).toHaveText(['Shared', 'Swarm', 'Radicle']);
  for (const id of ['shared', 'swarm', 'radicle']) {
    await expect(folderOf(id)).toHaveAttribute('data-open', 'false');
    await expect(folderOf(id).locator('[data-test="files-folder-twist"]')).toHaveAttribute('aria-expanded', 'false');
    await expect(folderOf(id).locator('[data-test="files-more"]')).toHaveCount(0);
  }
  await expect(folderOf('swarm').locator('[data-test="files-folder-twist"]')).toHaveAttribute('aria-label', 'Open Swarm');
  // A folder's icon: Shared's is the plain folder; a node's carries the
  // provider's own icon over its corner.
  await expect(folderOf('shared').locator('.dp-ficon')).toHaveAttribute('aria-label', 'Shared');
  await expect(folderOf('shared').locator('.dp-fbadge')).toHaveCount(0);
  for (const id of ['swarm', 'radicle']) {
    await expect(folderOf(id).locator('.dp-ficon')).toHaveAttribute('data-folder', id);
    expect(await specIconIn(folderOf(id).locator('.dp-fbadge'))).toEqual(specIcon(id));
  }
  // Shared says the size of what is in it; a node's folder says none.
  await expect(folderOf('shared').locator('[data-test="files-folder-size"]')).toHaveText('7 B');
  for (const id of ['swarm', 'radicle'])
    await expect(folderOf(id).locator('[data-test="files-folder-size"]')).toHaveText('');
  // A click anywhere on a folder's row opens it, and closes it again.
  await folderOf('shared').locator('.dp-fname').click();
  await expect(folderOf('shared')).toHaveAttribute('data-open', 'true');
  await expect(folderOf('shared').locator('[data-test="files-folder-twist"]')).toHaveAttribute('aria-label', 'Close Shared');
  expect(await drawn()).toEqual(['shared', 'notes.md', 'swarm', 'radicle']);
  await expect(fileRows).toHaveClass(/dp-child/);
  await folderOf('shared').locator('td').nth(4).click();
  expect(await drawn()).toEqual(['shared', 'swarm', 'radicle']);
  // The twist is a button: the keyboard opens the folder, and stays on it.
  await folderOf('shared').locator('[data-test="files-folder-twist"]').focus();
  await filesPage.keyboard.press('Enter');
  await expect(folderOf('shared')).toHaveAttribute('data-open', 'true');
  expect(
    await filesPage.evaluate(() => document.activeElement?.closest('tr')?.dataset.folder)
  ).toBe('shared');

  // Neither node runs: each folder is listed, empty, with the one line that
  // says so, in the provider's words. No node was listed from.
  await openFolders(filesPage);
  expect(await drawn()).toEqual([
    'shared',
    'notes.md',
    'swarm',
    'Swarm node is not running',
    'radicle',
    'Radicle node is not running',
  ]);
  await expect(filesPage.locator('[data-test="files-folder-note"]')).toHaveCount(2);
  expect((await nodesAsked(electronApp)).listings.radicle).toBe(0);
  // The line at the top counts files only.
  const usage = await filesPage.locator('[data-test="files-dev-usage"]').textContent();
  expect(usage).toBe('DEV1 file · 7 B');
  await expect(filesPage.locator('[data-test="files-usage"]')).toHaveText(/^0 files · 0 B of /);

  // Both nodes run. The page asks them again when it is looked at again:
  // the folders hold what each node holds now.
  await standInNodes(electronApp, { swarm: { pins: PINS }, radicle: { repos: REPOS } });
  await lookAgain(filesPage);
  await expect(pinRows).toHaveCount(6);
  await expect(repoRows).toHaveCount(3);
  await expect(filesPage.locator('[data-test="files-folder-note"]')).toHaveCount(0);
  // A lone chunk is no file and no folder of files: it is not listed.
  await expect(pin('07')).toHaveCount(0);
  expect((await namesIn(pinRows)).sort()).toEqual(
    ['photo.txt', 'press-site', 'report.txt', 'lost.bin', 'readme.txt', ref('f6')].sort()
  );
  // A heading sorts the entries inside each folder; the folders keep their order.
  await filesPage.locator('.dp-th[data-sort="name"]').click();
  expect(await drawn()).toEqual([
    'shared',
    'notes.md',
    'swarm',
    ref('f6'),
    'lost.bin',
    'photo.txt',
    'press-site',
    'readme.txt',
    'report.txt',
    'radicle',
    'by-hand',
    'heartwood',
    UNNAMED,
  ]);
  await filesPage.locator('.dp-th[data-sort="name"]').click();
  await filesPage.locator('.dp-th[data-sort="name"]').click();
  await expect(filesPage.locator('th[aria-sort]')).toHaveCount(0);
  // While no heading is chosen the folders of files and the repositories
  // come first in their folder.
  expect((await namesIn(pinRows)).slice(0, 2).sort()).toEqual(['press-site', ref('f6')].sort());
  await expect(filesPage.locator('[data-test="files-dev-usage"]')).toHaveText(usage);

  // The Swarm folder's entries. One the user published: the file's name
  // from the publish, the user as its author, when it was published and its
  // size, and the Swarm icon in Location, which is the node's own answer.
  const photo = pin('a1');
  await expect(photo).toHaveClass(/dp-child/);
  await expect(photo).toHaveAttribute('data-kind', 'pin');
  await expect(nameText(photo)).toHaveText('photo.txt');
  await expect(nameText(photo)).toHaveAttribute('title', `bzz://${ref('a1')}/`);
  await expect(nameOf(photo).locator('a')).toHaveCount(0);
  await expect(photo.locator('.dp-ficon')).toHaveAttribute('data-kind', 'text');
  await expect(authorOf(photo)).toHaveText('User');
  await expect(authorOf(photo)).toHaveAttribute('data-state', 'user');
  await expect(authorOf(photo).locator('[title]')).toHaveCount(0);
  await expect(photo).toHaveAttribute('data-location', 'swarm');
  await expect(whereOf(photo)).toHaveCount(1);
  await expect(whereOf(photo)).toHaveAttribute('data-place', 'swarm');
  await expect(whereOf(photo)).toHaveAttribute('aria-label', 'On Swarm');
  expect(await specIconIn(whereOf(photo))).toEqual(specIcon('swarm'));
  await expect(photo.locator('td').nth(4)).not.toHaveText('');
  await expect(photo.locator('td').nth(5)).toHaveText('9 B');
  // A folder of files a site that was never added published: the word dApp
  // with a grey question mark, no link, and the site's address "(not added)".
  const site = pin('b2');
  await expect(site.locator('.dp-ficon')).toHaveAttribute('data-kind', 'folder');
  await expect(site.locator('.dp-ficon')).toHaveAttribute('aria-label', 'Folder');
  await expect(site.locator('td').nth(5)).toHaveText('2 KB');
  await expect(authorOf(site)).toHaveAttribute('data-state', 'unknown');
  await expect(authorOf(site)).toHaveAttribute('data-who', 'dapp');
  await expect(authorOf(site).locator('.dp-who-word')).toHaveText('dApp');
  await expect(authorOf(site).locator('.dp-who')).toHaveAttribute('title', `${SITE} (not added)`);
  await expect(authorOf(site).locator('.dp-mini.unknown svg')).toHaveCount(1);
  for (const absent of ['a', '.dp-who-go', 'img']) await expect(authorOf(site).locator(absent)).toHaveCount(0);
  // The mark is greys alone: the question mark darker than its ground, in both themes.
  const startTheme = await filesPage.evaluate(() => document.documentElement.dataset.theme || '');
  for (const theme of ['dark', 'light']) {
    await filesPage.evaluate((t) => {
      document.documentElement.dataset.theme = t;
    }, theme);
    const greys = await authorOf(site)
      .locator('.dp-mini.unknown')
      .evaluate((n) => {
        const rgb = (c) => (c.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
        const [ground, ink] = [rgb(getComputedStyle(n).backgroundColor), rgb(getComputedStyle(n.querySelector('svg')).color)];
        const spread = (c) => Math.max(...c) - Math.min(...c);
        const light = (c) => c[0] + c[1] + c[2];
        return { spread: Math.max(spread(ground), spread(ink)), darker: light(ink) < light(ground) };
      });
    expect([theme, greys.spread <= 24, greys.darker]).toEqual([theme, true, true]);
    await filesPage.screenshot({ path: testInfo.outputPath(`files-folders-${theme}.png`), fullPage: true });
  }
  await filesPage.evaluate((t) => {
    if (t) document.documentElement.dataset.theme = t;
    else delete document.documentElement.dataset.theme;
  }, startTheme);
  // One a `dev:` dApp published: the dApp's link, named "(DEV)", and the DEV tag after the name.
  const report = pin('c3');
  await expect(report).toHaveAttribute('data-author', filesKey);
  await expect(report).toHaveAttribute('data-realm', 'dev');
  await expect(nameOf(report)).toHaveText('report.txtDEV');
  await expect(authorOf(report).locator('[data-test="files-author-link"]')).toHaveAttribute(
    'title',
    'Files check (DEV)'
  );
  // Pinned outside Freedom: the name its manifest gives the one file (a
  // folder of files: its reference), the user's, with no date and no size,
  // and "Added outside Freedom" on its author.
  const readme = pin('e5');
  await expect(nameText(readme)).toHaveText('readme.txt');
  await expect(authorOf(readme)).toHaveText('User');
  await expect(authorOf(readme).locator('.dp-who')).toHaveAttribute('title', 'Added outside Freedom');
  await expect(readme.locator('td').nth(4)).toHaveText('');
  await expect(readme.locator('td').nth(5)).toHaveText('');
  await expect(nameText(pin('f6'))).toHaveText(ref('f6'));
  await expect(pin('f6').locator('.dp-ficon')).toHaveAttribute('aria-label', 'Folder');
  await expect(authorOf(pin('f6')).locator('.dp-who')).toHaveAttribute('title', 'Added outside Freedom');

  // The Radicle folder: every repository the node seeds. One a dApp asked
  // to seed is that dApp's; one seeded by hand is the user's. Each by the
  // repository's own name where the node has one, else by its id.
  const named = repo(NAMED);
  await expect(named.locator('td')).toHaveCount(7);
  await expect(nameText(named)).toHaveText('heartwood');
  await expect(nameText(repo(UNNAMED))).toHaveText(UNNAMED);
  await expect(nameText(repo(BY_HAND))).toHaveText('by-hand');
  // The id is the name's tooltip either way, and not the row's.
  await expect(nameText(named)).toHaveAttribute('title', NAMED);
  await expect(nameText(repo(UNNAMED))).toHaveAttribute('title', UNNAMED);
  await expect(named).not.toHaveAttribute('title', /.*/);
  const kind = named.locator('td').first().locator('.dp-ficon');
  await expect(kind).toHaveAttribute('data-kind', 'folder');
  await expect(kind).toHaveAttribute('aria-label', 'Repository');
  await expect(kind).toHaveClass(/dp-repo/);
  // No name in the table is a link: a repository is opened from its menu.
  await expect(nameOf(named).locator('.mono')).toHaveText('heartwood');
  await expect(table.locator('td.name a')).toHaveCount(0);
  const seededBy = named.locator('[data-test="files-author-link"]');
  await expect(authorOf(named).locator('.dp-who-word')).toHaveText('dApp');
  await expect(authorOf(named)).not.toContainText('Radicle check');
  await expect(seededBy).toHaveAttribute('title', 'Radicle check (DEV)');
  await expect(seededBy).toHaveAttribute('aria-label', 'Radicle check (DEV)');
  await expect(named).toHaveAttribute('data-author', radicleKey);
  // A repository a `dev:` dApp seeded has the DEV tag after its name: the name, then the tag.
  await expect(named).toHaveAttribute('data-realm', 'dev');
  expect(
    await nameOf(named).evaluate((td) => [...td.querySelectorAll('.dp-name > *')].map((n) => n.tagName))
  ).toEqual(['SPAN', 'SPAN']);
  await expect(nameOf(named)).toHaveText('heartwoodDEV');
  await expect(repo(BY_HAND)).toHaveAttribute('data-author', 'user');
  await expect(repo(BY_HAND)).toHaveAttribute('data-realm', 'web');
  await expect(authorOf(repo(BY_HAND))).toHaveText('User');
  await expect(nameOf(repo(BY_HAND))).toHaveText('by-hand');
  await expect(named).toHaveAttribute('data-location', 'radicle');
  await expect(whereOf(named)).toHaveCount(1);
  await expect(whereOf(named)).toHaveAttribute('data-place', 'radicle');
  await expect(whereOf(named)).toHaveAttribute('aria-label', 'On Radicle');
  // The specification's Radicle icon, square as its file is, a little
  // smaller than the stroke icons of the column.
  expect(await specIconIn(whereOf(named))).toEqual(specIcon('radicle'));
  expect(await whereOf(named).locator('img').evaluate((img) => [img.clientWidth, img.clientHeight])).toEqual([
    10, 10,
  ]);
  await expect(named.locator('td').nth(4)).toHaveText('');
  await expect(named.locator('td').nth(5)).toHaveText('');
  await expect(named.locator('button')).toHaveCount(1);

  // An entry's menu, by where the entry is. Delete is last, after the rule,
  // in the danger colour.
  const menuItems = filesPage.locator('.dp-menu .dp-menu-i');
  const item = (id) => filesPage.locator(`.dp-menu [data-test="files-row-${id}"]`);
  const more = (row) => row.locator('[data-test="files-more"]');
  const openMore = async (row) => {
    await more(row).click();
    await expect(filesPage.locator('.dp-menu')).toHaveCount(1);
  };
  const menuOf = async (row) => {
    await openMore(row);
    const texts = await menuItems.allTextContents();
    await filesPage.keyboard.press('Escape');
    await expect(filesPage.locator('.dp-menu')).toHaveCount(0);
    return texts;
  };
  // One file on Swarm: Open, Copy to Shared, Copy. A folder of files has no
  // Copy to Shared (the pool has no folders), nor has an entry of the
  // development realm.
  expect(await menuOf(photo)).toEqual(['Open', 'Copy to Shared', 'Copy', 'Delete']);
  expect(await menuOf(readme)).toEqual(['Open', 'Copy to Shared', 'Copy', 'Delete']);
  expect(await menuOf(site)).toEqual(['Open', 'Copy', 'Delete']);
  expect(await menuOf(pin('f6'))).toEqual(['Open', 'Copy', 'Delete']);
  expect(await menuOf(report)).toEqual(['Open', 'Copy', 'Delete']);
  // A repository: Open, Copy.
  expect(await menuOf(named)).toEqual(['Open', 'Copy', 'Delete']);
  // A file in Shared, while the Swarm node runs: Publish to Swarm, Copy.
  expect(await menuOf(fileRows)).toEqual(['Publish to Swarm', 'Copy', 'Delete']);
  await expect(more(named)).toHaveAttribute('aria-label', 'Actions for heartwood');
  await openMore(named);
  expect(
    await filesPage
      .locator('.dp-menu > *')
      .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('role') + (n.dataset.test ? ` ${n.dataset.test}` : '')))
  ).toEqual(['menuitem files-row-open', 'menuitem files-row-copy', 'separator', 'menuitem files-row-delete']);
  await expect(item('delete')).toHaveCSS('color', await tokenColour('--danger'));
  await filesPage.keyboard.press('Escape');

  // The search and the Filter show one flat list in place of the folders:
  // node entries take part by name, by address or id and by author.
  const search = filesPage.locator('[data-test="files-search"]');
  const shows = async (nFiles, nPins, nRepos) => {
    await expect(fileRows).toHaveCount(nFiles);
    await expect(pinRows).toHaveCount(nPins);
    await expect(repoRows).toHaveCount(nRepos);
  };
  for (const [query, ...counts] of [
    ['heartw', 0, 0, 1],
    [UNNAMED.slice(6, 20), 0, 0, 1],
    [NAMED.slice(4, 16), 0, 0, 1],
    ['radicle check', 0, 0, 2],
    ['notes', 1, 0, 0],
    ['press.example', 0, 1, 0],
    [ref('a1').slice(0, 20), 0, 1, 0],
    ['nothing like it', 0, 0, 0],
  ]) {
    await search.fill(query);
    await expect(table).toHaveAttribute('data-view', 'flat');
    await shows(...counts);
    await expect(filesPage.locator('[data-test="files-folder"]')).toHaveCount(0);
  }
  await expect(filesPage.locator('#files-empty-text')).toHaveText('No file matches');
  await search.fill('');
  await expect(table).toHaveAttribute('data-view', 'folders');
  await shows(1, 6, 3);
  const filter = filesPage.locator('[data-test="files-filter"]');
  const pick = async (value) => {
    await filter.click();
    await filesPage.locator(`.dp-menu .dp-menu-i[data-value="${value}"]`).click();
  };
  // The Filter's authors: each dApp by name (one that is not added says
  // so), then User. Its places: the two marks of Files, then each node.
  await expect(filter).toHaveText('FilterAll');
  await filter.click();
  await expect(filesPage.locator('.dp-menu .dp-menu-h')).toHaveText(['Author', 'Location']);
  await expect(filesPage.locator('.dp-menu [role="group"][aria-label="Author"] .dp-menu-i')).toHaveText([
    'Files check',
    `${SITE} (not added)`,
    'Radicle check',
    'User',
  ]);
  await expect(filesPage.locator('.dp-menu [role="group"][aria-label="Location"] .dp-menu-i')).toHaveText([
    'Files (shared)',
    'Files (private)',
    'Swarm',
    'Radicle',
  ]);
  await filesPage.keyboard.press('Escape');
  await pick(`author:${radicleKey}`);
  await expect(filter).toHaveText('FilterRadicle check');
  await expect(filter).toHaveAttribute('data-author', radicleKey);
  await shows(0, 0, 2);
  // Another author takes the first one's place.
  await pick(`author:${filesKey}`);
  await expect(filter).toHaveText('FilterFiles check');
  await shows(1, 1, 0);
  await pick('author:user');
  await expect(filter).toHaveText('FilterUser');
  await shows(0, 4, 1);
  // The author that is on, picked again, clears the group.
  await pick('author:user');
  await expect(filter).toHaveText('FilterAll');
  await expect(filter).toHaveAttribute('data-author', '');
  await shows(1, 6, 3);
  for (const [where, ...counts] of [
    ['radicle', 0, 0, 3],
    ['swarm', 0, 6, 0],
    ['shared', 1, 0, 0],
    ['private', 0, 0, 0],
  ]) {
    await pick(`place:${where}`);
    await expect(filter).toHaveAttribute('data-place', where);
    await shows(...counts);
  }
  // An author and a place together: both narrow the list.
  await pick(`author:${radicleKey}`);
  await pick('place:radicle');
  await expect(filter).toHaveText('FilterRadicle check · Radicle');
  await shows(0, 0, 2);
  await pick('place:shared');
  await expect(filter).toHaveText('FilterRadicle check · Files (shared)');
  await shows(0, 0, 0);
  await expect(filesPage.locator('#files-empty-text')).toHaveText('No file matches');
  await pick('');
  await expect(filter).toHaveAttribute('data-author', '');
  await expect(filter).toHaveAttribute('data-place', '');
  await shows(1, 6, 3);
  // In the flat list a heading orders every entry together; with none
  // chosen, the folders of files and the repositories are first.
  await search.fill('e');
  await filesPage.locator('.dp-th[data-sort="name"]').click();
  const flatNames = await filesPage
    .locator('#files-table tbody tr')
    .evaluateAll((list) => list.map((tr) => tr.dataset.name));
  expect(flatNames).toEqual(flatNames.slice().sort());
  expect(flatNames).toEqual(expect.arrayContaining(['heartwood', 'notes.md', 'readme.txt', 'report.txt']));
  await filesPage.locator('.dp-th[data-sort="name"]').click();
  await filesPage.locator('.dp-th[data-sort="name"]').click();
  await search.fill('');
  // Export is of files: what a node holds is in neither choice.
  await filesPage.locator('[data-test="files-export"]').click();
  await expect(filesPage.locator('.dp-menu .dp-menu-i')).toHaveText(['All 1 file']);
  await filesPage.keyboard.press('Escape');

  // A dApp author's icon and word, with the arrow that shows after them, are
  // a link to that dApp's details page (a node entry's and a file's alike),
  // where the Radicle tile lists the repositories that dApp asked to seed.
  await seededBy.click();
  const dappsPage = await pageFor(electronApp, '/pages/dapps.html');
  await expect(dappsPage.locator('#d-key')).toHaveText(radicleKey);
  await expect(dappsPage.locator('[data-test="radicle-seeded"]')).toContainText('2');
  await expect(dappsPage.locator('[data-test="radicle-seed"]')).toHaveCount(2);
  await fileRows.locator('[data-test="files-author-link"]').click();
  await expect(dappsPage.locator('#d-key')).toHaveText(filesKey);
  expect(electronApp.windows().filter((w) => w.url().includes('/pages/dapps.html'))).toHaveLength(1);
  // Back to the explorer's tab.
  await window.evaluate(() => {
    const wv = [...document.querySelectorAll('webview')].find((w) => /\/pages\/files\.html/.test(w.getURL()));
    document.querySelector(`.tab[data-tab-id="${wv.dataset.tabId}"]`).click();
  });

  // Open on a repository: its page in a new tab; on a Swarm entry: its
  // bzz:// address; a click on a name opens nothing. (What the chrome is
  // asked to open is recorded here; no page is loaded.)
  await electronApp.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('internal:open-url-in-new-tab');
    ipcMain.handle('internal:open-url-in-new-tab', (_event, url) => {
      globalThis.__opened.push(url);
      return { success: true };
    });
  });
  await nameOf(named).locator('.mono').click();
  await openMore(named);
  await item('open').click();
  await openMore(repo(UNNAMED));
  await item('open').click();
  await openMore(photo);
  await item('open').click();
  await expect
    .poll(() => electronApp.evaluate(() => globalThis.__opened))
    .toEqual([NAMED, UNNAMED, `bzz://${ref('a1')}/`]);

  // Copy: a repository's `rad:` id, a Swarm entry's address, as text; the
  // row's button shows a check for a moment.
  await openMore(named);
  await item('copy').click();
  await expect(filesPage.locator('.dp-menu')).toHaveCount(0);
  await expect(more(named)).toHaveClass(/done/);
  await expect(more(named)).toHaveAttribute('aria-label', 'heartwood copied');
  await expect(more(named)).not.toHaveClass(/done/, { timeout: 5000 });
  await expect(more(named)).toHaveAttribute('aria-label', 'Actions for heartwood');
  await openMore(site);
  await item('copy').click();
  await expect(more(site)).toHaveClass(/done/);
  expect(await electronApp.evaluate(() => globalThis.__textCopies)).toEqual([NAMED, `bzz://${ref('b2')}/`]);

  await filesPage.evaluate(() => {
    window.__confirms = [];
    window.__confirmAnswer = false;
    window.confirm = (text) => {
      window.__confirms.push(text);
      return window.__confirmAnswer;
    };
    window.__alerts = [];
    window.alert = (text) => window.__alerts.push(text);
  });
  const alerts = () => filesPage.evaluate(() => window.__alerts);
  const confirms = () => filesPage.evaluate(() => window.__confirms);

  // Copy to Shared on a Swarm entry: the one file is read from the node and
  // added to Shared as the user's, in the pool (never the development
  // pool). The copy is tied to the entry it was read from: it has the Swarm
  // icon, and the entry no longer offers Copy to Shared.
  await openMore(photo);
  await item('to-shared').click();
  await expect(fileRows).toHaveCount(2);
  const copied = fileRows.filter({ hasText: 'photo.txt' });
  await expect(copied).toHaveAttribute('data-author', 'user');
  await expect(copied).toHaveAttribute('data-realm', 'web');
  await expect(copied).toHaveAttribute('data-visibility', 'shared');
  await expect(copied).toHaveAttribute('data-location', 'swarm');
  await expect(copied.locator('td').nth(5)).toHaveText('9 B');
  expect((await nodesAsked(electronApp)).downloads).toEqual([ref('a1')]);
  expect(await menuOf(photo)).toEqual(['Open', 'Copy', 'Delete']);
  // The file is on the node already: no Publish to Swarm for it.
  expect(await menuOf(copied)).toEqual(['Copy', 'Delete']);
  await expect(filesPage.locator('[data-test="files-usage"]')).toHaveText(/^1 file · 9 B of /);
  // One the node does not give: the page says so, and nothing is added.
  await openMore(pin('d4'));
  await item('to-shared').click();
  await expect.poll(alerts).toEqual(['Your Swarm node did not give that file.']);
  await expect(fileRows).toHaveCount(2);
  expect(await confirms()).toEqual([]);

  // Delete on a Swarm entry unpins it on the node, behind a confirm that
  // says what that does. Cancel asks the node for nothing.
  await openMore(photo);
  await item('delete').click();
  await expect
    .poll(confirms)
    .toEqual([
      'Delete photo.txt? This removes it from your Swarm node. It stays on the Swarm network until its postage runs out.',
    ]);
  expect((await nodesAsked(electronApp)).unpinned).toEqual([]);
  await expect(pinRows).toHaveCount(6);
  // Confirmed while the node cannot do it: the page says so and the entry stays.
  await filesPage.evaluate(() => {
    window.__confirmAnswer = true;
  });
  await electronApp.evaluate(() => {
    globalThis.__nodes.swarm.unpinFails = true;
  });
  await openMore(photo);
  await item('delete').click();
  await expect
    .poll(alerts)
    .toEqual([
      'Your Swarm node did not give that file.',
      'It is still on your Swarm node: the node could not remove it. Is the Swarm node running?',
    ]);
  await expect(pinRows).toHaveCount(6);
  // Confirmed, and done: the entry goes. The copy in Shared stays, and
  // loses its Location icon; nothing else of Files changes.
  await electronApp.evaluate(() => {
    globalThis.__nodes.swarm.unpinFails = false;
  });
  await openMore(photo);
  await item('delete').click();
  await expect(pinRows).toHaveCount(5);
  await expect(photo).toHaveCount(0);
  expect((await nodesAsked(electronApp)).unpinned).toEqual([ref('a1'), ref('a1')]);
  await expect(copied).toHaveAttribute('data-location', '');
  await expect(fileRows).toHaveCount(2);
  expect((await alerts()).length).toBe(2);
  // Delete on a file that is tied to a Swarm entry says the node's copy stays.
  await openMore(readme);
  await item('to-shared').click();
  await expect(fileRows).toHaveCount(3);
  const readmeFile = fileRows.filter({ hasText: 'readme.txt' });
  await expect(readmeFile).toHaveAttribute('data-location', 'swarm');
  await filesPage.evaluate(() => {
    window.__confirms = [];
    window.__confirmAnswer = false;
  });
  await openMore(readmeFile);
  await item('delete').click();
  await expect
    .poll(confirms)
    .toEqual([
      'Delete readme.txt? This cannot be undone. dApps reading a shared file will see it disappear. The copy on your Swarm node stays.',
    ]);
  await expect(fileRows).toHaveCount(3);

  // Delete on a repository unseeds it, behind a confirm that says so.
  await filesPage.evaluate(() => {
    window.__confirms = [];
    window.__alerts = [];
  });
  await openMore(named);
  await item('delete').click();
  await expect.poll(confirms).toEqual(['Delete heartwood? This unseeds the repository on this node.']);
  expect((await nodesAsked(electronApp)).unseeded).toEqual([]);
  await expect(repoRows).toHaveCount(3);
  // Confirmed while Radicle cannot do it: the page says so and the row stays.
  await filesPage.evaluate(() => {
    window.__confirmAnswer = true;
  });
  await electronApp.evaluate(() => {
    globalThis.__nodes.radicle.unseedFails = true;
  });
  await openMore(named);
  await item('delete').click();
  await expect
    .poll(alerts)
    .toEqual(['The repository is still seeded: Radicle could not unseed it. Is the Radicle node running?']);
  // One a dApp asked to seed: that dApp's own unseed, as the user's act, as
  // Unseed on its details page.
  expect((await nodesAsked(electronApp)).unseeded).toEqual([['radicle_unseed', NAMED, radicleKey, true]]);
  await expect(repoRows).toHaveCount(3);
  expect(await seedsInMain()).toEqual([NAMED, UNNAMED]);
  // Confirmed, and done: the row goes, and the seed record with it.
  await electronApp.evaluate(() => {
    globalThis.__nodes.radicle.unseedFails = false;
  });
  await openMore(named);
  await item('delete').click();
  await expect(repoRows).toHaveCount(2);
  await expect(named).toHaveCount(0);
  expect(await seedsInMain()).toEqual([UNNAMED]);
  // One seeded by hand: the node itself unseeds it.
  await openMore(repo(BY_HAND));
  await item('delete').click();
  await expect(repoRows).toHaveCount(1);
  await expect(repo(UNNAMED)).toHaveCount(1);
  expect((await nodesAsked(electronApp)).unseeded.slice(1)).toEqual([
    ['radicle_unseed', NAMED, radicleKey, true],
    ['node', BY_HAND],
  ]);
  expect((await alerts()).length).toBe(1);
  await expect(fileRows).toHaveCount(3);
  // The details page's Radicle tile has the one that is left: the same records.
  expect(
    await filesPage.evaluate(
      (k) => window.freedomAPI.dappsGet(k).then((d) => d.sections.find((x) => x.id === 'radicle').radicle.seeds),
      radicleKey
    )
  ).toEqual([UNNAMED]);
  // What the user did here is in the session log.
  const logged = await electronApp.evaluate(() => {
    const req = process.mainModule.require;
    const activity = req(req('path').join(process.cwd(), 'src/main/dapps/activity-log.js'));
    return activity
      .currentSession()
      .rows.filter((r) => r.kind === 'change' && /^(file-copied-to-shared|node-entry-deleted)$/.test(r.event))
      .map((r) => [r.event, r.detail.name, r.detail.from || r.detail.provider]);
  });
  expect(logged).toEqual([
    ['file-copied-to-shared', 'photo.txt', 'swarm'],
    ['node-entry-deleted', 'photo.txt', 'swarm'],
    ['file-copied-to-shared', 'readme.txt', 'swarm'],
    ['node-entry-deleted', 'heartwood', 'radicle'],
    ['node-entry-deleted', 'by-hand', 'radicle'],
  ]);

  // The dApp's one Radicle row is revoked: its connection goes and its seed
  // record stays (providers/radicle.md §8). The repository is still the
  // dApp's here, and still on its details page, where Unseed is.
  const radicleConnected = () =>
    electronApp.evaluate((_electron, key) => {
      const req = process.mainModule.require;
      const rp = req(req('path').join(process.cwd(), 'src/main/radicle/radicle-permissions.js'));
      return Boolean(rp.getPermission(key));
    }, radicleKey);
  expect(await radicleConnected()).toBe(true);
  await window.evaluate((k) => window.dapps.revoke(k, ['radicle:node']), radicleKey);
  expect(await radicleConnected()).toBe(false);
  expect(await seedsInMain()).toEqual([UNNAMED]);
  await lookAgain(filesPage);
  await expect(repo(UNNAMED)).toHaveAttribute('data-author', radicleKey);
  expect(
    await filesPage.evaluate(
      (k) => window.freedomAPI.dappsGet(k).then((d) => d.sections.find((x) => x.id === 'radicle').radicle.seeds),
      radicleKey
    )
  ).toEqual([UNNAMED]);

  // The Swarm node stops. Its folder is empty with its one line; a file
  // that carries the host's own record of a publish there keeps the icon,
  // dimmed, with that line as its tooltip; and no publish to it is offered.
  await standInNodes(electronApp, { swarm: null, radicle: { repos: [{ rid: UNNAMED }] } });
  await lookAgain(filesPage);
  await expect(pinRows).toHaveCount(0);
  await expect(filesPage.locator('[data-test="files-folder-note"]')).toHaveText('Swarm node is not running');
  await expect(repoRows).toHaveCount(1);
  for (const row of [copied, readmeFile]) {
    await expect(row).toHaveAttribute('data-location', 'swarm');
    await expect(whereOf(row)).toHaveClass(/off/);
    await expect(whereOf(row)).toHaveAttribute('title', 'Swarm node is not running');
    await expect(whereOf(row)).toHaveAttribute('aria-label', 'Swarm node is not running');
  }
  expect(await whereOf(copied).evaluate((n) => Number(getComputedStyle(n).opacity))).toBeLessThan(1);
  await expect(whereOf(fileRows.filter({ hasText: 'notes.md' }))).toHaveCount(0);
  expect(await menuOf(fileRows.filter({ hasText: 'notes.md' }))).toEqual(['Copy', 'Delete']);
  // What a dApp author's link asks the chrome to open (recorded since Open was).
  await fileRows.filter({ hasText: 'notes.md' }).locator('[data-test="files-author-link"]').click();
  await expect
    .poll(() => electronApp.evaluate(() => globalThis.__opened.at(-1)))
    .toBe(`freedom://dapps/${encodeURIComponent(filesKey)}`);

  // A file Freedom Agent added: the chrome's own Agent glyph (the toolbar
  // button's) and the word "Agent", plain, its icon the size of a dApp's.
  await electronApp.evaluate(async () => {
    const req = process.mainModule.require;
    const { filesService } = req(req('path').join(process.cwd(), 'src/main/dapps/files-service.js'));
    await filesService.agentAdd({ name: 'from-agent.txt', type: 'text/plain', data: Buffer.from('by the agent') });
  });
  await filesPage.evaluate(() => window.dispatchEvent(new Event('hashchange')));
  const agentRow = filesPage.locator('[data-test="files-row"][data-author="agent"]');
  await expect(agentRow).toHaveCount(1);
  const agentCell = agentRow.locator('[data-test="files-author-cell"]');
  await expect(agentCell).toHaveText('Agent');
  await expect(agentCell).toHaveAttribute('data-who', 'agent');
  for (const absent of ['a', '.dp-who-go', '[title]', 'img']) await expect(agentCell.locator(absent)).toHaveCount(0);
  const glyph = (page, selector) =>
    page.locator(selector).evaluate((svg) => [...svg.querySelectorAll('path')].map((n) => n.getAttribute('d')));
  const chromeGlyph = await glyph(window, '#agent-toggle-btn svg');
  expect(chromeGlyph).toHaveLength(3);
  expect(await glyph(filesPage, '[data-test="files-row"][data-author="agent"] .dp-mini svg')).toEqual(
    chromeGlyph
  );
  const whoBox = (cell) =>
    cell.evaluate((td) => {
      const box = td.getBoundingClientRect();
      const icon = td.querySelector('.dp-mini').getBoundingClientRect();
      const word = td.querySelector('.dp-who-word').getBoundingClientRect();
      return [icon.width, icon.height, icon.left - box.left, word.left - box.left];
    });
  const agentBox = await whoBox(agentCell);
  expect(agentBox.slice(0, 2)).toEqual([18, 18]);
  expect(await whoBox(repoRows.locator('[data-test="files-author-cell"]'))).toEqual(agentBox);
  // The search finds a row by the word its Author cell shows.
  await search.fill('agent');
  await shows(1, 0, 0);
  await search.fill('dapp');
  await shows(1, 0, 1);
  await search.fill('');
});

test('files: a dApp removed while the page is open is named at once on what the nodes hold of it, the nodes not asked again', async ({
  electronApp,
  window,
}) => {
  test.setTimeout(60000);
  await allowRealHttp(electronApp);
  const filesUrl = `http://files.localhost:${port}/`;
  const filesKey = `dev:files:${port}`;
  await addDapp(electronApp, window, filesUrl, [{ id: 'files:own' }]);
  // The Swarm node is stood in for: one file the dApp published, and no node is asked for anything.
  const pinned = 'c3'.repeat(32);
  await standInNodes(electronApp, {
    swarm: { pins: [{ ref: pinned, name: 'report.txt', origin: filesKey, text: 'a report' }] },
    radicle: null,
  });
  await navigate(window, 'freedom://files');
  const filesPage = await pageFor(electronApp, '/pages/files.html');
  await openFolders(filesPage, ['swarm']);
  const author = filesPage.locator(
    `[data-test="files-pin-row"][data-ref="${pinned}"] [data-test="files-author-cell"]`
  );
  await expect(author).toHaveAttribute('data-state', 'dapp');
  await expect(author.locator('.dp-who')).toHaveAttribute('title', 'Files check (DEV)');
  const asked = (await nodesAsked(electronApp)).listings.swarm;
  // Removed with the page open and looked at: the files' answer names the
  // removed dApp, so the entry reads by its last name without the nodes being asked.
  await filesPage.evaluate((key) => window.freedomAPI.dappsRemove(key, false, false), filesKey);
  await expect(author).toHaveAttribute('data-state', 'removed');
  await expect(author.locator('.dp-who')).toHaveAttribute('title', 'Files check (removed)');
  await expect(author.locator('a')).toHaveCount(0);
  expect((await nodesAsked(electronApp)).listings.swarm).toBe(asked);
});
