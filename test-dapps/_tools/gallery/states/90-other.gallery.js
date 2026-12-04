// Elsewhere (SPEC §10.2, §10.6): what the dApps work shows outside its own
// surfaces. The sidebar's tab bar with the dApps tab in it; the Wallet tab's
// Swarm permissions screen for an added dApp; the shipped Swarm and Radicle
// screens a site without a record still gets; and Freedom Agent's approval to
// add a file to the shared folder. Each of these is upstream's screen: a
// state names (`own`) what of it is the dApps work's, and only that is read
// into strings.json and controls.json.

'use strict';

const { test, expect } = require('../fixtures');
const { agentFile, paneSections } = require('../world');
const { startModel } = require('../../guide/model');
const { configureOllamaAgent } = require('../../../../test-e2e/agent-provider-fixture');

// A wallet vault of the gallery's own, made for the run in its scratch profile.
const PASSWORD = 'gallery-vault-pw-1';

const other = (g, def) => g.capture({ surface: 'other', keep: [], ...def });

const tab = (window, name) => window.locator(`.sidebar-tab[data-tab="${name}"]`);

test.describe('with a wallet vault', () => {
  test.use({ seedVault: PASSWORD });

  test('the sidebar’s tabs; the Wallet tab’s Swarm screen for an added dApp', async ({ g }) => {
    test.setTimeout(180_000);
    const { window } = g;
    const unlocked = await window.evaluate((pw) => window.identity.unlock(pw), PASSWORD);
    expect(unlocked.success).toBe(true);
    await g.pane();
    await expect(window.locator('#dapps-open')).toBeVisible();
    const reach =
      'A profile with a wallet vault (made for the run), unlocked. Open the sidebar and click dApps.';

    const BAR = { root: '.sidebar-header', keep: ['.sidebar-header'], own: ['sidebar-tab-dapps'] };
    await other(g, {
      ...BAR,
      state: 'tabs-dapps',
      title: 'The sidebar’s tabs with dApps chosen: Wallet, Nodes, dApps, Settings',
      reach,
      spec: ['SPEC §10.2'],
      note: 'Every other run of the gallery is on a profile with no wallet vault (the dApps work then runs on a stand-in identity, src/main/dapps/identity-keys.js): there the bar holds Wallet and dApps alone, as other/tabs-no-vault and every state of pane/ show it.',
    });

    await tab(window, 'wallet').click();
    await expect(tab(window, 'wallet')).toHaveClass(/active/);
    await other(g, {
      ...BAR,
      state: 'tabs',
      title: 'The sidebar’s tabs with Wallet chosen: dApps is the third of four',
      reach: `${reach} Click Wallet.`,
      spec: ['SPEC §10.2'],
      variantOf: 'tabs-dapps',
    });

    // Small Press holds swarm:publish and swarm:feeds: the shipped store holds
    // their projection, so the Wallet tab shows its connection as for any site.
    await g.add('press');
    // The Wallet tab reads a site's Swarm connection when the sidebar opens
    // and when a page loads, not when a sheet adds a dApp: open it again.
    await g.closePane();
    await window.locator('#wallet-toggle-btn').click();
    await tab(window, 'wallet').click();
    const banner = window.locator('#swarm-connection-banner');
    await expect(banner).toBeVisible({ timeout: 15_000 });
    await expect(window.locator('#swarm-connection-site')).toHaveText(g.key('press'));
    await window.locator('#swarm-connection-manage').click();
    const screen = window.locator('#sidebar-swarm-permissions');
    await expect(screen).toBeVisible();
    await expect(window.locator('[data-test="swarm-perms-dapp-section"]')).toBeVisible();
    await other(g, {
      root: '#sidebar',
      keep: ['#sidebar-swarm-permissions'],
      own: ['swarm-perms-dapp-section'],
      state: 'swarm-permissions-added',
      title:
        'The Wallet tab’s Swarm Permissions for an added dApp: Managed in dApps and Open dApp details, in place of the switches, the identity and Disconnect',
      reach:
        'A profile with a wallet vault, unlocked. Add Small Press (files:own, swarm:publish, swarm:feeds) and keep its tab in front. On the sidebar’s Wallet tab click “Publishing via Swarm”.',
      spec: ['SPEC §10.6', 'providers/swarm.md §4'],
    });
    await window.locator('#swarm-perms-back').click();
    await expect(screen).toBeHidden();
  });
});

test('a site without a record: the shipped Swarm and Radicle screens; the bar with no vault', async ({
  g,
}) => {
  const { window } = g;
  await g.serve('kiln', 'no-manifest', { status: 404 });
  await g.open('kiln');
  await g.pane();
  const site =
    'Fixture: kiln.eth served with no freedom-manifest.json (a site with no record). Open ipfs://kiln.eth/.';

  await other(g, {
    root: '.sidebar-header',
    keep: ['.sidebar-header'],
    own: ['sidebar-tab-dapps'],
    state: 'tabs-no-vault',
    title: 'The sidebar’s tabs on a profile with no wallet vault: Wallet and dApps alone',
    reach: 'A new profile with no wallet vault. Open the sidebar and click dApps.',
    spec: ['SPEC §10.2', 'SPEC §10.7'],
    variantOf: 'tabs-dapps',
    note: 'Nodes and Settings need a wallet vault; the dApps pane does not. Wallet then shows upstream’s Get Started screen.',
  });

  await g.call('kiln', 'window.swarm.requestAccess()');
  const swarm = window.locator('#sidebar-swarm-connect');
  await expect(swarm).toBeVisible({ timeout: 10_000 });
  // Upstream's buttons ignore a click for a moment after the screen appears.
  await expect(window.locator('#swarm-connect-approve')).toBeEnabled({ timeout: 10_000 });
  await other(g, {
    root: '#sidebar',
    keep: ['#sidebar-swarm-connect'],
    own: [],
    state: 'swarm-connect',
    title: 'Swarm Access, upstream’s connect screen: what a site without a record still gets',
    reach: `${site} The page calls window.swarm.requestAccess().`,
    spec: ['SPEC §10.2', 'providers/swarm.md §4'],
    note: 'Nothing on this screen is the dApps work’s: its words and controls are upstream’s and are in neither catalogue. A dApp with a record never sees it (the consent sheet’s Swarm rows connect it).',
  });
  await window.locator('#swarm-connect-reject').click();
  await expect(swarm).toBeHidden();
  await expect.poll(() => g.result('kiln')).toMatchObject({ code: 4001 });

  await g.call('kiln', 'window.radicle.requestAccess()');
  const radicle = window.locator('#sidebar-radicle-consent');
  await expect(radicle).toBeVisible({ timeout: 10_000 });
  await expect(window.locator('#radicle-consent-reject')).toBeEnabled({ timeout: 10_000 });
  await other(g, {
    root: '#sidebar',
    keep: ['#sidebar-radicle-consent'],
    own: [],
    state: 'radicle-connect',
    title:
      'Connect Radicle node?, upstream’s consent screen: what a site without a record still gets',
    reach: `${site} The page calls window.radicle.requestAccess().`,
    spec: ['SPEC §10.2', 'providers/radicle.md §4'],
    note: 'Nothing on this screen is the dApps work’s: its words and controls are upstream’s and are in neither catalogue. A dApp with a record never sees it (the consent sheet’s Radicle rows connect it).',
  });
  await window.locator('#radicle-consent-reject').click();
  await expect(radicle).toBeHidden();
  await expect.poll(() => g.result('kiln')).toMatchObject({ code: 4001 });
});

test('Freedom Agent asks to add a file to the shared folder', async ({ g }) => {
  test.setTimeout(180_000);
  const { window } = g;
  // The guide's scripted model (an Ollama-shaped server on this computer):
  // to "add a file" it answers with the Agent's dapp_files_add tool call and
  // nothing else, so the card is the one a turn of the Agent raises.
  const model = await startModel({ url: () => '' });
  try {
    await g.pane();
    await paneSections(g, { summary: false, dapps: false, log: false, settings: true });
    await window.locator('#dapps-toggle-agent-read').check();
    await window.locator('#dapps-toggle-agent-add').check();
    await configureOllamaAgent(window, model.baseUrl);
    const card = window.locator('#agent-approval');
    const CARD = {
      // The box the card sits in is drawn around the composer.
      root: '#agent-composer-wrap',
      keep: ['#agent-composer-wrap'],
      own: ['agent-approval-action', 'agent-approval-origin', 'agent-approval-approve'],
      spec: ['SPEC §9.3', 'providers/files.md §8.10'],
      // The panel floats over the page at a height that is no whole number of pixels.
      fractional: true,
      // Outside the box's four rounded corners is the page it floats over
      // (0.5% of the picture), which the saved page does not hold.
      tolerance: 0.008,
    };
    const reach =
      'Both Agent switches on in the pane’s Settings. A model is connected: the guide’s script (test-dapps/_tools/guide/model.js), which answers “add a file” with the Agent’s dapp_files_add tool call for from-agent.txt (text/plain, 57 bytes). In Freedom Agent’s panel send “add a file”.';
    const askToAdd = async () => {
      await window.locator('#agent-prompt').fill('add a file');
      // Send is there once the turn before has ended.
      await expect(window.locator('#agent-run')).toBeEnabled({ timeout: 30_000 });
      await window.locator('#agent-run').click();
      await expect(card).toBeVisible({ timeout: 30_000 });
      await expect(window.locator('#agent-approval-approve')).toBeEnabled();
    };
    const decline = async () => {
      await window.locator('#agent-approval-decline').click();
      await expect(card).toBeHidden();
    };

    await askToAdd();
    await expect(window.locator('#agent-approval-action')).toHaveText(
      'Add “from-agent.txt” to the dApp shared folder?'
    );
    await other(g, {
      ...CARD,
      state: 'agent-add-file',
      title: 'Freedom Agent’s approval card: Add “from-agent.txt” to the dApp shared folder?',
      reach,
      note: 'The card, its heading, Stop task and Don’t allow are upstream’s. The dApps work’s are the question, the line under it and the label of the button that approves.',
    });
    await decline();

    // A file of that name by the Agent already in the shared folder (put there from the main process).
    await agentFile(g, { name: 'from-agent.txt', type: 'text/plain', bytes: 40 });
    await askToAdd();
    await expect(window.locator('#agent-approval-action')).toHaveText(
      'Replace “from-agent.txt” in the dApp shared folder?'
    );
    await other(g, {
      ...CARD,
      state: 'agent-replace-file',
      title: 'Freedom Agent’s approval card: Replace “from-agent.txt” in the dApp shared folder?',
      reach: `${reach} A file of that name by the Agent is already in the shared folder (added from the main process).`,
      variantOf: 'agent-add-file',
    });
    await decline();
  } finally {
    model.stop();
  }
});
