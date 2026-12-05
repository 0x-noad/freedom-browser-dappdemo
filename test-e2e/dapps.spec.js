// window.dapp end to end (FreedomBrowserDappSpec): the development realm,
// detection, the consent sheet in the Dapps pane, the Files provider's
// conformance fixture, decline caching, pause, update notice and the
// internal pages. Uses the test-dapps/ static server over a real local port
// (the harness's http stub is removed for the default session).

const path = require('path');
const fs = require('fs');
const { test, expect } = require('./fixtures');
const { start } = require('../test-dapps/serve');

test.use({ seedSettings: { dappsDeveloperRealm: true } });

let server;
let port;
test.beforeAll(async () => {
  ({ server, port } = await start(0));
});
test.afterAll(async () => {
  await new Promise((r) => server.close(r));
});

const {
  allowRealHttp,
  navigate,
  waitForGuest,
  evalInGuest,
  pageFor,
  addDapp,
  openFolders,
} = require('./dapps-helpers');

test.describe('window.dapp in the development realm', () => {
  test('detection, consent sheet, Files fixture, decline cache and pause', async ({
    electronApp,
    window,
  }, testInfo) => {
    test.setTimeout(120000);
    await allowRealHttp(electronApp);

    // A plain http page is not a dapp: no window.dapp, no indicator.
    const plain = `http://localhost:${port}/`;
    await navigate(window, plain);
    await waitForGuest(electronApp, plain);
    expect(await evalInGuest(window, plain, 'typeof window.dapp')).toBe('undefined');
    await expect(window.locator('#dapp-indicator')).toBeHidden();

    // The Files fixture: a dev:files dapp.
    const url = `http://files.localhost:${port}/`;
    await navigate(window, url);
    await waitForGuest(electronApp, url);
    expect(await evalInGuest(window, url, 'window.dapp && window.dapp.specVersion')).toBe('1');
    expect(await evalInGuest(window, url, 'window.dapp.isFreedomBrowser')).toBe(true);
    // SPEC §10.1: a dApp that is not added is yellow, and its label says so.
    await expect(window.locator('#dapp-indicator')).toBeVisible();
    await expect(window.locator('#dapp-indicator')).toHaveAttribute('data-colour', 'yellow');
    await expect(window.locator('#dapp-indicator')).toHaveAttribute('aria-label', 'Not connected');

    // Public tier works before any grant; gated calls are 4100 unauthorized.
    const quota = await evalInGuest(window, url, 'window.dapp.files.getQuota()');
    expect(quota.fileLimit).toBe(536870912);
    const unauth = await evalInGuest(
      window,
      url,
      'window.dapp.files.list({ author: "self" }).then(() => "resolved", (e) => e.code + " " + e.data.reason)'
    );
    expect(unauth).toBe('4100 unauthorized');

    // The page requests; the sheet renders in the Dapps pane with the key as identity.
    await evalInGuest(
      window,
      url,
      'window.__grant = window.dapp.requestCapabilities({ capabilities: [{ id: "files:own" }, { id: "files:read" }] }).then((g) => ({ ok: g }), (e) => ({ err: { code: e.code, reason: e.data && e.data.reason } })); "sent"'
    );
    const sheet = window.locator('#sidebar-dapp-sheet');
    await expect(sheet).toBeVisible({ timeout: 10000 });
    await expect(window.locator('#dapp-sheet-key')).toHaveText(`dev:files:${port}`);
    // providers/files.md §9.1: two rows under Requested permissions, each
    // tagged with its provider, its string verbatim, its toggle on, and its
    // disclosure behind the row's (i).
    await expect(window.locator('#dapp-sheet-title')).toHaveText('Add dApp');
    const requested = window.locator('[data-test="dapp-sheet-list-requested"] .dapps-perm');
    await expect(requested).toHaveCount(2);
    for (const [id, label, disclosure] of [
      [
        'files:own',
        'Store files on this device',
        'Allows this dApp to create and manage its own files. Files are shared (visible to your other dApps) unless the dApp marks them private (visible only to you).',
      ],
      [
        'files:read',
        'Read files other dApps shared',
        'Allows this dApp to read shared files added by you, your other dApps or Freedom Agent. It cannot read other dApps’ private files.',
      ],
    ]) {
      const row = window.locator(`.dapps-perm[data-id="${id}"]`);
      await expect(row.locator('.dapps-provider')).toHaveText('Files');
      await expect(row.locator('.dapps-perm-text')).toContainText(label);
      await expect(row.locator('input[data-role="grant"]')).toBeChecked();
      await expect(row.locator('.dapps-note')).toBeHidden();
      await row.locator('.dapps-info').click();
      await expect(row.locator('.dapps-note')).toBeVisible();
      await expect(row.locator('.dapps-note')).toHaveText(disclosure);
    }
    // SPEC §4.6: the fixture is unsigned: a red tag in the header, beside the
    // version, and the warning after the list. A dev dApp carries the DEV tag
    // beside its name.
    await expect(window.locator('#dapp-sheet-tags .dapps-tag')).toHaveText(['v1.0.0', 'unsigned']);
    await expect(window.locator('[data-test="dapp-sheet-signing"]')).toHaveText('unsigned');
    await expect(window.locator('[data-test="dapp-sheet-warnings"]')).toHaveText(
      'This dApp is not signed by its author.'
    );
    await expect(window.locator('[data-test="dapp-sheet-dev"]')).toBeVisible();
    // No always-allow anywhere on the sheet: a row's one control is its toggle.
    expect(await window.locator('#dapp-sheet-body input').count()).toBe(2);
    // The standing note, and the sheet's own verbs.
    await expect(window.locator('[data-test="dapps-note-permissions-settings"]')).toContainText(
      'You can update permissions at any time in this dApp’s settings.'
    );
    await expect(window.locator('#dapp-sheet-reject')).toHaveText('Decline');
    await expect(window.locator('#dapp-sheet-approve')).toHaveText('Add');
    // A prompt waiting: orange, Action required (the waiting dot is gone, §10.1).
    await expect(window.locator('#dapp-indicator')).toHaveAttribute('data-colour', 'orange');
    await expect(window.locator('#dapp-indicator')).toHaveAttribute('aria-label', 'Action required');
    await window.screenshot({ path: testInfo.outputPath('consent-sheet.png') });

    // Add.
    await window.locator('#dapp-sheet-approve').click();
    await expect(sheet).toBeHidden();
    const grant = await evalInGuest(window, url, 'window.__grant');
    expect(grant.ok).toBeTruthy();
    expect(grant.ok.capabilities.map((c) => c.id).sort()).toEqual([
      'files:own',
      'files:read',
    ]);
    await expect(window.locator('#dapp-indicator')).toHaveAttribute('data-state', 'connected');
    await expect(window.locator('#dapp-indicator')).toHaveAttribute('data-colour', 'purple');
    await expect(window.locator('#dapp-indicator')).toHaveAttribute('aria-label', 'Connected');

    // Pause from the pane: calls reject 4100 disabled; resume restores silently.
    await window
      .locator('[data-test="sidebar-tab-dapps"]')
      .click()
      .catch(() => {});
    const banner = window.locator('#dapps-banner');
    await expect(window.locator('#dapps-banner-state')).toHaveText('Connected');
    await expect(banner).toHaveAttribute('data-colour', 'purple');
    // The banner's three buttons are icons whose accessible names are the words (§10.2).
    await expect(banner.getByRole('button', { name: 'Details' })).toBeEnabled();
    await expect(banner.getByRole('button', { name: 'Files' })).toBeEnabled();
    await banner.getByRole('button', { name: 'Pause' }).click();
    await expect(window.locator('#dapps-banner-state')).toHaveText('Paused');
    await expect(banner).toHaveAttribute('data-colour', 'yellow');
    await expect(window.locator('#dapps-banner-help')).toHaveText('Click the play button to resume.');
    await expect(window.locator('#dapp-indicator')).toHaveAttribute('data-colour', 'yellow');
    const disabled = await evalInGuest(
      window,
      url,
      'window.dapp.files.list({ author: "self" }).then(() => "resolved", (e) => e.code + " " + e.data.reason)'
    );
    expect(disabled).toBe('4100 disabled');
    await banner.getByRole('button', { name: 'Resume' }).click();
    await expect(window.locator('#dapps-banner-state')).toHaveText('Connected');
    expect(
      await evalInGuest(
        window,
        url,
        'window.dapp.files.list({ author: "self" }).then(() => "resolved")'
      )
    ).toBe('resolved');

    // A different request re-shows the sheet; declining caches for the document.
    await evalInGuest(
      window,
      url,
      'window.__g2 = window.dapp.requestCapabilities({ capabilities: [{ id: "files:own" }] }).then(() => "resolved", (e) => e.code + " " + e.data.reason); "sent"'
    );
    await expect(sheet).toBeVisible({ timeout: 10000 });
    await window.locator('#dapp-sheet-reject').click();
    expect(await evalInGuest(window, url, 'window.__g2')).toBe('4001 user_rejected');
    expect(
      await evalInGuest(
        window,
        url,
        'window.dapp.requestCapabilities({ capabilities: [{ id: "files:own" }] }).then(() => "resolved", (e) => e.code + " " + e.data.reason)'
      )
    ).toBe('4001 user_rejected');
    await expect(sheet).toBeHidden();
    // Run the fixture's own checks (every files_* method, errors, events, rate limit).
    await evalInGuest(window, url, 'document.getElementById("run").click(); "clicked"');
    await expect
      .poll(() => evalInGuest(window, url, 'document.querySelector("#summary").textContent'), {
        timeout: 90000,
      })
      .toMatch(/^\d+ passed, \d+ failed, \d+ skipped$/);
    await expect
      .poll(
        () =>
          evalInGuest(
            window,
            url,
            'document.querySelectorAll("#results td.fail").length > 0 || document.querySelectorAll("#results tbody tr").length >= 25'
          ),
        { timeout: 90000 }
      )
      .toBe(true);
    const rows = await evalInGuest(
      window,
      url,
      '[...document.querySelectorAll("#results tbody tr")].map((tr) => [...tr.children].map((td) => td.textContent).join(" | "))'
    );
    await testInfo.attach('files-fixture-results.txt', {
      body: rows.join('\n'),
      contentType: 'text/plain',
    });
    fs.writeFileSync(testInfo.outputPath('files-fixture-results.txt'), rows.join('\n'));
    await window.screenshot({ path: testInfo.outputPath('dapps-pane-connected.png') });
    const failures = rows.filter((r) => r.includes('| FAIL |'));
    expect(failures, rows.join('\n')).toEqual([]);
    expect(rows.length).toBeGreaterThanOrEqual(25);
  });

  test('a site without a manifest is not a dapp; a /1 site is not a dapp', async ({
    electronApp,
    window,
  }) => {
    await allowRealHttp(electronApp);
    const url = `http://nomanifest.localhost:${port}/`;
    await navigate(window, url);
    await waitForGuest(electronApp, url);
    expect(await evalInGuest(window, url, 'typeof window.dapp')).toBe('object');
    await expect
      .poll(() =>
        evalInGuest(
          window,
          url,
          'document.querySelector("#request") && document.querElementById === undefined && document.querySelector("#request").textContent'
        )
      )
      .toBe('4100 no_manifest');
    // Without a valid manifest every call beyond the public tier is no_manifest (§6.4).
    expect(await evalInGuest(window, url, 'document.querySelector("#list").textContent')).toBe(
      '4100 no_manifest'
    );
    // Public answers to a site without a record carry no user state (§6.2):
    // no provider status or reason, no pool figures.
    await expect
      .poll(() =>
        evalInGuest(window, url, 'document.querySelector("#status") && document.querySelector("#status").textContent')
      )
      .toMatch(/^no provider status/);
    await expect
      .poll(() =>
        evalInGuest(window, url, 'document.querySelector("#quota") && document.querySelector("#quota").textContent')
      )
      .toMatch(/^files quota: no pool figures; used 0, free (\d+) of \1$/);
    // SPEC §10.1: a `dev:` tab has the label, grey while the site has no valid manifest.
    const indicator = window.locator('#dapp-indicator');
    await expect(indicator).toBeVisible();
    await expect(indicator).toHaveAttribute('data-colour', 'grey');
    await expect(indicator).toHaveAttribute('aria-label', 'Not a dApp');

    const legacy = `http://legacy.localhost:${port}/`;
    await navigate(window, legacy);
    await waitForGuest(electronApp, legacy);
    await expect
      .poll(() =>
        evalInGuest(
          window,
          legacy,
          'document.querySelector("#manifest") && document.querySelector("#manifest").textContent'
        )
      )
      .toBe('4100 no_manifest');
    await expect(indicator).toBeVisible();
    await expect(indicator).toHaveAttribute('data-colour', 'grey');
    // The indicator opens the pane; the banner is the state row alone.
    await indicator.click();
    await expect(window.locator('#dapps-banner')).toBeVisible();
    await expect(window.locator('#dapps-banner-state')).toHaveText('Not a dApp');
    await expect(window.locator('#dapps-banner')).toHaveAttribute('data-colour', 'grey');
    await expect(window.locator('#dapps-banner-body')).toBeHidden();
    await expect(window.locator('#dapps-banner-go')).toBeHidden();
  });

  test('update notice: a changed manifest blocks calls until approved', async ({
    electronApp,
    window,
  }) => {
    test.setTimeout(90000);
    await allowRealHttp(electronApp);
    const dir = path.join(__dirname, '..', 'test-dapps', 'core');
    const manifestPath = path.join(dir, 'freedom-manifest.json');
    const original = fs.readFileSync(manifestPath, 'utf8');
    try {
      const url = `http://core.localhost:${port}/`;
      await navigate(window, url);
      await waitForGuest(electronApp, url);
      await evalInGuest(
        window,
        url,
        'window.__g = window.dapp.requestCapabilities({ capabilities: [{ id: "files:own" }] }).then(() => "ok", (e) => e.code); "sent"'
      );
      await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 10000 });
      await window.locator('#dapp-sheet-approve').click();
      expect(await evalInGuest(window, url, 'window.__g')).toBe('ok');

      // Bump the version and add a capability, then reload.
      const bumped = JSON.parse(original);
      bumped.version = '1.1.0';
      bumped.capabilities.files.read = { why: 'New in 1.1.0.' };
      // §4.2, §5.3: the author's note on this build.
      const note = {
        text: 'Reads your shared files now.\nNothing you saved <b>changes</b>: see example.org.',
        url: 'https://example.org/core/1.1.0',
      };
      bumped.releaseNote = note;
      fs.writeFileSync(manifestPath, JSON.stringify(bumped, null, 2));
      await navigate(window, url);
      await waitForGuest(electronApp, url);
      await expect
        .poll(
          () =>
            evalInGuest(
              window,
              url,
              'window.dapp.files.list({ author: "self" }).then(() => "resolved", (e) => e.code + " " + e.data.reason)'
            ),
          { timeout: 15000 }
        )
        .toBe('4100 update_pending');
      const m = await evalInGuest(window, url, 'window.dapp.getManifest()');
      expect(m.updatePending).toBe(true);
      expect(m.pendingVersion).toBe('1.1.0');

      // Review in the pane: the row the new build asks for starts on (it is
      // switched off here, to refuse it); OK applies the update.
      await window.locator('#dapp-indicator').click();
      await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 10000 });
      await expect(window.locator('#dapp-sheet-title')).toHaveText('Update');
      await expect(window.locator('[data-test="dapp-sheet-sub"]')).toHaveText('was updated…');
      await expect(window.locator('[data-test="dapp-notice-version"]')).toContainText(
        '1.0.0 → 1.1.0'
      );
      // §5.3: the note is new, so it is shown: the last row of the facts,
      // before the rows the build asks for. Under the row's label, the
      // author's words as plain text with their line breaks; at the bottom
      // of the row the host's link, which names the address in its tooltip.
      const noteBox = window.locator('[data-test="dapp-release-note"]');
      await expect(noteBox.locator('xpath=preceding-sibling::*[1]')).toHaveText('Release notes');
      await expect(
        window.locator('[data-test="dapp-notice-facts"] > :last-child')
      ).toHaveAttribute('data-test', 'dapp-notice-release-note');
      const noteText = noteBox.locator('[data-test="dapp-release-note-text"]');
      expect(await noteText.evaluate((n) => [n.textContent, n.childElementCount])).toEqual([
        note.text,
        0,
      ]);
      await expect(noteText).toHaveCSS('white-space', 'pre-wrap');
      const noteLink = noteBox.locator('[data-test="dapp-release-note-url"]');
      await expect(noteLink).toHaveText('More from the author');
      await expect(noteLink).toHaveAttribute('title', note.url);
      await expect(noteBox.locator(':scope > :last-child')).toHaveAttribute(
        'data-test',
        'dapp-release-note-url'
      );
      await expect(noteBox.locator('a')).toHaveCount(0);
      await expect(noteBox.locator('[data-test="dapp-release-note-caution"]')).toHaveCount(0);
      expect(
        await window.evaluate(() => {
          const one = (t) => document.querySelector(`[data-test="${t}"]`);
          const before = (a, b) =>
            Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
          return [
            one('dapp-notice-facts').contains(one('dapp-release-note')),
            before(one('dapp-release-note'), one('dapp-sheet-list-requested')),
          ];
        })
      ).toEqual([true, true]);
      const newRow = window.locator(
        '[data-test="dapp-sheet-list-requested"] .dapps-perm[data-id="files:read"] input[data-role="grant"]'
      );
      await expect(newRow).toBeChecked();
      await newRow.uncheck();
      await expect(window.locator('#dapp-sheet-reject')).toHaveText('Decline');
      await expect(window.locator('#dapp-sheet-approve')).toHaveText('OK');
      await window.locator('#dapp-sheet-approve').click();
      await expect
        .poll(
          () =>
            evalInGuest(
              window,
              url,
              'window.dapp.files.list({ author: "self" }).then(() => "resolved", (e) => e.code + " " + e.data.reason)'
            ),
          { timeout: 15000 }
        )
        .toBe('resolved');
      const g = await evalInGuest(window, url, 'window.dapp.getCapabilities()');
      expect(g.capabilities.map((c) => c.id)).toEqual(['files:own']);
      expect((await evalInGuest(window, url, 'window.dapp.getManifest()')).version).toBe('1.1.0');

      // §10.4: the approved build's note on the details page, with its address.
      await navigate(window, `freedom://dapps/${encodeURIComponent(`dev:core:${port}`)}`);
      const details = await pageFor(electronApp, '/pages/dapps.html');
      const kept = details.locator('[data-test="dapp-release-note"]');
      await expect(kept).toBeVisible();
      expect(
        await kept.locator('[data-test="dapp-release-note-text"]').evaluate((n) => n.textContent)
      ).toBe(note.text);
      await expect(kept.locator('[data-test="dapp-release-note-url"]')).toHaveText(note.url);
      // §6.12: the approval keeps the note it showed, as the author's words.
      await navigate(window, 'freedom://dapps/log');
      const approved = details.locator('[data-test="dlog-row"]', { hasText: 'Approved the' });
      await expect(approved).toHaveCount(1);
      expect(await approved.locator('.dlog-author').evaluate((n) => n.textContent)).toBe(note.text);
      await expect(approved).toContainText(`. From the author: `);
      await expect(approved).toContainText(`(${note.url})`);
    } finally {
      fs.writeFileSync(manifestPath, original);
    }
  });

  test('freedom://dapps lists the added dapp and freedom://files opens', async ({
    electronApp,
    window,
  }, testInfo) => {
    await allowRealHttp(electronApp);
    const url = `http://core.localhost:${port}/`;
    await navigate(window, url);
    await waitForGuest(electronApp, url);
    await evalInGuest(
      window,
      url,
      'window.__g = window.dapp.requestCapabilities({ capabilities: [{ id: "files:own" }] }).then(() => "ok", (e) => e.code); "sent"'
    );
    await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 10000 });
    await window.locator('#dapp-sheet-approve').click();
    await evalInGuest(
      window,
      url,
      'window.dapp.files.write({ name: "hello.txt", data: "hello", type: "text/plain", visibility: "private" })'
    );

    // SPEC §10.2: the developer setting's section starts collapsed; its tag shows on the header.
    await expect(window.locator('[data-test="dapps-dev-on-tag"]')).toBeVisible();
    await expect(window.locator('[data-test="dapps-dev-group"]')).toHaveAttribute('aria-expanded', 'false');
    await expect(window.locator('[data-test="dapps-toggle-dev"]')).toBeChecked();
    await expect(window.locator('[data-test="dapps-store-warning"]')).toBeHidden();

    await navigate(window, 'freedom://dapps');
    const dappsPage = await pageFor(electronApp, '/pages/dapps.html');
    await expect(dappsPage.locator('[data-test="dapp-tile"]')).toHaveCount(1);
    await dappsPage.screenshot({ path: testInfo.outputPath('launcher.png'), fullPage: true });
    await expect(dappsPage.locator('[data-test="dapp-tile"] .dp-tile-key')).toHaveText(`dev:core:${port}`);
    await dappsPage.locator('[data-test="dapp-tile"]').click();
    await expect(dappsPage.locator('[data-test="dapp-details"]')).toBeVisible();
    await expect(dappsPage.locator('#d-key')).toHaveText(`dev:core:${port}`);
    await expect(dappsPage.locator('[data-test="cap-row-files:own"]')).toBeVisible();
    // The details page's left column: About, then a tile per provider the dApp
    // holds something under. The manifest declares a Radicle row too, but
    // nothing is granted or stored under it: no tile, and no permission row.
    await expect(dappsPage.locator('[data-test="dapp-section-files"] [data-test="files-usage"]')).toHaveText(
      '5 B of 1 GB'
    );
    await expect(dappsPage.locator('[data-test="dapp-section-files"] [data-test="files-counts"]')).toHaveText(
      '1 file'
    );
    await expect(dappsPage.locator('[data-test="dapp-tiles"] .dp-card-h .dp-ptag')).toHaveText([
      'About',
      'Files',
    ]);
    await expect(dappsPage.locator('[data-test="dapp-section-radicle"]')).toHaveCount(0);
    await expect(dappsPage.locator('[data-test="cap-row-radicle:node"]')).toHaveCount(0);
    await expect(dappsPage.locator('[data-test="dapp-section-wallet"]')).toHaveCount(0);
    await dappsPage.screenshot({ path: testInfo.outputPath('details.png'), fullPage: true });

    await navigate(window, 'freedom://files');
    const filesPage = await pageFor(electronApp, '/pages/files.html');
    // SPEC §10.8: a dev file sits among the rest in the one table; its author
    // is the dApp's icon and the word "dApp", named "(DEV)" in its tooltip;
    // the development pool's usage is beside the pool's, not in it.
    await openFolders(filesPage);
    const fileRow = filesPage.locator('[data-test="files-row"]');
    await expect(fileRow).toHaveCount(1);
    await expect(fileRow).toContainText('hello.txt');
    await expect(fileRow).toHaveAttribute('data-author', `dev:core:${port}`);
    await expect(fileRow).toHaveAttribute('data-realm', 'dev');
    await expect(fileRow.locator('td.name [data-test="files-row-dev"]')).toHaveText('DEV');
    const fileAuthor = fileRow.locator('[data-test="files-author-cell"]');
    await expect(fileAuthor.locator('.dp-who-word')).toHaveText('dApp');
    await expect(fileAuthor).not.toContainText('Core check');
    await expect(fileAuthor.locator('.dp-who .dp-mini')).toBeVisible();
    await expect(fileAuthor.locator('.dp-who')).toHaveAttribute('title', 'Core check (DEV)');
    await expect(fileAuthor.locator('.dp-who')).toHaveAttribute('aria-label', 'Core check (DEV)');
    await expect(fileAuthor.locator('.dp-who')).toHaveAttribute('data-test', 'files-author-link');
    await expect(filesPage.locator('#explorer h2')).toHaveCount(0);
    await expect(filesPage.locator('#files-empty')).toBeHidden();
    await expect(filesPage.locator('[data-test="files-usage"]')).toHaveText('0 files · 0 B of 8 GB');
    await expect(filesPage.locator('[data-test="files-dev-usage"]')).toHaveText('DEV1 file · 5 B');
    await filesPage.screenshot({ path: testInfo.outputPath('files.png'), fullPage: true });
  });
  test('signed manifests: an ordinary update keeps grants; a signing-key change withdraws them', async ({
    electronApp,
    window,
  }) => {
    test.setTimeout(90000);
    await allowRealHttp(electronApp);
    const { signManifest } = require('../src/main/dapps/manifest-signature');
    const crypto = require('crypto');
    const dir = path.join(__dirname, '..', 'test-dapps', 'signed');
    const manifestPath = path.join(dir, 'freedom-manifest.json');
    const original = fs.readFileSync(manifestPath, 'utf8');
    const unsigned = JSON.parse(original);
    delete unsigned.publicKey;
    delete unsigned.signature;
    const seedA = crypto
      .createHash('sha256')
      .update(`freedom-dapp-fixture:${unsigned.name}`)
      .digest();
    const seedB = crypto.createHash('sha256').update('another key').digest();
    try {
      const url = `http://signed.localhost:${port}/`;
      await navigate(window, url);
      await waitForGuest(electronApp, url);
      await expect
        .poll(() => evalInGuest(window, url, 'document.getElementById("manifest").textContent'))
        .toContain('"signed":true');
      await evalInGuest(
        window,
        url,
        'window.__g = window.dapp.requestCapabilities({ capabilities: [{ id: "files:own" }] }).then(() => "ok", (e) => e.code); "sent"'
      );
      await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 10000 });
      // A signed dApp: the header says so, and there is no warning.
      await expect(window.locator('[data-test="dapp-sheet-signing"]')).toHaveText('signed');
      await expect(window.locator('[data-test="dapp-sheet-warnings"]')).toHaveCount(0);
      await window.locator('#dapp-sheet-approve').click();
      expect(await evalInGuest(window, url, 'window.__g')).toBe('ok');

      // Same key, new version: an ordinary update notice; OK keeps the grant.
      fs.writeFileSync(
        manifestPath,
        JSON.stringify(signManifest({ ...unsigned, version: '1.0.1' }, seedA), null, 2)
      );
      await navigate(window, url);
      await waitForGuest(electronApp, url);
      await expect
        .poll(() =>
          evalInGuest(window, url, 'window.dapp.getManifest().then((m) => m.updatePending)')
        )
        .toBe(true);
      await window.locator('#dapp-indicator').click();
      await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 10000 });
      await expect(window.locator('#dapp-sheet-title')).toHaveText('Update');
      // SPEC §5.3, §5.7: a signed dapp's notice says the key is the same one.
      await expect(window.locator('[data-test="dapp-notice-signing"] .dapps-kv-value')).toHaveText('Same key');
      await expect(window.locator('[data-test="dapp-sheet-signing"]')).toHaveText('signed');
      await expect(window.locator('[data-test="dapp-sheet-warnings"]')).toHaveCount(0);
      await window.locator('#dapp-sheet-approve').click();
      await expect
        .poll(() =>
          evalInGuest(
            window,
            url,
            'window.dapp.getCapabilities().then((g) => g.capabilities.length)'
          )
        )
        .toBe(1);

      // A new key endorsed by the old one (§4.6 rotation): an ordinary notice
      // saying the key rotated; OK keeps the grant and records the new key.
      const seedR = crypto.createHash('sha256').update('rotated key').digest();
      fs.writeFileSync(
        manifestPath,
        JSON.stringify(signManifest({ ...unsigned, version: '1.5.0' }, seedR, seedA), null, 2)
      );
      await navigate(window, url);
      await waitForGuest(electronApp, url);
      await expect
        .poll(() => evalInGuest(window, url, 'window.dapp.getManifest().then((m) => m.pending)'), {
          timeout: 15000,
        })
        .toBe('update');
      await window.locator('#dapp-indicator').click();
      await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 10000 });
      await expect(window.locator('#dapp-sheet-title')).toHaveText('Update');
      // The tag says signed; the Signing row says the key rotated.
      await expect(window.locator('[data-test="dapp-sheet-signing"]')).toHaveText('signed');
      await expect(window.locator('[data-test="dapp-notice-signing"] .dapps-kv-value')).toHaveText(
        'New key, signed'
      );
      await window.locator('#dapp-sheet-approve').click();
      await expect
        .poll(() =>
          evalInGuest(
            window,
            url,
            'window.dapp.getCapabilities().then((g) => g.capabilities.length)'
          )
        )
        .toBe(1);
      expect(await evalInGuest(window, url, 'window.dapp.getManifest()')).toMatchObject({
        version: '1.5.0',
        signed: true,
        updatePending: false,
      });

      // Something of the previous build's under both providers (§5.7).
      await evalInGuest(
        window,
        url,
        'Promise.all([window.dapp.files.write({ name: "p.txt", data: "private", type: "text/plain", visibility: "private" }), window.dapp.files.write({ name: "s.txt", data: "shared", type: "text/plain" })])'
      );

      // A different key with no endorsement: the warning withdraws every grant; Re-add shows the full sheet.
      fs.writeFileSync(
        manifestPath,
        JSON.stringify(
          signManifest(
            { ...unsigned, version: '2.0.0', releaseNote: { text: 'We moved to a new signing key.' } },
            seedB
          ),
          null,
          2
        )
      );
      await navigate(window, url);
      await waitForGuest(electronApp, url);
      await expect
        .poll(
          () =>
            evalInGuest(
              window,
              url,
              'window.dapp.files.list({ author: "self" }).then(() => "resolved", (e) => e.code + " " + e.data.reason)'
            ),
          { timeout: 15000 }
        )
        .toBe('4100 unauthorized');
      // Every grant is withdrawn, so the call fails on that (§5.7, §6.11's order).
      await expect
        .poll(() =>
          evalInGuest(
            window,
            url,
            'window.dapp.getCapabilities().then((g) => g.capabilities.length)'
          )
        )
        .toBe(0);
      // §7.4: the blocked dapp can say why.
      expect(await evalInGuest(window, url, 'window.dapp.getManifest()')).toMatchObject({
        version: '1.5.0',
        pending: 'key-change',
        updatePending: false,
      });
      await window.locator('#dapp-indicator').click();
      await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 10000 });
      await expect(window.locator('#dapp-sheet-title')).toHaveText('Signing key changed');
      await expect(window.locator('[data-test="dapp-notice-key-change"]')).toHaveText(
        'This dApp’s latest build is signed by a different key. This new build will have no access to the previous build’s data.'
      );
      // The update's own rows: the new key was not endorsed, so it reads un-signed, with a red cross.
      await expect(
        window.locator('[data-test="dapp-notice-facts"] .dapps-kv-row').first()
      ).toHaveText('ActionUpdate dApp');
      await expect(window.locator('[data-test="dapp-notice-signing"] .dapps-kv-value')).toHaveText(
        'New key, un-signed'
      );
      // A dApp in development is served with no build reference: no Build row.
      await expect(
        window.locator('[data-test="dapp-notice-facts"] .dapps-kv-row', { hasText: 'Build' })
      ).toHaveCount(0);
      await expect(window.locator('[data-test="dapp-notice-signing"] .dapps-kv-bad svg')).toHaveCount(1);
      // The header agrees: a key the previous one did not endorse is unsigned.
      await expect(window.locator('[data-test="dapp-sheet-signing"]')).toHaveText('unsigned');
      // It shows the dApp as added: the version of the build last approved (§10.10).
      await expect(window.locator('[data-test="dapp-sheet-version"]')).toHaveText('v1.5.0');
      // The new build carries a release note. The warning shows none: the
      // host cannot say whose words they are.
      await expect(window.locator('[data-test="dapp-notice-facts"]')).toBeVisible();
      await expect(window.locator('[data-test="dapp-release-note"]')).toHaveCount(0);
      await expect(window.locator('[data-test="dapp-notice-release-note"]')).toHaveCount(0);
      // What the change withdrew, struck, with no toggle.
      const revoked = window.locator('[data-test="dapp-sheet-list-revoked"] .dapps-perm');
      await expect(revoked).toHaveCount(1);
      await expect(revoked.locator('.dapps-provider')).toHaveText('Files');
      await expect(revoked.locator('s')).toHaveText('Store files on this device');
      expect(await window.locator('#dapp-sheet-body input').count()).toBe(0);
      // Remove… asks in the pane, on the Remove dApp sheet; Cancel leaves the warning waiting.
      await expect(window.locator('#dapp-sheet-reject')).toHaveText('Remove…');
      await window.locator('#dapp-sheet-reject').click();
      await expect(window.locator('#dapp-sheet-title')).toHaveText('Remove dApp');
      await window.locator('#dapp-sheet-reject').click(); // Cancel
      await expect(window.locator('#sidebar-dapp-sheet')).toBeHidden();
      expect(await evalInGuest(window, url, 'window.dapp.getManifest()')).toMatchObject({
        pending: 'key-change',
      });
      await window.locator('#dapp-indicator').click();
      await expect(window.locator('#dapp-sheet-title')).toHaveText('Signing key changed');
      await expect(window.locator('#dapp-sheet-approve')).toHaveText('Re-add…');
      await window.locator('#dapp-sheet-approve').click(); // Re-add
      await expect(window.locator('#dapp-sheet-title')).toHaveText('Add dApp', { timeout: 10000 });
      await window.locator('#dapp-sheet-approve').click();
      await expect
        .poll(() =>
          evalInGuest(
            window,
            url,
            'window.dapp.getCapabilities().then((g) => g.capabilities.length)'
          )
        )
        .toBe(2);
      expect((await evalInGuest(window, url, 'window.dapp.getManifest()')).version).toBe('2.0.0');
      // The new signer has nothing of the previous build's: its private file is
      // held for the user, its shared file is the user's.
      expect(
        await evalInGuest(
          window,
          url,
          'window.dapp.files.list({ author: "self" }).then((l) => l.items.length)'
        )
      ).toBe(0);
      await navigate(window, 'freedom://files');
      const filesPage = await pageFor(electronApp, '/pages/files.html');
      // What the previous build left is in a folder of its own, inside the
      // dApp's: "<dApp> (previous build)". Its menu is Export and Delete (a
      // file of the development realm is not copied to Shared).
      await openFolders(filesPage);
      await expect(filesPage.locator('[data-test="files-held"]')).toHaveCount(0);
      const heldFolder = filesPage.locator('[data-test="files-folder"][data-variant="held"]');
      await expect(heldFolder).toHaveCount(1);
      await expect(heldFolder).toHaveAttribute('data-folder', `held:dev:signed:${port}`);
      await expect(heldFolder.locator('.dp-fname')).toHaveText(/\S \(previous build\)$/);
      await expect(heldFolder).toHaveClass(/dp-sub/);
      const heldRow = filesPage.locator('[data-test="files-held-row"]');
      await expect(heldRow).toHaveCount(1);
      await expect(heldRow).toContainText('p.txt');
      await expect(heldRow).toHaveClass(/dp-child2/);
      await heldRow.locator('[data-test="files-more"]').click();
      await expect(filesPage.locator('.dp-menu .dp-menu-i')).toHaveText(['Export', 'Delete']);
      await filesPage.keyboard.press('Escape');
      const moved = filesPage.locator('[data-test="files-row"]');
      await expect(moved).toHaveCount(1);
      await expect(moved).toContainText('s.txt');
      await expect(moved).toHaveAttribute('data-author', 'user');
      // The user's now: a person and the word "User", with no link; still in the development pool.
      const movedAuthor = moved.locator('[data-test="files-author-cell"]');
      await expect(movedAuthor).toHaveText('User');
      await expect(movedAuthor).toHaveAttribute('data-who', 'user');
      // A user's file in the development pool: the DEV tag follows its name.
      await expect(moved).toHaveAttribute('data-realm', 'dev');
      await expect(moved.locator('td.name [data-test="files-row-dev"]')).toHaveText('DEV');
      await expect(movedAuthor.locator('.dp-mini svg')).toBeVisible();
      await expect(movedAuthor.locator('a')).toHaveCount(0);
      await expect(moved).toHaveAttribute('data-realm', 'dev');
      await filesPage.evaluate(() => {
        window.confirm = () => true;
      });
      await heldRow.locator('[data-test="files-more"]').click();
      await filesPage.locator('.dp-menu [data-test="files-row-delete"]').click();
      await expect(heldRow).toHaveCount(0);
      // Nothing of the dApp's is left: its folder goes with the last of it.
      await expect(filesPage.locator('[data-test="files-folder"][data-variant="private"]')).toHaveCount(0);
    } finally {
      fs.writeFileSync(manifestPath, original);
    }
  });

  test('Swarm rows on the unified sheet: requestAccess resolves without a second prompt; revoke sends requestAccess back to the sheet', async ({
    electronApp,
    window,
  }) => {
    test.setTimeout(90000);
    await allowRealHttp(electronApp);
    const url = `http://swarm.localhost:${port}/`;
    await navigate(window, url);
    await waitForGuest(electronApp, url);
    expect(await evalInGuest(window, url, 'typeof window.swarm')).toBe('object');
    await evalInGuest(
      window,
      url,
      'window.__g = window.dapp.requestCapabilities({ capabilities: [{ id: "files:own" }, { id: "swarm:publish" }, { id: "swarm:messaging" }] }).then((g) => g, (e) => ({ err: e.code })); "sent"'
    );
    const sheet = window.locator('#sidebar-dapp-sheet');
    await expect(sheet).toBeVisible({ timeout: 10000 });
    await expect(window.locator('#dapp-sheet-body .dapps-perm')).toHaveCount(3);
    // Each row is tagged with its provider; the postage is said behind the
    // publish row's (i), not in a note of its own; no always-allow on a sheet.
    await expect(
      window.locator('.dapps-perm[data-id="swarm:publish"] .dapps-provider')
    ).toHaveText('Swarm');
    await expect(window.locator('.dapps-perm[data-id="swarm:publish"] .dapps-note')).toHaveText(
      'Allows this dApp to upload files to the Swarm network through your node. Spends your Swarm postage.'
    );
    await expect(window.locator('#dapp-sheet-body')).not.toContainText('Publishing spends');
    expect(await window.locator('#dapp-sheet-body input').count()).toBe(3);
    await window.locator('#dapp-sheet-approve').click();
    const grant = await evalInGuest(window, url, 'window.__g');
    const publish = grant.capabilities.find((c) => c.id === 'swarm:publish');
    expect(publish.tier).toBe('per-call');
    // The Wallet tab's Swarm row for the site follows the Add at once, in the
    // sidebar as it stands: not at its next opening.
    const walletRow = window.locator('#swarm-connection-banner');
    await expect(walletRow).not.toHaveClass(/hidden/);
    expect(publish.alwaysAllow).toBe(false);
    expect(grant.capabilities.find((c) => c.id === 'swarm:messaging').alwaysAllow).toBe(false);

    // SPEC §6.2: a publish is asked in the dApps pane, as a table that starts
    // with the provider and the action and ends with Auto-approve, off. The
    // shipped Confirm Publish screen is for sites without a dapp record.
    const publishOnce =
      'window.__p = undefined; window.swarm.publishData({ data: "hello", contentType: "text/plain", name: "a.txt" }).then(() => { window.__p = "published"; }, (e) => { window.__p = e.code + " " + (e.data && e.data.reason); }); "sent"';
    await evalInGuest(window, url, publishOnce);
    await expect(sheet).toBeVisible({ timeout: 10000 });
    await expect(window.locator('#dapp-sheet-title')).toHaveText('Confirm publish');
    await expect(window.locator('[data-test="dapp-sheet-sub"]')).toHaveText('wants to publish…');
    await expect(window.locator('#sidebar-swarm-publish-approve')).toBeHidden();
    const facts = window.locator('[data-test="dapp-percall-facts"] .dapps-kv-row');
    await expect(facts).toHaveText([
      'ProviderSwarm',
      /^ActionPublish a filei/,
      'Namea.txt',
      'Typetext/plain',
      'Size5 B',
      /^Auto-approvei.*Allows this dApp to upload to the Swarm network without asking each time\. Turn it off in this dApp’s settings\.$/,
    ]);
    const auto = window.locator('[data-test="dapp-percall-auto"]');
    await expect(auto).not.toBeChecked();
    await expect(window.locator('#dapp-sheet-reject')).toHaveText('Reject');
    await expect(window.locator('#dapp-sheet-approve')).toHaveText('Allow');
    // Reject: the call fails as the user's refusal, and nothing is set.
    await window.locator('#dapp-sheet-reject').click();
    await expect.poll(() => evalInGuest(window, url, 'window.__p')).toBe('4001 undefined');
    const row = async (id) =>
      (await window.evaluate((k) => window.dapps.get(k), `dev:swarm:${port}`)).sections
        .flatMap((s) => s.rows)
        .find((r) => r.id === id);
    expect((await row('swarm:publish')).alwaysAllow).toBe(false);
    // Allow with Auto-approve on: always-allow is set for that capability of
    // this dapp, in the dapp's grant and in the shipped store alike.
    await evalInGuest(window, url, publishOnce);
    await expect(sheet).toBeVisible({ timeout: 10000 });
    await auto.check();
    await window.locator('#dapp-sheet-approve').click();
    await expect(sheet).toBeHidden();
    await expect.poll(async () => (await row('swarm:publish')).alwaysAllow).toBe(true);
    expect((await row('swarm:messaging')).alwaysAllow).toBe(false);
    // The next publish asks nothing.
    await expect.poll(() => evalInGuest(window, url, 'window.__p')).toBeTruthy();
    await evalInGuest(window, url, publishOnce);
    await expect.poll(() => evalInGuest(window, url, 'window.__p')).toBeTruthy();
    await expect(sheet).toBeHidden();

    // The shipped store holds the projected grant and the key is connected.
    const shippedKey = `http://swarm.localhost:${port}`;
    const perm = await window.evaluate((k) => window.swarmPermissions.getPermission(k), shippedKey);
    expect(perm).toBeTruthy();
    expect(perm.autoApprove.publish).toBe(true);
    expect(perm.autoApprove.messaging).toBe(false);
    expect(
      await window.evaluate((k) => window.swarmPermissions.hasMessagingGrant(k), shippedKey)
    ).toBe(true);
    const access = await evalInGuest(window, url, 'window.swarm.requestAccess()');
    expect(access.connected).toBe(true);
    await expect(window.locator('#sidebar-swarm-connect')).toBeHidden();

    // Pause the dapp: Swarm non-public calls reject 4100 disabled; public reads still work.
    await window.evaluate((k) => window.dapps.setEnabled(k, false), `dev:swarm:${port}`);
    expect(
      await evalInGuest(
        window,
        url,
        'window.swarm.getMessagingIdentity().then(() => "resolved", (e) => e.code + " " + (e.data && e.data.reason))'
      )
    ).toBe('4100 disabled');
    await window.evaluate((k) => window.dapps.setEnabled(k, true), `dev:swarm:${port}`);

    // Revoke every Swarm row: the shipped connection goes; requestAccess opens
    // the unified sheet again with the manifest's Swarm rows, never the
    // shipped connect prompt (providers/swarm.md §4).
    await window.evaluate(
      (k) => window.dapps.revoke(k, ['swarm:publish', 'swarm:messaging']),
      `dev:swarm:${port}`
    );
    expect(
      await window.evaluate((k) => window.swarmPermissions.getPermission(k), shippedKey)
    ).toBeNull();
    await expect(walletRow).toHaveClass(/hidden/);
    await evalInGuest(
      window,
      url,
      'window.__a = undefined; window.swarm.requestAccess().then(() => { window.__a = "connected"; }, (e) => { window.__a = e.code; }); "sent"'
    );
    await expect(sheet).toBeVisible({ timeout: 10000 });
    await expect(window.locator('#sidebar-swarm-connect')).toBeHidden();
    // A later sheet: what it still holds apart from what it asks for.
    await expect(window.locator('#dapp-sheet-title')).toHaveText('Permissions update');
    await expect(window.locator('[data-test="dapp-sheet-sub"]')).toHaveText(
      'is requesting additional permissions…'
    );
    const existing = window.locator('[data-test="dapp-sheet-list-existing"] .dapps-perm');
    await expect(existing).toHaveCount(1);
    await expect(existing).toHaveAttribute('data-id', 'files:own');
    // A held row is listed without the manifest's reason.
    await expect(existing.locator('.dapps-perm-why')).toHaveCount(0);
    await expect(window.locator('[data-test="dapp-sheet-list-requested"] .dapps-perm')).toHaveCount(4);
    await expect(
      window.locator('[data-test="dapp-sheet-list-requested"] .dapps-perm-why')
    ).toHaveCount(4);
    await expect(window.locator('.dapps-sheet-heading .dapps-tag')).toHaveText('new');
    // The sheet waits for the user: nothing else settles it.
    await window.waitForTimeout(6000);
    expect(await evalInGuest(window, url, 'window.__a')).toBeUndefined();
    await window.locator('#dapp-sheet-reject').click();
    expect(await evalInGuest(window, url, 'window.__a')).toBe(4001);

    // A fresh document asks again. On a later sheet, as on every sheet, the
    // rows asked for start on (§6.5); Add connects the key.
    await navigate(window, url);
    await waitForGuest(electronApp, url);
    await evalInGuest(
      window,
      url,
      'window.__a = undefined; window.swarm.requestAccess().then((r) => { window.__a = r.connected ? "connected" : r; }, (e) => { window.__a = e.code; }); "sent"'
    );
    await expect(sheet).toBeVisible({ timeout: 10000 });
    const rowTicks = window.locator(
      '[data-test="dapp-sheet-list-requested"] input[data-role="grant"]'
    );
    await expect(rowTicks).toHaveCount(4);
    for (let i = 0; i < 4; i++) await expect(rowTicks.nth(i)).toBeChecked();
    await window.locator('#dapp-sheet-approve').click();
    await expect.poll(() => evalInGuest(window, url, 'window.__a')).toBe('connected');
    expect(
      await window.evaluate((k) => window.swarmPermissions.getPermission(k), shippedKey)
    ).toBeTruthy();
  });

  test('Radicle per-call prompts are asked in the pane: a seed, an unseed of a hand-seeded repository, a signed write', async ({
    electronApp,
    window,
  }) => {
    test.setTimeout(90000);
    await allowRealHttp(electronApp);
    const url = `http://radicle.localhost:${port}/`;
    const rid = 'rad:z3gqcJUoA1n9HaHKufZs5FCSGazv5';
    const sheet = window.locator('#sidebar-dapp-sheet');
    const shipped = window.locator('#sidebar-radicle-consent');
    await addDapp(electronApp, window, url, [{ id: 'radicle:signing' }]);
    // A later sheet for the other row: the signing grant the first one
    // projected into the Radicle store survives it.
    await addDapp(electronApp, window, url, [{ id: 'radicle:signing' }, { id: 'radicle:node' }]);
    const call = (code) =>
      evalInGuest(
        window,
        url,
        `window.__r = undefined; ${code}.then(() => { window.__r = "ok"; }, (e) => { window.__r = e.code + " " + (e.data && e.data.reason); }); "sent"`
      );
    const rows = window.locator('[data-test="dapp-percall-facts"] .dapps-kv-row');

    await call(`window.radicle.request({ method: "radicle_seed", params: { rid: "${rid}" } })`);
    await expect(sheet).toBeVisible({ timeout: 10000 });
    await expect(shipped).toBeHidden();
    await expect(window.locator('#dapp-sheet-title')).toHaveText('Confirm seeding');
    await expect(rows).toHaveText([
      'ProviderRadicle',
      /^ActionSeed a repositoryi/,
      `Repository${rid}`,
      /^Auto-approvei.*Allows this dApp to seed and unseed repositories without asking each time\. Turn it off in this dApp’s settings\.$/,
    ]);
    await expect(window.locator('[data-test="dapp-percall-auto"]')).not.toBeChecked();
    await window.locator('#dapp-sheet-reject').click();
    await expect.poll(() => evalInGuest(window, url, 'window.__r')).toBe('4001 undefined');

    // providers/radicle.md §3: no dapp's seed is recorded against this
    // repository, so its unseed is never auto-approvable: no such row.
    await call(`window.radicle.request({ method: "radicle_unseed", params: { rid: "${rid}" } })`);
    await expect(sheet).toBeVisible({ timeout: 10000 });
    await expect(window.locator('#dapp-sheet-title')).toHaveText('Confirm unseeding');
    await expect(rows).toHaveText([
      'ProviderRadicle',
      /^ActionUnseed a repositoryi/,
      `Repository${rid}`,
    ]);
    await expect(window.locator('[data-test="dapp-percall-auto"]')).toHaveCount(0);
    await rows.nth(1).locator('.dapps-info').click();
    // What this action does, then why this one always asks.
    await expect(window.locator('#dapp-sheet-body .dapps-note-inline:visible')).toHaveText(
      'Your node stops sharing this repository and stops fetching its updates. This dApp did not seed this repository, so unseeding it always asks.'
    );
    await window.locator('#dapp-sheet-reject').click();
    await expect.poll(() => evalInGuest(window, url, 'window.__r')).toBe('4001 undefined');

    // A signed write: every parameter, the text whole, and that it cannot be recalled.
    await call(
      `window.radicle.request({ method: "radicle_createIssue", params: { rid: "${rid}", title: "A bug", description: "Line one\\nLine two", labels: ["bug"] } })`
    );
    await expect(sheet).toBeVisible({ timeout: 10000 });
    await expect(shipped).toBeHidden();
    await expect(window.locator('#dapp-sheet-title')).toHaveText('Confirm issue');
    await expect(rows).toHaveText([
      'ProviderRadicle',
      /^ActionOpen an issuei/,
      `Repository${rid}`,
      'TitleA bug',
      'Labelsbug',
      /^Auto-approvei.*Allows this dApp to create or update issues and comments as you without asking each time\. Turn it off in this dApp’s settings\.$/,
    ]);
    await expect(window.locator('[data-test="dapp-percall-content"]')).toHaveText('Line one\nLine two');
    await rows.nth(1).locator('.dapps-info').click();
    await expect(window.locator('#dapp-sheet-body .dapps-note-inline:visible')).toContainText(
      'It can’t be recalled once announced.'
    );
    await window.locator('#dapp-sheet-reject').click();
    await expect.poll(() => evalInGuest(window, url, 'window.__r')).toBe('4001 undefined');
    await expect(sheet).toBeHidden();
  });

  test('details page: a permission switched off and on again, then Remove dApp', async ({
    electronApp,
    window,
  }) => {
    test.setTimeout(90000);
    await allowRealHttp(electronApp);
    const url = `http://files.localhost:${port}/`;
    await navigate(window, url);
    await waitForGuest(electronApp, url);
    await evalInGuest(
      window,
      url,
      'window.__g = window.dapp.requestCapabilities({ capabilities: [{ id: "files:own" }, { id: "files:read" }] }).then(() => "ok", (e) => e.code); "sent"'
    );
    await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 10000 });
    await window.locator('#dapp-sheet-approve').click();
    await evalInGuest(
      window,
      url,
      'window.dapp.files.write({ name: "a.txt", data: "a", type: "text/plain", visibility: "private" })'
    );
    await evalInGuest(
      window,
      url,
      'window.dapp.files.write({ name: "s.txt", data: "s", type: "text/plain" })'
    );

    await navigate(window, `freedom://dapps/${encodeURIComponent(`dev:files:${port}`)}`);
    const page = await pageFor(electronApp, '/pages/dapps.html');
    await expect(page.locator('#d-key')).toHaveText(`dev:files:${port}`);
    // A permission's switch, off: the grant is revoked now, the row stays, and
    // the matching call fails 4100 unauthorized; the other still works.
    const ownRow = page.locator('[data-test="cap-row-files:own"]');
    await ownRow.locator('[data-test="cap-switch"]').uncheck({ force: true });
    await expect(ownRow).toHaveAttribute('data-on', 'false');
    await expect
      .poll(() =>
        evalInGuest(
          window,
          url,
          'window.dapp.files.list({ author: "self" }).then(() => "resolved", (e) => e.code + " " + e.data.reason)'
        )
      )
      .toBe('4100 unauthorized');
    expect(
      await evalInGuest(
        window,
        url,
        'window.dapp.files.list({ types: ["text/plain"] }).then((l) => l.items.map((i) => i.name).join())'
      )
    ).toBe('s.txt');
    // On: granted again directly, with no sheet.
    await ownRow.locator('[data-test="cap-switch"]').check({ force: true });
    await expect(ownRow).toHaveAttribute('data-on', 'true');
    await expect(window.locator('#sidebar-dapp-sheet')).toBeHidden();
    await expect
      .poll(() =>
        evalInGuest(
          window,
          url,
          'window.dapp.files.list({ author: "self" }).then(() => "resolved", (e) => e.code)'
        )
      )
      .toBe('resolved');
    // files:read switched off: unauthorized, the event reaches the page, the row stays, off.
    await evalInGuest(
      window,
      url,
      'window.__ev = new Promise((r) => window.dapp.on("capabilitiesChanged", r)); "armed"'
    );
    const readRow = page.locator('[data-test="cap-row-files:read"]');
    await readRow.locator('[data-test="cap-switch"]').uncheck({ force: true });
    expect((await evalInGuest(window, url, 'window.__ev')).capabilities.map((c) => c.id)).toEqual([
      'files:own',
    ]);
    await expect(readRow).toHaveAttribute('data-on', 'false');
    await expect(readRow.locator('[data-test="cap-switch"]')).not.toBeChecked();
    expect(
      await evalInGuest(
        window,
        url,
        'window.dapp.files.list({ types: ["text/plain"] }).then(() => "resolved", (e) => e.code + " " + e.data.reason)'
      )
    ).toBe('4100 unauthorized');

    // Remove: asked in the dApps pane. The sheet names what goes, under each
    // provider, and keeps shared files by default.
    await page.locator('[data-test="dapp-remove"]').click();
    await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 10000 });
    await expect(window.locator('#dapp-sheet-title')).toHaveText('Remove dApp');
    await expect(window.locator('[data-test="dapp-remove-table"] .dapps-kv-row')).toHaveText([
      /^ActionDelete dApp & datai/,
      'Safe0 keys0 B',
      'Files1 private file1 B',
      'Files1 shared file1 B',
    ]);
    await expect(window.locator('[data-test="dapp-remove-safe"]')).toBeChecked();
    await expect(window.locator('[data-test="dapp-remove-private"]')).toBeDisabled();
    await expect(window.locator('[data-test="dapp-remove-shared"]')).not.toBeChecked();
    await expect(window.locator('[data-test="dapp-remove-shared"]')).toBeEnabled();
    await expect(window.locator('[data-test="dapp-remove-warning"]')).toHaveText(
      'Deleted data cannot be recovered. Make sure to export any important data from this dApp’s details page before continuing.'
    );
    await expect(window.locator('#dapp-sheet-reject')).toHaveText('Cancel');
    await expect(window.locator('#dapp-sheet-approve')).toHaveText('Remove');
    await window.locator('#dapp-sheet-approve').click();
    await expect(page.locator('#launcher')).toBeVisible();
    await expect(page.locator('[data-test="dapp-tile"]')).toHaveCount(0);
    expect((await evalInGuest(window, url, 'window.dapp.getCapabilities()')).capabilities).toEqual(
      []
    );
    await navigate(window, 'freedom://files');
    const filesPage = await pageFor(electronApp, '/pages/files.html');
    await openFolders(filesPage);
    await expect(filesPage.locator('[data-test="files-row"]')).toHaveCount(1);
    await expect(filesPage.locator('[data-test="files-row"]')).toContainText('s.txt');
    // Its author is a dApp the user removed: the word, a grey bin, the name
    // the dApp last had and "(removed)", and no link to a details page.
    const left = filesPage.locator('[data-test="files-row"] [data-test="files-author-cell"]');
    await expect(left).toHaveAttribute('data-state', 'removed');
    await expect(left.locator('.dp-who-word')).toHaveText('dApp');
    await expect(left.locator('.dp-who')).toHaveAttribute('title', /\S \(removed\)$/);
    await expect(left.locator('.dp-who')).not.toHaveAttribute('title', /^dev:/);
    await expect(left.locator('.dp-mini.gone svg')).toHaveCount(1);
    await expect(left.locator('a')).toHaveCount(0);
  });
});

// SPEC §6.7: a sheet is bound to its tab. A request from a background tab
// waits — the indicator and the pane say so — until that tab is looked at,
// and switching away hides the sheet again without settling the request.
test.describe('the consent sheet is bound to its tab', () => {
  test('a background request waits until its tab is active; the remove intent asks in the pane (§8.4)', async ({
    electronApp,
    window,
  }) => {
    test.setTimeout(90000);
    await allowRealHttp(electronApp);
    const core = `http://core.localhost:${port}/`;
    const files = `http://files.localhost:${port}/`;

    // Tab 1: core. Tab 2: files. Back to tab 1, so files sits in the background.
    await navigate(window, core);
    await waitForGuest(electronApp, core);
    await window.locator('[data-test="new-tab-btn"]').click();
    await navigate(window, files);
    await waitForGuest(electronApp, files);
    await window.locator('[data-test="tab"][data-tab-id="1"]').click();
    await expect(window.locator('[data-test="tab"].active')).toHaveAttribute('data-tab-id', '1');

    // The background tab asks; the sheet does not appear over the active tab.
    await evalInGuest(
      window,
      files,
      'window.__done = undefined; window.dapp.requestCapabilities({ capabilities: [{ id: "files:own" }] }).then(() => { window.__done = "ok"; }, (e) => { window.__done = e.code + " " + e.data.reason; }); "sent"'
    );
    const sheet = window.locator('#sidebar-dapp-sheet');
    await window.waitForTimeout(2000);
    await expect(sheet).toBeHidden();
    expect(await evalInGuest(window, files, 'window.__done')).toBeUndefined();

    // Looking at the tab shows its sheet, with its key.
    await window.locator('[data-test="tab"][data-tab-id="2"]').click();
    await expect(sheet).toBeVisible({ timeout: 10000 });
    await expect(window.locator('#dapp-sheet-key')).toHaveText(`dev:files:${port}`);
    await expect(window.locator('#dapp-sheet-approve')).toHaveText('Add');
    await expect(window.locator('#dapp-sheet-reject')).toHaveText('Decline');
    await expect(window.locator('#dapp-indicator')).toHaveAttribute('data-colour', 'orange');

    // Switching away hides it; the request still waits.
    await window.locator('[data-test="tab"][data-tab-id="1"]').click();
    await expect(sheet).toBeHidden();
    expect(await evalInGuest(window, files, 'window.__done')).toBeUndefined();

    // Back on the tab the sheet returns, and Add settles the request.
    await window.locator('[data-test="tab"][data-tab-id="2"]').click();
    await expect(sheet).toBeVisible({ timeout: 10000 });
    await window.locator('#dapp-sheet-approve').click();
    await expect(sheet).toBeHidden();
    await expect.poll(() => evalInGuest(window, files, 'window.__done')).toBe('ok');

    // The details page survives a key it does not know, and the remove
    // intent asks its window for the §8.4 Remove dApp sheet, with the dapp
    // named; Cancel (or Back) leaves the dapp and the page as they were.
    await navigate(window, `freedom://dapps/${encodeURIComponent(`dev:nothing:${port}`)}`);
    const page = await pageFor(electronApp, '/pages/dapps.html');
    await expect(page.locator('[data-test="dapp-missing"]')).toBeVisible();
    await navigate(window, `freedom://dapps/${encodeURIComponent(`dev:files:${port}`)}/remove`);
    await expect(page.locator('#d-key')).toHaveText(`dev:files:${port}`);
    await expect(sheet).toBeVisible({ timeout: 10000 });
    await expect(window.locator('#dapp-sheet-title')).toHaveText('Remove dApp');
    await expect(window.locator('#dapp-sheet-key')).toHaveText(`dev:files:${port}`);
    await expect(page.locator('#d-allowance')).toBeVisible();
    await window.locator('#dapp-sheet-back').click();
    await expect(sheet).toBeHidden();
    await expect(page.locator('#d-key')).toHaveText(`dev:files:${port}`);
    // Asked once: the page's own Remove dApp button asks again.
    await page.locator('[data-test="dapp-remove"]').click();
    await expect(window.locator('#dapp-sheet-title')).toHaveText('Remove dApp');
    await window.locator('#dapp-sheet-reject').click();
    await expect(sheet).toBeHidden();
    await expect(page.locator('#d-key')).toHaveText(`dev:files:${port}`);
  });
});

