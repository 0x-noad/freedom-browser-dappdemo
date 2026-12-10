/**
 * The `window.dapp` host core (SPEC.md §3–§7, §10): one IPC channel,
 * `dapp:request`, answered in the main process, which derives the dapp key
 * from the sender frame (N1), re-checks every grant (N2), fetches and records
 * manifests (§4), raises update notices (§5), runs the consent flow through
 * the Dapps pane (§6), dispatches by method prefix (§7.3) and pushes events
 * back to pages. The chrome and the internal pages talk to it over `dapps:*`.
 *
 * Wire from the webview preload (both literal strings there):
 *   sync   'dapp:inject-info'   → { inject, web3 }            should window.dapp exist here?
 *   invoke 'dapp:request'       { method, params } → { result } | { error }
 *   main → guest 'dapp:event'   { event, data }
 */

const { app, ipcMain, webContents, BrowserWindow, dialog, clipboard } = require('electron');
const fs = require('fs');
const path = require('path');
const log = require('electron-log');
const { describeDappOrigin, isDevKey } = require('./dapp-key');
const { opensAuthorUrl } = require('./author-urls');
const { setDeveloperRealm } = require('../../shared/origin-utils');
const dappsStore = require('./dapps-store');
const grants = require('./grants-store');
const activity = require('./activity-log');
const registry = require('./capability-registry');
const { fetchManifest, readCapped } = require('./manifest-fetcher');
const { validateScope } = require('./manifest-validator');
const { announceMainProcessFetch } = require('./main-fetches');
const { filesService, LIMITS, matchesQuery } = require('./files-service');
const nodeEntries = require('./node-entries');
const { toValidFileName } = require('./file-names');
const { safeService, SAFE_LIMITS, quotaShape } = require('./safe-service');
const dappExport = require('./dapp-export');
const { plainCopies, PUBLISH_PAGE } = require('./plain-copies');
const { writeFileToClipboard } = require('./file-clipboard');
const { PromptBroker } = require('./prompt-broker');
const { RateLimiter } = require('./rate-limiter');
const { E, toWire, DappError } = require('./errors');
const shipped = require('./shipped-providers');
const identityKeys = require('./identity-keys');
const uiStore = require('./ui-store');
const { STATE_COLOURS, resolveState, resolveMark } = require('./dapp-state');
const { requiresFreedomLine } = require('./host-releases');

const SPEC_VERSION = registry.SPEC_VERSION;
const HOST = 'freedom';
const READ_TIMEOUT_MS = 60000;
const WRITE_TIMEOUT_MS = 300000;
const FETCH_MAX_BYTES = 50 * 1024 * 1024;
// A `web3:` target of dapp_fetch is served by the onchain handler, whose
// staged-document queue a page must not be able to grind (§7.14): a small
// per-key budget on top of the call budget.
const WEB3_FETCH_PER_MINUTE = 30;
// An added dapp on a name-hosted or dev origin is re-checked at most this
// often between navigations; every navigation checks (§4.7, §5.2).
const CHECK_TTL_MS = 30000;
const MAX_SUBSCRIPTIONS = 60;

let settingsStore = null;
let isPrivateWebContents = () => false;
let isAgentPage = () => false;
let custodyEpoch = () => 0;
// providers/files.md §8.8: the storage prompt is shown only when the page saw
// a user gesture in the last minute; the guest's input stream is tracked by
// external-protocol.js for the same reason.
const STORAGE_GESTURE_WINDOW_MS = 60000;
let lastUserGestureAt = (guest) => {
  try {
    return require('../external-protocol').lastUserGestureAt(guest);
  } catch {
    return null;
  }
};

// ---------------------------------------------------------------------------
// The identity vault (§6.11)
// ---------------------------------------------------------------------------

// Bumped each time the vault exists or opens: what a document's cached
// dismissals (§6.4 `no_identity`, §6.11 `locked`) last until.
let identityEpoch = 0;
let unlockEpoch = 0;

/** `dapp_getIdentityState` (§7.4): the vault's state for an added dapp, the fixed answer for a site without a record (§6.2). */
function identityStateFor(key) {
  if (!grants.isAdded(key)) return { exists: true, locked: false, sealed: false };
  return identityKeys.getState();
}

/** What a call needs of the vault: `unlocked` for a safe, `unsealed` for files. */
function vaultOpen(need) {
  const st = identityKeys.getState();
  return st.exists && (need === 'unsealed' ? !st.sealed : !st.locked);
}

/**
 * §6.11 mechanism: a gated call from the fronted tab shows the host's unlock
 * prompt in place of whatever prompt it would have had; from a background
 * tab the call waits for an unlock from any source, showing the prompt if
 * its tab is fronted meanwhile, for 300 s. A prompt raised while a sheet is
 * open waits behind the sheet (§6.7). Resolves once the vault is open as
 * `need` asks, to true when the call had to wait for it; throws `4100 locked`
 * on dismiss (cached for the document until the vault unlocks or the document
 * reloads), on timeout, or at once while a dismissal is cached.
 */
async function requireUnlock(guest, desc, need = 'unlocked') {
  if (vaultOpen(need)) return false;
  const s = docState(guest);
  if (s.unlockDeclinedEpoch === unlockEpoch) throw E.unauthorized('locked');
  const rec = dappsStore.get(desc.key);
  // A site being added has no record yet: its Add's unlock names it from the
  // manifest the sheet was drawn from.
  const seen = rec ? null : siteCache.get(desc.key)?.result;
  const model = {
    key: desc.key,
    realm: desc.realm,
    name: rec?.manifest?.name || rec?.name || seen?.manifest?.name || desc.key,
    icon: rec?.icon || seen?.icon || null,
    need,
    ...identityKeys.getState(),
  };
  const epoch = unlockEpoch;
  let answer = null;
  try {
    answer = await promptInTurn(guest, 'unlock', model, () => vaultOpen(need));
  } catch (err) {
    if (err instanceof DappError && err.data?.reason === 'navigated') throw err;
    if (err instanceof DappError && err.data?.reason === 'timeout') throw E.unauthorized('locked');
  }
  if (vaultOpen(need)) return true;
  if (answer?.outcome === 'unlocked') throw E.unauthorized('locked');
  s.unlockDeclinedEpoch = epoch;
  throw E.unauthorized('locked');
}

/** True while the vault exists and has not been unlocked once this session (§6.11). */
function vaultSealed() {
  const st = identityKeys.getState();
  return st.exists && st.sealed;
}

/**
 * §6.11 "Sealed: unlock first": until the first unlock of a session an added
 * dapp's every call beyond the public tier waits on the unlock prompt, a
 * silent reconnect included; a site without a record is untouched. Resolves
 * to true when the call waited: what the host noticed meanwhile (§5.2) has
 * taken effect by then, so the caller checks its other conditions again.
 */
async function requireSessionUnlock(guest, desc) {
  if (!grants.isAdded(desc.key)) return false;
  return requireUnlock(guest, desc, 'unsealed');
}

// §5.2: a build check made before the first unlock of a session is held:
// nothing is connected, so nothing can use the new build. The notice is
// raised, whatever it withdraws is withdrawn and its entry is logged at the
// first unlock, before any call of that dapp is answered.
const heldChecks = new Map();

function applyHeldChecks() {
  if (!vaultOpen('unsealed')) return;
  for (const [key, { desc, result }] of [...heldChecks]) {
    heldChecks.delete(key);
    const rec = dappsStore.get(key);
    if (rec) reconcile(desc, rec, result);
  }
}

/**
 * A prompt that waits behind whatever sheet the window shows (§6.7) rather
 * than failing `sheet_busy`. Resolves null when `settled` says the wait has
 * made it unnecessary.
 */
async function promptInTurn(guest, kind, model, settled = () => false) {
  const deadline = Date.now() + WRITE_TIMEOUT_MS;
  for (;;) {
    try {
      return await broker.request(guest, kind, model, {
        timeoutMs: Math.max(1000, deadline - Date.now()),
      });
    } catch (err) {
      if (!(err instanceof DappError) || err.data?.reason !== 'sheet_busy') throw err;
      const host = guest.hostWebContents || guest;
      if (!(await broker.waitUntilFree(host.id, deadline - Date.now())))
        throw E.internal('timeout', 'The prompt timed out');
      if (settled()) return null;
    }
  }
}

/**
 * §6.4: without an identity vault `dapp_requestCapabilities` opens the pane
 * on its create identity screen and waits as a sheet does (the onboarding
 * opens only when the user asks for it there); a dismissal is
 * `4100 no_identity`, cached for the document until an identity exists.
 */
async function requireIdentity(guest, desc) {
  if (identityKeys.getState().exists) return;
  const s = docState(guest);
  if (s.identityDeclinedEpoch === identityEpoch) throw E.unauthorized('no_identity');
  const cached = siteCache.get(desc.key)?.result;
  const model = {
    key: desc.key,
    realm: desc.realm,
    name: cached?.manifest?.name || desc.key,
    icon: cached?.icon || null,
  };
  let answer;
  try {
    answer = await broker.request(guest, 'create-identity', model);
  } catch (err) {
    if (err instanceof DappError && err.data?.reason === 'navigated') throw err;
    answer = null;
  }
  if (answer?.outcome === 'created' && identityKeys.getState().exists) return;
  s.identityDeclinedEpoch = identityEpoch;
  throw E.unauthorized('no_identity');
}

/**
 * §6.11: a surface action that grants or widens, from the pane or an
 * internal page, shows the unlock prompt when pressed. Resolves to null when
 * the action may proceed, else `{ reason }` (`locked` or `no_identity`).
 */
async function gateWidening(sender, label) {
  const st = identityKeys.getState();
  if (!st.exists) return { reason: 'no_identity' };
  if (!st.locked) return null;
  try {
    await promptInTurn(sender, 'unlock', { name: label, surface: true, ...st }, () =>
      vaultOpen('unlocked')
    );
  } catch {
    /* timed out, or the window went */
  }
  return vaultOpen('unlocked') ? null : { reason: 'locked' };
}

/** Where a `gateWidening` refusal leaves a handler: nothing changed, the surfaces re-read the truth. */
function refused(key, value, gate) {
  broadcastChanged(key);
  return typeof value === 'object' && value !== null ? { ...value, refused: gate.reason } : value;
}
const broker = new PromptBroker();
// Each provider document states its own figure (§7.12); the core keeps the same.
const callBudgets = {
  dapp: new RateLimiter({ maxCalls: 600 }),
  files: new RateLimiter({ maxCalls: 600 }),
  safe: new RateLimiter({ maxCalls: 600 }),
};
const byteBudget = new RateLimiter({ maxCalls: Infinity, maxBytes: 512 * 1024 * 1024 });
// Bytes a key may hand the store per minute: the same figure as the read
// budget, so a dapp cannot keep the main process encrypting without pause.
const writeBudget = new RateLimiter({ maxCalls: Infinity, maxBytes: 512 * 1024 * 1024 });
const web3FetchBudget = new RateLimiter({ maxCalls: WEB3_FETCH_PER_MINUTE });
// When each added dapp was last checked against its origin (CHECK_TTL_MS).
const lastChecked = new Map();

// Per-document state, reset on navigation.
const docStates = new WeakMap();
const watchedGuests = new WeakSet();
// Manifest fetch results for sites that are not (yet) added, keyed by dapp
// key. Bounded: the oldest entry goes once the map holds SITE_CACHE_MAX.
const SITE_CACHE_MAX = 200;
const siteCache = new Map();
const inflight = new Map();

function cacheSite(key, entry) {
  siteCache.delete(key);
  siteCache.set(key, entry);
  while (siteCache.size > SITE_CACHE_MAX) siteCache.delete(siteCache.keys().next().value);
}

function settings() {
  if (!settingsStore) return {};
  try {
    return settingsStore.loadSettings() || {};
  } catch {
    return {};
  }
}

function devRealmOn() {
  const on = Boolean(settings().dappsDeveloperRealm);
  // The shared key function must agree (§3.6): `dev:<label>` to every store
  // while the setting is on, an ordinary http origin while it is off.
  setDeveloperRealm(on);
  return on;
}

function newDocState() {
  return {
    declined: 0,
    storageDeclined: false,
    unlockDeclinedEpoch: -1,
    identityDeclinedEpoch: -1,
    // The user's answer about safe reads while Freedom Agent holds the tab (§9.2).
    safeRead: null,
    subscriptions: new Map(),
    nextSub: 1,
  };
}

function docState(guest) {
  let s = docStates.get(guest);
  if (!s) {
    s = newDocState();
    docStates.set(guest, s);
  }
  if (!watchedGuests.has(guest)) {
    watchedGuests.add(guest);
    guest.on('did-navigate', () => docStates.set(guest, newDocState()));
    guest.on('destroyed', () => docStates.delete(guest));
  }
  return s;
}

/** The dapp description for an IPC event's sender, or null when not a dapp top frame. */
function describeSender(event) {
  const guest = event.sender;
  try {
    if (!guest || guest.isDestroyed() || guest.getType() !== 'webview') return null;
    const frame = event.senderFrame;
    if (!frame || frame !== guest.mainFrame) return null;
    if (isPrivateWebContents(guest)) return null;
    const desc = describeDappOrigin(frame.url, { devRealm: devRealmOn() });
    if (!desc) return null;
    return { guest, desc };
  } catch {
    return null;
  }
}

function describeGuest(guest) {
  try {
    if (!guest || guest.isDestroyed() || guest.getType() !== 'webview') return null;
    if (isPrivateWebContents(guest)) return null;
    return describeDappOrigin(guest.getURL(), { devRealm: devRealmOn() });
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Manifest lifecycle (§4.7, §5)
// ---------------------------------------------------------------------------

function sameScope(a, b) {
  return JSON.stringify(a || null) === JSON.stringify(b || null);
}

/**
 * Resolves the site: fetches the manifest when needed, reconciles with the
 * record (raising update notices), and returns the current view.
 */
async function checkSite(desc, ses, { force = false, navigation = false } = {}) {
  const { key } = desc;
  if (inflight.has(key)) return inflight.get(key);
  const p = (async () => {
    const rec = dappsStore.get(key);
    const rawAddress =
      desc.scheme !== 'dev' &&
      !/\.(eth|box|wei|gwei|tez)$/i.test(new URL(desc.origin).hostname) &&
      desc.scheme !== 'ipns' &&
      desc.scheme !== 'web3';
    if (rec && rawAddress && rec.reference && !force) {
      // A raw-address dapp fetches its manifest once ever (§4.7).
      return rec;
    }
    const now = Date.now();
    if (rec && !force && !navigation && now - (lastChecked.get(key) || 0) < CHECK_TTL_MS) {
      // Between navigations an added dapp's record governs; the origin is
      // resolved on each load and at most every CHECK_TTL_MS otherwise.
      return rec;
    }
    const cached = siteCache.get(key);
    if (!rec && cached && !force && now - cached.at < 5000) return cached.result;
    let result;
    try {
      result = await fetchManifest(ses, desc, {
        knownReference: rec?.reference || null,
      });
    } catch (err) {
      result = { status: 'unresolved', reference: null, errors: [String(err?.message || err)] };
    }
    if (!rec) {
      cacheSite(key, { at: Date.now(), result, desc });
      broadcastChanged(key);
      return result;
    }
    if (result.status !== 'unresolved') lastChecked.set(key, Date.now());
    if (vaultOpen('unsealed')) reconcile(desc, rec, result);
    else heldChecks.set(key, { desc, result });
    return dappsStore.get(key);
  })();
  inflight.set(key, p);
  try {
    return await p;
  } finally {
    inflight.delete(key);
  }
}

/** Compares a fetched build with the record and raises a pending notice when they differ (§5). */
function reconcile(desc, rec, result) {
  const { key } = desc;
  if (result.status === 'unresolved') return;
  if (rec.pending && rec.pending.kind === 'key-change') return;
  const refKnown = Boolean(rec.reference && result.reference);
  const changed = result.unchanged
    ? false
    : refKnown
      ? rec.reference !== result.reference
      : result.status !== 'ok' || result.manifestHash !== rec.manifestHash;
  if (!changed) {
    const patch = {};
    if (rec.pending) patch.pending = null;
    // A record added before its origin reported a root reference learns it
    // from the first load that carries one (§5.1).
    if (!rec.reference && result.reference) patch.reference = result.reference;
    if (Object.keys(patch).length) {
      dappsStore.upsert(key, patch);
      broadcastChanged(key);
    }
    return;
  }
  const pendingSame =
    rec.pending &&
    rec.pending.reference === result.reference &&
    rec.pending.manifestHash === (result.manifestHash || null) &&
    rec.pending.status === result.status;
  if (pendingSame) return;
  let kind;
  let keyRotated = false;
  if (result.status !== 'ok') kind = result.status === 'absent' ? 'missing' : 'invalid';
  else if ((rec.publicKey || null) !== (result.publicKey || null)) {
    // §4.6, §5.7: a rotation whose `from` is the recorded key (and verified in
    // the fetcher) is an ordinary update; anything else is a key change.
    keyRotated = Boolean(rec.publicKey && result.rotation && result.rotation.from === rec.publicKey);
    kind = keyRotated ? 'update' : 'key-change';
  } else kind = 'update';
  const heldBefore = grants.getGrant(key).capabilities;
  const pending = {
    kind,
    keyRotated,
    // §5.7: the grants a key change withdraws, kept for the warning's list.
    ...(kind === 'key-change' ? { revoked: heldBefore.map((c) => c.id) } : {}),
    status: result.status,
    reference: result.reference || null,
    manifest: result.manifest || null,
    manifestHash: result.manifestHash || null,
    capabilityIds: result.capabilityIds || [],
    unknownProviders: result.unknownProviders || [],
    publicKey: result.publicKey || null,
    icon: result.icon || null,
    errors: result.errors || null,
    raisedAt: Date.now(),
  };
  dappsStore.setPending(key, pending);
  if (kind === 'missing' || kind === 'invalid' || kind === 'key-change') {
    // Every always-allow is withdrawn (§5.6); a key change withdraws every grant (§5.7).
    const held = heldBefore;
    if (kind === 'key-change') {
      clearAgentAutoApprove(key);
      grants.revoke(
        key,
        held.map((c) => c.id)
      );
      shipped.revokeProjected(
        key,
        held.map((c) => c.id)
      );
    } else {
      for (const c of held) {
        if (c.alwaysAllow) {
          grants.setAlwaysAllow(key, c.id, false);
          shipped.projectAlwaysAllow(key, c.id, false);
        }
      }
      clearAgentAutoApprove(key);
    }
  }
  // §6.12: an update notice raised, a manifest found missing or invalid, a
  // signing-key warning raised with its kind.
  logChange('notice-raised', key, {
    by: 'host',
    detail: {
      kind,
      fromVersion: rec.manifest?.version || '',
      toVersion: result.manifest?.version || '',
      ...(keyRotated ? { rotated: true } : {}),
    },
  });
  emitToKey(key, 'updatePending', {
    fromVersion: rec.manifest?.version || rec.version || '',
    toVersion: result.manifest?.version || '',
  });
  broadcastChanged(key);
}

/** The manifest that currently governs the key, or null, plus why (§5.4, §5.6, §6.4). */
function governingManifest(key) {
  const rec = dappsStore.get(key);
  if (rec) {
    if (rec.pending) {
      if (rec.pending.kind === 'missing' || rec.pending.kind === 'invalid')
        return { manifest: null, reason: 'no_manifest', rec };
      return { manifest: null, reason: 'update_pending', rec };
    }
    return { manifest: rec.manifest, capabilityIds: rec.capabilityIds || [], rec };
  }
  const cached = siteCache.get(key);
  if (cached && cached.result.status === 'ok') {
    return {
      manifest: cached.result.manifest,
      capabilityIds: cached.result.capabilityIds,
      rec: null,
      fetched: cached.result,
    };
  }
  return { manifest: null, reason: 'no_manifest', rec: null };
}

// ---------------------------------------------------------------------------
// Events to pages
// ---------------------------------------------------------------------------

function guestsForKey(key) {
  const out = [];
  for (const wc of webContents.getAllWebContents()) {
    const d = describeGuest(wc);
    if (d && d.key === key) out.push(wc);
  }
  return out;
}

function sendEvent(guest, event, data) {
  try {
    if (!guest.isDestroyed()) guest.send('dapp:event', { event, data });
  } catch {
    /* gone */
  }
}

function emitToKey(key, event, data) {
  for (const g of guestsForKey(key)) sendEvent(g, event, data);
}

function emitCapabilitiesChanged(key) {
  emitToKey(key, 'capabilitiesChanged', grants.getGrant(key));
}

/** Tells every chrome window and every open dapps/files page that something changed. */
function broadcastChanged(key) {
  syncVisits();
  for (const win of BrowserWindow.getAllWindows()) {
    try {
      if (!win.isDestroyed()) win.webContents.send('dapps:changed', { key: key || null });
    } catch {
      /* ignore */
    }
  }
  for (const wc of webContents.getAllWebContents()) {
    try {
      if (wc.getType() !== 'webview' || wc.isDestroyed()) continue;
      const url = wc.getURL();
      if (/\/pages\/(dapps|files)\.html/.test(url)) wc.send('dapps:changed', { key: key || null });
    } catch {
      /* ignore */
    }
  }
}

/**
 * §7.5: no provider event reaches a dapp while a notice is unanswered or its
 * build has no valid manifest; a paused dapp or row is refused by the grant
 * check each delivery makes.
 */
function eventsWithheld(key) {
  const rec = dappsStore.get(key);
  return !rec || Boolean(rec.pending);
}

function* documentsOf(realm) {
  for (const wc of webContents.getAllWebContents()) {
    const d = describeGuest(wc);
    const s = d && docStates.get(wc);
    if (s?.subscriptions.size && (!realm || d.realm === realm) && !eventsWithheld(d.key))
      yield { wc, d, s };
  }
}

/**
 * What one subscriber sees of a file change (providers/files.md §5): the
 * author sees it as it is; everyone else sees shared files only, a mark
 * change as an ordinary `created` or `deleted`. Null when it sees nothing.
 */
function filesEventFor(e, isAuthor) {
  const base = { author: e.author, name: e.name, kind: e.kind, cid: e.cid, visibility: e.visibility };
  if (e.from) base.from = e.from;
  if (e.publication) base.publication = { ...e.publication };
  if (isAuthor) return base;
  const before = e.was === 'shared';
  const after = e.visibility === 'shared';
  if (!before && !after) return null;
  if (before && after) return base;
  return {
    author: e.author,
    name: e.name,
    kind: after ? 'created' : 'deleted',
    cid: e.cid,
    visibility: 'shared',
  };
}

filesService.on('changed', (e) => {
  for (const { wc, d, s } of documentsOf(e.realm)) {
    const isAuthor = d.key === e.author;
    const own = isAuthor && grants.check(d.key, 'files:own').ok;
    const read = grants.check(d.key, 'files:read').ok;
    const touchesShared = e.visibility === 'shared' || e.was === 'shared';
    // One event per change per document, however many subscriptions match.
    const matched = [...s.subscriptions.values()].some((f) => {
      if (f.provider !== 'files') return false;
      if (f.self ? !own : !read || !touchesShared) return false;
      if (!f.self && f.author && f.author !== e.author) return false;
      return matchesQuery(f, e.name, e.type) || (e.from && matchesQuery(f, e.from, e.type));
    });
    const payload = matched && filesEventFor(e, isAuthor);
    if (payload) sendEvent(wc, 'files:changed', payload);
  }
});

safeService.on('changed', (e) => {
  for (const { wc, d, s } of documentsOf()) {
    if (d.key !== e.owner || !grants.check(d.key, 'safe:store').ok) continue;
    if (!vaultOpen('unlocked')) continue;
    // The event names a key: on a tab Freedom Agent holds it waits for the
    // user's go-ahead about safe reads (§9.2).
    if (isAgentPage(wc) && safeReadAnswer(wc) !== true) continue;
    const matched = [...s.subscriptions.values()].some(
      (f) => f.provider === 'safe' && (!f.prefix || e.key.startsWith(f.prefix))
    );
    if (!matched) continue;
    const payload = { key: e.key, change: e.change };
    if (e.etag) payload.etag = e.etag;
    sendEvent(wc, 'safe:changed', payload);
  }
});

// ---------------------------------------------------------------------------
// The log (§6.12)
// ---------------------------------------------------------------------------

/** The dapp as the log names it: its key, with the name and version at that time. */
function logDapp(key) {
  const rec = dappsStore.get(key);
  return {
    key,
    name: rec?.manifest?.name || rec?.name || key,
    version: rec?.manifest?.version || '',
  };
}

// A visit is one top-level document of an added dapp for as long as it is
// connected: guest → { key, id }.
const visits = new Map();
const visitWatched = new WeakSet();
let stopHoldListener = null;

function endVisit(guest) {
  const v = visits.get(guest);
  if (!v) return;
  visits.delete(guest);
  activity.closeVisit(v.id);
}

function startVisit(guest, key) {
  // The visit keeps whether Freedom Agent held the tab as it opened: the log names who was using the dapp.
  const held = Boolean(isAgentPage(guest));
  const id = activity.openVisit(logDapp(key), { agent: held });
  if (!id) return null;
  if (!visitWatched.has(guest)) {
    visitWatched.add(guest);
    // Another document, or none: the visit is over.
    guest.on?.('did-navigate', () => endVisit(guest));
    guest.on?.('destroyed', () => endVisit(guest));
  }
  const v = { key, id, held };
  visits.set(guest, v);
  return v;
}

/**
 * §6.12: a visit is the user's or Freedom Agent's and never both. Where the
 * Agent takes hold of a tab or gives it up while a visit is open on it, that
 * visit ends and another begins. Custody says so as it changes (`configure`);
 * a call also looks before it is written, for a host that only answers the
 * question.
 */
function splitVisitOnHold(guest) {
  const v = visits.get(guest);
  if (!v || v.held === Boolean(isAgentPage(guest))) return;
  endVisit(guest);
  if (isConnected(v.key) && describeGuest(guest)?.key === v.key) startVisit(guest, v.key);
}

/** Ends the visits that no longer hold and opens one for every connected document. */
function syncVisits() {
  for (const [guest, v] of [...visits]) {
    const d = describeGuest(guest);
    if (!d || d.key !== v.key || !isConnected(v.key) || !activity.hasVisit(v.id)) endVisit(guest);
  }
  for (const wc of webContents.getAllWebContents()) {
    const d = describeGuest(wc);
    if (d && !visits.has(wc) && isConnected(d.key)) startVisit(wc, d.key);
  }
}

/** The open visit of `guest`'s document, or of the key's latest document when no guest is known. */
function visitIdFor(guest, key) {
  if (guest) {
    splitVisitOnHold(guest);
    let v = visits.get(guest);
    if (v && (v.key !== key || !activity.hasVisit(v.id))) {
      endVisit(guest);
      v = null;
    }
    if (!v && isConnected(key)) v = startVisit(guest, key);
    return v?.id || null;
  }
  let last = null;
  for (const v of visits.values()) if (v.key === key && activity.hasVisit(v.id)) last = v;
  return last?.id || null;
}

/** One dapp activity entry for an added dapp's call; nothing for a site without a record. */
function logCall(guest, key, call) {
  if (!grants.isAdded(key)) return;
  activity.recordCall(logDapp(key), visitIdFor(guest, key), call);
  noteDataChanged(key);
}

/**
 * One change entry: what the user or the host did, or a dapp's own
 * relinquishment, which names the visit it happened in (`visit`).
 */
function logChange(event, key = null, { detail, by = 'user', fold = false, visit = null } = {}) {
  activity.recordChange({ event, dapp: key ? logDapp(key) : null, detail, by, fold, visit });
}

/**
 * What became of a call that came to act and did not succeed (§6.12):
 * refused on its prompt, failed after it was authorised, or stopped by a
 * limit. Null for a call rejected for its parameters, a grant, a notice or
 * the lock: it never came to act.
 */
function failureOf(err) {
  if (!(err instanceof DappError)) return { outcome: 'failed', code: -32603, reason: 'internal' };
  const reason = err.data?.reason;
  if (reason === 'navigated') return null;
  if (reason === 'agent_custody') return { outcome: 'refused' };
  if (err.code === 4300) return { outcome: 'limited', code: err.code, reason: reason || 'quota' };
  if (err.code === -32005) return { outcome: 'limited', code: err.code, reason: 'rate_limited' };
  if (err.code === 4900 || err.code === -32603)
    return { outcome: 'failed', code: err.code, reason: reason || 'internal' };
  return null;
}

function logFailure(guest, key, base, err) {
  const failure = base && failureOf(err);
  if (!failure) return;
  const call = { ...base, ...failure };
  // Nothing answered for a call a limit stopped.
  if (failure.outcome === 'limited') delete call.via;
  logCall(guest, key, call);
}

/** The stretch Freedom Agent holds a dapp's tab, as the session log groups it (§6.12). */
function custodyGroup(guest, key) {
  return activity.agentGroup('custody', `${guest.id}:${custodyEpoch(guest)}:${key}`, {
    dapp: logDapp(key),
  });
}

/** `via` and the Agent's group for a call the grant answers, or the user on a tab the Agent holds. */
function answeredBy(guest, key) {
  return isAgentPage(guest) ? { via: 'custody', group: custodyGroup(guest, key) } : { via: 'grant' };
}

const strOrUndefined = (v) => (typeof v === 'string' ? v : undefined);

/**
 * What the log records of a Files call before it runs (providers/files.md
 * §9.6), or null for a call it does not record: a dapp's reads of its own
 * files and listings with `author: "self"`.
 */
function filesLogShape(desc, method, p) {
  const base = { provider: 'files', action: method };
  const other = (author) => typeof author === 'string' && !filesService.isOwn({ key: desc.key }, author);
  switch (method) {
    case 'files_write':
    case 'files_writeJson':
    case 'files_delete':
    case 'files_setVisibility':
    case 'files_setPublication':
      return { ...base, target: strOrUndefined(p.name) };
    case 'files_rename':
      return { ...base, target: strOrUndefined(p.to) };
    case 'files_copy':
      return { ...base, target: strOrUndefined(p.to?.name) };
    case 'files_read':
    case 'files_readJson':
    case 'files_stat':
      return other(p.author) ? { ...base, fold: 'read' } : null;
    case 'files_list':
    case 'files_subscribe':
      return p.author === 'self'
        ? null
        : { ...base, fold: 'listing', patterns: Array.isArray(p.types) ? p.types.filter((t) => typeof t === 'string') : [] };
    default:
      return null;
  }
}

/** A recorded call the rate limit stopped (§6.12), for a dapp that holds what the call needs. */
function logRateLimited(guest, desc, method, p) {
  const { key } = desc;
  if (!grants.isAdded(key) || !isConnected(key)) return;
  let base = null;
  let granted = null;
  if (method === 'safe_set' || method === 'safe_delete') {
    base = { provider: 'safe', action: method };
    granted = grants.check(key, 'safe:store');
  } else if (FILES_METHODS.has(method)) {
    base = filesLogShape(desc, method, p);
    granted = base && filesGrant(desc, method, p);
  }
  if (!base || !granted?.ok) return;
  logCall(guest, key, { ...base, outcome: 'limited', code: -32005, reason: 'rate_limited' });
}

// ---------------------------------------------------------------------------
// Consent (§6.4–§6.7)
// ---------------------------------------------------------------------------

/**
 * One permission row of a sheet or a notice (§6.5). `on` is where its toggle
 * starts: every row a dapp asks for starts on, on every sheet and notice, and
 * the user switches off what they refuse. A row of a provider this host does
 * not have is tagged Other, keeps the manifest's capability name as its text
 * and has its toggle off and locked (§4.3).
 */
function consentRowFor(id, manifestRow, scope, held) {
  const cap = registry.getCapability(id);
  const provider = registry.providerOf(id);
  const meta = registry.providers[provider];
  const other = !cap;
  return {
    id,
    provider,
    providerName: other ? 'Other' : meta?.displayName || provider,
    other,
    experimental: meta ? meta.status !== 'stable' : false,
    label: cap?.consentString || id,
    why: manifestRow?.why || '',
    tier: cap?.tier || null,
    scope: scope || null,
    disclosure: other
      ? `The installed version of Freedom does not support the \`${provider || id}\` provider. As a result, this dApp may not work as intended.`
      : registry.infoOf(id),
    alwaysAllowEligible: registry.alwaysAllowEligible(id),
    held: Boolean(held),
    alwaysAllow: Boolean(held?.alwaysAllow),
    ungrantable: other,
    on: !other,
    locked: other,
  };
}

/** The capabilities a manifest names under providers this host does not have (§4.3), as ids. */
function unknownCapabilityIds(manifest, unknownProviders = []) {
  const out = [];
  for (const provider of unknownProviders) {
    const names = Object.keys(manifest?.capabilities?.[provider] || {});
    if (!names.length) out.push(provider);
    for (const name of names) out.push(`${provider}:${name}`);
  }
  return out;
}

function manifestRowFor(manifest, id) {
  const provider = registry.providerOf(id);
  if (!provider) return null;
  const name = id.slice(provider.length + 1);
  return manifest?.capabilities?.[provider]?.[name] || null;
}

/** True when every value `inner` names is allowed by `outer` (an absent list allows everything; §6.4 compatibility). */
function scopeWithin(inner, outer) {
  for (const field of ['types', 'authors']) {
    const out = outer?.[field];
    if (!Array.isArray(out) || out.length === 0) continue;
    const inn = inner?.[field];
    if (!Array.isArray(inn) || inn.some((v) => !scopeValueAllowed(field, v, out))) return false;
  }
  return true;
}

/** True when the host's own specVersion is below what the manifest asks for (§4.2). */
function needsNewerHost(manifest) {
  const min = manifest?.minSpecVersion;
  if (typeof min !== 'string' || !/^\d+$/.test(min)) return false;
  return Number(min) > Number(SPEC_VERSION);
}

/** A page-supplied scope must have the provider document's shape (§6.3) before it is compared or shown. */
function requireScopeShape(id, scope) {
  if (scope === undefined || scope === null) return null;
  // §6.3: only a capability whose registry entry defines a scope shape takes one.
  const cap = registry.getCapability(id);
  if (!cap || !cap.scope)
    throw E.invalidParams('invalid_params', undefined, 'this capability takes no scope');
  const errors = [];
  validateScope(errors, id, scope, true);
  if (errors.length) throw E.invalidParams('invalid_params', undefined, errors[0]);
  return scope;
}

/**
 * True when `value` is admitted by the scope list `allowed` (§6.4): equal to
 * an entry, or, for `types`, an exact type under one of its wildcards
 * (`image/png` under `image/*`). A wildcard is admitted only by itself.
 */
function scopeValueAllowed(field, value, allowed) {
  if (allowed.includes(value)) return true;
  if (field !== 'types' || typeof value !== 'string' || value.endsWith('/*')) return false;
  const slash = value.indexOf('/');
  return slash > 0 && allowed.includes(`${value.slice(0, slash)}/*`);
}

/**
 * The effective scope of a request against its manifest row (§6.4): a
 * requested scope must be compatible with the manifest's, equal or narrower,
 * admitting nothing the manifest's does not; a filter the request omits means
 * the manifest's filter, not everything. Throws `not_in_manifest` otherwise.
 */
function effectiveScope(id, requested, manifestRow) {
  const m = manifestRow?.scope || null;
  if (!requested) return m;
  if (!m) return requested;
  const out = {};
  for (const field of ['types', 'authors']) {
    const allowed = Array.isArray(m[field]) && m[field].length ? m[field] : null;
    const req = Array.isArray(requested[field]) && requested[field].length ? requested[field] : null;
    if (!req) {
      if (allowed) out[field] = allowed;
      continue;
    }
    if (allowed && req.some((v) => !scopeValueAllowed(field, v, allowed))) {
      throw E.unauthorized('not_in_manifest');
    }
    out[field] = req;
  }
  return Object.keys(out).length ? out : null;
}

async function runConsent(guest, desc, requested, { fromPane = false } = {}) {
  const { key } = desc;
  await requireIdentity(guest, desc);
  const gov = governingManifest(key);
  if (!gov.manifest) throw E.unauthorized(gov.reason);
  const ids = new Set();
  const rows = [];
  for (const r of requested) {
    if (!r || typeof r.id !== 'string' || ids.has(r.id)) throw E.invalidParams('invalid_params');
    ids.add(r.id);
    if (!gov.capabilityIds.includes(r.id)) throw E.unauthorized('not_in_manifest');
    const mrow = manifestRowFor(gov.manifest, r.id);
    const scope = effectiveScope(r.id, requireScopeShape(r.id, r.scope), mrow);
    rows.push({ id: r.id, scope, mrow });
  }
  const held = grants.getGrant(key);
  const heldById = new Map(held.capabilities.map((c) => [c.id, c]));
  const same =
    rows.length === held.capabilities.length &&
    rows.every((r) => heldById.has(r.id) && sameScope(heldById.get(r.id).scope, r.scope));
  if (same && !fromPane) return held;

  const ds = docState(guest);
  if (!fromPane && ds.declined > 0) {
    ds.declined++;
    throw E.userRejected(ds.declined > 3 ? 'cooldown' : 'user_rejected');
  }
  const rec = gov.rec;
  const fetched = gov.fetched;
  const manifest = gov.manifest;
  const isFirst = !grants.isAdded(key);
  const unknownProviders = rec?.unknownProviders || fetched?.unknownProviders || [];
  const model = {
    key,
    realm: desc.realm,
    scheme: desc.scheme,
    name: manifest.name,
    version: manifest.version,
    description: manifest.description,
    icon: rec?.icon || fetched?.icon || null,
    signed: Boolean(rec?.publicKey || fetched?.publicKey),
    isFirst,
    needsNewerHost: needsNewerHost(manifest),
    minSpecVersion: manifest?.minSpecVersion || null,
    requires: needsNewerHost(manifest) ? requiresFreedomLine(manifest?.minSpecVersion) : null,
    rows: sheetRows({ rows, held, manifest, isFirst, unknownProviders }),
    unknownProviders,
  };
  // The manifest check may have taken a while: the document that asked must
  // still be the one on screen before and after the sheet (§3.2, §6.7).
  if (!sameDocument(guest, key)) throw E.userRejected('navigated');
  const answer = await broker.request(guest, 'consent', model);
  if (!answer || answer.outcome !== 'add') {
    ds.declined = Math.max(1, ds.declined);
    // §6.12: for an added dapp only; a site that was never added leaves no entry anywhere.
    if (answer && grants.isAdded(key))
      logChange('sheet-declined', key, { detail: { capabilities: rows.map((r) => r.id) } });
    throw E.userRejected('user_rejected');
  }
  if (!sameDocument(guest, key)) throw E.userRejected('navigated');
  // Only a row the sheet showed with a live toggle is answered for.
  const shown = new Map(model.rows.filter((r) => !r.locked).map((r) => [r.id, r]));
  const answered = (answer.rows || []).filter((a) => a && shown.has(a.id));
  const ticked = answered.filter((a) => a.ticked && shown.get(a.id).group === 'requested');
  // §6.11: the Add that commits at least one new or widened row needs the
  // vault open; the unlock prompt is part of the sheet. A dismissal rejects
  // the whole request `locked`, nothing granted.
  const widens = ticked.some((t) => {
    const h = heldById.get(t.id);
    const r = rows.find((x) => x.id === t.id);
    return !h || !scopeWithin(r?.scope || null, h.scope || null);
  });
  if (widens) await requireUnlock(guest, desc);
  // A held row the user switched off on this sheet is refused from now on
  // (§6.5: the toggle is the grant), exactly as a revoke would be. A row
  // asked for again with another scope and switched off keeps what is held.
  const unticked = answered
    .filter((a) => !a.ticked && shown.get(a.id).group === 'existing')
    .map((a) => a.id);
  if (unticked.length) {
    const remaining = held.capabilities.map((c) => c.id).filter((id) => !unticked.includes(id));
    autoApproveGoesWith(key, unticked);
    grants.revoke(key, unticked);
    shipped.revokeProjected(key, unticked, { remainingIds: remaining });
    endSubscriptions(key, unticked);
    logChange('capability-revoked', key, { detail: { capabilities: unticked } });
  }
  // The sheet answers with ids and toggles; the scope each row carries is the
  // one the request asked for, as bounded by the manifest (§6.4), not
  // whatever the chrome echoed back. Held rows left on are not written again,
  // so what the user set on them (auto-approve, a pause) stays.
  const scopes = new Map(rows.map((r) => [r.id, r.scope]));
  applyAdd(
    desc,
    gov,
    ticked.map((t) => ({ id: t.id, scope: scopes.get(t.id) }))
  );
  return grants.getGrant(key);
}

/**
 * The rows of a consent sheet (§6.5), in the order they are drawn. A first
 * sheet is one list, **Requested permissions**. A later sheet is two:
 * **Existing permissions**, every row the dapp holds (toggle on, without the
 * manifest's `why`; switched off, it is revoked on the sheet's answer), then
 * **Requested permissions**, the rows it asks for and does not hold as asked
 * (marked new, with their `why`). Every toggle starts on. A first sheet ends
 * with the manifest's rows for providers this host does not have (§4.3).
 */
function sheetRows({ rows, held, manifest, isFirst, unknownProviders }) {
  const heldById = new Map(held.capabilities.map((c) => [c.id, c]));
  const asked = new Set(rows.map((r) => r.id));
  const existing = [];
  const requested = [];
  for (const r of rows) {
    const h = heldById.get(r.id);
    const row = consentRowFor(r.id, r.mrow, r.scope, h);
    if (h && sameScope(h.scope, r.scope)) existing.push({ ...row, group: 'existing', why: '' });
    else
      requested.push({
        ...row,
        group: 'requested',
        isNew: !isFirst && !row.other,
        ...(h ? { scopeChange: true, heldScope: h.scope || null } : {}),
      });
  }
  for (const c of held.capabilities) {
    if (asked.has(c.id)) continue;
    existing.push({
      ...consentRowFor(c.id, manifestRowFor(manifest, c.id), c.scope, c),
      group: 'existing',
      why: '',
    });
  }
  if (isFirst) {
    for (const id of unknownCapabilityIds(manifest, unknownProviders)) {
      if (asked.has(id)) continue;
      requested.push({
        ...consentRowFor(id, manifestRowFor(manifest, id), null, null),
        group: 'requested',
        isNew: false,
      });
    }
  }
  return [...existing, ...requested];
}

/**
 * The unified sheet with one provider's manifest rows, for a shipped
 * `requestAccess` from a dapp that has a record (providers/swarm.md §4,
 * providers/radicle.md §4). Resolves to the ids of that provider's rows now
 * held; `4100 not_in_manifest` when the manifest declares none.
 */
async function requestProviderRows(guest, desc, provider) {
  if (!dappsStore.get(desc.key)) throw E.unauthorized('unauthorized');
  await checkSite(desc, guest.session);
  const gov = governingManifest(desc.key);
  if (!gov.manifest) throw E.unauthorized(gov.reason);
  const ids = gov.capabilityIds.filter((id) => id.startsWith(`${provider}:`));
  if (!ids.length) throw E.unauthorized('not_in_manifest');
  const grant = await withTimeout(
    runConsent(
      guest,
      desc,
      ids.map((id) => ({ id }))
    ),
    WRITE_TIMEOUT_MS
  );
  return { held: grant.capabilities.filter((c) => ids.includes(c.id)).map((c) => c.id) };
}

/** True while `guest`'s top frame is still the document keyed `key`. */
function sameDocument(guest, key) {
  const d = describeGuest(guest);
  return Boolean(d && d.key === key);
}

/** Records the dapp and the ticked rows after Add (§6.5, §6.8). */
function applyAdd(desc, gov, ticked) {
  const { key } = desc;
  if (!gov.rec) {
    const f = gov.fetched;
    dappsStore.upsert(key, {
      scheme: desc.scheme,
      realm: desc.realm,
      origin: desc.origin,
      name: f.manifest.name,
      manifest: f.manifest,
      manifestHash: f.manifestHash,
      capabilityIds: f.capabilityIds,
      unknownProviders: f.unknownProviders,
      reference: f.reference || null,
      icon: f.icon || null,
      publicKey: f.publicKey || null,
      enabled: true,
      addedAt: Date.now(),
      pending: null,
    });
    siteCache.delete(key);
  }
  const first = !grants.isAdded(key);
  const before = new Map(grants.getGrant(key).capabilities.map((c) => [c.id, c]));
  grants.ensureEntry(key);
  // The sheet grants a row and nothing more: always-allow is set on a
  // per-call prompt or on the details page, never here (§6.2), so a row
  // granted here starts without it.
  const rows = ticked
    .filter((t) => registry.isKnownCapability(t.id))
    .map((t) => ({ id: t.id, scope: scopeFor(gov, t.id, t.scope), alwaysAllow: false }));
  grants.setCapabilities(key, rows);
  shipped.projectGrants(key, rows);
  // §6.12: a dapp added, with the capabilities granted; later, each
  // capability granted and an always-allow a new scope turned off.
  if (first) {
    logChange('dapp-added', key, { detail: { capabilities: rows.map((r) => r.id) } });
  } else {
    const granted = rows
      .filter((r) => !before.has(r.id) || !sameScope(before.get(r.id).scope, r.scope))
      .map((r) => r.id);
    if (granted.length) logChange('capability-granted', key, { detail: { capabilities: granted } });
    for (const r of rows) {
      const was = Boolean(before.get(r.id)?.alwaysAllow);
      if (was !== r.alwaysAllow) logChange('always-allow', key, { detail: { id: r.id, on: r.alwaysAllow } });
    }
  }
  emitCapabilitiesChanged(key);
  broadcastChanged(key);
}

function scopeFor(gov, id, answered) {
  const mrow = manifestRowFor(gov.manifest, id);
  try {
    return effectiveScope(id, answered || null, mrow);
  } catch {
    return mrow?.scope || null;
  }
}

// ---------------------------------------------------------------------------
// Update notices (§5.3–§5.7)
// ---------------------------------------------------------------------------

// §5.3: the words of the link to a release note's address.
const NOTE_MORE_AUTHOR = 'More from the author';

/** A manifest's release note as the host keeps and shows it: `{ text, url? }`, or null. */
function releaseNoteOf(manifest) {
  const note = manifest?.releaseNote;
  if (!note || typeof note.text !== 'string' || !note.text) return null;
  return { text: note.text, ...(typeof note.url === 'string' && note.url ? { url: note.url } : {}) };
}

/**
 * §5.3: a pending build's note, when it is new: its text differs from the
 * text of the note in the manifest the user last approved. A build with the
 * same note, or none, has nothing to show; neither has a build that cannot
 * be read (§5.6), nor one under another signing key or under none where
 * there was one (§5.7): the host cannot say whose words those are, so the
 * signing-key warning shows none.
 */
function newReleaseNote(rec, pending) {
  if (pending.kind !== 'update') return null;
  const note = releaseNoteOf(pending.manifest);
  if (!note || note.text === releaseNoteOf(rec.manifest)?.text) return null;
  return note;
}

function pendingModel(key) {
  const rec = dappsStore.get(key);
  if (!rec || !rec.pending) return null;
  const p = rec.pending;
  const note = newReleaseNote(rec, p);
  const oldIds = rec.capabilityIds || [];
  const newIds = p.capabilityIds || [];
  const held = grants.getGrant(key);
  const heldById = new Map(held.capabilities.map((c) => [c.id, c]));
  const added = newIds.filter((id) => !oldIds.includes(id));
  const removed = oldIds.filter((id) => !newIds.includes(id));
  const changedScope = newIds.filter((id) => {
    if (!oldIds.includes(id)) return false;
    return !sameScope(
      manifestRowFor(rec.manifest, id)?.scope,
      manifestRowFor(p.manifest, id)?.scope
    );
  });
  // A held row whose new manifest scope reaches beyond what is held asks for
  // more (§5.3): it is offered as a row to tick, never applied by a bare OK.
  const widened = widenedScopes(rec, p, held.capabilities);
  const newer = needsNewerHost(p.manifest);
  const asAdded = p.kind !== 'update';
  return {
    key,
    kind: p.kind,
    realm: rec.realm,
    // §10.10: the header shows the dapp as it was added, but on the update
    // notice, whose new build the same author signed. A build that cannot be
    // read has nothing to show, and one signed by a key the recorded key did
    // not endorse is an unknown signer's: its name and icon stay out.
    name: (asAdded ? null : p.manifest?.name) || rec.manifest?.name || rec.name,
    icon: (asAdded ? null : p.icon) || rec.icon,
    version: (asAdded ? null : p.manifest?.version) || rec.manifest?.version || '',
    fromVersion: rec.manifest?.version || '',
    toVersion: p.manifest?.version || '',
    fromReference: rec.reference,
    toReference: p.reference,
    signing: { from: rec.publicKey || null, to: p.publicKey || null, rotated: Boolean(p.keyRotated) },
    signed: Boolean(p.publicKey),
    needsNewerHost: newer,
    minSpecVersion: p.manifest?.minSpecVersion || null,
    requires: newer ? requiresFreedomLine(p.manifest?.minSpecVersion) : null,
    // §5.3: the author's words about this build; `more` is the host's link
    // to the note's address. An address the host does not open (§4.2) is
    // not written out there and gets no link: the notice has the text alone.
    releaseNote:
      note &&
      (note.url && opensAuthorUrl(note.url, { dev: isDevKey(key) })
        ? { ...note, more: NOTE_MORE_AUTHOR }
        : { text: note.text }),
    // §5.3: the rows the new build asks for start on, like every requested
    // row; the user switches off what they refuse before OK.
    addedRows: [
      ...added.map((id) => ({
        ...consentRowFor(
          id,
          manifestRowFor(p.manifest, id),
          manifestRowFor(p.manifest, id)?.scope || null,
          null
        ),
        group: 'requested',
      })),
      ...widened.map(({ id, scope }) => ({
        ...consentRowFor(id, manifestRowFor(p.manifest, id), scope, null),
        group: 'requested',
        scopeChange: true,
        heldScope: heldById.get(id)?.scope || null,
      })),
    ],
    removed: removed.map((id) =>
      consentRowFor(id, manifestRowFor(rec.manifest, id), null, heldById.get(id))
    ),
    // §5.7: what a key change withdrew, for the warning's struck list.
    revokedRows: (p.revoked || []).map((id) =>
      consentRowFor(id, manifestRowFor(rec.manifest, id), null, null)
    ),
    // §5.5: a changed scope resets that capability's always-allow on OK.
    autoApproveOff: held.capabilities
      .filter((c) => c.alwaysAllow && changedScope.includes(c.id))
      .map((c) => c.id),
    changedScope,
    errors: p.errors || null,
    status: p.status,
  };
}

/** Held rows whose new manifest scope allows more than the grant does. */
function widenedScopes(rec, pending, heldCaps) {
  const out = [];
  for (const c of heldCaps) {
    if (!(pending.capabilityIds || []).includes(c.id)) continue;
    const oldScope = manifestRowFor(rec.manifest, c.id)?.scope || null;
    const newScope = manifestRowFor(pending.manifest, c.id)?.scope || null;
    if (sameScope(oldScope, newScope)) continue;
    if (scopeWithin(c.scope, newScope) && !scopeWithin(newScope, c.scope)) {
      out.push({ id: c.id, scope: newScope });
    }
  }
  return out;
}

function resolvePending(key, outcome, answeredRows = []) {
  const rec = dappsStore.get(key);
  if (!rec || !rec.pending) return { ok: false };
  const p = rec.pending;
  const versions = {
    fromVersion: rec.manifest?.version || '',
    toVersion: p.manifest?.version || '',
  };
  if (outcome === 'decline') {
    logChange('notice-declined', key, { detail: { kind: p.kind, ...versions } });
    return { ok: true, declined: true };
  }
  if (p.kind === 'key-change') {
    if (outcome === 'readd') {
      // §5.7: nothing the previous build stored is handed to the new signer,
      // so a re-add that cannot set it aside does not happen.
      try {
        safeService.hold(key);
        filesService.holdDapp(key);
      } catch (err) {
        log.warn('[dapps] holding the previous build failed:', err?.message || err);
        return { ok: false, refused: 'io_error' };
      }
      // Re-add from scratch: the pending build becomes the record with no grants;
      // the next dapp_requestCapabilities (or Add in the pane) shows the full sheet.
      dappsStore.upsert(key, {
        manifest: p.manifest,
        manifestHash: p.manifestHash,
        capabilityIds: p.capabilityIds,
        unknownProviders: p.unknownProviders,
        reference: p.reference,
        icon: p.icon,
        publicKey: p.publicKey,
        name: p.manifest?.name || rec.name,
        pending: null,
      });
      grants.remove(key);
      logChange('dapp-readded', key, { detail: versions });
      emitToKey(key, 'updateApplied', { version: p.manifest?.version || '' });
      emitCapabilitiesChanged(key);
      broadcastChanged(key);
      return { ok: true, readd: true };
    }
    return { ok: false };
  }
  if (outcome !== 'approve') return { ok: false };
  // Read before the record takes the new manifest: what the notice showed.
  const noteShown = newReleaseNote(rec, p);
  if (p.kind === 'missing' || p.kind === 'invalid') {
    // OK only acknowledges: the grants, the recorded reference and manifest
    // stay as they were, and no call works until a valid build is approved (§5.6).
    dappsStore.upsert(key, { pending: { ...p, acknowledged: true } });
    logChange('notice-acknowledged', key, { detail: { kind: p.kind } });
    broadcastChanged(key);
    return { ok: true, acknowledged: true };
  }
  const oldIds = rec.capabilityIds || [];
  const newIds = p.capabilityIds || [];
  const removed = oldIds.filter((id) => !newIds.includes(id));
  const held = grants.getGrant(key).capabilities;
  const heldRemoved = held.filter((c) => removed.includes(c.id)).map((c) => c.id);
  if (heldRemoved.length) {
    autoApproveGoesWith(key, heldRemoved);
    grants.revoke(key, heldRemoved);
    shipped.revokeProjected(key, heldRemoved, {
      remainingIds: held.map((c) => c.id).filter((id) => !heldRemoved.includes(id)),
    });
  }
  const widened = new Set(widenedScopes(rec, p, held).map((w) => w.id));
  for (const c of held) {
    if (!newIds.includes(c.id)) continue;
    const newScope = manifestRowFor(p.manifest, c.id)?.scope || null;
    if (widened.has(c.id)) {
      // Wider than what is held: applied only when its row was ticked, and
      // then as a fresh grant without always-allow (§5.3, §5.5).
      const row = answeredRows.find((a) => a && a.id === c.id);
      if (!row?.ticked) continue;
      grants.setCapabilities(key, [{ id: c.id, scope: newScope, alwaysAllow: false }]);
      grants.setAlwaysAllow(key, c.id, false);
      shipped.projectAlwaysAllow(key, c.id, false);
    } else if (!scopeWithin(c.scope, newScope)) {
      // Narrower than what is held: the manifest bounds the grant (§6.4).
      grants.setCapabilities(key, [{ id: c.id, scope: newScope, alwaysAllow: false }]);
      grants.setAlwaysAllow(key, c.id, false);
      shipped.projectAlwaysAllow(key, c.id, false);
    }
  }
  const ticked = answeredRows.filter(
    (a) => a && a.ticked && newIds.includes(a.id) && !oldIds.includes(a.id)
  );
  const rows = ticked
    .filter((t) => registry.isKnownCapability(t.id))
    .map((t) => ({
      id: t.id,
      scope: manifestRowFor(p.manifest, t.id)?.scope || null,
      alwaysAllow: false,
    }));
  if (rows.length) {
    grants.setCapabilities(key, rows);
    shipped.projectGrants(key, rows);
  }
  dappsStore.upsert(key, {
    manifest: p.manifest,
    manifestHash: p.manifestHash,
    capabilityIds: p.capabilityIds,
    unknownProviders: p.unknownProviders,
    reference: p.reference,
    icon: p.icon || rec.icon,
    publicKey: p.publicKey,
    name: p.manifest?.name || rec.name,
    pending: null,
  });
  // §6.12: approved, with the old and new version, any capability added and
  // the release note the notice showed; a rotation accepted (§5.7).
  logChange('update-approved', key, {
    detail: {
      ...versions,
      ...(rows.length ? { added: rows.map((r) => r.id) } : {}),
      ...(heldRemoved.length ? { removed: heldRemoved } : {}),
      ...(noteShown ? { releaseNote: noteShown } : {}),
    },
  });
  if (p.keyRotated) logChange('rotation-accepted', key);
  emitToKey(key, 'updateApplied', { version: p.manifest?.version || '' });
  emitCapabilitiesChanged(key);
  broadcastChanged(key);
  return { ok: true, applied: true };
}

// ---------------------------------------------------------------------------
// Removal (§8.4)
// ---------------------------------------------------------------------------

async function unseedRepos(key, rids) {
  let unseeded = 0;
  for (const rid of rids) {
    try {
      const { executeRadicleMethod } = require('../radicle/radicle-provider-ipc');
      // The user asked from the details page: the dapp's own pause or
      // pending notice does not stand in the way of undoing its seeding.
      await executeRadicleMethod('radicle_unseed', { rid }, key, { userDriven: true });
      unseeded++;
    } catch (err) {
      log.warn(`[dapps] unseed ${rid} failed: ${err?.message || err}`);
    }
  }
  return unseeded;
}

function seedsOf(key) {
  try {
    const rp = require('../radicle/radicle-permissions');
    return rp.listSeeds ? rp.listSeeds(key) : [];
  } catch {
    return [];
  }
}

/** The key whose seed record names `rid`: a dapp's, or a site's that was never added; null for none. */
function seedOwnerOf(rid) {
  try {
    return require('../radicle/radicle-permissions').seedOwner(rid) || null;
  } catch {
    return null;
  }
}

// A repository id as the seed records keep it (`validateAndNormalizeRid`).
const RID = /^rad:z[1-9A-HJ-NP-Za-km-z]+$/;
/**
 * **Delete** on a repository in freedom://files (providers/radicle.md §9.3):
 * the node stops seeding it and every seed record of it goes. A repository
 * a dapp seeded is unseeded through that dapp's connection, as **Unseed** on
 * its details page does; one seeded by hand, or the user's own, by the node.
 */
async function unseedEverywhere(rid) {
  if (typeof rid !== 'string' || !RID.test(rid)) return { ok: false, missing: true };
  const owners = dappsStore.list().filter((rec) => seedsOf(rec.key).includes(rid));
  try {
    if (owners.length) {
      if ((await unseedRepos(owners[0].key, [rid])) !== 1) return { ok: false };
    } else {
      const done = await require('../radicle-manager').unseedRepository(rid);
      if (!done?.success) return { ok: false };
    }
    require('../radicle/radicle-permissions').removeSeedRecord(rid);
    return { ok: true };
  } catch (err) {
    log.warn(`[dapps] unseed ${rid} failed: ${err?.message || err}`);
    return { ok: false };
  }
}

/**
 * The authors among `keys` that are no added dapp, as freedom://files names
 * them (SPEC §10.5, **Author**): `{ [key]: { name, removed } }`. A removed
 * dapp keeps the name the host last had for it (null when it has none: the
 * page writes its key). `once` says every key was a dapp once (the author of
 * a stored file); otherwise a key the host never had a dapp for is a plain
 * site's, which was not added (`removed: false`).
 */
function goneAuthors(keys, { once = false } = {}) {
  const out = {};
  for (const key of new Set(keys)) {
    if (typeof key !== 'string' || key === 'user' || key === 'agent') continue;
    const rec = dappsStore.get(key);
    if (rec && grants.isAdded(key)) continue;
    const was = dappsStore.removedOf(key);
    out[key] = { name: was?.name || null, removed: Boolean(was) || once };
  }
  return out;
}

// The publish history's own words for who published (publish-service.js,
// swarm-publication-controller.js); any other origin is a site's key.
const PUBLISHED_BY = { 'freedom://publish': 'user', 'freedom://agent': 'agent' };

/**
 * The node folders of freedom://files (SPEC §10.5 slot 1), one per node
 * provider of the host (Freedom has both, whatever their settings say), in
 * the registry's order, each `{ provider, running, available, entries }`:
 * what the node holds now, with who put each entry there. `running` is the
 * node's own answer; `available` is §12.4's standing, which a provider's
 * verb goes by (slot 2). `gone` names the authors among the entries that
 * are no added dapp.
 */
async function nodeFolders() {
  let statuses = {};
  try {
    statuses = shipped.providerStatuses(settings()) || {};
  } catch {
    /* no settings to read: nothing says a provider is off */
  }
  const available = (id) => statuses[id]?.status !== 'unavailable';
  const authors = [];
  const [swarm, radicle] = await Promise.all([nodeEntries.swarmEntries(), nodeEntries.radicleEntries()]);
  const who = (origin) => PUBLISHED_BY[origin] || origin;
  const folders = [
    {
      provider: 'swarm',
      running: swarm.running,
      available: available('swarm'),
      // `reference` and `path` are how main reads an entry's file: the page has its address.
      entries: swarm.entries.map(({ origin, others, reference: _reference, path: _path, ...e }) => {
        // A pin the history does not know is the user's own doing, outside the host.
        const author = origin ? who(origin) : 'user';
        authors.push(author, ...others.map(who));
        return {
          ...e,
          author,
          others: others.map(who),
          realm: isDevKey(author) ? 'dev' : 'web',
        };
      }),
    },
    {
      provider: 'radicle',
      running: radicle.running,
      available: available('radicle'),
      entries: radicle.entries.map((e) => {
        // Whose seed record names the repository: a dapp's, or a site's that
        // connected the shipped way and was never added (`goneAuthors` says
        // which). A repository has one record at most (providers/radicle.md
        // §8), and where a file holds more the first is its author. One with
        // no record is the user's (§9.3).
        const owner = seedOwnerOf(e.rid);
        const author = owner || 'user';
        if (owner) authors.push(owner);
        return { ...e, author, realm: isDevKey(author) ? 'dev' : 'web' };
      }),
    },
  ];
  return { folders, gone: goneAuthors(authors) };
}

/**
 * Removal with the user's answers (§8.4): the repositories the dapp asked to
 * seed are unseeded first, as the user's own doing, then the record goes.
 */
async function removeDappWithAnswers(key, { removeShared = false, unseed = false } = {}) {
  let unseeded = 0;
  const seeds = seedsOf(key);
  if (unseed && seeds.length) unseeded = await unseedRepos(key, seeds);
  // §6.12: a dapp removed while its signing-key warning waits is removed
  // after that warning, and the log's line says so.
  const after = dappsStore.get(key)?.pending?.kind === 'key-change' ? 'key-change' : null;
  return { ...removeDapp(key, { removeShared, after }), unseeded };
}

/**
 * What the Remove dApp sheet lists (§8.4), one row per thing deleted with the
 * dapp. Its safe, its private files and anything set aside from a previous
 * build always go (`locked`, on). Its shared files, and stopping the seeding
 * of the repositories it asked for, are the user's choice, off by default;
 * `option` names the removal's answer the row stands for.
 */
function removeModel(key) {
  const rec = dappsStore.get(key);
  if (!rec) return null;
  const usage = usageFor(key);
  const heldSafes = safeService.heldFor(key);
  const heldUsed = heldSafes.reduce((n, h) => n + (h.used || 0), 0) + usage.files.heldUsed;
  const previous = safeService.previousIdentity(key);
  const seeds = seedsOf(key);
  const always = { on: true, locked: true };
  const choice = { on: false, locked: false };
  const rows = [
    { id: 'safe', provider: 'safe', count: usage.safe.count, unit: 'key', bytes: usage.safe.used, ...always },
    {
      id: 'private',
      provider: 'files',
      count: usage.files.privateCount,
      unit: 'private file',
      bytes: usage.files.privateUsed,
      ...always,
    },
  ];
  if (heldSafes.length || usage.files.heldCount)
    rows.push({
      id: 'previous-build',
      provider: usage.files.heldCount || !heldSafes.length ? 'files' : 'safe',
      label: 'Previous build',
      bytes: heldUsed,
      ...always,
    });
  if (previous)
    rows.push({
      id: 'previous-identity',
      provider: 'safe',
      label: 'Previous identity',
      bytes: previous.used,
      ...always,
    });
  if (usage.files.sharedCount)
    rows.push({
      id: 'shared',
      provider: 'files',
      count: usage.files.sharedCount,
      unit: 'shared file',
      bytes: usage.files.sharedUsed,
      option: 'removeShared',
      ...choice,
    });
  if (seeds.length)
    rows.push({
      id: 'seeds',
      provider: 'radicle',
      count: seeds.length,
      unit: 'seeded repo',
      option: 'unseed',
      ...choice,
    });
  return {
    key,
    realm: rec.realm,
    scheme: rec.scheme,
    name: rec.manifest?.name || rec.name || key,
    version: rec.manifest?.version || '',
    icon: rec.icon || null,
    signed: Boolean(rec.publicKey),
    remove: {
      rows: rows.map((r) => ({
        ...r,
        providerName: registry.providers[r.provider]?.displayName || r.provider,
      })),
    },
  };
}

/**
 * Remove dApp, asked in the dApps pane (§8.4): the sheet is drawn by the
 * window `sender` belongs to, bound to the tab when a details page asked.
 * **Remove** runs the removal with the two answers the sheet carries;
 * anything else leaves the dapp as it was.
 */
async function requestRemove(sender, key) {
  const model = removeModel(key);
  if (!model) return { ok: false, refused: 'unknown' };
  let answer = null;
  try {
    answer = await promptInTurn(sender, 'remove', model);
  } catch {
    /* timed out, navigated away, or the window went */
  }
  if (answer?.outcome !== 'remove' || !dappsStore.get(key)) return { ok: false, cancelled: true };
  const out = await removeDappWithAnswers(key, {
    removeShared: answer.removeShared === true,
    unseed: answer.unseed === true,
  });
  return { ok: true, removed: true, ...out };
}

function removeDapp(key, { removeShared = false, after = null } = {}) {
  const held = grants.getGrant(key).capabilities.map((c) => c.id);
  const named = logDapp(key);
  const known = Boolean(dappsStore.get(key));
  // Radicle seeds (providers/radicle.md §8): a repository still seeded loses
  // its attribution and becomes user-seeded.
  try {
    const rp = require('../radicle/radicle-permissions');
    for (const rid of seedsOf(key)) rp.removeSeedRecord(rid);
  } catch {
    /* no Radicle store */
  }
  endSubscriptions(key, held);
  let files = null;
  try {
    safeService.removeAll(key);
    files = filesService.removeDapp(key, { removeShared });
  } catch (err) {
    log.warn('[dapps] removing data failed:', err?.message || err);
  }
  shipped.revokeProjected(key, held);
  shipped.disconnectWallet(key);
  grants.remove(key);
  dappsStore.remove(key);
  siteCache.delete(key);
  lastChecked.delete(key);
  heldChecks.delete(key);
  // §6.12, §8.4: the dapp's entries stay in the session log, under the name
  // and key recorded at the time; the removal says what became of its
  // shared files.
  if (known)
    activity.recordChange({
      event: 'dapp-removed',
      dapp: named,
      by: 'user',
      detail: {
        shared: removeShared ? 'removed' : 'kept',
        ...(files && Number.isFinite(files.shared) ? { sharedRemoved: files.shared } : {}),
        ...(after ? { after } : {}),
      },
    });
  emitToKey(key, 'capabilitiesChanged', { enabled: true, capabilities: [] });
  broadcastChanged(key);
  return { files };
}

// ---------------------------------------------------------------------------
// Dispatch (§7)
// ---------------------------------------------------------------------------

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(E.internal('timeout', 'The request timed out')), ms);
      timer.unref?.();
    }),
  ]).finally(() => clearTimeout(timer));
}

function ctxFor(desc) {
  return {
    key: desc.key,
    realm: desc.realm,
    check: (id) => grants.check(desc.key, id),
  };
}

function toBuffer(data) {
  if (typeof data === 'string') return Buffer.from(data, 'utf8');
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof Uint8Array) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (data && data.type === 'Buffer' && Array.isArray(data.data)) return Buffer.from(data.data);
  return null;
}

/** `4900 store_unavailable` when a store is damaged; the lock is not unavailability (calls prompt, §6.11). */
function storeStatus(id, key) {
  const unavailable = { status: 'unavailable', reason: 'store_unavailable' };
  if (id === 'files') return filesService.state() === 'unavailable' ? unavailable : AVAILABLE;
  try {
    if (key && safeService.readable()) safeService.load(key);
    return AVAILABLE;
  } catch {
    return unavailable;
  }
}

const AVAILABLE = { status: 'available' };

// The fixed figures of this build only: the pool cap and the allowance are
// the user's and reach a dapp through files_getQuota behind a grant (§6.2).
const PROVIDER_LIMITS = {
  safe: { bytes: SAFE_LIMITS.BYTES, valueBytes: SAFE_LIMITS.VALUE, keys: SAFE_LIMITS.KEYS },
  files: { fileBytes: LIMITS.FILE },
};

/**
 * `dapp_getProviders` (§7.4). The provider set, versions, methods and limits
 * are facts of this build; `status` and `reason` are the user's state and go
 * to added dapps only (§6.2).
 */
async function providersResult({ withStatus = true, key = null } = {}) {
  const statuses = shipped.providerStatuses(settings());
  const info = (id) => {
    const meta = registry.providers[id];
    const out = {
      id,
      experimental: meta.status !== 'stable',
      version: meta.version,
      methods: registry.providerMethods(id),
    };
    if (PROVIDER_LIMITS[id]) out.limits = { ...PROVIDER_LIMITS[id] };
    if (withStatus) {
      const st = statuses[id] || storeStatus(id, key);
      out.status = st.status;
      if (st.reason) out.reason = st.reason;
    }
    return out;
  };
  return {
    specVersion: SPEC_VERSION,
    host: HOST,
    providers: Object.keys(registry.providers).map(info),
  };
}

async function handleRequest(event, { method, params } = {}) {
  const info = describeSender(event);
  if (!info) throw E.unauthorized('unauthorized');
  const { guest, desc } = info;
  const { key } = desc;
  if (typeof method !== 'string')
    throw E.invalidParams('invalid_params', undefined, 'method is required');
  const p = params === undefined || params === null ? {} : params;
  if (typeof p !== 'object' || Array.isArray(p)) throw E.invalidParams('invalid_params');

  const prefix = method.split('_')[0];
  const retry = (callBudgets[prefix] || callBudgets.dapp).charge(key);
  if (retry !== null) {
    logRateLimited(guest, desc, method, p);
    throw E.rateLimited(retry);
  }
  // Watch the document from its first call, so a navigation during a slow
  // manifest check is seen before any sheet is raised for it.
  docState(guest);
  broker.watch(guest);

  if (method.startsWith('dapp_')) return handleCore(guest, desc, method, p);
  if (method.startsWith('files_')) return handleFiles(guest, desc, method, p);
  if (method.startsWith('safe_')) return handleSafe(guest, desc, method, p);
  throw E.unknownMethod(method);
}

async function handleCore(guest, desc, method, p) {
  const { key } = desc;
  switch (method) {
    case 'dapp_getProviders':
      return providersResult({ withStatus: grants.isAdded(key), key });
    case 'dapp_getCapabilities':
      return grants.getGrant(key);
    case 'dapp_getManifest': {
      await checkSite(desc, guest.session);
      const rec = dappsStore.get(key);
      const cached = siteCache.get(key)?.result;
      const src = rec || (cached?.status === 'ok' ? cached : null);
      if (!src) throw E.unauthorized('no_manifest');
      // §7.4: for an added dapp the record, even while the new build's
      // manifest is missing or invalid (§5.6); `pending` names the unanswered
      // §5 notice so a blocked dapp can say why.
      const out = {
        version: src.manifest?.version || '',
        reference: src.reference || '',
        signed: Boolean(src.publicKey),
        updatePending: rec?.pending?.kind === 'update',
      };
      if (rec?.pending) out.pending = rec.pending.kind;
      if (rec?.pending?.manifest?.version) out.pendingVersion = rec.pending.manifest.version;
      return out;
    }
    case 'dapp_requestCapabilities': {
      if (!Array.isArray(p.capabilities))
        throw E.invalidParams('invalid_params', undefined, 'capabilities must be an array');
      await checkSite(desc, guest.session);
      // §6.4: the create-identity step first, then the sheet; each waits its 300 s.
      await requireIdentity(guest, desc);
      // §5.7: an unanswered notice is answered first, and without a sheet;
      // then, while sealed, the unlock (§6.11).
      const gate = () => {
        const gov = governingManifest(key);
        if (!gov.manifest) throw E.unauthorized(gov.reason);
      };
      gate();
      // A build check held until the unlock has taken effect by now (§5.2).
      if (await requireSessionUnlock(guest, desc)) gate();
      return withTimeout(runConsent(guest, desc, p.capabilities), WRITE_TIMEOUT_MS);
    }
    case 'dapp_getIdentityState':
      return identityStateFor(key);
    case 'dapp_relinquish': {
      await requireSessionUnlock(guest, desc);
      const held = grants.getGrant(key).capabilities.map((c) => c.id);
      let ids = held;
      if (p.capabilities !== undefined) {
        if (!Array.isArray(p.capabilities) || p.capabilities.some((x) => typeof x !== 'string'))
          throw E.invalidParams('invalid_params');
        ids = p.capabilities.filter((id) => held.includes(id));
      }
      if (ids.length) {
        autoApproveGoesWith(key, ids);
        grants.revoke(key, ids);
        shipped.revokeProjected(key, ids, {
          remainingIds: held.filter((id) => !ids.includes(id)),
        });
        endSubscriptions(key, ids);
        logChange('capability-relinquished', key, {
          by: 'dapp',
          detail: { capabilities: ids },
          visit: visitIdFor(guest, key),
        });
        emitCapabilitiesChanged(key);
        broadcastChanged(key);
      }
      return {};
    }
    case 'dapp_cancelJob':
      if (typeof p.jobId !== 'string') throw E.invalidParams('invalid_params');
      await requireSessionUnlock(guest, desc);
      return {};
    case 'dapp_fetch': {
      if (desc.scheme !== 'web3') throw E.unknownMethod(method);
      if (typeof p.url !== 'string') throw E.invalidParams('invalid_params');
      let target;
      try {
        target = new URL(p.url);
      } catch {
        throw E.invalidParams('invalid_params', undefined, 'url is not a URL');
      }
      if (!['bzz:', 'ipfs:', 'ipns:', 'web3:'].includes(target.protocol))
        throw E.invalidParams('invalid_params', undefined, 'scheme not fetchable');
      if (target.protocol === 'web3:') {
        const wait = web3FetchBudget.charge(key);
        if (wait !== null) throw E.rateLimited(wait);
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), READ_TIMEOUT_MS);
      // The request is the main process's own, through the session's
      // handlers; the onchain guard lets it through because it is announced.
      const release = announceMainProcessFetch(target.toString());
      try {
        // Redirects are handed back, never followed: a gateway's 3xx must not
        // aim a dweb fetch at an http origin with the session's cookies.
        const res = await guest.session.fetch(target.toString(), {
          signal: controller.signal,
          cache: 'no-store',
          redirect: 'manual',
        });
        const headers = {};
        res.headers.forEach((v, k) => {
          if (k === 'set-cookie' || k === 'set-cookie2') return;
          headers[k] = v;
        });
        if (target.protocol === 'web3:' && res.status === 451) {
          // The onchain handler's approval gate is the interstitial's to answer.
          return { status: 451, headers: {}, bytes: new Uint8Array(0) };
        }
        const body = await readCapped(res, FETCH_MAX_BYTES);
        if (!body) throw E.invalidParams('payload_too_large', { limit: FETCH_MAX_BYTES });
        return { status: res.status, headers, bytes: new Uint8Array(body) };
      } catch (err) {
        if (err instanceof DappError) throw err;
        if (controller.signal.aborted) throw E.internal('timeout', 'The fetch timed out');
        log.warn('[dapps] dapp_fetch failed:', err?.message || err);
        throw E.internal('io_error', 'The fetch failed');
      } finally {
        release();
        clearTimeout(timer);
      }
    }
    default:
      throw E.unknownMethod(method);
  }
}

const OK = { ok: true };

/** Every capability named; `unauthorized` before `disabled`, as §6.11 orders them. */
function checkAll(key, ids) {
  const failed = ids.map((id) => grants.check(key, id)).filter((r) => !r.ok);
  return failed.find((r) => r.reason === 'unauthorized') || failed[0] || OK;
}

/** Any one of the capabilities named; a paused one says so. */
function checkAny(key, ids) {
  const results = ids.map((id) => grants.check(key, id));
  return (
    results.find((r) => r.ok) || results.find((r) => r.reason === 'disabled') || results[0] || OK
  );
}

/**
 * A gated call refused for want of an identity shows the pane's create
 * identity screen, once per document. The call itself is not held: it has
 * already been refused `no_identity`.
 */
function revealIdentityScreen(guest, desc) {
  const s = docState(guest);
  if (s.identityRevealedEpoch === identityEpoch || s.identityDeclinedEpoch === identityEpoch) return;
  s.identityRevealedEpoch = identityEpoch;
  requireIdentity(guest, desc).catch(() => {});
}

/**
 * The `4100` conditions of a capability-gated call in the order of §6.11,
 * ahead of the lock: `no_manifest`, `unauthorized`, `no_identity`,
 * `update_pending`, `disabled`. `granted` is a `grants.check`-shaped result.
 */
function gateCapabilityCall(desc, granted, guest = null) {
  const { key } = desc;
  const gov = governingManifest(key);
  if (!gov.manifest && gov.reason === 'no_manifest') throw E.unauthorized('no_manifest');
  if (!granted.ok && granted.reason !== 'disabled') throw E.unauthorized('unauthorized');
  if (!identityKeys.getState().exists) {
    if (guest) revealIdentityScreen(guest, desc);
    throw E.unauthorized('no_identity');
  }
  if (!gov.manifest) throw E.unauthorized(gov.reason);
  if (!granted.ok) throw E.unauthorized('disabled');
}

// ---------------------------------------------------------------------------
// Agent custody (§9.2)
// ---------------------------------------------------------------------------

function custodyModel(guest, desc, extra) {
  const rec = dappsStore.get(desc.key);
  return {
    key: desc.key,
    realm: desc.realm,
    scheme: desc.scheme,
    name: rec?.manifest?.name || rec?.name || desc.key,
    version: rec?.manifest?.version || '',
    icon: rec?.icon || null,
    signed: Boolean(rec?.publicKey),
    // The words every prompt for a call shares (SPEC §10.10).
    strings: registry.promptStrings,
    ...extra,
  };
}

/**
 * The details page's **Allow Freedom Agent control**, kept with the dapp's
 * record and on unless the user switched it off. Off: on a tab Freedom Agent
 * holds, every call of this dapp that would raise a custody prompt is refused
 * at once, `4100 agent_custody`, and no prompt is drawn.
 */
function agentControlAllowed(key) {
  return dappsStore.get(key)?.agentControl !== false;
}

/** The refusal for a custody-prompted call on a tab the Agent holds while the dapp's Agent control is off, or null. */
function agentControlRefusal(guest, key) {
  return isAgentPage(guest) && !agentControlAllowed(key) ? E.unauthorized('agent_custody') : null;
}

/** §6.12: safe reads refused by the setting are one entry per document and custody stretch, as a declined prompt is. */
function noteSafeReadRefusedBySetting(guest, desc) {
  const s = docState(guest);
  const epoch = custodyEpoch(guest);
  if (s.agentControlRefused === epoch) return;
  s.agentControlRefused = epoch;
  activity.recordAgent({
    event: 'safe-read',
    group: custodyGroup(guest, desc.key),
    dapp: logDapp(desc.key),
    outcome: 'refused',
    detail: { setting: true },
  });
}

/** The user's standing answer about safe reads on an Agent-held tab: true, false, or null when there is none. */
function safeReadAnswer(guest) {
  const a = docStates.get(guest)?.safeRead;
  return a && a.epoch === custodyEpoch(guest) ? a.allow : null;
}

/** A custody decline already given is checked before the unlock prompt; one still to be asked comes after it (§6.11). */
function refuseDeclinedSafeRead(guest) {
  if (isAgentPage(guest) && safeReadAnswer(guest) === false) throw E.unauthorized('agent_custody');
}

/** The first safe read of a document on a tab Freedom Agent holds; the answer, either way, holds for the document. */
async function custodySafeRead(guest, desc) {
  if (!isAgentPage(guest)) return;
  const off = agentControlRefusal(guest, desc.key);
  if (off) {
    noteSafeReadRefusedBySetting(guest, desc);
    throw off;
  }
  const s = docState(guest);
  if (safeReadAnswer(guest) === null) {
    // Reads that arrive while the prompt is up wait for the one answer.
    if (!s.safeReadPrompt) {
      s.safeReadPrompt = promptInTurn(
        guest,
        'custody-safe-read',
        custodyModel(guest, desc, { words: registry.promptWords('custody', 'safe_get') })
      )
        .then((answer) => {
          s.safeRead = { epoch: custodyEpoch(guest), allow: answer?.outcome === 'allow' };
          // §9.2, §6.12: every answer given for an added dapp on such a tab is recorded.
          if (answer)
            activity.recordAgent({
              event: 'safe-read',
              group: custodyGroup(guest, desc.key),
              dapp: logDapp(desc.key),
              outcome: s.safeRead.allow ? 'allowed' : 'refused',
            });
        })
        .finally(() => {
          s.safeReadPrompt = null;
        });
    }
    await s.safeReadPrompt;
  }
  refuseDeclinedSafeRead(guest);
}

// Auto-approve for the Agent's file writes (the user's call, against §9.2:
// every write on a tab Freedom Agent holds is shown). Two settings, kept
// with the dapp's record beside Agent control: adding files (write,
// writeJson) and copying files. Each holds only for the files:own grant it
// was set under, so a grant withdrawn and given again starts with both off.
// Which prompt offers which is the registry's (`autoApprove` on its entry).
const AGENT_AUTO_KINDS = ['add', 'copy'];

/** `{ add, copy }`: which of the Agent's file writes run unasked for this dapp. */
function agentAutoApprove(key) {
  const a = dappsStore.get(key)?.agentAuto;
  const row = grants.heldRow(key, 'files:own');
  const live =
    Boolean(a) && Boolean(row) && a.grantedAt === row.grantedAt && agentControlAllowed(key);
  return { add: live && a.add === true, copy: live && a.copy === true };
}

/** Sets one of the two; returns whether it is now on. */
function setAgentAutoApprove(key, kind, on, { prompt = false } = {}) {
  if (!AGENT_AUTO_KINDS.includes(kind)) return false;
  const row = grants.heldRow(key, 'files:own');
  if (!dappsStore.get(key) || (on && !row)) return false;
  const now = agentAutoApprove(key);
  if (now[kind] !== Boolean(on)) {
    dappsStore.upsert(key, {
      agentAuto: { ...now, [kind]: Boolean(on), grantedAt: row?.grantedAt ?? null },
    });
    logChange('agent-auto-approve', key, {
      detail: { what: kind, on: Boolean(on), ...(prompt ? { prompt: true } : {}) },
    });
  }
  broadcastChanged(key);
  return agentAutoApprove(key)[kind];
}

/** Both off, said once in the log for each that was on (§5.6, Agent control switched off). */
function clearAgentAutoApprove(key) {
  const now = agentAutoApprove(key);
  for (const kind of AGENT_AUTO_KINDS) if (now[kind]) setAgentAutoApprove(key, kind, false);
}

/**
 * §9.2: the two go with `files:own`. Before that grant is revoked or given
 * up, each that was on is turned off and says so in the log, ahead of the
 * line of what took the grant.
 */
function autoApproveGoesWith(key, ids) {
  if (ids.includes('files:own')) clearAgentAutoApprove(key);
}

/**
 * Turning Auto-approve on from a prompt widens (§6.11): the unlock prompt
 * follows when the vault is locked. False when it was dismissed: the call
 * still runs this once and the setting stays off.
 */
async function unlockedForAutoApprove(guest, desc) {
  try {
    await requireUnlock(guest, desc);
    return true;
  } catch (err) {
    if (err instanceof DappError && err.data?.reason === 'navigated') throw err;
    return false;
  }
}

/** Turns Auto-approve on for a capability a prompt was allowed with it switched on. */
async function autoApproveFromPrompt(guest, desc, id) {
  const { key } = desc;
  if (!(await unlockedForAutoApprove(guest, desc))) return false;
  const row = grants.heldRow(key, id);
  if (!row) return false;
  const was = Boolean(row.alwaysAllow);
  grants.setAlwaysAllow(key, id, true);
  shipped.projectAlwaysAllow(key, id, true);
  if (!was) logChange('always-allow', key, { detail: { id, on: true, prompt: true } });
  emitCapabilitiesChanged(key);
  broadcastChanged(key);
  return true;
}

/**
 * A write on a tab Freedom Agent holds: shown, and Allow runs that one. A
 * file write and a file copy each offer **Auto-approve**, off by default;
 * once it is on for the dapp, those run unasked on such a tab. Resolves
 * `{ auto: true }` for a write Auto-approve answered. The prompt's words are
 * the registry's entry for the write's method (`write.words`).
 */
async function custodyWrite(guest, desc, write) {
  if (!isAgentPage(guest)) return {};
  const { key } = desc;
  const off = agentControlRefusal(guest, key);
  if (off) throw off;
  const words = registry.promptWords('custody', `${write.provider}_${write.action}`);
  const kind = AGENT_AUTO_KINDS.includes(words?.autoApprove) ? words.autoApprove : null;
  if (kind && agentAutoApprove(key)[kind]) return { auto: true };
  const model = custodyModel(guest, desc, {
    write: {
      ...write,
      words,
      ...(kind ? { autoApprove: kind, autoApproveInfo: registry.custodySettings[kind].info } : {}),
    },
  });
  const answer = await promptInTurn(guest, 'custody-write', model);
  if (answer?.outcome !== 'allow') throw E.unauthorized('agent_custody');
  if (kind && answer.autoApprove === true && (await unlockedForAutoApprove(guest, desc)))
    setAgentAutoApprove(key, kind, true, { prompt: true });
  return {};
}

// ---------------------------------------------------------------------------
// Per-call prompts (§6.2)
// ---------------------------------------------------------------------------

/** The per-call capability whose registry row lists `method`, or null. */
function perCallCapabilityFor(provider, method) {
  if (typeof method !== 'string') return null;
  return (
    registry.registry.capabilities.find(
      (c) => c.provider === provider && c.tier === 'per-call' && c.methods.includes(method)
    ) || null
  );
}

const VIEW_TEXT = 240;
const VIEW_VALUE = 2000;
const VIEW_FACTS = 16;
// A signed write is shown whole: what the prompt leaves out is what the page
// could steer unseen. Past this the content is cut and the prompt says so.
const VIEW_CONTENT = 100000;
const clip = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');

/**
 * What a per-call prompt says of one call, or null when the registry has no
 * prompt for the method. The words are the registry's (SPEC §10.10: title,
 * line, action, the action's (i), the rows and their order, the content
 * block's label); the chrome worked the values out of the call's parameters
 * (`view.facts` by label, `view.content`), bounded here for drawing, and
 * named the parameters the call gave (`view.given`). A fact the entry has no
 * row for is not drawn.
 */
function perCallView(view, { method, capability, notOwnSeed }) {
  const v = view && typeof view === 'object' ? view : {};
  const given = (Array.isArray(v.facts) ? v.facts : [])
    .filter((f) => f && typeof f.label === 'string' && typeof f.value === 'string')
    .slice(0, VIEW_FACTS)
    .map((f) => ({
      label: clip(f.label, 40),
      value: clip(f.value, VIEW_VALUE),
      ...(f.mono ? { mono: true } : {}),
    }));
  // Which of the call's parameters it gave, by name: what tells two entries
  // of one method apart (SPEC §12.6, `whenParam`).
  const params = (Array.isArray(v.given) ? v.given : [])
    .filter((name) => typeof name === 'string' && name.length <= 64)
    .slice(0, VIEW_FACTS);
  const words = registry.promptWords('per-call', method, { capability, given: params });
  if (!words) return null;
  const out = {
    title: words.title,
    wants: words.line,
    action: words.action.replace('{method}', clip(method, VIEW_TEXT)),
    // What this one action does, for the Action's (i), and why a hand-seeded
    // unseed always asks (providers/radicle.md §3). An entry without a line
    // has no (i).
    info: [words.info, notOwnSeed ? words.infoWhenSeededByHand : null].filter(Boolean).join(' '),
    facts: words.rows.map((label) => given.find((f) => f.label === label)).filter(Boolean),
  };
  if (words.content && typeof v.content === 'string' && v.content) {
    out.contentLabel = words.content;
    out.content = v.content.slice(0, VIEW_CONTENT);
    out.total = v.content.length;
    out.cut = v.content.length > VIEW_CONTENT;
  }
  return out;
}

/**
 * providers/radicle.md §3: whether the dapp did not seed the repository, which
 * is one with no seed record of this dapp's: the user seeded it by hand, or
 * another dapp did. The registry's entry keeps "seeded by hand" in its name
 * from when the rule covered that case alone.
 */
function notSeededBy(key, rid) {
  try {
    return !require('../radicle/radicle-permissions').listSeeds(key).includes(String(rid || ''));
  } catch {
    return true;
  }
}

/**
 * The prompt for one use of a per-call capability by an added dapp (§6.2):
 * a Swarm publish, feed write, signature or send, a Radicle seed, unseed or
 * signed write. The chrome asks here in place of drawing the provider's
 * shipped approval; a site without a record never reaches this and keeps the
 * shipped screens. The prompt is a table: the provider, the action, the
 * call's own facts and, for a capability eligible for always-allow, an
 * **Auto-approve** row, off by default. Allow with it switched on sets
 * always-allow for that capability of that dapp, exactly as the details page
 * does. Never offered on a tab Freedom Agent holds (§9.2: Allow runs that
 * one), nor for unseeding a repository the dapp did not seed
 * (providers/radicle.md §3).
 */
async function perCallPrompt(guest, desc, { provider, method, view, rid } = {}) {
  const { key } = desc;
  if (!dappsStore.get(key) || !grants.isAdded(key)) throw E.unauthorized('unauthorized');
  const cap = perCallCapabilityFor(provider, method);
  if (!cap) throw E.invalidParams('invalid_params');
  if (!grants.heldRow(key, cap.id)) throw E.unauthorized('unauthorized');
  const agent = Boolean(isAgentPage(guest));
  // Agent control switched off for this dapp: refused at once, no prompt.
  // The chrome records the refusal as it does a declined custody prompt.
  if (agent && !agentControlAllowed(key)) throw E.unauthorized('agent_custody');
  const notOwnSeed = method === 'radicle_unseed' && notSeededBy(key, rid);
  const said = perCallView(view, { method, capability: cap.id, notOwnSeed });
  if (!said) throw E.invalidParams('invalid_params');
  const eligible = registry.alwaysAllowEligible(cap.id) && !agent && !notOwnSeed;
  const model = custodyModel(guest, desc, {
    perCall: {
      provider,
      providerName: registry.providers[provider]?.displayName || provider,
      capability: cap.id,
      method,
      agent,
      seededByHand: notOwnSeed,
      autoApprove: eligible,
      ...(eligible ? { autoApproveInfo: registry.autoApproveInfoOf(cap.id) } : {}),
      ...said,
    },
  });
  docState(guest);
  const answer = await promptInTurn(guest, 'per-call', model);
  if (answer?.outcome !== 'allow') throw E.userRejected('user_rejected');
  const autoApprove =
    eligible && answer.autoApprove === true
      ? await autoApproveFromPrompt(guest, desc, cap.id)
      : false;
  return { approved: true, autoApprove };
}

const PREVIEW_CHARS = 2000;

/**
 * What the prompt shows of a write's content (§9.2): text and JSON from the
 * start, up to PREVIEW_CHARS and marked `cut` when longer; for any other
 * bytes nothing, so the prompt names the type and the size.
 */
function contentPreview(type, data) {
  const text = typeof data === 'string' ? data : null;
  if (text === null && !/^text\/|[+/]json$/i.test(String(type || ''))) return {};
  const buf = text === null ? toBuffer(data) : null;
  const all = text ?? buf?.subarray(0, PREVIEW_CHARS * 4).toString('utf8') ?? '';
  const cut = all.length > PREVIEW_CHARS || Boolean(buf && buf.length > PREVIEW_CHARS * 4);
  // How long the whole text is, where that is known without decoding it all.
  const total = text !== null ? text.length : !cut ? all.length : null;
  return { content: all.slice(0, PREVIEW_CHARS), cut, ...(total === null ? {} : { total }) };
}

function newSubscription(s, provider, filter) {
  const live = [...s.subscriptions.values()].filter((f) => f.provider === provider).length;
  if (live >= MAX_SUBSCRIPTIONS) throw E.invalidParams('too_many_subscriptions');
  const subscriptionId = `sub-${s.nextSub++}`;
  s.subscriptions.set(subscriptionId, { provider, ...filter });
  return { subscriptionId };
}

function endSubscription(s, provider, id) {
  if (typeof id !== 'string' || s.subscriptions.get(id)?.provider !== provider)
    throw E.invalidParams('invalid_subscription');
  s.subscriptions.delete(id);
  return {};
}

// ---------------------------------------------------------------------------
// The Safe provider (providers/safe.md)
// ---------------------------------------------------------------------------

const SAFE_METHODS = new Set(registry.providerMethods('safe'));
const FILES_METHODS = new Set(registry.providerMethods('files'));
// §9.2: the Files calls a tab Freedom Agent holds prompts for, every write.
const FILES_CUSTODY_METHODS = new Set([
  'files_write',
  'files_writeJson',
  'files_delete',
  'files_rename',
  'files_copy',
  'files_setVisibility',
  'files_setPublication',
]);

/** The value as the page shim sends it: JSON already serialised there, or bytes (§4). */
function safeValue(p) {
  if (typeof p.json === 'string') {
    const data = Buffer.from(p.json, 'utf8');
    if (data.length <= SAFE_LIMITS.VALUE) {
      try {
        JSON.parse(p.json);
      } catch {
        throw E.invalidParams('invalid_value');
      }
    }
    return { kind: 'json', data };
  }
  const data = p.bytes === undefined ? null : toBuffer(p.bytes);
  if (!data || typeof p.bytes === 'string') throw E.invalidParams('invalid_value');
  return { kind: 'bytes', data };
}

async function handleSafe(guest, desc, method, p) {
  const { key } = desc;
  if (!SAFE_METHODS.has(method)) throw E.unknownMethod(method);
  if (method === 'safe_getQuota')
    return grants.isAdded(key) ? safeService.quotaFor(key) : quotaShape();
  await checkSite(desc, guest.session);
  gateCapabilityCall(desc, grants.check(key, 'safe:store'), guest);
  const s = docState(guest);
  if (method === 'safe_unsubscribe') return endSubscription(s, 'safe', p.subscriptionId);
  const reads = method === 'safe_get' || method === 'safe_keys';
  if (reads) refuseDeclinedSafeRead(guest);
  // providers/safe.md §9.5: set and delete are recorded with the action and,
  // for a set, the size; never the key. Reads are the dapp's own data.
  const logged = method === 'safe_set' || method === 'safe_delete';
  const base = logged ? { provider: 'safe', action: method, ...answeredBy(guest, key) } : null;
  // Agent control off for this dapp: what would be prompted on this tab is
  // refused before the unlock prompt, so nothing is drawn at all.
  const off = reads || logged ? agentControlRefusal(guest, key) : null;
  if (off) {
    if (reads) noteSafeReadRefusedBySetting(guest, desc);
    else logFailure(guest, key, base, off);
    throw off;
  }
  // A build check held until the first unlock has taken effect by now (§5.2).
  if (await requireUnlock(guest, desc, 'unlocked'))
    gateCapabilityCall(desc, grants.check(key, 'safe:store'), guest);
  if (reads) await custodySafeRead(guest, desc);

  try {
    return await runSafe(guest, desc, method, p, s, base);
  } catch (err) {
    logFailure(guest, key, base, err);
    throw err;
  }
}

async function runSafe(guest, desc, method, p, s, base) {
  const { key } = desc;
  const ctx = { key, realm: desc.realm };
  switch (method) {
    case 'safe_get': {
      const item = safeService.get(ctx, p);
      if (!item) return { item: null };
      const { data, ...facts } = item;
      return facts.kind === 'json'
        ? { item: facts, json: data.toString('utf8') }
        : { item: facts, bytes: new Uint8Array(data) };
    }
    case 'safe_keys':
      return safeService.keys(ctx, p);
    case 'safe_subscribe':
      if (p.prefix !== undefined && typeof p.prefix !== 'string')
        throw E.invalidParams('invalid_params');
      return newSubscription(s, 'safe', { prefix: p.prefix || null });
    case 'safe_set': {
      safeService.requireName(p.key);
      const value = safeValue(p);
      // The action and the size, never the key or the value (§9.2, §10).
      await custodyWrite(guest, desc, { provider: 'safe', action: 'set', size: value.data.length });
      const out = safeService.set(ctx, {
        key: p.key,
        ifMatch: p.ifMatch,
        ifNoneMatch: p.ifNoneMatch,
        ...value,
      });
      logCall(guest, key, { ...base, size: out.size });
      return out;
    }
    case 'safe_delete': {
      safeService.requireName(p.key);
      await custodyWrite(guest, desc, { provider: 'safe', action: 'delete' });
      safeService.delete(ctx, p);
      logCall(guest, key, base);
      return {};
    }
    default:
      throw E.unknownMethod(method);
  }
}

// ---------------------------------------------------------------------------
// The Files provider (providers/files.md)
// ---------------------------------------------------------------------------

/**
 * `files_getQuota` (§8.2): a site without a record gets the host's defaults
 * (§6.2), without opening the store; the pool figures, an oracle on everyone
 * else's adds (N3), need a grant.
 */
function filesQuota(desc) {
  const { key } = desc;
  if (!grants.isAdded(key)) {
    const limit = grants.DEFAULT_ALLOWANCE;
    return { used: 0, limit, free: limit, fileLimit: LIMITS.FILE };
  }
  const holds = grants.heldRow(key, 'files:own') || grants.heldRow(key, 'files:read');
  return filesService.quotaFor(ctxFor(desc), Boolean(holds));
}

/** The grant a Files call needs before anything is opened (§4); the store re-checks against the file. */
function filesGrant(desc, method, p) {
  const { key } = desc;
  const own = (author) => filesService.isOwn({ key }, author);
  switch (method) {
    case 'files_list':
    case 'files_subscribe':
      return grants.check(key, p.author === 'self' ? 'files:own' : 'files:read');
    case 'files_read':
    case 'files_stat':
    case 'files_readJson':
      return checkAny(key, own(p.author) ? ['files:own', 'files:read'] : ['files:read']);
    case 'files_copy':
      return checkAll(key, own(p.from?.author) ? ['files:own'] : ['files:own', 'files:read']);
    case 'files_unsubscribe':
      return checkAny(key, ['files:own', 'files:read']);
    default:
      return grants.check(key, 'files:own');
  }
}

async function handleFiles(guest, desc, method, p) {
  const { key } = desc;
  if (!FILES_METHODS.has(method)) throw E.unknownMethod(method);
  if (method === 'files_getQuota') return filesQuota(desc);
  await checkSite(desc, guest.session);
  gateCapabilityCall(desc, filesGrant(desc, method, p), guest);
  const s = docState(guest);
  if (method === 'files_unsubscribe') return endSubscription(s, 'files', p.subscriptionId);
  // providers/files.md §9.6: what the dapp activity log records of this call.
  const shape = filesLogShape(desc, method, p);
  const base = shape && { ...shape, ...(shape.fold ? { via: 'grant' } : answeredBy(guest, key)) };
  // Agent control off for this dapp: a write, which this tab would prompt
  // for, is refused before the unlock prompt (§9.2: Files reads are not prompted).
  const off = FILES_CUSTODY_METHODS.has(method) ? agentControlRefusal(guest, key) : null;
  if (off) {
    logFailure(guest, key, base, off);
    throw off;
  }
  // A build check held until the first unlock has taken effect by now (§5.2).
  if (await requireUnlock(guest, desc, 'unsealed'))
    gateCapabilityCall(desc, filesGrant(desc, method, p), guest);

  try {
    return await runFiles(guest, desc, method, p, s, base);
  } catch (err) {
    logFailure(guest, key, base, err);
    throw err;
  }
}

async function runFiles(guest, desc, method, p, s, base) {
  const { key } = desc;
  const ctx = ctxFor(desc);
  /**
   * A write, with its target and what the provider's table adds (§9.6).
   * `mark` is the resulting mark: calls fold only while it stays the same.
   */
  const logged = (out, call = {}) => {
    logCall(guest, key, { ...base, target: out.name, ...call });
    return out;
  };
  /** A read that reached another author's shared file: folded per type, never named. */
  const loggedRead = (entry, author, size) => {
    if (base)
      logCall(guest, key, {
        ...base,
        fileType: entry.type,
        file: `${author}/${entry.name}`,
        author,
        ...(size === null ? {} : { size }),
      });
  };
  const write = async (action, extra) => {
    const { auto } = await custodyWrite(guest, desc, { provider: 'files', action, ...extra });
    // The log says who answered: Auto-approve, not the user at a prompt.
    if (auto && base) base.via = 'always-allow';
  };
  /** The dapp's own file of that name as it stands now, or null when there is none. */
  const ownFile = (name) => {
    try {
      return filesService.stat(ctx, { name }) || null;
    } catch {
      return null;
    }
  };
  const markOf = (name) => ownFile(name)?.visibility || null;
  /**
   * The mark a written file will carry, for its prompt (providers/files.md
   * §9.7): the one the call names, else the mark of the file it replaces,
   * else `shared`.
   */
  const markAfter = (name, visibility) => visibility || markOf(name) || 'shared';
  const existed = (name) => Boolean(ownFile(name));
  /**
   * For a write's prompt: the size of the file it would replace (§9.2), where
   * there is one. A call that asks to fail on an existing file replaces none.
   */
  const replacing = (name, ifNoneMatch) => {
    const size = ifNoneMatch === undefined ? ownFile(name)?.size : null;
    return Number.isFinite(size) ? { replaces: size } : {};
  };

  switch (method) {
    case 'files_list': {
      const out = filesService.list(ctx, p);
      if (base) logCall(guest, key, base);
      return out;
    }
    case 'files_stat': {
      const out = filesService.stat(ctx, p);
      loggedRead(out, p.author, null);
      return out;
    }
    case 'files_subscribe': {
      const q = filesService.checkQuery(p);
      const out = newSubscription(s, 'files', q);
      if (base) logCall(guest, key, base);
      return out;
    }
    case 'files_read': {
      const { entry } = filesService.locate(ctx, p.author, p.name);
      chargeRead(key, entry.size);
      const out = await withTimeout(filesService.read(ctx, p), READ_TIMEOUT_MS);
      loggedRead(entry, p.author, out.bytes.byteLength);
      return {
        ...out,
        bytes: new Uint8Array(out.bytes.buffer, out.bytes.byteOffset, out.bytes.byteLength),
      };
    }
    case 'files_readJson': {
      const { entry } = filesService.locate(ctx, p.author, p.name);
      chargeRead(key, entry.size);
      const out = await withTimeout(filesService.readJson(ctx, p), READ_TIMEOUT_MS);
      loggedRead(entry, p.author, entry.size);
      return out;
    }
    case 'files_write': {
      // Size is judged before the bytes are copied or charged: nothing over
      // the largest per-file cap is ever handed to the store.
      const size = byteLengthOf(p.data);
      if (size === null)
        throw E.invalidParams(
          'invalid_params',
          undefined,
          'data must be a string, Uint8Array, ArrayBuffer or Blob'
        );
      if (size > LIMITS.FILE) throw E.quota('file_too_large', LIMITS.FILE, size);
      filesService.requireName(p.name);
      filesService.requireVisibility(p.visibility);
      await write('write', {
        target: p.name,
        ...replacing(p.name, p.ifNoneMatch),
        type: p.type,
        size,
        mark: markAfter(p.name, p.visibility),
        ...contentPreview(p.type, p.data),
      });
      await offerStorage(guest, desc, ctx, p.name, size);
      chargeWrite(key, size);
      const data = toBuffer(p.data);
      const over = existed(p.name);
      const out = await withTimeout(filesService.write(ctx, { ...p, data }), WRITE_TIMEOUT_MS);
      return logged(out, {
        size: out.size,
        mark: out.visibility,
        detail: { mark: out.visibility, overwritten: over },
      });
    }
    case 'files_writeJson': {
      let text;
      try {
        text = JSON.stringify(p.value);
      } catch {
        text = undefined;
      }
      const size = typeof text === 'string' ? Buffer.byteLength(text, 'utf8') : 0;
      filesService.requireName(p.name);
      filesService.requireVisibility(p.visibility);
      await write('write', {
        target: p.name,
        ...replacing(p.name, p.ifNoneMatch),
        type: 'application/json',
        size,
        mark: markAfter(p.name, p.visibility),
        ...contentPreview('application/json', text || ''),
      });
      await offerStorage(guest, desc, ctx, p.name, size);
      const over = existed(p.name);
      const out = await withTimeout(filesService.writeJson(ctx, p), WRITE_TIMEOUT_MS);
      return logged(out, {
        size: out.size,
        mark: out.visibility,
        detail: { mark: out.visibility, overwritten: over },
      });
    }
    case 'files_delete': {
      const before = filesService.stat(ctx, { name: p.name });
      await write('delete', { target: before.name, size: before.size, mark: before.visibility });
      const out = filesService.delete(ctx, p);
      logged(before, { size: before.size });
      return out;
    }
    case 'files_rename': {
      await write('rename', { source: p.from, target: p.to });
      const out = await withTimeout(filesService.rename(ctx, p), READ_TIMEOUT_MS);
      return logged(out, { detail: { from: p.from } });
    }
    case 'files_copy': {
      // The byte budget is charged on the source's size before anything is
      // written, so an over-budget call changes nothing; a copy that then
      // fails gives the charge back.
      if (!p.from || typeof p.from !== 'object' || !p.to || typeof p.to !== 'object')
        throw E.invalidParams('invalid_params');
      const src = filesService.locate(ctx, p.from.author, p.from.name);
      const { size } = src.entry;
      const source = src.own ? src.entry.name : `${src.author}/${src.entry.name}`;
      await write('copy', {
        source,
        target: p.to.name,
        ...replacing(p.to.name, p.ifNoneMatch),
        type: src.entry.type,
        size,
        // An own source's mark goes with the copy unless the call names one.
        mark: p.visibility || (src.own ? src.entry.visibility : markAfter(p.to.name)),
      });
      await offerStorage(guest, desc, ctx, p.to.name, size);
      chargeRead(key, size);
      chargeWrite(key, size, () => byteBudget.refund(key, size));
      let out;
      try {
        out = await withTimeout(filesService.copy(ctx, p), WRITE_TIMEOUT_MS);
      } catch (err) {
        byteBudget.refund(key, size);
        writeBudget.refund(key, size);
        throw err;
      }
      return logged(out, {
        size: out.size,
        mark: out.visibility,
        detail: { mark: out.visibility, source: { author: src.author, name: src.entry.name } },
      });
    }
    case 'files_setVisibility': {
      filesService.requireVisibility(p.visibility);
      await write('setVisibility', {
        target: p.name,
        mark: p.visibility,
        markFrom: markOf(p.name),
      });
      const out = filesService.setVisibility(ctx, p);
      return logged(out, { mark: out.visibility, detail: { mark: out.visibility } });
    }
    case 'files_setPublication': {
      await write('setPublication', { target: p.name, detail: `${p.provider}: ${p.ref}` });
      return logged(filesService.setPublication(ctx, p), {
        detail: { provider: String(p.provider), ref: String(p.ref) },
      });
    }
    default:
      throw E.unknownMethod(method);
  }
}

/** The presets the storage prompt offers (providers/files.md §8.8): above the allowance, up to the cap, and enough for the write. */
function storagePresets(info) {
  return [...new Set([...grants.ALLOWANCE_PRESETS, info.cap])]
    .filter((b) => b > info.allowance && b <= info.cap && b >= info.needed)
    .sort((a, b) => a - b);
}

/**
 * providers/files.md §8.8: a write over the dapp's allowance does not fail at
 * once when raising the allowance would let it through. Resolves when the
 * write may go to the store (nothing to ask, the user set a preset, or no
 * prompt is due and the store will answer `4300` itself); throws `4300
 * dapp_quota` when the user declined, the prompt timed out or the decline is
 * cached for this document. No prompt on a tab Freedom Agent holds.
 */
async function offerStorage(guest, desc, ctx, name, size) {
  if (isAgentPage(guest)) return;
  const info = filesService.storagePromptFor(ctx, name, size);
  if (!info) return;
  const s = docState(guest);
  if (s.storageDeclined) throw E.quota('dapp_quota', info.allowance, info.needed);
  const at = lastUserGestureAt(guest);
  if (typeof at !== 'number' || Date.now() - at > STORAGE_GESTURE_WINDOW_MS) return;
  const presets = storagePresets(info);
  if (!presets.length) return;
  const rec = dappsStore.get(desc.key);
  const model = {
    key: desc.key,
    realm: desc.realm,
    scheme: desc.scheme,
    name: rec?.manifest?.name || rec?.name || desc.key,
    version: rec?.manifest?.version || '',
    icon: rec?.icon || null,
    signed: Boolean(rec?.publicKey),
    fileName: name,
    size,
    allowance: info.allowance,
    used: info.used,
    needed: info.needed,
    cap: info.cap,
    presets,
    words: registry.promptWords('storage', 'files_write'),
    strings: registry.promptStrings,
  };
  let answer;
  try {
    answer = await broker.request(guest, 'storage', model);
  } catch (err) {
    // Another prompt holds the sheet: nothing was asked, the store answers.
    if (err instanceof DappError && err.data?.reason === 'sheet_busy') return;
    if (err instanceof DappError && err.data?.reason === 'navigated') throw err;
    s.storageDeclined = true;
    throw E.quota('dapp_quota', info.allowance, info.needed);
  }
  const bytes = Number(answer?.bytes);
  if (answer?.outcome === 'set' && presets.includes(bytes)) {
    // Raising a figure is a widening action (§6.11): the unlock prompt
    // follows the storage prompt; a dismissed unlock is the same 4300.
    try {
      await requireUnlock(guest, desc);
    } catch (err) {
      if (err instanceof DappError && err.data?.reason === 'navigated') throw err;
      s.storageDeclined = true;
      throw E.quota('dapp_quota', info.allowance, info.needed);
    }
    // The user set a figure, not a grant: nothing is recorded beyond it.
    grants.setAllowance(desc.key, bytes);
    logChange('allowance-changed', desc.key, {
      detail: { from: info.allowance, to: bytes, prompt: true },
    });
    broadcastChanged(desc.key);
    return;
  }
  s.storageDeclined = true;
  throw E.quota('dapp_quota', info.allowance, info.needed);
}

function byteLengthOf(data) {
  if (typeof data === 'string') return Buffer.byteLength(data, 'utf8');
  if (Buffer.isBuffer(data) || data instanceof Uint8Array) return data.byteLength;
  if (data instanceof ArrayBuffer) return data.byteLength;
  if (data && data.type === 'Buffer' && Array.isArray(data.data)) return data.data.length;
  return null;
}

/** Charges the per-key read budget (providers/files.md §4.1). */
function chargeRead(key, bytes) {
  const retry = byteBudget.charge(key, bytes);
  if (retry !== null) throw E.rateLimited(retry);
}

/** Charges the per-key write budget; `undo` runs when the charge is refused. */
function chargeWrite(key, bytes, undo) {
  const retry = writeBudget.charge(key, bytes);
  if (retry !== null) {
    if (undo) undo();
    throw E.rateLimited(retry);
  }
}

// The explorer and the pane show live figures: a dapp's writes reach them
// through one broadcast per key per half second at most.
const dataChangedTimers = new Map();
function noteDataChanged(key) {
  if (dataChangedTimers.has(key)) return;
  const t = setTimeout(() => {
    dataChangedTimers.delete(key);
    broadcastChanged(key);
  }, 500);
  t.unref?.();
  dataChangedTimers.set(key, t);
}

/** Revocation ends the dapp's subscriptions under each capability, in every tab (§6.10). */
function endSubscriptions(key, revokedIds) {
  for (const guest of guestsForKey(key)) {
    const s = docStates.get(guest);
    if (!s) continue;
    for (const [id, f] of s.subscriptions) {
      const needs = f.provider === 'safe' ? 'safe:store' : f.self ? 'files:own' : 'files:read';
      if (revokedIds.includes(needs)) s.subscriptions.delete(id);
    }
  }
}

// ---------------------------------------------------------------------------
// Views for the chrome and the internal pages
// ---------------------------------------------------------------------------

function usageFor(key) {
  return {
    files: {
      ...filesService.usageFor(key),
      // The allowance chooser never offers a preset above the cap (providers/files.md §8.8).
      poolCap: grants.getPoolCap(),
    },
    safe: safeService.quotaFor(key),
  };
}

function tileFor(rec) {
  const grant = grants.getGrant(rec.key);
  return {
    key: rec.key,
    realm: rec.realm,
    scheme: rec.scheme,
    origin: rec.origin,
    name: rec.manifest?.name || rec.name || rec.key,
    version: rec.manifest?.version || '',
    icon: rec.icon || null,
    signed: Boolean(rec.publicKey),
    enabled: grant.enabled,
    pending: rec.pending ? rec.pending.kind : null,
    // SPEC §10.3: the "needs a newer Freedom" badge.
    needsNewerHost: needsNewerHost(rec.manifest),
    minSpecVersion: rec.manifest?.minSpecVersion || null,
    addedAt: rec.addedAt,
    capabilityCount: grant.capabilities.length,
    usage: usageFor(rec.key),
    // §10.1, §10.3: the dapp's state away from its tab (null: no mark).
    state: grants.isAdded(rec.key) ? markFor(rec.key) : null,
  };
}

// ---------------------------------------------------------------------------
// The state of a tab and of a dapp away from its tab (§10.1; dapp-state.js)
// ---------------------------------------------------------------------------

/** §12.4: the display name of a provider the dapp holds a grant under that is unavailable, or null. */
function unavailableProviderFor(key) {
  const held = new Set(grants.getGrant(key).capabilities.map((c) => registry.providerOf(c.id)));
  if (!held.size) return null;
  let statuses;
  try {
    statuses = shipped.providerStatuses(settings()) || {};
  } catch {
    statuses = {};
  }
  for (const id of Object.keys(registry.providers)) {
    if (!held.has(id)) continue;
    const st = statuses[id] || storeStatus(id, key);
    if (st.status === 'unavailable') return registry.providers[id].displayName || id;
  }
  return null;
}

/** What §10.1's table reads of a dapp's record, whichever tab it is in. */
function recordFacts(key) {
  const rec = dappsStore.get(key);
  const identity = identityKeys.getState();
  const added = Boolean(rec) && grants.isAdded(key);
  return {
    dapp: Boolean(rec),
    added,
    identityExists: identity.exists,
    sealed: identity.exists && identity.sealed,
    pending: rec?.pending ? rec.pending.kind : null,
    needsNewerHost: needsNewerHost(rec?.manifest),
    minSpecVersion: rec?.manifest?.minSpecVersion || null,
    paused: added && grants.getGrant(key).enabled === false,
    unavailableProvider: added ? unavailableProviderFor(key) : null,
  };
}

/** Whether `guest`'s tab has a prompt waiting for an answer (§6.7). */
function promptWaitingFor(guest) {
  const pendingPrompt = broker.pendingForHost(guest.hostWebContents?.id);
  return Boolean(pendingPrompt && pendingPrompt.guestId === guest.id);
}

/**
 * §10.1 "Away from its tab": the state of an added dapp over the dapp and
 * every open tab of it, or null when it has none there (open in no tab, and
 * nothing else true of it).
 */
function markFor(key, guests = guestsForKey(key)) {
  const mark = resolveMark({
    ...recordFacts(key),
    connected: guests.length > 0 && isConnected(key),
    promptWaiting: guests.some(promptWaitingFor),
    agentHolds: guests.some((g) => isAgentPage(g)),
  });
  return mark && { id: mark.id, colour: mark.colour, label: mark.label };
}

function siteStateForGuest(guest) {
  const desc = describeGuest(guest);
  // §10.1: any other site is grey, and has no label in the address bar.
  if (!desc) return { kind: 'none', state: resolveState({}) };
  const rec = dappsStore.get(desc.key);
  const cached = siteCache.get(desc.key);
  const grant = grants.getGrant(desc.key);
  const added = Boolean(rec) && grants.isAdded(desc.key);
  const identity = identityKeys.getState();
  const promptWaiting = promptWaitingFor(guest);
  const base = {
    key: desc.key,
    realm: desc.realm,
    scheme: desc.scheme,
    origin: desc.origin,
    promptWaiting,
    identity,
  };
  // What is true of this tab beyond the record (§10.1).
  const tabFacts = { promptWaiting, agentHolds: Boolean(isAgentPage(guest)) };
  if (rec) {
    return {
      ...base,
      kind: 'dapp',
      added,
      enabled: grant.enabled,
      name: rec.manifest?.name || rec.name,
      version: rec.manifest?.version || '',
      icon: rec.icon,
      signed: Boolean(rec.publicKey),
      needsNewerHost: needsNewerHost(rec.manifest),
      minSpecVersion: rec.manifest?.minSpecVersion || null,
      pending: rec.pending ? rec.pending.kind : null,
      capabilities: grant.capabilities,
      manifestCapabilityIds: rec.capabilityIds || [],
      usage: usageFor(desc.key),
      state: resolveState({
        ...recordFacts(desc.key),
        ...tabFacts,
        connected: isConnected(desc.key),
      }),
    };
  }
  // A dapp scheme or a `dev:` origin with no valid manifest (yet): grey.
  if (!cached) return { ...base, kind: 'loading', state: resolveState(tabFacts) };
  const r = cached.result;
  if (r.status !== 'ok')
    return {
      ...base,
      kind: 'not-dapp',
      manifestStatus: r.status,
      errors: r.errors || null,
      state: resolveState(tabFacts),
    };
  return {
    ...base,
    kind: 'dapp',
    added: false,
    enabled: true,
    name: r.manifest.name,
    version: r.manifest.version,
    icon: r.icon,
    signed: Boolean(r.publicKey),
    needsNewerHost: needsNewerHost(r.manifest),
    minSpecVersion: r.manifest?.minSpecVersion || null,
    pending: null,
    capabilities: [],
    manifestCapabilityIds: r.capabilityIds,
    unknownProviders: r.unknownProviders,
    state: resolveState({
      ...tabFacts,
      dapp: true,
      added: false,
      identityExists: identity.exists,
      needsNewerHost: needsNewerHost(r.manifest),
      minSpecVersion: r.manifest?.minSpecVersion || null,
    }),
  };
}

/**
 * The details page's provider sections (§10.4): one for every provider the
 * manifest declares or under which the dapp holds a grant or data, in
 * registry order, then the declared providers this host does not have.
 */
function sectionsFor(rec, grant) {
  const { key } = rec;
  const heldById = new Map(grant.capabilities.map((c) => [c.id, c]));
  const declared = Object.keys(rec.manifest?.capabilities || {});
  const usage = usageFor(key);
  const swarm = shipped.swarmDetails(key);
  const radicle = shipped.radicleDetails(key);
  const data = {
    safe: safeSection(key, usage.safe),
    files: { usage: usage.files },
    swarm: { swarm, published: publishedFilesOf(key, 'swarm') },
    radicle: { radicle },
  };
  const hasData = {
    safe: usage.safe.count > 0 || data.safe.held.length > 0 || Boolean(data.safe.previous),
    files:
      usage.files.sharedCount > 0 || usage.files.privateCount > 0 || usage.files.heldCount > 0,
    swarm: Boolean(
      swarm?.identity || swarm?.feeds?.length || swarm?.publishHistory?.length
    ),
    radicle: Boolean(radicle?.seeds?.length),
  };
  const known = Object.keys(registry.providers);
  const unknown = declared.filter((id) => !known.includes(id)).sort();
  const out = [];
  for (const id of [...known, ...unknown]) {
    const meta = registry.providers[id];
    const names = Object.keys(rec.manifest?.capabilities?.[id] || {});
    const ids = new Set(names.map((n) => `${id}:${n}`));
    for (const c of grant.capabilities) if (c.id.startsWith(`${id}:`)) ids.add(c.id);
    if (!ids.size && !hasData[id]) continue;
    out.push({
      id,
      name: meta?.displayName || id,
      experimental: Boolean(meta) && meta.status !== 'stable',
      // The details page draws a tile for a provider the dapp holds something
      // under: a grant, or data.
      holds: grant.capabilities.some((c) => c.id.startsWith(`${id}:`)) || Boolean(hasData[id]),
      // Whether a permission of this provider is switched on now. The page
      // greys the tile of a provider that has none: what it shows is data and
      // switched-off rows.
      active: grant.capabilities.some((c) => c.id.startsWith(`${id}:`) && Boolean(c.enabled)),
      rows: [...ids].map((capId) => {
        const held = heldById.get(capId) || null;
        return {
          ...consentRowFor(capId, manifestRowFor(rec.manifest, capId), held?.scope, held),
          enabled: held ? held.enabled : false,
        };
      }),
      ...data[id],
    });
  }
  return out;
}

/** How many of the dapp's files carry a publication record of `provider` (providers/files.md §8.6). */
function publishedFilesOf(key, provider) {
  try {
    return filesService
      .userList(isDevKey(key) ? 'dev' : 'web')
      .filter((f) => f.author === key && f.publications && f.publications[provider]).length;
  } catch {
    return 0;
  }
}

/**
 * The details page's Permissions list: one row per capability the dapp holds
 * and per capability the user switched off on that page (grants-store `off`),
 * in registry order. `on` is the row's switch. A row switched off is granted
 * again from the page only while the governing manifest still declares it.
 */
function permissionRows(rec, grant) {
  const held = new Map(grant.capabilities.map((c) => [c.id, c]));
  const off = new Map(grants.offRows(rec.key).map((o) => [o.id, o]));
  const out = [];
  for (const cap of registry.registry.capabilities) {
    const h = held.get(cap.id) || null;
    const o = h ? null : off.get(cap.id) || null;
    const mrow = manifestRowFor(rec.manifest, cap.id);
    if (!h && !(o && mrow)) continue;
    out.push({
      ...consentRowFor(cap.id, mrow, h?.scope || o?.scope, h),
      on: Boolean(h && h.enabled),
      grantable: Boolean(h) || !rec.pending,
    });
  }
  return out;
}

/** providers/safe.md §9.2: usage always; keys, kinds and sizes while unlocked, never values. */
function safeSection(key, usage) {
  let items = null;
  let unavailable = false;
  try {
    items = safeService.userItems(key);
  } catch {
    unavailable = true;
  }
  return {
    usage,
    items,
    unavailable,
    locked: !vaultOpen('unlocked'),
    held: safeService.heldFor(key),
    previous: safeService.previousIdentity(key),
  };
}

/**
 * One safe value as text for the clipboard (**copy** on the details page): a
 * JSON value as compact JSON, a JSON string as its text, bytes as base64.
 */
function safeValueText({ kind, data }) {
  if (kind !== 'json') return data.toString('base64');
  const text = data.toString('utf8');
  try {
    const value = JSON.parse(text);
    return typeof value === 'string' ? value : JSON.stringify(value);
  } catch {
    // Stored as JSON: copied as it is kept.
    return text;
  }
}

/**
 * §4.2, **Author URLs**: for each of a recorded manifest's addresses, whether
 * the host opens it. A `source` that is a Radicle RID is no URL of the
 * author's: it opens the host's repository page (providers/radicle.md §9.2).
 */
function authorUrlsOpened(rec) {
  const m = rec.manifest || {};
  const opens = (url) => Boolean(url) && opensAuthorUrl(url, { dev: isDevKey(rec.key) });
  return {
    homepage: opens(m.homepage),
    source: opens(m.source),
    author: opens(m.author?.url),
    releaseNote: opens(m.releaseNote?.url),
  };
}

function detailsFor(key) {
  const rec = dappsStore.get(key);
  if (!rec) return null;
  const grant = grants.getGrant(key);
  return {
    ...tileFor(rec),
    description: rec.manifest?.description || '',
    homepage: rec.manifest?.homepage || null,
    // §10.4: the approved build's release note, when it has one.
    releaseNote: releaseNoteOf(rec.manifest),
    source: rec.manifest?.source || null,
    author: rec.manifest?.author || null,
    // §4.2: which of the author's URLs the host opens. Another is shown as
    // text and never opened.
    opens: authorUrlsOpened(rec),
    reference: rec.reference,
    publicKey: rec.publicKey,
    sections: sectionsFor(rec, grant),
    permissions: permissionRows(rec, grant),
    // On unless the user switched it off for this dapp (§9.2).
    agentControl: agentControlAllowed(key),
    // The two Auto-approve boxes under it: the Agent's file adds and copies.
    agentAutoApprove: agentAutoApprove(key),
    // The three settings' labels and help (SPEC §9.2).
    agentSettings: registry.custodySettings,
    wallet: shipped.walletConnection(key),
    seeds: seedsOf(key),
    // §10.4: the dapp's entries since it was last added or its list last
    // cleared, grouped by visit; the entries themselves stay in the store.
    activity: activity.dappActivity(key, Math.max(rec.addedAt || 0, rec.logClearedAt || 0)),
    pendingModel: pendingModel(key),
    identity: identityKeys.getState(),
  };
}

/**
 * §6.11, §10.7: before the first unlock of a session every dApps surface
 * shows the unlock screen and nothing else: no list, figure or control.
 */
function surfacesSealed() {
  return vaultSealed();
}

/**
 * §10.7: why the dApps surfaces are closed, or null while they are open.
 * `no_identity` while no vault exists (the create identity screen), `locked`
 * before the first unlock of a session (the unlock screen). Either way no
 * list, figure or control is reachable, the narrowing ones included.
 */
function surfacesClosed() {
  if (!identityKeys.getState().exists) return 'no_identity';
  return surfacesSealed() ? 'locked' : null;
}

/** §10.8: the development realm's own figures, kept out of every summary count. */
function devSummary(devCount) {
  let files = { poolUsed: 0, poolCount: 0 };
  try {
    files = filesService.summary('dev');
  } catch {
    /* the development pool cannot be read: nothing to show for it */
  }
  let safe;
  try {
    safe = safeService.totalUsed('dev');
  } catch {
    safe = 0;
  }
  return {
    count: devCount,
    poolUsed: files.poolUsed,
    poolCount: files.poolCount,
    safeUsed: safe,
    used: files.poolUsed + safe,
  };
}

function summary() {
  const identity = identityKeys.getState();
  // §10.7: the create identity screen, then the unlock screen, and nothing else.
  if (!identity.exists) return { noIdentity: true, sealed: false, identity };
  if (surfacesSealed()) return { sealed: true, identity };
  const recs = dappsStore.list();
  const web = recs.filter((r) => !isDevKey(r.key));
  const files = filesService.summary('web');
  return {
    // §10.2: the Summary's three figures.
    added: web.length,
    safeTotal: safeService.totalUsed('web'),
    poolUsed: files.poolUsed,
    poolCap: files.poolCap,
    devCount: recs.length - web.length,
    dev: devSummary(recs.length - web.length),
    agent: grants.getAgentAccess(),
    identity,
    store: filesService.state(),
    previousIdentity: filesService.previousIdentity(),
    dapps: listForPane(recs),
    dismissedNotes: uiStore.dismissedNotes(),
    colours: STATE_COLOURS,
    settings: {
      developerRealm: devRealmOn(),
    },
  };
}

/** Whether the added dapp `key` is connected (§10.1): enabled, no notice waiting, the vault unlocked once this session. */
function isConnected(key) {
  const rec = dappsStore.get(key);
  return (
    Boolean(rec) &&
    grants.isAdded(key) &&
    grants.getGrant(key).enabled &&
    !rec.pending &&
    vaultOpen('unsealed')
  );
}

/**
 * §10.2: the pane's list, by name, `dev:` dapps among the rest. Each row
 * carries the dapp's state away from its tab (`state`, null for an added
 * dapp open in no tab with nothing else true of it) and `connected` while it
 * is connected in an open tab.
 */
function listForPane(recs) {
  const open = new Map();
  for (const wc of webContents.getAllWebContents()) {
    if (wc.isDestroyed() || wc.getType() !== 'webview') continue;
    const d = describeGuest(wc);
    if (!d) continue;
    if (!open.has(d.key)) open.set(d.key, []);
    open.get(d.key).push(wc);
  }
  return recs
    .filter((r) => grants.isAdded(r.key))
    .map((r) => ({
      key: r.key,
      realm: r.realm,
      name: r.manifest?.name || r.name || r.key,
      icon: r.icon || null,
      connected: open.has(r.key) && isConnected(r.key),
      state: markFor(r.key, open.get(r.key) || []),
    }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
}

/** A session of the log with each row's dapp as it stands now: its icon, and whether it is still added. */
function decorateSession(view) {
  if (!view) return null;
  const facts = new Map();
  const factsOf = (key) => {
    if (!facts.has(key)) {
      const rec = dappsStore.get(key);
      facts.set(key, { icon: rec?.icon || null, added: Boolean(rec), realm: isDevKey(key) ? 'dev' : 'web' });
    }
    return facts.get(key);
  };
  return {
    ...view,
    rows: view.rows.map((r) => (r.dapp ? { ...r, dapp: { ...r.dapp, ...factsOf(r.dapp.key) } } : r)),
  };
}

let lastProviders = null;

/** Emits `providersChanged` to every added dapp's documents when a provider's status or reason moved (§7.5). */
async function notifyProvidersChanged() {
  const result = await providersResult();
  const snapshot = JSON.stringify(result.providers.map((p) => [p.id, p.status, p.reason || null]));
  if (lastProviders === null) {
    lastProviders = snapshot;
    return;
  }
  if (snapshot === lastProviders) return;
  lastProviders = snapshot;
  for (const wc of webContents.getAllWebContents()) {
    const desc = describeGuest(wc);
    if (desc && grants.isAdded(desc.key)) sendEvent(wc, 'providersChanged', result);
  }
}

function guestById(id) {
  try {
    const wc = webContents.fromId(Number(id));
    return wc && !wc.isDestroyed() ? wc : null;
  } catch {
    return null;
  }
}

async function chooseFolder(sender, title) {
  const win = BrowserWindow.fromWebContents(sender);
  const { canceled, filePaths } = await dialog.showOpenDialog(win || undefined, {
    title,
    properties: ['openDirectory', 'createDirectory'],
  });
  return canceled || !filePaths?.[0] ? null : filePaths[0];
}

/** Runs an export into a folder the user picks; the gates come before the dialog. */
async function runExport(sender, { title, folder, gate, write }) {
  const refusal = await gate();
  if (refusal) return { ok: false, refused: refusal.reason };
  const parent = await chooseFolder(sender, title);
  if (!parent) return { ok: false, canceled: true };
  try {
    const dir = dappExport.freshFolder(parent, folder);
    return { ok: true, exported: await write(dir) };
  } catch (err) {
    log.warn('[dapps] export failed:', err?.message || err);
    return { ok: false, error: toWire(err) };
  }
}

/** Files need the vault unsealed; a safe needs it unlocked (§6.11). */
const gateUnsealed = (sender, label) => () =>
  vaultOpen('unsealed') ? null : gateWidening(sender, label);
const gateUnlocked = (sender, label) => () => gateWidening(sender, label);

const fileReaders = (realm, items = [], held = []) => [
  ...items.map((f) => ({ read: () => filesService.userRead(realm, f.author, f.name) })),
  ...held.map((f) => ({
    read: () => filesService.userReadHeld(realm, f.owner, f.id),
    extra: { previousBuildOf: f.owner },
  })),
];

/** Everything the dapp holds, for the removal confirm (§8.4). */
async function writeDappExport(dir, key, realm) {
  let n = 0;
  const safes = [['safe', safeService.userValues(key)]];
  for (const h of safeService.heldFor(key))
    safes.push([`safe from a previous build ${h.id}`, safeService.heldValues(key, h.id)]);
  for (const [name, values] of safes)
    if (values.length) n += dappExport.writeSafe(path.join(dir, name), values);
  const items = filesService.userList(realm).filter((f) => f.author === key);
  const held = filesService.userListHeld(realm).filter((f) => f.owner === key);
  if (items.length || held.length)
    n += await dappExport.writeFiles(path.join(dir, 'files'), fileReaders(realm, items, held));
  return n;
}

// ---------------------------------------------------------------------------
// IPC registration
// ---------------------------------------------------------------------------

function registerDappsIpc(deps = {}) {
  settingsStore = deps.settingsStore || require('../settings-store');
  if (deps.isPrivateWebContents) isPrivateWebContents = deps.isPrivateWebContents;
  else {
    try {
      isPrivateWebContents = require('../private/private-windows').isPrivateWebContents;
    } catch {
      /* keep default */
    }
  }
  // §6.12: a visit is split at the moment a hold begins or ends.
  stopHoldListener?.();
  stopHoldListener = null;
  const onHold = (guest) => {
    const key = visits.get(guest)?.key;
    splitVisitOnHold(guest);
    if (key) noteDataChanged(key);
  };
  if (deps.isAgentPage) {
    isAgentPage = deps.isAgentPage;
    custodyEpoch = deps.custodyEpoch || custodyEpoch;
    stopHoldListener = deps.onCustodyChanged?.(onHold) || null;
  } else {
    try {
      const custody = require('../wallet/agent-tab-custody');
      ({ isAgentPage, custodyEpoch } = custody);
      stopHoldListener = custody.onCustodyChanged(onHold);
    } catch {
      /* keep default */
    }
  }

  notifyProvidersChanged().catch(() => {});

  // --- page-facing -------------------------------------------------------
  ipcMain.on('dapp:inject-info', (event) => {
    const info = describeSender(event);
    if (!info) {
      event.returnValue = { inject: false };
      return;
    }
    event.returnValue = { inject: true, web3: info.desc.scheme === 'web3', key: undefined };
    // §6.12: a document of an added, connected dapp is a visit from its load.
    endVisit(info.guest);
    syncVisits();
    // A load: resolve the site in the background so the pane and the indicator know.
    checkSite(info.desc, info.guest.session, { navigation: true }).catch((err) =>
      log.warn('[dapps] checkSite failed:', err?.message || err)
    );
  });

  ipcMain.handle('dapp:request', async (event, payload) => {
    try {
      const result = await handleRequest(event, payload || {});
      return { result };
    } catch (err) {
      if (!(err instanceof DappError)) log.warn('[dapps] request failed:', err?.stack || err);
      if (err?.code === 4900) notifyProvidersChanged().catch(() => {});
      return { error: toWire(err) };
    }
  });

  // --- chrome and internal pages ---------------------------------------
  ipcMain.handle('dapps:site-state', async (event, tabWebContentsId) => {
    const guest = guestById(tabWebContentsId);
    if (!guest) return { kind: 'none' };
    const desc = describeGuest(guest);
    if (desc && !dappsStore.get(desc.key)) {
      // Not yet checked, or the last check could not reach the origin: look again.
      const cached = siteCache.get(desc.key);
      if (!cached || (cached.result.status === 'unresolved' && Date.now() - cached.at > 5000)) {
        await checkSite(desc, guest.session).catch(() => {});
      }
    }
    return siteStateForGuest(guest);
  });

  ipcMain.handle('dapps:add', async (event, tabWebContentsId) => {
    const guest = guestById(tabWebContentsId);
    const desc = guest && describeGuest(guest);
    if (!desc) return { error: toWire(E.invalidParams('invalid_params')) };
    try {
      await checkSite(desc, guest.session);
      const gov = governingManifest(desc.key);
      if (!gov.manifest) throw E.unauthorized(gov.reason);
      const requested = gov.capabilityIds.map((id) => ({ id }));
      const grant = await runConsent(guest, desc, requested, { fromPane: true });
      return { result: grant };
    } catch (err) {
      return { error: toWire(err) };
    }
  });

  // providers/swarm.md §4, providers/radicle.md §4: a shipped `requestAccess`
  // from a dapp with a record opens the unified sheet with that provider's
  // rows; the connection follows from a ticked row, never from the shipped
  // connect prompt, so the two stores cannot disagree.
  // §6.11: the Swarm and Radicle chrome paths ask here before an added dapp's
  // call that needs the connection, so the unlock prompt comes first while
  // the vault is sealed, through the same broker as a window.dapp call (bound
  // to its tab, drawn over the dApps pane). Main refuses the call itself if
  // it arrives sealed (shippedCallRefusal).
  ipcMain.handle('dapps:await-unseal', async (event, tabWebContentsId) => {
    const guest = guestById(tabWebContentsId);
    const desc = guest && describeGuest(guest);
    if (!desc || guest.hostWebContents?.id !== event.sender.id) return {};
    try {
      docState(guest);
      broker.watch(guest);
      await requireSessionUnlock(guest, desc);
      return {};
    } catch (err) {
      return { error: toWire(err) };
    }
  });
  // §6.11: a Swarm feed or signing write of an added dapp needs the vault
  // open now, not only unsealed: the unlock prompt comes in place of the
  // call's own prompt, through the same broker; a dismissal is `4100 locked`.
  ipcMain.handle('dapps:await-unlock', async (event, tabWebContentsId) => {
    const guest = guestById(tabWebContentsId);
    const desc = guest && describeGuest(guest);
    if (!desc || guest.hostWebContents?.id !== event.sender.id) return {};
    try {
      docState(guest);
      broker.watch(guest);
      // Agent control off for this dapp: the write's own prompt is refused
      // without being drawn, so no unlock prompt comes before it either.
      if (agentControlRefusal(guest, desc.key)) return {};
      if (grants.isAdded(desc.key)) await requireUnlock(guest, desc);
      return {};
    } catch (err) {
      return { error: toWire(err) };
    }
  });

  ipcMain.handle(
    'dapps:request-provider-rows',
    async (event, { tabWebContentsId, provider } = {}) => {
      const guest = guestById(tabWebContentsId);
      const desc = guest && describeGuest(guest);
      if (!desc || !['swarm', 'radicle'].includes(provider))
        return { error: toWire(E.invalidParams('invalid_params')) };
      try {
        return { result: await requestProviderRows(guest, desc, provider) };
      } catch (err) {
        return { error: toWire(err) };
      }
    }
  );

  // §6.12: a per-call prompt of a shipped provider that the user refused.
  // The chrome draws those prompts, so it reports the refusal; main names
  // the dapp from the tab and the target from the provider's own table.
  ipcMain.handle(
    'dapps:shipped-refused',
    (event, { tabWebContentsId, provider, method, params } = {}) => {
      const guest = guestById(tabWebContentsId);
      const desc = guest && describeGuest(guest);
      if (!desc || guest.hostWebContents?.id !== event.sender.id) return false;
      if (!['swarm', 'radicle'].includes(provider) || typeof method !== 'string') return false;
      let shape;
      try {
        const mod =
          provider === 'swarm'
            ? require('../swarm/swarm-provider-ipc')
            : require('../radicle/radicle-provider-ipc');
        shape = mod.activityShape(method, params && typeof params === 'object' ? params : {});
      } catch {
        shape = null;
      }
      if (!shape) return false;
      recordShippedActivity(desc.key, provider, method, {
        ...(shape.target === undefined ? {} : { target: shape.target }),
        outcome: 'refused',
        via: isAgentPage(guest) ? 'custody' : 'prompt',
        guestId: tabWebContentsId,
      });
      return true;
    }
  );

  // §6.2: one use of a per-call capability by an added dapp. The chrome's
  // Swarm and Radicle paths ask here in place of their shipped approval
  // screens; main names the dapp from the tab and decides what the prompt
  // may offer.
  ipcMain.handle(
    'dapps:per-call-prompt',
    async (event, { tabWebContentsId, provider, method, view, rid } = {}) => {
      const guest = guestById(tabWebContentsId);
      const desc = guest && describeGuest(guest);
      if (!desc || guest.hostWebContents?.id !== event.sender.id)
        return { error: toWire(E.invalidParams('invalid_params')) };
      try {
        return { result: await perCallPrompt(guest, desc, { provider, method, view, rid }) };
      } catch (err) {
        return { error: toWire(err) };
      }
    }
  );

  ipcMain.handle('dapps:prompt-answer', (event, { token, answer } = {}) =>
    broker.answer(token, answer, event?.sender?.id)
  );

  // §6.11, §10.7: before the first unlock of a session no list, figure or
  // control of a dApps surface is reachable, the narrowing ones included.
  // §10.7: while no identity vault exists it is the same, behind the create
  // identity screen: what a deleted vault left is listed again once one exists.
  const SEALED = Object.freeze({ ok: false, refused: 'locked', sealed: true });
  const NO_IDENTITY = Object.freeze({ ok: false, refused: 'no_identity', noIdentity: true });
  const surface = (
    channel,
    fn,
    sealedValue = SEALED,
    noIdentityValue = sealedValue === SEALED ? NO_IDENTITY : sealedValue
  ) =>
    ipcMain.handle(channel, (event, ...args) => {
      const closed = surfacesClosed();
      if (!closed) return fn(event, ...args);
      return closed === 'locked' ? sealedValue : noIdentityValue;
    });
  const fromPage = (event) => event?.sender?.getType?.() === 'webview';

  ipcMain.handle('dapps:summary', () => summary());
  // The chrome keeps the added keys for the shipped prompt screens; a page gets nothing while sealed.
  ipcMain.handle('dapps:list', (event) =>
    surfacesClosed() && fromPage(event) ? [] : dappsStore.list().map(tileFor)
  );
  surface(
    'dapps:get',
    async (event, key) => {
      const d = detailsFor(key);
      // The Wallet tile names the account and the chain (§6.14); the wallet's own records say which.
      if (d?.wallet && shipped.walletAccount) d.wallet = (await shipped.walletAccount(key)) || d.wallet;
      // The Swarm tile's Feed identity: no feed of the identity gave its address, so the vault derives it.
      const feedIdentity = d?.sections?.find((s) => s.id === 'swarm')?.swarm?.identity;
      if (feedIdentity && !feedIdentity.address && shipped.swarmIdentityAddress) {
        feedIdentity.address = await shipped.swarmIdentityAddress(key);
      }
      return d;
    },
    null
  );
  surface('dapps:pending-model', (event, key) => pendingModel(key), null);
  surface('dapps:resolve-pending', async (event, { key, outcome, rows } = {}) => {
    // §6.11: approving a notice or re-adding after a key change grants.
    if (outcome === 'approve' || outcome === 'readd') {
      const gate = await gateWidening(event.sender, 'Approve the update');
      if (gate) return { ok: false, refused: gate.reason };
    }
    return resolvePending(key, outcome, rows || []);
  });

  // §6.11: the surface actions that grant or widen prompt for unlock when
  // pressed; the narrowing ones never do.
  ipcMain.handle('dapps:identity-state', () => identityKeys.getState());
  ipcMain.handle('dapps:request-unlock', async (event, label) => {
    const gate = await gateWidening(event.sender, typeof label === 'string' ? label : 'Unlock');
    return { ...identityKeys.getState(), refused: gate ? gate.reason : null };
  });
  // §10.7: Create identity on a page's create identity screen. The onboarding
  // is the chrome's, so the page's window is asked to open it, as a dapp's
  // request is (§6.4); the answer is the vault's state once it is closed.
  ipcMain.handle('dapps:request-identity', async (event) => {
    if (!identityKeys.getState().exists) {
      try {
        await promptInTurn(
          event.sender,
          'create-identity',
          { name: 'dApps', surface: true },
          () => identityKeys.getState().exists
        );
      } catch {
        /* timed out, or the window went */
      }
    }
    const st = identityKeys.getState();
    return { ...st, refused: st.exists ? null : 'no_identity' };
  });
  // Standing info notes the user dismissed (a small X on the note), kept per
  // profile; **Dismissed messages → Restore** in the pane brings them back.
  // Not gated: they say nothing of any dapp, and a note may sit on a prompt.
  ipcMain.handle('dapps:notes', () => uiStore.dismissedNotes());
  ipcMain.handle('dapps:dismiss-note', (event, id) => {
    const out = uiStore.dismissNote(id);
    broadcastChanged(null);
    return out;
  });
  ipcMain.handle('dapps:restore-notes', () => {
    const out = uiStore.restoreNotes();
    broadcastChanged(null);
    return out;
  });
  surface('dapps:set-enabled', async (event, { key, enabled } = {}) => {
    if (enabled) {
      const gate = await gateWidening(event.sender, 'Resume the dApp');
      if (gate) return refused(key, grants.getGrant(key), gate);
    }
    const was = grants.getGrant(key).enabled;
    grants.setEnabled(key, enabled);
    if (!enabled) shipped.disconnectWallet(key);
    if (was !== Boolean(enabled)) logChange(enabled ? 'dapp-resumed' : 'dapp-paused', key);
    emitCapabilitiesChanged(key);
    broadcastChanged(key);
    return grants.getGrant(key);
  });
  surface('dapps:set-capability-enabled', async (event, { key, id, enabled } = {}) => {
    if (enabled) {
      const gate = await gateWidening(event.sender, 'Resume a capability');
      if (gate) return refused(key, grants.getGrant(key), gate);
    }
    const was = grants.heldRow(key, id)?.enabled;
    grants.setCapabilityEnabled(key, id, enabled);
    if (was !== undefined && was !== Boolean(enabled))
      logChange(enabled ? 'capability-resumed' : 'capability-paused', key, { detail: { id } });
    emitCapabilitiesChanged(key);
    broadcastChanged(key);
    return grants.getGrant(key);
  });
  surface('dapps:set-always-allow', async (event, { key, id, on } = {}) => {
    if (!registry.alwaysAllowEligible(id)) return grants.getGrant(key);
    if (on) {
      const gate = await gateWidening(event.sender, 'Turn on Auto-approve');
      if (gate) return refused(key, grants.getGrant(key), gate);
    }
    const was = grants.heldRow(key, id)?.alwaysAllow;
    grants.setAlwaysAllow(key, id, on);
    shipped.projectAlwaysAllow(key, id, on);
    if (was !== undefined && Boolean(was) !== Boolean(on))
      logChange('always-allow', key, { detail: { id, on: Boolean(on) } });
    emitCapabilitiesChanged(key);
    broadcastChanged(key);
    return grants.getGrant(key);
  });
  surface('dapps:revoke', (event, { key, ids } = {}) => {
    const held = grants.getGrant(key).capabilities.map((c) => c.id);
    const list = (ids || []).filter((id) => held.includes(id));
    autoApproveGoesWith(key, list);
    grants.revoke(key, list);
    shipped.revokeProjected(key, list, {
      remainingIds: held.filter((id) => !list.includes(id)),
    });
    endSubscriptions(key, list);
    if (list.length) logChange('capability-revoked', key, { detail: { capabilities: list } });
    emitCapabilitiesChanged(key);
    broadcastChanged(key);
    return grants.getGrant(key);
  });
  // The details page's permission switch. Off revokes the grant now and the
  // page keeps the row; on grants it again directly, with the scope it had,
  // within what the governing manifest declares, and with no sheet. On is
  // open only to a capability the user switched off there (or one that is
  // held and paused); it widens, so the unlock prompt comes first (§6.11).
  surface('dapps:set-capability', async (event, { key, id, on } = {}) => {
    const rec = dappsStore.get(key);
    if (!rec || !grants.isAdded(key) || !registry.isKnownCapability(id))
      return grants.getGrant(key);
    const held = grants.heldRow(key, id);
    if (!on) {
      if (!held) return grants.getGrant(key);
      const before = grants.getGrant(key).capabilities.map((c) => c.id);
      grants.switchOff(key, id);
      shipped.revokeProjected(key, [id], { remainingIds: before.filter((x) => x !== id) });
      endSubscriptions(key, [id]);
      logChange('capability-revoked', key, { detail: { capabilities: [id] } });
      emitCapabilitiesChanged(key);
      broadcastChanged(key);
      return grants.getGrant(key);
    }
    if (held && held.enabled !== false) return grants.getGrant(key);
    const off = grants.offRows(key).find((o) => o.id === id) || null;
    if (!held && !off) return refused(key, grants.getGrant(key), { reason: 'unauthorized' });
    const gov = governingManifest(key);
    if (!held && (!gov.manifest || !manifestRowFor(gov.manifest, id)))
      return refused(key, grants.getGrant(key), { reason: gov.reason || 'unauthorized' });
    const gate = await gateWidening(event.sender, 'Turn on a permission');
    if (gate) return refused(key, grants.getGrant(key), gate);
    if (held) {
      grants.setCapabilityEnabled(key, id, true);
      logChange('capability-resumed', key, { detail: { id } });
    } else {
      const rows = [{ id, scope: scopeFor(gov, id, off.scope), alwaysAllow: false }];
      grants.setCapabilities(key, rows);
      shipped.projectGrants(key, rows);
      logChange('capability-granted', key, { detail: { capabilities: [id] } });
    }
    emitCapabilitiesChanged(key);
    broadcastChanged(key);
    return grants.getGrant(key);
  });
  // The details page's **Allow Freedom Agent control**, kept with the dapp's
  // record. Turning it back on lets the Agent's tabs prompt again: it widens.
  // `auto` names one of the two Auto-approve boxes under it instead ('add'
  // or 'copy'); turning one on widens too. Switching control off clears both.
  surface('dapps:set-agent-control', async (event, { key, on, auto } = {}) => {
    const rec = dappsStore.get(key);
    if (!rec) return { ok: false };
    const state = () => ({
      agentControl: agentControlAllowed(key),
      agentAutoApprove: agentAutoApprove(key),
    });
    if (auto !== undefined && auto !== null) {
      if (!AGENT_AUTO_KINDS.includes(auto) || !agentControlAllowed(key)) return { ok: false, ...state() };
      if (on) {
        const gate = await gateWidening(event.sender, 'Turn on Auto-approve');
        if (gate) return refused(key, { ok: false, ...state() }, gate);
      }
      setAgentAutoApprove(key, auto, Boolean(on));
      return { ok: true, ...state() };
    }
    const was = agentControlAllowed(key);
    if (on && !was) {
      const gate = await gateWidening(event.sender, registry.custodySettings.control.label);
      if (gate) return refused(key, { ok: false, ...state() }, gate);
    }
    if (was !== Boolean(on)) {
      if (!on) clearAgentAutoApprove(key);
      dappsStore.upsert(key, { agentControl: Boolean(on) });
      logChange('agent-control', key, { detail: { on: Boolean(on) } });
    }
    broadcastChanged(key);
    return { ok: true, ...state() };
  });
  surface('dapps:remove', (event, { key, removeShared, unseed } = {}) =>
    removeDappWithAnswers(key, { removeShared: Boolean(removeShared), unseed: Boolean(unseed) })
  );
  // §8.4: Remove dApp is asked in the pane. A details page (or the pane's own
  // key-change warning) asks its window for the sheet; the removal happens
  // here on Remove, with the answers the sheet carries.
  surface('dapps:request-remove', (event, key) => requestRemove(event.sender, key));
  // §6.12: a control the user used in a provider's section of a details page
  // (Unseed), or on the repository's row in freedom://files (Delete).
  surface('dapps:radicle-unseed', async (event, { key, rid } = {}) => {
    const n = await unseedRepos(key, [rid]);
    if (n === 1)
      logChange('provider-control', key, { detail: { provider: 'radicle', action: 'unseed', target: rid } });
    broadcastChanged(key);
    return { ok: n === 1 };
  });
  const exported = (key, what) => (out) => {
    if (out?.ok) logChange('data-exported', key, { detail: { what, items: out.exported } });
    return out;
  };
  // §8.4: the removal confirm's export; a safe with anything in it needs the unlock.
  surface('dapps:export', (event, key) => {
    const rec = dappsStore.get(key);
    if (!rec) return { ok: false };
    const hasSafe = safeService.quotaFor(key).count > 0 || safeService.heldFor(key).length > 0;
    const gate = hasSafe ? gateUnlocked : gateUnsealed;
    return runExport(event.sender, {
      title: 'Export dApp data to a folder',
      folder: key,
      gate: gate(event.sender, 'Export dApp data'),
      write: (dir) => writeDappExport(dir, key, rec.realm === 'dev' ? 'dev' : 'web'),
    }).then(exported(key, 'dapp'));
  });

  // providers/safe.md §9.2: the Safe section's controls.
  surface('dapps:safe-export', (event, { key, heldId } = {}) =>
    runExport(event.sender, {
      title: 'Export a safe to a folder',
      folder: `${key} safe`,
      gate: gateUnlocked(event.sender, 'Export a safe'),
      write: (dir) =>
        dappExport.writeSafe(
          dir,
          heldId ? safeService.heldValues(key, heldId) || [] : safeService.userValues(key)
        ),
    }).then(exported(key, heldId ? 'held-safe' : 'safe'))
  );
  // **copy** on a key of the details page's Safe tile. Main writes the
  // clipboard itself, so the value never travels to the page: the answer is
  // the key's kind and size alone. Like the export it needs the vault
  // unlocked (§6.11); the sender policy opens it to the dApps pages only, and
  // a dApp's own page reaches its values through `safe_get`, under its grant.
  surface('dapps:safe-copy', async (event, { key, name } = {}) => {
    if (!dappsStore.get(key)) return { ok: false };
    const gate = await gateWidening(event.sender, 'Copy a safe value');
    if (gate) return { ok: false, refused: gate.reason };
    try {
      const item = safeService.get({ key }, { key: name });
      if (!item) return { ok: false, missing: true };
      await clipboard.writeText(safeValueText(item));
      // A value that left the safe by the user's hand is in the log, as a
      // deletion is: its kind and size, never its key (providers/safe.md §9.5).
      logChange('safe-copied', key, { detail: { kind: item.kind, size: item.size } });
      return { ok: true, kind: item.kind, size: item.size };
    } catch (err) {
      return { ok: false, error: toWire(err) };
    }
  });
  /** A surface action that changes stored data: what it did is a change entry (§6.12), `note(args)` its event and detail. */
  const changing =
    (fn, note) =>
    (event, args = {}) => {
      try {
        const out = fn(args);
        if (out !== false && note) {
          // One entry, or several where one act is recorded as more than one kind.
          for (const n of [note(args, out)].flat())
            if (n) logChange(n.event, n.key || null, { detail: n.detail, fold: Boolean(n.fold) });
        }
        broadcastChanged(args?.key || null);
        return { ok: out !== false };
      } catch (err) {
        return { ok: false, error: toWire(err) };
      }
    };
  // A safe value the user deletes is recorded without its key (providers/safe.md §9.5).
  const safeDeleted = (what) => ({ key }) => ({ event: 'safe-deleted', key, detail: { what } });
  surface(
    'dapps:safe-delete',
    changing(({ key, name }) => safeService.deleteKey(key, name) !== null, safeDeleted('value'))
  );
  surface('dapps:safe-delete-all', changing(({ key }) => safeService.deleteAll(key), safeDeleted('all')));
  surface(
    'dapps:safe-delete-held',
    changing(({ key, id }) => safeService.deleteHeld(key, id), safeDeleted('previous-build'))
  );
  surface(
    'dapps:safe-purge-previous',
    changing(({ key }) => safeService.purgePreviousIdentity(key), safeDeleted('previous-identity'))
  );

  // §6.12, §10.2, §10.9: the session log, in the pane and on its own page.
  surface('dapps:log-session', () => decorateSession(activity.currentSession()), null);
  surface('dapps:log-sessions', () => activity.sessions().map(decorateSession), []);
  // Clear on the log page deletes the whole store; it is not gated by the lock.
  surface('dapps:log-clear', () => {
    for (const guest of [...visits.keys()]) endVisit(guest);
    const ok = activity.clearAll();
    broadcastChanged(null);
    return { ok };
  });
  // Export on the log page: the store as JSON lines, one entry a line, to a
  // file the user picks. Like Clear it is not gated by the lock.
  surface('dapps:log-export', async (event) => {
    const lines = activity.exportLines();
    const win = BrowserWindow.fromWebContents(event.sender);
    const { canceled, filePath } = await dialog.showSaveDialog(win || undefined, {
      title: 'Export the activity log',
      defaultPath: `freedom-session-log-${new Date().toISOString().slice(0, 10)}.jsonl`,
      filters: [{ name: 'JSON lines', extensions: ['jsonl'] }],
    });
    if (canceled || !filePath) return { ok: false, canceled: true };
    try {
      await fs.promises.writeFile(filePath, lines.map((l) => `${l}\n`).join(''), 'utf8');
    } catch (err) {
      log.warn('[dapps] log export failed:', err?.message || err);
      return { ok: false, error: toWire(err) };
    }
    logChange('data-exported', null, { detail: { what: 'log', items: lines.length } });
    broadcastChanged(null);
    return { ok: true, exported: lines.length };
  });
  // Clear on a details page empties that page's list only: the entries stay
  // in the session log, and no entry folds across this moment.
  surface('dapps:clear-activity', (event, key) => {
    if (!dappsStore.get(key)) return false;
    dappsStore.upsert(key, { logClearedAt: Date.now() });
    activity.breakFolds(key);
    logChange('activity-cleared', key);
    broadcastChanged(key);
    return true;
  });
  surface('dapps:wipe-dev', () => {
    const keys = dappsStore.wipeDev();
    grants.wipeDev();
    safeService.wipeDev();
    filesService.wipeDev();
    for (const k of keys) {
      siteCache.delete(k);
      heldChecks.delete(k);
    }
    // §10.8: the development realm's entries go from the log store too.
    for (const [guest, v] of [...visits]) if (isDevKey(v.key)) endVisit(guest);
    activity.removeDev(isDevKey);
    logChange('dev-wiped', null, { detail: { dapps: keys.length } });
    broadcastChanged(null);
    return keys;
  });
  surface('dapps:set-agent-access', async (event, patch) => {
    const turnsOn = Boolean(patch?.read?.enabled) || Boolean(patch?.add?.enabled);
    if (turnsOn) {
      const gate = await gateWidening(event.sender, 'Freedom Agent shared access');
      if (gate) return refused(null, grants.getAgentAccess(), gate);
    }
    const before = grants.getAgentAccess();
    grants.setAgentAccess(patch || {});
    const after = grants.getAgentAccess();
    // §6.12: Freedom Agent's shared read and add switches turned on or off.
    for (const which of ['read', 'add']) {
      if (Boolean(before[which]?.enabled) !== Boolean(after[which]?.enabled))
        activity.recordAgent({
          event: 'switch',
          detail: { switch: which, on: Boolean(after[which]?.enabled) },
        });
    }
    broadcastChanged(null);
    return after;
  });

  // `providersChanged` (§7.5, §12.4): a provider's standing follows settings
  // (the identity wallet, Radicle for the profile) and the Files store.
  if (typeof settingsStore.onSettingsChanged === 'function') {
    settingsStore.onSettingsChanged(() => {
      notifyProvidersChanged().catch(() => {});
    });
  }
  surface('dapps:disconnect-wallet', (event, key) => {
    const had = Boolean(shipped.walletConnection(key));
    shipped.disconnectWallet(key);
    if (had && dappsStore.get(key)) logChange('wallet-disconnected', key);
    broadcastChanged(key);
    return true;
  });
  ipcMain.handle('dapps:canonical-url', (event, key) => dappsStore.get(key)?.origin || null);

  // --- freedom://files ------------------------------------------------------
  surface('dapps:files-list', async () => {
    const out = {
      state: filesService.state(),
      identity: identityKeys.getState(),
      summary: filesService.summary('web'),
      // §10.5, §10.8: the development pool's usage, shown beside the pool's.
      devSummary: devSummary(dappsStore.list().filter((r) => isDevKey(r.key)).length),
      items: [],
      held: [],
      gone: {},
    };
    if (out.state !== 'open') return { ...out, ok: false };
    try {
      for (const realm of ['web', 'dev']) {
        out.items.push(...filesService.userList(realm).map((f) => ({ ...f, realm })));
        out.held.push(...filesService.userListHeld(realm).map((f) => ({ ...f, realm })));
      }
      // A file's author that is no longer an added dapp was one once: the pool takes files from no one else.
      // Every dapp the user removed is named with them: what a node holds of one is listed under it, and
      // the page hears of a removal here, at once, not when the nodes are next asked.
      out.gone = {
        ...goneAuthors(dappsStore.removedKeys()),
        ...goneAuthors(out.items.map((f) => f.author), { once: true }),
      };
      return { ...out, ok: true };
    } catch (err) {
      return { ...out, ok: false, error: toWire(err) };
    }
  }, { ok: false, sealed: true, state: 'sealed', items: [], held: [], gone: {} }, {
    ok: false,
    noIdentity: true,
    state: 'no-identity',
    items: [],
    held: [],
    gone: {},
  });
  // §10.5 slot 1: what the user's nodes hold now. The page asks when it opens
  // and when it regains focus; each node is asked then, and nothing is kept.
  surface('dapps:files-nodes', () => nodeFolders(), { folders: [], gone: {} });
  const realmOf = (f) => (f?.realm === 'dev' ? 'dev' : 'web');
  // §6.12: what the user did to files in the explorer, folded by action. The
  // entry names the dapp when every file was one added dapp's.
  const oneDapp = (authors) => {
    const keys = [...new Set(authors)];
    return keys.length === 1 && dappsStore.get(keys[0]) ? keys[0] : null;
  };
  surface(
    'dapps:files-delete',
    changing(
      ({ items = [], held = [] }) => {
        for (const f of items) filesService.userDelete(realmOf(f), f.author, f.name);
        for (const f of held) filesService.userDeleteHeld(realmOf(f), f.owner, f.id);
      },
      // A previous build's file is recorded as one, apart from the files of
      // the dapp's own: the two never fold together (§6.12, §10.5).
      ({ items = [], held = [] }) => [
        items.length
          ? {
              event: 'files-deleted',
              key: oneDapp(items.map((f) => f.author)),
              detail: { files: items.length },
              fold: true,
            }
          : null,
        held.length
          ? {
              event: 'files-deleted',
              key: oneDapp(held.map((f) => f.owner)),
              detail: { files: held.length, from: 'previous-build' },
              fold: true,
            }
          : null,
      ]
    )
  );
  surface('dapps:files-export', (event, { items = [], held = [] } = {}) =>
    runExport(event.sender, {
      title: 'Export files to a folder',
      folder: 'Freedom files',
      gate: gateUnsealed(event.sender, 'Export files'),
      write: (dir) =>
        dappExport.writeFiles(
          dir,
          ['web', 'dev'].flatMap((realm) =>
            fileReaders(
              realm,
              items.filter((f) => realmOf(f) === realm),
              held.filter((f) => realmOf(f) === realm)
            )
          )
        ),
    }).then(exported(null, 'files'))
  );
  // A file's own row in the explorer: **Publish to Swarm** and **Copy**. Both
  // hand the file out in the clear, as an export does, so both are behind
  // the export's gate, and neither takes or answers a filesystem path.
  const namesFile = (f) => f && typeof f.author === 'string' && typeof f.name === 'string';
  const readForUser = (f) => (namesFile(f) ? filesService.userRead(realmOf(f), f.author, f.name) : null);
  const entryForUser = (f) => (namesFile(f) ? filesService.entryOf(realmOf(f), f.author, f.name) : null);
  // **Publish to Swarm**: a plaintext copy is staged for freedom://publish
  // (plain-copies.js) and the page is answered the id that names it, which
  // only the publish page can redeem, once. Nothing is uploaded here: the
  // publish page shows the file and waits for Publish. A private window
  // cannot publish (publish-service.js), so nothing is staged from one.
  // Only a file in Shared is published: the page offers it nowhere else, and
  // a private file is refused here whatever asks, before its bytes are read.
  surface('dapps:files-stage-publish', async (event, target = {}) => {
    if (isPrivateWebContents(event?.sender)) return { ok: false, refused: 'private_window' };
    const gate = await gateUnsealed(event.sender, 'Publish a file')();
    if (gate) return { ok: false, refused: gate.reason };
    try {
      if (entryForUser(target)?.visibility === 'private') return { ok: false, refused: 'private' };
      const r = await readForUser(target);
      if (!r) return { ok: false, missing: true };
      const id = plainCopies.stage({
        bytes: r.bytes,
        name: r.entry.name,
        type: r.entry.type,
        author: r.entry.author,
        realm: realmOf(target),
        cid: r.entry.cid,
        page: PUBLISH_PAGE,
      });
      return { ok: true, id };
    } catch (err) {
      log.warn('[dapps] staging a file to publish failed:', err?.message || err);
      return { ok: false, error: toWire(err) };
    }
  });
  // **Copy**: the file itself goes on the system clipboard, to be pasted
  // into a file manager. Main writes the copy and the clipboard, so neither
  // the bytes nor a path reach the page; the copy stays until the next Copy
  // or the quit, since the clipboard holds a reference to it. Where the
  // platform cannot take a file the answer is a refusal, never the file's
  // text. A file that left the pool by the user's hand is in the log.
  surface('dapps:files-copy', async (event, target = {}) => {
    const gate = await gateUnsealed(event.sender, 'Copy a file')();
    if (gate) return { ok: false, refused: gate.reason };
    let copy = null;
    try {
      const r = await readForUser(target);
      if (!r) return { ok: false, missing: true };
      copy = plainCopies.clipboardCopy({ bytes: r.bytes, name: r.entry.name });
      if (!(await writeFileToClipboard(copy.path))) {
        copy.drop();
        return { ok: false, refused: 'clipboard_unavailable' };
      }
      copy.keep();
      logChange('file-copied', oneDapp([r.entry.author]), {
        detail: { name: r.entry.name, size: r.entry.size, mark: r.entry.visibility },
      });
      broadcastChanged(null);
      return { ok: true, name: r.entry.name, size: r.entry.size };
    } catch (err) {
      copy?.drop();
      log.warn('[dapps] copying a file failed:', err?.message || err);
      return { ok: false, error: toWire(err) };
    }
  });
  // The plaintext copies made for those two never outlive the app.
  if (typeof app?.on === 'function') app.on('will-quit', () => plainCopies.clear());
  /**
   * **Copy to Shared** (§10.5): a copy of a dapp's private file, of a file
   * held from a previous build or of the one file a Swarm entry is, added
   * to Shared with author `user` as **Add** would add it. The original is
   * left as it is and its dapp is told nothing. A private file's content
   * becomes readable by other dapps, so that needs the vault unlocked
   * (§6.11); a file read from the node needs the pool open. Nothing of the
   * development realm is copied into the user's pool (§10.8).
   */
  surface('dapps:files-copy-to-shared', async (event, target = {}) => {
    const from = target.from === 'held' ? 'held' : target.from === 'swarm' ? 'swarm' : 'file';
    if (from !== 'swarm' && realmOf(target) === 'dev') return { ok: false, refused: 'development' };
    const label = 'Copy a file to Shared';
    const gate = await (from === 'swarm' ? gateUnsealed : gateUnlocked)(event.sender, label)();
    if (gate) return { ok: false, refused: gate.reason };
    try {
      let copy;
      let dapp = null;
      if (from === 'swarm') {
        const ref = nodeEntries.refOf(target.ref);
        if (!ref) return { ok: false, missing: true };
        const listed = (await nodeEntries.swarmEntries()).entries.find((e) => e.ref === ref);
        // One file only: the pool has no folders (providers/swarm.md §9.4).
        if (!listed || listed.what !== 'file') return { ok: false, missing: true };
        if (isDevKey(listed.origin || '')) return { ok: false, refused: 'development' };
        // Read by the entry's own reference (an encrypted publish's carries its
        // key) and, in a manifest that does not serve its one file at the root, by the file's path.
        const read = await nodeEntries.readSwarmFile(listed.reference || ref, {
          cap: LIMITS.FILE,
          path: listed.path,
        });
        if (!read) return { ok: false, missing: true };
        if (read.tooLarge) throw E.quota('file_too_large', LIMITS.FILE);
        // The copy is named as the row is, made a name the pool takes; a row
        // that has only its reference to show takes the node's name for the file.
        const shown = listed.name === listed.ref ? '' : toValidFileName(listed.name);
        copy = {
          name: shown || toValidFileName(read.name) || ref,
          type: read.type,
          data: read.bytes,
          // The host read these bytes from that reference itself (providers/files.md §8.6).
          publication: { provider: 'swarm', ref },
        };
      } else {
        const r =
          from === 'held'
            ? await filesService.userReadHeld('web', target.owner, target.id)
            : await readForUser(target);
        if (!r) return { ok: false, missing: true };
        // Only a private file is copied: a shared one is in Shared already.
        if (from === 'file' && r.entry.visibility !== 'private') return { ok: false, missing: true };
        dapp = from === 'held' ? target.owner : r.entry.author;
        copy = { name: r.entry.name, type: r.entry.type, data: Buffer.from(r.bytes) };
      }
      const added = await filesService.userAddCopy(copy);
      logChange('file-copied-to-shared', oneDapp([dapp]), {
        detail: {
          name: added.name,
          size: added.size,
          from: from === 'swarm' ? 'swarm' : from === 'held' ? 'previous-build' : 'private',
        },
      });
      broadcastChanged(null);
      return { ok: true, name: added.name, size: added.size };
    } catch (err) {
      log.warn('[dapps] copying a file to Shared failed:', err?.message || err);
      return { ok: false, error: toWire(err) };
    }
  });
  /**
   * **Delete** on a node entry (§10.5 slot 1): the entry leaves the node and
   * nothing else changes. A Swarm entry is unpinned (no publication record,
   * feed or file is touched); a repository is unseeded, as **Unseed** on a
   * details page does, with every seed record of it.
   */
  surface('dapps:files-node-delete', async (event, { provider, ref, rid } = {}) => {
    // Only an entry the folder lists is deleted, and the log names it as the
    // folder does: a pin that is never listed (a chunk, a feed) is not the page's to unpin.
    let held;
    let listed;
    if (provider === 'swarm') {
      const pin = nodeEntries.refOf(ref);
      held = await nodeEntries.swarmEntries();
      listed = pin ? held.entries.find((e) => e.ref === pin) : null;
    } else if (provider === 'radicle') {
      held = await nodeEntries.radicleEntries();
      listed = typeof rid === 'string' ? held.entries.find((e) => e.rid === rid) : null;
    } else return { ok: false };
    // A node that does not answer has deleted nothing; one that no longer holds the entry has nothing to delete.
    if (!held.running) return { ok: false };
    if (!listed) return { ok: false, missing: true };
    const out =
      provider === 'swarm' ? await nodeEntries.unpinSwarm(listed.ref) : await unseedEverywhere(listed.rid);
    if (out.ok)
      logChange('node-entry-deleted', null, {
        detail: { provider, name: listed.name || listed.ref || listed.rid },
      });
    broadcastChanged(null);
    return out;
  });
  // Added files are the user's and shared; the development pool is closed to this (providers/files.md §8.1).
  surface('dapps:files-add', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const { canceled, filePaths } = await dialog.showOpenDialog(win || undefined, {
      title: 'Add files to your shared folder',
      properties: ['openFile', 'multiSelections'],
    });
    if (canceled) return { ok: true, added: [] };
    const added = [];
    const errors = [];
    for (const fp of filePaths) {
      try {
        added.push(await filesService.userAdd(fp));
      } catch (err) {
        errors.push({ file: path.basename(fp), error: toWire(err) });
      }
    }
    // One pick is one line of its own, naming the first file it added (§6.12;
    // surfaces/log.md §3.4.4, §3.4.7): adds do not fold. A file the alert
    // refused is neither counted nor named.
    if (added.length)
      logChange('files-added', null, {
        detail: {
          files: added.length,
          bytes: added.reduce((n, f) => n + (f?.size || 0), 0),
          name: added[0].name,
        },
      });
    broadcastChanged(null);
    return { ok: true, added, errors };
  });
  surface('dapps:files-set-pool-cap', async (event, bytes) => {
    const from = grants.getPoolCap();
    if (Number(bytes) > from) {
      const gate = await gateWidening(event.sender, 'Raise total dApp storage');
      if (gate) return refused(null, grants.getPoolCap(), gate);
    }
    grants.setPoolCap(Number(bytes));
    const to = grants.getPoolCap();
    if (to !== from) logChange('pool-cap-changed', null, { detail: { from, to } });
    broadcastChanged(null);
    return to;
  });
  surface('dapps:files-set-allowance', async (event, { key, bytes } = {}) => {
    const from = grants.getAllowance(key);
    if (Number(bytes) > from) {
      const gate = await gateWidening(event.sender, 'Raise the storage allowance');
      if (gate) return refused(key, grants.getAllowance(key), gate);
    }
    grants.setAllowance(key, Number(bytes));
    const to = grants.getAllowance(key);
    if (to !== from) logChange('allowance-changed', key, { detail: { from, to, prompt: false } });
    broadcastChanged(key);
    return to;
  });

  // Store changes reach pages and surfaces.
  grants.onChange((key) => {
    if (key) emitCapabilitiesChanged(key);
  });
  // §6.11: the identity vault's state reaches added dapps (`identityChanged`),
  // settles prompts waiting on an unlock from any source, and repaints the
  // surfaces. The stores follow it first, so what waited for the unseal (a
  // removal, buffered log entries) is done before any dapp is told.
  identityKeys.attach();
  filesService.watchKeys();
  safeService.watchKeys();
  activity.watch();
  identityKeys.onChange((st) => {
    if (st.exists) identityEpoch++;
    if (!st.locked) {
      unlockEpoch++;
      // §5.2: what a build check found before the first unlock takes effect
      // now, before any call that waited on the unlock is answered.
      applyHeldChecks();
      broker.settleKind('unlock', { outcome: 'unlocked' });
    }
    for (const wc of webContents.getAllWebContents()) {
      const d = describeGuest(wc);
      if (d && grants.isAdded(d.key)) sendEvent(wc, 'identityChanged', st);
    }
    notifyProvidersChanged().catch(() => {});
    broadcastChanged(null);
  });
  // The developer setting going off ends dev dapps' access instantly.
  try {
    settingsStore.onSettingsChanged?.((merged, previous) => {
      if (merged.dappsDeveloperRealm !== previous?.dappsDeveloperRealm) {
        setDeveloperRealm(Boolean(merged.dappsDeveloperRealm));
        // §6.12: the developer setting turned on or off.
        logChange('developer-setting', null, { detail: { on: Boolean(merged.dappsDeveloperRealm) } });
        broadcastChanged(null);
      }
    });
  } catch {
    /* no subscription API in tests */
  }
  devRealmOn();
  log.info('[dapps] window.dapp core registered');
}

/** True when the key is an added `/2` dapp or a site whose `/2` manifest is known (§4.8). */
function isUnifiedDapp(originKey) {
  const key = originKey;
  if (!key) return false;
  if (dappsStore.get(key)) return true;
  const cached = siteCache.get(key);
  return Boolean(cached && cached.result.status === 'ok');
}

// The `data.reason` a shipped provider gives for a tier an added dapp does
// not hold (providers/swarm.md §7, providers/radicle.md §7): the shipped
// reasons where the provider document names one, the core's `unauthorized`
// for a row it describes only in this specification's terms.
const TIER_NOT_GRANTED = {
  'swarm:publish': 'unauthorized',
  'swarm:feeds': 'feed_not_granted',
  'swarm:signing': 'feed_not_granted',
  'swarm:messaging': 'messaging_not_granted',
  'radicle:node': 'unauthorized',
  'radicle:signing': 'unauthorized',
};

/**
 * For the Swarm and Radicle paths: a core rule that blocks a shipped call, or
 * null. With `tier`, the call also needs the row `<provider>:<tier>` from the
 * unified sheet (§6.14): an added dapp's rows come from that sheet alone, so
 * a tier it does not hold is refused here whatever the shipped store says.
 * While the vault is sealed an added dapp is not connected (§6.11): a call
 * that needs the connection is refused `locked` unless the chrome has shown
 * the unlock prompt first (`dapps:await-unseal`). `needsConnection: false`
 * is for the calls that still answer then (`swarm_unsubscribe`).
 */
function shippedCallRefusal(origin, provider, tier = null, { needsConnection = true } = {}) {
  const refusal = shippedRuleRefusal(origin, provider, tier);
  if (refusal || !needsConnection) return refusal;
  if (origin && dappsStore.get(origin) && grants.isAdded(origin) && vaultSealed())
    return { code: 4100, message: 'The identity vault is locked', data: { reason: 'locked' } };
  return null;
}

function shippedRuleRefusal(origin, provider, tier) {
  const key = origin;
  const rec = key ? dappsStore.get(key) : null;
  if (!rec) return null;
  if (rec.pending && (rec.pending.kind === 'update' || rec.pending.kind === 'key-change')) {
    return { code: 4100, message: 'Not authorized', data: { reason: 'update_pending' } };
  }
  const grant = grants.getGrant(key);
  if (!grant.enabled)
    return { code: 4100, message: 'Not authorized', data: { reason: 'disabled' } };
  const id = tier ? `${provider}:${tier}` : null;
  if (id) {
    const row = grant.capabilities.find((c) => c.id === id);
    // The row itself is paused: refused like the whole dapp (§6.9).
    if (row && !row.enabled)
      return { code: 4100, message: 'Not authorized', data: { reason: 'disabled' } };
    if (!row && TIER_NOT_GRANTED[id]) {
      return {
        code: 4100,
        message: `This dapp does not hold ${id}`,
        data: { reason: TIER_NOT_GRANTED[id] },
      };
    }
    return null;
  }
  // A connection-level call: refused only when every row of the provider is paused.
  const rows = grant.capabilities.filter((c) => c.id.startsWith(`${provider}:`));
  if (rows.length && rows.every((c) => !c.enabled))
    return { code: 4100, message: 'Not authorized', data: { reason: 'disabled' } };
  return null;
}

/**
 * True when `origin` is an added dapp that holds `<provider>:<tier>` without
 * always-allow, so a per-call action must have been shown to the user
 * (SPEC.md §6.2). The shipped paths refuse an action that reports no prompt.
 */
function shippedPromptRequired(origin, provider, tier) {
  const key = origin;
  if (!key || !dappsStore.get(key)) return false;
  const row = grants.heldRow(key, `${provider}:${tier}`);
  return Boolean(row) && !row.alwaysAllow;
}

/**
 * A shipped disconnect by an added dapp (`radicle_disconnect`) is a
 * relinquishment of that provider's rows: the unified record follows the
 * shipped store so the two never disagree (providers/radicle.md §8).
 */
function relinquishProvider(origin, provider) {
  const key = origin;
  if (!key || !dappsStore.get(key)) return;
  const held = grants.getGrant(key).capabilities.map((c) => c.id);
  const ids = held.filter((id) => id.startsWith(`${provider}:`));
  if (!ids.length) return;
  autoApproveGoesWith(key, ids);
  grants.revoke(key, ids);
  // No tab is known here: the dapp's latest open visit is the one it happened in.
  logChange('capability-relinquished', key, {
    by: 'dapp',
    detail: { capabilities: ids },
    visit: visitIdFor(null, key),
  });
  emitCapabilitiesChanged(key);
  broadcastChanged(key);
}

/** Publish hook (providers/files.md §8.6): called by the Swarm publish path with the bytes' CID. */
function onSwarmPublished(origin, cid, reference) {
  return filesService.markPublishedByCid(origin, cid, reference);
}

/**
 * The user published a pool file from freedom://files (its row's **Publish
 * to Swarm**, then **Publish** on freedom://publish): the publish page's own
 * main-process path uploaded the staged copy, so the file gets a publication
 * record verified by Freedom, only while its content is still the content
 * that was staged. Recorded as the explorer's other actions are (§6.12), and
 * an open explorer redraws. Returns whether the record was written.
 */
function onUserPublished({ realm, author, name, cid } = {}, reference, provider = 'swarm') {
  let recorded = false;
  try {
    recorded = filesService.userSetPublication(
      realm === 'dev' ? 'dev' : 'web',
      author,
      name,
      provider,
      reference,
      { cid }
    );
  } catch (err) {
    log.warn('[dapps] a publication was not recorded:', err?.message || err);
  }
  if (!recorded) return false;
  logChange('file-published', dappsStore.get(author) ? author : null, {
    detail: { name, provider },
  });
  broadcastChanged(null);
  return true;
}

/**
 * A dapp activity entry for a shipped provider's call or a wallet
 * transaction (§6.12), as the provider's Activity log table fills it.
 * `guestId` names the tab where the path knows it; without one the entry
 * joins the dapp's latest open visit, or opens a visit of its own.
 */
function recordShippedActivity(origin, provider, action, call = {}) {
  const key = origin;
  if (!key || !dappsStore.get(key) || !grants.isAdded(key)) return;
  const { guestId, ...rest } = call;
  const guest = guestId === undefined || guestId === null ? null : guestById(guestId);
  const held = guest && describeGuest(guest)?.key === key ? guest : null;
  const entry = { provider, action, ...rest };
  if (entry.via === 'custody' && held) entry.group = custodyGroup(held, key);
  if (entry.outcome === 'limited') delete entry.via;
  logCall(held, key, entry);
}

/**
 * A shipped provider's failure as the log sees it (§6.12): `failed` once the
 * call came to act (`4900`, `-32603`, and any reason the provider's table
 * names in `failedReasons`), `limited` by a quota or a rate limit, or null
 * for a call rejected for its parameters, a grant or the lock.
 */
function shippedFailure(error, failedReasons = []) {
  const code = error?.code;
  const reason = error?.data?.reason || null;
  if (reason && failedReasons.includes(reason)) return { outcome: 'failed', code, reason };
  if (code === 4300 || code === -32005 || code === 429)
    return { outcome: 'limited', code, reason: reason || (code === 4300 ? 'quota' : 'rate_limited') };
  if (code === 4900 || code === -32603) return { outcome: 'failed', code, reason: reason || 'internal' };
  return null;
}

module.exports = {
  registerDappsIpc,
  isUnifiedDapp,
  shippedCallRefusal,
  shippedPromptRequired,
  relinquishProvider,
  onSwarmPublished,
  onUserPublished,
  recordShippedActivity,
  shippedFailure,
  removeDapp,
  removeDappWithAnswers,
  resolvePending,
  pendingModel,
  removeModel,
  summary,
  detailsFor,
  // for tests
  _internals: {
    agentAutoApprove,
    handleRequest,
    checkSite,
    reconcile,
    governingManifest,
    broker,
    siteCache,
    describeSender,
    runConsent,
    applyAdd,
    perCallPrompt,
    requestRemove,
    // The harness empties the per-key budgets (§7.12) so the fixtures' slow
    // checks run in seconds instead of pacing themselves against the minute.
    resetBudgets() {
      for (const b of [...Object.values(callBudgets), byteBudget, writeBudget, web3FetchBudget])
        b.reset();
    },
    /** Tests stand in for the guest's input stream (providers/files.md §8.8). */
    setGestureProbe(fn) {
      lastUserGestureAt = fn;
    },
    /** Tests start each case with no visit open and no build check held. */
    resetLog() {
      visits.clear();
      heldChecks.clear();
    },
  },
};
