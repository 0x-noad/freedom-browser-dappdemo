/**
 * Radicle Provider Handler (Renderer Side)
 *
 * Routes window.radicle requests from webviews through consent UX and
 * forwards them to the main-process authority (radicle-provider-ipc.js).
 * Mirrors swarm-provider.js.
 *
 * webview (window.radicle) → renderer (this) → main (the authority)
 */

import { getPermissionKey } from './dapp-provider.js';
import { getDisplayUrlForWebview, isTabAgentOwned } from './tabs.js';
import { isAddedDapp } from './dapps-tab.js';
import { promptPerCall } from './dapps-percall.js';
import { trackGuestMainFrame, isFromGuestMainFrame } from './guest-main-frame.js';
import {
  showRadicleConnect,
  showRadicleSeedApproval,
  showRadicleUnseedApproval,
  showRadicleSigningApproval,
  showRadicleSignedWriteApproval,
  dismissRadicleConsent,
} from './radicle-consent.js';

const ERRORS = {
  UNAUTHORIZED: { code: 4100, message: 'Origin not authorized' },
  INTERNAL_ERROR: { code: -32603, message: 'Internal error' },
  NAVIGATED: { code: 4900, message: 'Document navigated away before the request completed' },
};

// Node-tier methods that mutate the user's seeding policy for one repo.
// Each takes a per-repo consent prompt (unless auto-approve is on).
const NODE_METHODS = new Set(['radicle_seed', 'radicle_unseed']);

// Signing-tier methods that sign and publish with the user's node identity
// (radicle_getIdentity only discloses it).
const SIGNED_WRITE_METHODS = new Set([
  'radicle_createIssue',
  'radicle_commentIssue',
  'radicle_editIssueState',
  'radicle_commentPatch',
]);

const SIGNING_METHODS = new Set(['radicle_getIdentity', ...SIGNED_WRITE_METHODS]);

// Per-webview navigation generation, bumped on every committed navigation
// and on webview destruction. Requests capture the generation on arrival;
// consent, grants, execution, and response delivery are all bound to it, so
// approvals granted while a prompt was open can never apply to a replacement
// document, and responses (whose ids a new document could reuse) are never
// delivered into a document that didn't make the request.
const navigationGenerations = new WeakMap();
const providerWebviews = new Set();

const getNavigationGeneration = (webview) => navigationGenerations.get(webview) ?? 0;

/** Called from tabs.js when creating a webview. */
export function setupRadicleProvider(webview) {
  if (!webview) return;
  providerWebviews.add(webview);

  trackGuestMainFrame(webview);
  webview.addEventListener('ipc-message', (event) => {
    if (event.channel === 'radicle:provider-request') {
      // Top frame only — see guest-main-frame.js (audit O-6).
      if (!isFromGuestMainFrame(webview, event)) return;
      handleRadicleRequest(webview, event.args[0]);
    }
  });

  const invalidateDocument = () => {
    navigationGenerations.set(webview, getNavigationGeneration(webview) + 1);
    // A consent prompt opened for the replaced (or closed) document is moot;
    // leaving it up would let the user approve on behalf of a page that no
    // longer exists.
    dismissRadicleConsent(webview);
  };
  webview.addEventListener('did-navigate', invalidateDocument);
  webview.addEventListener('destroyed', () => {
    providerWebviews.delete(webview);
    invalidateDocument();
  });
}

window.radicleProvider?.onEvent?.(({ event, origin, data }) => {
  for (const webview of providerWebviews) {
    if (getPermissionKey(getDisplayUrlForWebview(webview)) === origin) {
      sendRadicleEvent(webview, event, data);
    }
  }
});

const isAgentHeld = (webview) => isTabAgentOwned?.(Number(webview.dataset?.tabId)) === true;

// SPEC §9.2: on a tab Freedom Agent holds, refusing an added dapp's write is
// `4100 agent_custody`; anywhere else it is the prompt's own 4001.
async function approveWrite(webview, permissionKey, method, params, show) {
  const custody = isAgentHeld(webview) && isAddedDapp(permissionKey);
  try {
    return await show();
  } catch (err) {
    // SPEC §6.12: a call the user refused on its prompt is an entry in the
    // dapp activity log; main names the dapp and the target (never a body).
    // A prompt that was busy, or withdrawn with its document, was not answered.
    const refused = err?.code === 4001 && !err.busy && !err.unanswered;
    // The details page's Allow Freedom Agent control is off for this dapp:
    // main refused the prompt without drawing it (4100 agent_custody). It is
    // recorded as a declined custody prompt is.
    const refusedBySetting = err?.code === 4100 && err?.data?.reason === 'agent_custody';
    if ((refused || refusedBySetting) && isAddedDapp(permissionKey) && window.dapps?.noteRefused) {
      const names = {};
      for (const k of ['rid', 'issueId', 'patchId'])
        if (typeof params?.[k] === 'string') names[k] = params[k];
      Promise.resolve(window.dapps.noteRefused(guestIdOf(webview), 'radicle', method, names)).catch(
    () => {}
  );
    }
    if (custody && refused) {
      throw {
        ...ERRORS.UNAUTHORIZED,
        message: 'Declined on a tab Freedom Agent holds',
        data: { reason: 'agent_custody' },
      };
    }
    throw err;
  }
}

// SPEC §6.11: until the first unlock of a session an added dapp is not
// connected. Its call that needs the connection shows the unlock prompt first
// (main's broker, drawn over the dApps pane and bound to the tab); a dismissal
// is `4100 locked`. Main refuses the call itself if it still arrives sealed.
async function awaitSessionUnlock(webview, permissionKey) {
  if (!isAddedDapp(permissionKey) || !window.dapps?.awaitUnseal) return;
  const answer = await window.dapps.awaitUnseal(guestIdOf(webview));
  if (answer?.error) throw answer.error;
}

async function handleRadicleRequest(webview, request) {
  const { id, method, params } = request;

  const displayUrl = getDisplayUrlForWebview(webview);
  const permissionKey = getPermissionKey(displayUrl);
  const generation = getNavigationGeneration(webview);
  // Throws if the webview committed a navigation (or was destroyed) after
  // this request arrived. Checked after every consent prompt and before
  // every grant/forward so nothing executes on behalf of a stale document.
  const assertSameDocument = () => {
    if (getNavigationGeneration(webview) !== generation) {
      throw { ...ERRORS.NAVIGATED };
    }
  };

  try {
    let result;

    if (method !== 'radicle_getCapabilities') {
      await awaitSessionUnlock(webview, permissionKey);
      assertSameDocument();
    }

    if (method === 'radicle_requestAccess') {
      result = await handleRequestAccess(webview, permissionKey, assertSameDocument);
    } else if (method === 'radicle_getCapabilities') {
      result = await forwardToMain(method, params, permissionKey);
    } else if (NODE_METHODS.has(method)) {
      // Node tier: both directions of the seeding policy are a per-repo
      // decision (see docs/radicle-provider-api.md, "Node actions").
      // Seeding commits disk and bandwidth; unseeding silently drops a
      // policy the user chose — and a connected origin can enumerate
      // targets through radicle_listSeededRepos — so neither may run off
      // the lightweight connection grant alone.
      // A tab in Agent custody is always prompted (as dapp-provider.js does
      // for wallet rules); main refuses an automatic one on its own custody
      // reading, so the request names its guest and the path it took.
      await requirePermission(permissionKey);
      // Unseeding a repository this site did not seed (seeded by hand, or
      // by another) always prompts, whatever the auto-approve says
      // (providers/radicle.md §3).
      const seedOwner =
        method === 'radicle_unseed' && window.radiclePermissions.seedOwner
          ? await window.radiclePermissions.seedOwner(params?.rid ?? '', permissionKey)
          : null;
      const notOwnSeed = method === 'radicle_unseed' && seedOwner !== permissionKey;
      const autoApproved =
        Boolean(await window.radiclePermissions.getAutoApprove(permissionKey, 'node')) &&
        !notOwnSeed &&
        !isAgentHeld(webview);
      if (!autoApproved) {
        const showApproval =
          method === 'radicle_seed' ? showRadicleSeedApproval : showRadicleUnseedApproval;
        // SPEC §6.2: an added dapp's seed and unseed are asked in the dApps
        // pane (dapps-percall.js); main decides whether Auto-approve is
        // offered, never for a repository the dapp did not seed.
        await approveWrite(webview, permissionKey, method, params, () =>
          isAddedDapp(permissionKey)
            ? promptPerCall(guestIdOf(webview), 'radicle', method, params)
            : showApproval(permissionKey, params?.rid ?? '', webview, { notOwnSeed })
        );
      }
      assertSameDocument();
      result = await forwardToMain(method, params, permissionKey, {
        webContentsId: guestIdOf(webview),
        approval: autoApproved ? 'auto' : 'user',
      });
    } else if (SIGNING_METHODS.has(method)) {
      await requirePermission(permissionKey);
      const hasGrant = await window.radiclePermissions.hasSigningGrant(permissionKey);
      if (!hasGrant) {
        // One deliberate grant covers the tier — forge UX, like an OAuth
        // scope, not a per-comment prompt. The prompt copy says exactly that.
        await showRadicleSigningApproval(permissionKey, webview);
        assertSameDocument();
        await window.radiclePermissions.grantSigning(permissionKey);
      }
      assertSameDocument();
      if (!SIGNED_WRITE_METHODS.has(method)) {
        result = await forwardToMain(method, params, permissionKey);
      } else {
        // The grant answers a write without a prompt, except on a tab in
        // Agent custody: there the user approves each write's content
        // (main refuses a grant-answered write on its own custody reading).
        // A dapp added through window.dapp holds radicle:signing per call
        // (providers/radicle.md §3): each write prompts with its content
        // unless the row's always-allow is on.
        const agentHeld = isAgentHeld(webview);
        const prompted =
          agentHeld ||
          (isAddedDapp(permissionKey) &&
            !(await window.radiclePermissions.getAutoApprove(permissionKey, 'signing')));
        if (prompted) {
          await approveWrite(webview, permissionKey, method, params, () =>
            isAddedDapp(permissionKey)
              ? promptPerCall(guestIdOf(webview), 'radicle', method, params)
              : showRadicleSignedWriteApproval(permissionKey, method, params, webview, { agentHeld })
          );
          assertSameDocument();
        }
        result = await forwardToMain(method, params, permissionKey, {
          webContentsId: guestIdOf(webview),
          approval: prompted ? 'user' : 'auto',
        });
      }
    } else {
      // Remaining connection-tier methods: getNodeStatus, listSeededRepos,
      // sync, getSeedStatus, disconnect.
      await requirePermission(permissionKey);
      assertSameDocument();
      result = await forwardToMain(method, params, permissionKey);
      if (method === 'radicle_disconnect') {
        // Symmetric with the 'connect' event above. NOTE: if a chrome-side
        // revocation surface (permission-management UI) ever appears, the
        // event should move to main — the authority — so every revocation
        // path emits it, not just this request path.
        assertSameDocument();
        sendRadicleEvent(webview, 'disconnect', { origin: permissionKey });
      }
    }

    if (getNavigationGeneration(webview) !== generation) return;
    sendRadicleResponse(webview, id, result, null);
  } catch (error) {
    // Never deliver a stale response (success or error) into a replacement
    // document — request ids can be reused across navigations.
    if (getNavigationGeneration(webview) !== generation) return;
    sendRadicleResponse(webview, id, null, {
      code: error.code || ERRORS.INTERNAL_ERROR.code,
      message: error.message || ERRORS.INTERNAL_ERROR.message,
      data: error.data,
    });
  }
}

async function handleRequestAccess(webview, permissionKey, assertSameDocument) {
  const existing = await window.radiclePermissions.getPermission(permissionKey);
  if (!existing && isAddedDapp(permissionKey)) {
    // A dapp with a record is connected by a ticked Radicle row on the
    // unified sheet, never by the shipped connect prompt
    // (providers/radicle.md §4); main refuses when the manifest has none.
    const asked = await window.dapps.requestProviderRows(guestIdOf(webview), 'radicle');
    if (asked.error) throw asked.error;
    assertSameDocument();
    return forwardToMain('radicle_requestAccess', {}, permissionKey);
  }
  if (!existing) {
    await showRadicleConnect(permissionKey, webview);
    assertSameDocument();
    await window.radiclePermissions.grantPermission(permissionKey);
    assertSameDocument();
    sendRadicleEvent(webview, 'connect', { origin: permissionKey });
  }
  assertSameDocument();
  return forwardToMain('radicle_requestAccess', {}, permissionKey);
}

async function requirePermission(permissionKey) {
  const permission = await window.radiclePermissions.getPermission(permissionKey);
  if (!permission) {
    throw {
      ...ERRORS.UNAUTHORIZED,
      message: 'Origin not authorized. Call radicle_requestAccess first.',
    };
  }
}

function guestIdOf(webview) {
  try {
    return webview.getWebContentsId?.();
  } catch {
    return undefined;
  }
}

async function forwardToMain(method, params, permissionKey, meta) {
  const response = await (meta
    ? window.radicleProvider.execute(method, params, permissionKey, meta)
    : window.radicleProvider.execute(method, params, permissionKey));
  if (response.error) throw response.error;
  return response.result;
}

function sendRadicleResponse(webview, id, result, error) {
  if (webview && webview.send) {
    webview.send('radicle:provider-response', { id, result, error });
  }
}

export function sendRadicleEvent(webview, event, data) {
  if (webview && webview.send) {
    webview.send('radicle:provider-event', { event, data });
  }
}
