'use strict';

// Custody outlives a model turn, Stop, and AI runtime disposal. Weak ownership
// disappears with the actual guest, or when the user explicitly takes control.
const agentPages = new WeakSet();
// Counts the times a page has passed into Agent custody: an answer the user
// gave while the Agent held it does not outlive a release.
const custodyEpochs = new WeakMap();
// Told when a page passes into or out of Agent custody: the dapps log ends
// the visit open on it and begins another, so no visit is both the user's
// and the Agent's.
const custodyListeners = new Set();
function onCustodyChanged(listener) {
  if (typeof listener !== 'function') return () => {};
  custodyListeners.add(listener);
  return () => custodyListeners.delete(listener);
}
function setAgentPageCustody(contents, owned) {
  if (!contents || typeof contents !== 'object') return;
  const held = agentPages.has(contents);
  if (owned && !held) {
    custodyEpochs.set(contents, (custodyEpochs.get(contents) || 0) + 1);
  }
  if (owned) agentPages.add(contents);
  else agentPages.delete(contents);
  if (Boolean(owned) === held) return;
  for (const listener of custodyListeners) {
    try {
      listener(contents, Boolean(owned));
    } catch {
      /* A listener's failure changes nothing about custody. */
    }
  }
}
const isAgentPage = contents => Boolean(contents && agentPages.has(contents));
const custodyEpoch = contents => (contents && custodyEpochs.get(contents)) || 0;

function guestForId(webContentsId) {
  if (!Number.isInteger(webContentsId) || webContentsId < 0) return null;
  try {
    return require('electron').webContents?.fromId?.(webContentsId) || null;
  } catch {
    return null;
  }
}

// Main's own custody reading for a page request named by guest id.
const isAgentPageId = webContentsId => isAgentPage(guestForId(webContentsId));

// A standing grant that spends without a prompt (an x402 payment cap) may
// answer only for a live guest main can attribute the request to, outside
// Agent custody. An unattributable request (a service worker's, a guest that
// is already gone) is refused like an Agent one.
function isUserPageId(webContentsId) {
  const contents = guestForId(webContentsId);
  return Boolean(contents) && !contents.isDestroyed?.() && !isAgentPage(contents);
}

// A site's auto-approve rule may answer only for a live guest of the chrome
// window that relayed the request, and never for one in Agent custody. An
// unattributable request is refused like an Agent one.
function autoApproveRefused(sender, webContentsId) {
  const contents = guestForId(webContentsId);
  if (!contents || contents.isDestroyed?.() || isAgentPage(contents)) return true;
  return !Number.isInteger(sender?.id) || contents.hostWebContents?.id !== sender.id;
}

module.exports = {
  setAgentPageCustody,
  onCustodyChanged,
  isAgentPage,
  custodyEpoch,
  isAgentPageId,
  isUserPageId,
  autoApproveRefused,
};
