/**
 * The main process's own in-flight fetches of dapp origins (manifests, icons,
 * `dapp_fetch`) that go through `session.fetch`, and so through
 * `session.webRequest`, where the onchain guard would otherwise cancel a
 * `web3:` request it cannot attribute to a top-level navigation.
 *
 * The caller announces the exact URL for the lifetime of the fetch; a guard
 * lets a frameless GET of exactly that URL through. Same shape as
 * `swarm/ant-api-main-dials.js`, kept free of dependencies.
 */

const pending = new Map();

function fetchKey(url) {
  const raw = String(url);
  let key;
  try {
    const parsed = new URL(raw);
    parsed.hash = '';
    key = parsed.href;
  } catch {
    return raw;
  }
  try {
    return decodeURI(key);
  } catch {
    return key;
  }
}

/** Announce a main-process fetch of `url`. Returns a release function (idempotent). */
function announceMainProcessFetch(url) {
  const key = fetchKey(url);
  pending.set(key, (pending.get(key) || 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const count = (pending.get(key) || 0) - 1;
    if (count > 0) pending.set(key, count);
    else pending.delete(key);
  };
}

/** True for a webRequest the main process announced: no webContents, no frame, a GET of an announced URL. */
function isMainProcessFetch(details) {
  const method = String(details?.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') return false;
  if (details?.webContentsId !== undefined && details?.webContentsId !== null) return false;
  if (details?.webContents || details?.frame) return false;
  return pending.has(fetchKey(details?.url));
}

function _resetMainProcessFetchesForTests() {
  pending.clear();
}

module.exports = { announceMainProcessFetch, isMainProcessFetch, _resetMainProcessFetchesForTests };
