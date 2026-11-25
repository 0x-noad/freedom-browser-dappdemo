/**
 * Prompts rendered in the Dapps pane (SPEC.md §6.5, §6.7, §10.2). Main owns
 * the decision; the chrome renderer only draws the sheet and reports the
 * answer. One sheet per browser window; a sheet is bound to its tab and is
 * dismissed with `4001 navigated` when the document goes away; the call
 * waits up to 300 s including prompt time.
 *
 * Wire:
 *   main → chrome   'dapps:prompt'            { token, kind, tabWebContentsId, model }
 *   chrome → main   'dapps:prompt-answer'     { token, answer }      (invoke)
 *   main → chrome   'dapps:prompt-withdrawn'  { token, reason }
 */

const crypto = require('crypto');
const { E } = require('./errors');

const PROMPT_TIMEOUT_MS = 300000;

class PromptBroker {
  constructor() {
    this.pending = new Map(); // token → { hostId, guestId, resolve, reject, timer, kind }
    this.byHost = new Map(); // host webContents id → token
    this.watched = new WeakSet();
  }

  isBusy(host) {
    return this.byHost.has(host.id);
  }

  /**
   * @param {Electron.WebContents} guest the requesting page's webContents
   * @param {string} kind 'consent' | 'update' | 'key-change' | 'per-call'
   * @param {object} model what the sheet shows
   * @returns {Promise<object>} the chrome's answer
   */
  request(guest, kind, model, { timeoutMs = PROMPT_TIMEOUT_MS } = {}) {
    // A webview guest's prompt renders in its host window; a prompt for a
    // surface action (the pane's own controls, SPEC.md §6.11) comes from the
    // window itself and is bound to no tab.
    const fromWindow = !guest.hostWebContents && guest.getType?.() === 'window';
    const host = fromWindow ? guest : guest.hostWebContents;
    if (!host || host.isDestroyed()) return Promise.reject(E.userRejected('navigated'));
    if (this.byHost.has(host.id)) return Promise.reject(E.userRejected('sheet_busy'));
    const token = crypto.randomBytes(18).toString('base64url');
    return new Promise((resolve, reject) => {
      const entry = {
        token,
        hostId: host.id,
        guestId: guest.id,
        resolve,
        reject,
        kind,
        guest,
        host,
      };
      entry.timer = setTimeout(
        () => this.settle(token, null, E.internal('timeout', 'The prompt timed out')),
        timeoutMs
      );
      entry.timer.unref?.();
      this.pending.set(token, entry);
      this.byHost.set(host.id, token);
      this.watch(guest);
      try {
        host.send('dapps:prompt', {
          token,
          kind,
          tabWebContentsId: fromWindow ? null : guest.id,
          model,
        });
      } catch {
        this.settle(token, null, E.internal('io_error', 'Could not reach the browser window'));
      }
    });
  }

  watch(guest) {
    if (this.watched.has(guest)) return;
    this.watched.add(guest);
    const gone = (reason) => () => this.cancelForGuest(guest.id, reason);
    guest.on('did-navigate', gone('navigated'));
    guest.on('destroyed', gone('navigated'));
    guest.on('render-process-gone', gone('navigated'));
  }

  settle(token, answer, error) {
    const entry = this.pending.get(token);
    if (!entry) return false;
    clearTimeout(entry.timer);
    this.pending.delete(token);
    if (this.byHost.get(entry.hostId) === token) this.byHost.delete(entry.hostId);
    if (error) {
      this.withdraw(entry, error.data?.reason || 'error');
      entry.reject(error);
    } else {
      entry.resolve(answer);
    }
    return true;
  }

  withdraw(entry, reason) {
    try {
      if (!entry.host.isDestroyed())
        entry.host.send('dapps:prompt-withdrawn', { token: entry.token, reason });
    } catch {
      /* window gone */
    }
  }

  /** The chrome's answer for a token; only the window that drew the sheet may answer it. */
  answer(token, answer, fromHostId) {
    const entry = this.pending.get(token);
    if (!entry) return false;
    if (fromHostId !== undefined && fromHostId !== entry.hostId) return false;
    return this.settle(token, answer, null);
  }

  cancelForGuest(guestId, reason) {
    for (const [token, entry] of this.pending) {
      if (entry.guestId === guestId) this.settle(token, null, E.userRejected(reason));
    }
  }

  cancelForHost(hostId, reason) {
    for (const [token, entry] of this.pending) {
      if (entry.hostId === hostId) this.settle(token, null, E.userRejected(reason));
    }
  }

  /** The pending prompt for a window, for a reopened pane (recall from the indicator). */
  pendingForHost(hostId) {
    const token = this.byHost.get(hostId);
    return token ? this.pending.get(token) : null;
  }

  /**
   * Settles every pending prompt of `kind` with `answer`: an unlock that came
   * from elsewhere (§6.11). The chrome did not answer, so it is told.
   */
  settleKind(kind, answer) {
    let n = 0;
    for (const [token, entry] of [...this.pending]) {
      if (entry.kind !== kind) continue;
      if (!this.settle(token, answer, null)) continue;
      n++;
      this.withdraw(entry, 'settled');
    }
    return n;
  }

  /** Resolves once the window's sheet slot is free, or false after `ms` (an unlock prompt waits behind a sheet, §6.7). */
  waitUntilFree(hostId, ms) {
    const deadline = Date.now() + ms;
    return new Promise((resolve) => {
      const tick = () => {
        if (!this.byHost.has(hostId)) return resolve(true);
        if (Date.now() >= deadline) return resolve(false);
        const t = setTimeout(tick, 200);
        t.unref?.();
      };
      tick();
    });
  }
}

module.exports = { PromptBroker, PROMPT_TIMEOUT_MS };
