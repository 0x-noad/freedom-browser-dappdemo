// The sheets drawn over the pane (SPEC §6.5, §5.3, §5.6, §5.7, §8.4): Add
// dApp and Permissions update, the update notice, Update failed, Signing key
// changed and Remove dApp.

'use strict';

const { test, expect } = require('../fixtures');

const WHY = {
  'swarm:publish': { why: 'Publishes the week’s log for your neighbours.' },
  'radicle:node': { why: 'Keeps a copy of the station’s code.' },
  'files:read': { why: 'Opens scores other dApps have shared.' },
};

const text = (bytes) => `'x'.repeat(${bytes})`;
const row = (window, id) => window.locator(`[data-test="dapp-sheet-row"][data-id="${id}"]`);
const toggleOf = (window, id) => window.locator(`[data-test="dapp-sheet-toggle-${id}"]`);

test('Add dApp: the first consent sheet', async ({ g }) => {
  test.setTimeout(300_000);
  const { window } = g;
  await g.pane();

  // All nine permissions, signed.
  await g.open('notes');
  await g.request('notes');
  await g.prompt();
  const nine =
    'Field Notes (signed, its manifest declaring all nine permissions), not added, calls dapp.requestCapabilities for all nine.';
  await g.captureSheet({
    surface: 'sheet-consent',
    state: 'first-all-nine',
    title: 'Add dApp for a signed dApp asking for all nine permissions',
    reach: nine,
    spec: ['SPEC §6.5', 'SPEC §4.6', 'SPEC §10.10'],
    rows: [90, 91, 98, 103, 115, 117],
  });
  await row(window, 'safe:store').locator('.dapps-info').click();
  await row(window, 'files:own').locator('.dapps-info').click();
  await row(window, 'swarm:publish').locator('.dapps-info').click();
  await g.captureSheet({
    surface: 'sheet-consent',
    state: 'first-info-open',
    title:
      'Add dApp with the (i) of three rows open: one per kind of line (Safe, Files with code words, a per-call row)',
    reach: `${nine} Click the (i) of Store private data, Store files and Publish from your node.`,
    spec: ['SPEC §6.5', 'SPEC §6.1'],
    rows: [117],
    note: 'Every row’s (i) line is in strings.json (registry.json capabilities[].info).',
  });
  for (const id of ['safe:store', 'files:own', 'swarm:publish'])
    await row(window, id).locator('.dapps-info').click();
  await window
    .locator('[data-test="dapps-note-permissions-settings"] [data-test="dapps-note-dismiss"]')
    .click();
  await g.captureSheet({
    surface: 'sheet-consent',
    state: 'first-note-dismissed',
    title: 'Add dApp once its standing note is dismissed',
    reach: `${nine} Click the X of the note “You can update permissions at any time in this dApp’s settings.” The note is then gone from every sheet and notice of the profile; the gallery brings it back after this capture (Dismissed messages, Restore, asked through the pane’s bridge).`,
    spec: ['SPEC §6.5'],
    variantOf: 'first-all-nine',
  });
  await window.evaluate(() => window.dapps.restoreNotes());
  await expect(window.locator('[data-test="dapps-note-permissions-settings"]')).toBeVisible();
  for (const id of ['files:read', 'swarm:messaging', 'radicle:signing'])
    await toggleOf(window, id).uncheck({ force: true });
  await g.captureSheet({
    surface: 'sheet-consent',
    state: 'first-rows-off',
    title: 'Add dApp with three rows switched off before Add',
    reach: `${nine} Switch off Read files other dApps shared, Send and receive messages, and Read, write and comment as you.`,
    spec: ['SPEC §6.5'],
    rows: [91],
  });
  await g.reject();

  // One permission.
  await g.open('reader');
  await g.request('reader');
  await g.prompt();
  await g.captureSheet({
    surface: 'sheet-consent',
    state: 'first-one',
    title: 'Add dApp for a dApp asking for one permission',
    reach: 'Reading Room (signed, one permission in its manifest), not added, asks for it.',
    spec: ['SPEC §6.5'],
  });
  await g.reject();

  // Unsigned.
  await g.open('tides');
  await g.request('tides');
  await g.prompt();
  await g.captureSheet({
    surface: 'sheet-consent',
    state: 'first-unsigned',
    title: 'Add dApp for an unsigned dApp: the unsigned tag and the warning under the list',
    reach:
      'Tide Tables (its manifest has no signing key), not added, asks for its two permissions.',
    spec: ['SPEC §6.5', 'SPEC §4.6'],
    rows: [144],
  });
  await g.reject();

  // A manifest that names an icon the build does not have.
  await g.open('seeds');
  await g.request('seeds');
  await g.prompt();
  await g.captureSheet({
    surface: 'sheet-consent',
    state: 'first-monogram',
    title: 'Add dApp for a dApp whose icon cannot be read: its monogram in the header',
    reach:
      'Seed Swap (signed; its manifest names an icon the build does not serve), not added, asks for its three permissions.',
    spec: ['SPEC §6.5', 'SPEC §4.4'],
  });
  await g.reject();

  // A manifest that asks for a newer Freedom.
  await g.serve('atlas', 'base', { patch: { minSpecVersion: '9' } });
  await g.open('atlas');
  await g.request('atlas');
  await g.prompt();
  await g.captureSheet({
    surface: 'sheet-consent',
    state: 'first-needs-newer',
    title:
      'Add dApp for a manifest that asks for a newer Freedom: marked, not blocked; a long key cut short',
    reach:
      'Atlas of Small Places, its manifest saying minSpecVersion "9", not added, asks for its three permissions.',
    spec: ['SPEC §6.5', 'SPEC §4.2'],
    rows: [101, 129],
  });
  await g.reject();

  // A provider this host does not have.
  await g.serve('kiln', 'base', {
    patch: {
      capabilities: {
        ...g.cast.CAST.kiln.capabilities,
        waku: { relay: { why: 'Tells the other potters when the kiln is free.' } },
      },
    },
  });
  await g.open('kiln');
  await g.request('kiln', ['safe:store']);
  await g.prompt();
  const other =
    'Kiln (unsigned), its manifest also naming waku:relay, a provider this Freedom does not have; not added, asks for safe:store.';
  await g.captureSheet({
    surface: 'sheet-consent',
    state: 'first-other-provider',
    title:
      'Add dApp for a manifest naming a provider this Freedom does not have: an Other row, off and locked',
    reach: other,
    spec: ['SPEC §6.5', 'SPEC §4.3'],
    rows: [102],
  });
  await row(window, 'waku:relay').locator('.dapps-info').click();
  await g.captureSheet({
    surface: 'sheet-consent',
    state: 'first-other-provider-info',
    title: 'The Other row’s (i) open',
    reach: `${other} Click the (i) of the waku:relay row.`,
    spec: ['SPEC §6.5', 'SPEC §4.3'],
    rows: [102],
    variantOf: 'first-other-provider',
  });
  await g.reject();
});

test.describe('with the developer setting on', () => {
  test.use({ seedSettings: { dappsDeveloperRealm: true } });

  test('Add dApp for dev: dApps', async ({ g }) => {
    await g.pane();
    await g.open('loom');
    await g.request('loom');
    await g.prompt();
    await g.captureSheet({
      surface: 'sheet-consent',
      state: 'first-dev',
      title: 'Add dApp for a dev: dApp, signed: the DEV tag beside its name',
      reach:
        'The developer setting on. Loom, served from loom.localhost:8790 (signed), not added, asks for its one permission.',
      spec: ['SPEC §6.5', 'SPEC §3.6', 'SPEC §10.8'],
    });
    await g.reject();
    await g.open('sketch');
    await g.request('sketch');
    await g.prompt();
    await g.captureSheet({
      surface: 'sheet-consent',
      state: 'first-dev-unsigned',
      title: 'Add dApp for a dev: dApp, unsigned',
      reach:
        'The developer setting on. Sketchbook, served from sketch.localhost:8790 (unsigned), not added, asks for its four permissions.',
      spec: ['SPEC §6.5', 'SPEC §3.6', 'SPEC §10.8'],
    });
    await g.reject();
  });
});

test('Permissions update: a later consent sheet', async ({ g }) => {
  const { window } = g;
  await g.add('press', ['files:own']);
  await g.pane();
  await g.tick(30);
  await g.request('press');
  await g.prompt();
  const later =
    'Small Press, added with Store files alone, asks for all three of its manifest’s permissions.';
  await g.captureSheet({
    surface: 'sheet-consent',
    state: 'later-more',
    title: 'Permissions update: Existing permissions, then Requested permissions marked new',
    reach: later,
    spec: ['SPEC §6.5'],
    rows: [92, 116],
  });
  await toggleOf(window, 'files:own').uncheck({ force: true });
  await row(window, 'swarm:feeds').locator('.dapps-info').click();
  await g.captureSheet({
    surface: 'sheet-consent',
    state: 'later-existing-off',
    title: 'Permissions update with an existing row switched off (revoked on Add) and an (i) open',
    reach: `${later} Switch off Store files on this device; click the (i) of Create and update Feeds.`,
    spec: ['SPEC §6.5'],
    rows: [92, 116],
    variantOf: 'later-more',
  });
  await g.reject();

  // Asked from the pane: the banner's Add on a dApp that is not added.
  await g.open('weather');
  await expect(window.locator('#dapps-banner')).toHaveAttribute('data-state', 'not-connected');
  await window.locator('#dapps-banner-go').click();
  await g.prompt();
  await g.captureSheet({
    surface: 'sheet-consent',
    state: 'first-from-pane',
    title: 'Add dApp raised by the banner’s Add: every permission of the manifest',
    reach: 'Weather Log, not added, open in the tab; click the banner’s Add.',
    spec: ['SPEC §6.5', 'SPEC §10.1'],
  });
  await g.reject();
});

test('Update: the update notice', async ({ g }) => {
  test.setTimeout(300_000);
  const { window } = g;
  const banner = window.locator('#dapps-banner');
  const waiting = async (id) => {
    await g.open(id);
    await expect(banner).toHaveAttribute('data-state', 'update-waiting');
    await g.review();
  };

  // A version bump alone.
  await g.add('notes');
  await g.pane();
  await g.tick(120);
  await g.serve('notes', 'v1.5.0', { patch: { version: '1.5.0' } });
  await waiting('notes');
  const bump =
    'Field Notes 1.4.0, added with all nine permissions; its name now serves a build 1.5.0 with the same manifest otherwise. Open it; click the banner’s Review.';
  await g.captureSheet({
    surface: 'sheet-update',
    state: 'version-only',
    title: 'Update for a version bump alone: Action, Version, Signing (same key), Build',
    reach: bump,
    spec: ['SPEC §5.3'],
    rows: [123, 115],
  });
  await window.locator('[data-test="dapp-notice-facts"] .dapps-info').click();
  await g.captureSheet({
    surface: 'sheet-update',
    state: 'build-info-open',
    title: 'Update with the Build row’s (i) open: the previous build’s reference',
    reach: `${bump} Click the (i) of Build.`,
    spec: ['SPEC §5.3'],
    rows: [123],
    variantOf: 'version-only',
  });
  await g.back();

  // A release note, short and long.
  await g.serve('notes', 'v1.5.1', {
    patch: {
      version: '1.5.1',
      releaseNote: {
        text: 'Notebooks open twice as fast, and the export keeps your headings.',
        url: 'https://fieldnotes.example/releases/1.5.1',
      },
    },
  });
  await waiting('notes');
  await g.captureSheet({
    surface: 'sheet-update',
    state: 'release-note',
    title:
      'Update with a release note in its row of the facts, and the link “More from the author”',
    reach: 'As version-only, the new build (1.5.1) carrying a release note with a url.',
    spec: ['SPEC §5.3', 'SPEC §11 N12'],
    rows: [152, 163],
  });
  await g.back();
  const long = [
    'This release changes how notebooks are stored.',
    '',
    '1. Drafts move into the Safe.',
    '2. Exports become shared files.',
    '3. Published notebooks keep one address.',
    '4. The old importer is gone.',
    '5. Tags can be renamed.',
    '6. Search covers attachments.',
    '',
    'Thank you to everyone who tested it over the winter.',
  ].join('\n');
  await g.serve('notes', 'v1.6.0', {
    patch: {
      version: '1.6.0',
      releaseNote: { text: long, url: 'https://fieldnotes.example/releases/1.6.0' },
    },
  });
  await waiting('notes');
  const longReach =
    'As version-only, the new build (1.6.0) carrying a release note of ten lines, with a url.';
  await g.captureSheet({
    surface: 'sheet-update',
    state: 'release-note-long',
    title: 'Update with a long release note, shown whole, and its link',
    reach: longReach,
    spec: ['SPEC §5.3'],
    rows: [153, 163],
  });
  await g.back();
  // 500 characters can be little but line breaks: the note scrolls in its block.
  const lines = Array.from({ length: 40 }, (_, n) => `Change ${n + 1}.`).join('\n');
  await g.serve('notes', 'v1.7.0', { patch: { version: '1.7.0', releaseNote: { text: lines } } });
  await waiting('notes');
  await g.captureSheet({
    surface: 'sheet-update',
    state: 'release-note-lines',
    title:
      'Update with a release note of forty short lines: fourteen show, the rest scroll inside the note',
    reach:
      'As version-only, the new build (1.7.0) carrying a release note of forty lines and no url.',
    spec: ['SPEC §5.3'],
    rows: [153, 163],
    variantOf: 'release-note-long',
  });
  await g.back();
  // An address Freedom does not open (SPEC §4.2): the words alone, no link.
  await g.serve('notes', 'v1.7.1', {
    patch: {
      version: '1.7.1',
      releaseNote: { text: 'Open your settings to finish the update.', url: 'freedom://settings' },
    },
  });
  await waiting('notes');
  await expect(g.window.locator('[data-test="dapp-release-note-text"]')).toBeVisible();
  await expect(g.window.locator('[data-test="dapp-release-note-url"]')).toHaveCount(0);
  await g.captureSheet({
    surface: 'sheet-update',
    state: 'release-note-url-not-opened',
    title: 'Update with a release note whose address Freedom does not open: the words, and no link',
    reach:
      'As version-only, the new build (1.7.1) carrying a release note whose url is freedom://settings.',
    spec: ['SPEC §5.3', 'SPEC §4.2'],
    rows: [152],
    variantOf: 'release-note',
  });
  await g.back();

  // Permissions added.
  await g.add('weather');
  await g.tick(60);
  await g.serve('weather', 'v0.5.0', {
    patch: {
      version: '0.5.0',
      capabilities: {
        ...g.cast.CAST.weather.capabilities,
        swarm: { publish: WHY['swarm:publish'] },
        radicle: { node: WHY['radicle:node'] },
      },
    },
  });
  await waiting('weather');
  const added =
    'Weather Log 0.4.0, added with its two permissions; the new build (0.5.0) declares two more.';
  await g.captureSheet({
    surface: 'sheet-update',
    state: 'permissions-added',
    title: 'Update whose build asks for more: Requested permissions, each with its toggle on',
    reach: added,
    spec: ['SPEC §5.3'],
    rows: [91, 95],
  });
  await toggleOf(window, 'radicle:node').uncheck({ force: true });
  await g.captureSheet({
    surface: 'sheet-update',
    state: 'permissions-added-one-off',
    title: 'Update with one of the requested rows switched off before OK',
    reach: `${added} Switch off Seed and sync repositories on your node.`,
    spec: ['SPEC §5.3'],
    rows: [91],
    variantOf: 'permissions-added',
  });
  await g.back();

  // Permissions given up.
  await g.add('press');
  await g.tick(60);
  await g.serve('press', 'v2.2.0', {
    patch: { version: '2.2.0', capabilities: g.cast.caps('files:own', 'swarm:publish') },
  });
  await waiting('press');
  await g.captureSheet({
    surface: 'sheet-update',
    state: 'permissions-relinquished',
    title: 'Update whose build gives a permission up: Relinquished permissions, struck',
    reach:
      'Small Press 2.1.0, added with its three permissions; the new build (2.2.0) no longer declares swarm:feeds.',
    spec: ['SPEC §5.3'],
    rows: [95],
  });
  await g.back();

  // Asked for and given up, with a note.
  await g.add('chorus');
  await g.tick(60);
  await g.serve('chorus', 'v2.0.0', {
    patch: {
      version: '2.0.0',
      capabilities: {
        files: { ...g.cast.CAST.chorus.capabilities.files, read: WHY['files:read'] },
      },
      releaseNote: {
        text: 'Chorus no longer sends messages; it reads the scores you share instead.',
      },
    },
  });
  await waiting('chorus');
  await g.captureSheet({
    surface: 'sheet-update',
    state: 'added-and-relinquished',
    title: 'Update with everything at once: a release note, a requested row, a relinquished row',
    reach:
      'Chorus 1.1.0, added with its two permissions; the new build (2.0.0) declares files:read, drops swarm:messaging and carries a release note.',
    spec: ['SPEC §5.3'],
    rows: [95, 123],
  });
  await g.back();

  // A rotated key.
  await g.add('seeds');
  await g.tick(60);
  await g.serve('seeds', 'v1.1.0', { patch: { version: '1.1.0' }, key: 'second', from: 'first' });
  await waiting('seeds');
  await g.captureSheet({
    surface: 'sheet-update',
    state: 'key-rotated',
    title: 'Update signed by a new key the previous key endorsed: “New key, signed”',
    reach:
      'Seed Swap 1.0.3, added; the new build (1.1.0) is signed by a second key and carries the first key’s endorsement of it.',
    spec: ['SPEC §5.3', 'SPEC §4.6', 'SPEC §5.7'],
    rows: [123],
  });
  await g.back();

  // An unsigned dApp.
  await g.add('tides');
  await g.tick(60);
  await g.serve('tides', 'v0.9.3', { patch: { version: '0.9.3' } });
  await waiting('tides');
  await g.captureSheet({
    surface: 'sheet-update',
    state: 'unsigned',
    title: 'Update of an unsigned dApp: “Not signed”, the unsigned tag and the warning',
    reach: 'Tide Tables 0.9.2 (unsigned), added; the new build (0.9.3) is unsigned too.',
    spec: ['SPEC §5.3', 'SPEC §4.6'],
    rows: [123, 144],
  });
  await g.back();

  // A build that asks for a newer Freedom.
  await g.add('atlas');
  await g.tick(60);
  await g.serve('atlas', 'v6.0.0', { patch: { version: '6.0.0', minSpecVersion: '9' } });
  await g.open('atlas');
  await g.review();
  await g.captureSheet({
    surface: 'sheet-update',
    state: 'needs-newer',
    title: 'Update whose build asks for a newer Freedom: the warning under the facts',
    reach: 'Atlas of Small Places 5.0.0, added; the new build (6.0.0) says minSpecVersion "9".',
    spec: ['SPEC §5.3', 'SPEC §4.2'],
    rows: [101, 129],
  });
  await g.back();
});

test.describe('with the developer setting on', () => {
  test.use({ seedSettings: { dappsDeveloperRealm: true } });

  test('Update for a dev: dApp', async ({ g }) => {
    const { window } = g;
    await g.add('loom');
    await g.pane();
    await g.tick(60);
    await g.serve('loom', 'v0.4.0', { patch: { version: '0.4.0' } });
    await g.open('loom');
    await expect(window.locator('#dapps-banner')).toHaveAttribute('data-state', 'update-waiting');
    await g.review();
    await g.captureSheet({
      surface: 'sheet-update',
      state: 'dev',
      title:
        'Update of a dev: dApp: the DEV tag, and no Build row (a dApp served from localhost has no root reference)',
      reach:
        'The developer setting on. Loom 0.3.0 (dev:, signed), added; its server now answers a manifest 0.4.0. Reload it; click the banner’s Review.',
      spec: ['SPEC §5.3', 'SPEC §3.6'],
    });
    await g.back();
  });
});

test('Update failed: a build that cannot be read', async ({ g }) => {
  const { window } = g;
  const banner = window.locator('#dapps-banner');

  await g.add('weather');
  await g.pane();
  await g.tick(60);
  await g.serve('weather', 'no-manifest', { status: 404 });
  await g.open('weather');
  await expect(banner).toHaveAttribute('data-state', 'error-reading');
  await g.label();
  await g.captureSheet({
    surface: 'sheet-update-failed',
    state: 'missing',
    title: 'Update failed: the new build has no manifest',
    reach:
      'Weather Log 0.4.0, added; its name now serves a build with no freedom-manifest.json. Open it; click the dApp label in the address bar (the banner of this state has no action).',
    spec: ['SPEC §5.6'],
    rows: [104, 124, 159],
  });
  await g.back();

  await g.add('press');
  await g.tick(60);
  await g.serve('press', 'bad-manifest', {
    raw: {
      schema: 'freedom-manifest/2',
      name: '',
      description: 'Lay out a zine and publish it to Swarm.',
      icon: './icon.png',
      version: 'two point two',
      capabilities: {
        files: { own: {} },
        swarm: { publish: { why: 7 }, everything: { why: 'All of it.' } },
      },
      colour: 'red',
    },
  });
  await g.open('press');
  await expect(banner).toHaveAttribute('data-state', 'error-reading');
  await g.label();
  await g.captureSheet({
    surface: 'sheet-update-failed',
    state: 'invalid',
    title: 'Update failed: the new build’s manifest is invalid, with its validation errors',
    reach:
      'Small Press 2.1.0, added; its name now serves a manifest with an empty name, a version that is not one, a row without its why, a why that is not text, a capability Swarm does not have and an unknown field. Open it; click the dApp label in the address bar (the banner of this state has no action).',
    spec: ['SPEC §5.6', 'SPEC §4'],
    rows: [104, 124, 159, 160],
    note: 'Every validation error the host words is in strings.json (manifest-validator.js).',
  });
  await g.back();

  await g.add('reader');
  await g.tick(60);
  await g.serve('reader', 'not-json', {
    raw: '{ "schema": "freedom-manifest/2", "name": "Reading Room",',
  });
  await g.open('reader');
  await expect(banner).toHaveAttribute('data-state', 'error-reading');
  await g.label();
  await g.captureSheet({
    surface: 'sheet-update-failed',
    state: 'invalid-not-json',
    title: 'Update failed: the new build’s manifest is not JSON',
    reach:
      'Reading Room 3.2.1, added; its name now serves a manifest file cut off mid-way. Open it; click the dApp label in the address bar (the banner of this state has no action).',
    spec: ['SPEC §5.6'],
    rows: [104, 124, 159],
    variantOf: 'invalid',
  });
  await g.back();
});

test('Signing key changed', async ({ g }) => {
  test.setTimeout(300_000);
  const { window } = g;
  const banner = window.locator('#dapps-banner');
  const changed = async (id) => {
    await g.open(id);
    await expect(banner).toHaveAttribute('data-state', 'key-change');
    await g.review();
  };
  const NOTE = {
    text: 'We moved to a new signing key after a laptop was lost. Nothing else changed.',
  };

  // Signed by another key.
  await g.add('chorus');
  await g.pane();
  await g.tick(60);
  await g.serve('chorus', 'other-key', { patch: { version: '1.2.0' }, key: 'third' });
  await changed('chorus');
  const otherKey =
    'Chorus 1.1.0 (signed), added with its two permissions; its name now serves a build 1.2.0 signed by another key, with no endorsement from the first. Open it; click the banner’s Review.';
  await g.captureSheet({
    surface: 'sheet-key-change',
    state: 'other-key',
    title:
      'Signing key changed: signed by a key the previous one did not endorse; every permission revoked',
    reach: otherKey,
    spec: ['SPEC §5.7', 'SPEC §4.6'],
    rows: [105, 125],
  });
  await g.back();

  await g.add('press');
  await g.tick(60);
  await g.serve('press', 'other-key', {
    patch: { version: '2.2.0', releaseNote: { ...NOTE, url: 'https://smallpress.example/keys' } },
    key: 'third',
  });
  await changed('press');
  await g.captureSheet({
    surface: 'sheet-key-change',
    state: 'other-key-note',
    title: 'Signing key changed: the new build carries a release note, and the warning shows none',
    reach:
      'Small Press 2.1.0 (signed), added; the new build (2.2.0) is signed by another key and carries a release note with a url.',
    spec: ['SPEC §5.7', 'SPEC §5.3'],
    rows: [105, 125, 162],
    variantOf: 'other-key',
    note: 'The same holds for a build with no signing key: the warning never shows a release note.',
  });
  await g.back();

  // A signed dApp whose new build is not signed.
  await g.add('weather');
  await g.tick(60);
  await g.serve('weather', 'unsigned', { patch: { version: '0.5.0' }, key: null });
  await changed('weather');
  await g.captureSheet({
    surface: 'sheet-key-change',
    state: 'now-unsigned',
    title: 'Signing key changed: a signed dApp whose new build is not signed',
    reach: 'Weather Log 0.4.0 (signed), added; the new build (0.5.0) has no signing key.',
    spec: ['SPEC §5.7', 'SPEC §4.6'],
    rows: [105, 125],
  });
  await g.back();

  // An unsigned dApp whose new build is signed.
  await g.add('tides');
  await g.tick(60);
  await g.serve('tides', 'signed', { patch: { version: '1.0.0' }, key: 'first' });
  await changed('tides');
  await g.captureSheet({
    surface: 'sheet-key-change',
    state: 'now-signed',
    title: 'Signing key changed: an unsigned dApp whose new build is signed',
    reach: 'Tide Tables 0.9.2 (unsigned), added; the new build (1.0.0) is signed.',
    spec: ['SPEC §5.7', 'SPEC §4.6'],
    rows: [105, 125],
  });

  // Remove… from the warning: the Remove dApp sheet, asked in the pane.
  await window.locator('#dapp-sheet-reject').click();
  await expect(window.locator('#dapp-sheet-title')).toHaveText('Remove dApp');
  await g.prompt();
  await g.captureSheet({
    surface: 'sheet-remove',
    state: 'from-key-change',
    title: 'Remove dApp, raised by Remove… on the signing-key warning: nothing optional to choose',
    reach: 'As sheet-key-change/now-signed; click Remove….',
    spec: ['SPEC §8.4', 'SPEC §5.7'],
    rows: [111, 127],
  });
  await g.reject();

  // Re-add… on the first warning: the new build's Add dApp, then what a later removal lists.
  await changed('chorus');
  await g.approve();
  await expect(window.locator('#dapp-sheet-title')).toHaveText('Add dApp');
  await g.prompt();
  await g.captureSheet({
    surface: 'sheet-consent',
    state: 'readd',
    title: 'Add dApp for the new build, raised by Re-add… on the signing-key warning',
    reach: `${otherKey} Click Re-add….`,
    spec: ['SPEC §5.7', 'SPEC §6.5'],
  });
  await g.reject();
});

test('Remove dApp', async ({ g }) => {
  const { window } = g;
  const ask = async (id) => {
    await g.open(id);
    await window.evaluate((key) => {
      window.dapps.requestRemove(key);
    }, g.key(id));
    await expect(window.locator('#dapp-sheet-title')).toHaveText('Remove dApp');
    await g.prompt();
  };
  const how =
    'Remove dApp is asked for with the dApp’s own tab in front (the call its details page’s Remove dApp and the signing-key warning’s Remove… make).';

  await g.add('reader');
  await g.pane();
  await ask('reader');
  await g.captureSheet({
    surface: 'sheet-remove',
    state: 'nothing-optional',
    title: 'Remove dApp for a dApp with no data: the two rows that always go, ticked and locked',
    reach: `Reading Room, added, with nothing stored. ${how}`,
    spec: ['SPEC §8.4'],
    rows: [111, 127],
  });
  await g.reject();

  await g.add('notes');
  await g.done('notes', `window.dapp.safe.set({ key: 'draft', value: ${text(1800)} })`);
  await g.done('notes', `window.dapp.safe.set({ key: 'settings', value: { theme: 'paper' } })`);
  await g.done(
    'notes',
    `window.dapp.files.write({ name: 'journal.md', data: ${text(350 * 1024)}, type: 'text/markdown', visibility: 'private' })`
  );
  for (const [name, kb] of [
    ['march.md', 48],
    ['april.md', 12],
    ['index.json', 2],
  ])
    await g.done(
      'notes',
      `window.dapp.files.write({ name: '${name}', data: ${text(kb * 1024)}, type: 'text/plain', visibility: 'shared' })`
    );
  await g.main((req, key) => {
    const rp = req('src/main/radicle/radicle-permissions.js');
    rp.recordSeed(key, 'rad:z3gqcJUoA1n9HaHKufZs5FCSGazv5');
    rp.recordSeed(key, 'rad:z4V1sjrXqjvFdnCUbxPFqd5p4DtH5');
  }, g.key('notes'));
  await ask('notes');
  const full =
    'Field Notes, added, with two Safe values, one private file, three shared files and two repositories seeded for it (the seed records written from the main process).';
  await g.captureSheet({
    surface: 'sheet-remove',
    state: 'choices',
    title: 'Remove dApp with shared files and seeded repositories to choose, both unticked',
    reach: `${full} ${how}`,
    spec: ['SPEC §8.4', 'providers/radicle.md §8'],
    rows: [111, 127],
  });
  await window.locator('[data-test="dapp-remove-shared"]').check();
  await window.locator('[data-test="dapp-remove-seeds"]').check();
  await window.locator('[data-test="dapp-remove-table"] .dapps-info').click();
  await g.captureSheet({
    surface: 'sheet-remove',
    state: 'choices-ticked',
    title: 'Remove dApp with both choices ticked and the Action’s (i) open',
    reach: `${full} ${how} Tick the shared files and the seeded repositories; click the (i) of the Action.`,
    spec: ['SPEC §8.4'],
    rows: [127],
    variantOf: 'choices',
  });
  await g.reject();

  // The data of a build that was re-added after a key change.
  await g.tick(60);
  await g.serve('notes', 'other-key', { patch: { version: '1.5.0' }, key: 'third' });
  await g.open('notes');
  await expect(window.locator('#dapps-banner')).toHaveAttribute('data-state', 'key-change');
  await g.review();
  await window.locator('#dapp-sheet-approve').click();
  await expect(window.locator('#dapp-sheet-title')).toHaveText('Add dApp');
  await g.prompt();
  await g.approve();
  await ask('notes');
  await g.captureSheet({
    surface: 'sheet-remove',
    state: 'previous-build',
    title:
      'Remove dApp for a dApp re-added after a key change: the previous build’s data, ticked and locked',
    reach: `${full} Its name then serves a build 1.5.0 signed by another key; open it, click the banner’s Review, then Re-add… on Signing key changed and Add on the new build’s Add dApp. ${how}`,
    spec: ['SPEC §8.4', 'SPEC §5.7'],
    rows: [111, 127],
  });
  await g.reject();
});
