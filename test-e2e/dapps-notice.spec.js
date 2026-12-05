// A notice of SPEC.md §5 is the consent sheet's sibling and bound to its tab
// the same way (§6.7): it hides when another tab is fronted, returns with its
// own, goes when the tab leaves the dapp, and a prompt of another tab is not
// lost behind it. Also the pane's and the pages' links between the views of
// freedom://dapps and freedom://files, whose tabs are reused.

const { test, expect } = require('./fixtures');
const { start } = require('../test-dapps/serve');
const { Variants } = require('../test-dapps/_tools/guide/variants');
const {
  allowRealHttp,
  navigate,
  waitForGuest,
  evalInGuest,
  pageFor,
  addDapp,
  openFolders,
} = require('./dapps-helpers');

test.use({ seedSettings: { dappsDeveloperRealm: true } });

let server;
let port;
const variants = new Variants();
test.beforeAll(async () => {
  ({ server, port } = await start(0, { manifestFor: (label) => variants.manifestFor(label) }));
});
test.afterAll(async () => {
  await new Promise((r) => server.close(r));
});

/** Fronts the tab on `url` by its place in the strip. */
const front = (window, url) =>
  window.evaluate((u) => {
    const wv = [...document.querySelectorAll('webview')].find((w) => w.getURL() === u);
    document.querySelector(`.tab[data-tab-id="${wv.dataset.tabId}"]`).click();
  }, url);

async function newTab(window, electronApp, url) {
  await window.locator('#new-tab-btn').click();
  await navigate(window, url);
  await waitForGuest(electronApp, url);
}

test('an update notice hides with its tab, returns with it, and goes when the tab leaves the dapp', async ({
  electronApp,
  window,
}) => {
  test.setTimeout(90000);
  await allowRealHttp(electronApp);
  const url = `http://changing.localhost:${port}/`;
  const other = `http://nomanifest.localhost:${port}/`;
  const asking = `http://reader.localhost:${port}/`;
  await addDapp(electronApp, window, url, [{ id: 'files:own' }]);
  variants.set('changing', 'v1.1');
  await evalInGuest(window, url, 'location.reload(); "reloading"');
  // SPEC §10.1: Update waiting is orange, and Review is the banner's one action.
  const review = window.locator('#dapps-banner').getByRole('button', { name: 'Review' });
  await expect(window.locator('#dapps-banner-state')).toHaveText('Update waiting', { timeout: 15000 });
  await expect(window.locator('#dapps-banner')).toHaveAttribute('data-colour', 'orange');
  await expect(review).toBeVisible({ timeout: 15000 });
  await newTab(window, electronApp, other);
  await front(window, url);

  const sheet = window.locator('#sidebar-dapp-sheet');
  const title = window.locator('#dapp-sheet-title');
  await review.click();
  await expect(title).toHaveText('Update');
  await front(window, other);
  await expect(sheet).toBeHidden();
  await front(window, url);
  await expect(sheet).toBeVisible();
  await expect(title).toHaveText('Update');

  // Back keeps it pending; closed by the user, it does not return by itself.
  await window.locator('#dapp-sheet-back').click();
  await front(window, other);
  await front(window, url);
  await expect(review).toBeVisible();
  await expect(sheet).toBeHidden();

  // A request from another tab is drawn there, and the notice is back here.
  await review.click();
  await expect(title).toHaveText('Update');
  await newTab(window, electronApp, asking);
  await evalInGuest(
    window,
    asking,
    'window.__g = window.dapp.requestCapabilities({ capabilities: [{ id: "files:own" }] }).then(() => "ok", (e) => e.code); "sent"'
  );
  await expect(title).toHaveText('Add dApp', { timeout: 10000 });
  await expect(sheet).toBeVisible();
  await window.locator('#dapp-sheet-approve').click();
  await expect.poll(() => evalInGuest(window, asking, 'window.__g')).toBe('ok');
  await front(window, url);
  await expect(title).toHaveText('Update');
  await expect(sheet).toBeVisible();

  // The tab leaves the dapp: the notice goes with it.
  await navigate(window, other);
  await expect(sheet).toBeHidden();

  // Approved, it is done.
  await navigate(window, url);
  await waitForGuest(electronApp, url);
  await review.click();
  await window.locator('#dapp-sheet-approve').click();
  await expect(sheet).toBeHidden();
  await expect(window.locator('#dapps-banner-state')).toHaveText('Connected');
  await front(window, asking);
  await front(window, url);
  await expect(sheet).toBeHidden();
  variants.set('changing', 'base');
});

test('the pane and the pages reach each view of a page whose tab is open on another', async ({
  electronApp,
  window,
}) => {
  test.setTimeout(90000);
  await allowRealHttp(electronApp);
  const a = `http://reader.localhost:${port}/`;
  const b = `http://wallet.localhost:${port}/`;
  for (const url of [a, b]) {
    await newTab(window, electronApp, url);
    await evalInGuest(
      window,
      url,
      'window.__g = window.dapp.requestCapabilities({ capabilities: [{ id: "files:own" }] }).then(() => "ok", (e) => e.code); "sent"'
    );
    await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 10000 });
    await window.locator('#dapp-sheet-approve').click();
    await expect.poll(() => evalInGuest(window, url, 'window.__g')).toBe('ok');
    await evalInGuest(
      window,
      url,
      `window.dapp.files.write({ name: "of-${new URL(url).hostname.split('.')[0]}.txt", data: "x", type: "text/plain" }).then(() => "written")`
    );
  }
  const banner = (label) => window.locator('#dapps-banner').getByRole('button', { name: label });

  // Details of one, then the launcher from the pane.
  await front(window, a);
  await banner('Details').click();
  const dapps = await pageFor(electronApp, '/pages/dapps.html');
  await expect(dapps.locator('#d-key')).toHaveText(`dev:reader:${port}`);
  await window.locator('#dapps-open-launcher').click();
  await expect(dapps.locator('#launcher')).toBeVisible();
  await expect(dapps.locator('[data-test="dapp-tile"]')).toHaveCount(2);

  // The explorer filtered to one dapp, then to the other, then whole.
  const rows = async () =>
    (await pageFor(electronApp, '/pages/files.html')).locator('[data-test="files-row"]');
  await front(window, a);
  await banner('Files').click();
  await expect(await rows()).toHaveCount(1);
  await expect((await rows()).first()).toContainText('of-reader.txt');
  await front(window, b);
  await banner('Files').click();
  await expect(await rows()).toHaveCount(1);
  await expect((await rows()).first()).toContainText('of-wallet.txt');
  await front(window, a);
  await window.locator('#dapps-open-files').click();
  // Whole, the page is its folders, which open closed.
  const whole = await pageFor(electronApp, '/pages/files.html');
  await expect(whole.locator('#files-table')).toHaveAttribute('data-view', 'folders');
  await openFolders(whole);
  await expect(await rows()).toHaveCount(2);
});
