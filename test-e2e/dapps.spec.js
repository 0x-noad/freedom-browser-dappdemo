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

async function allowRealHttp(electronApp) {
  await electronApp.evaluate(({ session }) => {
    session.defaultSession.protocol.unhandle('http');
  });
}

async function navigate(window, url) {
  const input = window.locator('[data-test="address-input"]');
  await input.click();
  await input.fill(url);
  await input.press('Enter');
}

async function waitForGuest(electronApp, url) {
  await expect
    .poll(
      () =>
        electronApp.evaluate(({ webContents }, u) => {
          const w = webContents.getAllWebContents().find((x) => x.getURL() === u);
          return Boolean(w && !w.isLoading());
        }, url),
      { timeout: 15000 }
    )
    .toBe(true);
}

async function evalInGuest(window, url, code) {
  return window.evaluate(
    ({ u, c }) => {
      const wv = [...document.querySelectorAll('webview')].find((w) => w.getURL() === u);
      if (!wv) throw new Error(`no webview for ${u}`);
      return wv.executeJavaScript(c);
    },
    { u: url, c: code }
  );
}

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
    await expect(window.locator('#dapp-indicator')).toBeVisible();
    await expect(window.locator('#dapp-indicator')).toHaveAttribute('data-state', 'grey');

    // Public tier works before any grant; gated calls are 4100 unauthorized.
    const quota = await evalInGuest(window, url, 'window.dapp.files.getQuota({ root: "private" })');
    expect(quota.limit).toBe(536870912);
    const unauth = await evalInGuest(
      window,
      url,
      'window.dapp.files.list({ root: "private" }).then(() => "resolved", (e) => e.code + " " + e.data.reason)'
    );
    expect(unauth).toBe('4100 unauthorized');

    // The page requests; the sheet renders in the Dapps pane with the key as identity.
    await evalInGuest(
      window,
      url,
      'window.__grant = window.dapp.requestCapabilities({ capabilities: [{ id: "files:private" }, { id: "files:read-shared", scope: { types: ["image/*", "application/json"] } }, { id: "files:write-shared" }] }).then((g) => ({ ok: g }), (e) => ({ err: { code: e.code, reason: e.data && e.data.reason } })); "sent"'
    );
    const sheet = window.locator('#sidebar-dapp-sheet');
    await expect(sheet).toBeVisible({ timeout: 10000 });
    await expect(window.locator('#dapp-sheet-key')).toHaveText('dev:files');
    await expect(window.locator('#dapp-sheet-rows .dapps-sheet-row')).toHaveCount(3);
    await expect(window.locator('#dapp-sheet-rows')).toContainText(
      'Everything in your shared folder'
    );
    await expect(window.locator('#dapp-sheet-rows')).toContainText(
      'Only: image/*, application/json'
    );
    expect(await window.locator('#dapp-sheet-rows input[data-role="always-allow"]').count()).toBe(
      0
    );
    await expect(window.locator('#dapp-indicator')).toHaveAttribute('data-waiting', 'true');
    await window.screenshot({ path: testInfo.outputPath('consent-sheet.png') });

    // Add.
    await window.locator('#dapp-sheet-approve').click();
    await expect(sheet).toBeHidden();
    const grant = await evalInGuest(window, url, 'window.__grant');
    expect(grant.ok).toBeTruthy();
    expect(grant.ok.capabilities.map((c) => c.id).sort()).toEqual([
      'files:private',
      'files:read-shared',
      'files:write-shared',
    ]);
    await expect(window.locator('#dapp-indicator')).toHaveAttribute('data-state', 'blue');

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
            'document.querySelectorAll("#results td.fail").length > 0 || document.querySelectorAll("#results tbody tr").length >= 20'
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
    expect(rows.length).toBeGreaterThanOrEqual(20);

    // Pause from the pane: calls reject 4100 disabled; resume restores silently.
    await window
      .locator('[data-test="sidebar-tab-dapps"]')
      .click()
      .catch(() => {});
    await expect(window.locator('#dapps-banner-state')).toHaveText('Connected');
    await window.locator('#dapps-banner-actions button', { hasText: 'Pause' }).click();
    await expect(window.locator('#dapps-banner-state')).toHaveText('Paused');
    const disabled = await evalInGuest(
      window,
      url,
      'window.dapp.files.list({ root: "private" }).then(() => "resolved", (e) => e.code + " " + e.data.reason)'
    );
    expect(disabled).toBe('4100 disabled');
    await window.locator('#dapps-banner-actions button', { hasText: 'Resume' }).click();
    await expect(window.locator('#dapps-banner-state')).toHaveText('Connected');
    expect(
      await evalInGuest(
        window,
        url,
        'window.dapp.files.list({ root: "private" }).then(() => "resolved")'
      )
    ).toBe('resolved');

    // A different request re-shows the sheet; declining caches for the document.
    await evalInGuest(
      window,
      url,
      'window.__g2 = window.dapp.requestCapabilities({ capabilities: [{ id: "files:private" }] }).then(() => "resolved", (e) => e.code + " " + e.data.reason); "sent"'
    );
    await expect(sheet).toBeVisible({ timeout: 10000 });
    await window.locator('#dapp-sheet-reject').click();
    expect(await evalInGuest(window, url, 'window.__g2')).toBe('4001 user_rejected');
    expect(
      await evalInGuest(
        window,
        url,
        'window.dapp.requestCapabilities({ capabilities: [{ id: "files:private" }] }).then(() => "resolved", (e) => e.code + " " + e.data.reason)'
      )
    ).toBe('4001 user_rejected');
    await expect(sheet).toBeHidden();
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
    expect(await evalInGuest(window, url, 'document.querySelector("#list").textContent')).toBe(
      '4100 unauthorized'
    );
    await expect(window.locator('#dapp-indicator')).toBeHidden();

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
    await expect(window.locator('#dapp-indicator')).toBeHidden();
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
        'window.__g = window.dapp.requestCapabilities({ capabilities: [{ id: "files:private" }] }).then(() => "ok", (e) => e.code); "sent"'
      );
      await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 10000 });
      await window.locator('#dapp-sheet-approve').click();
      expect(await evalInGuest(window, url, 'window.__g')).toBe('ok');

      // Bump the version and add a capability, then reload.
      const bumped = JSON.parse(original);
      bumped.version = '1.1.0';
      bumped.capabilities.files['write-shared'] = { why: 'New in 1.1.0.' };
      fs.writeFileSync(manifestPath, JSON.stringify(bumped, null, 2));
      await navigate(window, url);
      await waitForGuest(electronApp, url);
      await expect
        .poll(
          () =>
            evalInGuest(
              window,
              url,
              'window.dapp.files.list({ root: "private" }).then(() => "resolved", (e) => e.code + " " + e.data.reason)'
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
        '#dapp-sheet-rows .dapps-sheet-row[data-id="files:write-shared"] input[type="checkbox"]:not([data-role])'
      );
      await expect(newRow).not.toBeChecked();
      await window.locator('#dapp-sheet-approve').click();
      await expect
        .poll(
          () =>
            evalInGuest(
              window,
              url,
              'window.dapp.files.list({ root: "private" }).then(() => "resolved", (e) => e.code + " " + e.data.reason)'
            ),
          { timeout: 15000 }
        )
        .toBe('resolved');
      const g = await evalInGuest(window, url, 'window.dapp.getCapabilities()');
      expect(g.capabilities.map((c) => c.id)).toEqual(['files:private']);
      expect((await evalInGuest(window, url, 'window.dapp.getManifest()')).version).toBe('1.1.0');
    } finally {
      fs.writeFileSync(manifestPath, original);
    }
  });

  test('freedom://dapps lists the added dapp and freedom://files opens', async ({
    electronApp,
    window,
  }) => {
    await allowRealHttp(electronApp);
    const url = `http://core.localhost:${port}/`;
    await navigate(window, url);
    await waitForGuest(electronApp, url);
    await evalInGuest(
      window,
      url,
      'window.__g = window.dapp.requestCapabilities({ capabilities: [{ id: "files:private" }] }).then(() => "ok", (e) => e.code); "sent"'
    );
    await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 10000 });
    await window.locator('#dapp-sheet-approve').click();
    await evalInGuest(
      window,
      url,
      'window.dapp.files.write({ root: "private", name: "hello.txt", data: "hello", type: "text/plain" })'
    );

    await navigate(window, 'freedom://dapps');
    const dappsPage = await pageFor(electronApp, '/pages/dapps.html');
    await expect(dappsPage.locator('[data-test="dapp-tile"]')).toHaveCount(1);
    await expect(dappsPage.locator('[data-test="dapp-tile"] .key')).toHaveText('dev:core');
    await dappsPage.locator('[data-test="dapp-tile"]').click();
    await expect(dappsPage.locator('[data-test="dapp-details"]')).toBeVisible();
    await expect(dappsPage.locator('#d-key')).toHaveText('dev:core');
    await expect(dappsPage.locator('[data-test="cap-row-files:private"]')).toBeVisible();
    await expect(dappsPage.locator('#d-data')).toContainText('1 files');

    await navigate(window, 'freedom://files');
    const filesPage = await pageFor(electronApp, '/pages/files.html');
    await filesPage.locator('#realm').selectOption('dev');
    await expect(filesPage.locator('[data-test="files-private"]')).toContainText('dev:core');
  });
});

async function pageFor(electronApp, suffix) {
  await expect
    .poll(() => electronApp.windows().some((w) => w.url().includes(suffix)), { timeout: 15000 })
    .toBe(true);
  const page = electronApp.windows().find((w) => w.url().includes(suffix));
  await page.waitForLoadState('domcontentloaded');
  return page;
}
