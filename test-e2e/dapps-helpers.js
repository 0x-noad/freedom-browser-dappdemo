// Shared by the window.dapp harness specs (dapps*.spec.js): the real local
// port for the fixture server, navigation, finding a guest page and running
// code in it, and the internal pages' own Playwright pages.

const fs = require('fs');
const path = require('path');
const { expect } = require('./fixtures');

const IPFS_FIXTURE_DIR = path.join(__dirname, '..', 'test-dapps', 'ipfs');
const FIXTURE_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

/**
 * Serves test-dapps/ipfs at `base` (ending in /) through the harness's
 * content stub. `roots` sets the X-Ipfs-Roots header; `version` and
 * `minSpecVersion` patch the manifest; `manifest: 'absent'` answers 404 for
 * it and `manifest: 'invalid'` serves bytes that are not JSON (§5.6).
 */
async function serveIpfsFixture(
  harness,
  base,
  { version = '1.0.0', roots = null, minSpecVersion = null, manifest = 'ok' } = {}
) {
  const headers = roots ? { 'X-Ipfs-Roots': roots, 'X-Ipfs-Path': `/ipfs/${roots}/` } : {};
  for (const name of fs.readdirSync(IPFS_FIXTURE_DIR)) {
    const ext = path.extname(name);
    let fixture;
    if (ext === '.png') {
      fixture = {
        bodyBase64: fs.readFileSync(path.join(IPFS_FIXTURE_DIR, name)).toString('base64'),
        contentType: 'image/png',
        headers,
      };
    } else {
      let body = fs.readFileSync(path.join(IPFS_FIXTURE_DIR, name), 'utf8');
      if (name === 'freedom-manifest.json') {
        if (manifest === 'absent') {
          await harness.setContentFixture(`${base}${name}`, {
            status: 404,
            body: 'not found',
            contentType: 'text/plain',
            headers,
          });
          continue;
        }
        if (manifest === 'invalid') body = '{ this is not json';
        else {
          const m = JSON.parse(body);
          m.version = version;
          if (minSpecVersion) m.minSpecVersion = minSpecVersion;
          body = JSON.stringify(m);
        }
      }
      fixture = { body, contentType: FIXTURE_TYPES[ext] || 'text/plain', headers };
    }
    await harness.setContentFixture(`${base}${name}`, fixture);
    if (name === 'index.html') await harness.setContentFixture(base, fixture);
  }
}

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
  serveIpfsFixture,
  allowRealHttp,
  navigate,
  waitForGuest,
  evalInGuest,
  pageFor,
  addDapp,
  resetBudgets,
  READ_ROWS,
};
