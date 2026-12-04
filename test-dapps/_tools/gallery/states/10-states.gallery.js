// The thirteen states of a tab (SPEC §10.1): for each, the address bar with
// the indicator in it (`indicator/`) and the pane with the banner (`pane/`).
// Then the indicator's own cases: no label at all, the letter d alone on a
// narrow window, and a `dev:` tab.

'use strict';

const { test, expect } = require('../fixtures');

const SPEC_STATES = ['SPEC §10.1', 'SPEC §10.2 item 1'];
const BAR = { root: '.toolbar', keep: ['.toolbar'] };

/** The indicator's tooltip and accessible name, which a screenshot cannot show. */
const tipNote = (label) =>
  `The label's tooltip and accessible name are “${label}” (its title and aria-label in the page).`;

test('the states of a tab: the indicator and the banner', async ({ g }) => {
  const { window } = g;
  const indicator = window.locator('#dapp-indicator');
  const banner = window.locator('#dapps-banner');
  const state = (id) => expect(indicator).toHaveAttribute('data-state', id, { timeout: 15_000 });

  /** Both captures of one state. */
  const both = async (id, { label, title, reach, rows = [], bannerTitle, note }) => {
    await expect(banner).toHaveAttribute('data-state', id);
    await g.capture({
      surface: 'indicator',
      state: id,
      title: `Indicator: ${title}`,
      reach,
      spec: ['SPEC §10.1'],
      rows,
      note: tipNote(label),
      ...BAR,
    });
    await g.capture({
      surface: 'pane',
      state: `banner-${id}`,
      title: `Banner: ${bannerTitle || title}`,
      reach,
      spec: SPEC_STATES,
      rows,
      ...(note ? { note } : {}),
    });
  };

  // Not a dApp, on a site that is on no dapp scheme: no label at all.
  await g.go(`http://localhost:${g.cast.PORT}/`);
  await g.pane();
  await expect(indicator).toBeHidden();
  await g.capture({
    surface: 'indicator',
    state: 'hidden',
    title: 'Indicator: no label on a site that is on no dapp scheme',
    reach: `Open http://localhost:${g.cast.PORT}/ (an ordinary web page).`,
    spec: ['SPEC §10.1'],
    ...BAR,
  });
  await g.capture({
    surface: 'pane',
    state: 'banner-not-a-dapp-web',
    title: 'Banner: Not a dApp, on an ordinary web page (the state row alone)',
    reach: `Open http://localhost:${g.cast.PORT}/ (an ordinary web page); open the sidebar on its dApps tab.`,
    spec: SPEC_STATES,
    variantOf: 'banner-not-a-dapp',
  });

  // Not a dApp, on a dapp scheme: the grey label (row 128's first case).
  await g.serve('kiln', 'no-manifest', { status: 404 });
  await g.open('kiln');
  await state('not-a-dapp');
  await both('not-a-dapp', {
    label: 'Not a dApp',
    title: 'grey, Not a dApp: a dapp-scheme site with no manifest',
    bannerTitle: 'Not a dApp: the state row alone, no dApp named and no buttons',
    reach:
      'Fixture: kiln.eth served with no freedom-manifest.json. Open ipfs://kiln.eth/; the pane is open on its dApps tab.',
    rows: [128],
  });

  // Not connected.
  await g.open('notes');
  await state('not-connected');
  await both('not-connected', {
    label: 'Not connected',
    title: 'yellow, Not connected: a dApp that is not added',
    bannerTitle: 'Not connected: Add; Details, Pause and Files disabled',
    reach: 'Fixture: Field Notes (fieldnotes.eth), not added. Open ipfs://fieldnotes.eth/.',
    rows: [128],
  });

  // Action required: a request left waiting with Back.
  await g.request('notes');
  await g.prompt();
  await window.locator('#dapp-sheet-back').click();
  await expect(g.sheet).toBeHidden();
  await state('action-required');
  await both('action-required', {
    label: 'Action required',
    title: 'orange, Action required: a request of this tab waits',
    bannerTitle: 'Action required: Show brings the sheet back',
    reach:
      'Field Notes, not added, asks for its nine permissions (dapp_requestCapabilities); press Back on the sheet.',
  });

  // Connected.
  await window.locator('#dapps-banner-go').click();
  await g.approve();
  await expect.poll(() => g.result('notes')).toHaveProperty('ok');
  await state('connected');
  await both('connected', {
    label: 'Connected',
    title: 'purple, Connected',
    bannerTitle: 'Connected: no helper line and no action; Details, Pause and Files enabled',
    reach: 'Field Notes, added with all nine permissions, open in the tab.',
    rows: [128],
  });

  // Paused.
  await g.tick(30);
  await window.locator('#dapps-banner-pause').click();
  await state('paused');
  await both('paused', {
    label: 'Paused',
    title: 'yellow, Paused',
    bannerTitle: 'Paused: the Pause button is now Resume (a play icon)',
    reach: 'Field Notes, added; press Pause on the banner.',
  });
  await window.locator('#dapps-banner-pause').click();
  await state('connected');

  // Agent in control.
  await g.custody('notes', true);
  await state('agent');
  await both('agent', {
    label: 'Agent in control',
    title: 'blue, Agent in control',
    bannerTitle: 'Agent in control: no helper line and no action',
    reach:
      'Field Notes, added and open; Freedom Agent takes the tab (set from the main process: setAgentPageCustody on the tab).',
    rows: [128],
  });
  await g.custody('notes', false);
  await state('connected');

  // Provider unavailable: Radicle off for the profile.
  await g.main((req) => {
    const node = req('src/main/radicle-manager.js');
    globalThis.__galleryRadicle = node.isDisabledForProfile;
    node.isDisabledForProfile = () => true;
  });
  await g.nudge(g.key('notes'));
  await state('provider-unavailable');
  await both('provider-unavailable', {
    label: 'Provider unavailable',
    title: 'red, Provider unavailable',
    bannerTitle: 'Provider unavailable: the helper line names the provider',
    reach:
      'Field Notes, added with Radicle permissions and open; Radicle is not running (main is told Radicle is disabled for the profile).',
    rows: [128],
  });
  await g.main((req) => {
    req('src/main/radicle-manager.js').isDisabledForProfile = globalThis.__galleryRadicle;
  });
  await g.nudge(g.key('notes'));
  await state('connected');

  // Update waiting.
  await g.tick(60);
  await g.serve('notes', 'v1.5', { patch: { version: '1.5.0' } });
  await g.open('notes');
  await state('update-waiting');
  await both('update-waiting', {
    label: 'Update waiting',
    title: 'orange, Update waiting',
    bannerTitle: 'Update waiting: Review opens the notice',
    reach:
      'Field Notes, added at 1.4.0; its name now serves a build with version 1.5.0 (same signing key); load the dApp again.',
  });

  // Signing key changed.
  await g.tick(60);
  await g.serve('notes', 'other-key', { patch: { version: '1.6.0' }, key: 'third' });
  await g.open('notes');
  await state('key-change');
  await both('key-change', {
    label: 'Signing key changed',
    title: 'red, Signing key changed',
    bannerTitle: 'Signing key changed: Review opens the warning',
    reach:
      'Field Notes, added; its name now serves a build signed by a key the first key did not endorse; load the dApp again.',
  });

  // Error reading this dApp: an added dApp whose new build has no manifest.
  await g.add('weather');
  await g.tick(60);
  await g.serve('weather', 'no-manifest', { status: 404 });
  await g.open('weather');
  await state('error-reading');
  await both('error-reading', {
    label: 'Error reading this dApp',
    title: 'red, Error reading this dApp',
    bannerTitle:
      'Error reading this dApp: no helper line and no action (the notice opens from the indicator)',
    reach:
      'Weather Log (weatherlog.eth), added; its name now serves a build with no freedom-manifest.json; load the dApp again.',
    rows: [128, 124, 159],
  });

  // Update Freedom, on a dApp that is not added (row 128's second case).
  await g.serve('atlas', 'base', { patch: { minSpecVersion: '9' } });
  await g.open('atlas');
  await state('update-freedom');
  await both('update-freedom', {
    label: 'Update Freedom',
    title: 'red, Update Freedom: the manifest asks for a newer specification',
    bannerTitle: 'Update Freedom, on a dApp that is not added: no Add',
    reach:
      'Fixture: Atlas of Small Places (atlas-of-small-places.eth), not added, its manifest with minSpecVersion "9". Open it.',
    rows: [128, 129],
  });

  // Identity needed and Locked: the vault's state, set from the main process.
  const vault = (st) =>
    g.main((req, s) => req('src/main/dapps/identity-keys.js')._setForTests(s), st);
  await g.open('weather');
  await vault({ exists: true, sealed: true, locked: true });
  await state('locked');
  await g.capture({
    surface: 'indicator',
    state: 'locked',
    title: 'Indicator: orange, Locked: an added dApp before the first unlock of the session',
    reach:
      'Weather Log, added, open in the tab; the identity has not been unlocked this session (the vault’s state set from the main process).',
    spec: ['SPEC §10.1', 'SPEC §6.11'],
    note: tipNote('Locked'),
    ...BAR,
  });
  await vault({ exists: false, sealed: true, locked: true });
  await state('identity-needed');
  await g.capture({
    surface: 'indicator',
    state: 'identity-needed',
    title: 'Indicator: orange, Identity needed: a dApp, and no identity exists',
    reach: 'Weather Log open in the tab; no identity vault exists (set from the main process).',
    spec: ['SPEC §10.1', 'SPEC §10.7'],
    note: tipNote('Identity needed'),
    ...BAR,
  });
});

test.describe('with the developer setting on', () => {
  test.use({ seedSettings: { dappsDeveloperRealm: true } });

  test('a dev: tab, and the letter d alone on a narrow window', async ({ g }) => {
    const { window } = g;
    const indicator = window.locator('#dapp-indicator');
    await g.add('sketch');
    await expect(indicator).toHaveAttribute('data-state', 'connected');
    await g.pane();
    await g.capture({
      surface: 'indicator',
      state: 'dev-connected',
      title: 'Indicator: a dev: tab, Connected (the label is the same as on any dApp)',
      reach:
        'Developer settings on. Fixture: Sketchbook, served from http://sketch.localhost:8790/ (key dev:sketch:8790), added.',
      spec: ['SPEC §10.1', 'SPEC §10.8'],
      note: tipNote('Connected'),
      ...BAR,
    });
    await g.capture({
      surface: 'pane',
      state: 'banner-dev-connected',
      title:
        'Banner: a dev: dApp, Connected: the DEV tag beside its name, and on the Developer settings header',
      reach:
        'Developer settings on. Fixture: Sketchbook (dev:sketch:8790), added and open in the tab.',
      spec: ['SPEC §10.2 item 1', 'SPEC §10.8'],
      variantOf: 'banner-connected',
    });

    const narrow = { width: 700, height: 800 };
    await g.app.evaluate(({ BrowserWindow }, s) => {
      BrowserWindow.getAllWindows()
        .find((w) => w !== globalThis.__FREEDOM_GALLERY_CHECK__)
        .setContentSize(s.width, s.height);
    }, narrow);
    await window.waitForFunction((w) => window.innerWidth === w, narrow.width);
    await g.capture({
      surface: 'indicator',
      state: 'narrow',
      title: 'Indicator: the letter d alone, on a window 720 px wide or less',
      reach: 'As dev-connected, with the window 700 px wide.',
      spec: ['SPEC §10.1'],
      viewport: narrow,
      ...BAR,
    });
  });
});
