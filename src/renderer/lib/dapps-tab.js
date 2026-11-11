/**
 * Dapps tab activation for the shipped prompt screens (FreedomBrowserDappSpec
 * §10.2): a Swarm or Radicle per-call prompt for a dapp added through the
 * unified sheet keeps its shipped screen, but the sidebar switches to the
 * Dapps tab before it is shown. The set of added keys is kept here by
 * dapps-ui.js so the shipped flows can decide synchronously.
 */

const addedDapps = new Map();

/** @param {Array<string | { key: string, name?: string }>} tiles */
export function setAddedDappKeys(tiles) {
  addedDapps.clear();
  for (const t of tiles || []) {
    if (typeof t === 'string') addedDapps.set(t, { key: t, name: t });
    else if (t && typeof t.key === 'string')
      addedDapps.set(t.key, { key: t.key, name: t.name || t.key });
  }
}

export function isAddedDapp(permissionKey) {
  return typeof permissionKey === 'string' && addedDapps.has(permissionKey);
}

/** `{ key, name }` for an added dapp, or null. */
export function addedDapp(permissionKey) {
  return (typeof permissionKey === 'string' && addedDapps.get(permissionKey)) || null;
}

/** SPEC §10.4: the details page URL carries the key as one encoded segment. */
export function detailsUrlFor(key) {
  return `freedom://dapps/${encodeURIComponent(key)}`;
}

// The shell's tab opener, registered by dapps-ui.js so that modules which
// cannot import tabs.js (the wallet subscreens) can still open a details page.
let detailsOpener = null;

export function setDetailsOpener(fn) {
  detailsOpener = typeof fn === 'function' ? fn : null;
}

/** Opens `freedom://dapps/<key>` in a new tab; false when no opener is registered. */
export function openDappDetails(key) {
  if (!detailsOpener) return false;
  detailsOpener(detailsUrlFor(key));
  return true;
}

/** Switch the sidebar to the Dapps tab when the key is an added dapp; call before showing the screen. */
export function activateDappsTabFor(permissionKey) {
  if (!isAddedDapp(permissionKey)) return false;
  const tab = document.querySelector('.sidebar-tab[data-tab="dapps"]');
  if (tab && !tab.classList.contains('active')) tab.click();
  return true;
}
