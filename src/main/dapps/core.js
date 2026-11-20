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

const { ipcMain, webContents, BrowserWindow, dialog } = require('electron');
const fs = require('fs');
const path = require('path');
const log = require('electron-log');
const { describeDappOrigin, isDevKey, realmOfKey } = require('./dapp-key');
const { setDeveloperRealm } = require('../../shared/origin-utils');
const dappsStore = require('./dapps-store');
const grants = require('./grants-store');
const activity = require('./activity-log');
const registry = require('./capability-registry');
const { fetchManifest, readCapped } = require('./manifest-fetcher');
const { validateScope } = require('./manifest-validator');
const { announceMainProcessFetch } = require('./main-fetches');
const { filesService, LIMITS } = require('./files-service');
const { PromptBroker } = require('./prompt-broker');
const { RateLimiter } = require('./rate-limiter');
const { E, toWire, DappError } = require('./errors');
const { matchesAnyPattern } = require('./mime-sniff');
const shipped = require('./shipped-providers');
const identityKeys = require('./identity-keys');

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
const FILES_WRITE_METHODS = new Set([
  'files_write',
  'files_writeJson',
  'files_delete',
  'files_rename',
  'files_copy',
  'files_setPublication',
]);

let settingsStore = null;
let isPrivateWebContents = () => false;
let isAgentPage = () => false;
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

// Bumped each time an identity comes into existence: a document's cached
// `no_identity` dismissal lasts until then (§6.4).
let identityEpoch = 0;

/** `dapp_getIdentityState` (§7.4): the vault's state for an added dapp, the fixed answer for a site without a record (§6.2). */
function identityStateFor(key) {
  if (!grants.isAdded(key)) return { exists: true, locked: false, sealed: false };
  return identityKeys.getState();
}

/** The Files roots a call names, `copy`'s `from` and `to` included (§6.11). */
function rootsNamed(method, p) {
  const roots = new Set();
  if (method === 'files_copy') {
    if (p?.from?.root) roots.add(p.from.root);
    if (p?.to?.root) roots.add(p.to.root);
  } else if (p?.root) roots.add(p.root);
  return roots;
}

const NEVER_GATED = new Set(['files_getQuota', 'files_unsubscribe']);

/** The capability each Files call needs, checked before the lock so `unauthorized` and `disabled` come first (§6.11). */
function filesCapabilitiesFor(method, p) {
  const read = (root) => (root === 'private' ? 'files:private' : 'files:read-shared');
  const write = (root) => (root === 'private' ? 'files:private' : 'files:write-shared');
  switch (method) {
    case 'files_list':
    case 'files_read':
    case 'files_stat':
    case 'files_readJson':
    case 'files_subscribe':
      return [read(p?.root)];
    case 'files_write':
    case 'files_writeJson':
    case 'files_delete':
    case 'files_rename':
    case 'files_setPublication':
      return [write(p?.root)];
    case 'files_copy':
      return [read(p?.from?.root), write(p?.to?.root)];
    default:
      return [];
  }
}

/** True when the lock gates this Files call right now (§6.11): the key its root needs is not in memory. */
function filesCallGated(method, p) {
  if (NEVER_GATED.has(method)) return false;
  const st = identityKeys.getState();
  if (!st.exists) return false;
  const roots = rootsNamed(method, p);
  if (st.sealed) return roots.size > 0;
  if (st.locked) return roots.has('private');
  return false;
}

/** The unlock prompt as a broker request; `sender` is a guest or the chrome window itself. */
function unlockPrompt(sender, model, timeoutMs) {
  return broker.request(sender, 'unlock', model, timeoutMs ? { timeoutMs } : undefined);
}

/**
 * §6.11 mechanism: a gated call from the fronted tab shows the host's unlock
 * prompt in place of whatever prompt it would have had; from a background
 * tab the call waits for an unlock from any source, showing the prompt if
 * its tab is fronted meanwhile, for 300 s. A prompt raised while a sheet is
 * open waits behind the sheet (§6.7). Resolves once the vault is open;
 * throws `4100 locked` on dismiss (cached for the document until the vault
 * unlocks or the document reloads), on timeout, or at once while a
 * dismissal is cached.
 */
async function requireUnlock(guest, desc, { root = null } = {}) {
  const s = docState(guest);
  if (s.unlockDeclined) throw E.unauthorized('locked');
  const open = () => {
    const st = identityKeys.getState();
    if (!st.exists) return false;
    if (st.sealed) return false;
    return root === 'private' ? !st.locked : true;
  };
  if (open()) return;
  const rec = dappsStore.get(desc.key);
  const deadline = Date.now() + WRITE_TIMEOUT_MS;
  const model = {
    key: desc.key,
    realm: desc.realm,
    name: rec?.manifest?.name || rec?.name || desc.key,
    icon: rec?.icon || null,
    root,
    ...identityKeys.getState(),
  };
  for (;;) {
    let answer;
    try {
      answer = await unlockPrompt(guest, model, Math.max(1000, deadline - Date.now()));
    } catch (err) {
      if (err instanceof DappError && err.data?.reason === 'navigated') throw err;
      if (err instanceof DappError && err.data?.reason === 'sheet_busy') {
        const host = guest.hostWebContents || guest;
        if (await broker.waitUntilFree(host.id, deadline - Date.now())) {
          if (open()) return;
          continue;
        }
      }
      if (err instanceof DappError && err.data?.reason === 'timeout') throw E.unauthorized('locked');
      s.unlockDeclined = true;
      throw E.unauthorized('locked');
    }
    if (answer?.outcome === 'unlocked' && open()) return;
    s.unlockDeclined = true;
    throw E.unauthorized('locked');
  }
}

/**
 * §6.4: without an identity vault `dapp_requestCapabilities` opens the pane
 * on the create-identity step and waits as a sheet does; a dismissal is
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
    const answer = await unlockPrompt(sender, { name: label, surface: true, ...st });
    if (answer?.outcome === 'unlocked' && !identityKeys.getState().locked) return null;
  } catch {
    /* dismissed, timed out, or the window went */
  }
  return { reason: 'locked' };
}

/** Where a `gateWidening` refusal leaves a handler: nothing changed, the surfaces re-read the truth. */
function refused(key, value, gate) {
  broadcastChanged(key);
  return typeof value === 'object' && value !== null ? { ...value, refused: gate.reason } : value;
}
const broker = new PromptBroker();
const callBudget = new RateLimiter({ maxCalls: 600 });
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

function docState(guest) {
  let s = docStates.get(guest);
  if (!s) {
    s = { declined: 0, storageDeclined: false, unlockDeclined: false, identityDeclinedEpoch: -1, subscriptions: new Map(), nextSub: 1 };
    docStates.set(guest, s);
  }
  if (!watchedGuests.has(guest)) {
    watchedGuests.add(guest);
    const reset = () => {
      docStates.set(guest, {
        declined: 0,
        storageDeclined: false, unlockDeclined: false, identityDeclinedEpoch: -1,
        subscriptions: new Map(),
        nextSub: 1,
      });
    };
    guest.on('did-navigate', reset);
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
    reconcile(desc, rec, result);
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
  const pending = {
    kind,
    keyRotated,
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
    const held = grants.getGrant(key).capabilities;
    if (kind === 'key-change') {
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
    }
  }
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

// Files change events → subscribed documents (providers/files.md §5).
filesService.on('changed', (e) => {
  for (const wc of webContents.getAllWebContents()) {
    const d = describeGuest(wc);
    if (!d || d.realm !== e.realm) continue;
    const s = docStates.get(wc);
    if (!s || s.subscriptions.size === 0) continue;
    if (e.root === 'private' && d.key !== e.owner) continue;
    if (e.root === 'shared') {
      if (!grants.check(d.key, 'files:read-shared').ok) continue;
    } else if (!grants.check(d.key, 'files:private').ok) {
      continue;
    }
    let matched = false;
    for (const f of s.subscriptions.values()) {
      if (f.root !== e.root) continue;
      if (f.prefix && !e.name.startsWith(f.prefix)) continue;
      if (f.suffix && !e.name.endsWith(f.suffix)) continue;
      if (f.types?.length && !matchesAnyPattern(e.type, f.types)) continue;
      if (e.root === 'shared' && f.author && f.author !== e.author) continue;
      matched = true;
      break;
    }
    if (!matched) continue;
    const payload = { root: e.root, author: e.author, name: e.name, kind: e.kind, cid: e.cid };
    if (e.from) payload.from = e.from;
    if (e.publication) payload.publication = { ...e.publication };
    sendEvent(wc, 'files:changed', payload);
  }
});

// ---------------------------------------------------------------------------
// Consent (§6.4–§6.7)
// ---------------------------------------------------------------------------

function consentRowFor(id, manifestRow, scope, held) {
  const cap = registry.getCapability(id);
  const provider = registry.providerOf(id);
  const meta = registry.providers[provider];
  return {
    id,
    provider,
    providerName: meta?.displayName || provider,
    experimental: meta ? meta.status !== 'stable' : false,
    label: cap?.consentString || id,
    why: manifestRow?.why || '',
    tier: cap?.tier || null,
    scope: scope || null,
    disclosure: cap?.mandatoryDisclosure || null,
    sheetNote: meta?.sheetNote || null,
    alwaysAllowEligible: registry.alwaysAllowEligible(id),
    held: Boolean(held),
    alwaysAllow: Boolean(held?.alwaysAllow),
    ungrantable: !cap,
  };
}

function manifestRowFor(manifest, id) {
  const provider = registry.providerOf(id);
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
  const model = {
    key,
    realm: desc.realm,
    scheme: desc.scheme,
    name: manifest.name,
    version: manifest.version,
    description: manifest.description,
    icon: rec?.icon || fetched?.icon || null,
    signed: Boolean(rec?.publicKey || fetched?.publicKey),
    isFirst: !grants.isAdded(key),
    needsNewerHost: needsNewerHost(manifest),
    minSpecVersion: manifest?.minSpecVersion || null,
    rows: rows.map((r) => consentRowFor(r.id, r.mrow, r.scope, heldById.get(r.id))),
    unknownProviders: rec?.unknownProviders || fetched?.unknownProviders || [],
  };
  // The manifest check may have taken a while: the document that asked must
  // still be the one on screen before and after the sheet (§3.2, §6.7).
  if (!sameDocument(guest, key)) throw E.userRejected('navigated');
  const answer = await broker.request(guest, 'consent', model);
  if (!answer || answer.outcome !== 'add') {
    ds.declined = Math.max(1, ds.declined);
    throw E.userRejected('user_rejected');
  }
  if (!sameDocument(guest, key)) throw E.userRejected('navigated');
  const answered = (answer.rows || []).filter((a) => a && ids.has(a.id));
  const ticked = answered.filter((a) => a.ticked);
  // §6.11: the Add that commits at least one new or widened row needs the
  // vault open; the unlock prompt is part of the sheet. A dismissal rejects
  // the whole request `locked`, nothing granted.
  const widens = ticked.some((t) => {
    const h = heldById.get(t.id);
    const r = rows.find((x) => x.id === t.id);
    return !h || !scopeWithin(r?.scope || null, h.scope || null);
  });
  if (widens && identityKeys.getState().locked) await requireUnlock(guest, desc);
  // A held row the user unticked on this sheet is refused from now on
  // (§6.5: the tick is the grant), exactly as a revoke would be.
  const unticked = answered.filter((a) => !a.ticked && heldById.has(a.id)).map((a) => a.id);
  if (unticked.length) {
    const remaining = held.capabilities.map((c) => c.id).filter((id) => !unticked.includes(id));
    grants.revoke(key, unticked);
    shipped.revokeProjected(key, unticked, { remainingIds: remaining });
    endSubscriptionsFor(guest, unticked);
    activity.record(key, { provider: 'core', action: 'revoked', target: unticked.join(', ') });
  }
  // The sheet answers with ids and ticks; the scope each row carries is the
  // one the request asked for, as bounded by the manifest (§6.4), not
  // whatever the chrome echoed back.
  const scopes = new Map(rows.map((r) => [r.id, r.scope]));
  applyAdd(
    desc,
    gov,
    ticked.map((t) => ({ ...t, scope: scopes.get(t.id) }))
  );
  return grants.getGrant(key);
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
  grants.ensureEntry(key);
  const rows = ticked.map((t) => ({
    id: t.id,
    scope: scopeFor(gov, t.id, t.scope),
    alwaysAllow: Boolean(t.alwaysAllow) && registry.alwaysAllowEligible(t.id),
  }));
  grants.setCapabilities(key, rows);
  shipped.projectGrants(key, rows);
  activity.record(key, {
    provider: 'core',
    action: 'added',
    target: rows.map((r) => r.id).join(', '),
  });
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

function pendingModel(key) {
  const rec = dappsStore.get(key);
  if (!rec || !rec.pending) return null;
  const p = rec.pending;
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
  return {
    key,
    kind: p.kind,
    realm: rec.realm,
    name: p.manifest?.name || rec.name,
    icon: p.icon || rec.icon,
    fromVersion: rec.manifest?.version || '',
    toVersion: p.manifest?.version || '',
    fromReference: rec.reference,
    toReference: p.reference,
    signing: { from: rec.publicKey || null, to: p.publicKey || null, rotated: Boolean(p.keyRotated) },
    signed: Boolean(p.publicKey),
    needsNewerHost: needsNewerHost(p.manifest),
    minSpecVersion: p.manifest?.minSpecVersion || null,
    addedRows: [
      ...added.map((id) =>
        consentRowFor(
          id,
          manifestRowFor(p.manifest, id),
          manifestRowFor(p.manifest, id)?.scope || null,
          null
        )
      ),
      ...widened.map(({ id, scope }) => ({
        ...consentRowFor(id, manifestRowFor(p.manifest, id), scope, null),
        scopeChange: true,
        heldScope: heldById.get(id)?.scope || null,
      })),
    ],
    removed: removed.map((id) =>
      consentRowFor(id, manifestRowFor(rec.manifest, id), null, heldById.get(id))
    ),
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
  if (outcome === 'decline') return { ok: true, declined: true };
  if (p.kind === 'key-change') {
    if (outcome === 'remove') {
      removeDapp(key, { removeShared: false });
      return { ok: true, removed: true };
    }
    if (outcome === 'readd') {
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
      emitToKey(key, 'updateApplied', { version: p.manifest?.version || '' });
      emitCapabilitiesChanged(key);
      broadcastChanged(key);
      return { ok: true, readd: true };
    }
    return { ok: false };
  }
  if (outcome !== 'approve') return { ok: false };
  if (p.kind === 'missing' || p.kind === 'invalid') {
    // OK only acknowledges: the grants, the recorded reference and manifest
    // stay as they were, and no call works until a valid build is approved (§5.6).
    dappsStore.upsert(key, { pending: { ...p, acknowledged: true } });
    broadcastChanged(key);
    return { ok: true, acknowledged: true };
  }
  const oldIds = rec.capabilityIds || [];
  const newIds = p.capabilityIds || [];
  const removed = oldIds.filter((id) => !newIds.includes(id));
  const held = grants.getGrant(key).capabilities;
  const heldRemoved = held.filter((c) => removed.includes(c.id)).map((c) => c.id);
  if (heldRemoved.length) {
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
  const rows = ticked.map((t) => ({
    id: t.id,
    scope: manifestRowFor(p.manifest, t.id)?.scope || null,
    alwaysAllow: Boolean(t.alwaysAllow) && registry.alwaysAllowEligible(t.id),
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
  activity.record(key, {
    provider: 'core',
    action: 'updated',
    target: `${rec.manifest?.version || ''} → ${p.manifest?.version || ''}${p.keyRotated ? ' (signing key rotated)' : ''}`,
  });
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

/**
 * Removal with the user's answers (§8.4): the repositories the dapp asked to
 * seed are unseeded first, while its Radicle connection still exists, then
 * the record goes.
 */
async function removeDappWithAnswers(key, { removeShared = false, unseed = false } = {}) {
  let unseeded = 0;
  const seeds = seedsOf(key);
  if (unseed && seeds.length) unseeded = await unseedRepos(key, seeds);
  return { ...removeDapp(key, { removeShared }), unseeded };
}

function removeDapp(key, { removeShared = false } = {}) {
  const held = grants.getGrant(key).capabilities.map((c) => c.id);
  // Radicle seeds (providers/radicle.md §8): a repository still seeded loses
  // its attribution and becomes user-seeded.
  try {
    const rp = require('../radicle/radicle-permissions');
    for (const rid of seedsOf(key)) rp.removeSeedRecord(rid);
  } catch {
    /* no Radicle store */
  }
  let privateFiles = 0;
  let sharedFiles = 0;
  try {
    privateFiles = filesService.removePrivateFolder(key);
    if (removeShared) sharedFiles = filesService.removeSharedByAuthor(key);
  } catch (err) {
    log.warn('[dapps] removing files failed:', err?.message || err);
  }
  shipped.revokeProjected(key, held);
  shipped.disconnectWallet(key);
  grants.remove(key);
  activity.clear(key);
  dappsStore.remove(key);
  siteCache.delete(key);
  lastChecked.delete(key);
  emitToKey(key, 'capabilitiesChanged', { enabled: true, capabilities: [] });
  broadcastChanged(key);
  return { privateFiles, sharedFiles };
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

/** The Files store's standing, probed rather than assumed: a store that cannot open is reported before a dapp finds out. */
/**
 * `dapp_getProviders` (§7.4). The provider set, versions, methods and limits
 * are facts of this build; `status` and `reason` (the identity wallet off,
 * Radicle disabled for the profile, the Files store without a keychain) are
 * the user's state and go to added dapps only (§6.2).
 */
async function providersResult(withStatus = true) {
  const s = settings();
  const statuses = shipped.providerStatuses(s);
  let filesStatus = { status: 'available' };
  // The lock is not unavailability (calls prompt, §6.11); an index that does
  // not decrypt under the current identity is (providers/files.md §2).
  if (Object.values(filesService.storeState()).includes('previous-identity')) {
    filesStatus = { status: 'unavailable', reason: 'store_unavailable' };
  }
  const info = (id, st) => {
    const meta = registry.providers[id];
    const out = {
      id,
      experimental: meta.status !== 'stable',
      version: meta.version,
      methods: registry.providerMethods(id),
    };
    if (withStatus) {
      out.status = st.status;
      if (st.reason) out.reason = st.reason;
    }
    if (id === 'files') {
      // The fixed figures of this build only: the pool cap is the user's and
      // reaches a dapp through files_getQuota behind a shared row (§6.2).
      out.limits = {
        privateBytes: LIMITS.PRIVATE_LIMIT,
        privateFileBytes: LIMITS.PRIVATE_FILE,
        privateCount: LIMITS.PRIVATE_COUNT,
        sharedFileBytes: LIMITS.SHARED_FILE,
      };
    }
    return out;
  };
  return {
    specVersion: SPEC_VERSION,
    host: HOST,
    providers: [
      info('files', filesStatus),
      info('swarm', statuses.swarm),
      info('radicle', statuses.radicle),
    ],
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

  const retry = callBudget.charge(key);
  if (retry !== null) throw E.rateLimited(retry);
  // Watch the document from its first call, so a navigation during a slow
  // manifest check is seen before any sheet is raised for it.
  docState(guest);
  broker.watch(guest);

  if (method.startsWith('dapp_')) return handleCore(guest, desc, method, p);
  if (method.startsWith('files_')) return handleFiles(guest, desc, method, p);
  throw E.unknownMethod(method);
}

async function handleCore(guest, desc, method, p) {
  const { key } = desc;
  switch (method) {
    case 'dapp_getProviders':
      return providersResult(grants.isAdded(key));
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
      return withTimeout(runConsent(guest, desc, p.capabilities), WRITE_TIMEOUT_MS);
    }
    case 'dapp_getIdentityState':
      return identityStateFor(key);
    case 'dapp_relinquish': {
      const held = grants.getGrant(key).capabilities.map((c) => c.id);
      let ids = held;
      if (p.capabilities !== undefined) {
        if (!Array.isArray(p.capabilities) || p.capabilities.some((x) => typeof x !== 'string'))
          throw E.invalidParams('invalid_params');
        ids = p.capabilities.filter((id) => held.includes(id));
      }
      if (ids.length) {
        grants.revoke(key, ids);
        shipped.revokeProjected(key, ids, {
          remainingIds: held.filter((id) => !ids.includes(id)),
        });
        endSubscriptionsFor(guest, ids);
        emitCapabilitiesChanged(key);
        broadcastChanged(key);
      }
      return {};
    }
    case 'dapp_cancelJob':
      if (typeof p.jobId !== 'string') throw E.invalidParams('invalid_params');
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

function gateCapabilityCall(desc) {
  const gov = governingManifest(desc.key);
  if (!gov.manifest) {
    // An added dapp with a pending update is blocked (§5.4); a never-added
    // site is `no_manifest` while it serves none (§6.4) and `unauthorized`
    // once its manifest is in and it simply holds nothing.
    if (gov.reason === 'update_pending') throw E.unauthorized('update_pending');
    if (gov.rec) throw E.unauthorized('no_manifest');
    const cached = siteCache.get(desc.key);
    if (!cached || cached.result.status !== 'ok') throw E.unauthorized('no_manifest');
    if (!grants.isAdded(desc.key)) throw E.unauthorized('unauthorized');
  }
}

/**
 * `files_getQuota` (providers/files.md §8.2): a site without a record gets
 * the host's defaults (§6.2); the pool figures, an oracle on everyone else's
 * adds (N3), need a shared row.
 */
function quotaResult(ctx, key, p) {
  if (!grants.isAdded(key)) {
    // The host's defaults, the same for every user, without opening the
    // store: an unusable store is the user's state too (§6.2).
    if (p?.root !== 'private' && p?.root !== 'shared') throw E.invalidParams('invalid_root');
    if (p.root === 'private') {
      return {
        used: 0,
        limit: LIMITS.PRIVATE_LIMIT,
        free: LIMITS.PRIVATE_LIMIT,
        count: 0,
        countLimit: LIMITS.PRIVATE_COUNT,
        fileLimit: LIMITS.PRIVATE_FILE,
      };
    }
    return {
      used: 0,
      limit: grants.DEFAULT_ALLOWANCE,
      free: grants.DEFAULT_ALLOWANCE,
      fileLimit: LIMITS.SHARED_FILE,
    };
  }
  const q = filesService.getQuota(ctx, p);
  if (
    q.pool &&
    !grants.heldRow(key, 'files:read-shared') &&
    !grants.heldRow(key, 'files:write-shared')
  ) {
    const { pool, ...rest } = q;
    void pool;
    return { ...rest, free: Math.max(0, q.limit - q.used) };
  }
  return q;
}

async function handleFiles(guest, desc, method, p) {
  const { key } = desc;
  const ctx = ctxFor(desc);
  if (method === 'files_getQuota') return quotaResult(ctx, key, p);
  const known = new Set([
    'files_list',
    'files_read',
    'files_stat',
    'files_readJson',
    'files_write',
    'files_writeJson',
    'files_delete',
    'files_rename',
    'files_copy',
    'files_setPublication',
    'files_subscribe',
    'files_unsubscribe',
  ]);
  if (!known.has(method)) throw E.unknownMethod(method);
  await checkSite(desc, guest.session);
  gateCapabilityCall(desc);
  // §6.11 gives the order of the 4100 reasons: the grant's own before the lock's.
  for (const id of filesCapabilitiesFor(method, p)) {
    const r = grants.check(key, id);
    if (!r.ok) throw E.unauthorized(r.reason);
  }
  if (FILES_WRITE_METHODS.has(method) && isAgentPage(guest)) throw E.unauthorized('agent_custody');
  if (filesCallGated(method, p)) {
    const roots = rootsNamed(method, p);
    await requireUnlock(guest, desc, { root: roots.has('private') ? 'private' : 'shared' });
  }

  const s = docState(guest);
  switch (method) {
    case 'files_subscribe': {
      if (s.subscriptions.size >= MAX_SUBSCRIPTIONS)
        throw E.invalidParams('too_many_subscriptions');
      const root = p.root;
      if (root !== 'private' && root !== 'shared') throw E.invalidParams('invalid_root');
      // providers/files.md §4: a shared subscription names types, as a listing does.
      const types = filesService.checkQueryTypes(root, p.types, p.author);
      const id = `sub-${s.nextSub++}`;
      s.subscriptions.set(id, {
        root,
        prefix: typeof p.prefix === 'string' ? p.prefix : null,
        suffix: typeof p.suffix === 'string' ? p.suffix : null,
        types,
        author:
          typeof p.author === 'string' ? (p.author === 'self' ? key : p.author) : null,
      });
      return { subscriptionId: id };
    }
    case 'files_unsubscribe':
      if (typeof p.subscriptionId !== 'string' || !s.subscriptions.has(p.subscriptionId))
        throw E.invalidParams('invalid_subscription');
      s.subscriptions.delete(p.subscriptionId);
      return {};
    case 'files_write': {
      // Size is judged before the bytes are copied or charged: nothing over
      // the largest per-file cap is ever handed to the store.
      const declared = byteLengthOf(p.data);
      if (declared === null)
        throw E.invalidParams(
          'invalid_params',
          undefined,
          'data must be a string, Uint8Array, ArrayBuffer or Blob'
        );
      const cap = p.root === 'private' ? LIMITS.PRIVATE_FILE : LIMITS.SHARED_FILE;
      if (declared > cap) throw E.quota('file_too_large', cap, declared);
      await offerStorage(guest, desc, ctx, p.root, p.name, declared);
      chargeWrite(key, declared);
      const data = toBuffer(p.data);
      const out = await withTimeout(
        Promise.resolve().then(() => filesService.write(ctx, { ...p, data })),
        WRITE_TIMEOUT_MS
      );
      activity.record(key, {
        provider: 'files',
        action: 'write',
        target: `${p.root}/${p.name}`,
        size: out.size,
      });
      noteFilesChanged(key);
      return out;
    }
    case 'files_writeJson': {
      let text;
      try {
        text = JSON.stringify(p.value);
      } catch {
        text = undefined;
      }
      if (typeof text === 'string')
        await offerStorage(guest, desc, ctx, p.root, p.name, Buffer.byteLength(text, 'utf8'));
      const out = await withTimeout(filesService.writeJson(ctx, p), WRITE_TIMEOUT_MS);
      activity.record(key, {
        provider: 'files',
        action: 'write',
        target: `${p.root}/${p.name}`,
        size: out.size,
      });
      noteFilesChanged(key);
      return out;
    }
    case 'files_delete': {
      const out = filesService.delete(ctx, p);
      activity.record(key, { provider: 'files', action: 'delete', target: `${p.root}/${p.name}` });
      noteFilesChanged(key);
      return out;
    }
    case 'files_rename': {
      const out = await withTimeout(filesService.rename(ctx, p), WRITE_TIMEOUT_MS);
      activity.record(key, {
        provider: 'files',
        action: 'rename',
        target: `${p.root}/${p.from} → ${p.to}`,
      });
      noteFilesChanged(key);
      return out;
    }
    case 'files_copy': {
      // The byte budget is charged on the source's size before anything is
      // written, so an over-budget call changes nothing; a copy that then
      // fails gives the charge back.
      if (!p.from || typeof p.from !== 'object' || !p.to) throw E.invalidParams('invalid_params');
      const src = filesService.locate(ctx, p.from.root, p.from.author, p.from.name);
      await offerStorage(guest, desc, ctx, p.to.root, p.to.name, src.entry.size);
      const retry = byteBudget.charge(key, src.entry.size);
      if (retry !== null) throw E.rateLimited(retry);
      chargeWrite(key, src.entry.size, () => byteBudget.refund(key, src.entry.size));
      let out;
      try {
        out = await withTimeout(
          Promise.resolve().then(() => filesService.copy(ctx, p)),
          WRITE_TIMEOUT_MS
        );
      } catch (err) {
        byteBudget.refund(key, src.entry.size);
        writeBudget.refund(key, src.entry.size);
        throw err;
      }
      activity.record(key, {
        provider: 'files',
        action: 'copy',
        target: `${p.to?.root}/${p.to?.name}`,
        size: out.size,
      });
      noteFilesChanged(key);
      return out;
    }
    case 'files_setPublication': {
      const out = filesService.setPublication(ctx, p);
      activity.record(key, {
        provider: 'files',
        action: 'setPublication',
        target: `${p.root}/${p.name} (${p.provider})`,
      });
      noteFilesChanged(key);
      return out;
    }
    case 'files_read': {
      const src = filesService.locate(ctx, p.root, p.author, p.name);
      const retry = byteBudget.charge(key, src.entry.size);
      if (retry !== null) throw E.rateLimited(retry);
      const out = await filesService.read(ctx, p);
      return {
        ...out,
        bytes: new Uint8Array(out.bytes.buffer, out.bytes.byteOffset, out.bytes.byteLength),
      };
    }
    case 'files_readJson': {
      const src = filesService.locate(ctx, p.root, p.author, p.name);
      const retry = byteBudget.charge(key, src.entry.size);
      if (retry !== null) throw E.rateLimited(retry);
      return filesService.readJson(ctx, p);
    }
    case 'files_list':
      return filesService.list(ctx, p);
    case 'files_stat':
      return filesService.stat(ctx, p);
    default:
      throw E.unknownMethod(method);
  }
}

/** Bytes a write payload will occupy, before any copy is made; null when not a payload. */
/** The presets the storage prompt offers (providers/files.md §8.8): above the allowance, up to the cap, and enough for the write. */
function storagePresets(info) {
  return [...new Set([...grants.ALLOWANCE_PRESETS, info.cap])]
    .filter((b) => b > info.allowance && b <= info.cap && b >= info.needed)
    .sort((a, b) => a - b);
}

/**
 * providers/files.md §8.8: a `shared` write over the dapp's allowance does not
 * fail at once when raising the allowance would let it through. Resolves when
 * the write may go to the store (nothing to ask, the user set a preset, or no
 * prompt is due and the store will answer `4300` itself); throws `4300
 * dapp_quota` when the user declined, the prompt timed out or the decline is
 * cached for this document. Agent custody is refused before this is reached.
 */
async function offerStorage(guest, desc, ctx, root, name, size) {
  if (root !== 'shared') return;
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
    if (identityKeys.getState().locked) {
      try {
        await requireUnlock(guest, desc);
      } catch (err) {
        if (err instanceof DappError && err.data?.reason === 'navigated') throw err;
        s.storageDeclined = true;
        throw E.quota('dapp_quota', info.allowance, info.needed);
      }
    }
    // The user set a figure, not a grant: nothing is recorded beyond it.
    grants.setSharedAllowance(desc.key, bytes);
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
const filesChangedTimers = new Map();
function noteFilesChanged(key) {
  if (filesChangedTimers.has(key)) return;
  const t = setTimeout(() => {
    filesChangedTimers.delete(key);
    broadcastChanged(key);
  }, 500);
  t.unref?.();
  filesChangedTimers.set(key, t);
}

function endSubscriptionsFor(guest, revokedIds) {
  const s = docStates.get(guest);
  if (!s) return;
  for (const [id, f] of s.subscriptions) {
    if (f.root === 'private' && revokedIds.includes('files:private')) s.subscriptions.delete(id);
    if (f.root === 'shared' && revokedIds.includes('files:read-shared')) s.subscriptions.delete(id);
  }
}

// ---------------------------------------------------------------------------
// Views for the chrome and the internal pages
// ---------------------------------------------------------------------------

function usageFor(key) {
  try {
    // The pool cap rides along: the details page's allowance chooser never
    // offers a preset above it (providers/files.md §8.8).
    return { ...filesService.usageFor(key), poolCap: grants.getPoolCap() };
  } catch {
    return {
      privateUsed: 0,
      privateCount: 0,
      privateLimit: 0,
      sharedUsed: 0,
      sharedCount: 0,
      sharedAllowance: grants.getSharedAllowance(key),
      poolCap: grants.getPoolCap(),
    };
  }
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
  };
}

function siteStateForGuest(guest) {
  const desc = describeGuest(guest);
  if (!desc) return { kind: 'none' };
  const rec = dappsStore.get(desc.key);
  const cached = siteCache.get(desc.key);
  const grant = grants.getGrant(desc.key);
  const added = Boolean(rec) && grants.isAdded(desc.key);
  const pendingPrompt = broker.pendingForHost(guest.hostWebContents?.id);
  const base = {
    key: desc.key,
    realm: desc.realm,
    scheme: desc.scheme,
    origin: desc.origin,
    promptWaiting: Boolean(pendingPrompt && pendingPrompt.guestId === guest.id),
    identity: identityKeys.getState(),
  };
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
    };
  }
  if (!cached) return { ...base, kind: 'loading' };
  const r = cached.result;
  if (r.status !== 'ok')
    return { ...base, kind: 'not-dapp', manifestStatus: r.status, errors: r.errors || null };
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
    source: rec.manifest?.source || null,
    author: rec.manifest?.author || null,
    minSpecVersion: rec.manifest?.minSpecVersion || null,
    needsNewerHost: needsNewerHost(rec.manifest),
    reference: rec.reference,
    publicKey: rec.publicKey,
    manifestCapabilityIds: rec.capabilityIds || [],
    unknownProviders: rec.unknownProviders || [],
    grant,
    rows: grant.capabilities.map((c) => ({
      ...consentRowFor(c.id, manifestRowFor(rec.manifest, c.id), c.scope, c),
      enabled: c.enabled,
    })),
    usage: usageFor(key),
    swarm: shipped.swarmDetails(key),
    radicle: shipped.radicleDetails(key),
    wallet: shipped.walletConnection(key),
    activity: activity.readable() ? activity.get(key) : [],
    // SPEC §6.12: the log is under the shared key; while sealed the page shows Unlock.
    activityLocked: !activity.readable(),
    pendingModel: pendingModel(key),
    identity: identityKeys.getState(),
    store: filesService.storeState(),
  };
}

function summary() {
  const recs = dappsStore.list();
  const web = recs.filter((r) => !isDevKey(r.key));
  let files = { privateTotal: 0, poolUsed: 0, poolCount: 0, poolCap: grants.getPoolCap() };
  let storeAvailable = true;
  try {
    files = filesService.summary('web');
  } catch {
    storeAvailable = false;
  }
  return {
    added: web.length,
    devCount: recs.length - web.length,
    pendingUpdates: web.filter((r) => r.pending).length,
    paused: web.filter((r) => grants.getGrant(r.key).enabled === false).length,
    privateTotal: files.privateTotal,
    poolUsed: files.poolUsed,
    poolCap: files.poolCap,
    agent: grants.getAgentAccess(),
    storeAvailable,
    identity: identityKeys.getState(),
    store: filesService.storeState(),
    settings: {
      developerRealm: devRealmOn(),
      showIndicator: settings().dappsShowIndicator !== false,
    },
  };
}

const AGENT_ACTIVITY_KEY = 'agent';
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

async function exportBytes(win, defaultName, bytes) {
  const { canceled, filePath } = await dialog.showSaveDialog(win || undefined, {
    defaultPath: defaultName,
  });
  if (canceled || !filePath) return false;
  fs.writeFileSync(filePath, bytes);
  return true;
}

async function exportPrivateFolder(win, key) {
  const { canceled, filePaths } = await dialog.showOpenDialog(win || undefined, {
    title: 'Export dapp files to a folder',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (canceled || !filePaths?.[0]) return { exported: 0 };
  const dir = path.join(filePaths[0], key.replace(/[^a-z0-9._-]+/gi, '_'));
  fs.mkdirSync(dir, { recursive: true });
  let n = 0;
  for (const f of filesService.userListPrivateFiles(key)) {
    const r = await filesService.userReadPrivate(key, f.name);
    if (!r) continue;
    fs.writeFileSync(path.join(dir, f.name.replace(/[/\\]/g, '_')), r.bytes);
    n++;
  }
  return { exported: n, dir };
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
  if (deps.isAgentPage) isAgentPage = deps.isAgentPage;
  else {
    try {
      isAgentPage = require('../wallet/agent-tab-custody').isAgentPage;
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

  ipcMain.handle('dapps:prompt-answer', (event, { token, answer } = {}) =>
    broker.answer(token, answer, event?.sender?.id)
  );

  ipcMain.handle('dapps:summary', () => summary());
  ipcMain.handle('dapps:list', () => dappsStore.list().map(tileFor));
  ipcMain.handle('dapps:get', (event, key) => detailsFor(key));
  ipcMain.handle('dapps:pending-model', (event, key) => pendingModel(key));
  ipcMain.handle('dapps:resolve-pending', async (event, { key, outcome, rows } = {}) => {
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
  ipcMain.handle('dapps:set-enabled', async (event, { key, enabled } = {}) => {
    if (enabled) {
      const gate = await gateWidening(event.sender, 'Resume the dapp');
      if (gate) return refused(key, grants.getGrant(key), gate);
    }
    grants.setEnabled(key, enabled);
    if (!enabled) shipped.disconnectWallet(key);
    activity.record(key, { provider: 'core', action: enabled ? 'resumed' : 'paused' });
    emitCapabilitiesChanged(key);
    broadcastChanged(key);
    return grants.getGrant(key);
  });
  ipcMain.handle('dapps:set-capability-enabled', async (event, { key, id, enabled } = {}) => {
    if (enabled) {
      const gate = await gateWidening(event.sender, 'Resume a capability');
      if (gate) return refused(key, grants.getGrant(key), gate);
    }
    grants.setCapabilityEnabled(key, id, enabled);
    emitCapabilitiesChanged(key);
    broadcastChanged(key);
    return grants.getGrant(key);
  });
  ipcMain.handle('dapps:set-always-allow', async (event, { key, id, on } = {}) => {
    if (!registry.alwaysAllowEligible(id)) return grants.getGrant(key);
    if (on) {
      const gate = await gateWidening(event.sender, 'Always allow');
      if (gate) return refused(key, grants.getGrant(key), gate);
    }
    grants.setAlwaysAllow(key, id, on);
    shipped.projectAlwaysAllow(key, id, on);
    emitCapabilitiesChanged(key);
    broadcastChanged(key);
    return grants.getGrant(key);
  });
  ipcMain.handle('dapps:revoke', (event, { key, ids } = {}) => {
    const held = grants.getGrant(key).capabilities.map((c) => c.id);
    const list = (ids || []).filter((id) => held.includes(id));
    grants.revoke(key, list);
    shipped.revokeProjected(key, list, {
      remainingIds: held.filter((id) => !list.includes(id)),
    });
    for (const g of guestsForKey(key)) endSubscriptionsFor(g, list);
    activity.record(key, { provider: 'core', action: 'revoked', target: list.join(', ') });
    emitCapabilitiesChanged(key);
    broadcastChanged(key);
    return grants.getGrant(key);
  });
  ipcMain.handle('dapps:remove', (event, { key, removeShared, unseed } = {}) =>
    removeDappWithAnswers(key, { removeShared: Boolean(removeShared), unseed: Boolean(unseed) })
  );
  ipcMain.handle('dapps:radicle-unseed', async (event, { key, rid } = {}) => {
    const n = await unseedRepos(key, [rid]);
    broadcastChanged(key);
    return { ok: n === 1 };
  });
  ipcMain.handle('dapps:export-private', async (event, key) => {
    // §8.4, §10.7: the export needs the private key in memory.
    const gate = await gateWidening(event.sender, 'Export private files');
    if (gate) return { exported: 0, refused: gate.reason };
    return exportPrivateFolder(BrowserWindow.fromWebContents(event.sender), key);
  });
  ipcMain.handle('dapps:activity', (event, key) =>
    activity.readable() ? activity.get(key) : { locked: true }
  );
  // The Freedom Agent's shared-pool reads and adds (providers/files.md §9.4).
  ipcMain.handle('dapps:agent-activity', () =>
    activity.readable() ? activity.get(AGENT_ACTIVITY_KEY) : { locked: true }
  );
  ipcMain.handle('dapps:clear-activity', (event, key) => {
    activity.clear(key);
    return true;
  });
  ipcMain.handle('dapps:wipe-dev', () => {
    const keys = dappsStore.wipeDev();
    grants.wipeDev();
    try {
      filesService.wipeDev();
    } catch {
      /* store unavailable */
    }
    for (const k of keys) {
      activity.clear(k);
      siteCache.delete(k);
    }
    broadcastChanged(null);
    return keys;
  });
  ipcMain.handle('dapps:set-agent-access', async (event, patch) => {
    const turnsOn = Boolean(patch?.read?.enabled) || Boolean(patch?.add?.enabled);
    if (turnsOn) {
      const gate = await gateWidening(event.sender, 'Freedom Agent shared access');
      if (gate) return refused(null, grants.getAgentAccess(), gate);
    }
    grants.setAgentAccess(patch || {});
    broadcastChanged(null);
    return grants.getAgentAccess();
  });

  // `providersChanged` (§7.5, §12.4): a provider's standing follows settings
  // (the identity wallet, Radicle for the profile) and the Files store.
  if (typeof settingsStore.onSettingsChanged === 'function') {
    settingsStore.onSettingsChanged(() => {
      notifyProvidersChanged().catch(() => {});
    });
  }
  ipcMain.handle('dapps:disconnect-wallet', (event, key) => {
    shipped.disconnectWallet(key);
    broadcastChanged(key);
    return true;
  });
  ipcMain.handle('dapps:canonical-url', (event, key) => dappsStore.get(key)?.origin || null);

  // --- freedom://files ------------------------------------------------------
  ipcMain.handle('dapps:files-shared', (event, realm) => {
    const r = realm === 'dev' ? 'dev' : 'web';
    const state = filesService.storeState();
    try {
      return {
        ok: true,
        state,
        identity: identityKeys.getState(),
        items: filesService.userListShared(r),
        summary: filesService.summary(r),
      };
    } catch (err) {
      // §10.5, §10.7: while the shared key is not in memory the usage still shows.
      return { ok: false, state, identity: identityKeys.getState(), summary: filesService.summary(r), error: toWire(err) };
    }
  });
  ipcMain.handle('dapps:files-private', () => {
    try {
      const state = filesService.storeState();
      const folders = filesService.userListPrivate().map((f) => {
        const rec = dappsStore.get(f.key);
        return {
          ...f,
          name: rec?.manifest?.name || rec?.name || null,
          orphan: !rec,
          // A folder left by a signing-key warning belongs to a previous build too.
          previousBuild: !rec || rec.pending?.kind === 'key-change',
          realm: realmOfKey(f.key),
          limit: LIMITS.PRIVATE_LIMIT,
        };
      });
      return { ok: true, state, identity: identityKeys.getState(), folders };
    } catch (err) {
      return { ok: false, error: toWire(err) };
    }
  });
  ipcMain.handle('dapps:files-private-list', (event, key) => {
    try {
      return { ok: true, items: filesService.userListPrivateFiles(key) };
    } catch (err) {
      return { ok: false, error: toWire(err) };
    }
  });
  ipcMain.handle('dapps:files-delete', (event, { root, realm, author, key, name } = {}) => {
    try {
      const ok =
        root === 'shared'
          ? filesService.userDeleteShared(realm === 'dev' ? 'dev' : 'web', author, name)
          : filesService.userDeletePrivate(key, name);
      broadcastChanged(null);
      return { ok };
    } catch (err) {
      return { ok: false, error: toWire(err) };
    }
  });
  ipcMain.handle('dapps:files-purge-previous', (event, root) => {
    try {
      const ok = filesService.purgePreviousIdentity(root);
      broadcastChanged(null);
      return { ok };
    } catch (err) {
      return { ok: false, error: toWire(err) };
    }
  });
  ipcMain.handle('dapps:files-delete-private-folder', (event, key) => {
    try {
      const n = filesService.removePrivateFolder(key);
      broadcastChanged(key);
      return { ok: true, deleted: n };
    } catch (err) {
      return { ok: false, error: toWire(err) };
    }
  });
  ipcMain.handle('dapps:files-add', async (event, realm) => {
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
        added.push(await filesService.userAddShared(realm === 'dev' ? 'dev' : 'web', fp, 'user'));
      } catch (err) {
        errors.push({ file: path.basename(fp), error: toWire(err) });
      }
    }
    broadcastChanged(null);
    return { ok: true, added, errors };
  });
  ipcMain.handle('dapps:files-export', async (event, { root, realm, author, key, name } = {}) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    // §10.7: a private export needs the private key; while sealed, a shared one too.
    const st = identityKeys.getState();
    if ((root === 'private' && st.locked) || st.sealed) {
      const gate = await gateWidening(event.sender, 'Export a file');
      if (gate) return { ok: false, refused: gate.reason };
    }
    try {
      const r = await (root === 'shared'
        ? filesService.userReadShared(realm === 'dev' ? 'dev' : 'web', author, name)
        : filesService.userReadPrivate(key, name));
      if (!r) return { ok: false };
      const saved = await exportBytes(win, name, r.bytes);
      return { ok: saved };
    } catch (err) {
      return { ok: false, error: toWire(err) };
    }
  });
  ipcMain.handle('dapps:files-set-pool-cap', async (event, bytes) => {
    if (Number(bytes) > grants.getPoolCap()) {
      const gate = await gateWidening(event.sender, 'Raise total dapp storage');
      if (gate) return refused(null, grants.getPoolCap(), gate);
    }
    grants.setPoolCap(Number(bytes));
    broadcastChanged(null);
    return grants.getPoolCap();
  });
  ipcMain.handle('dapps:files-set-allowance', async (event, { key, bytes } = {}) => {
    if (Number(bytes) > grants.getSharedAllowance(key)) {
      const gate = await gateWidening(event.sender, 'Raise the shared allowance');
      if (gate) return refused(key, grants.getSharedAllowance(key), gate);
    }
    grants.setSharedAllowance(key, Number(bytes));
    broadcastChanged(key);
    return grants.getSharedAllowance(key);
  });

  // Store changes reach pages and surfaces.
  grants.onChange((key) => {
    if (key) emitCapabilitiesChanged(key);
  });
  // §6.11: the identity vault's state reaches added dapps (`identityChanged`),
  // settles prompts waiting on an unlock or an identity from any source, and
  // repaints the surfaces.
  identityKeys.attach();
  identityKeys.onChange((st) => {
    if (st.exists) {
      identityEpoch++;
      broker.settleKind('create-identity', { outcome: 'created' });
    }
    if (!st.locked) broker.settleKind('unlock', { outcome: 'unlocked' });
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
 */
function shippedCallRefusal(origin, provider, tier = null) {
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
  grants.revoke(key, ids);
  activity.record(key, { provider: 'core', action: 'relinquished', target: ids.join(', ') });
  emitCapabilitiesChanged(key);
  broadcastChanged(key);
}

/** Publish hook (providers/files.md §8.6): called by the Swarm publish path with the bytes' CID. */
function onSwarmPublished(origin, cid, reference) {
  return filesService.markPublishedByCid(origin, cid, reference);
}

/** Activity log entry for a shipped provider's write or always-allow action (§6.12). */
function recordShippedActivity(
  origin,
  provider,
  method,
  { target = null, size = null, auto = false } = {}
) {
  const key = origin;
  if (!key || !dappsStore.get(key)) return;
  activity.record(key, { provider, action: method.replace(/^[a-z]+_/, ''), target, size, auto });
}

module.exports = {
  registerDappsIpc,
  isUnifiedDapp,
  shippedCallRefusal,
  shippedPromptRequired,
  relinquishProvider,
  onSwarmPublished,
  recordShippedActivity,
  removeDapp,
  removeDappWithAnswers,
  resolvePending,
  pendingModel,
  summary,
  detailsFor,
  // for tests
  _internals: {
    handleRequest,
    checkSite,
    reconcile,
    governingManifest,
    broker,
    siteCache,
    describeSender,
    runConsent,
    applyAdd,
    // The harness empties the per-key budgets (§7.12) so the fixtures' slow
    // checks run in seconds instead of pacing themselves against the minute.
    resetBudgets() {
      for (const b of [callBudget, byteBudget, writeBudget, web3FetchBudget]) b.reset();
    },
    /** Tests stand in for the guest's input stream (providers/files.md §8.8). */
    setGestureProbe(fn) {
      lastUserGestureAt = fn;
    },
  },
};
