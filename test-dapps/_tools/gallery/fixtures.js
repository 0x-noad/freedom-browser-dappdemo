// The gallery's Playwright fixtures: Freedom launched as the harness specs
// launch it (test-e2e/fixtures.js), with the gallery's fixed clock preloaded,
// one window size, one pixel per CSS pixel, text drawn without subpixel
// colour, UTC and en-US; the gallery's dApps (cast.js); and the steps the
// state files share.

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { test: base, expect, browserWindow } = require('../../../test-e2e/fixtures');
const { launchApp } = require('../../../test-e2e/packaged-launch');
const { closeApp } = require('../../../test-e2e/close-app');
const helpers = require('../../../test-e2e/dapps-helpers');
const cast = require('./cast');
const { Gallery, WINDOW, REPO } = require('./capture');

/** 2026-11-02 09:30:00 UTC, a Monday: where the gallery's clock starts. */
const EPOCH = Date.UTC(2026, 10, 2, 9, 30, 0);

/** `{ files: { own, read } }` as `['files:own', 'files:read']`. */
const idsOf = (capabilities) =>
  Object.entries(capabilities).flatMap(([provider, names]) =>
    Object.keys(names).map((name) => `${provider}:${name}`)
  );

async function launch(userDataDir, launchEnv, clock) {
  const app = await launchApp({
    args: [
      '-r',
      path.join(__dirname, 'clock.js'),
      '.',
      '--disable-lcd-text',
      '--disable-font-subpixel-positioning',
      '--force-device-scale-factor=1',
      '--lang=en-US',
    ],
    cwd: REPO,
    env: {
      ...process.env,
      FREEDOM_TEST_MODE: '1',
      FREEDOM_TEST_USER_DATA: userDataDir,
      FREEDOM_GALLERY_CLOCK: String(clock),
      ELECTRON_DISABLE_SECURITY_WARNINGS: 'true',
      LANG: 'en_US.UTF-8',
      TZ: 'UTC',
      ...(launchEnv || {}),
    },
    timeout: 20_000,
  });
  await app.evaluate(({ BrowserWindow }, size) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win) win.setContentSize(size.width, size.height);
  }, WINDOW);
  return app;
}

/** The steps the state files share, bound to one launch of Freedom. */
async function bind(app, { builds, counter, orderBase }) {
  const window = await browserWindow(app);
  const { navigate, waitForGuest, evalInGuest, pageFor, allowRealHttp } = helpers;
  await allowRealHttp(app);
  const gallery = new Gallery({ electronApp: app, window, counter, orderBase });
  const harness = {
    setContentFixture: (url, fixture) =>
      app.evaluate(
        (_e, a) => globalThis.__FREEDOM_TEST_HARNESS__.setContentFixture(a.url, a.fixture),
        {
          url,
          fixture,
        }
      ),
    setEnsFixture: (name, result) =>
      app.evaluate((_e, a) => globalThis.__FREEDOM_TEST_HARNESS__.setEnsFixture(a.name, a.result), {
        name,
        result,
      }),
  };
  const sheet = window.locator('#sidebar-dapp-sheet');
  const steps = {
    app,
    window,
    cast,
    sheet,
    url: cast.urlOf,
    key: cast.keyOf,
    capture: (def) => gallery.capture(def),
    /**
     * Runs a function in Freedom's main process. It is given `req`, which
     * loads a module of the app by its path from the repository's root, and
     * `arg`. Nothing else of this file is in its scope.
     */
    main: (fn, arg) =>
      app.evaluate(
        (_e, a) => {
          const load = process.mainModule.require;
          const req = (p) =>
            load(/^(src|test-dapps)\//.test(p) ? load('path').join(process.cwd(), p) : p);
          return (0, eval)(`(${a.src})`)(req, a.arg);
        },
        { src: fn.toString(), arg }
      ),
    /** Moves the gallery's clock on. */
    tick: (seconds = 1) =>
      app.evaluate((_e, ms) => globalThis.__FREEDOM_GALLERY_CLOCK__.advance(ms), seconds * 1000),
    now: () => app.evaluate(() => globalThis.__FREEDOM_GALLERY_CLOCK__.now()),
    /** Serves a build of a dApp: `options` as cast.manifestFile takes them. */
    async serve(id, build = 'base', options = {}) {
      if (cast.CAST[id].dev) builds.set(id, build, options);
      else await cast.serveProduction(harness, builds, id, build, options);
    },
    /** Opens a dApp in the fronted tab (its own build unless another was served). */
    async open(id) {
      if (!cast.CAST[id].dev && !builds.current[id]) await steps.serve(id);
      const url = cast.urlOf(id);
      await navigate(window, url);
      await waitForGuest(app, url);
      return url;
    },
    /** Opens any address in the fronted tab. */
    async go(url) {
      await navigate(window, url);
      await waitForGuest(app, url);
    },
    /** Runs code in the dApp's page. */
    eval: (id, code) => evalInGuest(window, cast.urlOf(id), code),
    /** Starts a call and leaves it waiting; `result(id)` reads what it settled as. */
    call: (id, code) =>
      evalInGuest(
        window,
        cast.urlOf(id),
        `window.__r = undefined; (${code}).then((v) => { window.__r = { ok: v === undefined ? null : v }; }, (e) => { window.__r = { code: e.code, reason: e.data && e.data.reason, message: e.message }; }); "sent"`
      ),
    result: (id) => evalInGuest(window, cast.urlOf(id), 'window.__r'),
    /** A call that is answered without a prompt: its value, or an error thrown here. */
    async done(id, code) {
      await steps.call(id, code);
      await expect.poll(() => steps.result(id), { timeout: 15_000 }).toBeTruthy();
      const r = await steps.result(id);
      if (!('ok' in r)) throw new Error(`${code}: ${JSON.stringify(r)}`);
      return r.ok;
    },
    /** Asks for permissions (all the manifest's by default) and leaves the sheet up. */
    async request(id, ids = idsOf(cast.CAST[id].capabilities)) {
      await steps.call(
        id,
        `window.dapp.requestCapabilities({ capabilities: ${JSON.stringify(ids.map((c) => ({ id: c })))} })`
      );
      await expect(sheet).toBeVisible({ timeout: 10_000 });
    },
    /** Opens a dApp, asks for permissions and adds it. */
    async add(id, ids) {
      await steps.open(id);
      await steps.request(id, ids);
      await steps.approve();
      await expect.poll(() => steps.result(id), { timeout: 15_000 }).toHaveProperty('ok');
    },
    /** The sheet's buttons ignore a click for a moment after it appears. */
    async approve() {
      await expect(window.locator('#dapp-sheet-approve')).toBeEnabled({ timeout: 10_000 });
      await window.locator('#dapp-sheet-approve').click();
    },
    async reject() {
      await expect(window.locator('#dapp-sheet-reject')).toBeEnabled({ timeout: 10_000 });
      await window.locator('#dapp-sheet-reject').click();
    },
    /** A prompt is up and its buttons can be pressed: what a capture of it waits for. */
    async prompt() {
      await expect(sheet).toBeVisible({ timeout: 10_000 });
      await expect(window.locator('#dapp-sheet-reject')).toBeEnabled({ timeout: 10_000 });
    },
    /** The dApps pane, open at rest. */
    async pane() {
      const open = () =>
        window.evaluate(() => !document.getElementById('sidebar').classList.contains('collapsed'));
      if (!(await open())) await window.locator('#wallet-toggle-btn').click();
      await expect.poll(open).toBe(true);
      await window.locator('[data-test="sidebar-tab-dapps"]').click();
      await expect(window.locator('#tab-dapps')).toBeVisible();
    },
    /** Tells every window something of the dApps changed, as core.js does after its own changes. */
    nudge: (key = null) =>
      steps.main((req, k) => {
        const { BrowserWindow } = req('electron');
        for (const win of BrowserWindow.getAllWindows())
          if (!win.isDestroyed()) win.webContents.send('dapps:changed', { key: k });
      }, key),
    /** What Freedom Agent taking or releasing the dApp's tab does in the main process. */
    async custody(id, held = true) {
      await steps.main(
        (req, a) => {
          const { webContents } = req('electron');
          const { setAgentPageCustody } = req('src/main/wallet/agent-tab-custody.js');
          for (const w of webContents.getAllWebContents())
            if (w.getURL().startsWith(a.prefix)) setAgentPageCustody(w, a.held);
        },
        { prefix: cast.urlOf(id), held }
      );
      await steps.nudge(cast.keyOf(id));
    },
    pageFor: (suffix) => pageFor(app, suffix),
    /** A new tab, fronted: the tabs opened before it keep what they show. */
    async newTab() {
      const tabs = () => window.locator('webview').count();
      const before = await tabs();
      await window.locator('[data-test="new-tab-btn"]').click();
      await expect.poll(tabs).toBe(before + 1);
    },
    /** Brings forward the tab whose title holds `title` (a tab behind another is not drawn). */
    async front(title) {
      const tab = window.locator('.tab', { has: window.locator('.tab-title', { hasText: title }) });
      await tab.first().click();
      await expect(tab.first()).toHaveClass(/active/);
    },
    /** The pane, closed: an internal page then has the window's whole width. */
    async closePane() {
      const open = () =>
        window.evaluate(() => !document.getElementById('sidebar').classList.contains('collapsed'));
      if (await open()) await window.locator('#wallet-toggle-btn').click();
      await expect.poll(open).toBe(false);
      // The pane slides shut: the page beside it has its width once that ends.
      await window.waitForFunction(() => {
        const side = document.getElementById('sidebar');
        return side.getAnimations({ subtree: true }).every((a) => a.playState !== 'running');
      });
      const width = () => window.evaluate(() => document.querySelector('webview').clientWidth);
      let last = -1;
      await expect
        .poll(async () => {
          const now = await width();
          const settled = now === last;
          last = now;
          return settled;
        })
        .toBe(true);
    },
    /**
     * Opens an internal page (`freedom://dapps`, `freedom://dapps/<key>`,
     * `freedom://dapps/log`, `freedom://files`) in the fronted tab and answers
     * its Playwright page. One tab at a time shows each of the two documents.
     */
    async internal(url) {
      const file = url.startsWith('freedom://files') ? '/pages/files.html' : '/pages/dapps.html';
      await navigate(window, url);
      return pageFor(app, file);
    },
    /**
     * A state of an internal page: the page whole. In its tab it is the
     * window less the toolbar (1,200 × 712) and scrolls when it holds more;
     * the picture is then put together from one screenshot per screenful,
     * without the scrollbar (capture.js).
     */
    /** Writes a file of text beside a surface's states (what a control writes outside the app). */
    text: (surface, name, content) => gallery.text(surface, name, content),
    capturePage: (page, def) =>
      gallery.capture({ root: 'body', keep: [], park: [2, 2], ...def, page }),
    /**
     * Clicks what raises a confirm of the system (`window.confirm`), answers
     * Cancel and returns the question: such a box has no DOM and is in no
     * screenshot, so the gallery keeps its words (unreached.js) and checks them.
     */
    async confirmWords(page, click) {
      const asked = page.waitForEvent('dialog');
      // The click does not return until the box is answered.
      const clicking = click();
      const dialog = await asked;
      const words = dialog.message();
      await dialog.dismiss();
      await clicking;
      return words;
    },
    /**
     * Makes the window's page another size (the gallery's own is WINDOW). The
     * size is the page's, set over the window's own: a display shorter than
     * the size asked for cannot hold it back.
     */
    async resize(size = WINDOW) {
      await window.setViewportSize(size);
      try {
        await window.waitForFunction(
          (s) => window.innerHeight === s.height && window.innerWidth === s.width,
          size,
          { timeout: 10_000 }
        );
      } catch {
        const got = await window.evaluate(() => `${window.innerWidth}×${window.innerHeight}`);
        throw new Error(`the window did not become ${size.width}×${size.height}: it is ${got}`);
      }
    },
    /** The banner's one action: for a dApp with a notice waiting, the notice. */
    async review() {
      await window.locator('#dapps-banner-go').click();
      await steps.prompt();
    },
    /** The dApp label in the address bar: it brings back what waits on the tab (a prompt, a notice). */
    async label() {
      await window.locator('#dapp-indicator').click();
      await steps.prompt();
    },
    /** Back on the sheet's header: the sheet goes, what it asked keeps waiting. */
    async back() {
      await window.locator('#dapp-sheet-back').click();
      await expect(sheet).toBeHidden();
    },
    /**
     * A sheet, captured on the gallery's window; and, when its content is
     * taller than the window shows, once more as `<state>-whole` on a window
     * made tall enough to show all of it.
     */
    async captureSheet(def) {
      await steps.capture({ ...def, underSheet: true });
      const over = await window.evaluate(() => {
        const box = document.querySelector('#sidebar-dapp-sheet .subscreen-content');
        return box ? box.scrollHeight - box.clientHeight : 0;
      });
      if (over <= 0) return;
      const tall = {
        width: WINDOW.width,
        height: Math.ceil((WINDOW.height + over + 24) / 100) * 100,
      };
      await steps.resize(tall);
      await steps.capture({
        ...def,
        underSheet: true,
        state: `${def.state}-whole`,
        title: `${def.title} (the whole sheet, on a window ${tall.height.toLocaleString('en-US')} px tall)`,
        variantOf: def.state,
        viewport: tall,
      });
      await steps.resize(WINDOW);
    },
  };
  return steps;
}

const test = base.extend({
  builds: [
    async ({}, use) => {
      await use(new cast.Builds());
    },
    { scope: 'worker' },
  ],
  devServer: [
    async ({ builds }, use) => {
      const server = await cast.startDevServer(builds);
      await use(server);
      await new Promise((r) => server.close(r));
    },
    { scope: 'worker', auto: true },
  ],

  /**
   * Freedom, launched, with the steps bound to it. `g.relaunch()` quits it
   * and starts it again on the same profile (the clock goes on from where it
   * was, plus `seconds`), answering the new steps.
   */
  g: async ({ userDataDir, launchEnv, builds }, use, testInfo) => {
    builds.current = {};
    const counter = { n: 0 };
    // Where the test stands among its file's tests: the states keep their
    // order whatever lines are added above, and whichever tests a run leaves out.
    const ordinal = fs
      .readFileSync(testInfo.file, 'utf8')
      .split('\n')
      .slice(0, testInfo.line)
      .filter((line) => /^\s*test\(/.test(line)).length;
    const orderBase = `${path.basename(testInfo.file, '.gallery.js')}:${String(ordinal).padStart(2, '0')}`;
    let app = null;
    const start = async (clock, env) => {
      app = await launch(userDataDir, { ...(launchEnv || {}), ...(env || {}) }, clock);
      const steps = await bind(app, { builds, counter, orderBase });
      steps.relaunch = async ({ seconds = 60, env: nextEnv } = {}) => {
        const at = (await steps.now()) + seconds * 1000;
        await closeApp(app, {});
        app = null;
        return start(at, nextEnv);
      };
      return steps;
    };
    await use(await start(EPOCH));
    if (app) await closeApp(app, {});
  },
});

module.exports = { test, expect, EPOCH, cast, idsOf };
