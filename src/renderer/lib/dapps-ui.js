/**
 * dApps pane, consent sheet and the dApp indicator (SPEC.md §6.5, §5.3, §5.7,
 * §10.1, §10.2). Main owns every decision (src/main/dapps/core.js); this
 * module draws what it is sent through `window.dapps` (src/main/preload.js)
 * and reports the user's answer. UI is a plain first pass.
 */

import { getActiveWebview, openInNewTabWithTarget } from './tabs.js';
import {
  openForConsent as openSidebarForConsent,
  isVisible as isSidebarVisible,
} from './sidebar.js';
import { walletState, registerScreenHider, hideAllSubscreens } from './wallet/wallet-state.js';
import { showVaultUnlock, closeVaultUnlock } from './wallet/vault-unlock.js';
import { showOnboarding } from './onboarding.js';
import { pushDebug } from './debug.js';
import { formatBytes } from './wallet/wallet-utils.js';
import { setAddedDappKeys, setDetailsOpener } from './dapps-tab.js';

const api = () => window.dapps;

let els = {};
let currentPrompt = null; // { token, kind, tabWebContentsId, model } from main
// An update notice or key-change warning drawn from the record, bound to the
// tab it was opened on (§6.7): { key, tabId, shown }. Not shown while another
// tab is in front; null once answered or closed.
let notice = null;
let lastSiteState = null;

const fmtBytes = (n) => (Number.isFinite(n) ? formatBytes(n) : '–');

const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
};

const truncateKey = (key) =>
  key && key.length > 42 ? `${key.slice(0, 24)}…${key.slice(-12)}` : key;

const monogram = (name) => (name || '?').trim().slice(0, 1).toUpperCase() || '?';

// SPEC §4.6: the one warning an unsigned dapp carries wherever its signing state is named.
const UNSIGNED_WARNING = 'This dapp is not signed by its author.';
// SPEC §9.2, verbatim.
const SAFE_READ_WARNING =
  'Freedom Agent is in control of this tab and may see what this dapp reads from its Safe.';

/** SPEC §4.2: the host is older than the manifest's minSpecVersion. */
const needsNewerLine = (minSpecVersion) =>
  minSpecVersion
    ? `Needs Freedom spec ${minSpecVersion} or newer`
    : 'Needs a newer Freedom';

/** A scope in words; `null` or an empty scope is the provider's everything (§6.3). */
function scopeSummary(scope) {
  const parts = [];
  if (scope?.types?.length) parts.push(`types ${scope.types.join(', ')}`);
  if (scope?.authors?.length) parts.push(`from ${scope.authors.join(', ')}`);
  return parts.length ? parts.join('; ') : 'everything';
}

function renderIcon(container, icon, name) {
  container.replaceChildren();
  if (icon) {
    const img = document.createElement('img');
    img.src = icon;
    img.alt = '';
    container.appendChild(img);
  } else {
    container.textContent = monogram(name);
  }
}

function activeTabWebContentsId() {
  try {
    const wv = getActiveWebview();
    return wv ? wv.getWebContentsId() : null;
  } catch {
    return null;
  }
}

function dappsPageUrl(key) {
  return `freedom://dapps/${encodeURIComponent(key)}`;
}

/** Opens one of the two pages at the view asked for, in the tab it already has if any. */
function openInternal(url) {
  openInNewTabWithTarget(url, null, { route: true });
}

// ---------------------------------------------------------------------------
// Indicator (§10.1)
// ---------------------------------------------------------------------------

/** §6.11: the vault exists and has not been unlocked once this session. */
const sealedState = (state) => Boolean(state?.identity?.exists && state.identity.sealed);

/** §10.1: connected is purple; anything else is grey, with a dot for what waits on the user. */
function connectionOf(state) {
  if (!state || state.kind !== 'dapp') return null;
  if (state.promptWaiting) return 'waiting';
  // §10.7: before the first unlock an added dapp waits on it, whatever else is true of it.
  if (state.added && sealedState(state)) return 'locked';
  if (state.pending) return 'update';
  if (!state.added) return 'not-added';
  if (!state.enabled) return 'paused';
  return 'connected';
}

const INDICATOR_WORDS = {
  connected: 'connected',
  waiting: 'a request is waiting',
  update: 'an update is waiting',
  'not-added': 'not added',
  paused: 'paused',
  locked: 'waiting for you to unlock your identity',
};

function paintIndicator(state) {
  const btn = els.indicator;
  if (!btn) return;
  // Always shown on a dapp's tab: no setting hides it (§10.1).
  const conn = connectionOf(state);
  btn.classList.toggle('hidden', !conn);
  if (!conn) return;
  btn.dataset.state = conn === 'connected' ? 'connected' : 'grey';
  // The dot marks what waits on the user: a request, an update, or (for an
  // added dapp, before anything else) the first unlock of the session (§10.1).
  btn.dataset.waiting = String(['waiting', 'update', 'locked'].includes(conn));
  // Colour alone does not say the state: the accessible name does.
  const words = `dApp ${state.key}: ${INDICATOR_WORDS[conn]}`;
  btn.title = words;
  btn.setAttribute('aria-label', words);
}

// ---------------------------------------------------------------------------
// Pane (§10.2)
// ---------------------------------------------------------------------------

async function refreshSiteState() {
  if (!api()) return;
  const id = activeTabWebContentsId();
  let state = { kind: 'none' };
  if (id !== null) {
    try {
      state = await api().siteState(id);
    } catch (err) {
      pushDebug(`[dapps] siteState failed: ${err.message}`);
    }
  }
  lastSiteState = state;
  dropStaleNotice(id, state);
  paintIndicator(state);
  renderBanner(state);
}

function renderBanner(state) {
  const {
    bannerState,
    bannerBody,
    bannerDot,
    bannerKey,
    bannerName,
    bannerIcon,
    bannerLines,
    bannerActions,
  } = els;
  if (!bannerState) return;
  bannerActions.replaceChildren();
  bannerLines.replaceChildren();
  if (!state || state.kind === 'none' || state.kind === 'not-dapp') {
    bannerDot.dataset.state = 'grey';
    bannerState.textContent = 'This site is not a dapp';
    bannerBody.classList.add('hidden');
    return;
  }
  if (state.kind === 'loading') {
    bannerDot.dataset.state = 'grey';
    bannerState.textContent = 'Checking for a manifest…';
    bannerBody.classList.add('hidden');
    return;
  }
  bannerBody.classList.remove('hidden');
  bannerKey.textContent = truncateKey(state.key);
  bannerKey.title = state.key;
  if (state.realm === 'dev') {
    const tag = el('span', 'dapps-tag', 'dev');
    tag.dataset.kind = 'dev';
    bannerKey.appendChild(tag);
  }
  bannerName.replaceChildren();
  const bannerAuthor = el('span', 'dapps-author-text', state.name || '');
  bannerAuthor.title = "The dapp's own words";
  bannerName.appendChild(bannerAuthor);
  if (state.version) bannerName.appendChild(document.createTextNode(` · ${state.version}`));
  renderIcon(bannerIcon, state.icon, state.name);
  if (state.needsNewerHost) {
    const line = el('li', 'dapps-needs-newer', needsNewerLine(state.minSpecVersion));
    line.dataset.test = 'dapps-banner-needs-newer';
    bannerLines.appendChild(line);
  }
  const tabId = activeTabWebContentsId();

  if (!state.added && state.identity && state.identity.exists === false) {
    // SPEC §10.2: no identity vault yet, so nothing can be added; the banner
    // offers the host's identity onboarding in place of Add (§6.11).
    bannerDot.dataset.state = 'grey';
    bannerState.textContent = 'Dapp, not added';
    const line = el('li', null, 'Dapps keep their data under your identity.');
    line.dataset.test = 'dapps-banner-identity-line';
    bannerLines.appendChild(line);
    const btn = el('button', 'dapps-btn primary', 'Create identity');
    btn.type = 'button';
    btn.dataset.test = 'dapps-banner-create-identity';
    btn.onclick = () => showOnboarding();
    bannerActions.appendChild(btn);
    return;
  }
  if (state.promptWaiting) {
    bannerDot.dataset.state = 'waiting';
    bannerState.textContent = 'A request is waiting';
    const btn = el('button', 'dapps-btn primary', 'Show request');
    btn.type = 'button';
    btn.onclick = () => showCurrentSheet();
    bannerActions.appendChild(btn);
    return;
  }
  if (state.pending) {
    bannerDot.dataset.state = 'waiting';
    bannerState.textContent =
      state.pending === 'key-change'
        ? 'Signing key changed'
        : state.pending === 'update'
          ? 'Update pending'
          : state.pending === 'invalid'
            ? 'Manifest invalid'
            : 'Manifest missing';
    const btn = el('button', 'dapps-btn primary', 'Review');
    btn.type = 'button';
    btn.onclick = () => showPendingNotice(state.key);
    bannerActions.appendChild(btn);
    return;
  }
  if (!state.added) {
    bannerDot.dataset.state = 'grey';
    bannerState.textContent = 'Dapp, not added';
    const btn = el('button', 'dapps-btn primary', 'Add');
    btn.type = 'button';
    btn.dataset.test = 'dapps-banner-add';
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        await api().add(tabId);
      } finally {
        btn.disabled = false;
        refreshSiteState();
      }
    };
    bannerActions.appendChild(btn);
    return;
  }
  bannerDot.dataset.state = state.enabled ? 'connected' : 'grey';
  bannerState.textContent = state.enabled ? 'Connected' : 'Paused';
  const byProvider = new Map();
  for (const c of state.capabilities || []) {
    const [provider, name] = c.id.split(':');
    if (!byProvider.has(provider)) byProvider.set(provider, []);
    byProvider
      .get(provider)
      .push(`${name}${c.enabled ? '' : ' (off)'}${c.alwaysAllow ? ' (always)' : ''}`);
  }
  for (const [provider, names] of byProvider)
    bannerLines.appendChild(el('li', null, `${provider}: ${names.join(', ')}`));
  if (byProvider.size === 0) bannerLines.appendChild(el('li', null, 'No capabilities granted'));
  const details = el('button', 'dapps-btn', 'Details');
  details.type = 'button';
  details.onclick = () => openInternal(dappsPageUrl(state.key));
  const pause = el('button', 'dapps-btn', state.enabled ? 'Pause' : 'Resume');
  pause.type = 'button';
  pause.onclick = async () => {
    await api().setEnabled(state.key, !state.enabled);
    refreshSiteState();
  };
  const files = el('button', 'dapps-btn', 'Files');
  files.type = 'button';
  // The explorer filtered to this dapp (providers/files.md §9.2).
  files.onclick = () => openInternal(`freedom://files/author/${encodeURIComponent(state.key)}`);
  bannerActions.append(details, pause, files);
}

// providers/files.md §8.8: the pool cap's presets. A figure that is none of
// them (set elsewhere) is kept as an extra option.
const POOL_CAP_PRESETS = [4, 8, 16, 32].map((n) => n * 1024 * 1024 * 1024);
function poolCapChooser(current) {
  const select = el('select', 'dapps-select');
  select.id = 'dapps-pool-cap';
  select.dataset.test = 'dapps-pool-cap';
  const options = [...POOL_CAP_PRESETS];
  if (!options.includes(current)) options.push(current);
  for (const bytes of options.sort((a, b) => a - b)) {
    const o = el('option', null, POOL_CAP_PRESETS.includes(bytes) ? fmtBytes(bytes) : `${fmtBytes(bytes)} (custom)`);
    o.value = String(bytes);
    o.selected = bytes === current;
    select.appendChild(o);
  }
  select.addEventListener('change', async () => {
    try {
      await api().setPoolCap(Number(select.value));
    } catch (err) {
      pushDebug(`[dapps] setPoolCap failed: ${err.message}`);
    }
    refreshSummary();
  });
  return select;
}

/**
 * §6.11, §10.7: before the first unlock of a session the pane shows the
 * unlock screen and nothing else: no banner, list, figure or control.
 */
let paneSealed = false;
function showUnlockScreen(sealed) {
  paneSealed = sealed;
  if (els.unlockScreen) els.unlockScreen.hidden = !sealed;
  if (els.open) els.open.hidden = sealed;
}

async function refreshSummary() {
  if (!api() || !els.summaryGrid) return;
  let s;
  try {
    s = await api().summary();
  } catch (err) {
    pushDebug(`[dapps] summary failed: ${err.message}`);
    return;
  }
  showUnlockScreen(Boolean(s.sealed));
  if (s.sealed) return;
  refreshLog();
  const grid = els.summaryGrid;
  grid.replaceChildren();
  const row = (k, v) => {
    grid.appendChild(el('dt', null, k));
    grid.appendChild(el('dd', null, v));
  };
  row('Added dapps', String(s.added));
  row('Safes', fmtBytes(s.safeTotal));
  row('Files', `${fmtBytes(s.poolUsed)} of ${fmtBytes(s.poolCap)}`);
  els.poolCapSlot?.replaceChildren(poolCapChooser(s.poolCap));
  row('Updates pending', String(s.pendingUpdates));
  row('Paused', String(s.paused));
  row(
    'Freedom Agent shared access',
    s.agent.read.enabled
      ? s.agent.add.enabled
        ? 'read + add'
        : 'read'
      : s.agent.add.enabled
        ? 'add'
        : 'off'
  );
  if (s.previousIdentity)
    row('Previous identity', `${fmtBytes(s.previousIdentity.used)} of files (see freedom://files)`);
  renderIdentityLine(els.identityLine, s.identity);
  renderList(s.dapps || []);
  els.toggleDev.checked = Boolean(s.settings.developerRealm);
  els.devOnTag.hidden = !s.settings.developerRealm;
  els.wipeDev.classList.toggle('hidden', !s.settings.developerRealm);
  els.toggleAgentRead.checked = Boolean(s.agent.read.enabled);
  els.toggleAgentAdd.checked = Boolean(s.agent.add.enabled);
}

/**
 * §10.2: every added dapp by name, each row opening its details page; a dapp
 * connected in an open tab is marked in the connected colour, and `dev:`
 * dapps sit under the Development heading (§10.8).
 */
function renderList(dapps) {
  const list = els.list;
  if (!list) return;
  list.replaceChildren();
  if (!dapps.length) {
    list.appendChild(el('p', 'dapps-list-empty', 'No dapps added yet'));
    return;
  }
  const row = (d) => {
    const b = el('button', 'dapps-list-row');
    b.type = 'button';
    b.dataset.key = d.key;
    b.dataset.connected = String(Boolean(d.connected));
    b.dataset.test = 'dapps-list-row';
    const icon = el('span', 'dapps-icon');
    renderIcon(icon, d.icon, d.name);
    b.append(icon, el('span', 'dapps-list-name', d.name));
    b.title = d.connected ? `${d.key}: connected in an open tab` : d.key;
    b.onclick = () => openInternal(dappsPageUrl(d.key));
    return b;
  };
  const web = dapps.filter((d) => d.realm !== 'dev');
  const dev = dapps.filter((d) => d.realm === 'dev');
  for (const d of web) list.appendChild(row(d));
  if (dev.length) {
    list.appendChild(el('div', 'dapps-list-heading', 'Development'));
    for (const d of dev) list.appendChild(row(d));
  }
}

/**
 * §10.2: the session log, oldest first with the newest at the bottom and in
 * view. Rows the user expanded stay expanded across a refresh; the view
 * follows the newest row unless the user has scrolled up to read.
 */
const expandedRows = new Set();
let logSessionId = null;
async function refreshLog() {
  const box = els.log;
  const view = window.DappLogView;
  if (!box || !view || !api().logSession) return;
  let session = null;
  try {
    session = await api().logSession();
  } catch (err) {
    pushDebug(`[dapps] logSession failed: ${err.message}`);
  }
  if (!session) {
    box.replaceChildren();
    if (els.logEarlier) els.logEarlier.hidden = true;
    return;
  }
  if (session.id !== logSessionId) {
    logSessionId = session.id;
    expandedRows.clear();
  }
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 24 || !box.childElementCount;
  if (els.logEarlier) els.logEarlier.hidden = !session.earlier;
  box.replaceChildren(
    view.sessionElement(session, {
      expanded: (row) => expandedRows.has(row.id),
      onToggle: (row, on) => (on ? expandedRows.add(row.id) : expandedRows.delete(row.id)),
    })
  );
  if (atBottom) box.scrollTop = box.scrollHeight;
}

// §10.2: each header collapses its section; the state is kept per profile
// (the chrome's storage is the profile's). Summary, Dapps and Session log
// start open.
const SECTION_STORE = 'freedom.dappsPane.sections';
const SECTION_DEFAULTS = { summary: true, dapps: true, log: true, settings: false, developer: false };

function readSections() {
  try {
    return { ...SECTION_DEFAULTS, ...JSON.parse(window.localStorage.getItem(SECTION_STORE) || '{}') };
  } catch {
    return { ...SECTION_DEFAULTS };
  }
}

function initSections() {
  const open = readSections();
  for (const section of document.querySelectorAll('#tab-dapps .dapps-section')) {
    const id = section.dataset.section;
    const header = section.querySelector('.dapps-section-header');
    const body = section.querySelector('.dapps-section-body');
    if (!header || !body) continue;
    const apply = (on) => {
      header.setAttribute('aria-expanded', String(on));
      body.hidden = !on;
    };
    apply(Boolean(open[id]));
    header.addEventListener('click', () => {
      const on = header.getAttribute('aria-expanded') !== 'true';
      apply(on);
      const next = { ...readSections(), [id]: on };
      try {
        window.localStorage.setItem(SECTION_STORE, JSON.stringify(next));
      } catch {
        /* storage unavailable: the state lasts the window */
      }
    });
  }
}

/** §6.11, §10.2: the host's unlock prompt, drawn over the dApps pane. */
async function raiseUnlock(label) {
  switchToDappsTab();
  try {
    await showVaultUnlock(label || 'Freedom');
  } catch {
    /* dismissed: the pane stays usable beneath */
  }
  refreshSummary();
  refreshSiteState();
}

/** The added keys the shipped prompt screens consult before showing (SPEC §10.2). */
async function refreshAddedKeys() {
  if (!api()?.list) return;
  try {
    const tiles = await api().list();
    setAddedDappKeys(tiles.map((t) => ({ key: t.key, name: t.name })));
  } catch (err) {
    pushDebug(`[dapps] list failed: ${err.message}`);
  }
}

/**
 * SPEC §10.2, §6.11: the identity vault's standing in the pane summary.
 * Locked shows with an Unlock button (the host's unlock prompt); before any
 * vault exists the line offers Create identity. Before the first unlock of a
 * session the pane shows the unlock screen instead (§10.7).
 */
export function renderIdentityLine(target, identity) {
  if (!target) return;
  target.replaceChildren();
  if (!identity) {
    target.hidden = true;
    return;
  }
  if (identity.exists === false) {
    target.hidden = false;
    target.appendChild(
      document.createTextNode('No identity yet: dapps keep their data under your identity. ')
    );
    const btn = el('button', 'dapps-link-btn', 'Create identity');
    btn.type = 'button';
    btn.dataset.test = 'dapps-create-identity';
    btn.onclick = () => showOnboarding();
    target.appendChild(btn);
    return;
  }
  if (!identity.locked) {
    target.hidden = true;
    return;
  }
  target.hidden = false;
  target.appendChild(
    document.createTextNode('Identity locked: dapp safes stay closed until you unlock. ')
  );
  const btn = el('button', 'dapps-link-btn', 'Unlock');
  btn.type = 'button';
  btn.dataset.test = 'dapps-unlock';
  btn.onclick = () => raiseUnlock('Freedom');
  target.appendChild(btn);
}

async function saveSetting(patch) {
  try {
    const current = await window.electronAPI.getSettings();
    await window.electronAPI.saveSettings({ ...current, ...patch });
  } catch (err) {
    pushDebug(`[dapps] saveSettings failed: ${err.message}`);
  }
}

// ---------------------------------------------------------------------------
// The sheet (§6.5) and notices (§5.3, §5.7)
// ---------------------------------------------------------------------------

function switchToDappsTab() {
  const tab = document.querySelector('.sidebar-tab[data-tab="dapps"]');
  if (tab && !tab.classList.contains('active')) tab.click();
}

function presentSheet() {
  hideAllSubscreens();
  walletState.identityView?.classList.add('hidden');
  els.sheet.classList.remove('hidden');
  switchToDappsTab();
  openSidebarForConsent();
}

function hideSheet() {
  if (notice?.shown) notice = null;
  if (!els.sheet) return;
  els.sheet.classList.add('hidden');
  if (walletState.viewMode === 'identity') walletState.identityView?.classList.remove('hidden');
}

function rowElement(row, { ticked, showAlways }) {
  const wrap = el('div', 'dapps-sheet-row');
  wrap.dataset.id = row.id;
  wrap.dataset.ungrantable = String(Boolean(row.ungrantable));
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.checked = ticked && !row.ungrantable;
  cb.disabled = Boolean(row.ungrantable);
  cb.dataset.test = `dapp-sheet-tick-${row.id}`;
  wrap.appendChild(cb);
  const label = el('div');
  label.appendChild(
    el(
      'div',
      'dapps-sheet-row-provider',
      `${row.providerName}${row.experimental ? ' · experimental' : ''}`
    )
  );
  label.appendChild(
    el(
      'div',
      'dapps-sheet-row-label',
      row.ungrantable
        ? `${row.id} (needs a provider this browser does not have)`
        : row.scopeChange
          ? `${row.label} — wider scope: ${scopeSummary(row.scope)} (currently ${scopeSummary(row.heldScope)})`
          : row.label
    )
  );
  wrap.appendChild(label);
  if (row.why) {
    // SPEC §11 N12: the manifest's `why` is the author's words.
    const why = el('div', 'dapps-sheet-row-why dapps-author-text', row.why);
    why.title = "The dapp's own words";
    wrap.appendChild(why);
  }
  if (row.disclosure) wrap.appendChild(el('div', 'dapps-sheet-row-disclosure', row.disclosure));
  if (showAlways && row.alwaysAllowEligible) {
    const always = el('label', 'dapps-sheet-row-always');
    const acb = document.createElement('input');
    acb.type = 'checkbox';
    acb.checked = Boolean(row.alwaysAllow);
    acb.dataset.role = 'always-allow';
    always.append(acb, document.createTextNode('Always allow (no prompt per use)'));
    wrap.appendChild(always);
  }
  return wrap;
}

function readRows() {
  return [...els.rows.querySelectorAll('.dapps-sheet-row')].map((r) => ({
    id: r.dataset.id,
    ticked: r.querySelector('input[type="checkbox"]:not([data-role])')?.checked === true,
    alwaysAllow: r.querySelector('input[data-role="always-allow"]')?.checked === true,
  }));
}

let copiedTimer = null;

/** SPEC §6.5: a raw reference is shown truncated, with the full key one click away. */
function fillKey(key) {
  els.key.textContent = truncateKey(key);
  els.key.title = key;
  if (!els.copy) return;
  clearTimeout(copiedTimer);
  els.copy.textContent = 'Copy';
  els.copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(key);
      els.copy.textContent = 'Copied';
      clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => {
        els.copy.textContent = 'Copy';
      }, 1000);
    } catch (err) {
      pushDebug(`[dapps] copy failed: ${err.message}`);
    }
  };
}

function fillHeader(model, title) {
  els.title.textContent = title;
  fillKey(model.key);
  els.tags.replaceChildren();
  if (model.realm === 'dev') {
    const t = el('span', 'dapps-tag', 'dev');
    t.dataset.kind = 'dev';
    els.tags.appendChild(t);
  }
  const signed = Boolean(model.signed || (model.signing && model.signing.to));
  if (signed) {
    const t = el('span', 'dapps-tag', model.signing?.rotated ? 'signed · key rotated' : 'signed');
    t.dataset.kind = 'signed';
    els.tags.appendChild(t);
  }
  // SPEC §4.6, §6.5: the header names the signing state; unsigned is a warning.
  if (els.unsigned) els.unsigned.hidden = signed;
  els.approve.hidden = false;
  // SPEC §6.5, §4.2: the marker is part of the header; nothing is blocked.
  if (model.needsNewerHost) {
    const t = el('span', 'dapps-tag', needsNewerLine(model.minSpecVersion));
    t.dataset.kind = 'needs-newer';
    t.dataset.test = 'dapp-sheet-needs-newer';
    els.tags.appendChild(t);
  }
  renderIcon(els.icon, model.icon, model.name);
  els.name.textContent = model.name || '';
  els.version.textContent = model.version || '';
  // SPEC §6.5, §11 N12: the manifest description beneath name and version,
  // as the author's words.
  if (els.description) {
    els.description.textContent = model.description || '';
    els.description.hidden = !model.description;
  }
}

function showConsentSheet(prompt) {
  const { model } = prompt;
  fillHeader(model, model.isFirst ? 'Add dapp' : 'Change access');
  els.intro.textContent = model.isFirst
    ? 'This dapp asks for the access below. Untick what you refuse.'
    : 'This dapp asks for different access. New rows are unticked.';
  els.rows.replaceChildren();
  for (const row of model.rows) {
    els.rows.appendChild(rowElement(row, { ticked: model.isFirst || row.held, showAlways: true }));
  }
  els.notes.replaceChildren();
  const notes = new Set(model.rows.map((r) => r.sheetNote).filter(Boolean));
  for (const n of notes) els.notes.appendChild(el('p', null, n));
  if (model.unknownProviders?.length) {
    els.notes.appendChild(
      el(
        'p',
        null,
        `Needs providers this browser does not have: ${model.unknownProviders.join(', ')}`
      )
    );
  }
  // SPEC §6.5: every consent sheet, first or later, answers with these verbs.
  els.approve.textContent = 'Add';
  els.reject.textContent = "Don't add";
  els.approve.onclick = () => answer({ outcome: 'add', rows: readRows() });
  els.reject.onclick = () => answer({ outcome: 'deny' });
  if (promptIsForActiveTab(prompt)) presentSheet();
}


/**
 * providers/files.md §8.8: a write over the dapp's allowance asks the
 * user for a figure. One tap on a preset sets the allowance and the write
 * proceeds; Not now, the timeout or a closed sidebar fail it as `4300`.
 */
function showStoragePrompt(prompt) {
  const { model } = prompt;
  fillHeader(model, `${model.name || 'This dapp'} needs more storage`);
  els.intro.textContent = `Writing ${model.fileName} (${fmtBytes(model.size)}) needs ${fmtBytes(model.needed)} of storage; the dapp's allowance is ${fmtBytes(model.allowance)} (${fmtBytes(model.used)} used). Total dapp storage is ${fmtBytes(model.cap)}, set in this pane.`;
  els.rows.replaceChildren();
  const presets = el('div', 'dapps-storage-presets');
  presets.dataset.test = 'dapp-storage-presets';
  for (const bytes of model.presets) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'dapps-storage-preset';
    b.dataset.bytes = String(bytes);
    b.textContent = `Allow ${fmtBytes(bytes)}`;
    b.onclick = () => answer({ outcome: 'set', bytes });
    presets.appendChild(b);
  }
  els.rows.appendChild(presets);
  els.notes.replaceChildren();
  els.notes.appendChild(
    el('p', null, 'This sets the allowance on the details page; it grants nothing else.')
  );
  els.approve.hidden = true;
  els.reject.textContent = 'Not now';
  els.reject.onclick = () => answer({ outcome: 'decline' });
  if (promptIsForActiveTab(prompt)) presentSheet();
}

/**
 * SPEC §6.11: the host's unlock prompt in place of a gated call's own prompt,
 * shown when the call's tab is looked at; an unlock from any other source
 * settles it from main (the prompt is then withdrawn and closed here).
 */
function showUnlockPrompt(prompt) {
  if (!promptIsForActiveTab(prompt)) return;
  if (prompt.shown) return;
  prompt.shown = true;
  switchToDappsTab();
  showVaultUnlock(prompt.model?.name || 'This dapp').then(
    () => {
      if (currentPrompt === prompt) answer({ outcome: 'unlocked' });
    },
    () => {
      if (currentPrompt === prompt) answer({ outcome: 'dismissed' });
    }
  );
}

/**
 * SPEC §6.4, §10.2: without an identity vault a dapp's request opens the
 * pane on the create-identity step: the banner's Create identity and the
 * host's onboarding. Finishing the onboarding answers it, so the sheet that
 * follows is not drawn behind the recovery phrase; closing it answers
 * dismissed.
 */
function showCreateIdentityStep(prompt) {
  if (!promptIsForActiveTab(prompt)) return;
  if (prompt.shown) return;
  prompt.shown = true;
  switchToDappsTab();
  openSidebarForConsent();
  refreshSiteState();
  const onReady = () => {
    prompt.cleanup();
    if (currentPrompt === prompt) answer({ outcome: 'created' });
  };
  // Closed on the last step, the identity exists all the same.
  const onDismissed = async () => {
    prompt.cleanup();
    const st = await api()
      .identityState()
      .catch(() => null);
    if (currentPrompt === prompt) answer({ outcome: st?.exists ? 'created' : 'dismissed' });
  };
  document.addEventListener('identity-ready', onReady);
  document.addEventListener('onboarding-dismissed', onDismissed);
  prompt.cleanup = () => {
    document.removeEventListener('identity-ready', onReady);
    document.removeEventListener('onboarding-dismissed', onDismissed);
  };
  showOnboarding();
}

/** An identity that came from elsewhere (an import in another window) answers the step too. */
async function settleCreateIdentity() {
  const prompt = currentPrompt;
  if (prompt?.kind !== 'create-identity') return;
  if (document.getElementById('onboarding-modal')?.open) return;
  const st = await api()
    .identityState()
    .catch(() => null);
  if (!st?.exists || currentPrompt !== prompt) return;
  prompt.cleanup?.();
  answer({ outcome: 'created' });
}

const PROVIDER_NAMES = { safe: 'Safe', files: 'Files' };
const WRITE_VERBS = {
  set: 'Write to its safe',
  delete: 'Delete',
  write: 'Write a file',
  writeJson: 'Write a file',
  rename: 'Rename a file',
  copy: 'Copy a file',
  setVisibility: 'Change who can read a file',
  setPublication: 'Record a publication on a file',
};

/**
 * SPEC §9.2: a write on a tab Freedom Agent holds. The prompt shows the
 * write's content; for the Safe the action and the size, never the key.
 */
function showCustodyWrite(prompt) {
  const { model } = prompt;
  const { write } = model;
  fillHeader(model, 'Freedom Agent holds this tab');
  els.intro.textContent = `${model.name} asks to make a change while Freedom Agent is in control of this tab. Allow runs this one.`;
  els.rows.replaceChildren();
  const facts = el('dl', 'dapps-summary-grid');
  facts.dataset.test = 'dapp-custody-write';
  const fact = (k, v) => {
    if (v === undefined || v === null || v === '') return;
    facts.append(el('dt', null, k), el('dd', null, v));
  };
  const safe = write.provider === 'safe';
  fact('Provider', PROVIDER_NAMES[write.provider] || write.provider);
  fact(
    'Action',
    write.action === 'delete'
      ? safe
        ? 'Delete from its safe'
        : 'Delete a file'
      : WRITE_VERBS[write.action] || write.action
  );
  if (!safe) {
    fact('From', write.source);
    fact('File', write.target);
    fact('Type', write.type);
    fact('Visibility', write.mark);
    fact('Publication', write.detail);
  }
  if (Number.isFinite(write.size)) fact('Size', fmtBytes(write.size));
  els.rows.appendChild(facts);
  if (!safe && typeof write.content === 'string') {
    const pre = el('pre', 'dapps-custody-content', write.content);
    pre.dataset.test = 'dapp-custody-content';
    els.rows.appendChild(pre);
    if (write.cut) {
      const cut = el('p', 'dapps-help', 'Shown cut: the content goes on past this point.');
      cut.dataset.test = 'dapp-custody-cut';
      els.rows.appendChild(cut);
    }
  }
  els.notes.replaceChildren();
  fillCustodyVerbs();
  if (promptIsForActiveTab(prompt)) presentSheet();
}

/** SPEC §9.2: the first safe read of a document on a tab Freedom Agent holds. */
function showCustodySafeRead(prompt) {
  const { model } = prompt;
  fillHeader(model, 'Safe on an Agent tab');
  els.intro.textContent = `${model.name} asks to read from its safe. The answer holds for this page until it reloads or Freedom Agent lets go of the tab.`;
  els.rows.replaceChildren();
  els.notes.replaceChildren();
  const warn = el('p', 'dapps-note-warning', SAFE_READ_WARNING);
  warn.dataset.test = 'dapp-custody-warning';
  els.notes.appendChild(warn);
  fillCustodyVerbs();
  if (promptIsForActiveTab(prompt)) presentSheet();
}

function fillCustodyVerbs() {
  els.approve.textContent = 'Allow';
  els.reject.textContent = "Don't allow";
  els.approve.onclick = () => answer({ outcome: 'allow' });
  els.reject.onclick = () => answer({ outcome: 'deny' });
}

function showPrompt(prompt) {
  const show = {
    storage: showStoragePrompt,
    unlock: showUnlockPrompt,
    'create-identity': showCreateIdentityStep,
    'custody-write': showCustodyWrite,
    'custody-safe-read': showCustodySafeRead,
  }[prompt.kind];
  (show || showConsentSheet)(prompt);
}

/** §6.7: a sheet is bound to its tab; a prompt from another tab waits in the indicator. */
function promptIsForActiveTab(prompt) {
  if (!prompt || prompt.tabWebContentsId === undefined || prompt.tabWebContentsId === null)
    return true;
  return prompt.tabWebContentsId === activeTabWebContentsId();
}

function sheetVisible() {
  return Boolean(els.sheet) && !els.sheet.classList.contains('hidden');
}

function answer(value) {
  const p = currentPrompt;
  currentPrompt = null;
  hideSheet();
  if (p && p.token) {
    api()
      .answerPrompt(p.token, value)
      .catch((err) => pushDebug(`[dapps] answerPrompt failed: ${err.message}`));
  } else if (p && p.local) {
    p.local(value);
  }
  refreshSiteState();
  refreshSummary();
}

function showCurrentSheet() {
  if (!currentPrompt) return;
  // Re-render rather than re-show: a notice may have reused the sheet's markup.
  if (currentPrompt.token) showPrompt(currentPrompt);
  else presentSheet();
}

/** Update notice or signing-key warning for an added dapp, driven by the record (§5.3, §5.7). */
async function showPendingNotice(key) {
  const tabId = activeTabWebContentsId();
  const model = await api().pendingModel(key);
  if (!model) {
    notice = null;
    return;
  }
  // The user may have moved on while the record was read.
  if (tabId !== activeTabWebContentsId()) return;
  const isKeyChange = model.kind === 'key-change';
  const isMissing = model.kind === 'missing' || model.kind === 'invalid';
  fillHeader(
    model,
    isKeyChange
      ? 'Signing key changed'
      : model.kind === 'invalid'
        ? 'Manifest invalid'
        : isMissing
          ? 'Manifest missing'
          : 'Dapp updated'
  );
  els.rows.replaceChildren();
  els.notes.replaceChildren();
  if (isKeyChange) {
    els.intro.textContent = `The manifest's signing key changed (${model.signing.from ? 'signed' : 'unsigned'} → ${model.signing.to ? 'signed' : 'unsigned'}). Every grant has been withdrawn. Re-add the dapp from scratch, or remove it.`;
    const warn = el(
      'p',
      'dapps-note-warning',
      'A name can change hands; treat this build as a new dapp.'
    );
    els.notes.appendChild(warn);
    els.approve.textContent = 'Re-add';
    els.reject.textContent = 'Remove';
    els.approve.onclick = async () => {
      const r = await api()
        .resolvePending(key, 'readd')
        .catch(() => ({ ok: false, refused: 'io_error' }));
      if (r?.refused) {
        // §5.7: a re-add that cannot set the previous build's data aside does
        // not happen; the warning stays and says why.
        const why = el(
          'p',
          'dapps-note-warning',
          "Freedom could not set the previous build's data aside (the disk may be full, or a write failed), so the dapp was not re-added. Free some space and try again."
        );
        why.dataset.test = 'dapp-readd-refused';
        els.notes.replaceChildren(warn, why);
        return;
      }
      hideSheet();
      const id = activeTabWebContentsId();
      if (id !== null)
        api()
          .add(id)
          .catch(() => {});
      refreshSiteState();
    };
    // SPEC §8.4: removal always goes through the details page's confirm,
    // which names the dapp and its bytes, offers an export and asks about
    // its shared files. The page opens with that confirm already up.
    els.reject.onclick = () => {
      hideSheet();
      openInternal(`${dappsPageUrl(key)}/remove`);
    };
  } else if (isMissing) {
    els.intro.textContent =
      model.kind === 'invalid'
        ? 'The current build serves a manifest that does not validate. Every always-allow was withdrawn and the dapp cannot use anything until a build with a valid manifest is approved. OK acknowledges this; nothing else changes.'
        : 'The current build serves no manifest. Every always-allow was withdrawn and the dapp cannot use anything until a build with a valid manifest is approved. OK acknowledges this; nothing else changes.';
    if (model.errors?.length)
      els.notes.appendChild(
        el('p', 'dapps-note-warning', `Validation: ${model.errors.join('; ')}`)
      );
    els.approve.textContent = 'OK';
    els.reject.textContent = 'Later';
    els.approve.onclick = async () => {
      await api().resolvePending(key, 'approve');
      hideSheet();
      refreshSiteState();
    };
    els.reject.onclick = () => {
      hideSheet();
    };
  } else {
    // SPEC §5.3: the notice opens with one plain sentence; an unsigned dapp's
    // carries the §4.6 warning (also shown in the header).
    const opening = model.signed
      ? "This dapp's contents have been changed by its author."
      : `This dapp has changed since you added it. ${UNSIGNED_WARNING}`;
    els.intro.textContent = `${opening} Version ${model.fromVersion || '?'} → ${model.toVersion || '?'}. Tick any new access you allow; nothing new is granted silently.`;
    // Added rows and widened scopes alike: unticked until the user ticks them (§5.3).
    for (const row of model.addedRows)
      els.rows.appendChild(rowElement(row, { ticked: false, showAlways: true }));
    if (model.removed.length) {
      const p = el('p', null, 'No longer asked for: ');
      p.appendChild(
        el('span', 'dapps-sheet-removed', model.removed.map((r) => r.label).join('; '))
      );
      els.notes.appendChild(p);
    }
    if (model.changedScope.length)
      els.notes.appendChild(
        el(
          'p',
          null,
          `Scope changed in the manifest: ${model.changedScope.join(', ')}. A wider scope is a row above to tick; a narrower one bounds the grant on OK. Always-allow is reset either way.`
        )
      );
    // §5.7: the signing state, saying so when the key rotated with the old key's endorsement.
    els.notes.appendChild(
      el(
        'p',
        null,
        model.signing.to
          ? model.signing.rotated
            ? 'Signing: signed; the signing key rotated, endorsed by the previous key'
            : 'Signing: signed by the same key'
          : `Signing: ${UNSIGNED_WARNING}`
      )
    );
    const refs = el(
      'p',
      'dapps-diff-refs',
      `${model.fromReference || 'reference unavailable'} → ${model.toReference || 'reference unavailable'}`
    );
    els.notes.appendChild(refs);
    els.approve.textContent = 'OK';
    els.reject.textContent = 'Decline';
    els.approve.onclick = async () => {
      await api().resolvePending(key, 'approve', readRows());
      hideSheet();
      refreshSiteState();
      refreshSummary();
    };
    els.reject.onclick = async () => {
      await api().resolvePending(key, 'decline');
      hideSheet();
      refreshSiteState();
    };
  }
  presentSheet();
  notice = { key, tabId, shown: true };
}

/** §6.7: the notice hides with its tab and comes back with it. */
function followNotice(tabId) {
  if (!notice) return;
  if (notice.shown && notice.tabId !== tabId) {
    notice.shown = false;
    hideSheet();
  } else if (!notice.shown && notice.tabId === tabId && !sheetVisible()) {
    showPendingNotice(notice.key);
  }
}

/** Closed when its tab moves to another site, or when the notice was settled elsewhere. */
function dropStaleNotice(tabId, state) {
  if (!notice || notice.tabId !== tabId || state.kind === 'loading') return;
  if (state.key === notice.key && state.pending) return;
  if (notice.shown) hideSheet();
  else notice = null;
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------

export function initDappsUi() {
  if (!api()) {
    pushDebug('[dapps] window.dapps bridge unavailable');
    return;
  }
  els = {
    indicator: document.getElementById('dapp-indicator'),
    bannerState: document.getElementById('dapps-banner-state'),
    bannerBody: document.getElementById('dapps-banner-body'),
    bannerDot: document.getElementById('dapps-banner-dot'),
    bannerKey: document.getElementById('dapps-banner-key'),
    bannerName: document.getElementById('dapps-banner-name'),
    bannerIcon: document.getElementById('dapps-banner-icon'),
    bannerLines: document.getElementById('dapps-banner-lines'),
    bannerActions: document.getElementById('dapps-banner-actions'),
    summaryGrid: document.getElementById('dapps-summary-grid'),
    identityLine: document.getElementById('dapps-identity-line'),
    openLauncher: document.getElementById('dapps-open-launcher'),
    openFiles: document.getElementById('dapps-open-files'),
    toggleDev: document.getElementById('dapps-toggle-dev'),
    devOnTag: document.getElementById('dapps-dev-on-tag'),
    wipeDev: document.getElementById('dapps-wipe-dev'),
    toggleAgentRead: document.getElementById('dapps-toggle-agent-read'),
    toggleAgentAdd: document.getElementById('dapps-toggle-agent-add'),
    poolCapSlot: document.getElementById('dapps-pool-cap-slot'),
    list: document.getElementById('dapps-list'),
    unlockScreen: document.getElementById('dapps-unlock-screen'),
    unlockScreenBtn: document.getElementById('dapps-unlock-screen-btn'),
    open: document.getElementById('dapps-open'),
    openLog: document.getElementById('dapps-open-log'),
    log: document.getElementById('dapps-log'),
    logEarlier: document.getElementById('dapps-log-earlier'),
    sheet: document.getElementById('sidebar-dapp-sheet'),
    title: document.getElementById('dapp-sheet-title'),
    key: document.getElementById('dapp-sheet-key'),
    copy: document.getElementById('dapp-sheet-copy'),
    tags: document.getElementById('dapp-sheet-tags'),
    unsigned: document.getElementById('dapp-sheet-unsigned'),
    icon: document.getElementById('dapp-sheet-icon'),
    name: document.getElementById('dapp-sheet-name'),
    description: document.getElementById('dapp-sheet-description'),
    version: document.getElementById('dapp-sheet-version'),
    intro: document.getElementById('dapp-sheet-intro'),
    rows: document.getElementById('dapp-sheet-rows'),
    notes: document.getElementById('dapp-sheet-notes'),
    approve: document.getElementById('dapp-sheet-approve'),
    reject: document.getElementById('dapp-sheet-reject'),
  };
  if (!els.sheet || !els.bannerState) {
    pushDebug('[dapps] pane markup missing');
    return;
  }

  // The sheet is a modal sub-screen: hidden by hideAllSubscreens like its
  // siblings, but a pending prompt stays pending and recallable from the
  // indicator (§6.7).
  registerScreenHider(() => {
    if (notice?.shown) notice = null;
    els.sheet.classList.add('hidden');
  });
  // Back on the sheet header dismisses the view only; the request waits.
  document.getElementById('dapp-sheet-back')?.addEventListener('click', () => {
    hideSheet();
    refreshSiteState();
  });

  // §6.7: the sheet is bound to its tab. A prompt from a background tab is
  // kept, and that tab's banner and indicator say a request is waiting; the
  // sheet itself is drawn when the tab is looked at.
  api().onPrompt((payload) => {
    if (!payload || !payload.token) return;
    currentPrompt = payload;
    showPrompt(payload);
    refreshSiteState();
  });
  api().onPromptWithdrawn(({ token }) => {
    if (currentPrompt && currentPrompt.token === token) {
      const gone = currentPrompt;
      currentPrompt = null;
      if (gone.kind === 'unlock') closeVaultUnlock();
      if (gone.cleanup) gone.cleanup();
      if (!notice?.shown) hideSheet();
      refreshSiteState();
    }
  });
  api().onChanged(() => {
    refreshSiteState();
    refreshSummary();
    refreshAddedKeys();
    settleCreateIdentity();
  });
  setDetailsOpener(openInternal);
  refreshAddedKeys();

  els.indicator?.addEventListener('click', () => {
    switchToDappsTab();
    openSidebarForConsent();
    if (currentPrompt && currentPrompt.token && lastSiteState?.promptWaiting) showCurrentSheet();
    // §10.7: before the first unlock the indicator opens the pane on its unlock screen.
    else if (lastSiteState?.pending && !paneSealed) showPendingNotice(lastSiteState.key);
  });

  els.openLauncher.addEventListener('click', () => openInternal('freedom://dapps'));
  els.openFiles.addEventListener('click', () => openInternal('freedom://files'));
  els.openLog?.addEventListener('click', () => openInternal('freedom://dapps/log'));
  els.logEarlier?.addEventListener('click', () => openInternal('freedom://dapps/log'));
  els.unlockScreenBtn?.addEventListener('click', () => raiseUnlock('Freedom'));
  els.toggleDev.addEventListener('change', async () => {
    // SPEC §6.11: turning the developer setting on widens; it prompts for unlock.
    if (els.toggleDev.checked) {
      const st = await api().identityState().catch(() => null);
      if (st && (st.locked || !st.exists)) {
        const r = await api().requestUnlock('Developer setting').catch(() => null);
        if (!r || r.refused) {
          els.toggleDev.checked = false;
          return;
        }
      }
    }
    await saveSetting({ dappsDeveloperRealm: els.toggleDev.checked });
    refreshSummary();
    refreshSiteState();
  });
  els.wipeDev.addEventListener('click', async () => {
    if (!window.confirm('Wipe every development-realm dapp, its grants and its files?')) return;
    await api().wipeDev();
    refreshSummary();
    refreshSiteState();
  });
  els.toggleAgentRead.addEventListener('change', async () => {
    await api().setAgentAccess({ read: { enabled: els.toggleAgentRead.checked } });
    refreshSummary();
  });
  els.toggleAgentAdd.addEventListener('change', async () => {
    await api().setAgentAccess({ add: { enabled: els.toggleAgentAdd.checked } });
    refreshSummary();
  });
  initSections();

  // The list marks dapps connected in an open tab: it follows navigation.
  document.addEventListener('navigation-completed', () => {
    refreshSiteState();
    if (isSidebarVisible()) refreshSummary();
  });
  document.addEventListener('active-tab-changed', () => {
    // §6.7: switching tabs hides a sheet bound to another tab (the request
    // keeps waiting) and brings back the one bound to the tab switched to.
    followNotice(activeTabWebContentsId());
    if (currentPrompt && currentPrompt.token && !notice?.shown) {
      const forThisTab = promptIsForActiveTab(currentPrompt);
      if (sheetVisible() && !forThisTab) hideSheet();
      else if (!sheetVisible() && forThisTab) showPrompt(currentPrompt);
    }
    refreshSiteState();
  });
  document.addEventListener('sidebar-opened', () => {
    refreshSiteState();
    refreshSummary();
  });
  // providers/files.md §8.8: closing the sidebar while the storage prompt is on
  // screen answers Not now (any other sheet keeps waiting, §6.7). One raised
  // from a background tab has not been seen, so it waits.
  document.addEventListener('sidebar-closed', () => {
    if (
      currentPrompt?.token &&
      currentPrompt.kind === 'storage' &&
      sheetVisible() &&
      !notice?.shown &&
      promptIsForActiveTab(currentPrompt)
    )
      answer({ outcome: 'decline' });
  });
  refreshSiteState();
  refreshSummary();
  pushDebug('[dapps] UI ready');
}

export { showPendingNotice, isSidebarVisible as _isSidebarVisible };
