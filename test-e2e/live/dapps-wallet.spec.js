// SPEC.md §6.14: the wallet connection of an added dapp is the wallet's own
// (window.ethereum, the shipped connect prompt) and the details page shows it
// read-only with Disconnect. Live because the connect prompt needs a real
// identity vault; the one seeded here holds one derived account. The fixture
// is served over a real local port in the development realm; no node is
// started.

const { test, expect } = require('../live-fixtures');
const { start } = require('../../test-dapps/serve');

const VAULT_PASSWORD = 'live-wallet-check';

test.use({
  seedSettings: {
    dappsDeveloperRealm: true,
    startAntAtLaunch: false,
    startIpfsAtLaunch: false,
    startRadicleAtLaunch: false,
    startTorAtLaunch: false,
  },
  seedVault: VAULT_PASSWORD,
});

let server;
let port;
test.beforeAll(async () => {
  ({ server, port } = await start(0));
});
test.afterAll(async () => {
  await new Promise((r) => server.close(r));
});

const evalInActiveWebview = (window, snippet) =>
  window.evaluate(async (s) => {
    const wv = document.querySelector('webview:not(.hidden)');
    if (!wv || typeof wv.executeJavaScript !== 'function') return undefined;
    try {
      return await wv.executeJavaScript(s);
    } catch {
      return undefined;
    }
  }, snippet);

async function go(window, url) {
  const input = window.locator('[data-test="address-input"]');
  await input.click();
  await input.fill(url);
  await input.press('Enter');
}

async function openFixture(window, url) {
  await go(window, url);
  await expect
    .poll(
      () => evalInActiveWebview(window, 'document.querySelector("#detect")?.textContent || ""'),
      {
        timeout: 30_000,
      }
    )
    .toMatch(/window\.dapp/);
}

test('an added dapp connects a wallet through the shipped prompt; the details page shows it with Disconnect', async ({
  electronApp,
  window,
}) => {
  const url = `http://files.localhost:${port}/`;
  const key = `dev:files:${port}`;
  await openFixture(window, url);
  await evalInActiveWebview(window, 'document.querySelector("#connect").click(); "clicked"');
  await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 15_000 });
  await window.locator('#dapp-sheet-approve').click();

  // The vault is seeded locked: the Add's unlock prompt takes the sheet's
  // place (SPEC.md §6.11) and an unlock from anywhere settles it; the
  // connect prompt needs the vault open too.
  await window.evaluate((pw) => window.identity.unlock(pw), VAULT_PASSWORD);
  await expect
    .poll(async () => (await window.evaluate(() => window.identity.getStatus()))?.isUnlocked)
    .toBe(true);
  await expect(window.locator('#sidebar-dapp-sheet')).toBeHidden();

  // eth_requestAccounts: the wallet's own connect prompt, approved here.
  await evalInActiveWebview(
    window,
    'window.__acc = undefined; window.ethereum.request({ method: "eth_requestAccounts" }).then((a) => { window.__acc = a; }, (e) => { window.__acc = "rejected " + e.code; }); "sent"'
  );
  await expect(window.locator('#sidebar-dapp-connect')).toBeVisible({ timeout: 15_000 });
  await window.locator('#dapp-connect-approve').click();
  await expect
    .poll(() => evalInActiveWebview(window, 'JSON.stringify(window.__acc)'))
    .toMatch(/^\["0x[0-9a-fA-F]{40}"\]$/);
  const account = JSON.parse(await evalInActiveWebview(window, 'JSON.stringify(window.__acc)'))[0];
  expect(
    await evalInActiveWebview(window, 'window.ethereum.request({ method: "eth_accounts" })')
  ).toEqual([account]);

  // The details page reads the wallet's store: connected, with Disconnect.
  await go(window, `freedom://dapps/${encodeURIComponent(key)}`);
  await expect
    .poll(() => electronApp.windows().some((w) => w.url().includes('/pages/dapps.html')), {
      timeout: 15_000,
    })
    .toBe(true);
  const details = electronApp.windows().find((w) => w.url().includes('/pages/dapps.html'));
  await details.waitForLoadState('domcontentloaded');
  await expect(details.locator('#d-key')).toHaveText(key);
  // The Wallet tile: the account as a pill, and Disconnect.
  const walletTile = details.locator('[data-test="dapp-section-wallet"]');
  await expect(walletTile.locator('[data-test="wallet-account"]')).toContainText(/0x[0-9a-fA-F]{4}/);
  await expect(walletTile.locator('[data-test="wallet-disconnect"]')).toHaveCount(1);
  await walletTile.locator('[data-test="wallet-disconnect"]').click();
  // No connection, no tile (SPEC §10.4).
  await expect(details.locator('[data-test="dapp-section-wallet"]')).toHaveCount(0);

  // Back on the page, the connection is gone.
  await openFixture(window, url);
  expect(
    await evalInActiveWebview(window, 'window.ethereum.request({ method: "eth_accounts" })')
  ).toEqual([]);
});
