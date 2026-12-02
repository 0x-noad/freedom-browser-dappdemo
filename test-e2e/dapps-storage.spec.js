// The storage prompt (providers/files.md §8.8, P58) under the harness: a
// write over the dapp's allowance asks the user for a figure in the
// dApps pane while the call waits, on a slider that starts from the current
// allowance; Allow sets the figure chosen and the write proceeds; Reject
// fails it `4300 dapp_quota` and the decline is remembered for the document. The allowance is lowered from the main
// process so a small write is enough; the user gesture the prompt needs is a
// real click on the dapp's page.

const { test, expect } = require('./fixtures');
const { start } = require('../test-dapps/serve');
const { allowRealHttp, evalInGuest, addDapp } = require('./dapps-helpers');

test.use({ seedSettings: { dappsDeveloperRealm: true } });

let server;
let port;
test.beforeAll(async () => {
  ({ server, port } = await start(0));
});
test.afterAll(async () => {
  await new Promise((r) => server.close(r));
});

const GiB = 1024 * 1024 * 1024;

/** The dapp's allowance in the main process's grants store (bytes). */
function getAllowance(electronApp, key) {
  return electronApp.evaluate((_electron, k) => {
    const req = process.mainModule.require;
    const grants = req(req('path').join(process.cwd(), 'src/main/dapps/grants-store.js'));
    return grants.getAllowance(k);
  }, key);
}

function setAllowance(electronApp, key, bytes) {
  return electronApp.evaluate(
    (_electron, { k, b }) => {
      const req = process.mainModule.require;
      const grants = req(req('path').join(process.cwd(), 'src/main/dapps/grants-store.js'));
      grants.setAllowance(k, b);
    },
    { k: key, b: bytes }
  );
}

/**
 * A click on the dapp's page, sent to the guest's own input stream from the
 * main process: the user gesture the prompt needs (§8.8). Playwright's clicks
 * land on the chrome window and never reach the guest's `input-event`.
 */
async function clickGuest(electronApp, url) {
  await electronApp.evaluate(({ webContents }, u) => {
    const guest = webContents.getAllWebContents().find((w) => w.getURL() === u);
    if (!guest) throw new Error(`no guest for ${u}`);
    for (const type of ['mouseDown', 'mouseUp'])
      guest.sendInputEvent({ type, x: 30, y: 30, button: 'left', clickCount: 1 });
  }, url);
}

const WRITE = (name) =>
  `window.__w = window.dapp.files.write({ name: ${JSON.stringify(name)}, data: new Uint8Array(2048), type: "application/octet-stream" }).then((r) => ({ ok: r.size }), (e) => ({ err: e.code + " " + e.data.reason })); "sent"`;

test('a write over the allowance prompts; Allow at a figure lets it through; Reject is 4300 and cached', async ({
  electronApp,
  window,
}) => {
  test.setTimeout(90000);
  await allowRealHttp(electronApp);
  const url = `http://files.localhost:${port}/`;
  const key = `dev:files:${port}`;
  await addDapp(electronApp, window, url, [{ id: 'files:own' }]);
  await setAllowance(electronApp, key, 1024);
  // The prompt: the dapp's name, the write, the figures, the presets.
  await clickGuest(electronApp, url);
  await evalInGuest(window, url, WRITE('big.bin'));
  const sheet = window.locator('#sidebar-dapp-sheet');
  await expect(sheet).toBeVisible({ timeout: 10000 });
  await expect(window.locator('#dapp-sheet-title')).toHaveText('More storage');
  await expect(window.locator('[data-test="dapp-sheet-sub"]')).toHaveText('needs more storage…');
  // The table starts with the provider and the action, then the write and what is used.
  await expect(window.locator('[data-test="dapp-storage-facts"] .dapps-kv-row')).toHaveText([
    'ProviderFiles',
    'ActionIncrease storage',
    'big.bin2 KB',
    'Used0 B of 1 KB',
  ]);
  // The slider starts from the current allowance and stops at each figure
  // main offered; it rests on the smallest that lets the write through.
  await expect(window.locator('.dapps-slider-ticks > span')).toHaveText([
    '1 KBcurrent',
    '1 GB',
    '2 GB',
    '4 GB',
    '8 GBmax',
  ]);
  const range = window.locator('[data-test="dapp-storage-range"]');
  const value = window.locator('[data-test="dapp-storage-value"]');
  await expect(value).toHaveText('1 GB');
  await expect(window.locator('#dapp-sheet-reject')).toHaveText('Reject');
  await expect(window.locator('#dapp-sheet-approve')).toHaveText('Allow');
  // On the current allowance there is nothing to allow.
  await range.fill('0');
  await expect(value).toHaveText('1 KB');
  await expect(window.locator('#dapp-sheet-approve')).toBeDisabled();
  await range.fill('2');
  await expect(value).toHaveText('2 GB');
  await range.fill('1');
  await expect(window.locator('#dapp-sheet-approve')).toBeEnabled();
  await window.locator('#dapp-sheet-approve').click();
  await expect.poll(() => evalInGuest(window, url, 'window.__w')).toEqual({ ok: 2048 });
  expect(await getAllowance(electronApp, key)).toBe(GiB);
  await expect(sheet).toBeHidden();

  // Reject: the write fails as if nothing had been asked; the next one fails
  // at once, with no sheet, until the document reloads.
  await setAllowance(electronApp, key, 1024);
  await clickGuest(electronApp, url);
  await evalInGuest(window, url, WRITE('second.bin'));
  await expect(sheet).toBeVisible({ timeout: 10000 });
  await window.locator('#dapp-sheet-reject').click();
  await expect
    .poll(() => evalInGuest(window, url, 'window.__w'))
    .toEqual({ err: '4300 dapp_quota' });
  await evalInGuest(window, url, WRITE('third.bin'));
  await expect
    .poll(() => evalInGuest(window, url, 'window.__w'))
    .toEqual({ err: '4300 dapp_quota' });
  await expect(sheet).toBeHidden();

  // Without a recent gesture nothing is asked either: a reload forgets the
  // decline, and a write from a timer-driven page fails as before.
  await evalInGuest(window, url, 'location.reload(); "reloading"');
  await expect
    .poll(() => evalInGuest(window, url, 'typeof window.dapp').catch(() => 'gone'), {
      timeout: 15000,
    })
    .toBe('object');
  await evalInGuest(window, url, WRITE('fourth.bin'));
  await expect
    .poll(() => evalInGuest(window, url, 'window.__w'))
    .toEqual({ err: '4300 dapp_quota' });
  await expect(sheet).toBeHidden();

  // Closing the sidebar while the prompt is on screen is Reject; one raised
  // while the sidebar is closed waits and is recalled from the indicator.
  await clickGuest(electronApp, url);
  await evalInGuest(window, url, 'location.reload(); "reloading"');
  await expect
    .poll(() => evalInGuest(window, url, 'typeof window.dapp').catch(() => 'gone'), {
      timeout: 15000,
    })
    .toBe('object');
  await clickGuest(electronApp, url);
  await evalInGuest(window, url, WRITE('fifth.bin'));
  await expect(sheet).toBeVisible({ timeout: 10000 });
  await window.evaluate(() => document.dispatchEvent(new CustomEvent('sidebar-closed')));
  await expect
    .poll(() => evalInGuest(window, url, 'window.__w'))
    .toEqual({ err: '4300 dapp_quota' });
  await expect(sheet).toBeHidden();
});
