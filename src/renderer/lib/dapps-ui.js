/**
 * dApps pane, consent sheet and the dApp indicator (SPEC.md §6.5, §5.3, §5.7,
 * §10.1, §10.2). Main owns every decision (src/main/dapps/core.js); this
 * module draws what it is sent through `window.dapps` (src/main/preload.js)
 * and reports the user's answer. The pane, its banner, its two screens, the
 * sheet, the notices and every prompt follow the agreed boards (docs/dapps.md,
 * "After the agreed mocks"); the sheet's parts are built by dapps-sheet.js.
 */

import { getActiveWebview, openInNewTabWithTarget } from './tabs.js';
import {
  openForConsent as openSidebarForConsent,
  isVisible as isSidebarVisible,
} from './sidebar.js';
import { walletState, registerScreenHider, hideAllSubscreens } from './wallet/wallet-state.js';
import { PROMPT_ARM_DELAY_MS } from './wallet/prompt-queue.js';
import { showOnboarding, showOnboardingImport } from './onboarding.js';
import { pushDebug } from './debug.js';
import { formatBytes } from './wallet/wallet-utils.js';
import { setAddedDappKeys, setDetailsOpener } from './dapps-tab.js';
import { updateSwarmConnectionBanner } from './wallet/swarm-connect.js';
import { updateConnectionBanner } from './wallet/dapp-connect.js';
import {
  setDismissedNotes,
  refreshDismissedNotes,
  restoreNotes,
  standingNote,
} from './dapps-notes.js';
import {
  ICONS,
  icon,
  compactBytes,
  fillWords,
  richText,
  providerTag,
  infoPair,
  toggle,
  permList,
  listHeading,
  readToggles,
  kvTable,
  warnBox,
  contentBlock,
  releaseNote,
  allowanceSlider,
  removeTable,
  readRemoveOptions,
  meterWidth,
} from './dapps-sheet.js';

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

function renderIcon(container, src, name) {
  container.replaceChildren();
  if (src) {
    const img = document.createElement('img');
    img.src = src;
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

// §10.1: what main sends for a tab it cannot describe (no window, a failed read).
const NOT_A_DAPP = Object.freeze({
  id: 'not-a-dapp',
  colour: 'grey',
  label: 'Not a dApp',
  helper: null,
  action: null,
  actionLabel: null,
});

/** The tab's state as main resolved it (the first true row of §10.1's table). */
const stateOf = (site) => site?.state || NOT_A_DAPP;

/**
 * §10.1: the label dApp on every dapp-scheme and `dev:` tab, in the colour of
 * the tab's state; no label on any other site. No dot: the colour says what
 * waits. Its accessible name is the state's label.
 */
function paintIndicator(site) {
  const btn = els.indicator;
  if (!btn) return;
  // Always shown on such a tab: no setting hides it (§10.1).
  const shown = Boolean(site) && site.kind !== 'none';
  btn.classList.toggle('hidden', !shown);
  if (!shown) return;
  const state = stateOf(site);
  btn.dataset.state = state.id;
  btn.dataset.colour = state.colour;
  // Colour alone does not say the state: the accessible name does.
  btn.title = state.label;
  btn.setAttribute('aria-label', state.label);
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

/** §10.1: what the state's one action does. */
const BANNER_ACTIONS = {
  review: (site) => showPendingNotice(site.key),
  show: () => showCurrentSheet(),
  add: async (site, btn) => {
    const tabId = activeTabWebContentsId();
    btn.disabled = true;
    try {
      await api().add(tabId);
    } finally {
      btn.disabled = false;
      refreshSiteState();
    }
  },
};

/**
 * §10.1, §10.2: the banner for the fronted tab. A dot in the state's colour,
 * the state's exact label, its helper line and its one action; for a dApp,
 * its key and name (the version once it is added) and its three buttons,
 * Details, Pause or Resume, and Files: enabled for every added dApp whatever
 * its state, disabled before it is added. A site that is not a dApp has the
 * state row alone.
 */
function renderBanner(site) {
  const { banner, bannerBody, bannerState, bannerHelp, bannerGo } = els;
  if (!banner || !bannerState) return;
  const state = stateOf(site);
  banner.dataset.colour = state.colour;
  banner.dataset.state = state.id;
  bannerState.textContent = state.label;
  bannerHelp.textContent = state.helper || '';
  bannerHelp.hidden = !state.helper;
  const run = state.action ? BANNER_ACTIONS[state.action] : null;
  // Add greys the button while its request is out. Once the state has
  // another action (Show, for the sheet that request raised and Back left
  // waiting) the button is that action's, and live.
  if (bannerGo.dataset.action !== state.action) bannerGo.disabled = false;
  bannerGo.hidden = !run;
  bannerGo.onclick = run ? () => run(site, bannerGo) : null;
  if (run) {
    bannerGo.setAttribute('aria-label', state.actionLabel);
    bannerGo.title = state.actionLabel;
    bannerGo.dataset.action = state.action;
  } else {
    bannerGo.removeAttribute('aria-label');
    bannerGo.removeAttribute('title');
    delete bannerGo.dataset.action;
  }

  const isDapp = Boolean(site) && site.kind === 'dapp';
  bannerBody.classList.toggle('hidden', !isDapp);
  if (!isDapp) return;
  const { bannerKey, bannerName, bannerIcon, bannerDetails, bannerPause, bannerFiles } = els;
  bannerKey.textContent = truncateKey(site.key);
  bannerKey.title = site.key;
  bannerName.replaceChildren();
  // The name is the manifest's (the author's words, as its title says), and
  // nothing else: the version is read on the sheets and the details page.
  const nameText = el('span', 'dapps-banner-name-text', site.name || '');
  nameText.title = "The dApp's own words";
  bannerName.appendChild(nameText);
  // §10.8: a `dev:` dApp carries the DEV tag beside its name.
  if (site.realm === 'dev') {
    const tag = el('span', 'dapps-dev-tag', 'DEV');
    tag.dataset.test = 'dapps-banner-dev';
    bannerName.appendChild(tag);
  }
  renderIcon(bannerIcon, site.icon, site.name);

  const added = Boolean(site.added);
  for (const btn of [bannerDetails, bannerPause, bannerFiles]) btn.disabled = !added;
  bannerDetails.onclick = () => openInternal(dappsPageUrl(site.key));
  const paused = added && !site.enabled;
  const pauseWord = paused ? 'Resume' : 'Pause';
  bannerPause.setAttribute('aria-label', pauseWord);
  bannerPause.title = pauseWord;
  bannerPause.querySelector('[data-icon="pause"]').toggleAttribute('hidden', paused);
  bannerPause.querySelector('[data-icon="play"]').toggleAttribute('hidden', !paused);
  bannerPause.onclick = async () => {
    await api().setEnabled(site.key, paused);
    refreshSiteState();
  };
  // The explorer filtered to this dApp (providers/files.md §9.2).
  bannerFiles.onclick = () =>
    openInternal(`freedom://files/author/${encodeURIComponent(site.key)}`);
}

// providers/files.md §8.8: the pool cap's presets. A figure that is none of
// them (set elsewhere) is kept as an extra option.
const POOL_CAP_PRESETS = [4, 8, 16, 32].map((n) => n * 1024 * 1024 * 1024);
function poolCapChooser(current) {
  const select = el('select', 'dapps-select');
  select.id = 'dapps-pool-cap';
  select.dataset.test = 'dapps-pool-cap';
  select.setAttribute('aria-label', 'Total dApp storage');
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
 * §6.11, §10.7: while no identity vault exists the pane shows the create
 * identity screen, and before the first unlock of a session the unlock
 * screen, and nothing else: no banner, list, figure or control.
 */
let paneSealed = false;
let paneNoIdentity = false;
function showScreen({ sealed = false, noIdentity = false } = {}) {
  paneSealed = sealed;
  paneNoIdentity = noIdentity;
  if (els.identityScreen) els.identityScreen.hidden = !noIdentity;
  if (els.unlockScreen) els.unlockScreen.hidden = !sealed || noIdentity;
  if (els.open) els.open.hidden = sealed || noIdentity;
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
  showScreen({ sealed: Boolean(s.sealed), noIdentity: Boolean(s.noIdentity) });
  if (s.sealed || s.noIdentity) return;
  refreshLog();
  // §10.2: three figures and nothing else.
  els.figureAdded.textContent = String(s.added);
  els.figureSafe.textContent = fmtBytes(s.safeTotal);
  els.figureFiles.textContent = fmtBytes(s.poolUsed);
  els.figureCap.textContent = `of ${fmtBytes(s.poolCap)}`;
  // Anything stored at all draws a sliver of the bar (1% of this tile was a pixel).
  els.figureMeter.style.width = meterWidth(s.poolUsed, s.poolCap);
  els.poolCapSlot?.replaceChildren(poolCapChooser(s.poolCap));
  renderList(s.dapps || []);
  const devOn = Boolean(s.settings.developerRealm);
  els.toggleDev.checked = devOn;
  // §10.2, §10.8: the DEV tag on the header while the setting is on, collapsed or not.
  els.devOnTag.hidden = !devOn;
  els.devRow.hidden = !devOn;
  const dev = s.dev || { count: s.devCount || 0, used: 0 };
  els.devFigures.textContent = `${dev.count} dev ${dev.count === 1 ? 'dApp' : 'dApps'} · ${fmtBytes(dev.used)}`;
  els.toggleAgentRead.checked = Boolean(s.agent.read.enabled);
  els.toggleAgentAdd.checked = Boolean(s.agent.add.enabled);
  setDismissedNotes(s.dismissedNotes);
}

/**
 * §10.2: every added dApp by name, each row opening its details page. A row
 * carries a dot over its icon in the colour of the dApp's state (none for an
 * added dApp that is idle), the state's label being the dot's accessible
 * name; a `dev:` dApp sits among the rest with the DEV tag (§10.8).
 */
function renderList(dapps) {
  const list = els.list;
  if (!list) return;
  list.replaceChildren();
  if (!dapps.length) {
    list.appendChild(el('p', 'dapps-list-empty', 'No dApps added yet'));
    return;
  }
  for (const d of dapps) {
    const b = el('button', 'dapps-list-row');
    b.type = 'button';
    b.dataset.key = d.key;
    b.dataset.connected = String(Boolean(d.connected));
    b.dataset.state = d.state ? d.state.id : 'idle';
    b.dataset.test = 'dapps-list-row';
    const wrap = el('span', 'dapps-icon-wrap');
    const icon = el('span', 'dapps-icon');
    icon.setAttribute('aria-hidden', 'true');
    renderIcon(icon, d.icon, d.name);
    wrap.appendChild(icon);
    if (d.state) {
      const dot = el('span', 'dapps-badge');
      dot.dataset.colour = d.state.colour;
      dot.dataset.test = 'dapps-list-dot';
      dot.setAttribute('role', 'img');
      dot.setAttribute('aria-label', d.state.label);
      wrap.appendChild(dot);
    }
    const name = el('span', 'dapps-list-name', d.name);
    b.append(wrap, name);
    // The tag keeps its place at the row's right edge; a long name gives way to it.
    if (d.realm === 'dev') {
      const tag = el('span', 'dapps-dev-tag', 'DEV');
      tag.dataset.test = 'dapps-list-dev';
      b.appendChild(tag);
    }
    b.title = d.state ? `${d.key}: ${d.state.label}` : d.key;
    b.setAttribute('aria-label', d.state ? `${d.name}, ${d.state.label}` : d.name);
    b.onclick = () => openInternal(dappsPageUrl(d.key));
    list.appendChild(b);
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
  // The terminal box scrolls; the session sits in it under its first line.
  const term = els.term || box;
  const atBottom =
    term.scrollHeight - term.scrollTop - term.clientHeight < 24 || !box.childElementCount;
  if (els.logEarlier) els.logEarlier.hidden = !session.earlier;
  box.replaceChildren(
    view.sessionElement(session, {
      expanded: (row) => expandedRows.has(row.id),
      onToggle: (row, on) => (on ? expandedRows.add(row.id) : expandedRows.delete(row.id)),
    })
  );
  if (atBottom) term.scrollTop = term.scrollHeight;
}

// §10.2: each header collapses its section; the state is kept per profile
// (the chrome's storage is the profile's). Summary, dApps and Session log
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

/**
 * §6.11, §10.2: the unlock prompt for the pane's own Unlock, drawn in the
 * pane like a dApp's. A sheet already waiting for an answer is shown instead.
 */
function raiseUnlock() {
  if (currentPrompt) {
    showCurrentSheet();
    return;
  }
  currentPrompt = { kind: 'unlock', model: { surface: true }, local: () => {} };
  showUnlockPrompt(currentPrompt);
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

async function saveSetting(patch) {
  try {
    const current = await window.electronAPI.getSettings();
    await window.electronAPI.saveSettings({ ...current, ...patch });
  } catch (err) {
    pushDebug(`[dapps] saveSettings failed: ${err.message}`);
  }
}

// ---------------------------------------------------------------------------
// The sheet (§6.5), the notices (§5.3, §5.6, §5.7) and the prompts drawn in
// the pane. One sub-screen: a header naming the dApp, a body built from what
// main sent (dapps-sheet.js) and two buttons.
// ---------------------------------------------------------------------------

function switchToDappsTab() {
  const tab = document.querySelector('.sidebar-tab[data-tab="dapps"]');
  if (tab && !tab.classList.contains('active')) tab.click();
}

// Input protection, as the shipped approvals have it (prompt-queue.js): a
// sheet that has only just appeared ignores its buttons for a moment, so a
// click meant for the page, or the second click of a double-click, cannot
// answer a request the user has not read.
let armed = true;
let armTimer = null;
// A prompt that has nothing to allow yet (the storage slider at rest).
let approveBlocked = false;
// True while the sheet presents itself: its own hider runs with the others'.
let presenting = false;

function syncActions() {
  els.approve.disabled = !armed || approveBlocked;
  els.reject.disabled = !armed;
}

function presentSheet() {
  presenting = true;
  try {
    hideAllSubscreens();
  } finally {
    presenting = false;
  }
  walletState.identityView?.classList.add('hidden');
  els.sheet.classList.remove('hidden');
  clearTimeout(armTimer);
  armed = false;
  syncActions();
  armTimer = setTimeout(() => {
    armed = true;
    syncActions();
  }, PROMPT_ARM_DELAY_MS);
  switchToDappsTab();
  openSidebarForConsent();
}

function hideSheet() {
  if (notice?.shown) notice = null;
  if (!els.sheet) return;
  els.sheet.classList.add('hidden');
  if (walletState.viewMode === 'identity') walletState.identityView?.classList.remove('hidden');
}

let copiedTimer = null;

/** SPEC §6.5: a raw reference is shown truncated, with the full key one click away. */
function fillKey(key) {
  els.key.textContent = truncateKey(key);
  els.key.title = key;
  if (!els.copy) return;
  clearTimeout(copiedTimer);
  els.copy.classList.remove('copied');
  els.copy.title = 'Copy the full key';
  els.copy.onclick = () => copyWithFeedback(els.copy, key, 'Copy the full key');
}

async function copyWithFeedback(button, text, restTitle) {
  try {
    await navigator.clipboard.writeText(text);
    button.classList.add('copied');
    button.title = 'Copied';
    clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => {
      button.classList.remove('copied');
      button.title = restTitle;
    }, 1000);
  } catch (err) {
    pushDebug(`[dapps] copy failed: ${err.message}`);
  }
}

/** A small icon-only copy button for a value shown shortened; `test` names it. */
function copyButton(text, label, test) {
  const b = el('button', 'dapps-iconbtn');
  b.type = 'button';
  b.dataset.test = test;
  b.setAttribute('aria-label', label);
  b.title = label;
  b.appendChild(icon(ICONS.copy));
  b.onclick = () => copyWithFeedback(b, text, label);
  return b;
}

const isSigned = (model) => Boolean(model.signed || (model.signing && model.signing.to));

/** The header's version tag, `v1.2.0`; none for a dApp with no version. */
function versionTag(model) {
  if (!model.version) return null;
  const t = el('span', 'dapps-tag', `v${model.version}`);
  t.dataset.kind = 'version';
  t.dataset.test = 'dapp-sheet-version';
  return t;
}

/**
 * Whether the header says signed. A notice about a build that cannot be
 * read speaks for the dApp as it was added; one about a key the previous
 * key did not endorse is unsigned, as its Signing row says.
 */
function headerSigned(model) {
  if (model.kind === 'key-change') return false;
  if (model.kind === 'missing' || model.kind === 'invalid') return Boolean(model.signing?.from);
  return isSigned(model);
}

/** SPEC §4.6, §6.5: the header names the signing state; unsigned is a warning. */
function signingTag(model) {
  const signed = headerSigned(model);
  const t = el('span', 'dapps-tag', signed ? 'signed' : 'unsigned');
  t.dataset.kind = signed ? 'signed' : 'unsigned';
  t.dataset.test = 'dapp-sheet-signing';
  return t;
}

/**
 * The sheet's header: the dApp's icon beside three evenly spaced rows, its
 * name (with the DEV tag, for a `dev:` dApp), its key with a copy button, and
 * its version and signing tags; then, on a row of its own, one line in italics
 * saying what this sheet is about, trailing off into the sheet ("wants to
 * write a file…").
 */
function fillHeader(model, { title, sub = null }) {
  approveBlocked = false;
  els.title.textContent = title;
  els.sheet.dataset.kind = 'sheet';
  els.who.hidden = false;
  renderIcon(els.icon, model.icon, model.name);
  els.name.textContent = model.name || '';
  els.devTag.hidden = model.realm !== 'dev';
  els.sub.textContent = sub ? `${sub}…` : '';
  els.sub.hidden = !sub;
  fillKey(model.key);
  els.tags.replaceChildren(...[versionTag(model), signingTag(model)].filter(Boolean));
  els.after.replaceChildren();
}

function setBody(nodes) {
  els.body.replaceChildren(...nodes.filter(Boolean));
}

function paintAction(btn, spec, fallbackKind) {
  btn.hidden = !spec;
  btn.onclick = spec ? spec.onClick : null;
  if (!spec) return;
  btn.replaceChildren(document.createTextNode(spec.label));
  if (spec.icon) btn.appendChild(icon(ICONS[spec.icon]));
  btn.dataset.kind = spec.kind || fallbackKind;
}

/** The two buttons at the sheet's foot: the quiet one on the left, the answer on the right. */
function setActions({ reject, approve }) {
  paintAction(els.reject, reject, 'plain');
  paintAction(els.approve, approve, 'primary');
  syncActions();
}

// The standing note of every sheet and notice that changes permissions.
const permissionsNote = () =>
  standingNote(
    'permissions-settings',
    'You can update permissions at any time in this dApp’s settings.'
  );

/**
 * SPEC §4.6, §4.2: one warning box after the list. An unsigned dApp carries
 * its warning wherever its signing state is named; a manifest that asks for a
 * newer Freedom is marked, never blocked.
 */
function sheetWarnings(model) {
  const lines = [];
  if (!isSigned(model)) lines.push('This dApp is not signed by its author.');
  if (model.needsNewerHost && model.requires) lines.push(model.requires);
  if (!lines.length) return null;
  return warnBox(lines, { test: 'dapp-sheet-warnings' });
}

function descriptionBlock(text) {
  // SPEC §6.5, §11 N12: the manifest description, as the author's words.
  const p = el('p', 'dapps-description dapps-author-text', text);
  p.dataset.test = 'dapp-sheet-description';
  p.title = "The dApp's own words";
  return p;
}

/**
 * The consent sheet (§6.5). The first one is a single list, **Requested
 * permissions**; a later one lists what the dApp holds apart from what it
 * asks for. Every toggle starts where main set it: on.
 */
function showConsentSheet(prompt) {
  const { model } = prompt;
  fillHeader(model, {
    title: model.isFirst ? 'Add dApp' : 'Permissions update',
    sub: model.isFirst ? null : 'is requesting additional permissions',
  });
  const existing = model.rows.filter((r) => r.group === 'existing');
  const requested = model.rows.filter((r) => r.group !== 'existing');
  setBody([
    model.isFirst && model.description ? descriptionBlock(model.description) : null,
    ...(existing.length
      ? permList('existing', 'Existing permissions', existing, { why: false })
      : []),
    ...(requested.length
      ? permList('requested', 'Requested permissions', requested, {
          tag: requested.some((r) => r.isNew) ? { text: 'new', kind: 'new' } : null,
        })
      : []),
    sheetWarnings(model),
    permissionsNote(),
  ]);
  // SPEC §6.5: every consent sheet, first or later, answers with these verbs.
  setActions({
    reject: { label: 'Decline', onClick: () => answer({ outcome: 'deny' }) },
    approve: {
      label: 'Add',
      onClick: () => answer({ outcome: 'add', rows: readToggles(els.body) }),
    },
  });
  if (promptIsForActiveTab(prompt)) presentSheet();
}

/**
 * providers/files.md §8.8: a write over the dApp's allowance asks the user
 * for a figure. The slider starts from the current allowance; Allow sets the
 * figure chosen and the write proceeds; Reject, the timeout or a closed
 * sidebar fail it as `4300`.
 */
function showStoragePrompt(prompt) {
  const { model } = prompt;
  const { words, strings } = model;
  fillHeader(model, { title: words.title, sub: words.line });
  const total = infoPair(
    fillWords(words.headingInfo, { cap: compactBytes(model.cap) }),
    'About total storage',
    'dapp-storage-info'
  );
  let chosen = null;
  const slider = allowanceSlider({
    current: model.allowance,
    stops: model.presets,
    cap: model.cap,
    needed: model.needed,
    format: compactBytes,
    words,
    onChange: (bytes) => {
      chosen = bytes;
      approveBlocked = bytes === null;
      syncActions();
    },
  });
  setBody([
    ...kvTable(
      [
        { label: strings.provider, value: providerTag('files', 'Files') },
        { label: strings.action, value: words.action },
      ],
      { test: 'dapp-storage-facts' }
    ),
    listHeading(words.heading, { info: total.button }),
    total.note,
    slider,
  ]);
  setActions({
    reject: { label: strings.reject, onClick: () => answer({ outcome: 'decline' }) },
    approve: { label: strings.allow, onClick: () => answer({ outcome: 'set', bytes: chosen }) },
  });
  if (promptIsForActiveTab(prompt)) presentSheet();
}

const LOCK_ICON = [
  ['rect', { x: 4, y: 11, width: 16, height: 10, rx: 2 }],
  ['path', { d: 'M8 11V7a4 4 0 0 1 8 0v4' }],
];

async function unlockMethods() {
  try {
    const [can, enabled] = await Promise.all([
      window.quickUnlock.canUseTouchId(),
      window.quickUnlock.isEnabled(),
    ]);
    return { touchId: Boolean(can && enabled) };
  } catch {
    return { touchId: false };
  }
}

/**
 * SPEC §6.11: the unlock prompt, drawn in the pane in place of a gated call's
 * own prompt (or for one of the pane's own controls). It names what the
 * unlock is for; Touch ID where the device has it, the password always.
 * An unlock from any other source settles it from main.
 */
function showUnlockPrompt(prompt) {
  if (!promptIsForActiveTab(prompt)) return;
  const model = prompt.model || {};
  const settle = (outcome) => {
    if (currentPrompt === prompt) answer({ outcome });
  };
  approveBlocked = false;
  els.title.textContent = 'Unlock';
  els.sheet.dataset.kind = 'unlock';
  els.who.hidden = true;
  els.after.replaceChildren();

  const origin = el('div', 'dapps-origin');
  const mark = el('span', 'dapps-icon');
  mark.setAttribute('aria-hidden', 'true');
  const forDapp = Boolean(model.key) && !model.surface;
  if (forDapp) renderIcon(mark, model.icon, model.name);
  else mark.appendChild(icon(LOCK_ICON));
  origin.append(mark, el('div', 'dapps-origin-title', 'Unlock your identity'));
  // A dApp's call says whom it is for; one of the pane's controls, what it does.
  const why = forDapp
    ? `for ${truncateKey(model.key)}`
    : model.name && model.name !== 'Unlock'
      ? model.name
      : null;
  if (why) {
    const line = el('div', 'dapps-origin-sub', why);
    line.dataset.test = 'dapp-unlock-for';
    if (forDapp) line.title = model.key;
    origin.appendChild(line);
  }

  const error = el('p', 'dapps-unlock-error');
  error.dataset.test = 'dapp-unlock-error';
  error.hidden = true;
  const fail = (message) => {
    error.textContent = message;
    error.hidden = false;
  };
  const touch = el('button', 'dapps-wide-btn');
  touch.type = 'button';
  touch.dataset.test = 'dapp-unlock-touchid';
  touch.append(icon(ICONS.touchId), document.createTextNode('Unlock with Touch ID'));
  touch.hidden = true;
  touch.onclick = async () => {
    try {
      const r = await window.quickUnlock.unlock();
      if (!r.success) throw new Error(r.error || 'Touch ID failed');
      settle('unlocked');
    } catch (err) {
      if (err.message !== 'Touch ID cancelled') fail(err.message || 'Touch ID failed');
    }
  };
  const or = el('div', 'dapps-or', 'or');
  or.hidden = true;
  const password = document.createElement('input');
  password.type = 'password';
  password.className = 'dapps-input';
  password.id = 'dapp-unlock-password';
  password.dataset.test = 'dapp-unlock-password';
  password.placeholder = 'Password';
  password.autocomplete = 'off';
  password.setAttribute('aria-label', 'Password');
  const submit = async () => {
    if (!password.value) return;
    try {
      const r = await window.identity.unlock(password.value);
      if (!r.success) throw new Error(r.error || 'Incorrect password');
      settle('unlocked');
    } catch (err) {
      fail(err.message || 'Failed to unlock');
    }
  };
  password.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submit();
  });
  setBody([origin, touch, or, password, error]);
  setActions({
    reject: { label: 'Cancel', onClick: () => settle('dismissed') },
    approve: { label: 'Unlock', onClick: submit },
  });
  presentSheet();
  password.focus();
  unlockMethods().then(({ touchId }) => {
    touch.hidden = !touchId;
    or.hidden = !touchId;
  });
}

/**
 * SPEC §6.4, §10.7: without an identity vault a dapp's call opens the pane,
 * which is its create identity screen, and waits there; the host's onboarding
 * opens only when the user asks for it (the screen's Create identity, or the
 * one on a page's create identity screen). No prompt is drawn over that
 * screen. Finishing the onboarding answers it, so the sheet that follows is
 * not drawn behind the recovery phrase; closing it unfinished answers
 * dismissed.
 */
function showCreateIdentityStep(prompt) {
  if (!promptIsForActiveTab(prompt)) return;
  if (prompt.shown) return;
  prompt.shown = true;
  switchToDappsTab();
  openSidebarForConsent();
  refreshSiteState();
  refreshSummary();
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
  // A dApp's call only shows the screen; the onboarding opens when the user
  // asks for it, here from a page's Create identity, or from the screen's own.
  if (prompt.model?.surface) showOnboarding();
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

/** The pane's own unlock (not a broker prompt) closes when the vault opened by another route. */
async function settleLocalUnlock() {
  const prompt = currentPrompt;
  if (prompt?.kind !== 'unlock' || !prompt.local) return;
  const st = await api()
    .identityState()
    .catch(() => null);
  if (!st || st.locked || currentPrompt !== prompt) return;
  answer({ outcome: 'unlocked' });
}

const PROVIDER_NAMES = { safe: 'Safe', files: 'Files' };

// Every prompt for a call draws the specification's words (SPEC §10.10):
// main sends them with the prompt, the shared ones as `strings` and the
// prompt's own as `words`, both from its copy of the registry.

// Under the Action of every prompt raised on a tab Freedom Agent holds.
const agentLine = (strings) => ({ sub: strings.agentLine, subTest: 'dapp-agent-line' });

const count = (n) => Number(n).toLocaleString('en-US');

/** "First 2,000 of 4,612 characters." under content that is shown cut. */
function cutCaption(strings, shownChars, total) {
  return Number.isFinite(total)
    ? fillWords(strings.cut, { shown: count(shownChars), total: count(total) })
    : fillWords(strings.cutUnknownTotal, { shown: count(shownChars) });
}

const custodyActions = (strings) => ({
  reject: { label: strings.reject, onClick: () => answer({ outcome: 'deny' }) },
  approve: { label: strings.allow, onClick: () => answer({ outcome: 'allow' }) },
});

/**
 * A write's visibility mark, as code. A change of mark says what it was
 * first: `shared` → `private`.
 */
function markValue(write) {
  if (!write.mark) return null;
  const to = el('code', null, write.mark);
  if (!write.markFrom || write.markFrom === write.mark) return to;
  const span = el('span', 'dapps-kv-change');
  span.append(el('code', null, write.markFrom), ' → ', to);
  return span;
}

// A file prompt's rows (providers/files.md §9.7), each under the label the
// registry gives it: how the value is worked out of the write. A Safe prompt
// has the size alone (providers/safe.md §9.6).
const CUSTODY_ROWS = {
  From: (write) => ({ value: write.source, mono: true }),
  To: (write) => ({ value: write.target, mono: true }),
  File: (write) => ({ value: write.target, mono: true }),
  // Only on a write that replaces a file the dApp already has under the name.
  Replaces: (write, words) => ({
    value: Number.isFinite(write.replaces)
      ? fillWords(words.replaces, { size: compactBytes(write.replaces) })
      : null,
    test: 'dapp-custody-replaces',
  }),
  Type: (write) => ({ value: write.type }),
  Size: (write) => ({ value: Number.isFinite(write.size) ? compactBytes(write.size) : null }),
  Visibility: (write) => ({ value: markValue(write) }),
  Publication: (write) => ({ value: write.detail }),
};

/**
 * SPEC §9.2: a write on a tab Freedom Agent holds. The prompt shows the
 * write's content; for the Safe the action and the size, never the key. A
 * file write and a file copy also offer **Auto-approve** (main says when),
 * off by default.
 */
function showCustodyWrite(prompt) {
  const { model } = prompt;
  const { write } = model;
  const { words } = write;
  const { strings } = model;
  fillHeader(model, { title: words.title, sub: words.line });
  // A file write and a file copy offer Auto-approve, off; Allow with it on
  // keeps it for the dApp (main says which of the two this prompt sets).
  const auto = write.autoApprove
    ? toggle({ on: false, label: strings.autoApprove, test: 'dapp-custody-auto' })
    : null;
  const facts = kvTable(
    [
      {
        label: strings.provider,
        value: providerTag(write.provider, PROVIDER_NAMES[write.provider] || write.provider),
      },
      {
        label: strings.action,
        value: words.action,
        ...agentLine(strings),
        info: words.info,
        infoOn: 'value',
        infoLabel: 'What this prompt shows',
        infoTest: 'dapp-custody-action-info',
      },
      ...words.rows.map((label) => ({ label, ...CUSTODY_ROWS[label]?.(write, words) })),
      auto
        ? {
            label: strings.autoApprove,
            value: auto.wrap,
            info: write.autoApproveInfo,
            infoLabel: 'About auto-approve',
            infoTest: 'dapp-custody-auto-info',
            test: 'dapp-custody-auto-row',
          }
        : null,
    ],
    { test: 'dapp-custody-write' }
  );
  const content =
    words.content && typeof write.content === 'string'
      ? contentBlock(words.content, write.content, {
          caption: write.cut ? cutCaption(strings, write.content.length, write.total) : null,
          test: 'dapp-custody-content',
        })
      : [];
  // The standing note of a prompt is dismissed by its id, the registry's
  // (`noteId`; Settings, Dismissed messages).
  setBody([
    ...facts,
    ...content,
    words.note && words.noteId ? standingNote(words.noteId, words.note) : null,
  ]);
  setActions({
    ...custodyActions(strings),
    approve: {
      label: strings.allow,
      onClick: () => answer({ outcome: 'allow', autoApprove: Boolean(auto?.input.checked) }),
    },
  });
  if (promptIsForActiveTab(prompt)) presentSheet();
}

/** SPEC §9.2: the first safe read of a document on a tab Freedom Agent holds. */
function showCustodySafeRead(prompt) {
  const { model } = prompt;
  const { words, strings } = model;
  fillHeader(model, { title: words.title, sub: words.line });
  setBody([
    ...kvTable(
      [
        { label: strings.provider, value: providerTag('safe', PROVIDER_NAMES.safe) },
        {
          label: strings.action,
          value: words.action,
          ...agentLine(strings),
          info: words.info,
          infoOn: 'value',
          infoLabel: 'How long the answer holds',
          infoTest: 'dapp-custody-action-info',
        },
      ],
      { test: 'dapp-custody-read' }
    ),
    warnBox(
      words.warning.map((line) => richText(line)),
      { long: true, test: 'dapp-custody-warning' }
    ),
  ]);
  setActions(custodyActions(strings));
  if (promptIsForActiveTab(prompt)) presentSheet();
}

/**
 * SPEC §6.2: one use of a per-call capability. A table: the provider, the
 * action, the call's own facts and, where main offers it, **Auto-approve**,
 * off by default. Allow with it on sets always-allow for that capability of
 * this dApp (main does; the details page shows and clears it).
 */
// A long hex value among a call's facts (an identifier, a reference, a
// recipient) is cut hard, whole on hover, with a copy button beside it.
const LONG_HEX = /^(0x)?[0-9a-f]{40,}$/i;
function factValue(fact) {
  if (!fact.mono || !LONG_HEX.test(fact.value)) return fact.value;
  const wrap = el('span', 'dapps-copyv');
  const text = el('span', 'dapps-mono', `${fact.value.slice(0, 6)}…${fact.value.slice(-4)}`);
  text.title = fact.value;
  wrap.dataset.test = 'dapp-percall-short';
  wrap.append(
    text,
    copyButton(fact.value, `Copy the ${String(fact.label).toLowerCase()}`, 'dapp-percall-copy')
  );
  return wrap;
}

function showPerCall(prompt) {
  const { model } = prompt;
  const call = model.perCall;
  const { strings } = model;
  fillHeader(model, { title: call.title, sub: call.wants });
  const auto = call.autoApprove
    ? toggle({ on: false, label: strings.autoApprove, test: 'dapp-percall-auto' })
    : null;
  const facts = kvTable(
    [
      { label: strings.provider, value: providerTag(call.provider, call.providerName) },
      {
        label: strings.action,
        value: call.action,
        ...(call.agent ? agentLine(strings) : {}),
        // What this one action does and, for a repository the user seeded by
        // hand, why unseeding it always asks: main composes both.
        info: call.info || null,
        infoOn: 'value',
        infoLabel: 'About this action',
        infoTest: 'dapp-percall-action-info',
      },
      ...(call.facts || []).map((f) => ({ label: f.label, value: factValue(f), mono: f.mono })),
      auto
        ? {
            label: strings.autoApprove,
            value: auto.wrap,
            info: call.autoApproveInfo,
            infoLabel: 'About auto-approve',
            infoTest: 'dapp-percall-auto-info',
            test: 'dapp-percall-auto-row',
          }
        : null,
    ],
    { test: 'dapp-percall-facts' }
  );
  const content = call.content
    ? contentBlock(call.contentLabel, call.content, {
        caption: call.cut ? cutCaption(strings, call.content.length, call.total) : null,
        test: 'dapp-percall-content',
      })
    : [];
  setBody([...facts, ...content]);
  setActions({
    reject: { label: strings.reject, onClick: () => answer({ outcome: 'deny' }) },
    approve: {
      label: strings.allow,
      onClick: () => answer({ outcome: 'allow', autoApprove: Boolean(auto?.input.checked) }),
    },
  });
  if (promptIsForActiveTab(prompt)) presentSheet();
}

/**
 * SPEC §8.4: Remove dApp, asked in the pane. One table: the action, then
 * what is deleted with the dApp, each under its provider. What always goes
 * is ticked and locked; its shared files and the seeding of its repositories
 * are the user's choice, unticked.
 */
function showRemoveSheet(prompt) {
  const { model } = prompt;
  fillHeader(model, { title: 'Remove dApp' });
  const table = removeTable(model.remove.rows, { format: compactBytes });
  setBody([
    table,
    warnBox(
      'Deleted data cannot be recovered. Make sure to export any important data from this dApp’s details page before continuing.',
      { test: 'dapp-remove-warning' }
    ),
  ]);
  setActions({
    reject: { label: 'Cancel', onClick: () => answer({ outcome: 'cancel' }) },
    approve: {
      label: 'Remove',
      kind: 'danger',
      onClick: () => answer({ outcome: 'remove', ...readRemoveOptions(table) }),
    },
  });
  if (promptIsForActiveTab(prompt)) presentSheet();
}

function showPrompt(prompt) {
  const show = {
    storage: showStoragePrompt,
    unlock: showUnlockPrompt,
    'create-identity': showCreateIdentityStep,
    'custody-write': showCustodyWrite,
    'custody-safe-read': showCustodySafeRead,
    'per-call': showPerCall,
    remove: showRemoveSheet,
  }[prompt.kind];
  (show || showConsentSheet)(prompt);
}

// Prompts no indicator can bring back, or that mean nothing once left: Back
// answers them as their quiet button does.
const BACK_ANSWERS = { unlock: { outcome: 'dismissed' }, remove: { outcome: 'cancel' } };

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
  showPrompt(currentPrompt);
}

/** `ipfs:bafy…urje` for a long reference; its scheme dropped when `bare`. */
function shortReference(ref, { bare = false } = {}) {
  const m = /^([a-z0-9]+:(?:\/\/)?)?(.*)$/i.exec(ref);
  const body = m[2].length > 12 ? `${m[2].slice(0, 4)}…${m[2].slice(-4)}` : m[2];
  return bare ? body : `${m[1] || ''}${body}`;
}

/** A signing row's value: its words, then a green check or a red cross. */
function signingValue(text, mark) {
  const v = el('span', mark === 'cross' ? 'dapps-kv-ok dapps-kv-bad' : 'dapps-kv-ok', text);
  if (mark) v.appendChild(icon(ICONS[mark], { strokeWidth: 1.5 }));
  return v;
}

/**
 * The Build row of an update notice: the new build's reference, with the
 * previous one behind its (i). A dApp served with no root reference (one in
 * development, from localhost) has no build to name, so no row; a side that
 * is not known is left out rather than named "unavailable".
 */
function buildRow(model) {
  const { fromReference: from, toReference: to } = model;
  if (!from && !to) return null;
  const build = el('span', 'dapps-copyv');
  build.appendChild(el('span', 'dapps-mono', to ? shortReference(to, { bare: true }) : 'unknown'));
  if (to) build.appendChild(copyButton(to, 'Copy build', 'dapp-notice-build-copy'));
  const row = { label: 'Build', value: build };
  if (!from) return row;
  const was = [
    document.createTextNode('Prev. build: '),
    el('code', null, shortReference(from)),
    copyButton(from, 'Copy previous build', 'dapp-notice-build-was-copy'),
  ];
  return { ...row, info: was, infoLabel: 'About the build', infoTest: 'dapp-notice-build-info' };
}

/**
 * The rows every update notice opens with: the Action, the version change,
 * how the new build is signed and the build itself, with the previous one
 * behind its (i). `more` are the notice's own rows, after them.
 */
function updateFacts(model, { action = 'Update dApp', signing = null, more = [] } = {}) {
  return kvTable(
    [
      { label: 'Action', value: action },
      {
        label: 'Version',
        value: `${model.fromVersion || '?'} → ${model.toVersion || 'unknown'}`,
        test: 'dapp-notice-version',
      },
      signing ? { label: 'Signing', value: signing, test: 'dapp-notice-signing' } : null,
      buildRow(model),
      ...more,
      releaseNoteRow(model),
    ],
    { test: 'dapp-notice-facts' }
  );
}

/**
 * §5.3: the new build's release note, when the notice has one (the
 * signing-key warning never has): the last row of the facts, one tall row
 * with the author's words under its label. Its link opens a tab of its own on a click; the notice is still
 * unanswered on the dApp's tab.
 */
function releaseNoteRow(model) {
  if (!model.releaseNote) return null;
  return {
    label: 'Release notes',
    test: 'dapp-notice-release-note',
    block: releaseNote(model.releaseNote, {
      onOpen: (url) => openInNewTabWithTarget(url, null),
    }),
  };
}

/** §5.3: the update notice. What changed, what the new build asks for, what it gave up. */
function showUpdateNotice(key, model) {
  fillHeader(model, { title: 'Update', sub: 'was updated' });
  // A rotated key was endorsed by the previous one: signed, like the same key.
  const signing = model.signing.to
    ? signingValue(model.signing.rotated ? 'New key, signed' : 'Same key', 'check')
    : signingValue('Not signed', null);
  setBody([
    ...updateFacts(model, {
      signing,
      // §5.5: a changed scope resets that capability's always-allow.
      more: [model.autoApproveOff?.length ? { label: 'Auto-approve', value: 'turned off' } : null],
    }),
    ...(model.addedRows.length
      ? permList('requested', 'Requested permissions', model.addedRows)
      : []),
    ...(model.removed.length
      ? permList('relinquished', 'Relinquished permissions', model.removed, { gone: true })
      : []),
    sheetWarnings(model),
    permissionsNote(),
  ]);
  setActions({
    reject: {
      label: 'Decline',
      onClick: async () => {
        await api().resolvePending(key, 'decline');
        hideSheet();
        refreshSiteState();
      },
    },
    approve: {
      label: 'OK',
      onClick: async () => {
        await api().resolvePending(key, 'approve', readToggles(els.body));
        hideSheet();
        refreshSiteState();
        refreshSummary();
      },
    },
  });
}

/**
 * §5.6: an update that cannot be read. The new build serves no manifest, or
 * one that does not validate; the dApp is blocked until a valid build arrives.
 */
function showErrorNotice(key, model) {
  fillHeader(model, { title: 'Update failed', sub: 'has an update that can’t be read' });
  const invalid = model.kind === 'invalid';
  setBody([
    warnBox(
      `This dApp was updated, but ${invalid ? 'the new build’s manifest is invalid' : 'the new build has no manifest'}. The dApp is blocked until its author publishes a valid build.`,
      { kind: 'red', test: 'dapp-notice-error' }
    ),
    ...updateFacts(model, {
      action: 'Update dApp (failed)',
      more: [
        { label: 'Permissions', value: 'Paused' },
        // §5.6: every always-allow is withdrawn.
        { label: 'Auto-approve', value: 'Revoked', test: 'dapp-notice-auto-approve' },
      ],
    }),
    ...(invalid && model.errors?.length
      ? contentBlock('Validation errors', model.errors.join('\n'), { test: 'dapp-notice-errors' })
      : []),
  ]);
  setActions({
    // The arrow says it opens a tab: the dApp's details page.
    reject: {
      label: 'Settings',
      icon: 'newTab',
      onClick: () => openInternal(dappsPageUrl(key)),
    },
    // OK acknowledges the state; nothing else changes.
    approve: {
      label: 'OK',
      onClick: async () => {
        await api().resolvePending(key, 'approve');
        hideSheet();
        refreshSiteState();
      },
    },
  });
}

/** §5.7: the build is signed by another key. Every grant was withdrawn; Remove or Re-add. */
function showKeyChangeNotice(key, model) {
  fillHeader(model, {
    title: 'Signing key changed',
    sub: 'is signed by a new key',
  });
  setBody([
    warnBox(
      'This dApp’s latest build is signed by a different key. This new build will have no access to the previous build’s data.',
      { kind: 'red', test: 'dapp-notice-key-change' }
    ),
    // The new key was not endorsed by the previous one: not signed as this dApp.
    // The new build's release note is not shown: main sends none.
    ...updateFacts(model, { signing: signingValue('New key, un-signed', 'cross') }),
    ...(model.revokedRows?.length
      ? permList('revoked', 'Revoked permissions', model.revokedRows, { gone: true })
      : []),
  ]);
  setActions({
    // SPEC §8.4: removal is asked in the pane, on the Remove dApp sheet.
    reject: {
      label: 'Remove…',
      kind: 'danger',
      onClick: () => {
        hideSheet();
        api()
          .requestRemove(key)
          .catch((err) => pushDebug(`[dapps] requestRemove failed: ${err.message}`))
          .finally(() => {
            refreshSiteState();
            refreshSummary();
          });
      },
    },
    approve: {
      // The dots say another sheet follows: the new build's Add dApp.
      label: 'Re-add…',
      onClick: async () => {
        const r = await api()
          .resolvePending(key, 'readd')
          .catch(() => ({ ok: false, refused: 'io_error' }));
        // The unlock it asked for first was dismissed: nothing changed, and
        // the warning is closed unanswered, to be opened again.
        if (r?.refused === 'locked' || r?.refused === 'no_identity') {
          refreshSiteState();
          return;
        }
        if (r?.refused) {
          // §5.7: a re-add that cannot set the previous build's data aside
          // does not happen; the warning stays and says why. An unlock asked
          // first took the warning's place: it is drawn again for the box.
          if (!(sheetVisible() && notice?.shown && notice.key === key)) await showPendingNotice(key);
          if (!(notice?.shown && notice.key === key)) return;
          els.after.replaceChildren(
            warnBox('Couldn’t set the old data aside. Free some disk space and try again.', {
              kind: 'red',
              test: 'dapp-readd-refused',
            })
          );
          return;
        }
        hideSheet();
        const id = activeTabWebContentsId();
        if (id !== null)
          api()
            .add(id)
            .catch(() => {});
        refreshSiteState();
      },
    },
  });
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
  if (model.kind === 'key-change') showKeyChangeNotice(key, model);
  else if (model.kind === 'missing' || model.kind === 'invalid') showErrorNotice(key, model);
  else showUpdateNotice(key, model);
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
    banner: document.getElementById('dapps-banner'),
    bannerState: document.getElementById('dapps-banner-state'),
    bannerHelp: document.getElementById('dapps-banner-help'),
    bannerGo: document.getElementById('dapps-banner-go'),
    bannerBody: document.getElementById('dapps-banner-body'),
    bannerKey: document.getElementById('dapps-banner-key'),
    bannerName: document.getElementById('dapps-banner-name'),
    bannerIcon: document.getElementById('dapps-banner-icon'),
    bannerDetails: document.getElementById('dapps-banner-details'),
    bannerPause: document.getElementById('dapps-banner-pause'),
    bannerFiles: document.getElementById('dapps-banner-files'),
    summaryGrid: document.getElementById('dapps-summary-grid'),
    figureAdded: document.getElementById('dapps-figure-added'),
    figureSafe: document.getElementById('dapps-figure-safe'),
    figureFiles: document.getElementById('dapps-figure-files'),
    figureCap: document.getElementById('dapps-figure-cap'),
    figureMeter: document.getElementById('dapps-figure-meter'),
    openLauncher: document.getElementById('dapps-open-launcher'),
    openFiles: document.getElementById('dapps-open-files'),
    toggleDev: document.getElementById('dapps-toggle-dev'),
    devOnTag: document.getElementById('dapps-dev-on-tag'),
    devRow: document.getElementById('dapps-dev-row'),
    devFigures: document.getElementById('dapps-dev-figures'),
    wipeDev: document.getElementById('dapps-wipe-dev'),
    toggleAgentRead: document.getElementById('dapps-toggle-agent-read'),
    toggleAgentAdd: document.getElementById('dapps-toggle-agent-add'),
    poolCapSlot: document.getElementById('dapps-pool-cap-slot'),
    restoreNotes: document.getElementById('dapps-restore-notes'),
    list: document.getElementById('dapps-list'),
    identityScreen: document.getElementById('dapps-identity-screen'),
    identityScreenBtn: document.getElementById('dapps-identity-screen-btn'),
    identityImport: document.getElementById('dapps-identity-import'),
    unlockScreen: document.getElementById('dapps-unlock-screen'),
    unlockScreenBtn: document.getElementById('dapps-unlock-screen-btn'),
    open: document.getElementById('dapps-open'),
    term: document.getElementById('dapps-term'),
    log: document.getElementById('dapps-log'),
    logEarlier: document.getElementById('dapps-log-earlier'),
    sheet: document.getElementById('sidebar-dapp-sheet'),
    title: document.getElementById('dapp-sheet-title'),
    who: document.getElementById('dapp-sheet-who'),
    key: document.getElementById('dapp-sheet-key'),
    copy: document.getElementById('dapp-sheet-copy'),
    tags: document.getElementById('dapp-sheet-tags'),
    icon: document.getElementById('dapp-sheet-icon'),
    name: document.getElementById('dapp-sheet-name'),
    devTag: document.getElementById('dapp-sheet-dev'),
    sub: document.getElementById('dapp-sheet-sub'),
    body: document.getElementById('dapp-sheet-body'),
    after: document.getElementById('dapp-sheet-after'),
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
    // Another screen took the sidebar while the unlock prompt was up: that
    // is a dismissal (§6.11), as it was for the host's own unlock screen.
    const unlock = !presenting && sheetVisible() && currentPrompt?.kind === 'unlock';
    els.sheet.classList.add('hidden');
    if (unlock) answer(BACK_ANSWERS.unlock);
  });
  // Back on the sheet header dismisses the view only; the request waits and
  // the indicator brings it back. The unlock prompt and the Remove dApp
  // sheet have nothing to come back to: Back is their Cancel.
  // The header is the sidebar's own (subscreen-header.js): its Back gets the
  // sheet's name for a test or a description here.
  const back = document.getElementById('dapp-sheet-back');
  if (back) back.dataset.test = 'dapp-sheet-back';
  back?.addEventListener('click', () => {
    const quiet = !notice?.shown && currentPrompt ? BACK_ANSWERS[currentPrompt.kind] : null;
    if (quiet) {
      answer(quiet);
      return;
    }
    hideSheet();
    refreshSiteState();
  });

  // §6.7: the sheet is bound to its tab. A prompt from a background tab is
  // kept, and that tab's banner and indicator say a request is waiting; the
  // sheet itself is drawn when the tab is looked at.
  api().onPrompt((payload) => {
    if (!payload || !payload.token) return;
    // The pane's own unlock gives way to a request from main.
    if (currentPrompt?.local) currentPrompt.local({ outcome: 'dismissed' });
    currentPrompt = payload;
    showPrompt(payload);
    refreshSiteState();
  });
  api().onPromptWithdrawn(({ token }) => {
    if (currentPrompt && currentPrompt.token === token) {
      const gone = currentPrompt;
      currentPrompt = null;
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
    settleLocalUnlock();
    // Adding a dApp writes its Swarm permissions into Swarm's own store, and
    // removing or disabling one ends its connections: the Wallet tab's rows
    // for the site are read again, or they stay as they were until the
    // sidebar is next opened.
    if (isSidebarVisible()) {
      updateSwarmConnectionBanner();
      updateConnectionBanner();
    }
  });
  setDetailsOpener(openInternal);
  refreshAddedKeys();

  els.indicator?.addEventListener('click', () => {
    switchToDappsTab();
    openSidebarForConsent();
    if (currentPrompt && currentPrompt.token && lastSiteState?.promptWaiting) showCurrentSheet();
    // §10.7: before the first unlock, and while no identity exists, the
    // indicator opens the pane on its screen.
    else if (lastSiteState?.pending && !paneSealed && !paneNoIdentity)
      showPendingNotice(lastSiteState.key);
  });

  // §10.2: the Summary's first figure opens the launcher, its third the explorer.
  els.openLauncher.addEventListener('click', () => openInternal('freedom://dapps'));
  els.openFiles.addEventListener('click', () => openInternal('freedom://files'));
  document.getElementById('dapps-note-files-link')?.addEventListener('click', (e) => {
    e.preventDefault();
    openInternal('freedom://files');
  });
  els.logEarlier?.addEventListener('click', () => openInternal('freedom://dapps/log'));
  els.unlockScreenBtn?.addEventListener('click', () => raiseUnlock());
  // §10.7: the host's identity onboarding, with importing a recovery phrase.
  els.identityScreenBtn?.addEventListener('click', () => showOnboarding());
  els.identityImport?.addEventListener('click', () => showOnboardingImport());
  // Standing notes the user dismissed come back with Restore.
  els.restoreNotes?.addEventListener('click', async () => {
    await restoreNotes();
    els.restoreNotes.textContent = 'Restored';
    setTimeout(() => {
      els.restoreNotes.textContent = 'Restore';
    }, 1200);
  });
  // The (i) beside a row shows its help text beneath it, in the narrow pane.
  for (const info of document.querySelectorAll('#tab-dapps .dapps-info')) {
    const note = document.getElementById(info.getAttribute('aria-controls'));
    if (!note) continue;
    info.addEventListener('click', () => {
      const on = info.getAttribute('aria-expanded') !== 'true';
      info.setAttribute('aria-expanded', String(on));
      note.hidden = !on;
    });
  }
  els.toggleDev.addEventListener('change', async () => {
    // SPEC §6.11: turning the developer setting on widens; it prompts for unlock.
    if (els.toggleDev.checked) {
      const st = await api().identityState().catch(() => null);
      if (st && (st.locked || !st.exists)) {
        const r = await api().requestUnlock('Turn on the developer setting').catch(() => null);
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
    if (!window.confirm('Wipe every development-realm dApp, its grants and its files?')) return;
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
    if (currentPrompt && !notice?.shown) {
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
  refreshDismissedNotes();
  pushDebug('[dapps] UI ready');
}

export { showPendingNotice, standingNote, isSidebarVisible as _isSidebarVisible };
