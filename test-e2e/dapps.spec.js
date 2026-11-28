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

const { allowRealHttp, navigate, waitForGuest, evalInGuest, pageFor } = require('./dapps-helpers');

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
    // providers/files.md §9.1: two rows, each with its string and disclosure verbatim.
    await expect(window.locator('#dapp-sheet-rows .dapps-sheet-row')).toHaveCount(2);
    for (const text of [
      'Store files on this device',
      'Files this dApp stores go in your shared folder, where dApps you allow can read them, unless the dApp marks them private.',
      'Read files other dApps shared',
      'Everything in your shared folder, including which dApp added each file, is visible to every dApp you allow to read it.',
    ])
      await expect(window.locator('#dapp-sheet-rows')).toContainText(text);
    // SPEC §4.6: the fixture is unsigned, and the header says so.
    await expect(window.locator('[data-test="dapp-sheet-unsigned"]')).toHaveText(
      'This dApp is not signed by its author.'
    );
    expect(await window.locator('#dapp-sheet-rows input[data-role="always-allow"]').count()).toBe(
      0
    );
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

      // Review in the pane: the new row is unticked; OK applies the update.
      await window.locator('#dapp-indicator').click();
      await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 10000 });
      await expect(window.locator('#dapp-sheet-intro')).toContainText('1.0.0 → 1.1.0');
      const newRow = window.locator(
        '#dapp-sheet-rows .dapps-sheet-row[data-id="files:read"] input[type="checkbox"]:not([data-role])'
      );
      await expect(newRow).not.toBeChecked();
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
    await expect(dappsPage.locator('[data-test="dapp-tile"] .key')).toHaveText(`dev:core:${port}`);
    await dappsPage.locator('[data-test="dapp-tile"]').click();
    await expect(dappsPage.locator('[data-test="dapp-details"]')).toBeVisible();
    await expect(dappsPage.locator('#d-key')).toHaveText(`dev:core:${port}`);
    await expect(dappsPage.locator('[data-test="cap-row-files:own"]')).toBeVisible();
    // SPEC §10.4: Dapp, then one section per provider in registry order.
    await expect(dappsPage.locator('[data-test="dapp-section-files"]')).toContainText(
      '5 B · 1 file'
    );
    await expect(dappsPage.locator('#d-providers > section')).toHaveCount(2);
    await expect(dappsPage.locator('#d-providers > section').nth(1)).toHaveAttribute(
      'data-test',
      'dapp-section-radicle'
    );
    await expect(dappsPage.locator('[data-test="dapp-section-wallet"]')).toBeHidden();
    await dappsPage.screenshot({ path: testInfo.outputPath('details.png'), fullPage: true });

    await navigate(window, 'freedom://files');
    const filesPage = await pageFor(electronApp, '/pages/files.html');
    // SPEC §3.6, §10.8: a dev file sits under the Development heading, not among the web ones.
    await expect(filesPage.locator('[data-test="files-dev-list"]')).toContainText('hello.txt');
    await expect(filesPage.locator('[data-test="files-dev-list"]')).toContainText(`dev:core:${port}`);
    await expect(filesPage.locator('[data-test="files-list"]')).toBeHidden();
    await expect(filesPage.locator('#files-empty')).toBeVisible();
    // SPEC §6.12: the Agent has no log of its own here; its part is in the session log.
    await expect(filesPage.locator('[data-test="files-open-log"]')).toBeVisible();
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
      await expect(window.locator('#dapp-sheet-tags')).toContainText('signed');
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
      await expect(window.locator('#dapp-sheet-title')).toHaveText('dApp updated');
      // SPEC §5.3: a signed dapp's notice opens with the same-author sentence.
      await expect(window.locator('#dapp-sheet-intro')).toContainText(
        "This dApp's contents have been changed by its author."
      );
      await expect(window.locator('[data-test="dapp-sheet-unsigned"]')).toBeHidden();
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
      await expect(window.locator('#dapp-sheet-title')).toHaveText('dApp updated');
      await expect(window.locator('#dapp-sheet-tags')).toContainText('key rotated');
      await expect(window.locator('#dapp-sheet-notes')).toContainText('signing key rotated');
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
        JSON.stringify(signManifest({ ...unsigned, version: '2.0.0' }, seedB), null, 2)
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
      const heldRow = filesPage.locator('#dev-held-rows [data-test="files-held-row"]');
      await expect(heldRow).toHaveCount(1);
      await expect(heldRow).toContainText('p.txt');
      await expect(heldRow.locator('button')).toHaveText(['Export', 'Delete']);
      const moved = filesPage.locator('[data-test="files-dev-list"] tbody tr');
      await expect(moved).toHaveCount(1);
      await expect(moved).toContainText('s.txt');
      await expect(moved.locator('td').nth(2)).toHaveText('user');
      await filesPage.evaluate(() => {
        window.confirm = () => true;
      });
      await heldRow.locator('button', { hasText: 'Delete' }).click();
      await expect(heldRow).toHaveCount(0);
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
    await expect(window.locator('#dapp-sheet-rows .dapps-sheet-row')).toHaveCount(3);
    await expect(window.locator('#dapp-sheet-notes')).toContainText(
      'Publishing spends your Swarm postage'
    );
    // Always-allow on publish only.
    await window
      .locator(
        '#dapp-sheet-rows .dapps-sheet-row[data-id="swarm:publish"] input[data-role="always-allow"]'
      )
      .check();
    await window.locator('#dapp-sheet-approve').click();
    const grant = await evalInGuest(window, url, 'window.__g');
    const publish = grant.capabilities.find((c) => c.id === 'swarm:publish');
    expect(publish.tier).toBe('per-call');
    expect(publish.alwaysAllow).toBe(true);
    expect(grant.capabilities.find((c) => c.id === 'swarm:messaging').alwaysAllow).toBe(false);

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
    await evalInGuest(
      window,
      url,
      'window.__a = undefined; window.swarm.requestAccess().then(() => { window.__a = "connected"; }, (e) => { window.__a = e.code; }); "sent"'
    );
    await expect(sheet).toBeVisible({ timeout: 10000 });
    await expect(window.locator('#sidebar-swarm-connect')).toBeHidden();
    await expect(window.locator('#dapp-sheet-rows .dapps-sheet-row')).toHaveCount(4);
    // The sheet waits for the user: nothing else settles it.
    await window.waitForTimeout(6000);
    expect(await evalInGuest(window, url, 'window.__a')).toBeUndefined();
    await window.locator('#dapp-sheet-reject').click();
    expect(await evalInGuest(window, url, 'window.__a')).toBe(4001);

    // A fresh document asks again. On a later sheet new rows start unticked
    // (§6.5); ticking them and Add connects the key.
    await navigate(window, url);
    await waitForGuest(electronApp, url);
    await evalInGuest(
      window,
      url,
      'window.__a = undefined; window.swarm.requestAccess().then((r) => { window.__a = r.connected ? "connected" : r; }, (e) => { window.__a = e.code; }); "sent"'
    );
    await expect(sheet).toBeVisible({ timeout: 10000 });
    const rowTicks = window.locator(
      '#dapp-sheet-rows .dapps-sheet-row input[type="checkbox"]:not([data-role])'
    );
    await expect(rowTicks).toHaveCount(4);
    for (let i = 0; i < 4; i++) {
      await expect(rowTicks.nth(i)).not.toBeChecked();
      await rowTicks.nth(i).check();
    }
    await window.locator('#dapp-sheet-approve').click();
    await expect.poll(() => evalInGuest(window, url, 'window.__a')).toBe('connected');
    expect(
      await window.evaluate((k) => window.swarmPermissions.getPermission(k), shippedKey)
    ).toBeTruthy();
  });

  test('details page: per-capability pause and revoke, then Remove dapp', async ({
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
    // Pause one capability: the matching call fails 4100 disabled; the other still works.
    await page
      .locator('[data-test="cap-row-files:own"] input[type="checkbox"]')
      .first()
      .uncheck();
    await expect
      .poll(() =>
        evalInGuest(
          window,
          url,
          'window.dapp.files.list({ author: "self" }).then(() => "resolved", (e) => e.code + " " + e.data.reason)'
        )
      )
      .toBe('4100 disabled');
    expect(
      await evalInGuest(
        window,
        url,
        'window.dapp.files.list({ types: ["text/plain"] }).then((l) => l.items.map((i) => i.name).join())'
      )
    ).toBe('s.txt');
    await page
      .locator('[data-test="cap-row-files:own"] input[type="checkbox"]')
      .first()
      .check();
    await expect
      .poll(() =>
        evalInGuest(
          window,
          url,
          'window.dapp.files.list({ author: "self" }).then(() => "resolved", (e) => e.code)'
        )
      )
      .toBe('resolved');
    // Revoke files:read: unauthorized, the event reaches the page.
    await evalInGuest(
      window,
      url,
      'window.__ev = new Promise((r) => window.dapp.on("capabilitiesChanged", r)); "armed"'
    );
    await page
      .locator('[data-test="cap-row-files:read"] button', { hasText: 'Revoke' })
      .click();
    expect((await evalInGuest(window, url, 'window.__ev')).capabilities.map((c) => c.id)).toEqual([
      'files:own',
    ]);
    expect(
      await evalInGuest(
        window,
        url,
        'window.dapp.files.list({ types: ["text/plain"] }).then(() => "resolved", (e) => e.code + " " + e.data.reason)'
      )
    ).toBe('4100 unauthorized');

    // Remove: the confirm names the bytes and keeps shared files by default.
    await page.locator('#d-remove').click();
    await expect(page.locator('#rc-body')).toContainText('0 B in its safe (0 keys)');
    await expect(page.locator('#rc-body')).toContainText('1 B in private files (1)');
    await expect(page.locator('#rc-body')).toContainText('1 B in shared files (1)');
    await expect(page.locator('#rc-shared')).not.toBeChecked();
    await page.locator('#rc-ok').click();
    await expect(page.locator('#launcher')).toBeVisible();
    await expect(page.locator('[data-test="dapp-tile"]')).toHaveCount(0);
    expect((await evalInGuest(window, url, 'window.dapp.getCapabilities()')).capabilities).toEqual(
      []
    );
    await navigate(window, 'freedom://files');
    const filesPage = await pageFor(electronApp, '/pages/files.html');
    await expect(filesPage.locator('[data-test="files-dev-list"] tbody tr')).toHaveCount(1);
    await expect(filesPage.locator('[data-test="files-dev-list"] tbody')).toContainText('s.txt');
  });
});

// SPEC §6.7: a sheet is bound to its tab. A request from a background tab
// waits — the indicator and the pane say so — until that tab is looked at,
// and switching away hides the sheet again without settling the request.
test.describe('the consent sheet is bound to its tab', () => {
  test('a background request waits until its tab is active; the remove intent opens the §8.4 confirm', async ({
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
    await expect(window.locator('#dapp-sheet-reject')).toHaveText("Don't add");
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
    // intent (what the key-change warning's Remove opens) brings up the
    // §8.4 confirm with the dapp named.
    await navigate(window, `freedom://dapps/${encodeURIComponent(`dev:nothing:${port}`)}`);
    const page = await pageFor(electronApp, '/pages/dapps.html');
    await expect(page.locator('[data-test="dapp-missing"]')).toBeVisible();
    await navigate(window, `freedom://dapps/${encodeURIComponent(`dev:files:${port}`)}/remove`);
    await expect(page.locator('#d-key')).toHaveText(`dev:files:${port}`);
    await expect(page.locator('#remove-confirm')).toBeVisible();
    await expect(page.locator('#rc-title')).toContainText('Remove');
    await expect(page.locator('#d-allowance')).toBeVisible();
    await page.locator('#rc-cancel').click();
    await expect(page.locator('#remove-confirm')).toBeHidden();
    await expect(page.locator('#d-key')).toHaveText(`dev:files:${port}`);
  });
});

