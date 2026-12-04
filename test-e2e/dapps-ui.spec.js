// The fixture pages' "manual checks" that the harness can make for the core
// and Files fixtures (test-dapps/core, test-dapps/files): the indicator's
// states, the shipped Swarm connect prompt before and after Add, the
// developer setting going off, the sheet's header, the launcher tile, the
// details page's sections, usage and capability rows, freedom://files (the
// two usage figures on one line, the icon of what a row is, the author's
// icon and word and a dApp's link, the Location icons, filters, sort, a row's menu: the
// mark change, Publish to Swarm, Copy and Delete; the repositories dApps
// seeded, as folders), and the remove confirm's bytes, export and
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
  // Location is icons, and takes the mark's place: a blue padlock on a
  // private file, nothing on a shared file that is only on this device. No
  // Visibility column, and no word in the cell.
  const whereOf = (row) => row.locator('[data-test="files-location-cell"]');
  await expect(whereOf(sharedRow)).toHaveText('');
  // Shared and nowhere but here: the Files icon, named as the Filter names it.
  await expect(whereOf(sharedRow).locator('.dp-place')).toHaveCount(1);
  await expect(whereOf(sharedRow).locator('.dp-place')).toHaveAttribute('data-place', 'files');
  await expect(whereOf(sharedRow).locator('.dp-place')).toHaveAttribute('aria-label', 'Files (shared)');
  await expect(sharedRow).toHaveAttribute('data-location', 'device');
  await expect(whereOf(privateRow)).toHaveText('');
  const lock = whereOf(privateRow).locator('.dp-place');
  await expect(lock).toHaveCount(1);
  await expect(lock).toHaveAttribute('data-place', 'private');
  await expect(lock).toHaveAttribute('role', 'img');
  await expect(lock).toHaveAttribute('aria-label', 'Private');
  await expect(lock).toHaveAttribute('title', 'Private');
  await expect(lock.locator('svg')).toBeVisible();
  // The state blue, the same in both themes.
  await expect(lock).toHaveCSS('color', 'rgb(59, 130, 246)');
  await expect(privateRow).toHaveAttribute('data-location', 'private');
  await expect(whereOf(privateRow)).not.toHaveAttribute('aria-label', /.*/);
  await expect(filesPage.locator('.dp-lockbadge')).toHaveCount(0);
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
  // Location sorts private first, then published, then on this device only.
  await heading('location').click();
  expect(await names()).toEqual(['p.txt', 'shared-check.json']);
  await expect(sorted).toHaveAttribute('aria-sort', 'ascending');
  await heading('location').click();
  expect(await names()).toEqual(['shared-check.json', 'p.txt']);
  await expect(sorted).toHaveAttribute('aria-sort', 'descending');
  // The search, and the toolbar's one dropdown, Filter, which stands where
  // Author and Location did: All, the authors under their heading, then the
  // places under theirs, each place with the column's own icon.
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
  await expect(choices).toHaveText(['All', 'Files check', 'Files (private)', 'Swarm', 'Radicle', 'Files (shared)']);
  // The menu in order: All, the Author heading and its authors, the Location
  // heading and its places.
  const AUTHOR = `author:${key}`;
  expect(
    await menu.evaluate((m) =>
      [...m.querySelectorAll('.dp-menu-h, .dp-menu-i')].map((n) =>
        n.matches('.dp-menu-h') ? `# ${n.textContent}` : n.dataset.value
      )
    )
  ).toEqual(['', '# Author', AUTHOR, '# Location', 'place:private', 'place:swarm', 'place:radicle', 'place:device']);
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
    'Files (private)',
    'Swarm',
    'Radicle',
    'Files (shared)',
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
  // Files (shared) carries the Files provider's icon, in its colour.
  await expect(choiceIcon('place:device')).toHaveCSS('color', await tokenColour('--dapp-provider-files'));
  await expect(choiceIcon('place:private')).toHaveCSS('color', 'rgb(59, 130, 246)');
  // The same drawings as the column's and the provider tags', in the same colours.
  const lockShapes = await lock.locator('svg').evaluate((n) => n.innerHTML);
  expect(await choiceIcon('place:private').evaluate((n) => n.innerHTML)).toBe(lockShapes);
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
  await choice('place:device').click();
  await expect(menu).toHaveCount(0);
  await expect(filter).toHaveText('FilterFiles check · Files (shared)');
  await expect(filter).toHaveAttribute('data-place', 'device');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('shared-check.json');
  await filter.click();
  expect(await checked()).toEqual([
    [AUTHOR, true, 1],
    ['place:device', true, 1],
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
  await expect(rows).toHaveCount(2);
  await filter.click();
  expect(await checked()).toEqual([['', true, 1]]);
  // The author again, as the link left it.
  await choice(AUTHOR).click();
  await expect(filter).toHaveText('FilterFiles check');
  await expect(filter).toHaveAttribute('data-author', key);
  await expect(rows).toHaveCount(2);
  // Nothing is ticked or selected on this page: the toolbar's own buttons are
  // Add and Export, always, with no count, no Delete and no divider; a click
  // on a row does nothing. No bulk mark buttons.
  await evalInGuest(
    window,
    url,
    'window.__ev = undefined; window.dapp.files.subscribe({ author: "self" }).then(() => { window.dapp.on("files:changed", (e) => { window.__ev = e.kind + " " + e.name + " " + e.visibility; }); }); "sent"'
  );
  await window.waitForTimeout(300);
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
  ])
    await expect(filesPage.locator(gone)).toHaveCount(0);
  const rowsBefore = await filesPage.locator('[data-test="files-list"] tbody').innerHTML();
  await privateRow.locator('td').nth(4).click();
  await sharedRow.locator('td').nth(1).click();
  await sharedRow.locator('td').first().click();
  expect(await filesPage.locator('[data-test="files-list"] tbody').innerHTML()).toBe(rowsBefore);
  await expect(filesPage.locator('.dp-menu')).toHaveCount(0);
  // A row's menu, under its "⋯": the mark change, Publish to Swarm and Copy,
  // then Delete, after a rule, in the danger colour. The mark is set as code.
  const menuItems = filesPage.locator('.dp-menu .dp-menu-i');
  const openMenu = async (row) => {
    await row.locator('[data-test="files-more"]').click();
    await expect(filesPage.locator('.dp-menu')).toHaveCount(1);
  };
  const markItem = filesPage.locator('.dp-menu [data-test="files-row-mark"]');
  await openMenu(sharedRow);
  await expect(sharedRow.locator('[data-test="files-more"]')).toHaveAttribute('aria-expanded', 'true');
  await expect(filesPage.locator('.dp-menu')).toHaveAttribute('role', 'menu');
  await expect(menuItems).toHaveText(['Mark private', 'Publish to Swarm', 'Copy', 'Delete']);
  for (const n of [0, 1, 2, 3]) await expect(menuItems.nth(n)).toHaveAttribute('role', 'menuitem');
  // Delete is last, alone after the one rule, its word and icon in the danger colour.
  const deleteItem = filesPage.locator('.dp-menu [data-test="files-row-delete"]');
  expect(
    await filesPage
      .locator('.dp-menu > *')
      .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('role') + (n.dataset.test ? ` ${n.dataset.test}` : '')))
  ).toEqual([
    'menuitem files-row-mark',
    'menuitem files-row-publish',
    'menuitem files-row-copy',
    'separator',
    'menuitem files-row-delete',
  ]);
  await expect(deleteItem).toHaveCSS('color', await tokenColour('--danger'));
  await expect(deleteItem.locator('svg')).toHaveCSS('color', await tokenColour('--danger'));
  await expect(filesPage.locator('.dp-menu [data-test="files-row-copy"]')).not.toHaveCSS(
    'color',
    await tokenColour('--danger')
  );
  await expect(markItem.locator('code')).toHaveText('private');
  const codeStyle = await markItem.locator('code').evaluate((n) => {
    const s = getComputedStyle(n);
    const plain = getComputedStyle(n.parentElement);
    return {
      mono: /mono|menlo|consolas/i.test(s.fontFamily),
      differs: s.fontFamily !== plain.fontFamily,
      ground: s.backgroundColor,
    };
  });
  expect(codeStyle.mono).toBe(true);
  expect(codeStyle.differs).toBe(true);
  expect(codeStyle.ground).not.toBe('rgba(0, 0, 0, 0)');
  // Publish to Swarm carries the specification's Swarm icon, as it is.
  await expect(filesPage.locator('.dp-menu [data-test="files-row-publish"] svg')).toHaveCount(0);
  expect(await specIconIn(filesPage.locator('.dp-menu [data-test="files-row-publish"]'))).toEqual(
    specIcon('swarm')
  );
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
  // a menu hangs over the rows beneath its own.)
  await openMenu(privateRow);
  await expect(menuItems).toHaveText(['Mark shared', 'Publish to Swarm', 'Copy', 'Delete']);
  await expect(markItem.locator('code')).toHaveText('shared');
  await openMenu(sharedRow);
  await expect(menuItems).toHaveText(['Mark private', 'Publish to Swarm', 'Copy', 'Delete']);
  await expect(privateRow.locator('[data-test="files-more"]')).toHaveAttribute('aria-expanded', 'false');
  await filesPage.keyboard.press('Escape');
  // Mark private: the dapp sees it happen, and the padlock appears.
  await openMenu(sharedRow);
  await markItem.click();
  await expect(filesPage.locator('.dp-menu')).toHaveCount(0);
  await expect(sharedRow).toHaveAttribute('data-visibility', 'private');
  await expect(whereOf(sharedRow).locator('.dp-place[data-place="private"]')).toHaveCount(1);
  await expect
    .poll(() => evalInGuest(window, url, 'window.__ev'))
    .toBe('visibility shared-check.json private');
  // And back: the item is the one that applies.
  await openMenu(sharedRow);
  await expect(menuItems.first()).toHaveText('Mark shared');
  await markItem.click();
  await expect(sharedRow).toHaveAttribute('data-visibility', 'shared');
  // Shared and nowhere but here: the Files icon, named as the Filter names it.
  await expect(whereOf(sharedRow).locator('.dp-place')).toHaveCount(1);
  await expect(whereOf(sharedRow).locator('.dp-place')).toHaveAttribute('data-place', 'files');
  await expect(whereOf(sharedRow).locator('.dp-place')).toHaveAttribute('aria-label', 'Files (shared)');
  await expect
    .poll(() => evalInGuest(window, url, 'window.__ev'))
    .toBe('visibility shared-check.json shared');
  await openMenu(privateRow);
  await markItem.click();
  await expect(privateRow).toHaveAttribute('data-visibility', 'shared');
  await openMenu(privateRow);
  await markItem.click();
  await expect(privateRow).toHaveAttribute('data-visibility', 'private');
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
  const userFile = testInfo.outputPath('mine.txt');
  fs.writeFileSync(userFile, 'mine');
  await electronApp.evaluate(
    ({ clipboard, dialog, ipcMain }, { file, ref }) => {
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
        globalThis.__uploads.push({
          batchId,
          name,
          text: Buffer.concat(chunks).toString(),
          contentType: options.contentType,
        });
        return { reference: { toHex: () => ref }, tagUid: undefined };
      };
    },
    { file: userFile, ref: REF }
  );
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
  const rows = filesPage.locator('[data-test="files-row"]');
  await expect(rows).toHaveCount(2);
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

  // Add (the OS dialog stubbed): the file is the user's, always shared, so
  // its menu has no mark to change.
  await add.click();
  await expect(rows).toHaveCount(3);
  await expect(rowOf('mine.txt')).toHaveAttribute('data-author', 'user');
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
  await expect(filesPage.locator('[data-test="files-row-dev"]')).toHaveCount(2);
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
  await more('mine.txt').click();
  await expect(item('mark')).toHaveText('Mark private');
  await expect(item('mark')).toBeDisabled();
  await expect(item('mark')).toHaveAttribute('title', 'Files you or Freedom Agent added are always shared');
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
  await more('p.txt').click();
  await item('publish').click();
  const publish = await pageFor(electronApp, '/pages/publish.html');
  const staged = publish.locator('[data-test="publish-staged"]');
  await expect(staged).toBeVisible();
  await expect(publish.locator('#publish-staged-name')).toHaveText('p.txt');
  await expect(publish.locator('#publish-staged-size')).toHaveText('12 B');
  await expect(staged.locator('button')).toHaveText(['Publish', 'Cancel']);
  await publish.screenshot({ path: testInfo.outputPath('publish-staged.png'), fullPage: true });
  for (const hidden of ['#publish-actions', '#publish-text-input', '#publish-progress', '#publish-result', '#publish-error'])
    await expect(publish.locator(hidden)).toBeHidden();
  await expect(publish.locator('#publish-history-list')).toHaveText('No publishes yet');
  expect(await electronApp.evaluate(() => globalThis.__uploads)).toEqual([]);
  held = await copies();
  expect(held.staged).toBe(1);
  expect(held.files).toEqual(['p.txt', 's.json']);
  // The id was read and left the page's address; it is in no element of the page.
  await expect.poll(() => publish.url()).not.toContain('staged');
  expect(await publish.evaluate(() => /[0-9a-f]{64}/.test(document.body.innerHTML))).toBe(false);
  // The file's row is unchanged: staging is not publishing.
  await expect(rowOf('p.txt')).toHaveAttribute('data-location', 'private');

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
  await more('p.txt').click();
  await item('publish').click();
  await expect(staged).toBeVisible();
  await expect(publish.locator('#publish-staged-name')).toHaveText('p.txt');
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
    { batchId: 'ab'.repeat(32), name: 'p.txt', text: 'kept private', contentType: 'text/plain' },
  ]);
  await expect(publish.locator('.publish-history-item-name')).toHaveText(/p\.txt$/);
  await expect(publish.locator('.publish-history-item-status')).toHaveText('completed');
  held = await copies();
  expect(held.staged).toBe(0);
  expect(held.files).toEqual(['s.json']);

  // The file in the pool is on Swarm now: the explorer redraws by itself,
  // with the specification's Swarm icon beside the padlock.
  await expect(rowOf('p.txt')).toHaveAttribute('data-location', 'swarm private');
  const onSwarm = whereOf('p.txt').locator('.dp-place[data-place="swarm"]');
  await expect(onSwarm).toHaveAttribute('aria-label', 'On Swarm');
  await expect(onSwarm).toHaveAttribute('title', 'On Swarm');
  expect(await specIconIn(onSwarm)).toEqual(specIcon('swarm'));
  await expect(whereOf('p.txt').locator('.dp-place')).toHaveCount(2);
  await expect(whereOf('p.txt')).toHaveText('');
  await expect(rowOf('p.txt').locator('td:nth-child(2) .dp-name-text')).toHaveAttribute(
    'title',
    new RegExp(`Swarm ${REF} \\(verified by Freedom\\)`)
  );
  expect(
    await evalInGuest(
      window,
      url,
      'window.dapp.files.stat({ name: "p.txt" }).then((e) => [e.location, e.publications.swarm.ref, e.publications.swarm.verified])'
    )
  ).toEqual(['published', REF, true]);
  // The Filter finds it under Swarm and under Private; sorting by Location
  // puts the private file first, then nothing published, then local.
  const filter = filesPage.locator('[data-test="files-filter"]');
  const pick = async (value) => {
    await filter.click();
    await filesPage.locator(`.dp-menu .dp-menu-i[data-value="${value}"]`).click();
  };
  await pick('place:swarm');
  await expect(filter).toHaveText('FilterSwarm');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('p.txt');
  await pick('place:private');
  await expect(filter).toHaveAttribute('data-place', 'private');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('p.txt');
  await pick('place:device');
  await expect(rows).toHaveCount(2);
  await expect(rows.locator('.dp-place:not([data-place="files"])')).toHaveCount(0);
  // With an author too: the user's one file is on this device, and the
  // dApp's shared one; neither of the user's is private.
  await pick('author:user');
  await expect(filter).toHaveText('FilterYou · Files (shared)');
  await expect(filter).toHaveAttribute('data-author', 'user');
  await expect(filter).toHaveAttribute('data-place', 'device');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('mine.txt');
  await pick('place:private');
  await expect(filter).toHaveText('FilterYou · Files (private)');
  await expect(rows).toHaveCount(0);
  await pick(`author:${key}`);
  await expect(filter).toHaveText('FilterFiles check · Files (private)');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('p.txt');
  await pick('');
  await expect(filter).toHaveText('FilterAll');
  await expect(filter).toHaveAttribute('data-author', '');
  await expect(filter).toHaveAttribute('data-place', '');
  await expect(rows).toHaveCount(3);
  // A shared file once published sorts between the private one and the local one.
  await more('s.json').click();
  await item('publish').click();
  await expect(publish.locator('#publish-staged-name')).toHaveText('s.json');
  await publish.locator('#publish-staged-submit').click();
  await expect(publish.locator('#publish-result')).toBeVisible();
  await expect(rowOf('s.json')).toHaveAttribute('data-location', 'swarm');
  await filesPage.locator('.dp-th[data-sort="location"]').click();
  expect(await rows.locator('td:nth-child(2) .dp-name-text').allTextContents()).toEqual(['p.txt', 's.json', 'mine.txt']);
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
    ['file-published', 'p.txt', 'swarm'],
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
  expect((await electronApp.evaluate(() => globalThis.__uploads)).map((u) => u.name)).toEqual(['p.txt', 's.json']);
});

test('files: the repositories a dApp seeded are folders (name, author, Location, Open, Copy, Delete); an author’s icon opens its details page', async ({
  electronApp,
  window,
}, testInfo) => {
  test.setTimeout(90000);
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

  // No Radicle node is run and nothing leaves the machine: the seed records
  // are written to the profile's own store, the node's answers (its state,
  // the names it has, an unseed) are stubs, and the clipboard is a recorder.
  const NAMED = 'rad:z3gqcJUoA1n9HaHKufZs5FCSGazv5';
  const UNNAMED = 'rad:z4V1sjrXqjvFdnCUbxPFqd5p4DtH5';
  const BY_HAND = 'rad:z2u2CP3ZJzB7ZqE8jHrau19yjcfCQ';
  await electronApp.evaluate(
    ({ clipboard }, { key, named, unnamed, byHand }) => {
      const req = process.mainModule.require;
      const at = (rel) => req('path').join(process.cwd(), rel);
      const rp = req(at('src/main/radicle/radicle-permissions.js'));
      rp.recordSeed(key, named);
      rp.recordSeed(key, unnamed);
      globalThis.__radicleRunning = false;
      globalThis.__repoListings = 0;
      const node = req(at('src/main/radicle-manager.js'));
      node.getCurrentStatus = () => ({ status: globalThis.__radicleRunning ? 'running' : 'stopped' });
      node.isDisabledForProfile = () => false;
      req(at('src/main/radicle-embedded.js')).listSeededRepos = async () => {
        globalThis.__repoListings++;
        // The third was seeded by hand: the node seeds it, no dApp's record names it.
        return [{ rid: named, name: 'heartwood' }, { rid: unnamed }, { rid: byHand, name: 'by-hand' }];
      };
      globalThis.__unseeds = [];
      globalThis.__unseedWorks = false;
      req(at('src/main/radicle/radicle-provider-ipc.js')).executeRadicleMethod = async (
        method,
        params,
        origin,
        opts
      ) => {
        globalThis.__unseeds.push([method, params.rid, origin, Boolean(opts && opts.userDriven)]);
        if (!globalThis.__unseedWorks) throw new Error('Radicle node is not running');
        rp.removeSeedRecord(params.rid);
        return { rid: params.rid, seeded: false };
      };
      globalThis.__textCopies = [];
      clipboard.writeText = async (text) => {
        globalThis.__textCopies.push(text);
      };
    },
    { key: radicleKey, named: NAMED, unnamed: UNNAMED, byHand: BY_HAND }
  );
  const seedsInMain = () =>
    electronApp.evaluate((_electron, key) => {
      const req = process.mainModule.require;
      return req(req('path').join(process.cwd(), 'src/main/radicle/radicle-permissions.js')).listSeeds(key);
    }, radicleKey);
  expect(await seedsInMain()).toEqual([NAMED, UNNAMED]);

  await navigate(window, 'freedom://files');
  const filesPage = await pageFor(electronApp, '/pages/files.html');
  const fileRows = filesPage.locator('[data-test="files-row"]');
  const folders = filesPage.locator('[data-test="files-folder-row"]');
  const folder = (rid) => filesPage.locator(`[data-test="files-folder-row"][data-rid="${rid}"]`);
  const nameOf = (row) => row.locator('td').nth(1);
  const nameText = (row) => nameOf(row).locator('.dp-name-text');
  const allNames = () =>
    filesPage.locator('#files-table tbody tr td:nth-child(2) .dp-name-text').allTextContents();
  const tokenColour = (name) =>
    filesPage.evaluate((token) => {
      const probe = document.createElement('span');
      probe.style.color = `var(${token})`;
      document.body.appendChild(probe);
      const colour = getComputedStyle(probe).color;
      probe.remove();
      return colour;
    }, name);

  // While Radicle is unavailable: what main has recorded, each named by its id.
  await expect(fileRows).toHaveCount(1);
  await expect(folders).toHaveCount(2);
  await expect(nameText(folder(NAMED))).toHaveText(NAMED);
  await expect(nameText(folder(UNNAMED))).toHaveText(UNNAMED);
  // While no heading is chosen the folders come before every file, by name
  // (they have no date); the file, the only row with a date, is last.
  expect(await allNames()).toEqual([...[NAMED, UNNAMED].sort(), 'notes.md']);
  await expect(filesPage.locator('th[aria-sort]')).toHaveCount(0);
  expect(
    await filesPage.locator('#files-table tbody tr').evaluateAll((list) => list.map((tr) => tr.dataset.test))
  ).toEqual(['files-folder-row', 'files-folder-row', 'files-row']);
  expect(await electronApp.evaluate(() => globalThis.__repoListings)).toBe(0);
  // The line at the top counts files only.
  const usage = await filesPage.locator('[data-test="files-dev-usage"]').textContent();
  expect(usage).toBe('DEV1 file · 7 B');
  await expect(filesPage.locator('[data-test="files-usage"]')).toHaveText(/^0 files · 0 B of /);

  // With the node running, a repository it has a name for is listed by it;
  // one it has no name for keeps its id; one seeded by hand is not listed.
  await electronApp.evaluate(() => {
    globalThis.__radicleRunning = true;
  });
  // (The page reads its list again on a change of its fragment.)
  await filesPage.evaluate(() => window.dispatchEvent(new Event('hashchange')));
  await expect(nameText(folder(NAMED))).toHaveText('heartwood');
  await expect(folders).toHaveCount(2);
  await expect(nameText(folder(UNNAMED))).toHaveText(UNNAMED);
  // Folders first still, in their own order by the names they have now.
  expect(await allNames()).toEqual(['heartwood', UNNAMED, 'notes.md']);
  // A folder a `dev:` dApp seeded has the DEV tag after its name, as the
  // dApp's file has: the link, then the tag, in the Name cell.
  for (const row of [folder(NAMED), folder(UNNAMED), fileRows]) {
    await expect(row).toHaveAttribute('data-realm', 'dev');
    const devTag = nameOf(row).locator('[data-test="files-row-dev"]');
    await expect(devTag).toHaveCount(1);
    await expect(devTag).toHaveText('DEV');
    await expect(devTag).toHaveClass('dapps-dev-tag');
    await expect(devTag).toBeVisible();
  }
  expect(
    await nameOf(folder(NAMED)).evaluate((td) => [...td.querySelectorAll('.dp-name > *')].map((n) => n.tagName))
  ).toEqual(['A', 'SPAN']);
  await expect(nameOf(folder(NAMED))).toHaveText('heartwoodDEV');
  await expect(folder(BY_HAND)).toHaveCount(0);
  await expect(filesPage.locator('#files-table')).not.toContainText('by-hand');
  await expect(filesPage.locator('[data-test="files-dev-usage"]')).toHaveText(usage);
  // The id is the row's tooltip either way.
  await expect(folder(NAMED)).toHaveAttribute('title', NAMED);
  await expect(folder(UNNAMED)).toHaveAttribute('title', UNNAMED);

  // The row: the folder icon in its tint, the name as a link, the dApp that
  // seeded it (its icon alone), the Radicle icon in the provider's colour,
  // and nothing under Added or Size.
  const named = folder(NAMED);
  await expect(named.locator('td')).toHaveCount(7);
  const kind = named.locator('td').first().locator('.dp-ficon');
  await expect(kind).toHaveAttribute('data-kind', 'folder');
  await expect(kind).toHaveAttribute('aria-label', 'Repository');
  await expect(kind).toHaveCSS('color', await tokenColour('--dapp-file-folder'));
  await expect(kind.locator('svg path')).toHaveCount(1);
  await expect(kind.locator('svg')).toHaveAttribute('stroke', 'currentColor');
  await expect(fileRows.locator('.dp-ficon')).toHaveAttribute('data-kind', 'text');
  await expect(nameOf(named).locator('a[data-test="files-folder-open"]')).toHaveText('heartwood');
  const seededBy = named.locator('[data-test="files-author-link"]');
  await expect(named.locator('[data-test="files-author-cell"] .dp-who-word')).toHaveText('dApp');
  await expect(named.locator('[data-test="files-author-cell"]')).not.toContainText('Radicle check');
  await expect(seededBy).toHaveAttribute('title', 'Radicle check (DEV)');
  await expect(seededBy).toHaveAttribute('aria-label', 'Radicle check (DEV)');
  await expect(named).toHaveAttribute('data-author', radicleKey);
  await expect(named).toHaveAttribute('data-location', 'radicle');
  const place = named.locator('[data-test="files-location-cell"] .dp-place');
  await expect(place).toHaveCount(1);
  await expect(place).toHaveAttribute('data-place', 'radicle');
  await expect(place).toHaveAttribute('aria-label', 'On Radicle');
  // The specification's Radicle icon, square as its file is, a little
  // smaller than the stroke icons of the column.
  expect(await specIconIn(place)).toEqual(specIcon('radicle'));
  expect(await place.locator('img').evaluate((img) => [img.clientWidth, img.clientHeight])).toEqual([
    10, 10,
  ]);
  await expect(named.locator('td').nth(4)).toHaveText('');
  await expect(named.locator('td').nth(5)).toHaveText('');
  await expect(named.locator('button')).toHaveCount(1);

  // Folders take part in the search (name, id, author), the Filter (its
  // authors and its places) and the sort, as files do.
  const search = filesPage.locator('[data-test="files-search"]');
  for (const [query, nFolders, nFiles] of [
    ['heartw', 1, 0],
    [UNNAMED.slice(6, 20), 1, 0],
    [NAMED.slice(4, 16), 1, 0],
    ['radicle check', 2, 0],
    ['notes', 0, 1],
    ['nothing like it', 0, 0],
  ]) {
    await search.fill(query);
    await expect(folders).toHaveCount(nFolders);
    await expect(fileRows).toHaveCount(nFiles);
  }
  await expect(filesPage.locator('#files-empty-text')).toHaveText('No file matches');
  await search.fill('');
  const filter = filesPage.locator('[data-test="files-filter"]');
  const pick = async (value) => {
    await filter.click();
    await filesPage.locator(`.dp-menu .dp-menu-i[data-value="${value}"]`).click();
  };
  const shows = async (nFolders, nFiles) => {
    await expect(folders).toHaveCount(nFolders);
    await expect(fileRows).toHaveCount(nFiles);
  };
  await expect(filter).toHaveText('FilterAll');
  await filter.click();
  await expect(filesPage.locator('.dp-menu .dp-menu-i')).toHaveText([
    'All',
    'Files check',
    'Radicle check',
    'Files (private)',
    'Swarm',
    'Radicle',
    'Files (shared)',
  ]);
  await expect(filesPage.locator('.dp-menu .dp-menu-h')).toHaveText(['Author', 'Location']);
  await expect(filesPage.locator('.dp-menu [role="group"][aria-label="Author"] .dp-menu-i')).toHaveText([
    'Files check',
    'Radicle check',
  ]);
  await filesPage.keyboard.press('Escape');
  await pick(`author:${radicleKey}`);
  await expect(filter).toHaveText('FilterRadicle check');
  await expect(filter).toHaveAttribute('data-author', radicleKey);
  await shows(2, 0);
  // Another author takes the first one's place.
  await pick(`author:${filesKey}`);
  await expect(filter).toHaveText('FilterFiles check');
  await shows(0, 1);
  // The author that is on, picked again, clears the group.
  await pick(`author:${filesKey}`);
  await expect(filter).toHaveText('FilterAll');
  await expect(filter).toHaveAttribute('data-author', '');
  await shows(2, 1);
  for (const [where, nFolders, nFiles] of [
    ['radicle', 2, 0],
    ['device', 0, 1],
    ['private', 0, 0],
    ['swarm', 0, 0],
  ]) {
    await pick(`place:${where}`);
    await expect(filter).toHaveAttribute('data-place', where);
    await shows(nFolders, nFiles);
  }
  await pick('');
  await expect(filter).toHaveText('FilterAll');
  await shows(2, 1);
  // An author and a place together: both narrow the list.
  await pick(`author:${radicleKey}`);
  await pick('place:radicle');
  await expect(filter).toHaveText('FilterRadicle check · Radicle');
  await expect(filter).toHaveAttribute('data-author', radicleKey);
  await expect(filter).toHaveAttribute('data-place', 'radicle');
  await shows(2, 0);
  await pick('place:device');
  await expect(filter).toHaveText('FilterRadicle check · Files (shared)');
  await shows(0, 0);
  await expect(filesPage.locator('#files-empty-text')).toHaveText('No file matches');
  await pick(`author:${filesKey}`);
  await expect(filter).toHaveText('FilterFiles check · Files (shared)');
  await shows(0, 1);
  await pick('place:radicle');
  await shows(0, 0);
  await pick('');
  await expect(filter).toHaveAttribute('data-author', '');
  await expect(filter).toHaveAttribute('data-place', '');
  await shows(2, 1);
  // A heading orders folders and files together; its third click clears the
  // sort, and the folders are first again.
  const heading = (by) => filesPage.locator(`.dp-th[data-sort="${by}"]`);
  expect(await allNames()).toEqual(['heartwood', UNNAMED, 'notes.md']);
  await heading('name').click();
  expect(await allNames()).toEqual(['heartwood', 'notes.md', UNNAMED]);
  await expect(filesPage.locator('th[aria-sort]')).toHaveAttribute('aria-sort', 'ascending');
  await heading('name').click();
  expect(await allNames()).toEqual([UNNAMED, 'notes.md', 'heartwood']);
  await expect(filesPage.locator('th[aria-sort]')).toHaveAttribute('aria-sort', 'descending');
  await heading('name').click();
  expect(await allNames()).toEqual(['heartwood', UNNAMED, 'notes.md']);
  await expect(filesPage.locator('th[aria-sort]')).toHaveCount(0);
  await expect(filesPage.locator('#files-table .dp-sort')).toHaveCount(0);
  for (const by of ['author', 'location', 'date', 'size']) {
    await heading(by).click();
    await expect(filesPage.locator('#files-table tbody tr')).toHaveCount(3);
    await expect(filesPage.locator('th[aria-sort]')).toHaveAttribute('aria-sort', 'ascending');
  }
  // Added, ascending: the folders, which have no date, are the oldest; turned,
  // the file is first: a chosen sort does not keep the folders on top.
  await heading('date').click();
  expect(await allNames()).toEqual([UNNAMED, 'heartwood', 'notes.md']);
  await heading('date').click();
  expect(await allNames()).toEqual(['notes.md', 'heartwood', UNNAMED]);
  await heading('date').click();
  await expect(filesPage.locator('th[aria-sort]')).toHaveCount(0);
  expect(await allNames()).toEqual(['heartwood', UNNAMED, 'notes.md']);
  // Export is of files: a folder is in neither choice.
  await filesPage.locator('[data-test="files-export"]').click();
  await expect(filesPage.locator('.dp-menu .dp-menu-i')).toHaveText(['All 1 file']);
  await filesPage.keyboard.press('Escape');

  const startTheme = await filesPage.evaluate(() => document.documentElement.dataset.theme || '');
  const folderTints = [];
  for (const theme of ['dark', 'light']) {
    await filesPage.evaluate((t) => {
      document.documentElement.dataset.theme = t;
    }, theme);
    folderTints.push(await tokenColour('--dapp-file-folder'));
    await expect(kind).toHaveCSS('color', folderTints.at(-1));
    await filesPage.screenshot({ path: testInfo.outputPath(`files-folders-${theme}.png`), fullPage: true });
  }
  expect(folderTints[0]).not.toBe(folderTints[1]);
  await filesPage.evaluate((t) => {
    if (t) document.documentElement.dataset.theme = t;
    else delete document.documentElement.dataset.theme;
  }, startTheme);

  // A dApp author's icon and word, with the arrow that shows after them, are
  // a link to that dApp's details page (a folder's and a file's alike), where
  // the Radicle tile lists the same repositories.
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

  // A folder's menu: Open, Copy, then Delete after the rule, in the danger
  // colour. No Mark and no Publish to Swarm.
  const menuItems = filesPage.locator('.dp-menu .dp-menu-i');
  const item = (id) => filesPage.locator(`.dp-menu [data-test="files-row-${id}"]`);
  const more = (rid) => folder(rid).locator('[data-test="files-more"]');
  await expect(more(NAMED)).toHaveAttribute('aria-label', 'Actions for heartwood');
  await more(NAMED).click();
  await expect(menuItems).toHaveText(['Open', 'Copy', 'Delete']);
  expect(
    await filesPage
      .locator('.dp-menu > *')
      .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('role') + (n.dataset.test ? ` ${n.dataset.test}` : '')))
  ).toEqual(['menuitem files-row-open', 'menuitem files-row-copy', 'separator', 'menuitem files-row-delete']);
  for (const absent of ['mark', 'publish']) await expect(item(absent)).toHaveCount(0);
  await expect(item('delete')).toHaveCSS('color', await tokenColour('--danger'));
  await filesPage.keyboard.press('Escape');

  // Open, and a click on the name: the repository's page in a new tab, the
  // address a `rad:` source has on the details page. (What the chrome is
  // asked to open is recorded here; no repository page is loaded.)
  await electronApp.evaluate(({ ipcMain }) => {
    globalThis.__opened = [];
    ipcMain.removeHandler('internal:open-url-in-new-tab');
    ipcMain.handle('internal:open-url-in-new-tab', (_event, url) => {
      globalThis.__opened.push(url);
      return { success: true };
    });
  });
  await nameOf(named).locator('a').click();
  await more(UNNAMED).click();
  await item('open').click();
  await expect.poll(() => electronApp.evaluate(() => globalThis.__opened)).toEqual([NAMED, UNNAMED]);

  // Copy: the `rad:` id, as text; the row's button shows a check for a moment.
  await more(NAMED).click();
  await item('copy').click();
  await expect(filesPage.locator('.dp-menu')).toHaveCount(0);
  await expect(more(NAMED)).toHaveClass(/done/);
  await expect(more(NAMED)).toHaveAttribute('aria-label', 'heartwood copied');
  expect(await electronApp.evaluate(() => globalThis.__textCopies)).toEqual([NAMED]);
  await expect(more(NAMED)).not.toHaveClass(/done/, { timeout: 5000 });
  await expect(more(NAMED)).toHaveAttribute('aria-label', 'Actions for heartwood');

  // Delete unseeds it, behind a confirm that says so. Cancel asks
  // main for nothing.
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
  await more(NAMED).click();
  await item('delete').click();
  await expect
    .poll(() => filesPage.evaluate(() => window.__confirms))
    .toEqual(['Delete heartwood? This unseeds the repository on this node.']);
  expect(await electronApp.evaluate(() => globalThis.__unseeds)).toEqual([]);
  await expect(folders).toHaveCount(2);
  // Confirmed while Radicle cannot do it: the page says so and the row stays.
  await filesPage.evaluate(() => {
    window.__confirmAnswer = true;
  });
  await more(NAMED).click();
  await item('delete').click();
  await expect
    .poll(() => filesPage.evaluate(() => window.__alerts))
    .toEqual(['The repository is still seeded: Radicle could not unseed it. Is the Radicle node running?']);
  // The details page's Unseed path: that dApp's own unseed, as the user's act.
  expect(await electronApp.evaluate(() => globalThis.__unseeds)).toEqual([
    ['radicle_unseed', NAMED, radicleKey, true],
  ]);
  await expect(folders).toHaveCount(2);
  expect(await seedsInMain()).toEqual([NAMED, UNNAMED]);
  // Confirmed, and done: the row goes, the record with it, and it is in the log.
  await electronApp.evaluate(() => {
    globalThis.__unseedWorks = true;
  });
  await more(NAMED).click();
  await item('delete').click();
  await expect(folders).toHaveCount(1);
  await expect(folder(UNNAMED)).toHaveCount(1);
  await expect(fileRows).toHaveCount(1);
  expect(await seedsInMain()).toEqual([UNNAMED]);
  expect((await filesPage.evaluate(() => window.__alerts)).length).toBe(1);
  const logged = await electronApp.evaluate(() => {
    const req = process.mainModule.require;
    const activity = req(req('path').join(process.cwd(), 'src/main/dapps/activity-log.js'));
    return activity
      .currentSession()
      .rows.filter((r) => r.kind === 'change' && r.event === 'provider-control')
      .map((r) => [r.detail.provider, r.detail.action, r.detail.target]);
  });
  expect(logged).toEqual([['radicle', 'unseed', NAMED]]);
  // The details page's Radicle tile has the one that is left: the same records.
  expect(
    await filesPage.evaluate(
      (k) => window.freedomAPI.dappsGet(k).then((d) => d.sections.find((x) => x.id === 'radicle').radicle.seeds),
      radicleKey
    )
  ).toEqual([UNNAMED]);
  // What a dApp author's link asks the chrome to open (recorded since Open was).
  await folders.locator('[data-test="files-author-link"]').click();
  await expect
    .poll(() => electronApp.evaluate(() => globalThis.__opened.at(-1)))
    .toBe(`freedom://dapps/${encodeURIComponent(radicleKey)}`);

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
  expect(await whoBox(folders.locator('[data-test="files-author-cell"]'))).toEqual(agentBox);
  // The search finds a row by the word its Author cell shows.
  await search.fill('agent');
  await expect(fileRows).toHaveCount(1);
  await expect(folders).toHaveCount(0);
  await search.fill('dapp');
  await expect(fileRows).toHaveCount(1);
  await expect(folders).toHaveCount(1);
  await search.fill('');
});
