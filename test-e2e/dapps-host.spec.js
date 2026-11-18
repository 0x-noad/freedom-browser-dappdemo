// Host behaviour around the development realm and windows: a dev dapp on
// another port is another dapp (SPEC.md §3.6), Wipe dev data removes every
// dev dapp and nothing else (§10.8), and a private window gets no
// window.dapp at all.

const { test, expect } = require('./fixtures');
const { start } = require('../test-dapps/serve');
const {
  serveIpfsFixture,
  allowRealHttp,
  navigate,
  waitForGuest,
  evalInGuest,
  pageFor,
  addDapp,
} = require('./dapps-helpers');

test.use({ seedSettings: { dappsDeveloperRealm: true } });

const CID = 'bafybeid76gtf2xtr3qw76hejhdpcivawx2bcigyyylmkwr7ou55ovhurje';

let servers = [];
let ports = [];
test.beforeAll(async () => {
  const a = await start(0);
  const b = await start(0);
  servers = [a.server, b.server];
  ports = [a.port, b.port];
});
test.afterAll(async () => {
  for (const s of servers) await new Promise((r) => s.close(r));
});

const writeOne = (window, url, name) =>
  evalInGuest(
    window,
    url,
    `window.dapp.files.write({ root: "private", name: ${JSON.stringify(name)}, data: "x", type: "text/plain" }).then(() => "ok", (e) => e.code + " " + (e.data && e.data.reason || ""))`
  );
const countPrivate = (window, url) =>
  evalInGuest(
    window,
    url,
    'window.dapp.files.list({ root: "private" }).then((l) => l.items.length, (e) => e.code + " " + (e.data && e.data.reason || ""))'
  );

test('the same fixture on two ports is two dapps; Wipe dev data removes the dev dapps and keeps a production one', async ({
  electronApp,
  window,
  harness,
}) => {
  await allowRealHttp(electronApp);
  // A production dapp (an ipfs origin through the harness stub) that must survive.
  const ipfsUrl = `ipfs://${CID}/`;
  await serveIpfsFixture(harness, ipfsUrl, { roots: CID });
  await addDapp(electronApp, window, ipfsUrl, [{ id: 'files:private' }]);
  expect(await writeOne(window, ipfsUrl, 'keep.txt')).toBe('ok');

  // The same files fixture on two ports: two keys, the second with an empty folder.
  const a = `http://files.localhost:${ports[0]}/`;
  const b = `http://files.localhost:${ports[1]}/`;
  await addDapp(electronApp, window, a, [{ id: 'files:private' }]);
  expect(await writeOne(window, a, 'one.txt')).toBe('ok');
  expect(await countPrivate(window, a)).toBe(1);
  await addDapp(electronApp, window, b, [{ id: 'files:private' }]);
  expect(await countPrivate(window, b)).toBe(0);
  const keys = (await window.evaluate(() => window.dapps.list())).map((d) => d.key).sort();
  expect(keys).toEqual([`dev:files:${ports[0]}`, `dev:files:${ports[1]}`, `ipfs://${CID}`].sort());

  // Wipe dev data: the pane's one destructive control, behind a confirm.
  await expect(window.locator('[data-test="dapps-dev-on-tag"]')).toBeVisible();
  await window.evaluate(() => {
    window.confirm = () => true;
    document.getElementById('dapps-wipe-dev').click();
  });
  await expect
    .poll(async () => (await window.evaluate(() => window.dapps.list())).map((d) => d.key))
    .toEqual([`ipfs://${CID}`]);
  // The dev page that was added holds nothing now; its files are gone.
  expect(
    await evalInGuest(window, b, 'window.dapp.getCapabilities().then((g) => g.capabilities.length)')
  ).toBe(0);
  expect(await countPrivate(window, b)).toBe('4100 unauthorized');
  // The production dapp and its file are untouched.
  await navigate(window, ipfsUrl);
  await waitForGuest(electronApp, ipfsUrl);
  expect(
    await evalInGuest(
      window,
      ipfsUrl,
      'window.dapp.files.readText({ root: "private", name: "keep.txt" })'
    )
  ).toBe('x');
  // freedom://files: no dev folders, the production folder stands.
  await navigate(window, 'freedom://files');
  const filesPage = await pageFor(electronApp, '/pages/files.html');
  await filesPage.locator('#realm').selectOption('dev');
  // No dev folder is left: the Development section is gone (the web folders are the realm's own).
  await expect(filesPage.locator('[data-test="files-private-dev"]')).toBeHidden();
  await expect(filesPage.locator('#private-dev-folders .row')).toHaveCount(0);
  await filesPage.locator('#realm').selectOption('web');
  await expect(filesPage.locator('[data-test="files-private"]')).toContainText(`ipfs://${CID}`);
});

test('a private window has no window.dapp and no indicator', async ({ electronApp, window }) => {
  await allowRealHttp(electronApp);
  const url = `http://core.localhost:${ports[0]}/`;
  // In the ordinary window the fixture is a dapp.
  await navigate(window, url);
  await waitForGuest(electronApp, url);
  expect(await evalInGuest(window, url, 'typeof window.dapp')).toBe('object');

  const known = new Set(electronApp.windows().map((w) => w.url()));
  await electronApp.evaluate(({ Menu }) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById('new-private-window');
    if (!item) throw new Error('New Private Window menu item not found');
    item.click();
  });
  let priv;
  await expect
    .poll(
      () => {
        priv = electronApp
          .windows()
          .find((w) => w.url().includes('privatePartition=private-') && !known.has(w.url()));
        return Boolean(priv);
      },
      { timeout: 15_000 }
    )
    .toBe(true);
  await priv.waitForLoadState('domcontentloaded');
  await priv.waitForSelector('[data-test="address-input"]', { state: 'visible' });
  const input = priv.locator('[data-test="address-input"]');
  await input.click();
  await input.fill(url);
  await input.press('Enter');
  // The private window's own webview: no provider injection, no indicator.
  await expect
    .poll(
      () =>
        priv.evaluate(async (u) => {
          const wv = [...document.querySelectorAll('webview')].find((w) => w.getURL() === u);
          if (!wv) return 'loading';
          try {
            return await wv.executeJavaScript(
              'document.readyState === "complete" ? typeof window.dapp : "loading"'
            );
          } catch {
            return 'loading';
          }
        }, url),
      { timeout: 15_000 }
    )
    .toBe('undefined');
  await expect(priv.locator('#dapp-indicator')).toBeHidden();
  await electronApp.evaluate(({ BrowserWindow }) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (win.webContents.getURL().includes('privatePartition=private-')) win.close();
    }
  });
});
