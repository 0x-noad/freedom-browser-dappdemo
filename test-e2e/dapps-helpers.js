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
/**
 * Stands in for the user's two nodes in the main process, for
 * freedom://files: every answer a node would give comes from here, and no
 * node is asked for anything.
 *
 * `swarm` is the Swarm node: null for one that is not running, else
 * `{ pins, unpinFails }`. A pin is a publish the host made, `{ ref, name,
 * type ('file' | 'directory'), origin, size, text, contentType }`, which is
 * written to the profile's own publish history once; or one put on the node
 * outside the host, `{ ref, outside: true, files, text }`, where `files` is
 * what its manifest lists (none: it reads as no manifest).
 *
 * `radicle` is the Radicle node: null for one that is not running, else
 * `{ repos: [{ rid, name }], unseedFails }`.
 *
 * Called again, it replaces what the nodes hold. What was asked of them is
 * kept in main as `globalThis.__nodes`: `listings`, `unpinned`, `downloads`
 * and `unseeded`.
 */
async function standInNodes(electronApp, { swarm = null, radicle = null } = {}) {
  await electronApp.evaluate(
    (_electron, now) => {
      const req = process.mainModule.require;
      const at = (rel) => req('path').join(process.cwd(), rel);
      const nodes = (globalThis.__nodes ||= {
        listings: { swarm: 0, radicle: 0 },
        unpinned: [],
        downloads: [],
        unseeded: [],
        wired: false,
      });
      nodes.swarm = now.swarm;
      nodes.radicle = now.radicle;
      const history = req(at('src/main/swarm/publish-history.js'));
      const recorded = new Set(history.getEntries().map((e) => e.reference));
      for (const pin of now.swarm?.pins || []) {
        if (pin.outside || recorded.has(pin.ref)) continue;
        history.addEntry({
          type: pin.type || 'file',
          name: pin.name,
          status: 'completed',
          reference: pin.ref,
          origin: pin.origin || 'freedom://publish',
          bytesSize:
            pin.size ?? (typeof pin.text === 'string' ? Buffer.byteLength(pin.text) : null),
        });
      }
      if (nodes.wired) return;
      nodes.wired = true;
      const down = (which) => {
        throw new Error(`the stood-in ${which} node is not running`);
      };
      const pins = () => (nodes.swarm ? nodes.swarm.pins : down('Swarm'));
      const pinOf = (ref) => pins().find((p) => p.ref === String(ref));
      const bee = req(at('src/main/swarm/swarm-service.js')).getBee();
      bee.pin.getAll = async () => {
        nodes.listings.swarm++;
        return pins().map((p) => ({ toHex: () => p.ref }));
      };
      bee.pin.remove = async (ref) => {
        const held = pins();
        nodes.unpinned.push(String(ref));
        if (nodes.swarm.unpinFails) throw new Error('the stood-in Swarm node keeps its pins');
        nodes.swarm.pins = held.filter((p) => p.ref !== String(ref));
      };
      // The one file an entry is, streamed as the node streams it.
      bee.file.downloadReadable = async (ref) => {
        const pin = pinOf(String(ref).slice(0, 64));
        nodes.downloads.push(String(ref));
        if (!pin || typeof pin.text !== 'string')
          throw new Error('the stood-in Swarm node has no such file');
        return {
          name: pin.name || pin.files?.[0] || '',
          contentType: pin.contentType || 'text/plain',
          data: new ReadableStream({
            start(controller) {
              controller.enqueue(new Uint8Array(Buffer.from(pin.text)));
              controller.close();
            },
          }),
        };
      };
      // A pin's root, as the host walks it: one node for each file, already
      // read (the stood-in node has no chunk to give for it).
      const STOOD_IN = new Uint8Array(32);
      const realData = bee.data.download.bind(bee.data);
      bee.data.download = async (reference, ...rest) =>
        reference === STOOD_IN ? { toUint8Array: () => new Uint8Array() } : realData(reference, ...rest);
      req(at('node_modules/@ethersphere/bee-js')).MantarayNode.unmarshal = async (_bee, ref) => {
        const pin = pinOf(ref);
        if (!pin?.files) throw new Error('not a manifest');
        const forks = new Map(
          pin.files.map((file, i) => [
            i,
            {
              prefix: null,
              node: {
                selfAddress: STOOD_IN,
                targetAddress: new Uint8Array(32).fill(1),
                forks: new Map(),
                hydrate() {},
                fullPathString: file,
              },
            },
          ])
        );
        return { core: { forks } };
      };
      const manager = req(at('src/main/radicle-manager.js'));
      const unseed = (rid) => {
        if (!nodes.radicle || nodes.radicle.unseedFails) return false;
        nodes.radicle.repos = nodes.radicle.repos.filter((r) => r.rid !== rid);
        return true;
      };
      manager.isDisabledForProfile = () => false;
      manager.getCurrentStatus = () => ({
        status: nodes.radicle ? manager.STATUS.RUNNING : manager.STATUS.STOPPED,
      });
      // A repository no dapp's record names is unseeded by the node itself.
      manager.unseedRepository = async (rid) => {
        nodes.unseeded.push(['node', rid]);
        return { success: unseed(rid) };
      };
      req(at('src/main/radicle-embedded.js')).listSeededRepos = async () => {
        nodes.listings.radicle++;
        return nodes.radicle ? nodes.radicle.repos : down('Radicle');
      };
      // One a dapp seeded, through that dapp's connection, as Unseed on its details page.
      req(at('src/main/radicle/radicle-provider-ipc.js')).executeRadicleMethod = async (
        method,
        params,
        origin,
        opts
      ) => {
        nodes.unseeded.push([method, params.rid, origin, Boolean(opts && opts.userDriven)]);
        if (!unseed(params.rid)) throw new Error('Radicle node is not running');
        return { rid: params.rid, seeded: false };
      };
    },
    { swarm, radicle }
  );
}

/** What the stood-in nodes were asked (`standInNodes`): `{ listings, unpinned, downloads, unseeded }`. */
function nodesAsked(electronApp) {
  return electronApp.evaluate(() => {
    const { listings, unpinned, downloads, unseeded } = globalThis.__nodes;
    return { listings, unpinned, downloads, unseeded };
  });
}

/** freedom://files asks the nodes again when it is looked at again: this says so to the page. */
async function lookAgain(page) {
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
}

/**
 * Opens folders of freedom://files, which open closed: those named by
 * `ids` (`shared`, `swarm`, `radicle`, `dapp:<key>`, `held:<key>`), in that
 * order, or every one, a dApp's previous-build folder too.
 */
async function openFolders(page, ids = null) {
  const closed = (id) =>
    page.locator(
      `[data-test="files-folder"][data-open="false"]${id ? `[data-folder="${id}"]` : ''}`
    );
  if (ids) {
    for (const id of ids) {
      await expect(page.locator(`[data-test="files-folder"][data-folder="${id}"]`)).toHaveCount(1);
      if (await closed(id).count())
        await closed(id).locator('[data-test="files-folder-twist"]').click();
      await expect(closed(id)).toHaveCount(0);
    }
    return;
  }
  await expect(page.locator('[data-test="files-folder"]').first()).toBeVisible();
  // Opening a dApp's folder can show its previous-build folder, closed.
  while (await closed().count()) {
    const id = await closed().first().getAttribute('data-folder');
    await closed(id).locator('[data-test="files-folder-twist"]').click();
    await expect(closed(id)).toHaveCount(0);
  }
}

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
  standInNodes,
  nodesAsked,
  lookAgain,
  openFolders,
  READ_ROWS,
};
