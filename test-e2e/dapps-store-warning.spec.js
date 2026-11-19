// SPEC.md §8.1: on a weak (basic_text) or absent credential store the Files
// provider keeps working and the Dapps pane summary and every details page
// show the persistent "not protected by the OS keychain" warning. The store's
// kind is forced through FREEDOM_TEST_CREDENTIAL_STORE, which the main
// process honours only where the test harness itself may run.

const { test, expect } = require('./fixtures');
const { start } = require('../test-dapps/serve');
const { allowRealHttp, navigate, evalInGuest, pageFor, addDapp } = require('./dapps-helpers');

let server;
let port;
test.beforeAll(async () => {
  ({ server, port } = await start(0));
});
test.afterAll(async () => {
  await new Promise((r) => server.close(r));
});

for (const [store, paneText, detailsText] of [
  ['weak', 'offers no real protection', 'offers no real protection'],
  ['none', 'has no credential store', 'has no credential store'],
]) {
  test.describe(`credential store: ${store}`, () => {
    test.use({
      seedSettings: { dappsDeveloperRealm: true },
      launchEnv: { FREEDOM_TEST_CREDENTIAL_STORE: store },
    });

    test(`the pane and the details page warn; files still work (${store})`, async ({
      electronApp,
      window,
    }) => {
      await allowRealHttp(electronApp);
      const url = `http://core.localhost:${port}/`;
      const key = `dev:core:${port}`;
      await addDapp(electronApp, window, url, [{ id: 'files:private' }]);
      // The provider stays available: a write and a read go through.
      const back = await evalInGuest(
        window,
        url,
        'window.dapp.files.write({ root: "private", name: "k.txt", data: "keychain", type: "text/plain" }).then(() => window.dapp.files.readText({ root: "private", name: "k.txt" }))'
      );
      expect(back).toBe('keychain');
      // The pane summary warns, naming which case this is.
      const paneWarning = window.locator('[data-test="dapps-store-warning"]');
      await expect(paneWarning).toBeVisible();
      await expect(paneWarning).toContainText('not protected by the OS keychain');
      await expect(paneWarning).toContainText(paneText);
      // So does the details page.
      await navigate(window, `freedom://dapps/${encodeURIComponent(key)}`);
      const page = await pageFor(electronApp, '/pages/dapps.html');
      await expect(page.locator('#d-key')).toHaveText(key);
      const warning = page.locator('[data-test="dapp-store-warning"]');
      await expect(warning).toBeVisible();
      await expect(warning).toContainText('Not protected by the OS keychain');
      await expect(warning).toContainText(detailsText);
    });
  });
}

test.describe('credential store: unavailable', () => {
  test.use({
    seedSettings: { dappsDeveloperRealm: true },
    launchEnv: { FREEDOM_TEST_CREDENTIAL_STORE: 'unavailable' },
  });

  test('adding works, files fail 4900 store_unavailable, and the pane, the explorer and the provider say so', async ({
    electronApp,
    window,
  }) => {
    await allowRealHttp(electronApp);
    const url = `http://core.localhost:${port}/`;
    const key = `dev:core:${port}`;
    await navigate(window, url);
    const { waitForGuest } = require('./dapps-helpers');
    await waitForGuest(electronApp, url);
    // A site without a record learns nothing about the store (§6.2).
    const before = await evalInGuest(
      window,
      url,
      'window.dapp.getProviders().then((p) => p.providers.find((x) => x.id === "files"))'
    );
    expect(before).not.toHaveProperty('status');
    // Nor does the quota: a site without a record gets the defaults, never the 4900.
    const quota = await evalInGuest(
      window,
      url,
      'window.dapp.files.getQuota({ root: "private" }).then((q) => q, (e) => e.code + " " + (e.data && e.data.reason || ""))'
    );
    expect(quota).toMatchObject({ used: 0, count: 0, limit: 536870912 });
    await addDapp(electronApp, window, url, [{ id: 'files:private' }]);
    const written = await evalInGuest(
      window,
      url,
      'window.dapp.files.write({ root: "private", name: "k.txt", data: "x", type: "text/plain" }).then(() => "ok", (e) => e.code + " " + (e.data && e.data.reason || ""))'
    );
    expect(written).toBe('4900 store_unavailable');
    const after = await evalInGuest(
      window,
      url,
      'window.dapp.getProviders().then((p) => p.providers.find((x) => x.id === "files"))'
    );
    expect(after).toMatchObject({ status: 'unavailable', reason: 'store_unavailable' });
    await expect(window.locator('#dapps-summary-grid')).toContainText('Files store');
    await expect(window.locator('#dapps-summary-grid')).toContainText('unavailable');
    await navigate(window, 'freedom://files');
    const filesPage = await pageFor(electronApp, '/pages/files.html');
    await expect(filesPage.locator('#store-unavailable')).toBeVisible();
    await navigate(window, `freedom://dapps/${encodeURIComponent(key)}`);
    const page = await pageFor(electronApp, '/pages/dapps.html');
    await expect(page.locator('#d-key')).toHaveText(key);
  });
});
