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
