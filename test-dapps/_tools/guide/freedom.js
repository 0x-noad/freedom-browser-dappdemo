// Starts the fork for the manual guide and reaches into its main process for
// the few states a person cannot bring about by hand in reasonable time: a
// locked vault, a small allowance, a tab in Freedom Agent's hands. The reach
// is Node's own inspector on a random local port; the app carries nothing
// for it.

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const REPO = path.resolve(__dirname, '..', '..', '..');

class Inspector {
  static async connect(wsUrl) {
    const ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', () => reject(new Error('inspector refused')), { once: true });
    });
    return new Inspector(ws);
  }

  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.waiting = new Map();
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data);
      const w = this.waiting.get(m.id);
      if (!w) return;
      this.waiting.delete(m.id);
      w(m);
    });
  }

  /** Runs `fn(req, arg)` in the main process; `req` requires a repo path or a module name. */
  async run(fn, arg) {
    const id = ++this.id;
    const expression = `(async () => {
      const main = process.mainModule.require;
      const root = ${JSON.stringify(REPO)};
      const req = (p) => main(p.startsWith('src/') ? main('path').join(root, p) : p);
      return (${fn})(req, ${JSON.stringify(arg ?? null)});
    })()`;
    const answer = new Promise((resolve) => this.waiting.set(id, resolve));
    this.ws.send(
      JSON.stringify({
        id,
        method: 'Runtime.evaluate',
        params: { expression, awaitPromise: true, returnByValue: true },
      })
    );
    const m = await answer;
    if (m.error) throw new Error(m.error.message);
    const { result, exceptionDetails } = m.result;
    if (exceptionDetails)
      throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  }
}

class Freedom {
  constructor({ profileDir, env, logFile, debugPort = null, beforeStart = () => {} }) {
    Object.assign(this, { profileDir, env, logFile, debugPort, beforeStart });
    Object.assign(this, { child: null, inspector: null });
    this.onExit = () => {};
  }

  get running() {
    return Boolean(this.child);
  }

  async start(url) {
    this.beforeStart();
    // `require('electron')` is the binary's path outside Electron; the guide
    // itself may be running inside Electron's Node, so read it from the package.
    const electronDir = path.join(REPO, 'node_modules', 'electron');
    const bin = path.join(
      electronDir,
      'dist',
      fs.readFileSync(path.join(electronDir, 'path.txt'), 'utf8').trim()
    );
    const env = { ...process.env, ...this.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const log = fs.openSync(this.logFile, 'a');
    const child = spawn(
      bin,
      [
        '--inspect=127.0.0.1:0',
        ...(this.debugPort ? [`--remote-debugging-port=${this.debugPort}`] : []),
        '.',
        '--profile-dir',
        this.profileDir,
        ...(url ? [url] : []),
      ],
      { cwd: REPO, env, stdio: ['ignore', log, 'pipe'] }
    );
    this.child = child;
    let stderr = '';
    const wsUrl = new Promise((resolve, reject) => {
      child.stderr.on('data', (d) => {
        fs.writeSync(log, d);
        if (stderr === null) return;
        stderr += d;
        const m = stderr.match(/Debugger listening on (ws:\/\/\S+)/);
        if (m) {
          stderr = null;
          resolve(m[1]);
        }
      });
      child.once('exit', () => reject(new Error(`Freedom exited; see ${this.logFile}`)));
      child.once('error', reject);
    });
    child.once('exit', (code) => {
      this.child = null;
      this.inspector = null;
      fs.closeSync(log);
      this.onExit(code);
    });
    this.inspector = await Inspector.connect(await wsUrl);
  }

  async run(fn, arg) {
    if (!this.inspector) throw new Error('Freedom is not running');
    return this.inspector.run(fn, arg);
  }

  async quit() {
    const { child } = this;
    if (!child) return;
    const gone = new Promise((r) => child.once('exit', r));
    await this.run((req) => {
      const { app } = req('electron');
      setTimeout(() => app.quit(), 200);
      return true;
    }).catch(() => {});
    // Node does not exit while a debugger is attached.
    this.inspector?.ws.close();
    const timer = setTimeout(() => child.kill('SIGTERM'), 20_000);
    await gone;
    clearTimeout(timer);
  }

  /**
   * Opens `url` in a new tab. The fresh target name is what makes it one for
   * freedom:// pages: without it Freedom fronts the tab that page already has.
   */
  openTab(url) {
    const target = `guide-${Date.now()}`;
    return this.run(
      (req, { u, name }) => {
        const { BrowserWindow } = req('electron');
        const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
        if (!win) throw new Error('no window');
        win.webContents.send('tab:new-with-url', u, name, {});
        return true;
      },
      { u: url, name: target }
    );
  }

  lock() {
    return this.run((req) => {
      req('src/main/identity').lockVault();
      return true;
    });
  }

  setAllowance(key, bytes) {
    return this.run(
      (req, a) => {
        req('src/main/dapps/grants-store.js').setAllowance(a.key, a.bytes);
        return true;
      },
      { key, bytes }
    );
  }

  /** What Freedom Agent taking or releasing a tab does in the main process. */
  custody(prefix, held) {
    return this.run(
      (req, a) => {
        const { webContents } = req('electron');
        const { setAgentPageCustody } = req('src/main/wallet/agent-tab-custody.js');
        const pages = webContents
          .getAllWebContents()
          .filter((w) => w.getURL().startsWith(a.prefix));
        pages.forEach((w) => setAgentPageCustody(w, a.held));
        return pages.length;
      },
      { prefix, held }
    );
  }

  resetBudgets() {
    return this.run((req) => {
      req('src/main/dapps/core.js')._internals.resetBudgets();
      return true;
    });
  }

  // -- one dApp, from its own tab ---------------------------------------------
  // What the Surfaces dApp asks for (test-dapps/surfaces/): everything acts on
  // the dApp `key`, whose tabs are the pages under `prefix`.

  /** What is true of the dApp now, for the page's own line of state. */
  dappFacts(prefix, key) {
    return this.run(
      (req, a) => {
        const { webContents } = req('electron');
        const store = req('src/main/dapps/dapps-store.js');
        const grants = req('src/main/dapps/grants-store.js');
        const { isAgentPage } = req('src/main/wallet/agent-tab-custody.js');
        const guests = webContents
          .getAllWebContents()
          .filter((w) => w.getType() === 'webview' && w.getURL().startsWith(a.prefix));
        const rec = store.get(a.key);
        const grant = grants.getGrant(a.key);
        const added = Boolean(rec) && grants.isAdded(a.key);
        return {
          tabs: guests.length,
          added,
          version: rec?.manifest?.version || null,
          signed: Boolean(rec?.publicKey),
          pending: rec?.pending?.kind || null,
          paused: added && grant.enabled === false,
          held: grant.capabilities.map((c) => c.id),
          allowance: added ? grants.getAllowance(a.key) : null,
          agentHolds: guests.some((w) => isAgentPage(w)),
          providerDown: Boolean(globalThis.__guideProviderDown),
          identity: req('src/main/dapps/identity-keys.js').getState(),
        };
      },
      { prefix, key }
    );
  }

  /**
   * Puts the dApp back where every button of the page starts from: no hold of
   * the Agent's on its tabs, call budgets empty, the provider stand-in off,
   * nothing kept of the manifest last fetched; and then, as `want` says,
   *   'added'      a record of its own manifest, every permission held and on,
   *                no Auto-approve, not paused, the default allowance. A
   *                record another manifest left (an update approved, another
   *                key, a notice unanswered) is removed and made again, by
   *                what Add on the sheet runs (applyAdd), without the sheet.
   *   'not-added'  no record.
   *   'keep'       'added' if it has a record, else 'not-added'.
   * The launcher serves the dApp's own manifest before this is called.
   */
  readyDapp(prefix, key, want = 'keep') {
    return this.run(
      async (req, a) => {
        const { webContents, BrowserWindow } = req('electron');
        const core = req('src/main/dapps/core.js');
        const I = core._internals;
        const store = req('src/main/dapps/dapps-store.js');
        const grants = req('src/main/dapps/grants-store.js');
        const shipped = req('src/main/dapps/shipped-providers.js');
        const { setAgentPageCustody } = req('src/main/wallet/agent-tab-custody.js');
        const guests = webContents
          .getAllWebContents()
          .filter((w) => w.getType() === 'webview' && w.getURL().startsWith(a.prefix));
        const did = [];
        const nudge = () => {
          for (const win of BrowserWindow.getAllWindows())
            if (!win.isDestroyed()) win.webContents.send('dapps:changed', { key: a.key });
        };
        guests.forEach((w) => setAgentPageCustody(w, false));
        I.resetBudgets();
        if (globalThis.__guideProviderDown) {
          globalThis.__guideProviderDown();
          did.push('provider stand-in off');
        }
        const guest = guests[0];
        const desc =
          guest && I.describeSender({ sender: guest, senderFrame: guest.mainFrame })?.desc;
        const ours = desc && desc.key === a.key;
        // Reads the manifest now served: a check already on its way may have
        // read the one before, and a forced check would only join it.
        const readAnew = async () => {
          await I.checkSite(desc, guest.session).catch(() => {});
          I.siteCache.delete(a.key);
          return I.checkSite(desc, guest.session, { force: true });
        };
        let rec = store.get(a.key);
        const want = a.want === 'keep' ? (rec ? 'added' : 'not-added') : a.want;
        if (want === 'not-added') {
          if (rec || grants.isAdded(a.key)) {
            core.removeDapp(a.key, { removeShared: true });
            did.push('removed');
          }
          if (ours) await readAnew();
          else I.siteCache.delete(a.key);
          nudge();
          return { added: false, did };
        }
        if (!req('src/main/dapps/identity-keys.js').getState().exists)
          throw new Error('there is no identity: create one, or bring the first one back');
        if (!guest) throw new Error('open the dApp in a tab first');
        if (!ours) throw new Error('its tab is not a dApp: is the development realm on?');
        if (rec) {
          // Against its own manifest again: an update, a missing or an invalid
          // manifest waiting goes; whatever still waits is of another build.
          await readAnew();
          rec = store.get(a.key);
          if (rec?.pending) {
            core.removeDapp(a.key, { removeShared: true });
            did.push(`removed (${rec.pending.kind} was waiting)`);
            rec = null;
          }
        }
        if (!rec) await readAnew();
        const gov = I.governingManifest(a.key);
        if (!gov.manifest) throw new Error(`its manifest does not govern (${gov.reason})`);
        const held = new Map(grants.getGrant(a.key).capabilities.map((c) => [c.id, c]));
        const missing = gov.capabilityIds.filter((id) => !held.has(id));
        if (!rec || missing.length) {
          I.applyAdd(
            desc,
            gov,
            missing.map((id) => ({ id }))
          );
          did.push(rec ? `granted ${missing.join(', ')}` : 'added without the sheet');
        }
        for (const c of held.values()) {
          if (c.alwaysAllow) {
            grants.setAlwaysAllow(a.key, c.id, false);
            shipped.projectAlwaysAllow(a.key, c.id, false);
            did.push(`Auto-approve off for ${c.id}`);
          }
          if (!c.enabled) {
            grants.setCapabilityEnabled(a.key, c.id, true);
            did.push(`${c.id} switched on`);
          }
        }
        if (store.get(a.key)?.agentAuto) {
          store.upsert(a.key, { agentAuto: null });
          did.push('Auto-approve off for the Agent’s file writes');
        }
        if (grants.getGrant(a.key).enabled === false) {
          grants.setEnabled(a.key, true);
          did.push('resumed');
        }
        if (grants.getAllowance(a.key) !== a.allowance) {
          grants.setAllowance(a.key, a.allowance);
          did.push('allowance back to 1 GB');
        }
        nudge();
        return { added: true, did };
      },
      { prefix, key, want, allowance: 1024 * 1024 * 1024 }
    );
  }

  /**
   * After the launcher has begun to serve another manifest of the dApp: a
   * check already on its way, which may have read the one before, is waited
   * out. For a site that is not added, Freedom keeps the last manifest five
   * seconds (SPEC.md §4.7), so that copy is dropped and read anew, in place
   * of waiting it out. An added dApp is checked by the reload that follows.
   */
  manifestChanged(prefix, key) {
    return this.run(
      async (req, a) => {
        const { webContents } = req('electron');
        const I = req('src/main/dapps/core.js')._internals;
        const guest = webContents
          .getAllWebContents()
          .find((w) => w.getType() === 'webview' && w.getURL().startsWith(a.prefix));
        const desc =
          guest && I.describeSender({ sender: guest, senderFrame: guest.mainFrame })?.desc;
        if (!desc || desc.key !== a.key) {
          I.siteCache.delete(a.key);
          return false;
        }
        await I.checkSite(desc, guest.session).catch(() => {});
        if (req('src/main/dapps/dapps-store.js').get(a.key)) return true;
        I.siteCache.delete(a.key);
        await I.checkSite(desc, guest.session, { force: true });
        return true;
      },
      { prefix, key }
    );
  }

  /** Tells every window that something of the dApp changed, as core.js does after its own changes. */
  nudge(key) {
    return this.run((req, k) => {
      const { BrowserWindow } = req('electron');
      for (const win of BrowserWindow.getAllWindows())
        if (!win.isDestroyed()) win.webContents.send('dapps:changed', { key: k });
      return true;
    }, key);
  }

  /** Pause or Resume, as the banner's button asks it of main. */
  setPaused(prefix, key, paused) {
    return this.run(
      async (req, a) => {
        const { webContents } = req('electron');
        const guest = webContents
          .getAllWebContents()
          .find((w) => w.getType() === 'webview' && w.getURL().startsWith(a.prefix));
        const host = guest?.hostWebContents;
        if (!host) throw new Error('open the dApp in a tab first');
        const grant = await host.executeJavaScript(
          `window.dapps.setEnabled(${JSON.stringify(a.key)}, ${JSON.stringify(!a.paused)})`
        );
        if (grant?.refused) throw new Error(`refused: ${grant.refused}`);
        return grant?.enabled === false ? 'paused' : 'resumed';
      },
      { prefix, key, paused }
    );
  }

  /**
   * The Remove dApp sheet, drawn in the pane of the dApp's own tab and bound
   * to it, as the details page asks for it. Resolves with the answer.
   */
  removeSheet(prefix, key) {
    return this.run(
      async (req, a) => {
        const { webContents } = req('electron');
        const guest = webContents
          .getAllWebContents()
          .find((w) => w.getType() === 'webview' && w.getURL().startsWith(a.prefix));
        if (!guest) throw new Error('open the dApp in a tab first');
        const out = await req('src/main/dapps/core.js')._internals.requestRemove(guest, a.key);
        if (out.refused) throw new Error(`refused: ${out.refused}`);
        return out.removed ? 'removed' : 'cancelled';
      },
      { prefix, key }
    );
  }

  /**
   * Presses a control of the window the dApp's tab is in, once it is there
   * and `ready` (a test of the element) holds: the **dApp** label, which
   * opens the notice that waits, and Back on a sheet.
   */
  pressInWindow(prefix, selector, ready = 'true', waitMs = 6000) {
    return this.run(
      async (req, a) => {
        const { webContents } = req('electron');
        const guest = webContents
          .getAllWebContents()
          .find((w) => w.getType() === 'webview' && w.getURL().startsWith(a.prefix));
        const host = guest?.hostWebContents;
        if (!host) throw new Error('open the dApp in a tab first');
        const pressed = await host.executeJavaScript(`(async () => {
          const until = Date.now() + ${Number(a.waitMs)};
          for (;;) {
            const el = document.querySelector(${JSON.stringify(a.selector)});
            if (el && !el.disabled && el.getClientRects().length && (${a.ready})) {
              el.click();
              return true;
            }
            if (Date.now() > until) return false;
            await new Promise((r) => setTimeout(r, 150));
          }
        })()`);
        if (!pressed) throw new Error('the pane did not get there');
        return true;
      },
      { prefix, selector, ready, waitMs }
    );
  }

  /**
   * A stand-in for a provider that is not running: main is told Radicle is
   * disabled for the profile, which is what the dApps core reads (§12.4).
   * Nothing a person can set does that without taking the sidebar away.
   * Only the core's reading changes; the node itself is left alone.
   */
  providerDown(key, on) {
    return this.run(
      (req, a) => {
        const { BrowserWindow } = req('electron');
        const node = req('src/main/radicle-manager.js');
        if (a.on && !globalThis.__guideProviderDown) {
          const was = node.isDisabledForProfile;
          node.isDisabledForProfile = () => true;
          globalThis.__guideProviderDown = () => {
            node.isDisabledForProfile = was;
            globalThis.__guideProviderDown = null;
          };
        } else if (!a.on && globalThis.__guideProviderDown) globalThis.__guideProviderDown();
        for (const win of BrowserWindow.getAllWindows())
          if (!win.isDestroyed()) win.webContents.send('dapps:changed', { key: a.key });
        return Boolean(globalThis.__guideProviderDown);
      },
      { key, on }
    );
  }

  connectModel(baseUrl) {
    return this.run(async (req, u) => {
      const { BrowserWindow } = req('electron');
      const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
      const r = await win.webContents.executeJavaScript(
        `window.electronAPI.configureOllamaAgentProvider(undefined, ${JSON.stringify(u)})`
      );
      if (!r?.ok) throw new Error(r?.error?.message || 'the model was not accepted');
      return true;
    }, baseUrl);
  }
}

module.exports = { Freedom, Inspector, REPO };
