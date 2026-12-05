// What the states of the internal pages share: Field Notes with data under
// every provider, and the steps that put a profile into a state no dApp call
// reaches (a record written from the main process). A state's `reach` says
// which of these it used.

'use strict';

const { expect } = require('../../../test-e2e/fixtures');
const { standInNodes } = require('../../../test-e2e/dapps-helpers');

/** Text of exactly `bytes` bytes, as code for a dApp's page. */
const text = (bytes) => `'x'.repeat(${bytes})`;

// The first bytes a file of a type starts with: a write is refused when its bytes are not of its type.
const MAGIC = {
  'application/pdf': [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a],
  'image/png': [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
};
/** `bytes` bytes of a type, as code for a dApp's page. */
const bytesOf = (type, bytes) =>
  MAGIC[type]
    ? `(() => { const b = new Uint8Array(${bytes}); b.set(${JSON.stringify(MAGIC[type])}); return b; })()`
    : text(bytes);

/** The vault as the dApps work sees it (identity-keys `_setForTests`). */
const vault = (g, st, info) =>
  g.main((req, a) => req('src/main/dapps/identity-keys.js')._setForTests(a.st, a.info), {
    st,
    info,
  });

// References and ids that are the same on every run.
const REF = {
  zine: '4f1c9a7be2d05836c1a94f7d2b6e8035a1c7d9e4f20b63857ac1e9d4706b2f8c',
  map: '9d3e61f0a4b7c2581e6f9a03d7c4b1528e0f6a39c7d5b2148f6e0a93c5d7b1e2',
  notebook: 'c7a05e9d13f6b2847a0c5e9163d8f4b27e1a6c0953f8d2b74a6e1c0f95d3b872',
  topic: '0b6d2f8a4c1e7935d0a6f2c8b4e17a39d5c0f6a2e8b4d1c7039a5f6e2d8c4b10',
  owner: '0x5c1f0a9e37d2b648f1c05a9e7d3b62841f0ca953',
  account: '0x8a3f2c61d0e94b75a1c8f3d26e0b497c5a1d3e60',
  rad1: 'rad:z3gqcJUoA1n9HaHKufZs5FCSGazv5',
  rad2: 'rad:z4V1sjrXqjvFdnCUbxPFqd5p4DtH5',
  rad3: 'rad:z2u2CP3ZJzB7ZqE8jHrau19yjcfCQ',
  rad4: 'rad:z3W5xAVWJ9Gc4LbN16mE3tjWX92t2',
  // What the stood-in Swarm node has pinned beside Field Notes' publishes.
  poster: '2a7d91c4e06b3f58a1d7c92e4b60f3a5817d2c9e4f06b3a58d1c7e92b4f603a5',
  broadside: '63b0e8a1d5f2c7493e6a0b81d5f2c7a4936e0b8a1d52fc7493a6e0b81d5f27c4',
  swap: 'a90c4e7f12b6d3850a9c4e7f1b26d385a09c4e71fb26d3850a9c4e7f12b6d385',
  seeds: '5e1f7a3c9b0d24685e1f7a39cb0d24685e1f7a3c9b0d42685e1f7a3c9b0d2468',
  readme: 'd8243b6f0a9e1c75d8243b6f0a9e17c5d8243b60fa9e1c75d8243b6f0a9e1c75',
  bundle: '17c5a3e9f0b2d6841c75a3e9f0b2d68417c5a39ef0b2d68417c5a3e9f0b2d684',
  chunk: 'fb06d2948c1e7a35fb06d2948c1e73a5fb06d29481ce7a35fb06d2948c1e7a35',
};

/** The site that published to Swarm and was never added as a dApp. */
const SITE = 'https://seedswap.example';

/**
 * The user's two nodes, stood in for (test-e2e/dapps-helpers.js
 * `standInNodes`): no node is asked for anything. `held` is `{ swarm,
 * radicle }`, each null for a node that is not running.
 */
const nodes = (g, held) => standInNodes(g.app, held);

/**
 * What the two nodes hold in the pages' world, after `notesRecords` (whose
 * two publishes the Swarm node has pinned): a file the user published, one
 * Small Press published, a folder of files a site that was never added
 * published, one Freedom Agent published, and three pins put on the node
 * outside Freedom (one file, a folder of files, a lone chunk); the two
 * repositories Field Notes asked to seed (the node has a name for one), one
 * that site asked to seed (the test writes its seed record) and one the user
 * seeded by hand.
 */
const held = (g) => ({
  swarm: {
    pins: [
      { ref: REF.zine, name: 'zine.pdf', origin: g.key('notes') },
      { ref: REF.notebook, name: 'march.md', origin: g.key('notes') },
      {
        ref: REF.poster,
        name: 'allotment-poster.pdf',
        origin: 'freedom://publish',
        contentType: 'application/pdf',
        text: `%PDF-1.4\n${'x'.repeat(310 * 1024 - 9)}`,
      },
      { ref: REF.broadside, name: 'broadside.pdf', origin: g.key('press'), size: 84 * 1024 },
      { ref: REF.swap, name: 'seed-swap', type: 'directory', origin: SITE, size: 2400 * 1024 },
      { ref: REF.seeds, name: 'seed-list.md', origin: 'freedom://agent', size: 2100 },
      { ref: REF.readme, outside: true, files: ['readme.txt'], text: 'x'.repeat(640) },
      { ref: REF.bundle, outside: true, files: ['index.html', 'style.css'] },
      { ref: REF.chunk, outside: true },
    ],
  },
  radicle: {
    repos: [
      { rid: REF.rad1, name: 'field-notes' },
      { rid: REF.rad2 },
      { rid: REF.rad4, name: 'seed-catalogue' },
      { rid: REF.rad3, name: 'dotfiles' },
    ],
  },
});

/** Field Notes' Safe and files, written by the dApp itself. */
async function notesData(g) {
  await g.done('notes', `window.dapp.safe.set({ key: 'draft', value: ${text(1800)} })`);
  await g.tick(2);
  await g.done(
    'notes',
    `window.dapp.safe.set({ key: 'settings', value: { theme: 'paper', columns: 2 } })`
  );
  await g.tick(2);
  await g.done('notes', `window.dapp.safe.set({ key: 'cover', value: new Uint8Array(4096) })`);
  for (const [name, bytes, type, visibility] of [
    ['journal.md', 350 * 1024, 'text/markdown', 'private'],
    ['march.md', 48 * 1024, 'text/markdown', 'shared'],
    ['zine.pdf', 1200 * 1024, 'application/pdf', 'shared'],
    ['map.png', 96 * 1024, 'image/png', 'shared'],
  ]) {
    await g.tick(3);
    await g.done(
      'notes',
      `window.dapp.files.write({ name: '${name}', data: ${bytesOf(type, bytes)}, type: '${type}', visibility: '${visibility}' })`
    );
  }
  // A publication the dApp reports itself.
  await g.tick(3);
  await g.done(
    'notes',
    `window.dapp.files.setPublication({ name: 'map.png', provider: 'swarm', ref: '${REF.map}' })`
  );
}

/**
 * What only the node, the publish page or the wallet write, put down from the
 * main process: a publication Freedom verified, two finished publishes and
 * one that failed, a feed identity and a feed, two seeded repositories, and
 * a wallet connection (account 0 on Gnosis, the account's address stood in
 * for: the harness has no vault to derive one from).
 */
async function notesRecords(g, { wallet = true } = {}) {
  await g.main(
    (req, a) => {
      const { filesService } = req('src/main/dapps/files-service.js');
      const entry = filesService.load('web').authors[a.key]['zine.pdf'];
      filesService.publish('web', a.key, entry, 'swarm', a.ref.zine, true);
      const history = req('src/main/swarm/publish-history.js');
      history.addEntry({
        type: 'file',
        name: 'zine.pdf',
        status: 'completed',
        reference: a.ref.zine,
        origin: a.key,
        bytesSize: 1200 * 1024,
      });
      history.addEntry({
        type: 'data',
        name: 'march.md',
        status: 'completed',
        reference: a.ref.notebook,
        origin: a.key,
        bytesSize: 48 * 1024,
      });
      history.addEntry({
        type: 'data',
        name: 'draft.md',
        status: 'failed',
        origin: a.key,
        bytesSize: 900,
        errorMessage: 'no usable postage batch',
      });
      const feeds = req('src/main/swarm/feed-store.js');
      feeds.createAppScopedIdentity(a.key);
      feeds.setFeed(a.key, 'notebook', {
        topic: a.ref.topic,
        owner: a.ref.owner,
        manifestReference: a.ref.notebook,
      });
      feeds.updateFeedReference(a.key, 'notebook', a.ref.notebook);
      const rp = req('src/main/radicle/radicle-permissions.js');
      rp.recordSeed(a.key, a.ref.rad1);
      rp.recordSeed(a.key, a.ref.rad2);
      if (a.wallet) {
        req('src/main/wallet/dapp-permissions.js').grantPermission(a.key, 0, 100);
        const manager = req('src/main/identity-manager.js');
        manager.getDerivedWallets = async () => [
          { index: 0, name: 'Main Wallet', address: a.ref.account },
        ];
      }
    },
    { key: g.key('notes'), ref: REF, wallet }
  );
  await g.nudge(g.key('notes'));
}

/**
 * The system's file picker and clipboard, stood in for: Add answers with
 * `files` (paths) and a copy goes nowhere, so the computer's own clipboard is
 * left alone.
 */
const standIn = (g, files = []) =>
  g.main((req, paths) => {
    const { dialog, clipboard } = req('electron');
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: paths });
    clipboard.write = async () => {};
    clipboard.writeText = async () => {};
  }, files);

/** A file Freedom Agent adds in a conversation (its add switched on in the pane's settings). */
const agentFile = (g, { name, type, bytes, conversation = 'c-allotment' }) =>
  g.main(
    async (req, a) => {
      req('src/main/dapps/grants-store.js').setAgentAccess({
        read: { enabled: true },
        add: { enabled: true },
      });
      await req('src/main/dapps/agent-files.js').add(
        { name: a.name, type: a.type, data: Buffer.alloc(a.bytes, 'x') },
        a.conversation
      );
    },
    { name, type, bytes, conversation }
  );

/** Ticks or clears a box or a switch as a click does: its drawn part lies over the input. */
async function set(page, selector, on) {
  const input = page.locator(selector);
  if ((await input.isChecked()) !== on) await input.locator('xpath=..').click();
  await expect(page.locator(selector)).toBeChecked({ checked: on });
}

const PANE = {
  summary: '#dapps-summary',
  dapps: '#dapps-list-section',
  log: '#dapps-log-section',
  settings: '#dapps-settings',
  developer: '#dapps-developer',
};
/** Opens and collapses the pane's sections: `{ settings: true, … }`; one not named is left. */
async function paneSections(g, want) {
  for (const [name, on] of Object.entries(want)) {
    const header = g.window.locator(`${PANE[name]} .dapps-section-header`);
    if ((await header.getAttribute('aria-expanded')) !== String(on)) await header.click();
  }
}

/**
 * Three days of the log, one session a day (Freedom quit and opened again in
 * between). Field Notes and Weather Log are used; an update is approved; a
 * build loses its manifest; the Agent's switches are turned on, it works with
 * shared files in a conversation and holds a tab; the identity locks by
 * itself and is unlocked. Returns the steps of the last session's Freedom.
 */
async function threeDays(g) {
  const note = {
    text: 'Search is faster, and a notebook can be exported as one file.',
    url: 'https://fieldnotes.example/releases/1.5.0',
  };
  // Day one: two dApps added, the first used.
  await g.add('notes');
  await g.tick(20);
  await g.done(
    'notes',
    `window.dapp.files.write({ name: 'march.md', data: ${text(2048)}, type: 'text/markdown', visibility: 'shared' })`
  );
  await g.tick(4);
  await g.done('notes', `window.dapp.safe.set({ key: 'draft', value: ${text(1800)} })`);
  await g.tick(300);
  await g.add('weather');
  await g.tick(30);
  await g.done('weather', `window.dapp.safe.set({ key: 'station', value: ${text(640)} })`);
  await g.tick(1500);

  // Day two: an update waits and is approved; a build that lost its manifest.
  g = await g.relaunch({ seconds: 25 * 3600 });
  await g.serve('notes', 'v1.5', { patch: { version: '1.5.0', releaseNote: note } });
  await g.open('notes');
  await expect(g.window.locator('#dapp-indicator')).toHaveAttribute('data-state', 'update-waiting');
  await g.tick(40);
  await g.pane();
  await g.review();
  await g.tick(15);
  await g.approve();
  await expect(g.window.locator('#dapp-indicator')).toHaveAttribute('data-state', 'connected');
  await g.tick(120);
  await g.serve('weather', 'no-manifest', { status: 404 });
  await g.open('weather');
  await expect(g.window.locator('#dapp-indicator')).toHaveAttribute('data-state', 'error-reading');
  await g.tick(900);

  // Day three: the latest session.
  g = await g.relaunch({ seconds: 22 * 3600 });
  // The same build again: what a name serves is told to each launch.
  await g.serve('notes', 'v1.5', { patch: { version: '1.5.0', releaseNote: note } });
  await g.open('notes');
  await g.tick(20);
  await g.done(
    'notes',
    `window.dapp.files.write({ name: 'april.md', data: ${text(3100)}, type: 'text/markdown', visibility: 'shared' })`
  );
  await g.tick(4);
  for (let i = 0; i < 3; i++)
    await g.done('notes', `window.dapp.safe.set({ key: 'draft', value: ${text(1900 + i)} })`);
  await g.tick(10);
  await g.done('notes', `window.dapp.relinquish({ capabilities: ['swarm:messaging'] })`);
  await g.pane();
  await paneSections(g, { settings: true });
  await g.tick(15);
  await g.window.locator('#dapps-toggle-agent-read').check();
  await g.tick(2);
  await g.window.locator('#dapps-toggle-agent-add').check();
  await paneSections(g, { settings: false });
  await g.tick(30);
  await g.main(async (req) => {
    const agent = req('src/main/dapps/agent-files.js');
    agent.list({ types: ['text/*'] }, 'gallery-conversation');
    await agent.read({ author: 'fieldnotes.eth', name: 'march.md' }, 'gallery-conversation');
    await agent.add(
      { name: 'summary.txt', type: 'text/plain', data: Buffer.from('A summary of March.') },
      'gallery-conversation'
    );
  });
  await g.tick(30);
  await g.custody('notes', true);
  await g.call(
    'notes',
    `window.dapp.files.write({ name: 'may.md', data: ${text(900)}, type: 'text/markdown', visibility: 'private' })`
  );
  await g.prompt();
  await g.tick(6);
  await g.approve();
  await expect.poll(() => g.result('notes')).toHaveProperty('ok');
  await g.tick(20);
  await g.custody('notes', false);
  await g.tick(30);
  await g.window.locator('#dapps-banner-pause').click();
  await expect(g.window.locator('#dapps-banner')).toHaveAttribute('data-state', 'paused');
  await g.tick(8);
  await g.window.locator('#dapps-banner-pause').click();
  await expect(g.window.locator('#dapps-banner')).toHaveAttribute('data-state', 'connected');
  await g.tick(900);
  await vault(g, { exists: true, sealed: false, locked: true }, { reason: 'idle', idleMs: 900000 });
  await g.tick(45);
  await vault(g, { exists: true, sealed: false, locked: false });
  await g.nudge();
  await g.tick(60);
  return g;
}

const THREE_DAYS =
  'Three days, Freedom quit and opened again between them. Day one: Field Notes added and used (two writes), Weather Log added and used. Day two: Field Notes’ name serves 1.5.0 with a release note, the update is reviewed and approved; Weather Log’s name serves a build with no manifest. Day three: Field Notes used (a file written, a Safe value written three times, a permission given up); both Agent switches turned on in the pane’s Settings; Freedom Agent, in a conversation, lists shared text files, reads one and adds one (called from the main process); it holds Field Notes’ tab while a write is approved (its hold set from the main process); Pause and Resume in the pane; the identity locks after 15 idle minutes and is unlocked (the vault’s state set from the main process).';

const NOTES_FULL =
  'Field Notes, added with all nine permissions. It wrote three Safe values and four files (one private; of the three shared, one carries a publication it reported itself). Written from the main process, as the node, freedom://publish and the wallet would write them: a publication Freedom verified, two finished publishes and a failed one, a feed identity with one feed, two seeded repositories, and a wallet connection on Gnosis (the account’s address is stood in for: the harness has no vault to derive it from).';

module.exports = {
  text,
  bytesOf,
  vault,
  REF,
  notesData,
  notesRecords,
  SITE,
  nodes,
  held,
  standIn,
  agentFile,
  paneSections,
  set,
  threeDays,
  THREE_DAYS,
  NOTES_FULL,
};
