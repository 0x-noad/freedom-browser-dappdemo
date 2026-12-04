// freedom://dapps, the launcher (SPEC §10.3): empty, with a tile for a dApp
// in each standing (signed, unsigned, `dev:`, paused, waiting on an update, on
// a key change, blocked by a failed update), its search, and the screens it
// shows in place of the tiles.

'use strict';

const { test, expect } = require('../fixtures');
const { vault } = require('../world');

const SPEC = ['SPEC §10.3'];

/** The launcher, in a tab of its own, the pane closed. */
async function launcher(g) {
  await g.closePane();
  await g.newTab();
  const page = await g.internal('freedom://dapps');
  await expect(page.locator('main:not(.hidden)')).toHaveCount(1);
  return page;
}

const whole = (page, g, def) => g.capturePage(page, { surface: 'launcher', spec: SPEC, ...def });

test('no dApps; the screens in place of the tiles', async ({ g }) => {
  const page = await launcher(g);
  await expect(page.locator('#launcher-empty')).toBeVisible();
  await whole(page, g, {
    state: 'empty',
    title: 'No dApps yet: the count, the search, Log and Files, and the empty page',
    reach: 'A new profile with an identity, unlocked. Open freedom://dapps.',
  });

  await vault(g, { exists: true, sealed: true, locked: true });
  await g.nudge();
  await expect(page.locator('[data-test="dapps-page-unlock"]')).toBeVisible();
  await whole(page, g, {
    state: 'locked',
    title: 'Locked: before the first unlock of a session the page shows this and nothing else',
    reach:
      'The identity has not been unlocked this session (the vault’s state set from the main process). Open freedom://dapps.',
    spec: [...SPEC, 'SPEC §6.11', 'SPEC §10.7'],
    note: 'freedom://dapps/<key> and freedom://dapps/log show the same screen in that state: they are one page.',
  });

  await vault(g, { exists: false, sealed: true, locked: true });
  await g.nudge();
  await expect(page.locator('[data-test="dapps-page-identity"]')).toBeVisible();
  await whole(page, g, {
    state: 'identity-needed',
    title: 'Identity needed: while no identity exists the page shows this and nothing else',
    reach: 'No identity vault exists (set from the main process). Open freedom://dapps.',
    spec: [...SPEC, 'SPEC §10.7'],
  });
});

test.describe('with the developer setting on', () => {
  test.use({ seedSettings: { dappsDeveloperRealm: true } });

  test('a tile for a dApp in each standing; the search', async ({ g }) => {
    test.setTimeout(300_000);
    const { window } = g;
    const indicator = window.locator('#dapp-indicator');
    const state = (id) => expect(indicator).toHaveAttribute('data-state', id, { timeout: 15_000 });

    await g.add('notes');
    await g.add('tides');
    await g.add('seeds');
    await g.add('sketch');
    await g.add('loom');
    // Paused, from the pane.
    await g.add('reader');
    await g.pane();
    await window.locator('#dapps-banner-pause').click();
    await state('paused');
    // Waiting on an update, on a key change, blocked by a build with no manifest.
    await g.add('press');
    await g.tick(60);
    await g.serve('press', 'v2.2', { patch: { version: '2.2.0' } });
    await g.open('press');
    await state('update-waiting');
    await g.add('chorus');
    await g.tick(60);
    await g.serve('chorus', 'other-key', { patch: { version: '1.2.0' }, key: 'third' });
    await g.open('chorus');
    await state('key-change');
    await g.add('weather');
    await g.tick(60);
    await g.serve('weather', 'no-manifest', { status: 404 });
    await g.open('weather');
    await state('error-reading');
    // The tab ends on a dApp that is connected.
    await g.open('notes');
    await state('connected');

    const page = await launcher(g);
    await expect(page.locator('[data-test="dapp-tile"]')).toHaveCount(9);
    const world =
      'Developer mode on (Settings). Added: Field Notes (signed, open in the other tab), Tide Tables (unsigned), Seed Swap (its manifest names an icon the build does not have), Reading Room (then paused in the pane), Small Press (its name then serves 2.2.0: an update waits), Chorus (its name then serves a build signed by another key), Weather Log (its name then serves a build with no manifest), and two dev: dApps, Sketchbook (unsigned) and Loom. Open freedom://dapps.';
    await whole(page, g, {
      state: 'tiles',
      title:
        'A tile for each added dApp, by name, the dev: ones last: the state’s dot on the icon, the name, the key, the version and DEV',
      reach: world,
      spec: [...SPEC, 'SPEC §10.8'],
      rows: [140],
      note: 'A tile does not say whether its dApp is signed: the details page does. The dot’s state is the tile’s data-state.',
    });

    // The field takes what is typed once its tab has been clicked in.
    await page.locator('#launcher-search').click();
    await page.locator('#launcher-search').fill('press');
    await expect(page.locator('[data-test="dapp-tile"]')).toHaveCount(1);
    await whole(page, g, {
      state: 'search',
      title:
        'A search: the tiles whose name or key holds the letters typed; the count stays the number added',
      reach: `${world} Type “press” in Search dApps….`,
      variantOf: 'tiles',
    });
    await page.locator('#launcher-search').fill('harvest');
    await expect(page.locator('#launcher-empty')).toBeVisible();
    await whole(page, g, {
      state: 'search-none',
      title: 'A search with no result: “No dApp matches”',
      reach: `${world} Type “harvest” in Search dApps….`,
      variantOf: 'tiles',
    });
  });
});
