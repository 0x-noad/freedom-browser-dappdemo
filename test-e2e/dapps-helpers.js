// Shared by the window.dapp harness specs (dapps*.spec.js): the real local
// port for the fixture server, navigation, finding a guest page and running
// code in it, and the internal pages' own Playwright pages.

const { expect } = require('./fixtures');

/** The harness stubs http; the fixtures are served over a real local port. */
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

/** The Playwright page of an internal page (`/pages/dapps.html`, `/pages/files.html`). */
async function pageFor(electronApp, suffix) {
  await expect
    .poll(() => electronApp.windows().some((w) => w.url().includes(suffix)), { timeout: 15000 })
    .toBe(true);
  const page = electronApp.windows().find((w) => w.url().includes(suffix));
  await page.waitForLoadState('domcontentloaded');
  return page;
}

/** Opens the fixture at `url`, asks for `capabilities` and approves the sheet. */
async function addDapp(electronApp, window, url, capabilities) {
  await navigate(window, url);
  await waitForGuest(electronApp, url);
  await evalInGuest(
    window,
    url,
    `window.__g = window.dapp.requestCapabilities({ capabilities: ${JSON.stringify(capabilities)} }).then(() => "ok", (e) => e.code); "sent"`
  );
  await expect(window.locator('#sidebar-dapp-sheet')).toBeVisible({ timeout: 10000 });
  await window.locator('#dapp-sheet-approve').click();
  await expect.poll(() => evalInGuest(window, url, 'window.__g')).toBe('ok');
}

/** Empties the per-key budgets in the main process (core.js `_internals.resetBudgets`). */
async function resetBudgets(electronApp) {
  // Playwright's main-process evaluate has no `require` in scope; the loaded
  // module is reached through the process's main module.
  await electronApp.evaluate(() => {
    const req = process.mainModule.require;
    req(req('path').join(process.cwd(), 'src/main/dapps/core.js'))._internals.resetBudgets();
  });
}

/** The fixture page's result rows: `{ name, result, detail }`. */
const READ_ROWS = `
  [...document.querySelectorAll('#results tbody tr')].map((tr) => {
    const td = tr.querySelectorAll('td');
    return { name: td[1].textContent, result: td[2].className, detail: td[3].textContent };
  })
`;

module.exports = {
  allowRealHttp,
  navigate,
  waitForGuest,
  evalInGuest,
  pageFor,
  addDapp,
  resetBudgets,
  READ_ROWS,
};
