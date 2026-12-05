/**
 * Radicle Provider — main-process authority.
 *
 * Handles `radicle_*` RPC methods for the page-facing window.radicle
 * provider. Mirrors the Swarm provider's trust model
 * (swarm-provider-ipc.js): the renderer is first-party code that derives
 * the origin from the per-webview display URL and runs the consent UX;
 * this module re-validates EVERYTHING — params, permissions, tier grants —
 * regardless of what the renderer did.
 *
 * Scope: actions only. Reads of public repo data are permission-free
 * `rad:` URL fetches handled by rad-protocol.js, not provider methods.
 *
 * Tiers (see docs/radicle-provider-api.md):
 *  - none:       radicle_getCapabilities
 *  - connection: radicle_getNodeStatus, radicle_listSeededRepos,
 *                radicle_seed, radicle_unseed, radicle_sync,
 *                radicle_getSeedStatus, radicle_disconnect
 *  - signing:    radicle_getIdentity, radicle_createIssue,
 *                radicle_commentIssue, radicle_editIssueState,
 *                radicle_commentPatch
 *
 * Seeding is honest about replication: radicle_seed writes the policy and
 * kicks off a background fetch, returning immediately with an initial
 * status. Progress is pushed through the provider's `seedStatus` event;
 * radicle_getSeedStatus remains the snapshot/reload path, and radicle_sync
 * restarts the fetch (the retry path) for repos that are already seeded —
 * it can never start seeding a new one. See seed-status.js.
 */

const { ipcMain, BrowserWindow } = require('electron');
const log = require('../logger');
const IPC = require('../../shared/ipc-channels');
const embedded = require('../radicle-embedded');
const {
  getCurrentStatus,
  getConnections,
  seedRepository,
  unseedRepository,
  getSeedFetchStatus,
  unsubscribeSeedStatus,
  refetchRepository,
  validateAndNormalizeRid,
  getNodeAlias,
  setNodeAlias,
  isDisabledForProfile,
  STATUS,
} = require('../radicle-manager');
const cob = require('./cob-service');
const permissions = require('./radicle-permissions');
const { isAgentPageId, autoApproveRefused } = require('../wallet/agent-tab-custody');

const SPEC_VERSION = '0.2';

const ERRORS = {
  USER_REJECTED: { code: 4001, message: 'User rejected the request' },
  UNAUTHORIZED: { code: 4100, message: 'Unauthorized' },
  UNSUPPORTED_METHOD: { code: 4200, message: 'Unsupported method' },
  UNAVAILABLE: { code: 4900, message: 'Radicle unavailable' },
  INVALID_PARAMS: { code: -32602, message: 'Invalid params' },
  INTERNAL: { code: -32603, message: 'Internal error' },
};

function providerError(base, message, data) {
  const err = { code: base.code, message: message || base.message };
  if (data) err.data = data;
  return err;
}

// method -> required grant this process checks. The node-tier per-repo
// consent prompt for `radicle_seed`/`radicle_unseed` is the renderer's
// (radicle-provider.js NODE_METHODS): both are recorded here as needing
// the connection grant, and neither reaches main without its prompt.
const METHOD_TIERS = {
  radicle_requestAccess: 'connection',
  radicle_getCapabilities: 'none',
  radicle_getNodeStatus: 'connection',
  radicle_listSeededRepos: 'connection',
  radicle_seed: 'connection',
  radicle_unseed: 'connection',
  radicle_sync: 'connection',
  radicle_getSeedStatus: 'connection',
  radicle_disconnect: 'connection',
  radicle_getIdentity: 'signing',
  radicle_createIssue: 'signing',
  radicle_commentIssue: 'signing',
  radicle_editIssueState: 'signing',
  radicle_commentPatch: 'signing',
};

// The unified-sheet row each method needs from a dapp added through
// window.dapp (providers/radicle.md §4): main refuses a row the dapp does not
// hold, or holds paused, whatever the shipped store says.
const UNIFIED_TIER = {
  radicle_seed: 'node',
  radicle_unseed: 'node',
  radicle_sync: 'node',
  radicle_getIdentity: 'signing',
  radicle_createIssue: 'signing',
  radicle_commentIssue: 'signing',
  radicle_editIssueState: 'signing',
  radicle_commentPatch: 'signing',
};

// Write methods are rate-limited per dapp key (providers/radicle.md §4.1,
// §10.10): 60 per fixed minute, reported as the core `-32005` with
// `data.retryAfterMs` (SPEC.md §7.12). The limit is this specification's,
// not a shipped one, so it is not a legacy `-32602` exception.
const WRITE_METHODS = new Set([
  'radicle_seed',
  'radicle_unseed',
  'radicle_sync',
  'radicle_createIssue',
  'radicle_commentIssue',
  'radicle_editIssueState',
  'radicle_commentPatch',
]);
const WRITES_PER_MINUTE = 60;
const { RateLimiter } = require('../dapps/rate-limiter');
const writeBudget = new RateLimiter({ maxCalls: WRITES_PER_MINUTE });

const KNOWN_METHODS = new Set(Object.keys(METHOD_TIERS));
const PUSH_METHODS = new Set(['radicle_seed', 'radicle_sync', 'radicle_getSeedStatus']);
const seedStatusBroadcasters = new Map();

// Methods that report or change grant/node state rather than requiring a
// running node — a dApp must be able to connect (and disconnect) while
// the node is down.
const WORKS_WHILE_STOPPED = new Set([
  'radicle_getNodeStatus',
  'radicle_requestAccess',
  'radicle_disconnect',
]);

function nodeRunning() {
  return getCurrentStatus().status === STATUS.RUNNING;
}

function getSeedStatusBroadcaster(origin) {
  let broadcast = seedStatusBroadcasters.get(origin);
  if (broadcast) return broadcast;
  broadcast = (data) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.webContents.isDestroyed()) {
        win.webContents.send(IPC.RADICLE_PROVIDER_EVENT, {
          event: 'seedStatus',
          origin,
          data,
        });
      }
    }
  };
  seedStatusBroadcasters.set(origin, broadcast);
  return broadcast;
}

function removeSeedStatusBroadcaster(origin) {
  const broadcast = seedStatusBroadcasters.get(origin);
  if (broadcast) unsubscribeSeedStatus(broadcast);
  seedStatusBroadcasters.delete(origin);
}

function unavailableReason(origin) {
  if (isDisabledForProfile()) return 'profile-disabled';
  if (!permissions.getPermission(origin)) return 'not-connected';
  const { status } = getCurrentStatus();
  if (status !== STATUS.RUNNING) {
    return status === STATUS.STARTING ? 'node-not-ready' : 'node-stopped';
  }
  return null;
}

// ---------------------------------------------------------------------------
// Method handlers. Origin is the renderer-derived display origin; permission
// checks against it have already been re-done in executeRadicleMethod.

async function handleGetCapabilities(origin) {
  const reason = unavailableReason(origin);
  return {
    specVersion: SPEC_VERSION,
    canUseNode: reason === null,
    reason,
    writes: ['issue', 'issueComment', 'issueState', 'patchComment'],
  };
}

async function handleGetNodeStatus(origin) {
  const { status } = getCurrentStatus();
  const result = { running: status === STATUS.RUNNING, status };
  if (status === STATUS.RUNNING) {
    const conn = await getConnections();
    if (conn.success) result.peers = conn.count;
  }
  // The alias is public data (gossiped network-wide with the node
  // announcement), so a connected origin may see it. The NID stays behind
  // the signing grant — it pins the user to a specific node identity.
  if (status === STATUS.RUNNING) {
    try {
      const identity = await cob.getIdentity();
      result.alias = identity.alias;
      if (permissions.hasSigningGrant(origin)) result.nid = identity.nid;
    } catch (err) {
      log.warn(`[radicle-provider] getNodeStatus identity lookup failed: ${err.message}`);
    }
  }
  return result;
}

async function handleListSeededRepos() {
  try {
    return await embedded.listSeededRepos();
  } catch (err) {
    throw providerError(ERRORS.INTERNAL, err.message || 'repo listing failed');
  }
}

function requireRidParam(params) {
  const fullRid = validateAndNormalizeRid(params?.rid);
  if (!fullRid) {
    throw providerError(ERRORS.INVALID_PARAMS, 'Invalid Radicle repository ID', {
      reason: 'invalid_rid',
    });
  }
  return fullRid;
}

// Whether the node already holds a seeding policy for `rid`; a lookup that
// fails counts as seeded, so a dapp never gains a repo it cannot be shown to
// have started seeding.
async function alreadySeeded(rid) {
  try {
    const repos = await embedded.listSeededRepos();
    return !Array.isArray(repos) || repos.some((repo) => repo?.rid === rid);
  } catch (err) {
    log.warn(`[Radicle] Could not read seeding policies for ${rid}:`, err.message);
    return true;
  }
}

async function handleSeed(origin, params, onSeedStatus) {
  const rid = requireRidParam(params);
  // Seed record (providers/radicle.md §8, §10.3): the connected origin, a
  // dapp or a site that was never added, owns the repos it started seeding. A
  // repo seeded before this call, by hand or by another origin, is never
  // attributed to it, so its unseed keeps prompting as not its own.
  const claim = !permissions.seedOwner(rid) && !(await alreadySeeded(rid));
  const result = onSeedStatus
    ? await seedRepository(rid, onSeedStatus)
    : await seedRepository(rid);
  if (!result.success) {
    throw providerError(ERRORS.INTERNAL, result.error?.message || 'seed failed', {
      reason: 'seed_failed',
    });
  }
  if (claim) permissions.recordSeed(origin, rid);
  return { rid, seeded: true, status: result.status };
}

async function handleUnseed(origin, params) {
  const rid = requireRidParam(params);
  const result = await unseedRepository(rid);
  if (!result.success) {
    throw providerError(ERRORS.INTERNAL, result.error?.message || 'unseed failed', {
      reason: 'unseed_failed',
    });
  }
  permissions.removeSeedRecord(rid);
  return { rid, seeded: false };
}

async function handleSync(origin, params, onSeedStatus) {
  const rid = requireRidParam(params);
  // Non-blocking: (re)start the background fetch and report where it
  // stands. Subsequent transitions are emitted as `seedStatus` events.
  const result = onSeedStatus
    ? await refetchRepository(rid, onSeedStatus)
    : await refetchRepository(rid);
  if (!result.success) {
    // sync is the retry path for a repo the user already seeded; it must
    // not become a second, promptless way to start seeding one (the
    // native fetch writes the policy). radicle_seed — with its per-repo
    // consent prompt — is the only way in.
    if (result.error?.code === 'NOT_SEEDED') {
      throw providerError(ERRORS.INVALID_PARAMS, result.error.message, {
        reason: 'not_seeded',
      });
    }
    throw providerError(ERRORS.INTERNAL, result.error?.message || 'sync failed', {
      reason: 'sync_failed',
    });
  }
  return { rid, status: result.status };
}

async function handleGetSeedStatus(origin, params, onSeedStatus) {
  const rid = requireRidParam(params);
  const result = onSeedStatus
    ? await getSeedFetchStatus(rid, onSeedStatus)
    : await getSeedFetchStatus(rid);
  if (!result.success) {
    throw providerError(ERRORS.INTERNAL, result.error?.message || 'status unavailable', {
      reason: 'status_failed',
    });
  }
  return result.status; // includes rid
}

/** Translate cob-service errors into provider errors. */
function wrapCobError(err) {
  if (err instanceof cob.CobValidationError) {
    return providerError(ERRORS.INVALID_PARAMS, err.message, { reason: err.reason });
  }
  return providerError(ERRORS.INTERNAL, err.message, err.reason ? { reason: err.reason } : null);
}

async function handleCobWrite(fn, params) {
  try {
    return await fn(params);
  } catch (err) {
    throw err.code ? err : wrapCobError(err);
  }
}

// ---------------------------------------------------------------------------

/**
 * Execute a provider method with full re-validation. The renderer has
 * already run consent UX; this is the authority layer.
 * @param {string} method
 * @param {object} params
 * @param {string} origin - display-URL-derived origin from the renderer
 */
// Required lazily: the dapp core requires this module's store through
// shipped-providers.js, and the hooks here must not load it at require time.
function dappsCore() {
  return require('../dapps/core');
}

// Writes the dapp activity log records (SPEC.md §6.12).
const LOGGED_METHODS = new Set([
  'radicle_seed',
  'radicle_unseed',
  'radicle_sync',
  'radicle_createIssue',
  'radicle_commentIssue',
  'radicle_editIssueState',
  'radicle_commentPatch',
]);

const textBytes = (...parts) =>
  parts.reduce((n, t) => n + (typeof t === 'string' ? Buffer.byteLength(t, 'utf8') : 0), 0);
const shortText = (v) => (typeof v === 'string' && v ? v.slice(0, 200) : undefined);

/**
 * What the dapp activity log records of a call (providers/radicle.md §9.4):
 * its target, its size and what the table adds. Never a title or a body.
 * Null for a method the log does not record.
 */
function activityShape(method, params, result = null) {
  if (!LOGGED_METHODS.has(method)) return null;
  const p = params && typeof params === 'object' ? params : {};
  const rid = shortText(p.rid);
  const cob = (id) => [rid, shortText(id)].filter(Boolean).join(' ') || undefined;
  switch (method) {
    case 'radicle_createIssue': {
      const id = shortText(result?.id) || shortText(result?.issueId);
      return {
        target: rid,
        size: textBytes(p.title, p.description),
        ...(id ? { detail: { id } } : {}),
      };
    }
    case 'radicle_commentIssue':
      return { target: cob(p.issueId), size: textBytes(p.body) };
    case 'radicle_commentPatch':
      return { target: cob(p.patchId), size: textBytes(p.body) };
    case 'radicle_editIssueState':
      return {
        target: cob(p.issueId),
        ...(shortText(p.state) ? { detail: { state: shortText(p.state) } } : {}),
      };
    default:
      return { target: rid };
  }
}

/** What answered for the call (SPEC.md §6.12 `via`); `radicle_sync` never prompts, so the grant did. */
function activityVia(method, meta) {
  if (!meta?.approval) return 'grant';
  if (meta.approval === 'auto') return 'always-allow';
  return isAgentPageId(meta.webContentsId) ? 'custody' : 'prompt';
}

async function executeRadicleMethod(
  method,
  params = {},
  origin,
  { onSeedStatus, userDriven = false } = {}
) {
  if (!KNOWN_METHODS.has(method)) {
    throw providerError(ERRORS.UNSUPPORTED_METHOD, `Unknown method: ${method}`);
  }
  if (!origin || typeof origin !== 'string') {
    throw providerError(ERRORS.UNAUTHORIZED, 'Missing origin');
  }
  if (isDisabledForProfile()) {
    throw providerError(ERRORS.UNAVAILABLE, 'Radicle is disabled for this profile', {
      reason: 'profile-disabled',
    });
  }

  const tier = METHOD_TIERS[method];
  if (tier !== 'none') {
    // A dapp added through window.dapp that is paused, has an update pending
    // or does not hold the row this method needs gets no such call
    // (providers/radicle.md §10.9), nor any while the vault is sealed (§10.11).
    // The user's own action from the details page (undoing a seed) is not the
    // dapp's call.
    const core = dappsCore();
    const refusal = userDriven
      ? null
      : core.shippedCallRefusal(origin, 'radicle', UNIFIED_TIER[method] || null);
    if (refusal) throw providerError({ code: refusal.code, message: refusal.message }, refusal.message, refusal.data);
    if (!userDriven && WRITE_METHODS.has(method) && core.isUnifiedDapp(origin)) {
      const retryAfterMs = writeBudget.charge(origin);
      if (retryAfterMs !== null) {
        throw providerError({ code: -32005, message: 'Rate limited' }, 'Rate limited', { retryAfterMs });
      }
    }
    // The user's own unseed needs no connection of the dapp's: its seed
    // records are kept through a revoke so that it can be asked (§8).
    if (!userDriven && !permissions.getPermission(origin)) {
      throw providerError(ERRORS.UNAUTHORIZED, 'Origin not connected', {
        reason: 'not_connected',
      });
    }
    if (tier === 'signing' && !permissions.hasSigningGrant(origin)) {
      throw providerError(ERRORS.UNAUTHORIZED, 'Origin lacks the signing grant', {
        reason: 'signing_not_granted',
      });
    }
    if (!nodeRunning() && !WORKS_WHILE_STOPPED.has(method)) {
      throw providerError(ERRORS.UNAVAILABLE, 'Radicle node is not running', {
        reason: 'node-stopped',
      });
    }
    permissions.updateLastUsed(origin);
  }

  switch (method) {
    case 'radicle_requestAccess':
      // Reaching here means the permission record exists (tier check above);
      // the renderer granted it via the consent prompt before forwarding.
      return {
        connected: true,
        origin: permissions.getPermission(origin).origin,
        capabilities: await handleGetCapabilities(origin),
      };
    case 'radicle_getCapabilities':
      return handleGetCapabilities(origin);
    case 'radicle_getNodeStatus':
      return handleGetNodeStatus(origin);
    case 'radicle_listSeededRepos':
      return handleListSeededRepos();
    case 'radicle_seed':
      return handleSeed(origin, params, onSeedStatus);
    case 'radicle_unseed':
      return handleUnseed(origin, params);
    case 'radicle_sync':
      return handleSync(origin, params, onSeedStatus);
    case 'radicle_getSeedStatus':
      return handleGetSeedStatus(origin, params, onSeedStatus);
    case 'radicle_disconnect':
      // An origin may relinquish its own grant (connection AND signing) —
      // the inverse of requestAccess, no consent needed. An added dapp's
      // Radicle rows live on the unified record: they go with it.
      permissions.revokePermission(origin);
      removeSeedStatusBroadcaster(origin);
      dappsCore().relinquishProvider(origin, 'radicle');
      return { connected: false };
    case 'radicle_getIdentity':
      return handleCobWrite(() => cob.getIdentity(), params);
    case 'radicle_createIssue':
      return handleCobWrite((p) => cob.createIssue(p), params);
    case 'radicle_commentIssue':
      return handleCobWrite((p) => cob.commentIssue(p), params);
    case 'radicle_editIssueState':
      return handleCobWrite((p) => cob.editIssueState(p), params);
    case 'radicle_commentPatch':
      return handleCobWrite((p) => cob.commentPatch(p), params);
    /* istanbul ignore next -- KNOWN_METHODS guard makes this unreachable */
    default:
      throw providerError(ERRORS.UNSUPPORTED_METHOD, `Unknown method: ${method}`);
  }
}

// Seed/unseed run without a prompt only when the site's node auto-approve
// rule answers. The renderer reports the path it took in `meta.approval`
// ('user' after the prompt, 'auto' when the rule answered) and names the
// requesting guest in `meta.webContentsId`. A guest in Agent custody, or an
// automatic request main cannot attribute to a guest of the sending window,
// is refused on main's own custody reading — the refusal wallet-ipc.js
// applies to dApp auto-approve rules.
const AUTO_APPROVABLE_METHODS = new Set(['radicle_seed', 'radicle_unseed']);

// COB writes sign with the user's node identity and publish irrevocably.
// The site's standing signing grant answers them without a prompt, so it is
// the same kind of automatic approval: only 'user' (the renderer showed the
// per-write prompt) skips the check, and a request that names no path is
// read as the grant answering.
const SIGNED_WRITE_METHODS = new Set([
  'radicle_createIssue',
  'radicle_commentIssue',
  'radicle_editIssueState',
  'radicle_commentPatch',
]);

function agentCustodyRefusal(sender, method, meta) {
  const signedWrite = SIGNED_WRITE_METHODS.has(method);
  if (!signedWrite && !AUTO_APPROVABLE_METHODS.has(method)) return null;
  if (meta?.approval === 'user') return null;
  const webContentsId = meta?.webContentsId;
  const automatic = signedWrite || meta?.approval === 'auto';
  if (
    isAgentPageId(webContentsId) ||
    (automatic && autoApproveRefused(sender, webContentsId))
  ) {
    return providerError(
      ERRORS.UNAUTHORIZED,
      'A page in Agent custody needs approval for this action',
      { reason: 'agent_custody' }
    );
  }
  return null;
}

// A dapp added through window.dapp holds radicle:signing per call
// (providers/radicle.md §3): each signed write is shown to the user unless
// the row's always-allow is on. The renderer draws that prompt, so main
// refuses a write that reports no prompt, whatever the renderer's view of
// the dapp was when it decided.
function unifiedPromptRefusal(method, origin, meta) {
  if (!SIGNED_WRITE_METHODS.has(method) || meta?.approval === 'user') return null;
  if (!dappsCore().shippedPromptRequired(origin, 'radicle', 'signing')) return null;
  return providerError(ERRORS.UNAUTHORIZED, 'This dapp needs approval for each signed write', {
    reason: 'prompt_required',
  });
}

function registerRadicleProviderIpc() {
  // Chrome-facing alias management (sidebar Nodes tab). Registered here —
  // not in radicle-manager — because the alias write must also invalidate
  // cob-service's memoized identity, and cob-service depends on the
  // manager (registering there would create a require cycle).
  ipcMain.handle(IPC.RADICLE_GET_ALIAS, () => getNodeAlias());
  ipcMain.handle(IPC.RADICLE_SET_ALIAS, async (_event, alias) => {
    const result = await setNodeAlias(alias);
    if (result.success) cob.clearIdentityCache();
    return result;
  });

  ipcMain.handle(IPC.RADICLE_PROVIDER_EXECUTE, async (event, { method, params, origin, meta } = {}) => {
    const refusal = agentCustodyRefusal(event?.sender, method, meta) || unifiedPromptRefusal(method, origin, meta);
    if (refusal) return { error: refusal };
    const hadBroadcaster = seedStatusBroadcasters.has(origin);
    const onSeedStatus = PUSH_METHODS.has(method)
      ? getSeedStatusBroadcaster(origin)
      : undefined;
    // Dapp activity log (SPEC.md §6.12): the call done, failed after it was
    // authorised, or stopped by a limit; nothing for a call that never came to act.
    const logActivity = (result, failure) => {
      if (!LOGGED_METHODS.has(method) || (!result && !failure)) return;
      dappsCore().recordShippedActivity(origin, 'radicle', method, {
        ...activityShape(method, params, result),
        via: activityVia(method, meta),
        guestId: meta?.webContentsId,
        ...(failure || {}),
      });
    };
    try {
      const result = await executeRadicleMethod(method, params, origin, { onSeedStatus });
      logActivity(result || {}, null);
      return { result };
    } catch (err) {
      logActivity(
        null,
        // providers/radicle.md §9.4: a COB write that rejects `announce_failed`
        // was made before announcing it failed, so it is `failed` despite its code.
        typeof err?.code === 'number'
          ? dappsCore().shippedFailure(err, ['announce_failed'])
          : { outcome: 'failed', code: -32603, reason: 'internal' }
      );
      if (onSeedStatus && !hadBroadcaster) removeSeedStatusBroadcaster(origin);
      if (err && typeof err.code === 'number') {
        return { error: err };
      }
      log.error(`[radicle-provider] ${method} failed: ${err?.message || err}`);
      return { error: { ...ERRORS.INTERNAL, message: err?.message || 'Internal error' } };
    }
  });
  log.info('[radicle-provider] IPC handler registered');
}

module.exports = {
  executeRadicleMethod,
  registerRadicleProviderIpc,
  activityShape,
};
