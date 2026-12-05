// The identity vault's rules for dapps (SPEC.md §6.4, §6.11, §7.4, §10.2,
// §10.5, §10.7) against the real vault, not the harness's stand-in identity:
// without a vault the pane is its create identity screen, a dapp cannot be
// added and its request opens the onboarding; with one, the Add that commits rows needs the vault
// open, a locked vault gates safe calls behind the host's unlock prompt (a
// dismissal cached until the next unlock), Files calls and the quotas are
// unaffected, identityChanged reaches the page, the details page shows a
// locked safe as usage with Unlock, and a fresh launch finds it all sealed.

const { test, expect } = require('./fixtures');
const { start } = require('../test-dapps/serve');
const { allowRealHttp, navigate, waitForGuest, evalInGuest, pageFor, openFolders } = require('./dapps-helpers');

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
const SET = (key) =>
  `window.__w = window.dapp.safe.set({ key: ${JSON.stringify(key)}, value: "hi" }).then((r) => ({ ok: r.key }), (e) => ({ err: e.code + " " + e.data.reason })); "sent"`;

test.describe('without an identity vault', () => {
  test.use({
    seedSettings: { dappsDeveloperRealm: true },
    launchEnv: { FREEDOM_TEST_IDENTITY: 'real' },
  });

  test('the create identity screen; a request shows it without the onboarding, and a dismissed onboarding is 4100 no_identity, cached; a new identity opens the pane unlocked (§6.4, §10.7)', async ({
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
    // §10.1: without an identity every dApp is orange, Identity needed.
    const indicator = window.locator('#dapp-indicator');
    await expect(indicator).toHaveAttribute('data-colour', 'orange');
    await expect(indicator).toHaveAttribute('aria-label', 'Identity needed');
    await evalInGuest(window, url, REQUEST(['files:own']));
    // The pane opens: it is the create identity screen and nothing else (no
    // banner, no section). The host's onboarding does not open by itself, and
    // no prompt is drawn over the screen; the request waits.
    const screen = window.locator('[data-test="dapps-identity-screen"]');
    await expect(screen).toBeVisible({ timeout: 10000 });
    await expect(screen.locator('h3')).toHaveText('Identity needed');
    await expect(screen).toContainText('Create an identity to use dApps');
    await expect(screen.locator('[data-test="dapps-identity-screen-btn"]')).toHaveText(
      'Create identity'
    );
    await expect(window.locator('#dapps-open')).toBeHidden();
    await expect(window.locator('#dapps-banner')).toBeHidden();
    await expect(window.locator('[data-test="dapps-unlock-screen"]')).toBeHidden();
    await expect(window.locator('#sidebar-dapp-sheet')).toBeHidden();
    await expect(window.locator('#onboarding-modal')).toBeHidden();
    // The screen's own button opens the onboarding; closing it unfinished
    // answers the waiting request.
    await screen.locator('[data-test="dapps-identity-screen-btn"]').click();
    await expect(window.locator('#onboarding-modal')).toBeVisible();
    await window.locator('#onboarding-close').click();
    await expect
      .poll(() => evalInGuest(window, url, 'window.__g'))
      .toEqual({
        err: '4100 no_identity',
      });
    // Cached for the document: no second step.
    await evalInGuest(window, url, REQUEST(['files:own']));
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
        'window.dapp.files.list({ author: "self" }).then(() => "resolved", (e) => e.code + " " + e.data.reason)'
      )
    ).toBe('4100 unauthorized');
    await expect(screen).toBeVisible();

    // The pages show the same screen and nothing else.
    await navigate(window, 'freedom://files');
    const filesPage = await pageFor(electronApp, '/pages/files.html');
    await expect(filesPage.locator('[data-test="files-page-identity"]')).toBeVisible();
    await expect(filesPage.locator('#add-files')).toBeHidden();

    // Creating an identity (as the onboarding does) leaves the vault unlocked
    // and is the session's first unlock: the surfaces open, with no unlock
    // screen in between, and the session log starts.
    const created = await window.evaluate((pw) => window.identity.createVault(pw), PASSWORD);
    expect(created.success).toBe(true);
    await expect(screen).toBeHidden();
    await expect(window.locator('[data-test="dapps-unlock-screen"]')).toBeHidden();
    await expect(window.locator('#dapps-open')).toBeVisible();
    await expect(window.locator('[data-test="dapps-log"] [data-test="dlog-new-session"]')).toContainText(
      'new session'
    );
    await expect(filesPage.locator('[data-test="files-page-identity"]')).toBeHidden();
    await expect(filesPage.locator('#add-files')).toBeVisible();
  });
});

test.describe('with an identity vault', () => {
  test.use({ seedSettings: { dappsDeveloperRealm: true }, seedVault: PASSWORD });

  test('sealed at launch: Add needs the unlock; locked later: safe calls prompt, Files calls do not; the details page shows Unlock (§6.11, §10.7)', async ({
    electronApp,
    window,
  }) => {
    test.setTimeout(120000);
    await allowRealHttp(electronApp);
    const url = `http://safe.localhost:${port}/`;
    const key = `dev:safe:${port}`;
    await navigate(window, url);
    await waitForGuest(electronApp, url);
    // §10.7: before the first unlock the pane is its unlock screen and nothing else.
    await expect(window.locator('[data-test="dapps-unlock-screen"]')).toHaveJSProperty('hidden', false);
    await expect(window.locator('#dapps-open')).toHaveJSProperty('hidden', true);
    await expect(window.locator('[data-test="dapps-identity-screen"]')).toHaveJSProperty('hidden', true);
    // With a vault the wallet's identity container is on screen beside the
    // pane: the pane still gets the sidebar's height, not a strip of it.
    await window.locator('#dapp-indicator').click();
    await expect(window.locator('.sidebar-tab[data-tab="dapps"]')).toHaveClass(/active/);
    await expect(window.locator('[data-test="dapps-unlock-screen-btn"]')).toBeVisible();
    const paneBox = await window.locator('#tab-dapps').boundingBox();
    const sidebarBox = await window.locator('.sidebar-content').boundingBox();
    expect(paneBox.height).toBeGreaterThan(sidebarBox.height * 0.9);

    // A site without a record still gets the sheet, drawn over that screen;
    // the unlock prompt is part of its Add (§6.4, §6.11): the grant follows the unlock.
    await evalInGuest(window, url, REQUEST(['safe:store']));
    await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 10000 });
    await window.locator('#dapp-sheet-approve').click();
    const unlock = window.locator('#sidebar-dapp-sheet[data-kind="unlock"]');
    const enterPassword = async () => {
      await expect(unlock).toBeVisible({ timeout: 10000 });
      await window.locator('#dapp-unlock-password').fill(PASSWORD);
      await window.locator('#dapp-sheet-approve').click();
    };
    await enterPassword();
    await expect.poll(() => evalInGuest(window, url, 'window.__g')).toEqual({ ok: ['safe:store'] });
    expect(await evalInGuest(window, url, 'window.dapp.getIdentityState()')).toEqual({
      exists: true,
      locked: false,
      sealed: false,
    });
    const run = async (name) => {
      await evalInGuest(window, url, SET(name));
      return expect.poll(() => evalInGuest(window, url, 'window.__w'));
    };
    await (await run('a')).toEqual({ ok: 'a' });
    await expect(window.locator('[data-test="dapps-unlock-screen"]')).toHaveJSProperty('hidden', true);
    await expect(window.locator('#dapps-open')).toHaveJSProperty('hidden', false);

    // The idle lock: identityChanged reaches the page; the quota answers without a prompt.
    await evalInGuest(
      window,
      url,
      'window.__id = []; window.dapp.on("identityChanged", (e) => window.__id.push(e)); "listening"'
    );
    await lockVault(electronApp);
    await expect
      .poll(() => evalInGuest(window, url, 'window.__id'))
      .toEqual([{ exists: true, locked: true, sealed: false }]);
    expect(await evalInGuest(window, url, 'window.dapp.safe.getQuota()')).toMatchObject({
      used: 4,
      count: 1,
    });
    // §10.7: locked after the first unlock, the pane stays open; the Summary
    // has no lock line (§10.2), and the dApp stays connected.
    await expect(window.locator('#dapps-open')).toHaveJSProperty('hidden', false);
    await expect(window.locator('#dapps-banner-state')).toHaveText('Connected');

    // A set from the fronted tab: the unlock prompt; dismissed → 4100 locked, cached.
    await evalInGuest(window, url, SET('b'));
    await expect(unlock).toBeVisible({ timeout: 10000 });
    await window.locator('#dapp-sheet-reject').click();
    await expect.poll(() => evalInGuest(window, url, 'window.__w')).toEqual({ err: '4100 locked' });
    await (await run('c')).toEqual({ err: '4100 locked' });
    await expect(unlock).toBeHidden();

    // Unlocked from the pane (a widening control prompts for it, §6.11) and
    // locked again: the dismissal is spent, so it asks once more.
    const settingsHeader = window.locator('[data-test="dapps-header-settings"]');
    if ((await settingsHeader.getAttribute('aria-expanded')) !== 'true') await settingsHeader.click();
    await window.locator('#dapps-toggle-agent-read').check();
    await enterPassword();
    await expect(unlock).toBeHidden();
    await expect
      .poll(() => window.evaluate(() => window.dapps.identityState()))
      .toMatchObject({ locked: false });
    await expect
      .poll(() => window.evaluate(async () => (await window.dapps.summary()).agent.read.enabled))
      .toBe(true);
    await expect(window.locator('#dapps-toggle-agent-read')).toBeChecked();
    await lockVault(electronApp);
    await evalInGuest(window, url, SET('d'));
    await enterPassword();
    await expect.poll(() => evalInGuest(window, url, 'window.__w')).toEqual({ ok: 'd' });
    expect(
      await evalInGuest(
        window,
        url,
        'window.dapp.safe.keys().then((l) => l.items.map((i) => i.key))'
      )
    ).toEqual(['a', 'd']);

    // The details page while locked: usage with Unlock in place of the keys
    // and of Export; Delete all stays (providers/safe.md §9.2).
    await lockVault(electronApp);
    await navigate(window, `freedom://dapps/${encodeURIComponent(key)}`);
    const page = await pageFor(electronApp, '/pages/dapps.html');
    const section = page.locator('[data-test="dapp-section-safe"]');
    await expect(section.locator('[data-test="safe-usage"]')).toHaveText('8 B 2 keys');
    await expect(section.locator('[data-test="safe-key"]')).toHaveCount(0);
    await expect(section.locator('[data-test="safe-export"]')).toHaveCount(0);
    // Locked, the terminal names no key and offers no copy, and Delete all is not shown.
    await expect(section.locator('[data-test="safe-copy"]')).toHaveCount(0);
    await expect(section.locator('[data-test="safe-term"]')).toHaveText('Unlock to view your Safe.');
    await expect(section.locator('[data-test="safe-delete-all"]')).toHaveCount(0);
    // The copy channel is gated as the export is: locked, it asks for the
    // unlock, and a dismissed prompt copies nothing.
    await electronApp.evaluate(({ clipboard }) => {
      globalThis.__safeCopied = [];
      clipboard.writeText = async (text) => {
        globalThis.__safeCopied.push(text);
      };
    });
    const lockedCopy = page.evaluate((k) => window.freedomAPI.safeCopy(k, 'a'), key);
    await expect(window.locator('#dapp-unlock-password')).toBeVisible({ timeout: 10000 });
    await window.locator('#dapp-sheet-back').click();
    expect(await lockedCopy).toEqual({ ok: false, refused: 'locked' });
    expect(await electronApp.evaluate(() => globalThis.__safeCopied)).toEqual([]);
    await section.locator('[data-test="safe-unlock"]').click();
    await enterPassword();
    await expect(section.locator('[data-test="safe-key"]')).toHaveCount(2);
    await expect(section.locator('[data-test="safe-export"]')).toBeVisible();
    await expect(section).not.toContainText('"hi"');
    // Delete all, while unlocked; locked again, the button is gone with the keys.
    await page.evaluate(() => {
      window.confirm = () => true;
    });
    await expect(section.locator('[data-test="safe-delete-all"]')).toHaveAttribute('aria-label', 'Delete all');
    await lockVault(electronApp);
    await expect(section.locator('[data-test="safe-key"]')).toHaveCount(0);
    await expect(section.locator('[data-test="safe-delete-all"]')).toHaveCount(0);
    await section.locator('[data-test="safe-unlock"]').click();
    await enterPassword();
    await section.locator('[data-test="safe-delete-all"]').click();
    await expect(section.locator('[data-test="safe-usage"]')).toHaveText('0 B 0 keys');
  });

  test('Files: the lock gates nothing; sealed, the call waits for the unlock and the explorer shows the unlock screen alone', async ({
    electronApp,
    window,
  }) => {
    test.setTimeout(120000);
    await allowRealHttp(electronApp);
    const url = `http://files.localhost:${port}/`;
    await navigate(window, url);
    await waitForGuest(electronApp, url);
    // Sealed, with nothing stored: the explorer offers Unlock and lists nothing.
    await evalInGuest(window, url, REQUEST(['files:own']));
    await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 10000 });
    await window.locator('#dapp-sheet-approve').click();
    const unlock = window.locator('#sidebar-dapp-sheet[data-kind="unlock"]');
    await expect(unlock).toBeVisible({ timeout: 10000 });
    await window.locator('#dapp-unlock-password').fill(PASSWORD);
    await window.locator('#dapp-sheet-approve').click();
    await expect.poll(() => evalInGuest(window, url, 'window.__g')).toEqual({ ok: ['files:own'] });
    await lockVault(electronApp);
    // Locked: a private file is written and read back with no prompt.
    expect(
      await evalInGuest(
        window,
        url,
        'window.dapp.files.write({ name: "p.txt", data: "kept", type: "text/plain", visibility: "private" }).then(() => window.dapp.files.readText({ name: "p.txt" }))'
      )
    ).toBe('kept');
    await expect(unlock).toBeHidden();
    await navigate(window, 'freedom://files');
    const page = await pageFor(electronApp, '/pages/files.html');
    // A private file is in its dApp's folder, which opens closed.
    const fileRows = page.locator('[data-test="files-row"]');
    await expect(page.locator('[data-test="files-folder"]').first()).toBeVisible();
    await expect(fileRows).toHaveCount(0);
    await openFolders(page);
    await expect(fileRows).toHaveCount(1);
    await expect(page.locator('[data-test="files-identity-notice"]')).toBeHidden();
    // No mark is changed on this page. A file of the development realm is
    // not copied to Shared either: its menu is Copy and Delete.
    for (const gone of ['[data-test="files-make-shared"]', '[data-test="files-row-mark"]'])
      await expect(page.locator(gone)).toHaveCount(0);
    await fileRows.first().locator('[data-test="files-more"]').click();
    await expect(page.locator('.dp-menu .dp-menu-i')).toHaveText(['Copy', 'Delete']);
    await page.keyboard.press('Escape');
    // Copy to Shared widens who reads a private file, so it asks for the
    // unlock before it reads anything; dismissed, nothing is copied.
    const lockedCopy = page.evaluate(() =>
      window.freedomAPI.filesCopyToShared({ from: 'file', realm: 'web', author: 'notes.eth', name: 'p.txt' })
    );
    await expect(unlock).toBeVisible({ timeout: 10000 });
    await window.locator('#dapp-sheet-reject').click();
    await expect(unlock).toBeHidden();
    expect(await lockedCopy).toEqual({ ok: false, refused: 'locked' });
    // Of the development realm, it is refused before anything is asked.
    expect(
      await page.evaluate(
        (k) => window.freedomAPI.filesCopyToShared({ from: 'file', realm: 'dev', author: k, name: 'p.txt' }),
        `dev:files:${port}`
      )
    ).toEqual({ ok: false, refused: 'development' });
    await expect(unlock).toBeHidden();
    await expect(fileRows).toHaveCount(1);
    await expect(fileRows.first()).toHaveAttribute('data-visibility', 'private');
    // Location is the node that holds a file: a file in Files alone has no icon.
    await expect(fileRows.first().locator('[data-test="files-location-cell"] .dp-place')).toHaveCount(0);
    // Locked but unsealed, a private file can be staged for freedom://publish
    // as it can be exported; the staged copy is discarded here, unpublished.
    const stagedAnswer = await page.evaluate(
      (k) => window.freedomAPI.filesStagePublish({ realm: 'dev', author: k, name: 'p.txt' }),
      `dev:files:${port}`
    );
    expect(Object.keys(stagedAnswer).sort()).toEqual(['id', 'ok']);
    expect(stagedAnswer.id).toMatch(/^[0-9a-f]{64}$/);
    await expect(unlock).toBeHidden();
    await electronApp.evaluate(() => {
      const req = process.mainModule.require;
      req(req('path').join(process.cwd(), 'src/main/dapps/plain-copies.js')).plainCopies.clear();
    });
    // Sealed (as a fresh launch is): the files key leaves memory in the harness's hands.
    await electronApp.evaluate(() => {
      const req = process.mainModule.require;
      const keys = req(req('path').join(process.cwd(), 'src/main/dapps/identity-keys.js'));
      keys._setForTests({ exists: true, sealed: true, locked: true });
    });
    // §10.7: the unlock screen and nothing else: no list, no figure, no control.
    await expect(page.locator('[data-test="files-page-unlock"]')).toBeVisible();
    await expect(page.locator('[data-test="files-unlock"]')).toBeVisible();
    // R2-20A: the padlock, Locked, the one line and the button, with no page title.
    await expect(page.locator('[data-test="files-page-unlock"] h2')).toHaveText('Locked');
    await expect(page.locator('[data-test="files-page-unlock"]')).toContainText('Unlock your identity to use dApps');
    await expect(page.locator('h1:visible')).toHaveCount(0);
    for (const id of ['[data-test="files-list"]', '#add-files', '#files-search', '[data-test="files-filter"]', '[data-test="files-usage"]'])
      await expect(page.locator(id)).toBeHidden();
    await electronApp.evaluate(() => {
      const req = process.mainModule.require;
      const keys = req(req('path').join(process.cwd(), 'src/main/dapps/identity-keys.js'));
      keys._setForTests(null);
    });
    await expect(page.locator('#add-files')).toBeVisible();
    await expect(page.locator('[data-test="files-row"]')).toHaveCount(1);
    await expect(page.locator('[data-test="files-row"]')).toHaveAttribute('data-realm', 'dev');
    // A development file: the DEV tag follows its name; the Filter is back with the list.
    await expect(page.locator('[data-test="files-row"] td.name [data-test="files-row-dev"]')).toHaveText('DEV');
    await expect(page.locator('[data-test="files-filter"]')).toBeVisible();
    await expect(page.locator('[data-test="files-filter"]')).toHaveText('FilterAll');
    await expect(page.locator('[data-test="files-row"] [data-test="files-author-link"]')).toHaveAttribute(
      'title',
      /\(DEV\)$/
    );
    await expect(page.locator('[data-test="files-page-unlock"]')).toBeHidden();
  });
});
