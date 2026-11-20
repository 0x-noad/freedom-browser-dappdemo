// The identity vault's rules for dapps (SPEC.md §6.4, §6.11, §7.4, §10.2,
// §10.5, §10.7) against the real vault, not the harness's stand-in identity:
// without a vault a dapp cannot be added and its request opens the
// create-identity step; with one, the Add that commits rows needs the vault
// open, a locked vault gates private-root calls behind the host's unlock
// prompt (a dismissal cached for the document), shared calls and the quota
// are unaffected, identityChanged reaches the page, and the explorer shows
// a locked private folder as usage with Unlock.

const { test, expect } = require('./fixtures');
const { start } = require('../test-dapps/serve');
const { allowRealHttp, navigate, waitForGuest, evalInGuest, pageFor } = require('./dapps-helpers');

let server;
let port;
test.beforeAll(async () => {
  ({ server, port } = await start(0));
});
test.afterAll(async () => {
  await new Promise((r) => server.close(r));
});

const PASSWORD = 'harness-vault-pw-1';

/** Locks the vault from the main process, as the idle timer would. */
function lockVault(electronApp) {
  return electronApp.evaluate(() => {
    const req = process.mainModule.require;
    return req(req('path').join(process.cwd(), 'src/main/identity')).lockVault();
  });
}

const REQUEST = (ids) =>
  `window.__g = window.dapp.requestCapabilities({ capabilities: ${JSON.stringify(ids.map((id) => ({ id })))} }).then((g) => ({ ok: g.capabilities.map((c) => c.id) }), (e) => ({ err: e.code + " " + e.data.reason })); "sent"`;
const WRITE = (name) =>
  `window.__w = window.dapp.files.write({ root: "private", name: ${JSON.stringify(name)}, data: "hi", type: "text/plain" }).then((r) => ({ ok: r.name }), (e) => ({ err: e.code + " " + e.data.reason })); "sent"`;

test.describe('without an identity vault', () => {
  test.use({
    seedSettings: { dappsDeveloperRealm: true },
    launchEnv: { FREEDOM_TEST_IDENTITY: 'real' },
  });

  test('the banner offers Create identity; a request opens the step and a dismissal is 4100 no_identity, cached (§6.4, §10.2)', async ({
    electronApp,
    window,
  }) => {
    await allowRealHttp(electronApp);
    const url = `http://files.localhost:${port}/`;
    await navigate(window, url);
    await waitForGuest(electronApp, url);
    // The public tier works without a vault; a site without a record reads the fixed answer.
    expect(await evalInGuest(window, url, 'window.dapp.getIdentityState()')).toEqual({
      exists: true,
      locked: false,
      sealed: false,
    });
    await evalInGuest(window, url, REQUEST(['files:private']));
    // The pane opens on the create-identity step: the banner's button and the host's onboarding.
    await expect(window.locator('[data-test="dapps-banner-create-identity"]')).toBeVisible({
      timeout: 10000,
    });
    await expect(window.locator('[data-test="dapps-banner-identity-line"]')).toHaveText(
      'Dapps keep their data under your identity.'
    );
    await expect(window.locator('#onboarding-modal')).toBeVisible();
    await expect(window.locator('#sidebar-dapp-sheet')).toBeHidden();
    await window.locator('#onboarding-close').click();
    await expect
      .poll(() => evalInGuest(window, url, 'window.__g'))
      .toEqual({
        err: '4100 no_identity',
      });
    // Cached for the document: no second step.
    await evalInGuest(window, url, REQUEST(['files:private']));
    await expect
      .poll(() => evalInGuest(window, url, 'window.__g'))
      .toEqual({
        err: '4100 no_identity',
      });
    await expect(window.locator('#onboarding-modal')).toBeHidden();
    // Every other capability-gated call stays unauthorized.
    expect(
      await evalInGuest(
        window,
        url,
        'window.dapp.files.list({ root: "private" }).then(() => "resolved", (e) => e.code + " " + e.data.reason)'
      )
    ).toBe('4100 unauthorized');
    await expect(window.locator('[data-test="dapps-identity"]')).toContainText('No identity yet');
  });
});

test.describe('with an identity vault', () => {
  test.use({ seedSettings: { dappsDeveloperRealm: true }, seedVault: PASSWORD });

  test('sealed at launch: Add needs the unlock; locked later: private calls prompt, shared ones do not; the explorer shows Unlock (§6.11, §10.7)', async ({
    electronApp,
    window,
  }) => {
    test.setTimeout(120000);
    await allowRealHttp(electronApp);
    const url = `http://files.localhost:${port}/`;
    await navigate(window, url);
    await waitForGuest(electronApp, url);
    await expect(window.locator('[data-test="dapps-identity"]')).toContainText('Identity sealed');

    // The sheet, then the unlock prompt as part of its Add (§6.11): the grant follows the unlock.
    await evalInGuest(window, url, REQUEST(['files:private', 'files:read-shared']));
    await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 10000 });
    await window.locator('#dapp-sheet-approve').click();
    const unlock = window.locator('#sidebar-vault-unlock');
    await expect(unlock).toBeVisible({ timeout: 10000 });
    await window.locator('#vault-unlock-password-input').fill(PASSWORD);
    await window.locator('#vault-unlock-password-submit').click();
    await expect
      .poll(() => evalInGuest(window, url, 'window.__g'))
      .toEqual({
        ok: ['files:private', 'files:read-shared'],
      });
    expect(await evalInGuest(window, url, 'window.dapp.getIdentityState()')).toEqual({
      exists: true,
      locked: false,
      sealed: false,
    });
    await evalInGuest(window, url, WRITE('a.txt'));
    await expect.poll(() => evalInGuest(window, url, 'window.__w')).toEqual({ ok: 'a.txt' });
    await expect(window.locator('[data-test="dapps-identity"]')).toBeHidden();

    // The idle lock: identityChanged reaches the page; private calls prompt, shared calls and the quota do not.
    await evalInGuest(
      window,
      url,
      'window.__id = []; window.dapp.on("identityChanged", (e) => window.__id.push(e)); "listening"'
    );
    await lockVault(electronApp);
    await expect
      .poll(() => evalInGuest(window, url, 'window.__id'))
      .toEqual([{ exists: true, locked: true, sealed: false }]);
    expect(await evalInGuest(window, url, 'window.dapp.getIdentityState()')).toEqual({
      exists: true,
      locked: true,
      sealed: false,
    });
    expect(
      await evalInGuest(window, url, 'window.dapp.files.getQuota({ root: "private" })')
    ).toMatchObject({ used: 2, count: 1 });
    expect(
      await evalInGuest(
        window,
        url,
        'window.dapp.files.list({ root: "shared", types: ["text/*"] }).then((l) => l.items.length)'
      )
    ).toBe(0);
    await expect(window.locator('[data-test="dapps-identity"]')).toContainText('Identity locked');

    // A private write from the fronted tab: the unlock prompt; dismissed → 4100 locked, cached.
    await evalInGuest(window, url, WRITE('b.txt'));
    await expect(unlock).toBeVisible({ timeout: 10000 });
    await window.locator('#vault-unlock-cancel').click();
    await expect.poll(() => evalInGuest(window, url, 'window.__w')).toEqual({ err: '4100 locked' });
    await evalInGuest(window, url, WRITE('c.txt'));
    await expect.poll(() => evalInGuest(window, url, 'window.__w')).toEqual({ err: '4100 locked' });
    await expect(unlock).toBeHidden();

    // A reload forgets the dismissal; the unlock prompt completes the write.
    await evalInGuest(window, url, 'location.reload(); "reloading"');
    await expect
      .poll(() => evalInGuest(window, url, 'typeof window.dapp').catch(() => 'gone'), {
        timeout: 15000,
      })
      .toBe('object');
    await evalInGuest(window, url, WRITE('d.txt'));
    await expect(unlock).toBeVisible({ timeout: 10000 });
    await window.locator('#vault-unlock-password-input').fill(PASSWORD);
    await window.locator('#vault-unlock-password-submit').click();
    await expect.poll(() => evalInGuest(window, url, 'window.__w')).toEqual({ ok: 'd.txt' });
    expect(
      await evalInGuest(
        window,
        url,
        'window.dapp.files.list({ root: "private" }).then((l) => l.items.map((i) => i.name))'
      )
    ).toEqual(['a.txt', 'd.txt']);

    // The explorer while locked: the private folder shows its usage with
    // Unlock in place of its contents (§10.5, §10.7); a dev-realm dapp's
    // folder sits under the Development heading (§10.8).
    await lockVault(electronApp);
    await navigate(window, 'freedom://files');
    const page = await pageFor(electronApp, '/pages/files.html');
    await expect(page.locator('[data-test="files-private-unlock"]')).toBeVisible({
      timeout: 10000,
    });
    await expect(page.locator('#private-dev-folders')).toContainText('4 B of 512 MB');
  });
});
