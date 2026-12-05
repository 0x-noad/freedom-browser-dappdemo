const path = require('path');
const fs = require('fs');
const os = require('os');

// Electron surface the core touches: stores under userData, a sender frame
// and a chrome window to draw prompts in.
const handlers = {};
const chromeSent = [];
jest.mock('electron', () => ({
  app: { getPath: jest.fn(), isPackaged: false },
  ipcMain: {
    handle: (channel, fn) => {
      handlers[channel] = fn;
    },
    on: (channel, fn) => {
      handlers[channel] = fn;
    },
  },
  webContents: { getAllWebContents: () => [], fromId: () => null },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: {},
  clipboard: { writeText: jest.fn(async () => {}), write: jest.fn(async () => {}) },
  ClipboardItem: class {
    constructor(entries) {
      this.entries = entries;
      this.types = Object.keys(entries);
    }
  },
  nativeImage: { createFromBuffer: () => ({ isEmpty: () => true }) },
}));
jest.mock('electron-log', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
  verbose: jest.fn(),
  transports: { file: {}, console: {} },
}));
const settingsListeners = [];
let mockSettings = { dappsDeveloperRealm: true, dappsShowIndicator: true };
jest.mock('../settings-store', () => ({
  loadSettings: () => mockSettings,
  onSettingsChanged: (fn) => {
    settingsListeners.push(fn);
    return () => {};
  },
}));
const mockUnseedCalls = [];
let mockUnseedFails = false;
jest.mock('../radicle/radicle-provider-ipc', () => ({
  executeRadicleMethod: async (method, params, origin, opts) => {
    mockUnseedCalls.push({ method, rid: params.rid, origin, opts, connected: mockRadicleConnected });
    if (mockUnseedFails) throw Object.assign(new Error('Radicle node is not running'), { code: 4900 });
    return { rid: params.rid, seeded: false };
  },
}));
let mockRadicleConnected = true;
// The seed records of a dapp (every dapp has the same two unless a test says otherwise).
let mockSeedsOf = () => ['rad:z1', 'rad:z2'];
// The keys with seed records in the Radicle store, in the file's order: dapps and never-added sites.
let mockSeedKeys = () => [];
// The user's Radicle node, asked to unseed a repository no dapp seeded.
const mockNodeUnseeds = [];
let mockNodeUnseedFails = false;
jest.mock('../radicle-manager', () => ({
  unseedRepository: async (rid) => {
    mockNodeUnseeds.push(rid);
    return { success: !mockNodeUnseedFails };
  },
}));
// What the user's nodes hold, as freedom://files asks (node-entries.js, whose
// own tests stand in for the nodes themselves).
let mockSwarm = { running: false, entries: [] };
let mockRadicle = { running: false, entries: [] };
const mockUnpins = [];
let mockUnpinFails = false;
let mockSwarmFiles = {};
// What main read a Swarm entry's file by: the reference and the path in its manifest.
const mockSwarmReads = [];
jest.mock('./node-entries', () => ({
  refOf: jest.requireActual('./node-entries').refOf,
  swarmEntries: async () => ({ ...mockSwarm, pinned: new Set(mockSwarm.entries.map((e) => e.ref)) }),
  radicleEntries: async () => mockRadicle,
  unpinSwarm: async (ref) => {
    mockUnpins.push(ref);
    return mockUnpinFails ? { ok: false, error: 'refused' } : { ok: true };
  },
  readSwarmFile: async (reference, { cap, path }) => {
    mockSwarmReads.push([reference, path]);
    const file = mockSwarmFiles[reference.slice(0, 64)];
    if (!file) return null;
    return file.bytes.length > cap ? { tooLarge: true } : file;
  },
}));
jest.mock('../radicle/radicle-permissions', () => ({
  listSeeds: (origin) => mockSeedsOf(origin),
  seedOwner: (rid) => mockSeedKeys().find((key) => mockSeedsOf(key).includes(rid)) || null,
  removeSeedRecord: jest.fn(),
}));
jest.mock('./shipped-providers', () => ({
  projectGrants: jest.fn(),
  revokeProjected: jest.fn(() => {
    mockRadicleConnected = false;
  }),
  projectAlwaysAllow: jest.fn(),
  walletConnection: () => null,
  disconnectWallet: jest.fn(),
  swarmDetails: () => ({ connected: false, feeds: [], publishHistory: [] }),
  radicleDetails: () => ({ connected: false, signing: false, seeds: [] }),
  providerStatuses: jest.fn(() => ({ swarm: { status: 'available' }, radicle: { status: 'available' } })),
}));

const { app } = require('electron');
const dappsStore = require('./dapps-store');
const grants = require('./grants-store');
const activity = require('./activity-log');
const identityKeys = require('./identity-keys');
const { filesService } = require('./files-service');
const { safeService } = require('./safe-service');
const shipped = require('./shipped-providers');
const uiStore = require('./ui-store');
const core = require('./core');

const MANIFEST_BYTES = (m) => Buffer.from(JSON.stringify(m));
const OPEN_IDENTITY = { exists: true, sealed: false, locked: false };
const manifestV1 = {
  schema: 'freedom-manifest/2',
  name: 'Fixture',
  description: 'A fixture.',
  icon: './icon.png',
  version: '1.0.0',
  capabilities: {
    safe: { store: { why: 'Keeps a secret.' } },
    files: {
      own: { why: 'Keeps data.' },
      read: { why: 'Reads.' },
    },
    swarm: { publish: { why: 'Publishes.' } },
  },
};

let agentHolds = false;
const holdListeners = [];
let agentEpoch = 1;
let tmpDir;
let fetchResponses;
let nextHostId = 1;
const fetchCalls = [];
function makeSession() {
  return {
    fetch: async (url, init) => {
      fetchCalls.push({ url, init });
      const r = fetchResponses[url] || { status: 404, body: Buffer.alloc(0) };
      const headers = Object.fromEntries(
        Object.entries(r.headers || {}).map(([k, v]) => [k.toLowerCase(), v])
      );
      return {
        ok: r.status >= 200 && r.status < 300,
        status: r.status,
        headers: {
          forEach: (fn) => Object.entries(headers).forEach(([k, v]) => fn(v, k)),
          get: (k) => headers[String(k).toLowerCase()] ?? null,
        },
        arrayBuffer: async () =>
          r.body.buffer.slice(r.body.byteOffset, r.body.byteOffset + r.body.byteLength),
      };
    },
  };
}
function makeGuest(url, { host } = {}) {
  const listeners = {};
  const hostWc = host || {
    id: nextHostId++,
    isDestroyed: () => false,
    send: (channel, payload) => chromeSent.push([channel, payload]),
  };
  const guest = {
    id: 42,
    getType: () => 'webview',
    isDestroyed: () => false,
    getURL: () => url,
    session: makeSession(),
    hostWebContents: hostWc,
    on: (ev, fn) => {
      (listeners[ev] = listeners[ev] || []).push(fn);
    },
    send: jest.fn(),
    emit: (ev, ...args) => (listeners[ev] || []).forEach((fn) => fn(...args)),
  };
  guest.mainFrame = { url };
  return guest;
}
function eventFor(guest) {
  return { sender: guest, senderFrame: guest.mainFrame };
}
/** Adds dev:core:8080 through one consent sheet, every requested row ticked. */
async function addCore(guest, capabilities) {
  const pending = request(guest, 'dapp_requestCapabilities', { capabilities });
  await new Promise((r) => setTimeout(r, 10));
  const [, prompt] = chromeSent[chromeSent.length - 1];
  await handlers['dapps:prompt-answer'](
    {},
    { token: prompt.token, answer: { outcome: 'add', rows: capabilities.map((c) => ({ id: c.id, ticked: true })) } }
  );
  const r = await pending;
  if (r.error) throw new Error(`addCore: ${JSON.stringify(r.error)}`);
  return r.result;
}

const request = (guest, method, params) =>
  handlers['dapp:request'](eventFor(guest), { method, params });
/** A dapp's activity log (§10.4) as one list, newest first. */
const logOf = (key) => activity.dappActivity(key).flatMap((v) => v.entries);
/** The current session's rows of one kind (§10.2), oldest first. */
const rowsOf = (kind) => (activity.currentSession()?.rows || []).filter((r) => r.kind === kind);
const changeEvents = () => rowsOf('change').map((r) => r.event);

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dapp-core-'));
  app.getPath.mockReturnValue(tmpDir);
  dappsStore._reset();
  grants._reset();
  activity._reset();
  identityKeys._reset();
  identityKeys._setForTests(OPEN_IDENTITY);
  uiStore._reset();
  filesService._reset();
  safeService._reset();
  agentHolds = false;
  core._internals.resetBudgets();
  core._internals.resetLog();
  core._internals.siteCache.clear();
  for (const token of [...core._internals.broker.pending.keys()]) {
    core._internals.broker.settle(token, null, new Error('test teardown'));
  }
  chromeSent.length = 0;
  jest.clearAllMocks();
  fetchResponses = {
    'http://core.localhost:8080/freedom-manifest.json': {
      status: 200,
      body: MANIFEST_BYTES(manifestV1),
    },
  };
  if (!handlers['dapp:request'])
    core.registerDappsIpc({
      isPrivateWebContents: (wc) => wc?.isPrivate === true,
      isAgentPage: () => agentHolds,
      onCustodyChanged: (fn) => {
        holdListeners.push(fn);
        return () => holdListeners.splice(holdListeners.indexOf(fn), 1);
      },
      custodyEpoch: () => agentEpoch,
    });
});
afterEach(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

describe('window.dapp core', () => {
  test('a non-dapp sender gets no injection and 4100 on requests', async () => {
    const guest = makeGuest('https://example.com/');
    const ev = eventFor(guest);
    handlers['dapp:inject-info'](ev);
    expect(ev.returnValue).toEqual({ inject: false });
    const r = await request(guest, 'dapp_getProviders');
    expect(r.error.code).toBe(4100);
  });

  test('a dev-realm top frame is injected; public methods work before any grant', async () => {
    const guest = makeGuest('http://core.localhost:8080/');
    const ev = eventFor(guest);
    handlers['dapp:inject-info'](ev);
    expect(ev.returnValue.inject).toBe(true);
    expect(ev.returnValue.web3).toBe(false);
    const p = (await request(guest, 'dapp_getProviders')).result;
    expect(p.specVersion).toBe('1');
    expect(p.host).toBe('freedom');
    expect(p.providers.map((x) => x.id)).toEqual(['safe', 'files', 'swarm', 'radicle']);
    // A site without a record learns the host build, not the user's state (§6.2).
    for (const prov of p.providers) {
      expect(prov).not.toHaveProperty('status');
      expect(prov).not.toHaveProperty('reason');
      expect(prov.methods.length).toBeGreaterThan(0);
    }
    expect(p.providers[0].limits).toEqual({
      bytes: 64 * 1024 ** 2,
      valueBytes: 8 * 1024 ** 2,
      keys: 1000,
    });
    // The limits are this build's fixed figures; the pool cap is the user's.
    expect(p.providers[1].limits).toEqual({ fileBytes: 512 * 1024 ** 2 });
    const m = (await request(guest, 'dapp_getManifest')).result;
    expect(m).toEqual({ version: '1.0.0', reference: '', signed: false, updatePending: false });
    expect((await request(guest, 'safe_getQuota')).result).toEqual({
      used: 0,
      limit: 64 * 1024 ** 2,
      free: 64 * 1024 ** 2,
      count: 0,
      countLimit: 1000,
      valueLimit: 8 * 1024 ** 2,
    });
    // The defaults do not follow the user's cap either.
    grants.setPoolCap(5);
    const quota = (await request(guest, 'files_getQuota')).result;
    expect(quota).toEqual({
      used: 0,
      limit: 1024 ** 3,
      free: 1024 ** 3,
      fileLimit: 512 * 1024 ** 2,
    });
    grants.setPoolCap(8 * 1024 ** 3);
    for (const [method, params] of [
      ['files_list', { author: 'self' }],
      ['files_list', { types: ['text/*'] }],
      ['files_setVisibility', { name: 'a', visibility: 'private' }],
      ['safe_get', { key: 'k' }],
      ['safe_unsubscribe', { subscriptionId: 'x' }],
    ])
      expect((await request(guest, method, params)).error).toMatchObject({
        code: 4100,
        data: { reason: 'unauthorized' },
      });
    expect((await request(guest, 'safe_nope')).error.code).toBe(4200);
    expect((await request(guest, 'files_nope')).error.code).toBe(4200);
    expect((await request(guest, 'nope_x')).error.code).toBe(4200);
    expect((await request(guest, 'dapp_fetch', { url: 'ipfs://x' })).error.code).toBe(4200);
  });

  test('consent: not_in_manifest without a sheet; the sheet is sent to the chrome; Add records the dapp', async () => {
    const guest = makeGuest('http://core.localhost:8080/');
    await request(guest, 'dapp_getManifest');
    expect(
      (
        await request(guest, 'dapp_requestCapabilities', {
          capabilities: [{ id: 'swarm:feeds' }],
        })
      ).error
    ).toMatchObject({
      code: 4100,
      data: { reason: 'not_in_manifest' },
    });
    expect(chromeSent).toHaveLength(0);
    // No capability takes a scope in this revision (§6.3): a scope is invalid_params.
    expect(
      (
        await request(guest, 'dapp_requestCapabilities', {
          capabilities: [{ id: 'files:read', scope: { types: ['text/*'] } }],
        })
      ).error
    ).toMatchObject({ code: -32602, data: { reason: 'invalid_params' } });

    const pending = request(guest, 'dapp_requestCapabilities', {
      capabilities: [{ id: 'files:own' }, { id: 'swarm:publish' }],
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(chromeSent).toHaveLength(1);
    const [channel, prompt] = chromeSent[0];
    expect(channel).toBe('dapps:prompt');
    expect(prompt.kind).toBe('consent');
    expect(prompt.model.key).toBe('dev:core:8080');
    expect(prompt.model.isFirst).toBe(true);
    expect(prompt.model.rows.map((r) => r.id)).toEqual(['files:own', 'swarm:publish']);
    expect(prompt.model.rows[1].alwaysAllowEligible).toBe(true);
    // A first sheet is one list, every toggle on.
    expect(prompt.model.rows.map((r) => [r.group, r.on, r.locked])).toEqual([
      ['requested', true, false],
      ['requested', true, false],
    ]);
    // A second sheet in the same window is busy.
    expect(
      (
        await request(guest, 'dapp_requestCapabilities', {
          capabilities: [{ id: 'files:own' }],
        })
      ).error
    ).toMatchObject({
      data: { reason: 'sheet_busy' },
    });
    await handlers['dapps:prompt-answer'](
      {},
      {
        token: prompt.token,
        answer: {
          outcome: 'add',
          rows: [
            { id: 'files:own', ticked: true },
            { id: 'swarm:publish', ticked: true, alwaysAllow: true },
          ],
        },
      }
    );
    const grant = (await pending).result;
    expect(grant.enabled).toBe(true);
    // Always-allow is not the sheet's to set (§6.2): an answer that carries
    // it grants the row without it.
    expect(grant.capabilities).toEqual([
      { id: 'files:own', tier: 'consent', alwaysAllow: false, enabled: true },
      { id: 'swarm:publish', tier: 'per-call', alwaysAllow: false, enabled: true },
    ]);
    expect(shipped.projectGrants).toHaveBeenCalledWith(
      'dev:core:8080',
      expect.arrayContaining([expect.objectContaining({ id: 'swarm:publish', alwaysAllow: false })])
    );
    expect(dappsStore.get('dev:core:8080').manifest.version).toBe('1.0.0');
    // Silent reconnect: the same request resolves without a sheet.
    chromeSent.length = 0;
    const again = (
      await request(guest, 'dapp_requestCapabilities', {
        capabilities: [{ id: 'files:own' }, { id: 'swarm:publish' }],
      })
    ).result;
    expect(again.capabilities).toHaveLength(2);
    expect(chromeSent).toHaveLength(0);
    // Files work now and are rate-limited per key.
    const w = (
      await request(guest, 'files_write', {
        name: 'a.txt',
        data: 'hi',
        type: 'text/plain',
      })
    ).result;
    expect(w.cid.startsWith('bafkrei')).toBe(true);
    // §6.12: the dapp's write is in its activity log; the Add is a change in the session log.
    expect(logOf('dev:core:8080')).toEqual([
      expect.objectContaining({
        provider: 'files',
        action: 'files_write',
        target: 'a.txt',
        size: 2,
        via: 'grant',
        outcome: 'ok',
        detail: { mark: 'shared', overwritten: false },
        dapp: { key: 'dev:core:8080', name: 'Fixture', version: '1.0.0' },
      }),
    ]);
    expect(rowsOf('change')[0]).toMatchObject({
      event: 'dapp-added',
      by: 'user',
      detail: { capabilities: ['files:own', 'swarm:publish'] },
    });
  });

  test('shipped requestAccess for an added dapp: the unified sheet with that provider\'s rows (providers/swarm.md §4)', async () => {
    const guest = makeGuest('http://core.localhost:8080/');
    const electron = require('electron');
    const prevFromId = electron.webContents.fromId;
    electron.webContents.fromId = (id) => (id === guest.id ? guest : null);
    const ask = (provider) =>
      handlers['dapps:request-provider-rows']({}, { tabWebContentsId: guest.id, provider });
    try {
      // A site without a record keeps the shipped connect prompt: nothing here.
      expect((await ask('swarm')).error).toMatchObject({
        code: 4100,
        data: { reason: 'unauthorized' },
      });
      expect((await ask('nope')).error).toMatchObject({ code: -32602 });
      // Add with the Files row only.
      await request(guest, 'dapp_getManifest');
      const pending = request(guest, 'dapp_requestCapabilities', {
        capabilities: [{ id: 'files:own' }],
      });
      await new Promise((r) => setTimeout(r, 10));
      await handlers['dapps:prompt-answer'](
        {},
        {
          token: chromeSent[0][1].token,
          answer: { outcome: 'add', rows: [{ id: 'files:own', ticked: true }] },
        }
      );
      expect((await pending).result.capabilities.map((c) => c.id)).toEqual(['files:own']);
      chromeSent.length = 0;
      // The manifest declares no Radicle row: refused without a sheet.
      expect((await ask('radicle')).error).toMatchObject({
        code: 4100,
        data: { reason: 'not_in_manifest' },
      });
      expect(chromeSent).toHaveLength(0);
      // Swarm: the sheet shows the manifest's Swarm rows; Add connects the key.
      const swarmIds = Object.keys(manifestV1.capabilities.swarm).map((k) => `swarm:${k}`);
      const asked = ask('swarm');
      await new Promise((r) => setTimeout(r, 10));
      expect(chromeSent).toHaveLength(1);
      const prompt = chromeSent[0][1];
      expect(prompt.kind).toBe('consent');
      expect(prompt.model.isFirst).toBe(false);
      // What it holds is listed apart from what it asks for.
      expect(prompt.model.rows.map((r) => [r.id, r.group])).toEqual([
        ['files:own', 'existing'],
        ...swarmIds.map((id) => [id, 'requested']),
      ]);
      await handlers['dapps:prompt-answer'](
        {},
        {
          token: prompt.token,
          answer: { outcome: 'add', rows: swarmIds.map((id) => ({ id, ticked: true })) },
        }
      );
      expect((await asked).result).toEqual({ held: swarmIds });
      expect(shipped.projectGrants).toHaveBeenLastCalledWith(
        'dev:core:8080',
        expect.arrayContaining(swarmIds.map((id) => expect.objectContaining({ id })))
      );
      expect(grants.getGrant('dev:core:8080').capabilities.map((c) => c.id)).toEqual([
        'files:own',
        ...swarmIds,
      ]);
    } finally {
      electron.webContents.fromId = prevFromId;
    }
  });

  test('decline is cached for the document and reset by navigation', async () => {
    const guest = makeGuest('http://core.localhost:8080/');
    await request(guest, 'dapp_getManifest');
    const pending = request(guest, 'dapp_requestCapabilities', {
      capabilities: [{ id: 'files:own' }],
    });
    await new Promise((r) => setTimeout(r, 10));
    await handlers['dapps:prompt-answer'](
      {},
      { token: chromeSent[0][1].token, answer: { outcome: 'deny' } }
    );
    expect((await pending).error).toMatchObject({ code: 4001, data: { reason: 'user_rejected' } });
    expect(
      (
        await request(guest, 'dapp_requestCapabilities', {
          capabilities: [{ id: 'files:own' }],
        })
      ).error.data.reason
    ).toBe('user_rejected');
    expect(
      (
        await request(guest, 'dapp_requestCapabilities', {
          capabilities: [{ id: 'files:own' }],
        })
      ).error.data.reason
    ).toBe('user_rejected');
    expect(
      (
        await request(guest, 'dapp_requestCapabilities', {
          capabilities: [{ id: 'files:own' }],
        })
      ).error.data.reason
    ).toBe('cooldown');
    guest.emit('did-navigate');
    chromeSent.length = 0;
    request(guest, 'dapp_requestCapabilities', { capabilities: [{ id: 'files:own' }] });
    await new Promise((r) => setTimeout(r, 10));
    expect(chromeSent).toHaveLength(1);
  });

  test('navigation withdraws a pending sheet with 4001 navigated', async () => {
    const guest = makeGuest('http://core.localhost:8080/');
    await request(guest, 'dapp_getManifest');
    const pending = request(guest, 'dapp_requestCapabilities', {
      capabilities: [{ id: 'files:own' }],
    });
    await new Promise((r) => setTimeout(r, 10));
    guest.emit('did-navigate');
    expect((await pending).error).toMatchObject({ code: 4001, data: { reason: 'navigated' } });
    expect(chromeSent.some(([c]) => c === 'dapps:prompt-withdrawn')).toBe(true);
  });

  test('update notice: a changed manifest blocks calls; approval grants only ticked rows and revokes removed ones', async () => {
    const guest = makeGuest('http://core.localhost:8080/');
    await request(guest, 'dapp_getManifest');
    const pending = request(guest, 'dapp_requestCapabilities', {
      capabilities: [{ id: 'files:own' }, { id: 'swarm:publish' }],
    });
    await new Promise((r) => setTimeout(r, 10));
    await handlers['dapps:prompt-answer'](
      {},
      {
        token: chromeSent[0][1].token,
        answer: {
          outcome: 'add',
          rows: [
            { id: 'files:own', ticked: true },
            { id: 'swarm:publish', ticked: true },
          ],
        },
      }
    );
    await pending;

    const v2 = {
      ...manifestV1,
      version: '2.0.0',
      capabilities: {
        safe: { store: { why: 'Keeps a secret.' } },
        files: { own: { why: 'Keeps data.' } },
        radicle: { node: { why: 'New.' } },
      },
    };
    fetchResponses['http://core.localhost:8080/freedom-manifest.json'] = {
      status: 200,
      body: MANIFEST_BYTES(v2),
    };
    const guest2 = makeGuest('http://core.localhost:8080/');
    await core._internals.checkSite(
      { key: 'dev:core:8080', scheme: 'dev', realm: 'dev', origin: 'http://core.localhost:8080/' },
      guest2.session,
      { force: true }
    );
    expect(dappsStore.get('dev:core:8080').pending.kind).toBe('update');
    expect((await request(guest2, 'files_list', { author: 'self' })).error).toMatchObject({
      code: 4100,
      data: { reason: 'update_pending' },
    });
    const m = (await request(guest2, 'dapp_getManifest')).result;
    expect(m).toMatchObject({
      version: '1.0.0',
      pending: 'update',
      updatePending: true,
      pendingVersion: '2.0.0',
    });

    const model = core.pendingModel('dev:core:8080');
    expect(model.addedRows.map((r) => r.id)).toEqual(['radicle:node']);
    // §5.3: what the new build asks for starts on, on the notice too.
    expect(model.addedRows.map((r) => [r.group, r.on, r.locked])).toEqual([['requested', true, false]]);
    expect(model.removed.map((r) => r.id).sort()).toEqual(['files:read', 'swarm:publish']);
    expect(core.resolvePending('dev:core:8080', 'decline')).toEqual({ ok: true, declined: true });
    expect(dappsStore.get('dev:core:8080').pending.kind).toBe('update');
    expect(
      core.resolvePending('dev:core:8080', 'approve', [{ id: 'radicle:node', ticked: false }])
        .applied
    ).toBe(true);
    const g = grants.getGrant('dev:core:8080');
    expect(g.capabilities.map((c) => c.id)).toEqual(['files:own']);
    expect(shipped.revokeProjected).toHaveBeenCalledWith(
      'dev:core:8080',
      ['swarm:publish'],
      expect.anything()
    );
    expect(dappsStore.get('dev:core:8080').manifest.version).toBe('2.0.0');
    expect((await request(guest2, 'files_list', { author: 'self' })).result.items).toEqual([]);
  });

  test('a build with no manifest raises `missing`, withdraws always-allow and blocks with no_manifest', async () => {
    const guest = makeGuest('http://core.localhost:8080/');
    await request(guest, 'dapp_getManifest');
    const pending = request(guest, 'dapp_requestCapabilities', {
      capabilities: [{ id: 'swarm:publish' }],
    });
    await new Promise((r) => setTimeout(r, 10));
    await handlers['dapps:prompt-answer'](
      {},
      {
        token: chromeSent[0][1].token,
        answer: {
          outcome: 'add',
          rows: [{ id: 'swarm:publish', ticked: true, alwaysAllow: true }],
        },
      }
    );
    await pending;
    grants.setAlwaysAllow('dev:core:8080', 'swarm:publish', true);
    expect(grants.getGrant('dev:core:8080').capabilities[0].alwaysAllow).toBe(true);
    delete fetchResponses['http://core.localhost:8080/freedom-manifest.json'];
    await core._internals.checkSite(
      { key: 'dev:core:8080', scheme: 'dev', realm: 'dev', origin: 'http://core.localhost:8080/' },
      makeSession(),
      { force: true }
    );
    expect(dappsStore.get('dev:core:8080').pending.kind).toBe('missing');
    expect(grants.getGrant('dev:core:8080').capabilities[0].alwaysAllow).toBe(false);
    expect((await request(guest, 'files_list', { author: 'self' })).error.data.reason).toBe(
      'no_manifest'
    );
    expect(core.shippedCallRefusal('dev:core:8080', 'swarm')).toBeNull();
  });

  test('pause and shipped-call refusals follow the dapp key through the shipped key', async () => {
    const guest = makeGuest('http://core.localhost:8080/');
    await request(guest, 'dapp_getManifest');
    const pending = request(guest, 'dapp_requestCapabilities', {
      capabilities: [{ id: 'swarm:publish' }],
    });
    await new Promise((r) => setTimeout(r, 10));
    await handlers['dapps:prompt-answer'](
      {},
      {
        token: chromeSent[0][1].token,
        answer: { outcome: 'add', rows: [{ id: 'swarm:publish', ticked: true }] },
      }
    );
    await pending;
    // §3.6: the shipped stores key dev dapps by the dapp key itself.
    expect(core.isUnifiedDapp('dev:core:8080')).toBe(true);
    expect(core.isUnifiedDapp('http://core.localhost:8080')).toBe(false);
    expect(core.shippedCallRefusal('dev:core:8080', 'swarm')).toBeNull();
    await handlers['dapps:set-enabled']({}, { key: 'dev:core:8080', enabled: false });
    expect(core.shippedCallRefusal('dev:core:8080', 'swarm')).toMatchObject({
      code: 4100,
      data: { reason: 'disabled' },
    });
    expect(shipped.disconnectWallet).toHaveBeenCalledWith('dev:core:8080');
    expect(changeEvents()).toEqual(['dapp-added', 'dapp-paused']);
    core.recordShippedActivity('dev:core:8080', 'swarm', 'swarm_publishData', {
      target: 'x',
      size: 3,
      via: 'always-allow',
    });
    core.recordShippedActivity('dev:core:8080', 'swarm', 'swarm_publishData', {
      ...core.shippedFailure({ code: 4900, data: { reason: 'node-stopped' } }),
      via: 'prompt',
    });
    expect(core.shippedFailure({ code: 4100, data: { reason: 'not_connected' } })).toBeNull();
    expect(core.shippedFailure({ code: -32602 })).toBeNull();
    // providers/radicle.md §9.4: the one reason a table names as failed despite its code.
    const announce = { code: -32602, data: { reason: 'announce_failed' } };
    expect(core.shippedFailure(announce)).toBeNull();
    expect(core.shippedFailure(announce, ['announce_failed'])).toEqual({
      outcome: 'failed',
      code: -32602,
      reason: 'announce_failed',
    });
    expect(logOf('dev:core:8080').reverse()).toEqual([
      expect.objectContaining({
        provider: 'swarm',
        action: 'swarm_publishData',
        target: 'x',
        size: 3,
        via: 'always-allow',
        outcome: 'ok',
      }),
      expect.objectContaining({ outcome: 'failed', code: 4900, reason: 'node-stopped' }),
    ]);
    // A site without a record leaves no entry anywhere.
    core.recordShippedActivity('https://example.com', 'swarm', 'swarm_publishData', { target: 'y' });
    expect(JSON.stringify(activity.currentSession())).not.toContain('example.com');
  });

  test('main refuses a shipped tier the added dapp does not hold, and knows which writes must prompt', async () => {
    const guest = makeGuest('http://core.localhost:8080/');
    await request(guest, 'dapp_getManifest');
    const pending = request(guest, 'dapp_requestCapabilities', {
      capabilities: [{ id: 'swarm:publish' }],
    });
    await new Promise((r) => setTimeout(r, 10));
    await handlers['dapps:prompt-answer'](
      {},
      {
        token: chromeSent[0][1].token,
        answer: { outcome: 'add', rows: [{ id: 'swarm:publish', ticked: true }] },
      }
    );
    await pending;
    // A site that is not added is governed by the shipped stores alone.
    expect(core.shippedCallRefusal('bzz://other', 'swarm', 'messaging')).toBeNull();
    // The held tier passes; an unheld one is refused with the spec's reason.
    expect(core.shippedCallRefusal('dev:core:8080', 'swarm', 'publish')).toBeNull();
    expect(core.shippedCallRefusal('dev:core:8080', 'swarm', 'messaging')).toMatchObject({
      code: 4100,
      data: { reason: 'messaging_not_granted' },
    });
    expect(core.shippedCallRefusal('dev:core:8080', 'swarm', 'feeds')).toMatchObject({
      code: 4100,
      data: { reason: 'feed_not_granted' },
    });
    expect(core.shippedCallRefusal('dev:core:8080', 'swarm', 'signing')).toMatchObject({
      code: 4100,
      data: { reason: 'feed_not_granted' },
    });
    // A per-call row without always-allow must have been prompted for.
    expect(core.shippedPromptRequired('dev:core:8080', 'radicle', 'signing')).toBe(false);
    grants.setCapabilities('dev:core:8080', [{ id: 'radicle:signing', alwaysAllow: false }]);
    expect(core.shippedPromptRequired('dev:core:8080', 'radicle', 'signing')).toBe(true);
    grants.setAlwaysAllow('dev:core:8080', 'radicle:signing', true);
    expect(core.shippedPromptRequired('dev:core:8080', 'radicle', 'signing')).toBe(false);
    expect(core.shippedPromptRequired('bzz://other', 'radicle', 'signing')).toBe(false);
  });

  test('removal unlinks data, grants and record; the entries stay in the session log (§8.4)', async () => {
    const guest = makeGuest('http://core.localhost:8080/');
    await request(guest, 'dapp_getManifest');
    const pending = request(guest, 'dapp_requestCapabilities', {
      capabilities: [{ id: 'files:own' }],
    });
    await new Promise((r) => setTimeout(r, 10));
    await handlers['dapps:prompt-answer'](
      {},
      {
        token: chromeSent[0][1].token,
        answer: { outcome: 'add', rows: [{ id: 'files:own', ticked: true }] },
      }
    );
    await pending;
    await request(guest, 'files_write', {
      name: 'a.txt',
      visibility: 'private',
      data: 'hi',
      type: 'text/plain',
    });
    const r = core.removeDapp('dev:core:8080');
    expect(r.files).toEqual({ private: 1, shared: 0, held: 0 });
    expect(dappsStore.get('dev:core:8080')).toBeNull();
    expect(grants.getGrant('dev:core:8080').capabilities).toEqual([]);
    expect(filesService.userList('dev')).toEqual([]);
    // Under the name and key recorded at the time.
    expect(rowsOf('visit')[0]).toMatchObject({
      dapp: { key: 'dev:core:8080', name: 'Fixture' },
      entries: [expect.objectContaining({ action: 'files_write', target: 'a.txt' })],
    });
    expect(rowsOf('visit')[0].end).toEqual(expect.any(Number));
    expect(rowsOf('change').at(-1)).toMatchObject({
      event: 'dapp-removed',
      dapp: { key: 'dev:core:8080', name: 'Fixture', version: '1.0.0' },
      detail: { shared: 'kept' },
    });
  });

  async function addWithRows(guest, rows) {
    await request(guest, 'dapp_getManifest');
    const pending = request(guest, 'dapp_requestCapabilities', {
      capabilities: rows.map((id) => ({ id })),
    });
    await new Promise((r) => setTimeout(r, 10));
    const token = chromeSent.at(-1)[1].token;
    await handlers['dapps:prompt-answer'](
      { sender: guest.hostWebContents },
      { token, answer: { outcome: 'add', rows: rows.map((id) => ({ id, ticked: true })) } }
    );
    return (await pending).result;
  }

  test('removal with "stop seeding" unseeds every repository before the Radicle connection goes', async () => {
    const guest = makeGuest('http://core.localhost:8080/');
    await addWithRows(guest, ['files:own']);
    mockUnseedCalls.length = 0;
    mockRadicleConnected = true;
    const r = await handlers['dapps:remove']({}, { key: 'dev:core:8080', unseed: true });
    expect(r.unseeded).toBe(2);
    expect(mockUnseedCalls.map((c) => [c.rid, c.connected, c.opts.userDriven])).toEqual([
      ['rad:z1', true, true],
      ['rad:z2', true, true],
    ]);
    expect(dappsStore.get('dev:core:8080')).toBeNull();
  });

  test('a paused row refuses its own shipped tier; publish and node are rows too', async () => {
    const guest = makeGuest('http://core.localhost:8080/');
    await addWithRows(guest, ['swarm:publish']);
    grants.setCapabilities('dev:core:8080', [{ id: 'swarm:feeds', alwaysAllow: true }]);
    expect(core.shippedCallRefusal('dev:core:8080', 'swarm', 'feeds')).toBeNull();
    await handlers['dapps:set-capability-enabled']({}, { key: 'dev:core:8080', id: 'swarm:feeds', enabled: false });
    expect(core.shippedCallRefusal('dev:core:8080', 'swarm', 'feeds')).toMatchObject({
      code: 4100,
      data: { reason: 'disabled' },
    });
    // The other row and the connection itself are untouched.
    expect(core.shippedCallRefusal('dev:core:8080', 'swarm', 'publish')).toBeNull();
    expect(core.shippedCallRefusal('dev:core:8080', 'swarm')).toBeNull();
    // Every row paused: the connection-level calls are refused too.
    await handlers['dapps:set-capability-enabled']({}, { key: 'dev:core:8080', id: 'swarm:publish', enabled: false });
    expect(core.shippedCallRefusal('dev:core:8080', 'swarm')).toMatchObject({ data: { reason: 'disabled' } });
    // Rows this specification names without a shipped reason refuse as `unauthorized`.
    expect(core.shippedCallRefusal('dev:core:8080', 'radicle', 'node')).toMatchObject({
      code: 4100,
      data: { reason: 'unauthorized' },
    });
    grants.setCapabilities('dev:core:8080', [{ id: 'radicle:signing', alwaysAllow: false }]);
    expect(core.shippedCallRefusal('dev:core:8080', 'swarm', 'publish')).toMatchObject({ data: { reason: 'disabled' } });
    expect(core.shippedCallRefusal('dev:core:8080', 'radicle', 'signing')).toBeNull();
    expect(core.shippedCallRefusal('dev:core:8080', 'radicle', 'node')).toMatchObject({ data: { reason: 'unauthorized' } });
  });

  test('a later sheet: an unticked held row is revoked; a malformed scope is invalid_params', async () => {
    const guest = makeGuest('http://core.localhost:8080/');
    await addWithRows(guest, ['files:own', 'swarm:publish']);
    expect(
      (
        await request(guest, 'dapp_requestCapabilities', {
          capabilities: [{ id: 'files:own', scope: { types: 'x' } }],
        })
      ).error
    ).toMatchObject({ code: -32602, data: { reason: 'invalid_params' } });
    expect(
      (
        await request(guest, 'dapp_requestCapabilities', {
          capabilities: [{ id: 'files:own', scope: { other: [] } }],
        })
      ).error
    ).toMatchObject({ code: -32602 });
    const pending = request(guest, 'dapp_requestCapabilities', {
      capabilities: [{ id: 'files:own' }, { id: 'swarm:publish' }, { id: 'files:read' }],
    });
    await new Promise((r) => setTimeout(r, 10));
    const prompt = chromeSent.at(-1)[1];
    expect(prompt.model.isFirst).toBe(false);
    expect(prompt.model.rows.map((r) => r.held)).toEqual([true, true, false]);
    // §6.5: held rows under Existing permissions without the manifest's
    // `why`, the new row under Requested permissions with it, marked new;
    // every toggle starts on.
    expect(prompt.model.rows.map((r) => [r.id, r.group, r.on, Boolean(r.isNew), r.why])).toEqual([
      ['files:own', 'existing', true, false, ''],
      ['swarm:publish', 'existing', true, false, ''],
      ['files:read', 'requested', true, true, 'Reads.'],
    ]);
    await handlers['dapps:prompt-answer'](
      { sender: guest.hostWebContents },
      {
        token: prompt.token,
        answer: {
          outcome: 'add',
          rows: [
            { id: 'files:own', ticked: true },
            { id: 'swarm:publish', ticked: false },
            { id: 'files:read', ticked: true },
          ],
        },
      }
    );
    const grant = (await pending).result;
    expect(grant.capabilities.map((c) => c.id).sort()).toEqual(['files:own', 'files:read']);
    expect(shipped.revokeProjected).toHaveBeenCalledWith('dev:core:8080', ['swarm:publish'], {
      remainingIds: ['files:own'],
    });
  });

  test('an answer from a window that did not draw the sheet is ignored', async () => {
    const guest = makeGuest('http://core.localhost:8080/');
    await request(guest, 'dapp_getManifest');
    const pending = request(guest, 'dapp_requestCapabilities', { capabilities: [{ id: 'files:own' }] });
    await new Promise((r) => setTimeout(r, 10));
    const token = chromeSent.at(-1)[1].token;
    expect(
      await handlers['dapps:prompt-answer'](
        { sender: { id: 999 } },
        { token, answer: { outcome: 'add', rows: [{ id: 'files:own', ticked: true }] } }
      )
    ).toBe(false);
    expect(grants.isAdded('dev:core:8080')).toBe(false);
    core._internals.broker.cancelForGuest(guest.id, 'navigated');
    await expect(pending).resolves.toMatchObject({ error: { data: { reason: 'navigated' } } });
  });

  test('a never-added site without a manifest is no_manifest; with one it is unauthorized', async () => {
    const guest = makeGuest('http://none.localhost:8080/');
    await request(guest, 'dapp_getProviders');
    expect((await request(guest, 'files_list', { author: 'self' })).error).toMatchObject({
      code: 4100,
      data: { reason: 'no_manifest' },
    });
    const withManifest = makeGuest('http://core.localhost:8080/');
    await request(withManifest, 'dapp_getManifest');
    expect((await request(withManifest, 'files_list', { author: 'self' })).error).toMatchObject({
      data: { reason: 'unauthorized' },
    });
  });

  test('acknowledging a missing manifest keeps the recorded reference and manifest (§5.6)', async () => {
    const guest = makeGuest('http://core.localhost:8080/');
    await addWithRows(guest, ['files:own']);
    dappsStore.upsert('dev:core:8080', { reference: 'ipfs:bafyrecorded' });
    delete fetchResponses['http://core.localhost:8080/freedom-manifest.json'];
    await core._internals.checkSite(
      { key: 'dev:core:8080', scheme: 'dev', realm: 'dev', origin: 'http://core.localhost:8080/' },
      makeSession(),
      { force: true }
    );
    expect(dappsStore.get('dev:core:8080').pending.kind).toBe('missing');
    // §7.4: the record is still returned, and `pending` says why calls are blocked.
    expect((await request(guest, 'dapp_getManifest')).result).toMatchObject({
      version: '1.0.0',
      reference: 'ipfs:bafyrecorded',
      pending: 'missing',
      updatePending: false,
    });
    expect(core.resolvePending('dev:core:8080', 'approve')).toEqual({ ok: true, acknowledged: true });
    const rec = dappsStore.get('dev:core:8080');
    expect(rec.reference).toBe('ipfs:bafyrecorded');
    expect(rec.manifest.version).toBe('1.0.0');
    expect(rec.pending.acknowledged).toBe(true);
  });

  test('a scope on a Files row makes the build invalid (§6.3)', async () => {
    const guest = makeGuest('http://core.localhost:8080/');
    await addWithRows(guest, ['files:read']);
    expect(grants.getGrant('dev:core:8080').capabilities[0].scope).toBeFalsy();
    const scoped = JSON.parse(JSON.stringify(manifestV1));
    scoped.version = '1.1.0';
    scoped.capabilities.files.read.scope = { types: ['image/*'] };
    fetchResponses['http://core.localhost:8080/freedom-manifest.json'] = {
      status: 200,
      body: MANIFEST_BYTES(scoped),
    };
    await core._internals.checkSite(
      { key: 'dev:core:8080', scheme: 'dev', realm: 'dev', origin: 'http://core.localhost:8080/' },
      makeSession(),
      { force: true }
    );
    expect(dappsStore.get('dev:core:8080').pending).toMatchObject({ kind: 'invalid' });
    expect(dappsStore.get('dev:core:8080').pending.errors[0]).toContain('takes no scope');
  });

  test('providersChanged reaches added dapps when a provider\'s standing moves; status is theirs alone', async () => {
    const { webContents } = require('electron');
    const guest = makeGuest('http://core.localhost:8080/');
    const other = makeGuest('https://example.com/');
    const notAdded = makeGuest('http://nomanifest.localhost:8080/');
    webContents.getAllWebContents = () => [guest, other, notAdded];
    try {
      await addCore(guest, [{ id: 'files:own' }]);
      // Added: status and reason are reported.
      const p = (await request(guest, 'dapp_getProviders')).result;
      expect(p.providers.every((x) => x.status === 'available')).toBe(true);
      await request(notAdded, 'dapp_getProviders');
      shipped.providerStatuses.mockReturnValue({
        swarm: { status: 'unavailable', reason: 'disabled' },
        radicle: { status: 'available' },
      });
      for (const fn of settingsListeners) fn(mockSettings, mockSettings);
      await new Promise((r) => setTimeout(r, 10));
      const sent = guest.send.mock.calls.filter(([, p]) => p.event === 'providersChanged');
      expect(sent).toHaveLength(1);
      expect(sent[0][1].data.providers.find((p) => p.id === 'swarm')).toMatchObject({
        status: 'unavailable',
        reason: 'disabled',
      });
      expect(other.send).not.toHaveBeenCalled();
      expect(notAdded.send.mock.calls.filter(([, p]) => p.event === 'providersChanged')).toHaveLength(0);
      expect((await request(notAdded, 'dapp_getProviders')).result.providers[1]).not.toHaveProperty('status');
      // Unchanged standing: nothing more is sent.
      for (const fn of settingsListeners) fn(mockSettings, mockSettings);
      await new Promise((r) => setTimeout(r, 10));
      expect(guest.send.mock.calls.filter(([, p]) => p.event === 'providersChanged')).toHaveLength(1);
    } finally {
      webContents.getAllWebContents = () => [];
      shipped.providerStatuses.mockReturnValue({ swarm: { status: 'available' }, radicle: { status: 'available' } });
    }
  });

  test('files:read takes no scope; a listing names types; dapp_getIdentityState (§6.3, §4, §7.4)', async () => {
    const guest = makeGuest('http://core.localhost:8080/');
    await request(guest, 'dapp_getManifest');
    // A site without a record reads the fixed answer, whatever the vault's state.
    identityKeys._setForTests({ exists: true, sealed: true, locked: true });
    expect((await request(guest, 'dapp_getIdentityState')).result).toEqual({
      exists: true,
      locked: false,
      sealed: false,
    });
    identityKeys._setForTests(OPEN_IDENTITY);
    expect(
      (
        await request(guest, 'dapp_requestCapabilities', {
          capabilities: [{ id: 'files:read', scope: { types: ['image/png'] } }],
        })
      ).error
    ).toMatchObject({ code: -32602, data: { reason: 'invalid_params' } });
    const g = await addCore(guest, [{ id: 'files:read' }]);
    expect(g.capabilities[0]).toMatchObject({ id: 'files:read' });
    expect(g.capabilities[0].scope).toBeUndefined();
    expect((await request(guest, 'files_list', {})).error).toMatchObject({
      code: -32602,
      data: { reason: 'types_required' },
    });
    expect((await request(guest, 'files_subscribe', {})).error).toMatchObject({
      data: { reason: 'types_required' },
    });
    expect(
      (await request(guest, 'files_list', { types: ['image/*'] })).result.items
    ).toEqual([]);
    // Its own files are files:own's to list.
    expect((await request(guest, 'files_list', { author: 'self' })).error).toMatchObject({
      data: { reason: 'unauthorized' },
    });
    expect(
      (await request(guest, 'files_subscribe', { types: ['text/*'], suffix: '.s' }))
        .result.subscriptionId
    ).toMatch(/^sub-/);
    identityKeys._setForTests({ exists: true, sealed: false, locked: true });
    expect((await request(guest, 'dapp_getIdentityState')).result).toEqual({
      exists: true,
      locked: true,
      sealed: false,
    });
  });

  test('a gated call of an added dApp without an identity is refused at once and shows the create identity screen, once per document', async () => {
    const guest = makeGuest('http://core.localhost:8080/');
    await addCore(guest, [{ id: 'files:own' }]);
    identityKeys._setForTests({ exists: false, sealed: true, locked: true });
    chromeSent.length = 0;
    expect((await request(guest, 'files_list', { author: 'self' })).error).toMatchObject({
      code: 4100,
      data: { reason: 'no_identity' },
    });
    const steps = () => chromeSent.filter(([, m]) => m?.kind === 'create-identity');
    expect(steps()).toHaveLength(1);
    // The pane is already on the screen: a second call raises nothing more.
    expect((await request(guest, 'files_list', { author: 'self' })).error).toMatchObject({
      data: { reason: 'no_identity' },
    });
    expect(steps()).toHaveLength(1);
    await handlers['dapps:prompt-answer']({}, {
      token: steps()[0][1].token,
      answer: { outcome: 'dismissed' },
    });
  });

  test('the identity vault gates (§6.11): the create-identity step, the unlock prompt, the cached dismissal, the event', async () => {
    const guest = makeGuest('http://core.localhost:8080/');
    await request(guest, 'dapp_getManifest');
    // No vault: requestCapabilities opens the create-identity step and waits.
    identityKeys._setForTests({ exists: false, sealed: true, locked: true });
    chromeSent.length = 0;
    let pending = request(guest, 'dapp_requestCapabilities', {
      capabilities: [{ id: 'files:own' }],
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(chromeSent[chromeSent.length - 1][1]).toMatchObject({ kind: 'create-identity' });
    await handlers['dapps:prompt-answer']({}, {
      token: chromeSent[chromeSent.length - 1][1].token,
      answer: { outcome: 'dismissed' },
    });
    expect((await pending).error).toMatchObject({ code: 4100, data: { reason: 'no_identity' } });
    // Cached for the document until an identity exists: no second step.
    chromeSent.length = 0;
    expect(
      (await request(guest, 'dapp_requestCapabilities', { capabilities: [{ id: 'files:own' }] }))
        .error
    ).toMatchObject({ data: { reason: 'no_identity' } });
    expect(chromeSent).toHaveLength(0);
    // Every other capability-gated call stays `unauthorized`; the public tier works.
    expect((await request(guest, 'files_list', { author: 'self' })).error).toMatchObject({
      data: { reason: 'unauthorized' },
    });
    expect((await request(guest, 'safe_getQuota')).result.used).toBe(0);
    // A fresh document asks again; the identity comes into being while the
    // step waits (onboarding completes): it settles into the sheet.
    guest.emit('did-navigate');
    pending = request(guest, 'dapp_requestCapabilities', { capabilities: [{ id: 'files:own' }] });
    await new Promise((r) => setTimeout(r, 10));
    expect(chromeSent[chromeSent.length - 1][1]).toMatchObject({ kind: 'create-identity' });
    // The identity appearing settles nothing by itself: the chrome answers
    // once its onboarding is closed, so the sheet is not drawn behind it.
    identityKeys._setForTests(OPEN_IDENTITY);
    await new Promise((r) => setTimeout(r, 10));
    expect(chromeSent[chromeSent.length - 1][1]).toMatchObject({ kind: 'create-identity' });
    await handlers['dapps:prompt-answer']({}, {
      token: chromeSent[chromeSent.length - 1][1].token,
      answer: { outcome: 'created' },
    });
    await new Promise((r) => setTimeout(r, 10));
    const sheet = chromeSent[chromeSent.length - 1][1];
    expect(sheet.kind).toBe('consent');
    await handlers['dapps:prompt-answer']({}, {
      token: sheet.token,
      answer: { outcome: 'add', rows: [{ id: 'files:own', ticked: true }] },
    });
    expect((await pending).result.capabilities.map((c) => c.id)).toEqual(['files:own']);

    // Locked: a safe call shows the unlock prompt; getQuota never does, and
    // neither does a Files call (§6.11 gates those while sealed only).
    grants.setCapabilities('dev:core:8080', [{ id: 'safe:store' }]);
    identityKeys._setForTests({ ...OPEN_IDENTITY, locked: true });
    chromeSent.length = 0;
    expect((await request(guest, 'safe_getQuota')).result.used).toBe(0);
    const write = () =>
      request(guest, 'files_write', { name: 'a.txt', data: 'hi', type: 'text/plain' });
    expect((await write()).result.size).toBe(2);
    expect(chromeSent).toHaveLength(0);
    const set = () => request(guest, 'safe_set', { key: 'k', json: '"v"' });
    pending = set();
    await new Promise((r) => setTimeout(r, 10));
    const unlock = chromeSent[chromeSent.length - 1][1];
    expect(unlock).toMatchObject({
      kind: 'unlock',
      model: { need: 'unlocked', locked: true, sealed: false },
    });
    // The unlock comes from elsewhere (the pane's Unlock): the prompt settles,
    // the chrome is told, and the call proceeds.
    identityKeys._setForTests(OPEN_IDENTITY);
    expect((await pending).result.size).toBe(3);
    expect(chromeSent[chromeSent.length - 1]).toEqual([
      'dapps:prompt-withdrawn',
      { token: unlock.token, reason: 'settled' },
    ]);
    // A dismissed prompt is `locked`, cached for the document until an unlock.
    identityKeys._setForTests({ ...OPEN_IDENTITY, locked: true });
    chromeSent.length = 0;
    pending = set();
    await new Promise((r) => setTimeout(r, 10));
    await handlers['dapps:prompt-answer']({}, {
      token: chromeSent[chromeSent.length - 1][1].token,
      answer: { outcome: 'dismissed' },
    });
    expect((await pending).error).toMatchObject({ code: 4100, data: { reason: 'locked' } });
    chromeSent.length = 0;
    expect((await set()).error).toMatchObject({ data: { reason: 'locked' } });
    expect(chromeSent).toHaveLength(0);
    // Unlocked and locked again: the dismissal is spent, and it asks again.
    identityKeys._setForTests(OPEN_IDENTITY);
    identityKeys._setForTests({ ...OPEN_IDENTITY, locked: true });
    pending = set();
    await new Promise((r) => setTimeout(r, 10));
    expect(chromeSent[chromeSent.length - 1][1]).toMatchObject({ kind: 'unlock' });
    guest.emit('did-navigate');
    expect((await pending).error).toMatchObject({ code: 4001, data: { reason: 'navigated' } });
    // Sealed gates Files too, and its quota still answers.
    identityKeys._setForTests({ ...OPEN_IDENTITY, sealed: true });
    expect((await request(guest, 'files_getQuota')).result.used).toBe(2);
    chromeSent.length = 0;
    pending = write();
    await new Promise((r) => setTimeout(r, 10));
    expect(chromeSent[chromeSent.length - 1][1]).toMatchObject({
      kind: 'unlock',
      model: { need: 'unsealed', sealed: true },
    });
    identityKeys._setForTests(OPEN_IDENTITY);
    expect((await pending).result.name).toBe('a.txt');
    // identityChanged reaches the added dapp's document on every change.
    const { webContents } = require('electron');
    webContents.getAllWebContents = () => [guest];
    guest.send.mockClear();
    identityKeys._setForTests({ ...OPEN_IDENTITY, locked: true });
    webContents.getAllWebContents = () => [];
    expect(guest.send).toHaveBeenCalledWith('dapp:event', {
      event: 'identityChanged',
      data: { exists: true, locked: true, sealed: false },
    });
    // A widening surface action while locked prompts; a dismissal changes nothing.
    chromeSent.length = 0;
    const win = { id: 777, getType: () => 'window', isDestroyed: () => false, send: (c, p) => chromeSent.push([c, p]), on: () => {} };
    const p2 = handlers['dapps:set-always-allow']({ sender: win }, { key: 'dev:core:8080', id: 'swarm:publish', on: true });
    await new Promise((r) => setTimeout(r, 10));
    expect(chromeSent[chromeSent.length - 1][1]).toMatchObject({ kind: 'unlock', tabWebContentsId: null });
    await handlers['dapps:prompt-answer']({ sender: win }, { token: chromeSent[chromeSent.length - 1][1].token, answer: { outcome: 'dismissed' } });
    expect((await p2).refused).toBe('locked');
  });

  test('sealed: nothing connects; every gated call of an added dapp waits on the unlock first (§6.11)', async () => {
    const guest = makeGuest('http://core.localhost:8080/');
    await addCore(guest, [{ id: 'files:own' }, { id: 'swarm:publish' }]);
    // §10.2: the pane's list marks a dapp connected in an open tab.
    const electron = require('electron');
    expect((await handlers['dapps:summary']({})).dapps).toEqual([
      expect.objectContaining({ key: 'dev:core:8080', connected: false }),
    ]);
    electron.webContents.getAllWebContents = () => [guest];
    expect((await handlers['dapps:summary']({})).dapps[0].connected).toBe(true);
    // §6.12: a connected document is a visit from its load, entries or none;
    // it ends when the dapp stops being connected.
    handlers['dapp:inject-info'](eventFor(guest));
    expect(rowsOf('visit')).toEqual([expect.objectContaining({ end: null, actions: 0 })]);
    await handlers['dapps:set-enabled']({}, { key: 'dev:core:8080', enabled: false });
    expect(rowsOf('visit')[0].end).toEqual(expect.any(Number));
    await handlers['dapps:set-enabled']({}, { key: 'dev:core:8080', enabled: true });
    expect(rowsOf('visit')).toHaveLength(2);
    expect(changeEvents()).toEqual(['dapp-added', 'dapp-paused', 'dapp-resumed']);
    identityKeys._setForTests({ ...OPEN_IDENTITY, sealed: true });
    // §10.7: before the first unlock no surface shows a list, a figure or a control.
    const page = { sender: { getType: () => 'webview' } };
    expect(await handlers['dapps:summary']({})).toEqual({
      sealed: true,
      identity: { exists: true, locked: true, sealed: true },
    });
    expect(await handlers['dapps:list'](page)).toEqual([]);
    expect(await handlers['dapps:list']({})).toHaveLength(1);
    expect(await handlers['dapps:get'](page, 'dev:core:8080')).toBeNull();
    expect(await handlers['dapps:log-session'](page)).toBeNull();
    expect(await handlers['dapps:log-sessions'](page)).toEqual([]);
    expect(
      await handlers['dapps:set-enabled'](page, { key: 'dev:core:8080', enabled: false })
    ).toMatchObject({ refused: 'locked', sealed: true });
    expect(await handlers['dapps:remove'](page, { key: 'dev:core:8080' })).toMatchObject({
      refused: 'locked',
    });
    expect(grants.getGrant('dev:core:8080').enabled).toBe(true);
    expect(dappsStore.get('dev:core:8080')).toBeTruthy();
    electron.webContents.getAllWebContents = () => [];
    // The public tier still answers, without a prompt.
    chromeSent.length = 0;
    expect((await request(guest, 'dapp_getCapabilities')).result.capabilities).toHaveLength(2);
    expect((await request(guest, 'files_getQuota')).result).toBeTruthy();
    expect(chromeSent).toHaveLength(0);
    // A silent reconnect shows the unlock prompt first, then resolves at once.
    const ask = () =>
      request(guest, 'dapp_requestCapabilities', {
        capabilities: [{ id: 'files:own' }, { id: 'swarm:publish' }],
      });
    let pending = ask();
    await new Promise((r) => setTimeout(r, 10));
    expect(chromeSent[chromeSent.length - 1][1]).toMatchObject({
      kind: 'unlock',
      model: { need: 'unsealed', sealed: true },
    });
    identityKeys._setForTests(OPEN_IDENTITY);
    expect((await pending).result.capabilities).toHaveLength(2);
    // Dismissed: `4100 locked`, and nothing was granted or asked beyond it.
    identityKeys._setForTests({ ...OPEN_IDENTITY, sealed: true });
    guest.emit('did-navigate');
    chromeSent.length = 0;
    pending = ask();
    await new Promise((r) => setTimeout(r, 10));
    await handlers['dapps:prompt-answer']({}, {
      token: chromeSent[chromeSent.length - 1][1].token,
      answer: { outcome: 'dismissed' },
    });
    expect((await pending).error).toMatchObject({ code: 4100, data: { reason: 'locked' } });
    expect(chromeSent.filter(([, p]) => p?.kind === 'consent')).toHaveLength(0);
    // Relinquishing is a call beyond the public tier too.
    expect((await request(guest, 'dapp_relinquish', {})).error).toMatchObject({
      data: { reason: 'locked' },
    });
    expect(grants.getGrant('dev:core:8080').capabilities).toHaveLength(2);
    // The shipped paths: refused `locked` until the chrome has shown the
    // unlock (dapps:await-unseal); unsubscribe still answers.
    expect(core.shippedCallRefusal('dev:core:8080', 'swarm', 'publish')).toMatchObject({
      code: 4100,
      data: { reason: 'locked' },
    });
    expect(
      core.shippedCallRefusal('dev:core:8080', 'swarm', null, { needsConnection: false })
    ).toBeNull();
    const { webContents } = require('electron');
    const fromId = webContents.fromId;
    webContents.fromId = () => guest;
    try {
      guest.emit('did-navigate');
      chromeSent.length = 0;
      const gate = handlers['dapps:await-unseal']({ sender: guest.hostWebContents }, 42);
      await new Promise((r) => setTimeout(r, 10));
      expect(chromeSent[chromeSent.length - 1][1]).toMatchObject({ kind: 'unlock' });
      identityKeys._setForTests(OPEN_IDENTITY);
      expect(await gate).toEqual({});
      expect(core.shippedCallRefusal('dev:core:8080', 'swarm', 'publish')).toBeNull();
      // Another window cannot raise a prompt for this tab.
      identityKeys._setForTests({ ...OPEN_IDENTITY, sealed: true });
      chromeSent.length = 0;
      expect(await handlers['dapps:await-unseal']({ sender: { id: -1 } }, 42)).toEqual({});
      expect(chromeSent).toHaveLength(0);
    } finally {
      webContents.fromId = fromId;
    }
    // A site without a record is untouched: no prompt, the shipped answer.
    expect(core.shippedCallRefusal('dev:other:8080', 'swarm', 'publish')).toBeNull();
  });

  test('a rotation endorsed by the recorded key is an ordinary update; any other key change is a warning (§4.6, §5.7, P57)', async () => {
    const { signManifest } = require('./manifest-signature');
    const crypto = require('crypto');
    const seedA = crypto.randomBytes(32);
    const seedB = crypto.randomBytes(32);
    const seedC = crypto.randomBytes(32);
    const url = 'http://core.localhost:8080/freedom-manifest.json';
    const serve = (m) => {
      fetchResponses[url] = { status: 200, body: MANIFEST_BYTES(m) };
    };
    const check = () =>
      core._internals.checkSite(
        { key: 'dev:core:8080', scheme: 'dev', realm: 'dev', origin: 'http://core.localhost:8080/' },
        makeSession(),
        { force: true }
      );
    const signedA = signManifest(manifestV1, seedA);
    serve(signedA);
    const guest = makeGuest('http://core.localhost:8080/');
    await request(guest, 'dapp_getManifest');
    await addCore(guest, [{ id: 'files:own' }]);
    expect(dappsStore.get('dev:core:8080').publicKey).toBe(signedA.publicKey);

    // B, endorsed by A: an update, grants survive, the record moves to B on OK.
    const rotated = signManifest({ ...manifestV1, version: '1.1.0' }, seedB, seedA);
    serve(rotated);
    await check();
    let rec = dappsStore.get('dev:core:8080');
    expect(rec.pending).toMatchObject({ kind: 'update', keyRotated: true });
    expect((await request(guest, 'dapp_getManifest')).result).toMatchObject({
      pending: 'update',
      updatePending: true,
    });
    expect(core.pendingModel('dev:core:8080').signing).toEqual({
      from: signedA.publicKey,
      to: rotated.publicKey,
      rotated: true,
    });
    expect(core.resolvePending('dev:core:8080', 'approve', []).applied).toBe(true);
    rec = dappsStore.get('dev:core:8080');
    expect(rec.publicKey).toBe(rotated.publicKey);
    expect(grants.getGrant('dev:core:8080').capabilities.map((c) => c.id)).toEqual(['files:own']);
    // §6.12: the notice, its approval and the rotation are changes in the
    // session log; none is in the dapp's own activity log.
    expect(logOf('dev:core:8080')).toEqual([]);
    expect(rowsOf('change').slice(1)).toMatchObject([
      { event: 'notice-raised', by: 'host', detail: { kind: 'update', toVersion: '1.1.0', rotated: true } },
      { event: 'update-approved', by: 'user', detail: { fromVersion: '1.0.0', toVersion: '1.1.0' } },
      { event: 'rotation-accepted' },
    ]);

    // C endorsed by A (not the recorded key any more): one hop only, a key change.
    serve(signManifest({ ...manifestV1, version: '1.2.0' }, seedC, seedA));
    await check();
    expect(dappsStore.get('dev:core:8080').pending).toMatchObject({ kind: 'key-change' });
    expect((await request(guest, 'dapp_getManifest')).result).toMatchObject({
      pending: 'key-change',
      updatePending: false,
    });
    expect(grants.getGrant('dev:core:8080').capabilities).toEqual([]);
  });

  test('a write over the allowance raises the storage prompt; a preset lets it through, Not now is 4300 and cached (files.md §8.8, P58)', async () => {
    const GiB = 1024 * 1024 * 1024;
    const guest = makeGuest('http://core.localhost:8080/');
    await request(guest, 'dapp_getManifest');
    await addCore(guest, [{ id: 'files:own' }]);
    grants.setAllowance('dev:core:8080', 1024);
    let gestureAt = Date.now();
    core._internals.setGestureProbe(() => gestureAt);
    const write = (name) =>
      request(guest, 'files_write', {
        name,
        data: 'x'.repeat(2048),
        type: 'text/plain',
      });
    chromeSent.length = 0;
    const p1 = write('a.txt');
    await new Promise((r) => setTimeout(r, 10));
    const [, prompt] = chromeSent[chromeSent.length - 1];
    expect(prompt.kind).toBe('storage');
    expect(prompt.model).toMatchObject({
      key: 'dev:core:8080',
      fileName: 'a.txt',
      size: 2048,
      allowance: 1024,
      used: 0,
      needed: 2048,
      cap: 8 * GiB,
      presets: [GiB, 2 * GiB, 4 * GiB, 8 * GiB],
      // The prompt's words are the registry's (providers/files.md §9.7).
      words: {
        title: 'More storage',
        line: 'needs more storage',
        action: 'Increase storage',
        heading: 'Storage allowance',
        headingInfo: 'Total dApp storage is {cap}. Raise it in the dApps pane, under Settings.',
        needs: 'needs {size}',
        marks: { current: 'current', cap: 'max' },
      },
      strings: { provider: 'Provider', action: 'Action', reject: 'Reject', allow: 'Allow' },
    });
    await handlers['dapps:prompt-answer']({}, { token: prompt.token, answer: { outcome: 'set', bytes: GiB } });
    expect((await p1).result.size).toBe(2048);
    expect(grants.getAllowance('dev:core:8080')).toBe(GiB);
    // Only the figure changed: no grant, no activity beyond the write itself.
    expect(logOf('dev:core:8080').map((e) => e.action)).toEqual(['files_write']);
    expect(rowsOf('change').at(-1)).toMatchObject({
      event: 'allowance-changed',
      detail: { from: 1024, to: GiB, prompt: true },
    });

    // Not now: 4300 dapp_quota, and the decline is cached for the document.
    grants.setAllowance('dev:core:8080', 1024);
    chromeSent.length = 0;
    const p2 = write('b.txt');
    await new Promise((r) => setTimeout(r, 10));
    const [, prompt2] = chromeSent[chromeSent.length - 1];
    expect(prompt2.kind).toBe('storage');
    await handlers['dapps:prompt-answer']({}, { token: prompt2.token, answer: { outcome: 'decline' } });
    expect((await p2).error).toMatchObject({ code: 4300, data: { reason: 'dapp_quota' } });
    chromeSent.length = 0;
    expect((await write('c.txt')).error).toMatchObject({ code: 4300, data: { reason: 'dapp_quota' } });
    expect(chromeSent).toHaveLength(0);
    // §6.12: a call a limit stopped is an entry too: folded, with no target and no `via`.
    const limited = logOf('dev:core:8080').find((e) => e.outcome === 'limited');
    expect(limited).toMatchObject({ action: 'files_write', code: 4300, reason: 'dapp_quota', count: 2 });
    expect(limited).not.toHaveProperty('target');
    expect(limited).not.toHaveProperty('via');

    // Navigation forgets the decline; without a recent gesture the write fails as before, no prompt.
    guest.emit('did-navigate');
    gestureAt = Date.now() - 61000;
    expect((await write('d.txt')).error).toMatchObject({ code: 4300, data: { reason: 'dapp_quota' } });
    expect(chromeSent).toHaveLength(0);
    // Nor when the allowance already equals the cap, or the write would not fit the pool.
    gestureAt = Date.now();
    grants.setPoolCap(1024);
    expect((await write('e.txt')).error).toMatchObject({ code: 4300, data: { reason: 'dapp_quota' } });
    expect(chromeSent).toHaveLength(0);
    core._internals.setGestureProbe(() => null);
  });

  test('files_getQuota shows the pool only to a dapp holding a Files row (N3)', async () => {
    const guest = makeGuest('http://core.localhost:8080/');
    await addCore(guest, [{ id: 'safe:store' }, { id: 'files:read' }]);
    const q = (await request(guest, 'files_getQuota')).result;
    expect(q.pool).toEqual({ limit: 8 * 1024 ** 3, used: 0, free: 8 * 1024 ** 3 });
    expect(q.free).toBe(Math.min(q.limit - q.used, q.pool.free));
    grants.revoke('dev:core:8080', ['files:read']);
    expect((await request(guest, 'files_getQuota')).result).not.toHaveProperty('pool');
  });
});

/** Answers the newest prompt the chrome was sent. */
async function answerPrompt(answer) {
  await new Promise((r) => setTimeout(r, 10));
  const [, prompt] = chromeSent.filter(([c]) => c === 'dapps:prompt').at(-1);
  await handlers['dapps:prompt-answer']({}, { token: prompt.token, answer });
  return prompt;
}
const promptsSent = () => chromeSent.filter(([c]) => c === 'dapps:prompt').map(([, p]) => p);
const eventsTo = (guest, event) =>
  guest.send.mock.calls.filter(([, p]) => p.event === event).map(([, p]) => p.data);
const KEY = 'dev:core:8080';
const URL_CORE = 'http://core.localhost:8080/';
const MANIFEST_URL = `${URL_CORE}freedom-manifest.json`;
const recheck = () =>
  core._internals.checkSite(
    { key: KEY, scheme: 'dev', realm: 'dev', origin: URL_CORE },
    makeSession(),
    { force: true }
  );
/** The documents the core delivers events to. */
function live(...guests) {
  const { webContents } = require('electron');
  webContents.getAllWebContents = () => guests;
}
afterEach(() => live());

describe('the Safe provider (providers/safe.md)', () => {
  const add = async (guest) => {
    await request(guest, 'dapp_getManifest');
    await addCore(guest, [{ id: 'safe:store' }]);
    chromeSent.length = 0;
  };
  const set = (guest, key, json, extra) => request(guest, 'safe_set', { key, json, ...extra });

  test('values round-trip as JSON text or bytes; the log has sizes and no key', async () => {
    const guest = makeGuest(URL_CORE);
    await add(guest);
    const item = (await set(guest, 'my-key', '{"a":1}')).result;
    expect(item).toMatchObject({
      key: 'my-key',
      kind: 'json',
      size: 7,
    });
    expect((await request(guest, 'safe_get', { key: 'my-key' })).result).toEqual({
      item,
      json: '{"a":1}',
    });
    const raw = (await request(guest, 'safe_set', { key: 'raw', bytes: new Uint8Array([1, 2]) }))
      .result;
    expect(raw.kind).toBe('bytes');
    expect((await request(guest, 'safe_get', { key: 'raw' })).result.bytes).toEqual(
      new Uint8Array([1, 2])
    );
    expect((await request(guest, 'safe_get', { key: 'none' })).result).toEqual({ item: null });
    expect((await request(guest, 'safe_keys')).result.items.map((i) => i.key)).toEqual([
      'my-key',
      'raw',
    ]);
    expect((await set(guest, 'bad', '{nope')).error).toMatchObject({
      code: -32602,
      data: { reason: 'invalid_value' },
    });
    expect((await set(guest, 'a b', '1')).error).toMatchObject({ data: { reason: 'invalid_key' } });
    expect((await set(guest, 'my-key', '2', { ifMatch: 'nope' })).error).toMatchObject({
      code: 4409,
      data: { reason: 'conflict' },
    });
    expect((await request(guest, 'safe_delete', { key: 'raw' })).result).toEqual({});
    expect((await request(guest, 'safe_delete', { key: 'raw' })).result).toEqual({});
    expect((await request(guest, 'safe_getQuota')).result).toMatchObject({ used: 7, count: 1 });
    // providers/safe.md §9.5: no target, so a visit's safe writes fold into one
    // entry per action: how often and how much, and never a key. A call
    // rejected for its parameters or a conflict makes no entry.
    const log = logOf(KEY).filter((e) => e.provider === 'safe');
    expect(log.map((e) => [e.action, e.count || 1, e.size, e.via, e.outcome])).toEqual([
      ['safe_delete', 2, undefined, 'grant', 'ok'],
      ['safe_set', 2, 9, 'grant', 'ok'],
    ]);
    expect(log.every((e) => !('target' in e))).toBe(true);
    expect(JSON.stringify(activity.currentSession())).not.toContain('my-key');
  });

  test('safe:changed reaches the dapp’s own subscribed documents, by prefix, and not while locked or paused', async () => {
    const guest = makeGuest(URL_CORE);
    const other = makeGuest(URL_CORE);
    live(guest, other);
    await add(guest);
    const { subscriptionId } = (await request(other, 'safe_subscribe', { prefix: 'notes/' })).result;
    const item = (await set(guest, 'notes/1', '1')).result;
    await set(guest, 'other', '1');
    expect(eventsTo(other, 'safe:changed')).toEqual([
      { key: 'notes/1', change: 'set', etag: item.etag },
    ]);
    expect(eventsTo(guest, 'safe:changed')).toEqual([]);
    other.send.mockClear();
    // Paused: nothing; resumed: again.
    await handlers['dapps:set-enabled']({}, { key: KEY, enabled: false });
    safeService.deleteKey(KEY, 'notes/1');
    await handlers['dapps:set-enabled']({}, { key: KEY, enabled: true });
    expect(eventsTo(other, 'safe:changed')).toEqual([]);
    await set(guest, 'notes/2', '1');
    expect(eventsTo(other, 'safe:changed')).toHaveLength(1);
    // Locked: the user's Delete all raises nothing.
    identityKeys._setForTests({ ...OPEN_IDENTITY, locked: true });
    await handlers['dapps:safe-delete-all']({}, { key: KEY });
    expect(eventsTo(other, 'safe:changed')).toHaveLength(1);
    identityKeys._setForTests(OPEN_IDENTITY);
    expect((await request(guest, 'safe_keys')).result.items).toEqual([]);
    expect((await request(other, 'safe_unsubscribe', { subscriptionId })).result).toEqual({});
    expect((await request(other, 'safe_unsubscribe', { subscriptionId })).error).toMatchObject({
      data: { reason: 'invalid_subscription' },
    });
    await set(guest, 'notes/3', '1');
    expect(eventsTo(other, 'safe:changed')).toHaveLength(1);
  });

  test('a revoke ends the subscriptions in every tab; granted again, they stay ended', async () => {
    const guest = makeGuest(URL_CORE);
    const other = makeGuest(URL_CORE);
    live(guest, other);
    await add(guest);
    await request(other, 'safe_subscribe');
    await request(guest, 'dapp_relinquish', { capabilities: ['safe:store'] });
    await addCore(guest, [{ id: 'safe:store' }]);
    await set(guest, 'k', '1');
    expect(eventsTo(other, 'safe:changed')).toEqual([]);
  });

  test('4100 in order: the grant, the notice and the pause come before the lock', async () => {
    const guest = makeGuest(URL_CORE);
    await add(guest);
    identityKeys._setForTests({ ...OPEN_IDENTITY, locked: true });
    const reason = async () => (await request(guest, 'safe_get', { key: 'k' })).error.data.reason;
    await handlers['dapps:set-capability-enabled']({}, { key: KEY, id: 'safe:store', enabled: false });
    expect(await reason()).toBe('disabled');
    fetchResponses[MANIFEST_URL].body = MANIFEST_BYTES({ ...manifestV1, version: '1.1.0' });
    await recheck();
    expect(await reason()).toBe('update_pending');
    grants.revoke(KEY, ['safe:store']);
    expect(await reason()).toBe('unauthorized');
    delete fetchResponses[MANIFEST_URL];
    await recheck();
    expect(await reason()).toBe('no_manifest');
    // None of these drew a prompt.
    expect(promptsSent()).toEqual([]);
    // getQuota answers through all of it.
    expect((await request(guest, 'safe_getQuota')).result.used).toBe(0);
  });
});

describe('file marks and events (providers/files.md §5)', () => {
  const A = 'http://core.localhost:8080/';
  const B = 'http://other.localhost:8080/';
  const addBoth = async () => {
    fetchResponses['http://other.localhost:8080/freedom-manifest.json'] = {
      status: 200,
      body: MANIFEST_BYTES(manifestV1),
    };
    const a = makeGuest(A);
    const b = makeGuest(B);
    for (const g of [a, b]) {
      await request(g, 'dapp_getManifest');
      await addCore(g, [{ id: 'files:own' }, { id: 'files:read' }]);
    }
    live(a, b);
    return { a, b };
  };
  const write = (g, name, visibility) =>
    request(g, 'files_write', { name, data: 'x', type: 'text/plain', visibility });

  test('a mark change is `visibility` to its author and created or deleted to everyone else', async () => {
    const { a, b } = await addBoth();
    await request(a, 'files_subscribe', { author: 'self' });
    await request(b, 'files_subscribe', { types: ['text/plain'] });
    const mine = [];
    const theirs = [];
    const step = async (fn) => {
      a.send.mockClear();
      b.send.mockClear();
      const r = await fn();
      if (r.error) throw new Error(JSON.stringify(r.error));
      mine.push(eventsTo(a, 'files:changed').map((e) => [e.kind, e.visibility]));
      theirs.push(eventsTo(b, 'files:changed').map((e) => [e.kind, e.visibility]));
    };
    await step(() => write(a, 'n.txt', 'private'));
    await step(() => request(a, 'files_rename', { from: 'n.txt', to: 'm.txt' }));
    await step(() => request(a, 'files_setVisibility', { name: 'm.txt', visibility: 'shared' }));
    await step(() => write(a, 'm.txt'));
    await step(() => request(a, 'files_rename', { from: 'm.txt', to: 'o.txt' }));
    await step(() => write(a, 'o.txt', 'private'));
    await step(() => write(a, 'o.txt', 'shared'));
    await step(() => request(a, 'files_setVisibility', { name: 'o.txt', visibility: 'private' }));
    await step(() => request(a, 'files_delete', { name: 'o.txt' }));
    expect(mine).toEqual([
      [['created', 'private']],
      [['renamed', 'private']],
      [['visibility', 'shared']],
      [['modified', 'shared']],
      [['renamed', 'shared']],
      [['modified', 'private']],
      [['modified', 'shared']],
      [['visibility', 'private']],
      [['deleted', 'private']],
    ]);
    expect(theirs).toEqual([
      [],
      [],
      [['created', 'shared']],
      [['modified', 'shared']],
      [['renamed', 'shared']],
      [['deleted', 'shared']],
      [['created', 'shared']],
      [['deleted', 'shared']],
      [],
    ]);
  });

  test('self subscriptions need files:own, the others files:read; a pending notice withholds both', async () => {
    const { a, b } = await addBoth();
    await request(a, 'files_subscribe', { author: 'self' });
    await request(a, 'files_subscribe', { types: ['text/plain'] });
    // Two subscriptions match: one event.
    await write(a, 'one.txt');
    expect(eventsTo(a, 'files:changed')).toHaveLength(1);
    a.send.mockClear();
    grants.revoke(KEY, ['files:own']);
    await write(b, 'two.txt');
    expect(eventsTo(a, 'files:changed').map((e) => e.name)).toEqual(['two.txt']);
    a.send.mockClear();
    fetchResponses[MANIFEST_URL].body = MANIFEST_BYTES({ ...manifestV1, version: '1.1.0' });
    await recheck();
    await write(b, 'three.txt');
    expect(eventsTo(a, 'files:changed')).toEqual([]);
    core.resolvePending(KEY, 'approve', []);
    await write(b, 'four.txt');
    expect(eventsTo(a, 'files:changed').map((e) => e.name)).toEqual(['four.txt']);
  });

  test('the log has each write with its mark, and a copy or rename with its source', async () => {
    const { a, b } = await addBoth();
    await write(b, 'theirs.txt');
    await write(a, 'n.txt', 'private');
    await request(a, 'files_rename', { from: 'n.txt', to: 'm.txt' });
    await request(a, 'files_copy', {
      from: { author: 'dev:other:8080', name: 'theirs.txt' },
      to: { name: 'copy.txt' },
    });
    await request(a, 'files_setVisibility', { name: 'copy.txt', visibility: 'private' });
    const log = logOf(KEY).filter((e) => e.provider === 'files');
    expect(log.map((e) => [e.action, e.target, e.detail])).toEqual([
      ['files_setVisibility', 'copy.txt', { mark: 'private' }],
      [
        'files_copy',
        'copy.txt',
        { mark: 'shared', source: { author: 'dev:other:8080', name: 'theirs.txt' } },
      ],
      ['files_rename', 'm.txt', { from: 'n.txt' }],
      ['files_write', 'n.txt', { mark: 'private', overwritten: false }],
    ]);
    expect(log.every((e) => e.via === 'grant' && e.outcome === 'ok')).toBe(true);
    // files.md §9.6: calls fold only when the resulting mark is the same.
    await write(a, 'f.txt', 'shared');
    await write(a, 'f.txt', 'shared');
    await write(a, 'f.txt', 'private');
    await write(a, 'f.txt', 'shared');
    const folded = logOf(KEY)
      .filter((e) => e.target === 'f.txt')
      .reverse();
    expect(folded.map((e) => [e.detail.mark, e.count || 1])).toEqual([
      ['shared', 2],
      ['private', 1],
      ['shared', 1],
    ]);
    // A folded entry carries the detail of its last call.
    expect(folded[0].detail.overwritten).toBe(true);
  });

  test('reads that reach the shared folder are recorded folded, never by file name (files.md §9.6)', async () => {
    const { a, b } = await addBoth();
    await write(b, 'theirs.txt');
    await write(b, 'more.txt');
    await write(a, 'mine.txt');
    // The dapp's own files and `author: "self"` listings are not recorded.
    await request(a, 'files_read', { name: 'mine.txt' });
    await request(a, 'files_list', { author: 'self' });
    await request(a, 'files_read', { author: 'dev:other:8080', name: 'theirs.txt' });
    // Not JSON: rejected for what it is, so it makes no entry.
    await request(a, 'files_readJson', { author: 'dev:other:8080', name: 'theirs.txt' });
    await request(a, 'files_read', { author: 'dev:other:8080', name: 'more.txt' });
    await request(a, 'files_stat', { author: 'dev:other:8080', name: 'more.txt' });
    await request(a, 'files_list', { types: ['text/plain'] });
    await request(a, 'files_list', { types: ['text/*'] });
    await request(a, 'files_subscribe', { types: ['text/plain'] });
    const log = logOf(KEY).filter((e) => e.action !== 'files_write');
    expect(log.map((e) => [e.action, e.count || 1, e.detail])).toEqual([
      ['files_subscribe', 1, { patterns: ['text/plain'] }],
      ['files_list', 2, { patterns: ['text/plain', 'text/*'] }],
      ['files_stat', 1, { type: 'text/plain', files: 1, authors: 1 }],
      ['files_read', 2, { type: 'text/plain', files: 2, authors: 1 }],
    ]);
    expect(log.every((e) => !('target' in e) && e.via === 'grant')).toBe(true);
    expect(JSON.stringify(log)).not.toContain('theirs.txt');
  });
});

describe('Agent custody (SPEC.md §9.2)', () => {
  const add = async () => {
    const guest = makeGuest(URL_CORE);
    await request(guest, 'dapp_getManifest');
    await addCore(guest, [{ id: 'safe:store' }, { id: 'files:own' }, { id: 'files:read' }]);
    await request(guest, 'safe_set', { key: 'k', json: '1' });
    chromeSent.length = 0;
    agentHolds = true;
    return guest;
  };

  test('every file write is prompted with its content; Allow runs that one, Don’t allow is agent_custody', async () => {
    const guest = await add();
    const write = () =>
      request(guest, 'files_write', { name: 'a.txt', data: 'hello', type: 'text/plain', visibility: 'private' });
    let pending = write();
    const prompt = await answerPrompt({ outcome: 'deny' });
    expect(prompt.kind).toBe('custody-write');
    expect(prompt.model).toMatchObject({
      key: KEY,
      name: 'Fixture',
      write: {
        provider: 'files',
        action: 'write',
        target: 'a.txt',
        type: 'text/plain',
        size: 5,
        mark: 'private',
        content: 'hello',
        cut: false,
      },
    });
    expect((await pending).error).toMatchObject({ code: 4100, data: { reason: 'agent_custody' } });
    // §9.2: text past 2 000 characters is shown from the start, marked cut.
    pending = request(guest, 'files_write', { name: 'long.txt', data: 'x'.repeat(2500), type: 'text/plain' });
    const long = await answerPrompt({ outcome: 'deny' });
    expect(long.model.write.content).toHaveLength(2000);
    expect(long.model.write.cut).toBe(true);
    await pending;
    // Other bytes: the type and the size, no content.
    pending = request(guest, 'files_write', { name: 'b.bin', data: new Uint8Array(4), type: 'application/octet-stream' });
    const bin = await answerPrompt({ outcome: 'deny' });
    expect(bin.model.write).toMatchObject({ type: 'application/octet-stream', size: 4 });
    expect(bin.model.write.content).toBeUndefined();
    await pending;
    expect(filesService.userList('dev')).toEqual([]);
    pending = write();
    await answerPrompt({ outcome: 'allow' });
    expect((await pending).result.name).toBe('a.txt');
    // Allow ran that one: every other write asks again.
    chromeSent.length = 0;
    const calls = [
      ['files_writeJson', { name: 'j.json', value: { a: 1 } }],
      ['files_copy', { from: { name: 'a.txt' }, to: { name: 'b.txt' } }],
      ['files_rename', { from: 'b.txt', to: 'c.txt' }],
      ['files_setVisibility', { name: 'c.txt', visibility: 'shared' }],
      ['files_setPublication', { name: 'c.txt', provider: 'swarm', ref: 'a'.repeat(64) }],
      ['files_delete', { name: 'c.txt' }],
    ];
    for (const [method, params] of calls) {
      pending = request(guest, method, params);
      const p = await answerPrompt({ outcome: 'allow' });
      expect([method, p.kind]).toEqual([method, 'custody-write']);
      // A change of mark says what the file carried before.
      if (method === 'files_setVisibility')
        expect(p.model.write).toMatchObject({ target: 'c.txt', mark: 'shared', markFrom: 'private' });
      expect((await pending).error).toBeUndefined();
    }
    expect(promptsSent()).toHaveLength(calls.length);
    // Files reads are not prompted.
    chromeSent.length = 0;
    expect((await request(guest, 'files_list', { author: 'self' })).result.items).toHaveLength(2);
    expect((await request(guest, 'files_read', { name: 'a.txt' })).result.size).toBe(5);
    expect(promptsSent()).toEqual([]);
  });

  test('a write or a copy over a file the dapp already has says what it replaces (providers/files.md §9.7)', async () => {
    const guest = await add();
    const write = (name, data, more = {}) => request(guest, 'files_write', { name, data, type: 'text/plain', ...more });
    let pending = write('a.txt', 'hello');
    const fresh = await answerPrompt({ outcome: 'allow' });
    // A new name replaces nothing. The prompt's words are the registry's.
    expect(fresh.model.write.replaces).toBeUndefined();
    expect(fresh.model.write.words).toMatchObject({
      title: 'Write a file',
      line: 'wants to write a file',
      action: 'Write a file',
      rows: ['File', 'Replaces', 'Type', 'Size', 'Visibility'],
      replaces: 'Existing file ({size})',
      content: 'Content',
    });
    expect(fresh.model.write.autoApproveInfo).toBe(
      'Allows this dApp to add files without asking while Freedom Agent is in control. Turn it off in this dApp’s settings.'
    );
    expect((await pending).error).toBeUndefined();
    // Visibility is the mark the file will carry: a new file that names none is shared.
    expect(fresh.model.write.mark).toBe('shared');
    pending = request(guest, 'files_setVisibility', { name: 'a.txt', visibility: 'private' });
    await answerPrompt({ outcome: 'allow' });
    await pending;
    // The same name again: the size of the file that is there now, and the mark it keeps.
    pending = write('a.txt', 'hello again');
    expect((await answerPrompt({ outcome: 'allow' })).model.write).toMatchObject({ target: 'a.txt', replaces: 5, size: 11, mark: 'private' });
    expect((await pending).error).toBeUndefined();
    // A write that asks to fail on an existing file replaces none.
    pending = write('a.txt', 'x', { ifNoneMatch: '*' });
    expect((await answerPrompt({ outcome: 'allow' })).model.write.replaces).toBeUndefined();
    expect((await pending).error).toMatchObject({ data: { reason: 'exists' } });
    pending = request(guest, 'files_writeJson', { name: 'j.json', value: { a: 1 } });
    await answerPrompt({ outcome: 'allow' });
    await pending;
    pending = request(guest, 'files_writeJson', { name: 'j.json', value: { a: 22 } });
    expect((await answerPrompt({ outcome: 'allow' })).model.write).toMatchObject({ target: 'j.json', replaces: 7 });
    await pending;
    // A copy onto a name that is taken.
    pending = request(guest, 'files_copy', { from: { name: 'a.txt' }, to: { name: 'j.json' } });
    const cp = await answerPrompt({ outcome: 'allow' });
    // A copy of an own file carries the source's mark.
    expect(cp.model.write).toMatchObject({ source: 'a.txt', target: 'j.json', replaces: 8, size: 11, mark: 'private' });
    expect(cp.model.write.words.rows).toEqual(['From', 'File', 'Replaces', 'Type', 'Size', 'Visibility']);
    expect((await pending).error).toBeUndefined();
    pending = request(guest, 'files_copy', { from: { name: 'a.txt' }, to: { name: 'new.txt' } });
    expect((await answerPrompt({ outcome: 'allow' })).model.write.replaces).toBeUndefined();
    await pending;
  });

  test('a file write and a file copy each offer Auto-approve; Allow with it on keeps it for the dapp, and those then run unasked', async () => {
    const guest = await add();
    const auto = () => core._internals.agentAutoApprove(KEY);
    const write = (name) => request(guest, 'files_write', { name, data: 'hello', type: 'text/plain' });
    const copy = (to) => request(guest, 'files_copy', { from: { name: 'a.txt' }, to: { name: to } });
    let pending = write('a.txt');
    // Off by default: Allow alone runs that one write and sets nothing.
    const first = await answerPrompt({ outcome: 'allow' });
    expect(first.model.write).toMatchObject({ action: 'write', autoApprove: 'add' });
    expect((await pending).error).toBeUndefined();
    expect(auto()).toEqual({ add: false, copy: false });
    pending = write('b.txt');
    await answerPrompt({ outcome: 'allow', autoApprove: true });
    expect((await pending).error).toBeUndefined();
    expect(auto()).toEqual({ add: true, copy: false });
    expect(rowsOf('change').at(-1)).toMatchObject({
      event: 'agent-auto-approve',
      detail: { what: 'add', on: true, prompt: true },
    });
    // The dapp is told nothing of it: its grant reads as before.
    expect(grants.heldRow(KEY, 'files:own').alwaysAllow).toBe(false);
    // From here its file writes are not asked, and the log says who answered.
    chromeSent.length = 0;
    expect((await write('c.txt')).error).toBeUndefined();
    expect((await request(guest, 'files_writeJson', { name: 'j.json', value: { a: 1 } })).error).toBeUndefined();
    expect(promptsSent()).toEqual([]);
    expect(logOf(KEY)[0]).toMatchObject({ action: 'files_writeJson', via: 'always-allow' });
    // A copy is its own setting: asked until its own Auto-approve is on.
    pending = copy('a2.txt');
    const cp = await answerPrompt({ outcome: 'allow', autoApprove: true });
    expect(cp.model.write).toMatchObject({ action: 'copy', autoApprove: 'copy' });
    expect((await pending).error).toBeUndefined();
    expect(auto()).toEqual({ add: true, copy: true });
    chromeSent.length = 0;
    expect((await copy('a3.txt')).error).toBeUndefined();
    expect(promptsSent()).toEqual([]);
    // Every other change to a file still asks, with no Auto-approve to offer.
    pending = request(guest, 'files_delete', { name: 'c.txt' });
    const del = await answerPrompt({ outcome: 'allow' });
    expect(del.kind).toBe('custody-write');
    expect(del.model.write.autoApprove).toBeUndefined();
    expect((await pending).error).toBeUndefined();
  });

  test('a safe write shows its action and size, never the key or the value', async () => {
    const guest = await add();
    let pending = request(guest, 'safe_set', { key: 'the-key', json: '"the-value"' });
    const prompt = await answerPrompt({ outcome: 'allow' });
    // The write's facts, and its words from the registry (providers/safe.md §9.6).
    expect(prompt.model.write).toEqual({
      provider: 'safe',
      action: 'set',
      size: 11,
      words: expect.objectContaining({
        title: 'Safe write',
        line: 'wants to write to its Safe',
        action: 'Write a value',
        info: 'Freedom Agent can’t see the key or the value being written, only the size.',
        rows: ['Size'],
      }),
    });
    expect(prompt.model.strings).toMatchObject({ reject: 'Reject', allow: 'Allow', agentLine: '*with Freedom Agent in control' });
    expect(JSON.stringify(prompt)).not.toMatch(/the-key|the-value/);
    expect((await pending).result.key).toBe('the-key');
    pending = request(guest, 'safe_delete', { key: 'the-key' });
    await answerPrompt({ outcome: 'deny' });
    expect((await pending).error).toMatchObject({ data: { reason: 'agent_custody' } });
    expect(safeService.userItems(KEY).map((i) => i.key)).toContain('the-key');
  });

  test('the first safe read asks once; the answer holds for the document and that hold', async () => {
    const guest = await add();
    // Two reads while the prompt is up share the one answer.
    let first = request(guest, 'safe_get', { key: 'k' });
    const second = request(guest, 'safe_keys');
    const read = await answerPrompt({ outcome: 'allow' });
    expect(read.kind).toBe('custody-safe-read');
    // The prompt's words are the registry's (providers/safe.md §9.6).
    expect(read.model.words).toMatchObject({
      title: 'Safe read',
      line: 'wants to read its Safe',
      action: 'Read values',
      info: 'If granted, reads are allowed until this page is closed or Freedom Agent lets go of the tab.',
      warning: [
        'If a dApp reads and displays data from its Safe **while the tab is under Freedom Agent control**, Freedom Agent may be able to view the data.',
        'If this dApp displays sensitive data on-screen, it is recommended that you reject this request.',
      ],
    });
    expect((await first).result.json).toBe('1');
    expect((await second).result.items).toHaveLength(1);
    expect(promptsSent()).toHaveLength(1);
    // Released and taken again: it asks again, and a No holds without asking.
    agentEpoch++;
    first = request(guest, 'safe_get', { key: 'k' });
    await answerPrompt({ outcome: 'deny' });
    expect((await first).error).toMatchObject({ code: 4100, data: { reason: 'agent_custody' } });
    chromeSent.length = 0;
    for (const m of ['safe_get', 'safe_keys'])
      expect((await request(guest, m, { key: 'k' })).error).toMatchObject({
        data: { reason: 'agent_custody' },
      });
    // Declined already, so a locked vault draws no unlock prompt for it either.
    identityKeys._setForTests({ ...OPEN_IDENTITY, locked: true });
    expect((await request(guest, 'safe_get', { key: 'k' })).error).toMatchObject({
      data: { reason: 'agent_custody' },
    });
    expect(promptsSent()).toEqual([]);
    identityKeys._setForTests(OPEN_IDENTITY);
    // A new document asks afresh; off the Agent's tab nothing asks.
    guest.emit('did-navigate');
    agentHolds = false;
    expect((await request(guest, 'safe_get', { key: 'k' })).result.json).toBe('1');
    expect(promptsSent()).toEqual([]);
  });

  test('the unlock prompt comes before the custody prompt', async () => {
    const guest = await add();
    identityKeys._setForTests({ ...OPEN_IDENTITY, locked: true });
    const pending = request(guest, 'safe_get', { key: 'k' });
    await new Promise((r) => setTimeout(r, 10));
    expect(promptsSent().map((p) => p.kind)).toEqual(['unlock']);
    identityKeys._setForTests(OPEN_IDENTITY);
    await answerPrompt({ outcome: 'allow' });
    expect(promptsSent().map((p) => p.kind)).toEqual(['unlock', 'custody-safe-read']);
    expect((await pending).result.json).toBe('1');
  });

  test('no safe:changed before the user allows safe reads', async () => {
    const guest = await add();
    live(guest);
    await request(guest, 'safe_subscribe');
    const touch = () => safeService.set({ key: KEY, realm: 'dev' }, { key: 'k', kind: 'json', data: Buffer.from('2') });
    touch();
    expect(eventsTo(guest, 'safe:changed')).toEqual([]);
    const pending = request(guest, 'safe_get', { key: 'k' });
    await answerPrompt({ outcome: 'allow' });
    await pending;
    touch();
    expect(eventsTo(guest, 'safe:changed')).toHaveLength(1);
  });

  test('no storage prompt: an over-allowance write is 4300 once allowed', async () => {
    const guest = await add();
    grants.setAllowance(KEY, 1);
    core._internals.setGestureProbe(() => Date.now());
    const pending = request(guest, 'files_write', { name: 'a.txt', data: 'hello', type: 'text/plain' });
    await answerPrompt({ outcome: 'allow' });
    expect((await pending).error).toMatchObject({ code: 4300, data: { reason: 'dapp_quota' } });
    expect(promptsSent().map((p) => p.kind)).toEqual(['custody-write']);
    core._internals.setGestureProbe(() => null);
  });
});

describe('a build’s release note (§4.2, §5.3, §5.7, §6.12, §10.4)', () => {
  const { signManifest } = require('./manifest-signature');
  const crypto = require('crypto');
  const serve = (manifest) => {
    fetchResponses[MANIFEST_URL] = { status: 200, body: MANIFEST_BYTES(manifest) };
  };
  const NOTE = { text: 'Fixes the export.\nYour notes are untouched.', url: 'https://example.org/notes/2' };

  test('shown on the update notice, its link “More from the author”, only when it is new; kept by the approval and shown on the details page', async () => {
    const guest = makeGuest(URL_CORE);
    await request(guest, 'dapp_getManifest');
    await addCore(guest, [{ id: 'files:own' }]);
    // Added with no note: none on the details page.
    expect((await handlers['dapps:get']({}, KEY)).releaseNote).toBeNull();

    // A build with a note: new, so the notice shows it under the host's heading.
    serve({ ...manifestV1, version: '2.0.0', releaseNote: NOTE });
    await recheck();
    expect(core.pendingModel(KEY)).toMatchObject({
      kind: 'update',
      releaseNote: { more: 'More from the author', ...NOTE },
    });
    expect(core.pendingModel(KEY).releaseNote).not.toHaveProperty('caution');
    // Until it is approved the details page speaks for the approved build.
    expect((await handlers['dapps:get']({}, KEY)).releaseNote).toBeNull();
    // No method hands the note to a page.
    expect(JSON.stringify((await request(guest, 'dapp_getManifest')).result)).not.toContain('export');
    expect(core.resolvePending(KEY, 'approve', []).applied).toBe(true);
    expect(rowsOf('change').filter((r) => r.event === 'update-approved')).toMatchObject([
      { detail: { fromVersion: '1.0.0', toVersion: '2.0.0', releaseNote: NOTE } },
    ]);
    expect((await handlers['dapps:get']({}, KEY)).releaseNote).toEqual(NOTE);

    // The next build keeps the same text (another address): not new, no block, nothing kept.
    serve({ ...manifestV1, version: '2.1.0', releaseNote: { text: NOTE.text } });
    await recheck();
    expect(core.pendingModel(KEY)).toMatchObject({ kind: 'update', toVersion: '2.1.0', releaseNote: null });
    core.resolvePending(KEY, 'approve', []);
    expect(rowsOf('change').filter((r) => r.event === 'update-approved')[1].detail).toEqual({
      fromVersion: '2.0.0',
      toVersion: '2.1.0',
    });
    // The approved build's note is still its own, with no address now.
    expect((await handlers['dapps:get']({}, KEY)).releaseNote).toEqual({ text: NOTE.text });

    // A change to the note alone is an update that asks for nothing.
    serve({ ...manifestV1, version: '2.1.0', releaseNote: { text: 'Second thoughts.' } });
    await recheck();
    const alone = core.pendingModel(KEY);
    // No address, so no link and no words for one.
    expect(alone.releaseNote).toEqual({ text: 'Second thoughts.' });
    expect([alone.addedRows, alone.removed]).toEqual([[], []]);
    core.resolvePending(KEY, 'approve', []);

    // A build with no note shows none, and the details page has none to show.
    serve({ ...manifestV1, version: '3.0.0' });
    await recheck();
    expect(core.pendingModel(KEY).releaseNote).toBeNull();
    core.resolvePending(KEY, 'approve', []);
    expect((await handlers['dapps:get']({}, KEY)).releaseNote).toBeNull();
  });

  test('the signing-key warning shows no note for a build signed by another key', async () => {
    const seedA = crypto.randomBytes(32);
    serve(signManifest(manifestV1, seedA));
    const guest = makeGuest(URL_CORE);
    await request(guest, 'dapp_getManifest');
    await addCore(guest, [{ id: 'files:own' }]);

    // Signed by another key, with a note: the host cannot say whose words they are.
    serve(signManifest({ ...manifestV1, version: '2.0.0', releaseNote: NOTE }, crypto.randomBytes(32)));
    await recheck();
    expect(core.pendingModel(KEY)).toMatchObject({ kind: 'key-change', releaseNote: null });
    // The two answers are the warning's own.
    expect(core.resolvePending(KEY, 'approve', [])).toEqual({ ok: false });
    expect(dappsStore.get(KEY).pending.kind).toBe('key-change');

    expect(core.resolvePending(KEY, 'readd')).toMatchObject({ ok: true });
    // Re-added: the new build is the record, and its note is the approved build's.
    expect((await handlers['dapps:get']({}, KEY)).releaseNote).toEqual(NOTE);
    expect(rowsOf('change').filter((r) => r.event === 'dapp-readded')[0].detail).not.toHaveProperty(
      'releaseNote'
    );
  });

  test('a signed dApp whose new build is unsigned: the warning shows no note either', async () => {
    serve(signManifest(manifestV1, crypto.randomBytes(32)));
    const guest = makeGuest(URL_CORE);
    await request(guest, 'dapp_getManifest');
    await addCore(guest, [{ id: 'files:own' }]);
    serve({ ...manifestV1, version: '2.0.0', releaseNote: { text: 'We lost the key.' } });
    await recheck();
    expect(core.pendingModel(KEY)).toMatchObject({
      kind: 'key-change',
      signed: false,
      releaseNote: null,
    });
  });

  test('a build that cannot be read shows no note', async () => {
    const guest = makeGuest(URL_CORE);
    await request(guest, 'dapp_getManifest');
    await addCore(guest, [{ id: 'files:own' }]);
    // An unknown key in the note makes the manifest invalid (§4.2).
    serve({ ...manifestV1, version: '2.0.0', releaseNote: { text: 'Hello', urgent: true } });
    await recheck();
    expect(core.pendingModel(KEY)).toMatchObject({ kind: 'invalid', releaseNote: null });
    expect(core.pendingModel(KEY).errors).toContain('releaseNote.urgent: unknown field');
  });

  test('a blank note makes the manifest invalid (§4.2)', async () => {
    const guest = makeGuest(URL_CORE);
    await request(guest, 'dapp_getManifest');
    await addCore(guest, [{ id: 'files:own' }]);
    serve({ ...manifestV1, version: '2.0.0', releaseNote: { text: ' \n ' } });
    await recheck();
    expect(core.pendingModel(KEY)).toMatchObject({ kind: 'invalid', releaseNote: null });
    expect(core.pendingModel(KEY).errors).toContain('releaseNote.text: must not be blank');
  });

  test('an author’s URL is opened only for the schemes of §4.2: no link on the notice, text on the details page', async () => {
    const guest = makeGuest(URL_CORE);
    await request(guest, 'dapp_getManifest');
    await addCore(guest, [{ id: 'files:own' }]);
    // The host's own pages, a local file and another program are never opened.
    serve({
      ...manifestV1,
      version: '2.0.0',
      homepage: 'freedom://settings',
      source: 'file:///etc/passwd',
      author: { name: 'A', url: 'vscode://open' },
      releaseNote: { text: 'Read this.', url: 'freedom://dapps/log' },
    });
    await recheck();
    // The notice has the words alone: the address is not written out and there is no link.
    expect(core.pendingModel(KEY).releaseNote).toEqual({ text: 'Read this.' });
    core.resolvePending(KEY, 'approve', []);
    const closed = await handlers['dapps:get']({}, KEY);
    expect(closed.opens).toEqual({ homepage: false, source: false, author: false, releaseNote: false });
    // The details page still has each address, to show as text.
    expect(closed).toMatchObject({
      homepage: 'freedom://settings',
      source: 'file:///etc/passwd',
      author: { url: 'vscode://open' },
      releaseNote: { url: 'freedom://dapps/log' },
    });

    // https, a dapp scheme and a Radicle source open; so does http, for this development dapp.
    serve({
      ...manifestV1,
      version: '3.0.0',
      homepage: 'bzz://c0ffee/',
      source: 'rad:z3gqcJUoA1n9HaHKufZs5FCSGazv5',
      author: { name: 'A', url: 'http://localhost:8080/me' },
      releaseNote: { text: 'And this.', url: 'https://example.org/notes/3' },
    });
    await recheck();
    expect(core.pendingModel(KEY).releaseNote).toEqual({
      text: 'And this.',
      url: 'https://example.org/notes/3',
      more: 'More from the author',
    });
    core.resolvePending(KEY, 'approve', []);
    expect((await handlers['dapps:get']({}, KEY)).opens).toEqual({
      homepage: true,
      source: true,
      author: true,
      releaseNote: true,
    });
    // A dapp with none of them opens none.
    serve({ ...manifestV1, version: '4.0.0' });
    await recheck();
    core.resolvePending(KEY, 'approve', []);
    expect((await handlers['dapps:get']({}, KEY)).opens).toEqual({
      homepage: false,
      source: false,
      author: false,
      releaseNote: false,
    });
  });
});

describe('data across a signing-key change (§5.7) and on the details page (§10.4)', () => {
  const { signManifest } = require('./manifest-signature');
  const crypto = require('crypto');

  test('a re-added dapp gets nothing; the previous build’s data is the user’s', async () => {
    const guest = makeGuest(URL_CORE);
    await request(guest, 'dapp_getManifest');
    await addCore(guest, [{ id: 'safe:store' }, { id: 'files:own' }]);
    await request(guest, 'safe_set', { key: 'k', json: '"old"' });
    await request(guest, 'files_write', { name: 'p.txt', data: 'p', type: 'text/plain', visibility: 'private' });
    await request(guest, 'files_write', { name: 's.txt', data: 's', type: 'text/plain' });
    fetchResponses[MANIFEST_URL].body = MANIFEST_BYTES(
      signManifest({ ...manifestV1, version: '2.0.0' }, crypto.randomBytes(32))
    );
    await recheck();
    expect(dappsStore.get(KEY).pending.kind).toBe('key-change');
    // Nothing moves until the user answers.
    expect(safeService.usage(KEY).count).toBe(1);
    expect(core.resolvePending(KEY, 'readd')).toMatchObject({ ok: true });
    await addCore(guest, [{ id: 'safe:store' }, { id: 'files:own' }]);
    expect((await request(guest, 'safe_get', { key: 'k' })).result).toEqual({ item: null });
    expect((await request(guest, 'files_list', { author: 'self' })).result.items).toEqual([]);
    const details = await handlers['dapps:get']({}, KEY);
    const section = (id) => details.sections.find((s) => s.id === id);
    expect(section('safe').held).toMatchObject([{ used: 5, count: 1 }]);
    expect(section('files').usage).toMatchObject({ heldUsed: 1, heldCount: 1, used: 0 });
    const list = await handlers['dapps:files-list']({});
    expect(list.items.map((f) => [f.author, f.name])).toEqual([['user', 's.txt']]);
    expect(list.held).toMatchObject([{ owner: KEY, name: 'p.txt' }]);
    // The user may delete it; removing the dapp takes the rest.
    await handlers['dapps:safe-delete-held']({}, { key: KEY, id: section('safe').held[0].id });
    expect(safeService.heldFor(KEY)).toEqual([]);
    expect(core.removeDapp(KEY).files).toMatchObject({ held: 1 });
  });

  test('a re-add that cannot set the old data aside does not happen', async () => {
    const guest = makeGuest(URL_CORE);
    await request(guest, 'dapp_getManifest');
    await addCore(guest, [{ id: 'safe:store' }]);
    await request(guest, 'safe_set', { key: 'k', json: '1' });
    fetchResponses[MANIFEST_URL].body = MANIFEST_BYTES(
      signManifest(manifestV1, crypto.randomBytes(32))
    );
    await recheck();
    const hold = jest.spyOn(safeService, 'hold').mockImplementation(() => {
      throw new Error('disk');
    });
    expect(core.resolvePending(KEY, 'readd').ok).toBe(false);
    hold.mockRestore();
    expect(dappsStore.get(KEY).pending.kind).toBe('key-change');
    expect(safeService.usage(KEY).count).toBe(1);
  });

  test('sections: registry order, what is declared, held or has data; unknown providers last', async () => {
    const guest = makeGuest(URL_CORE);
    fetchResponses[MANIFEST_URL].body = MANIFEST_BYTES({
      ...manifestV1,
      capabilities: {
        ...manifestV1.capabilities,
        chain: { read: { why: 'Reads a chain.' } },
      },
    });
    await request(guest, 'dapp_getManifest');
    await addCore(guest, [{ id: 'safe:store' }]);
    await request(guest, 'safe_set', { key: 'k', json: '"v"' });
    const details = () => handlers['dapps:get']({}, KEY);
    let d = await details();
    expect(d.sections.map((s) => s.id)).toEqual(['safe', 'files', 'swarm', 'chain']);
    const byId = Object.fromEntries(d.sections.map((s) => [s.id, s]));
    expect(byId.safe.rows).toMatchObject([{ id: 'safe:store', held: true, enabled: true }]);
    expect(byId.files.rows).toMatchObject([
      { id: 'files:own', held: false },
      { id: 'files:read', held: false },
    ]);
    expect(byId.chain).toMatchObject({
      name: 'chain',
      rows: [{ id: 'chain:read', ungrantable: true, why: 'Reads a chain.' }],
    });
    expect(byId.safe).toMatchObject({
      usage: { used: 3, count: 1 },
      locked: false,
      items: [{ key: 'k', kind: 'json', size: 3 }],
    });
    expect(byId.safe.items[0]).not.toHaveProperty('data');
    // Locked: the figures, not the keys.
    identityKeys._setForTests({ ...OPEN_IDENTITY, locked: true });
    d = await details();
    expect(d.sections[0]).toMatchObject({ items: null, locked: true, usage: { count: 1 } });
    identityKeys._setForTests(OPEN_IDENTITY);
    // Revoked and no longer declared: the section stays for its data.
    fetchResponses[MANIFEST_URL].body = MANIFEST_BYTES({
      ...manifestV1,
      version: '1.1.0',
      capabilities: { files: { own: { why: 'x' } } },
    });
    await recheck();
    core.resolvePending(KEY, 'approve', []);
    d = await details();
    expect(d.sections.map((s) => [s.id, s.rows.length])).toEqual([
      ['safe', 0],
      ['files', 1],
    ]);
    // The page's Delete.
    await handlers['dapps:safe-delete']({}, { key: KEY, name: 'k' });
    expect((await details()).sections.map((s) => s.id)).toEqual(['files']);
  });

  test('the explorer: every file with its realm; sealed, nothing at all', async () => {
    const guest = makeGuest(URL_CORE);
    await request(guest, 'dapp_getManifest');
    await addCore(guest, [{ id: 'files:own' }]);
    await request(guest, 'files_write', { name: 'a.txt', data: 'a', type: 'text/plain', visibility: 'private' });
    const list = await handlers['dapps:files-list']({});
    expect(list.items).toMatchObject([{ realm: 'dev', author: KEY, visibility: 'private' }]);
    expect(list.gone).toEqual({});
    // The page changes no mark: there is no channel for it.
    expect(handlers['dapps:files-set-visibility']).toBeUndefined();
    expect(handlers['dapps:files-set-visibility-many']).toBeUndefined();
    // §10.7: sealed, the unlock screen and nothing else: no figure either.
    identityKeys._setForTests({ ...OPEN_IDENTITY, sealed: true });
    const sealedList = await handlers['dapps:files-list']({});
    expect(sealedList).toEqual({ ok: false, sealed: true, state: 'sealed', items: [], held: [], gone: {} });
    expect(await handlers['dapps:summary']({})).toEqual({
      sealed: true,
      identity: { exists: true, locked: true, sealed: true },
    });
  });
});

describe('the dapp activity log and the session log (SPEC.md §6.12)', () => {
  const win = {
    id: 778,
    getType: () => 'window',
    isDestroyed: () => false,
    send: (c, p) => chromeSent.push([c, p]),
    on: () => {},
  };
  const add = async (caps = [{ id: 'safe:store' }, { id: 'files:own' }, { id: 'swarm:publish' }]) => {
    const guest = makeGuest(URL_CORE);
    await request(guest, 'dapp_getManifest');
    await addCore(guest, caps);
    chromeSent.length = 0;
    return guest;
  };

  test('a build check made before the first unlock is held and takes effect at it (§5.2)', async () => {
    const guest = await add();
    identityKeys._setForTests({ ...OPEN_IDENTITY, sealed: true });
    fetchResponses[MANIFEST_URL].body = MANIFEST_BYTES({ ...manifestV1, version: '1.1.0' });
    await recheck();
    // Held: no notice is raised, nothing is withdrawn and nothing is logged.
    expect(dappsStore.get(KEY).pending).toBeNull();
    expect(guest.send.mock.calls.filter(([, p]) => p.event === 'updatePending')).toEqual([]);
    // A call waits on the unlock; the notice is raised at it, before the call is answered.
    const pending = request(guest, 'files_write', { name: 'a.txt', data: 'hi', type: 'text/plain' });
    await new Promise((r) => setTimeout(r, 10));
    expect(promptsSent().at(-1)).toMatchObject({ kind: 'unlock' });
    identityKeys._setForTests(OPEN_IDENTITY);
    expect((await pending).error).toMatchObject({ code: 4100, data: { reason: 'update_pending' } });
    expect(dappsStore.get(KEY).pending).toMatchObject({ kind: 'update' });
    expect(filesService.userList('dev')).toEqual([]);
    // The session opened at that unlock: the notice is its first entry.
    expect(rowsOf('change').at(-1)).toMatchObject({
      event: 'notice-raised',
      by: 'host',
      detail: { kind: 'update', fromVersion: '1.0.0', toVersion: '1.1.0' },
    });
    expect(logOf(KEY)).toEqual([]);
    // A silent reconnect waits the same way and is refused the same way.
    core.resolvePending(KEY, 'approve', []);
    identityKeys._setForTests({ ...OPEN_IDENTITY, sealed: true });
    fetchResponses[MANIFEST_URL].body = MANIFEST_BYTES({ ...manifestV1, version: '1.2.0' });
    await recheck();
    guest.emit('did-navigate');
    const again = request(guest, 'dapp_requestCapabilities', {
      capabilities: [{ id: 'safe:store' }, { id: 'files:own' }, { id: 'swarm:publish' }],
    });
    await new Promise((r) => setTimeout(r, 10));
    identityKeys._setForTests(OPEN_IDENTITY);
    expect((await again).error).toMatchObject({ code: 4100, data: { reason: 'update_pending' } });
  });

  test('refused, failed and limited calls are entries; a call that never came to act is not', async () => {
    const guest = await add();
    // Rejected for its parameters, a missing grant or a pause: no entry.
    await request(guest, 'files_write', { name: '../x', data: 'x', type: 'text/plain' });
    await request(guest, 'files_read', { author: 'dev:other:8080', name: 'a.txt' });
    grants.setEnabled(KEY, false);
    await request(guest, 'files_write', { name: 'a.txt', data: 'x', type: 'text/plain' });
    grants.setEnabled(KEY, true);
    expect(logOf(KEY)).toEqual([]);
    await request(guest, 'files_write', { name: 'own.txt', data: 'x', type: 'text/plain' });
    // The rate limit: each recorded call it stops is counted, with no target.
    for (let i = 0; i < 620; i++) await request(guest, 'files_stat', { name: 'own.txt' });
    const limitedWrite = await request(guest, 'files_write', { name: 'b.txt', data: 'x', type: 'text/plain' });
    expect(limitedWrite.error).toMatchObject({ code: -32005 });
    await request(guest, 'files_write', { name: 'c.txt', data: 'x', type: 'text/plain' });
    core._internals.resetBudgets();
    const limited = logOf(KEY).find((e) => e.outcome === 'limited');
    expect(limited).toMatchObject({
      action: 'files_write',
      code: -32005,
      reason: 'rate_limited',
      count: 2,
    });
    expect(limited).not.toHaveProperty('target');
    expect(limited).not.toHaveProperty('via');
    // Reads of the dapp's own files were never recorded, limited or not.
    expect(logOf(KEY).filter((e) => e.action === 'files_stat')).toEqual([]);
  });

  test('on a tab Freedom Agent holds: `via: custody`, refusals too, seen from both sides', async () => {
    const guest = await add();
    agentHolds = true;
    const write = () => request(guest, 'files_write', { name: 'a.txt', data: 'hello', type: 'text/plain' });
    let pending = write();
    await answerPrompt({ outcome: 'deny' });
    expect((await pending).error).toMatchObject({ data: { reason: 'agent_custody' } });
    pending = write();
    await answerPrompt({ outcome: 'allow' });
    await pending;
    pending = request(guest, 'safe_set', { key: 'secret-name', json: '1' });
    await answerPrompt({ outcome: 'allow' });
    await pending;
    pending = request(guest, 'safe_get', { key: 'secret-name' });
    await answerPrompt({ outcome: 'deny' });
    await pending;
    const log = logOf(KEY).reverse();
    expect(log.map((e) => [e.action, e.target, e.via, e.outcome])).toEqual([
      ['files_write', 'a.txt', 'custody', 'refused'],
      ['files_write', 'a.txt', 'custody', 'ok'],
      ['safe_set', undefined, 'custody', 'ok'],
    ]);
    // The Agent's group for the stretch it held the tab holds the same entries
    // and the answer about safe reads.
    const [held] = rowsOf('agent-custody');
    expect(held.dapp).toMatchObject({ key: KEY, name: 'Fixture' });
    expect(held.entries.map((e) => [e.type, e.action || e.event, e.outcome])).toEqual([
      ['dapp', 'files_write', 'refused'],
      ['dapp', 'files_write', 'ok'],
      ['dapp', 'safe_set', 'ok'],
      ['agent', 'safe-read', 'refused'],
    ]);
    expect(JSON.stringify(activity.currentSession())).not.toContain('secret-name');
    // Its calls were answered under custody: the Agent was the one using the dapp.
    expect(rowsOf('visit').map((v) => [v.by, v.actions])).toEqual([['agent', 3]]);
    expect(activity.dappActivity(KEY)[0]).toMatchObject({ by: 'agent' });
    // Released and taken again is another stretch.
    agentEpoch++;
    pending = write();
    await answerPrompt({ outcome: 'allow' });
    await pending;
    expect(rowsOf('agent-custody')).toHaveLength(2);
  });

  test('a visit says who was using the dapp: the user, or Freedom Agent on a tab it holds', async () => {
    const storedVisits = () =>
      activity
        .exportLines()
        .map((l) => JSON.parse(l))
        .filter((l) => l.type === 'visit');
    const relinquished = () => rowsOf('change').filter((r) => r.event === 'capability-relinquished');
    // The user's: its call ran under the dapp's grant, and a capability the
    // dapp gives up in it has the user as its actor too.
    const guest = await add();
    await request(guest, 'safe_set', { key: 'k', json: '1' });
    await request(guest, 'dapp_relinquish', { capabilities: ['swarm:publish'] });
    const [first] = rowsOf('visit');
    expect(first).toMatchObject({ by: 'user', actions: 1 });
    expect(relinquished()).toMatchObject([{ by: 'dapp', visit: first.id, visitBy: 'user' }]);
    expect(activity.dappActivity(KEY)[0]).toMatchObject({ by: 'user' });
    // The Agent takes hold of the tab: the user's visit ends there and
    // another begins, the Agent's. No visit is both (§6.12).
    agentHolds = true;
    const write = request(guest, 'files_write', { name: 'a.txt', data: 'hello', type: 'text/plain' });
    await answerPrompt({ outcome: 'allow' });
    await write;
    const second = rowsOf('visit').at(-1);
    expect(second.id).not.toBe(first.id);
    expect(rowsOf('visit')).toMatchObject([
      { id: first.id, by: 'user', actions: 1, end: expect.any(Number) },
      { id: second.id, by: 'agent', actions: 1, end: null },
    ]);
    // What happened in the user's visit stays the user's.
    expect(relinquished()).toMatchObject([{ visit: first.id, visitBy: 'user' }]);
    expect(activity.dappActivity(KEY).map((v) => v.by).sort()).toEqual(['agent', 'user']);
    expect(storedVisits().map((v) => v.agent)).toEqual([undefined, true]);

    // Another document, opened on a tab the Agent holds: the visit keeps that
    // (`agent: true`), and is the Agent's before any call is answered.
    guest.emit('did-navigate');
    await request(guest, 'dapp_relinquish', { capabilities: ['files:own'] });
    const held = rowsOf('visit').at(-1);
    expect(held.id).not.toBe(second.id);
    expect(held).toMatchObject({ by: 'agent', actions: 0 });
    expect(relinquished().at(-1)).toMatchObject({ by: 'dapp', visit: held.id, visitBy: 'agent' });
    expect(storedVisits().map((v) => v.agent)).toEqual([undefined, true, true]);
    // Released: the Agent's visit ends there, and the user's next call is in a visit of its own.
    agentHolds = false;
    await request(guest, 'safe_set', { key: 'k', json: '2' });
    const after = rowsOf('visit').at(-1);
    expect(after.id).not.toBe(held.id);
    expect(after).toMatchObject({ by: 'user', actions: 1, end: null });
    expect(rowsOf('visit').find((v) => v.id === held.id)).toMatchObject({
      by: 'agent',
      actions: 0,
      end: expect.any(Number),
    });
    expect(relinquished().at(-1)).toMatchObject({ visit: held.id, visitBy: 'agent' });
    expect(storedVisits().map((v) => v.agent)).toEqual([undefined, true, true, undefined]);
  });

  test('a hold that begins or ends splits the visit at that moment, with no call needed', async () => {
    const guest = await add();
    await request(guest, 'safe_set', { key: 'k', json: '1' });
    const [first] = rowsOf('visit');
    expect(holdListeners).toHaveLength(1);
    agentHolds = true;
    holdListeners[0](guest, true);
    const [, second] = rowsOf('visit');
    expect(rowsOf('visit')).toMatchObject([
      { id: first.id, by: 'user', actions: 1, end: expect.any(Number) },
      { by: 'agent', actions: 0, end: null },
    ]);
    agentHolds = false;
    holdListeners[0](guest, false);
    expect(rowsOf('visit')).toMatchObject([
      { id: first.id, by: 'user' },
      { id: second.id, by: 'agent', actions: 0, end: expect.any(Number) },
      { by: 'user', actions: 0, end: null },
    ]);
    // Told of a tab that has no visit, or of nothing new: nothing changes.
    holdListeners[0](guest, false);
    holdListeners[0](makeGuest('https://elsewhere.example/'), true);
    expect(rowsOf('visit')).toHaveLength(3);
  });

  test('a per-call prompt of a shipped provider that the user refused is reported by the chrome', async () => {
    const guest = await add();
    const { webContents } = require('electron');
    const fromId = webContents.fromId;
    webContents.fromId = () => guest;
    jest.doMock('../swarm/swarm-provider-ipc', () => ({
      activityShape: (method, params) =>
        method === 'swarm_writeFeedEntry' ? { target: params.name, size: 9 } : null,
    }));
    try {
      const report = (sender, method) =>
        handlers['dapps:shipped-refused'](
          { sender },
          { tabWebContentsId: 42, provider: 'swarm', method, params: { name: 'notes' } }
        );
      expect(await report(guest.hostWebContents, 'swarm_writeFeedEntry')).toBe(true);
      // A method the log does not record, another window, another provider: nothing.
      expect(await report(guest.hostWebContents, 'swarm_getCapabilities')).toBe(false);
      expect(await report({ id: -1 }, 'swarm_writeFeedEntry')).toBe(false);
      expect(
        await handlers['dapps:shipped-refused'](
          { sender: guest.hostWebContents },
          { tabWebContentsId: 42, provider: 'wallet', method: 'x' }
        )
      ).toBe(false);
    } finally {
      webContents.fromId = fromId;
      jest.dontMock('../swarm/swarm-provider-ipc');
    }
    const log = logOf(KEY);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      provider: 'swarm',
      action: 'swarm_writeFeedEntry',
      target: 'notes',
      via: 'prompt',
      outcome: 'refused',
    });
    expect(log[0]).not.toHaveProperty('size');
  });

  test('change entries: what the user and the host did, and a dapp\'s own relinquishment', async () => {
    const guest = await add();
    await request(guest, 'safe_set', { key: 'k', json: '1' });
    await handlers['dapps:set-capability-enabled']({ sender: win }, { key: KEY, id: 'files:own', enabled: false });
    await handlers['dapps:set-capability-enabled']({ sender: win }, { key: KEY, id: 'files:own', enabled: true });
    await handlers['dapps:set-always-allow']({ sender: win }, { key: KEY, id: 'swarm:publish', on: true });
    // Setting what is already set makes no entry.
    await handlers['dapps:set-always-allow']({ sender: win }, { key: KEY, id: 'swarm:publish', on: true });
    await handlers['dapps:files-set-allowance']({ sender: win }, { key: KEY, bytes: 2 * 1024 ** 3 });
    await handlers['dapps:files-set-pool-cap']({ sender: win }, 16 * 1024 ** 3);
    await handlers['dapps:safe-delete']({ sender: win }, { key: KEY, name: 'k' });
    await handlers['dapps:set-agent-access']({ sender: win }, { read: { enabled: true } });
    await request(guest, 'dapp_relinquish', { capabilities: ['swarm:publish'] });
    await handlers['dapps:revoke']({ sender: win }, { key: KEY, ids: ['files:own'] });
    settingsListeners.forEach((fn) => fn({ dappsDeveloperRealm: false }, { dappsDeveloperRealm: true }));
    settingsListeners.forEach((fn) => fn({ dappsDeveloperRealm: true }, { dappsDeveloperRealm: false }));
    expect(rowsOf('change').map((r) => [r.event, r.by, r.detail])).toEqual([
      ['dapp-added', 'user', { capabilities: ['safe:store', 'files:own', 'swarm:publish'] }],
      ['capability-paused', 'user', { id: 'files:own' }],
      ['capability-resumed', 'user', { id: 'files:own' }],
      ['always-allow', 'user', { id: 'swarm:publish', on: true }],
      ['allowance-changed', 'user', { from: 1024 ** 3, to: 2 * 1024 ** 3, prompt: false }],
      ['pool-cap-changed', 'user', { from: 8 * 1024 ** 3, to: 16 * 1024 ** 3 }],
      ['safe-deleted', 'user', { what: 'value' }],
      ['capability-relinquished', 'dapp', { capabilities: ['swarm:publish'] }],
      ['capability-revoked', 'user', { capabilities: ['files:own'] }],
      ['developer-setting', 'user', { on: false }],
      ['developer-setting', 'user', { on: true }],
    ]);
    expect(rowsOf('agent')).toMatchObject([{ event: 'switch', detail: { switch: 'read', on: true } }]);
    // A sheet declined by the user, for an added dapp only.
    const ask = request(guest, 'dapp_requestCapabilities', { capabilities: [{ id: 'files:read' }] });
    await answerPrompt({ outcome: 'deny' });
    await ask;
    expect(rowsOf('change').at(-1)).toMatchObject({
      event: 'sheet-declined',
      detail: { capabilities: ['files:read'] },
    });
    const stranger = makeGuest('http://other.localhost:8080/');
    fetchResponses['http://other.localhost:8080/freedom-manifest.json'] = fetchResponses[MANIFEST_URL];
    await request(stranger, 'dapp_getManifest');
    const refused = request(stranger, 'dapp_requestCapabilities', { capabilities: [{ id: 'files:own' }] });
    await answerPrompt({ outcome: 'deny' });
    await refused;
    expect(JSON.stringify(activity.currentSession())).not.toContain('dev:other');
    // No entry names the safe key.
    expect(JSON.stringify(activity.currentSession())).not.toContain('"k"');
  });

  test("Clear on a details page empties that list only; Clear on the log page deletes the store", async () => {
    const guest = await add();
    const write = (name) => request(guest, 'files_write', { name, data: 'x', type: 'text/plain' });
    await write('a.txt');
    expect((await handlers['dapps:get']({}, KEY)).activity[0].entries).toHaveLength(1);
    const real = Date.now;
    let now = real() + 5000;
    Date.now = () => now;
    try {
      expect(await handlers['dapps:clear-activity']({}, KEY)).toBe(true);
      now += 1000;
      expect((await handlers['dapps:get']({}, KEY)).activity.flatMap((v) => v.entries)).toEqual([]);
      // The entries stay in the session log, and no entry folds across the clear.
      await write('a.txt');
      expect(rowsOf('visit')[0].entries.map((e) => e.count || 1)).toEqual([1, 1]);
      expect((await handlers['dapps:get']({}, KEY)).activity[0].entries).toHaveLength(1);
      expect(changeEvents().at(-1)).toBe('activity-cleared');
      const session = await handlers['dapps:log-session']({});
      expect(session.rows.find((r) => r.kind === 'visit').dapp).toMatchObject({
        key: KEY,
        added: true,
        realm: 'dev',
      });
      expect((await handlers['dapps:log-clear']({})).ok).toBe(true);
      const cleared = await handlers['dapps:log-sessions']({});
      expect(cleared).toHaveLength(1);
      expect(cleared[0].rows).toEqual([expect.objectContaining({ kind: 'change', event: 'log-cleared' })]);
      // The next call opens a visit in the new store.
      await write('b.txt');
      expect(rowsOf('visit')).toHaveLength(1);
      expect(rowsOf('visit')[0].entries[0].target).toBe('b.txt');
    } finally {
      Date.now = real;
    }
  });

  test("Wipe dev data deletes the development realm's entries too (§10.8)", async () => {
    const guest = await add();
    await request(guest, 'files_write', { name: 'a.txt', data: 'x', type: 'text/plain' });
    expect(JSON.stringify(activity.currentSession())).toContain(KEY);
    await handlers['dapps:wipe-dev']({});
    expect(JSON.stringify(activity.currentSession())).not.toContain(KEY);
    expect(rowsOf('change')).toMatchObject([{ event: 'dev-wiped', detail: { dapps: 1 } }]);
  });
});

describe('dapp_fetch on a web3:// origin (§7.14)', () => {
  const WEB3 = 'web3://0x1111111111111111111111111111111111111111/';
  beforeEach(() => {
    fetchCalls.length = 0;
    core._internals.resetBudgets();
  });

  test('a redirect is handed back as it came, never followed', async () => {
    const guest = makeGuest(WEB3);
    fetchResponses[`${WEB3}go`] = {
      status: 302,
      headers: { Location: 'http://127.0.0.1:1633/bzz/x', 'Set-Cookie': 'a=b' },
      body: Buffer.alloc(0),
    };
    const r = await request(guest, 'dapp_fetch', { url: `${WEB3}go` });
    expect(r.error).toBeUndefined();
    expect(r.result.status).toBe(302);
    expect(r.result.headers.location).toBe('http://127.0.0.1:1633/bzz/x');
    // The cookie header never reaches the page; the fetch asked for no following.
    expect(r.result.headers['set-cookie']).toBeUndefined();
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0].init.redirect).toBe('manual');
    expect(fetchCalls.some((c) => c.url.startsWith('http:'))).toBe(false);
  });

  test('a body over the size limit is -32602 payload_too_large with data.limit', async () => {
    const guest = makeGuest(WEB3);
    const limit = 50 * 1024 * 1024;
    fetchResponses[`${WEB3}big`] = {
      status: 200,
      headers: { 'Content-Length': String(limit + 1) },
      body: Buffer.alloc(0),
    };
    const r = await request(guest, 'dapp_fetch', { url: `${WEB3}big` });
    expect(r.error).toMatchObject({
      code: -32602,
      data: { reason: 'payload_too_large', limit },
    });
  });

  test('only dweb schemes are fetchable; a web3 target has a budget of 30 per minute', async () => {
    const guest = makeGuest(WEB3);
    expect((await request(guest, 'dapp_fetch', { url: 'https://example.com/' })).error).toMatchObject({
      code: -32602,
      data: { reason: 'invalid_params' },
    });
    fetchResponses[`${WEB3}d.json`] = { status: 200, headers: {}, body: Buffer.from('{}') };
    for (let i = 0; i < 30; i++) {
      expect((await request(guest, 'dapp_fetch', { url: `${WEB3}d.json` })).result.status).toBe(200);
    }
    const over = await request(guest, 'dapp_fetch', { url: `${WEB3}d.json` });
    expect(over.error.code).toBe(-32005);
    expect(over.error.data.retryAfterMs).toBeGreaterThan(0);
  });

  test('dapp_fetch is absent on every other origin', async () => {
    const guest = makeGuest('http://core.localhost:8080/');
    expect((await request(guest, 'dapp_fetch', { url: `${WEB3}x` })).error.code).toBe(4200);
  });
});

describe('the state of a tab, the two screens and the pane (SPEC.md §10.1, §10.2, §10.7)', () => {
  const KEY = 'dev:core:8080';
  const DESC = { key: KEY, scheme: 'dev', realm: 'dev', origin: 'http://core.localhost:8080/' };
  const electron = require('electron');
  let guest;
  const siteState = () => handlers['dapps:site-state']({}, guest.id);
  const stateId = async () => (await siteState()).state.id;
  const listRow = async () => (await handlers['dapps:summary']({})).dapps[0];

  beforeEach(() => {
    guest = makeGuest('http://core.localhost:8080/');
    electron.webContents.fromId = (id) => (id === guest.id ? guest : null);
    electron.webContents.getAllWebContents = () => [guest];
  });
  afterEach(() => {
    electron.webContents.fromId = () => null;
    electron.webContents.getAllWebContents = () => [];
    shipped.providerStatuses.mockImplementation(() => ({
      swarm: { status: 'available' },
      radicle: { status: 'available' },
    }));
  });

  test('a tab is in exactly one state, the first true row of the table, with its colour, label, helper and action', async () => {
    // Any other site: grey, and no label in the address bar (kind none).
    electron.webContents.fromId = () => makeGuest('https://example.com/');
    expect(await siteState()).toEqual({
      kind: 'none',
      state: {
        id: 'not-a-dapp',
        colour: 'grey',
        label: 'Not a dApp',
        helper: null,
        action: null,
        actionLabel: null,
      },
    });
    electron.webContents.fromId = (id) => (id === guest.id ? guest : null);

    // A dapp that is not added: yellow, Not connected, Add.
    expect((await siteState()).state).toEqual({
      id: 'not-connected',
      colour: 'yellow',
      label: 'Not connected',
      helper: 'Add this dApp to connect it.',
      action: 'add',
      actionLabel: 'Add',
    });
    // A dapp scheme or dev origin with no valid manifest: grey, though it has the label.
    const bare = makeGuest('http://bare.localhost:8080/');
    electron.webContents.fromId = () => bare;
    expect(await siteState()).toMatchObject({ kind: 'not-dapp', state: { id: 'not-a-dapp', colour: 'grey' } });
    electron.webContents.fromId = (id) => (id === guest.id ? guest : null);

    // Without an identity every dapp is orange, Identity needed.
    identityKeys._setForTests({ exists: false, sealed: true, locked: true });
    expect((await siteState()).state).toMatchObject({
      id: 'identity-needed',
      colour: 'orange',
      label: 'Identity needed',
      helper: null,
      action: null,
    });
    identityKeys._setForTests(OPEN_IDENTITY);

    // Its sheet waiting is a prompt: orange, Action required, Show.
    const pending = request(guest, 'dapp_requestCapabilities', {
      capabilities: [{ id: 'files:own' }, { id: 'swarm:publish' }],
    });
    await new Promise((r) => setTimeout(r, 10));
    expect((await siteState()).state).toMatchObject({
      id: 'action-required',
      colour: 'orange',
      label: 'Action required',
      helper: 'Answer this dApp’s request.',
      action: 'show',
    });
    const [, prompt] = chromeSent[chromeSent.length - 1];
    await handlers['dapps:prompt-answer']({}, {
      token: prompt.token,
      answer: {
        outcome: 'add',
        rows: [
          { id: 'files:own', ticked: true },
          { id: 'swarm:publish', ticked: true },
        ],
      },
    });
    await pending;

    // Added and connected: purple, no helper line, no action.
    expect((await siteState()).state).toEqual({
      id: 'connected',
      colour: 'purple',
      label: 'Connected',
      helper: null,
      action: null,
      actionLabel: null,
    });
    expect(await listRow()).toMatchObject({
      key: KEY,
      realm: 'dev',
      connected: true,
      state: { id: 'connected', colour: 'purple', label: 'Connected' },
    });

    // Paused: yellow; Freedom Agent holding the tab does not show over a pause…
    await handlers['dapps:set-enabled']({}, { key: KEY, enabled: false });
    agentHolds = true;
    expect((await siteState()).state).toMatchObject({
      id: 'paused',
      colour: 'yellow',
      helper: 'Click the play button to resume.',
      action: null,
    });
    expect((await listRow()).state).toMatchObject({ id: 'paused', colour: 'yellow' });
    // …and shows once it is connected again: blue.
    await handlers['dapps:set-enabled']({}, { key: KEY, enabled: true });
    expect((await siteState()).state).toMatchObject({ id: 'agent', colour: 'blue', label: 'Agent in control', helper: null });
    expect((await listRow()).state).toMatchObject({ id: 'agent', colour: 'blue' });

    // A provider it holds a grant under is unavailable: red, over the Agent's blue.
    shipped.providerStatuses.mockImplementation(() => ({
      swarm: { status: 'unavailable', reason: 'disabled' },
      radicle: { status: 'unavailable', reason: 'profile-disabled' },
    }));
    expect((await siteState()).state).toMatchObject({
      id: 'provider-unavailable',
      colour: 'red',
      label: 'Provider unavailable',
      helper: 'Swarm isn’t running.',
      action: null,
    });
    agentHolds = false;
    shipped.providerStatuses.mockImplementation(() => ({
      swarm: { status: 'available' },
      radicle: { status: 'unavailable', reason: 'profile-disabled' },
    }));
    // A provider it holds nothing under does not count.
    expect(await stateId()).toBe('connected');

    // An update notice: orange, Review; the manifest gone: red, no action.
    fetchResponses['http://core.localhost:8080/freedom-manifest.json'] = {
      status: 200,
      body: MANIFEST_BYTES({ ...manifestV1, version: '1.1.0' }),
    };
    await core._internals.checkSite(DESC, guest.session, { force: true });
    expect((await siteState()).state).toMatchObject({
      id: 'update-waiting',
      colour: 'orange',
      label: 'Update waiting',
      helper: 'Review changes to the dApp.',
      action: 'review',
    });
    expect((await listRow()).state).toMatchObject({ id: 'update-waiting', colour: 'orange' });
    // Paused under an update notice: the notice is the earlier row.
    await handlers['dapps:set-enabled']({}, { key: KEY, enabled: false });
    expect(await stateId()).toBe('update-waiting');
    await handlers['dapps:set-enabled']({}, { key: KEY, enabled: true });
    delete fetchResponses['http://core.localhost:8080/freedom-manifest.json'];
    await core._internals.checkSite(DESC, makeSession(), { force: true });
    expect((await siteState()).state).toEqual({
      id: 'error-reading',
      colour: 'red',
      label: 'Error reading this dApp',
      helper: 'Review the update that failed.',
      action: 'review',
      actionLabel: 'Review',
    });
    expect((await listRow()).state).toMatchObject({ id: 'error-reading', colour: 'red' });

    // Before the first unlock an added dapp is Locked, whatever else is true of it.
    identityKeys._setForTests({ ...OPEN_IDENTITY, sealed: true });
    expect((await siteState()).state).toMatchObject({
      id: 'locked',
      colour: 'orange',
      label: 'Locked',
      helper: null,
      action: null,
    });
    // And with no identity at all, Identity needed comes first.
    identityKeys._setForTests({ exists: false, sealed: true, locked: true });
    expect(await stateId()).toBe('identity-needed');
  });

  test('a manifest that needs a newer specification: red, Update Freedom, with the figure', async () => {
    fetchResponses['http://core.localhost:8080/freedom-manifest.json'] = {
      status: 200,
      body: MANIFEST_BYTES({ ...manifestV1, minSpecVersion: '99' }),
    };
    await addCore(guest, [{ id: 'files:own' }]);
    expect((await siteState()).state).toEqual({
      id: 'update-freedom',
      colour: 'red',
      label: 'Update Freedom',
      helper: 'Requires Freedom BrowserSpec v99.',
      action: null,
      actionLabel: null,
    });
    expect((await listRow()).state).toMatchObject({ id: 'update-freedom', colour: 'red' });
  });

  test('away from its tab: an added dapp open in no tab with nothing else true of it has no mark', async () => {
    await addCore(guest, [{ id: 'files:own' }]);
    expect((await listRow()).state).toMatchObject({ id: 'connected' });
    electron.webContents.getAllWebContents = () => [];
    expect(await listRow()).toMatchObject({ connected: false, state: null });
    // A launcher tile carries the same mark (§10.3).
    expect((await handlers['dapps:list']({}))[0].state).toBeNull();
    await handlers['dapps:set-enabled']({}, { key: KEY, enabled: false });
    expect((await listRow()).state).toEqual({ id: 'paused', colour: 'yellow', label: 'Paused' });
    expect((await handlers['dapps:list']({}))[0].state).toMatchObject({ id: 'paused' });
  });

  test('the Summary is three figures; dev dapps sit in the list and out of the figures (§10.2, §10.8)', async () => {
    await addCore(guest, [{ id: 'files:own' }]);
    await request(guest, 'files_write', { name: 'a.txt', data: 'hello', type: 'text/plain' });
    const s = await handlers['dapps:summary']({});
    expect(s).toMatchObject({
      added: 0,
      safeTotal: 0,
      poolUsed: 0,
      poolCap: 8 * 1024 ** 3,
      dev: { count: 1, poolUsed: 5, poolCount: 1, safeUsed: 0, used: 5 },
      dismissedNotes: [],
      settings: { developerRealm: true },
    });
    expect(s.dapps).toEqual([expect.objectContaining({ key: KEY, realm: 'dev' })]);
    // No paused or update counts: the list's dots say those.
    expect(s).not.toHaveProperty('paused');
    expect(s).not.toHaveProperty('pendingUpdates');
    // freedom://files has the development pool's usage beside the pool's.
    expect((await handlers['dapps:files-list']({})).devSummary).toMatchObject({
      count: 1,
      poolUsed: 5,
      poolCount: 1,
    });
  });

  test('no identity is a screen: no list, figure or control is reachable, the narrowing ones included (§10.7)', async () => {
    await addCore(guest, [{ id: 'files:own' }]);
    identityKeys._setForTests({ exists: false, sealed: true, locked: true });
    const page = { sender: { getType: () => 'webview' } };
    // The pane draws the create identity screen from this and nothing else.
    expect(await handlers['dapps:summary']({})).toEqual({
      noIdentity: true,
      sealed: false,
      identity: { exists: false, locked: true, sealed: true },
    });
    // The pages ask this first, and get nothing after it.
    expect(await handlers['dapps:identity-state'](page)).toEqual({
      exists: false,
      locked: true,
      sealed: true,
    });
    expect(await handlers['dapps:list'](page)).toEqual([]);
    expect(await handlers['dapps:get'](page, KEY)).toBeNull();
    expect(await handlers['dapps:pending-model'](page, KEY)).toBeNull();
    expect(await handlers['dapps:log-session'](page)).toBeNull();
    expect(await handlers['dapps:log-sessions'](page)).toEqual([]);
    expect(await handlers['dapps:files-list'](page)).toEqual({
      ok: false,
      noIdentity: true,
      state: 'no-identity',
      items: [],
      held: [],
      gone: {},
    });
    const refusedNoIdentity = { ok: false, refused: 'no_identity', noIdentity: true };
    for (const [channel, args] of [
      ['dapps:set-enabled', { key: KEY, enabled: false }],
      ['dapps:set-capability-enabled', { key: KEY, id: 'files:own', enabled: false }],
      ['dapps:revoke', { key: KEY, ids: ['files:own'] }],
      ['dapps:remove', { key: KEY }],
      ['dapps:wipe-dev', undefined],
      ['dapps:set-agent-access', { read: { enabled: false } }],
      ['dapps:files-set-pool-cap', 4 * 1024 ** 3],
      ['dapps:log-clear', undefined],
      ['dapps:clear-activity', KEY],
    ])
      expect(await handlers[channel](page, args)).toEqual(refusedNoIdentity);
    // Nothing was changed behind the screen: what a deleted vault left is still there.
    expect(dappsStore.get(KEY)).toBeTruthy();
    expect(grants.getGrant(KEY)).toMatchObject({ enabled: true });
    expect(grants.getGrant(KEY).capabilities.map((c) => c.id)).toEqual(['files:own']);
    // The chrome still gets the added keys for the shipped prompt screens.
    expect(await handlers['dapps:list']({})).toHaveLength(1);
    // The indicator's state is unchanged by the screen: orange on a dapp.
    expect(await stateId()).toBe('identity-needed');
    // Once an identity exists it is all listed again.
    identityKeys._setForTests(OPEN_IDENTITY);
    const s = await handlers['dapps:summary']({});
    expect(s.noIdentity).toBeUndefined();
    expect(s.dapps.map((d) => d.key)).toEqual([KEY]);
    expect(await handlers['dapps:get'](page, KEY)).toMatchObject({ key: KEY });
  });

  test("Create identity on a page's screen asks the page's window for the onboarding (§10.7)", async () => {
    identityKeys._setForTests({ exists: false, sealed: true, locked: true });
    const page = makeGuest('file:///pages/dapps.html');
    chromeSent.length = 0;
    const pending = handlers['dapps:request-identity']({ sender: page });
    await new Promise((r) => setTimeout(r, 10));
    expect(chromeSent[chromeSent.length - 1]).toEqual([
      'dapps:prompt',
      expect.objectContaining({ kind: 'create-identity', model: { name: 'dApps', surface: true } }),
    ]);
    // Closed unfinished: still no identity, and the page keeps its screen.
    await handlers['dapps:prompt-answer']({}, {
      token: chromeSent[chromeSent.length - 1][1].token,
      answer: { outcome: 'dismissed' },
    });
    expect(await pending).toEqual({ exists: false, locked: true, sealed: true, refused: 'no_identity' });
    // With an identity there is nothing to ask.
    identityKeys._setForTests(OPEN_IDENTITY);
    chromeSent.length = 0;
    expect(await handlers['dapps:request-identity']({ sender: page })).toEqual({
      ...OPEN_IDENTITY,
      refused: null,
    });
    expect(chromeSent).toHaveLength(0);
  });

  test('dismissed standing notes are kept per profile and restored together', async () => {
    expect(await handlers['dapps:notes']({})).toEqual([]);
    expect(await handlers['dapps:dismiss-note']({}, 'permissions-settings')).toEqual([
      'permissions-settings',
    ]);
    expect((await handlers['dapps:summary']({})).dismissedNotes).toEqual(['permissions-settings']);
    expect(await handlers['dapps:restore-notes']({})).toEqual([]);
    expect(await handlers['dapps:notes']({})).toEqual([]);
  });
});

describe('the sheet, the notices and the prompts drawn in the pane (the agreed mocks, stage 2)', () => {
  const electron = require('electron');
  const KEY = 'dev:core:8080';
  const URL = 'http://core.localhost:8080/freedom-manifest.json';
  const DESC = { key: KEY, scheme: 'dev', realm: 'dev', origin: 'http://core.localhost:8080/' };
  let guest;
  const serve = (manifest) => {
    fetchResponses[URL] = { status: 200, body: MANIFEST_BYTES(manifest) };
  };
  const check = () => core._internals.checkSite(DESC, makeSession(), { force: true });
  const lastPrompt = () => chromeSent.at(-1)[1];
  /** Answers the prompt on screen as the window that drew it. */
  const answer = async (value) => {
    await new Promise((r) => setTimeout(r, 10));
    const prompt = lastPrompt();
    await handlers['dapps:prompt-answer'](
      { sender: guest.hostWebContents },
      { token: prompt.token, answer: value }
    );
    return prompt;
  };
  const held = () =>
    Object.fromEntries(grants.getGrant(KEY).capabilities.map((c) => [c.id, c.alwaysAllow]));

  beforeEach(() => {
    guest = makeGuest('http://core.localhost:8080/');
    electron.webContents.fromId = (id) => (id === guest.id ? guest : null);
    electron.webContents.getAllWebContents = () => [guest];
  });
  afterEach(() => {
    electron.webContents.fromId = () => null;
    electron.webContents.getAllWebContents = () => [];
  });

  test('a later sheet lists every held row, on; one switched off is revoked on the answer, one left on keeps its auto-approve', async () => {
    await addCore(guest, [{ id: 'files:own' }, { id: 'swarm:publish' }]);
    grants.setAlwaysAllow(KEY, 'swarm:publish', true);
    shipped.projectGrants.mockClear();
    const pending = request(guest, 'dapp_requestCapabilities', { capabilities: [{ id: 'files:read' }] });
    const prompt = await answer({
      outcome: 'add',
      rows: [
        { id: 'files:own', ticked: false },
        { id: 'swarm:publish', ticked: true },
        { id: 'files:read', ticked: true },
      ],
    });
    // Rows the request did not name are on the sheet too: it shows what the dapp holds.
    expect(prompt.model.rows.map((r) => [r.id, r.group, r.on])).toEqual([
      ['files:own', 'existing', true],
      ['swarm:publish', 'existing', true],
      ['files:read', 'requested', true],
    ]);
    await pending;
    expect(held()).toEqual({ 'swarm:publish': true, 'files:read': false });
    expect(shipped.revokeProjected).toHaveBeenCalledWith(KEY, ['files:own'], {
      remainingIds: ['swarm:publish'],
    });
    // The held row was not written again; only the new one was.
    expect(shipped.projectGrants).toHaveBeenCalledTimes(1);
    expect(shipped.projectGrants.mock.calls[0][1].map((r) => r.id)).toEqual(['files:read']);
    expect(changeEvents()).toEqual(expect.arrayContaining(['capability-revoked', 'capability-granted']));
  });

  test('the update notice: requested rows start on, and OK grants the ones left on', async () => {
    await addCore(guest, [{ id: 'files:own' }]);
    serve({
      ...manifestV1,
      version: '2.0.0',
      capabilities: {
        files: { own: { why: 'Keeps data.' } },
        swarm: { feeds: { why: 'Feeds.' } },
        radicle: { node: { why: 'Seeds.' } },
      },
    });
    await check();
    const model = core.pendingModel(KEY);
    expect(model.addedRows.map((r) => [r.id, r.on, r.why])).toEqual([
      ['swarm:feeds', true, 'Feeds.'],
      ['radicle:node', true, 'Seeds.'],
    ]);
    expect(model.removed.map((r) => r.id).sort()).toEqual(['files:read', 'safe:store', 'swarm:publish']);
    // The notice as drawn, with one row switched off before OK.
    const rows = model.addedRows.map((r) => ({ id: r.id, ticked: r.id === 'radicle:node' ? false : r.on }));
    expect(core.resolvePending(KEY, 'approve', rows).applied).toBe(true);
    expect(held()).toEqual({ 'files:own': false, 'swarm:feeds': false });
  });

  test('a row of a provider this host does not have: tagged Other, off and locked, never granted', async () => {
    serve({
      ...manifestV1,
      capabilities: {
        files: { own: { why: 'Keeps data.' } },
        nostr: { relay: { why: 'Posts.' } },
      },
    });
    const pending = request(guest, 'dapp_requestCapabilities', { capabilities: [{ id: 'files:own' }] });
    const prompt = await answer({
      outcome: 'add',
      rows: [
        { id: 'files:own', ticked: true },
        { id: 'nostr:relay', ticked: true },
      ],
    });
    expect(prompt.model.rows.map((r) => r.id)).toEqual(['files:own', 'nostr:relay']);
    expect(prompt.model.rows[1]).toMatchObject({
      other: true,
      providerName: 'Other',
      // Its text is the manifest's capability name.
      label: 'nostr:relay',
      group: 'requested',
      on: false,
      locked: true,
      disclosure:
        'The installed version of Freedom does not support the `nostr` provider. As a result, this dApp may not work as intended.',
    });
    // Only its toggle is locked: the known row beside it is a row like any other.
    expect(prompt.model.rows[0]).toMatchObject({ other: false, on: true, locked: false });
    await pending;
    expect(held()).toEqual({ 'files:own': false });
  });

  test('a manifest that asks for a newer specification carries the marker on the sheet', async () => {
    serve({ ...manifestV1, minSpecVersion: '2' });
    const pending = request(guest, 'dapp_requestCapabilities', { capabilities: [{ id: 'files:own' }] });
    const prompt = await answer({ outcome: 'deny' });
    // This build knows no release with specVersion 2: the specification's number.
    expect(prompt.model).toMatchObject({
      needsNewerHost: true,
      requires: 'Requires Freedom BrowserSpec v2.',
    });
    await pending;
  });

  describe('a per-call prompt (§6.2)', () => {
    const ask = (call, sender = guest.hostWebContents) =>
      handlers['dapps:per-call-prompt']({ sender }, { tabWebContentsId: guest.id, ...call });
    const PUBLISH = {
      provider: 'swarm',
      method: 'swarm_publishData',
      // The chrome sends the call's facts. Words it sends are not drawn: the
      // prompt's are the registry's, and so is which rows there are.
      view: {
        title: 'Not from the registry',
        info: 'Nor this.',
        facts: [
          { label: 'Size', value: '5 B' },
          { label: 'Name', value: 'a.txt', mono: true },
          { label: 'Colour', value: 'no such row' },
          { label: 7, value: 'dropped' },
        ],
        // The parameters the call gave, by name: what picks the entry (SPEC §12.6).
        given: ['data', 'name', 7, 'x'.repeat(65)],
      },
    };

    beforeEach(() => {
      serve({
        ...manifestV1,
        capabilities: { ...manifestV1.capabilities, radicle: { node: { why: 'Seeds.' } } },
      });
    });

    test('names the provider, the action and the facts, and offers Auto-approve, off', async () => {
      await addCore(guest, [{ id: 'swarm:publish' }]);
      const pending = ask(PUBLISH);
      const prompt = await answer({ outcome: 'deny' });
      expect(prompt.kind).toBe('per-call');
      expect(prompt.tabWebContentsId).toBe(guest.id);
      expect(prompt.model).toMatchObject({ key: KEY, name: 'Fixture', version: '1.0.0' });
      expect(prompt.model.perCall).toEqual({
        provider: 'swarm',
        providerName: 'Swarm',
        capability: 'swarm:publish',
        method: 'swarm_publishData',
        agent: false,
        seededByHand: false,
        autoApprove: true,
        autoApproveInfo: 'Allows this dApp to upload to the Swarm network without asking each time. Turn it off in this dApp’s settings.',
        // The entry for a publish with a name (providers/swarm.md §9.6), rows in its order.
        title: 'Confirm publish',
        wants: 'wants to publish',
        action: 'Publish a file',
        info: 'Uploads data to the Swarm network through your node. Spends your Swarm postage.',
        facts: [
          { label: 'Name', value: 'a.txt', mono: true },
          { label: 'Size', value: '5 B' },
        ],
      });
      expect((await pending).error).toMatchObject({ code: 4001, data: { reason: 'user_rejected' } });
      expect(held()).toEqual({ 'swarm:publish': false });
      // A call that gave no name is the other entry, whatever facts came with it.
      for (const given of [['data'], [], undefined, 'name']) {
        const nameless = ask({ ...PUBLISH, view: { ...PUBLISH.view, given } });
        const drawn = (await answer({ outcome: 'deny' })).model.perCall;
        expect([given, drawn.action]).toEqual([given, 'Publish data']);
        expect(drawn.facts).toEqual([{ label: 'Size', value: '5 B' }]);
        await nameless;
      }
    });

    test('Allow runs the call once; Allow with Auto-approve on sets always-allow for that capability of that dapp', async () => {
      await addCore(guest, [{ id: 'swarm:publish' }, { id: 'radicle:node' }]);
      let pending = ask(PUBLISH);
      await answer({ outcome: 'allow', autoApprove: false });
      expect((await pending).result).toEqual({ approved: true, autoApprove: false });
      expect(held()).toEqual({ 'swarm:publish': false, 'radicle:node': false });
      expect(shipped.projectAlwaysAllow).not.toHaveBeenCalled();

      pending = ask(PUBLISH);
      await answer({ outcome: 'allow', autoApprove: true });
      expect((await pending).result).toEqual({ approved: true, autoApprove: true });
      // That capability only, and the shipped store follows.
      expect(held()).toEqual({ 'swarm:publish': true, 'radicle:node': false });
      expect(shipped.projectAlwaysAllow).toHaveBeenCalledWith(KEY, 'swarm:publish', true);
      expect(rowsOf('change').at(-1)).toMatchObject({
        event: 'always-allow',
        detail: { id: 'swarm:publish', on: true, prompt: true },
      });
      // What the shipped paths ask main: no prompt is required any more.
      expect(core.shippedPromptRequired(KEY, 'swarm', 'publish')).toBe(false);
    });

    test('setting it needs the vault open: a dismissed unlock runs the call and leaves it off', async () => {
      await addCore(guest, [{ id: 'swarm:publish' }]);
      identityKeys._setForTests({ exists: true, sealed: false, locked: true });
      const pending = ask(PUBLISH);
      await answer({ outcome: 'allow', autoApprove: true });
      const unlock = await answer({ outcome: 'dismissed' });
      expect(unlock.kind).toBe('unlock');
      expect((await pending).result).toEqual({ approved: true, autoApprove: false });
      expect(held()).toEqual({ 'swarm:publish': false });
    });

    test('never offered on a tab Freedom Agent holds, whatever the chrome answers', async () => {
      await addCore(guest, [{ id: 'swarm:publish' }]);
      agentHolds = true;
      const pending = ask(PUBLISH);
      const prompt = await answer({ outcome: 'allow', autoApprove: true });
      expect(prompt.model.perCall).toMatchObject({ agent: true, autoApprove: false });
      expect((await pending).result).toEqual({ approved: true, autoApprove: false });
      expect(held()).toEqual({ 'swarm:publish': false });
    });

    test('unseeding a repository the dapp did not seed is never auto-approvable (providers/radicle.md §3)', async () => {
      await addCore(guest, [{ id: 'radicle:node' }]);
      const unseed = (rid) => ({ provider: 'radicle', method: 'radicle_unseed', rid, view: { action: 'Unseed a repository' } });
      let pending = ask(unseed('rad:zByHand'));
      const byHand = await answer({ outcome: 'allow', autoApprove: true });
      expect(byHand.model.perCall).toMatchObject({ seededByHand: true, autoApprove: false });
      // The Action's (i) says why it asks (providers/radicle.md §9.5).
      expect(byHand.model.perCall).toMatchObject({
        title: 'Confirm unseeding',
        wants: 'wants to unseed a repository',
        action: 'Unseed a repository',
        info: 'Your node stops sharing this repository and stops fetching its updates. This dApp did not seed this repository, so unseeding it always asks.',
      });
      expect(byHand.model.perCall.autoApproveInfo).toBeUndefined();
      expect((await pending).result).toEqual({ approved: true, autoApprove: false });
      expect(held()).toEqual({ 'radicle:node': false });
      // One another dapp seeded is no more this dapp's than one seeded by hand.
      mockSeedsOf = (owner) => (owner === 'radio.eth' ? ['rad:zOthers'] : ['rad:z1', 'rad:z2']);
      pending = ask(unseed('rad:zOthers'));
      expect((await answer({ outcome: 'deny' })).model.perCall).toMatchObject({
        seededByHand: true,
        autoApprove: false,
      });
      await pending;
      mockSeedsOf = () => ['rad:z1', 'rad:z2'];
      // The dapp's own seed: offered.
      pending = ask(unseed('rad:z1'));
      expect((await answer({ outcome: 'deny' })).model.perCall).toMatchObject({
        seededByHand: false,
        autoApprove: true,
        info: 'Your node stops sharing this repository and stops fetching its updates.',
        autoApproveInfo: 'Allows this dApp to seed and unseed repositories without asking each time. Turn it off in this dApp’s settings.',
      });
      await pending;
      pending = ask({ provider: 'radicle', method: 'radicle_seed', rid: 'rad:zByHand', view: {} });
      expect((await answer({ outcome: 'deny' })).model.perCall.autoApprove).toBe(true);
      await pending;
    });

    test('a method the registry has no prompt for is not asked; a signed write without an entry of its own is asked under its name', async () => {
      serve({
        ...manifestV1,
        capabilities: {
          ...manifestV1.capabilities,
          radicle: { node: { why: 'Seeds.' }, signing: { why: 'Signs.' } },
        },
      });
      await addCore(guest, [{ id: 'radicle:node' }, { id: 'radicle:signing' }]);
      chromeSent.length = 0;
      // radicle_sync is radicle:node's and never prompts (providers/radicle.md §3).
      expect((await ask({ provider: 'radicle', method: 'radicle_sync', view: {} })).error).toMatchObject({ code: -32602 });
      expect(chromeSent).toHaveLength(0);
      const pending = ask({
        provider: 'radicle',
        method: 'radicle_getIdentity',
        view: { facts: [{ label: 'Repository', value: 'rad:z1', mono: true }], content: '{"rid":"rad:z1"}' },
      });
      expect((await answer({ outcome: 'deny' })).model.perCall).toMatchObject({
        title: 'Confirm write',
        wants: 'wants to write as you',
        action: 'radicle_getIdentity',
        // The entry has no (i) line (providers/radicle.md §9.5).
        info: '',
        facts: [{ label: 'Repository', value: 'rad:z1', mono: true }],
        contentLabel: 'Parameters',
        content: '{"rid":"rad:z1"}',
      });
      await pending;
    });

    test('a signed write is shown whole; only a site with a record and the row is asked', async () => {
      // No record: the shipped screens are that site's, nothing is drawn here.
      expect((await ask(PUBLISH)).error).toMatchObject({ code: 4100, data: { reason: 'unauthorized' } });
      expect(chromeSent).toHaveLength(0);
      await addCore(guest, [{ id: 'files:own' }]);
      chromeSent.length = 0;
      expect((await ask(PUBLISH)).error).toMatchObject({ code: 4100 });
      expect((await ask({ provider: 'swarm', method: 'swarm_readData' })).error).toMatchObject({ code: -32602 });
      // Another window cannot ask for this tab.
      expect((await ask(PUBLISH, { id: 999 })).error).toMatchObject({ code: -32602 });
      expect(chromeSent).toHaveLength(0);
    });
  });

  test('the Agent’s two Auto-approve boxes say off before what takes `files:own` away: a revoke, a relinquishment, a signing-key change', async () => {
    const { signManifest } = require('./manifest-signature');
    const crypto = require('crypto');
    const signingKey = crypto.randomBytes(32);
    const tick = (auto) => handlers['dapps:set-agent-control']({ sender: guest.hostWebContents }, { key: KEY, on: true, auto });
    const tail = (n) =>
      rowsOf('change')
        .slice(-n)
        .map((r) => [r.event, r.detail?.what, r.detail?.on].filter((x) => x !== undefined));
    serve(signManifest(manifestV1, signingKey));
    await addCore(guest, [{ id: 'files:own' }, { id: 'swarm:publish' }]);
    await tick('add');
    await tick('copy');
    // Revoked on the details page: both say off, then the revoke.
    await handlers['dapps:revoke']({ sender: guest.hostWebContents }, { key: KEY, ids: ['files:own'] });
    expect(tail(3)).toEqual([
      ['agent-auto-approve', 'add', false],
      ['agent-auto-approve', 'copy', false],
      ['capability-revoked'],
    ]);
    // Another permission revoked takes neither with it.
    await addCore(guest, [{ id: 'files:own' }, { id: 'swarm:publish' }]);
    await tick('copy');
    await handlers['dapps:revoke']({ sender: guest.hostWebContents }, { key: KEY, ids: ['swarm:publish'] });
    expect(tail(2)).toEqual([['agent-auto-approve', 'copy', true], ['capability-revoked']]);
    // Given up by the dapp: the one that was on says off first.
    await request(guest, 'dapp_relinquish', { capabilities: ['files:own'] });
    expect(tail(2)).toEqual([['agent-auto-approve', 'copy', false], ['capability-relinquished']]);
    // A signing-key change withdraws every grant: the box says off before the notice's line.
    await addCore(guest, [{ id: 'files:own' }]);
    await tick('add');
    serve(signManifest({ ...manifestV1, version: '1.5.0' }, crypto.randomBytes(32)));
    await check();
    expect(dappsStore.get(KEY).pending.kind).toBe('key-change');
    expect(tail(2)).toEqual([['agent-auto-approve', 'add', false], ['notice-raised']]);
  });

  test('a signing-key change keeps what it withdrew for the warning\'s Revoked permissions list', async () => {
    const { signManifest } = require('./manifest-signature');
    const crypto = require('crypto');
    serve(signManifest(manifestV1, crypto.randomBytes(32)));
    await addCore(guest, [{ id: 'files:own' }, { id: 'swarm:publish' }]);
    serve(signManifest({ ...manifestV1, version: '1.5.0' }, crypto.randomBytes(32)));
    await check();
    const model = core.pendingModel(KEY);
    // §10.10: the header shows the dapp as it was added; the new build is an unknown signer's.
    expect(model).toMatchObject({ kind: 'key-change', name: manifestV1.name, version: manifestV1.version });
    expect(model).toMatchObject({ fromVersion: manifestV1.version, toVersion: '1.5.0' });
    expect(model.revokedRows.map((r) => [r.id, r.label])).toEqual([
      ['files:own', 'Store files on this device'],
      ['swarm:publish', 'Publish from your node'],
    ]);
    expect(held()).toEqual({});
  });

  describe('Remove dApp, asked in the pane (§8.4)', () => {
    const fill = async () => {
      await addCore(guest, [{ id: 'safe:store' }, { id: 'files:own' }]);
      await request(guest, 'safe_set', { key: 'a', json: '"secret"' });
      await request(guest, 'files_write', { name: 'p.txt', data: 'private', type: 'text/plain', visibility: 'private' });
      await request(guest, 'files_write', { name: 's.txt', data: 'shared!', type: 'text/plain' });
    };
    const askRemove = () => handlers['dapps:request-remove']({ sender: guest }, KEY);

    test('the sheet lists what goes: the safe and private files locked on, shared files and seeding off', async () => {
      await fill();
      const pending = askRemove();
      const prompt = await answer({ outcome: 'cancel' });
      expect(prompt.kind).toBe('remove');
      expect(prompt.model).toMatchObject({ key: KEY, name: 'Fixture', version: '1.0.0' });
      expect(
        prompt.model.remove.rows.map((r) => [r.id, r.providerName, r.count, r.on, r.locked, r.option || null])
      ).toEqual([
        ['safe', 'Safe', 1, true, true, null],
        ['private', 'Files', 1, true, true, null],
        ['shared', 'Files', 1, false, false, 'removeShared'],
        ['seeds', 'Radicle', 2, false, false, 'unseed'],
      ]);
      expect(prompt.model.remove.rows.find((r) => r.id === 'shared').bytes).toBe(7);
      // Cancel leaves the dapp as it was.
      expect(await pending).toEqual({ ok: false, cancelled: true });
      expect(dappsStore.get(KEY)).toBeTruthy();
      expect(await askRemoveUnknown()).toEqual({ ok: false, refused: 'unknown' });
    });
    const askRemoveUnknown = () => handlers['dapps:request-remove']({ sender: guest }, 'dev:nope:1');

    test('Remove with nothing ticked keeps its shared files and its seeding; ticked, both go', async () => {
      await fill();
      mockUnseedCalls.length = 0;
      let pending = askRemove();
      await answer({ outcome: 'remove' });
      expect(await pending).toMatchObject({ ok: true, removed: true, unseeded: 0, files: { private: 1, shared: 0 } });
      expect(dappsStore.get(KEY)).toBeFalsy();
      expect(mockUnseedCalls).toHaveLength(0);
      expect(rowsOf('change').at(-1)).toMatchObject({ event: 'dapp-removed', detail: { shared: 'kept' } });

      await fill();
      mockRadicleConnected = true;
      pending = askRemove();
      await answer({ outcome: 'remove', removeShared: true, unseed: true });
      expect(await pending).toMatchObject({ ok: true, removed: true, unseeded: 2, files: { private: 1, shared: 1 } });
      expect(mockUnseedCalls.map((c) => c.rid)).toEqual(['rad:z1', 'rad:z2']);
    });

    test('removed while its signing-key warning waits: the log says after which warning', async () => {
      const { signManifest } = require('./manifest-signature');
      const crypto = require('crypto');
      serve(signManifest(manifestV1, crypto.randomBytes(32)));
      await fill();
      serve(signManifest({ ...manifestV1, version: '1.5.0' }, crypto.randomBytes(32)));
      await check();
      expect(dappsStore.get(KEY).pending.kind).toBe('key-change');
      // The warning itself removes nothing: only the sheet's Remove does.
      expect(core.resolvePending(KEY, 'remove')).toEqual({ ok: false });
      expect(dappsStore.get(KEY)).toBeTruthy();
      const pending = askRemove();
      await answer({ outcome: 'remove', removeShared: true });
      expect(await pending).toMatchObject({ ok: true, removed: true });
      expect(rowsOf('change').at(-1)).toMatchObject({
        event: 'dapp-removed',
        detail: { after: 'key-change', shared: 'removed' },
      });
    });

    test('a previous build set aside by a re-add is one more locked row', async () => {
      const { signManifest } = require('./manifest-signature');
      const crypto = require('crypto');
      serve(signManifest(manifestV1, crypto.randomBytes(32)));
      await fill();
      serve(signManifest({ ...manifestV1, version: '1.5.0' }, crypto.randomBytes(32)));
      await check();
      expect(core.resolvePending(KEY, 'readd')).toMatchObject({ ok: true, readd: true });
      const rows = core.removeModel(KEY).remove.rows;
      expect(rows.find((r) => r.id === 'previous-build')).toMatchObject({
        label: 'Previous build',
        providerName: 'Files',
        on: true,
        locked: true,
      });
      expect(rows.find((r) => r.id === 'previous-build').bytes).toBeGreaterThan(0);
    });

    test('before the first unlock nothing is asked', async () => {
      await fill();
      identityKeys._setForTests({ exists: true, sealed: true, locked: true });
      chromeSent.length = 0;
      expect(await askRemove()).toMatchObject({ ok: false, refused: 'locked' });
      expect(chromeSent).toHaveLength(0);
    });
  });

  test('a custody prompt says how long the cut content is where that is known', async () => {
    await addCore(guest, [{ id: 'files:own' }]);
    agentHolds = true;
    const pending = request(guest, 'files_write', { name: 'long.txt', data: 'x'.repeat(4612), type: 'text/plain' });
    const prompt = await answer({ outcome: 'deny' });
    expect(prompt.model.write).toMatchObject({ cut: true, total: 4612 });
    expect(prompt.model.write.content).toHaveLength(2000);
    await pending;
  });
});

describe('the details page after the agreed mocks (stage 3)', () => {
  const win = {
    id: 880,
    getType: () => 'window',
    isDestroyed: () => false,
    send: (c, p) => chromeSent.push([c, p]),
    on: () => {},
  };
  const details = () => handlers['dapps:get']({}, KEY);
  const permission = async (id) => (await details()).permissions.find((r) => r.id === id) || null;
  let guest;
  beforeEach(async () => {
    guest = makeGuest(URL_CORE);
    await request(guest, 'dapp_getManifest');
  });

  describe('the permission switch', () => {
    const flip = (id, on, sender = win) =>
      handlers['dapps:set-capability']({ sender }, { key: KEY, id, on });

    test('off revokes the grant now and the row stays; on grants it again with no sheet', async () => {
      await addCore(guest, [{ id: 'files:own' }, { id: 'swarm:publish' }]);
      await handlers['dapps:set-always-allow']({ sender: win }, { key: KEY, id: 'swarm:publish', on: true });
      expect((await details()).permissions.map((r) => [r.id, r.on])).toEqual([
        ['files:own', true],
        ['swarm:publish', true],
      ]);
      chromeSent.length = 0;
      shipped.revokeProjected.mockClear();
      await flip('swarm:publish', false);
      // Revoked exactly as Revoke did: the grant, its projection, a change entry.
      expect(grants.heldRow(KEY, 'swarm:publish')).toBeNull();
      expect(shipped.revokeProjected).toHaveBeenCalledWith(KEY, ['swarm:publish'], {
        remainingIds: ['files:own'],
      });
      expect(rowsOf('change').at(-1)).toMatchObject({
        event: 'capability-revoked',
        detail: { capabilities: ['swarm:publish'] },
      });
      expect(core.shippedCallRefusal(KEY, 'swarm', 'publish')).toMatchObject({ code: 4100 });
      // The row stays listed, off, with its Auto-approve cleared.
      expect(await permission('swarm:publish')).toMatchObject({
        on: false,
        held: false,
        alwaysAllow: false,
        alwaysAllowEligible: true,
        grantable: true,
        label: 'Publish from your node',
      });
      expect((await request(guest, 'dapp_getCapabilities')).result.capabilities.map((c) => c.id)).toEqual([
        'files:own',
      ]);
      // On: granted directly. No prompt of any kind is drawn.
      shipped.projectGrants.mockClear();
      await flip('swarm:publish', true);
      expect(promptsSent()).toEqual([]);
      expect(grants.heldRow(KEY, 'swarm:publish')).toMatchObject({ alwaysAllow: false, enabled: true });
      expect(shipped.projectGrants).toHaveBeenCalledWith(KEY, [
        expect.objectContaining({ id: 'swarm:publish', alwaysAllow: false }),
      ]);
      expect(rowsOf('change').at(-1)).toMatchObject({
        event: 'capability-granted',
        detail: { capabilities: ['swarm:publish'] },
      });
      expect(await permission('swarm:publish')).toMatchObject({ on: true, held: true });
      expect(grants.offRows(KEY)).toEqual([]);
    });

    test('on is open only to what was switched off here, and waits for the unlock', async () => {
      await addCore(guest, [{ id: 'files:own' }]);
      // Declared by the manifest but never granted: not a row, and not grantable from the page.
      expect(await permission('files:read')).toBeNull();
      expect((await flip('files:read', true)).refused).toBe('unauthorized');
      expect(grants.heldRow(KEY, 'files:read')).toBeNull();
      // A capability the registry does not have changes nothing.
      await flip('camera:capture', true);
      expect((await details()).permissions.map((r) => r.id)).toEqual(['files:own']);

      await flip('files:own', false);
      expect(await permission('files:own')).toMatchObject({ on: false });
      // §6.11: granting widens. Locked, the unlock prompt comes; dismissed, nothing changes.
      identityKeys._setForTests({ ...OPEN_IDENTITY, locked: true });
      chromeSent.length = 0;
      const pending = flip('files:own', true);
      expect((await answerPrompt({ outcome: 'dismissed' })).kind).toBe('unlock');
      expect((await pending).refused).toBe('locked');
      expect(grants.heldRow(KEY, 'files:own')).toBeNull();
      // Off never prompts, locked or not.
      identityKeys._setForTests(OPEN_IDENTITY);
      await flip('files:own', true);
      identityKeys._setForTests({ ...OPEN_IDENTITY, locked: true });
      chromeSent.length = 0;
      await flip('files:own', false);
      expect(promptsSent()).toEqual([]);
      expect(grants.heldRow(KEY, 'files:own')).toBeNull();
    });

    test('a row switched off is not granted again while a notice waits, nor once the manifest drops it', async () => {
      await addCore(guest, [{ id: 'files:own' }, { id: 'swarm:publish' }]);
      await flip('swarm:publish', false);
      dappsStore.setPending(KEY, { kind: 'update', manifest: manifestV1, reference: null, raisedAt: 1 });
      expect(await permission('swarm:publish')).toMatchObject({ on: false, grantable: false });
      expect((await flip('swarm:publish', true)).refused).toBe('update_pending');
      expect(grants.heldRow(KEY, 'swarm:publish')).toBeNull();
      dappsStore.setPending(KEY, null);
      // The governing manifest no longer declares it: the row goes, and nothing is granted.
      const { swarm: _dropped, ...rest } = manifestV1.capabilities;
      dappsStore.upsert(KEY, { manifest: { ...manifestV1, capabilities: rest } });
      expect(await permission('swarm:publish')).toBeNull();
      await flip('swarm:publish', true);
      expect(grants.heldRow(KEY, 'swarm:publish')).toBeNull();
    });

    test('a sheet that grants the capability again clears the switched-off row', async () => {
      await addCore(guest, [{ id: 'files:own' }]);
      await flip('files:own', false);
      expect(grants.offRows(KEY).map((o) => o.id)).toEqual(['files:own']);
      await addCore(guest, [{ id: 'files:own' }]);
      expect(grants.offRows(KEY)).toEqual([]);
      expect(await permission('files:own')).toMatchObject({ on: true, held: true });
    });
  });

  test('Auto-approve is set and cleared from the page, for an eligible capability only', async () => {
    await addCore(guest, [{ id: 'files:own' }, { id: 'swarm:publish' }]);
    const auto = (id, on) => handlers['dapps:set-always-allow']({ sender: win }, { key: KEY, id, on });
    expect(await permission('swarm:publish')).toMatchObject({ alwaysAllowEligible: true, alwaysAllow: false });
    expect(await permission('files:own')).toMatchObject({ alwaysAllowEligible: false });
    await auto('swarm:publish', true);
    expect(await permission('swarm:publish')).toMatchObject({ alwaysAllow: true, on: true });
    expect(shipped.projectAlwaysAllow).toHaveBeenLastCalledWith(KEY, 'swarm:publish', true);
    expect(core.shippedPromptRequired(KEY, 'swarm', 'publish')).toBe(false);
    expect(rowsOf('change').at(-1)).toMatchObject({
      event: 'always-allow',
      detail: { id: 'swarm:publish', on: true },
    });
    await auto('swarm:publish', false);
    expect(await permission('swarm:publish')).toMatchObject({ alwaysAllow: false });
    expect(shipped.projectAlwaysAllow).toHaveBeenLastCalledWith(KEY, 'swarm:publish', false);
    expect(core.shippedPromptRequired(KEY, 'swarm', 'publish')).toBe(true);
    expect(rowsOf('change').at(-1)).toMatchObject({
      event: 'always-allow',
      detail: { id: 'swarm:publish', on: false },
    });
    // A consent-tier capability has none to set.
    await auto('files:own', true);
    expect(grants.heldRow(KEY, 'files:own').alwaysAllow).toBe(false);
    // Switched off, the row's Auto-approve goes with the grant and stays off when it is granted again.
    await auto('swarm:publish', true);
    await handlers['dapps:set-capability']({ sender: win }, { key: KEY, id: 'swarm:publish', on: false });
    await handlers['dapps:set-capability']({ sender: win }, { key: KEY, id: 'swarm:publish', on: true });
    expect(await permission('swarm:publish')).toMatchObject({ on: true, alwaysAllow: false });
  });

  describe('Allow Freedom Agent control', () => {
    const setControl = (on, sender = win) =>
      handlers['dapps:set-agent-control']({ sender }, { key: KEY, on });
    const refusedCustody = { code: 4100, data: { reason: 'agent_custody' } };

    test('on by default: a tab the Agent holds prompts, as before', async () => {
      await addCore(guest, [{ id: 'safe:store' }, { id: 'files:own' }]);
      expect((await details()).agentControl).toBe(true);
      agentHolds = true;
      chromeSent.length = 0;
      const pending = request(guest, 'safe_set', { key: 'k', json: '1' });
      expect((await answerPrompt({ outcome: 'allow' })).kind).toBe('custody-write');
      expect((await pending).error).toBeUndefined();
    });

    test('off: what would be prompted is refused at once, with no prompt, and logged as refused', async () => {
      await addCore(guest, [
        { id: 'safe:store' },
        { id: 'files:own' },
        { id: 'files:read' },
        { id: 'swarm:publish' },
      ]);
      await request(guest, 'safe_set', { key: 'k', json: '1' });
      await request(guest, 'files_write', { name: 'a.txt', data: 'a', type: 'text/plain' });
      expect(await setControl(false)).toMatchObject({ ok: true, agentControl: false });
      expect((await details()).agentControl).toBe(false);
      expect(dappsStore.get(KEY).agentControl).toBe(false);
      expect(rowsOf('change').at(-1)).toMatchObject({ event: 'agent-control', detail: { on: false } });

      // Not on a tab the Agent holds: nothing changes for the dApp.
      chromeSent.length = 0;
      expect((await request(guest, 'safe_set', { key: 'k2', json: '2' })).error).toBeUndefined();

      agentHolds = true;
      const before = logOf(KEY).length;
      for (const [method, params] of [
        ['safe_set', { key: 'k3', json: '3' }],
        ['safe_delete', { key: 'k' }],
        ['safe_get', { key: 'k' }],
        ['safe_keys', {}],
        ['files_write', { name: 'b.txt', data: 'b', type: 'text/plain' }],
        ['files_writeJson', { name: 'j.json', value: { a: 1 } }],
        ['files_copy', { from: { name: 'a.txt' }, to: { name: 'c.txt' } }],
        ['files_rename', { from: 'a.txt', to: 'd.txt' }],
        ['files_setVisibility', { name: 'a.txt', visibility: 'private' }],
        ['files_setPublication', { name: 'a.txt', provider: 'swarm', ref: 'a'.repeat(64) }],
        ['files_delete', { name: 'a.txt' }],
      ]) {
        const r = await request(guest, method, params);
        expect([method, r.error]).toEqual([method, expect.objectContaining(refusedCustody)]);
      }
      // Nothing was drawn, and nothing was written or deleted.
      expect(promptsSent()).toEqual([]);
      expect(filesService.userList('dev').map((f) => f.name)).toEqual(['a.txt']);
      expect(safeService.quotaFor(KEY).count).toBe(2);
      // Each write is an entry, refused under custody, as a declined prompt is.
      const refusedEntries = logOf(KEY).slice(0, logOf(KEY).length - before);
      expect(refusedEntries).toHaveLength(9);
      for (const e of refusedEntries) expect(e).toMatchObject({ outcome: 'refused', via: 'custody' });
      // Safe reads: one Agent entry for the document, however many reads.
      const agentRows = rowsOf('agent-custody').flatMap((r) => r.entries);
      expect(agentRows.filter((e) => e.event === 'safe-read')).toEqual([
        expect.objectContaining({ outcome: 'refused', detail: { setting: true } }),
      ]);
      // Files reads are not prompted on such a tab, so they still run.
      expect((await request(guest, 'files_list', { author: 'self' })).result.items).toHaveLength(1);
      // A Swarm or Radicle call's prompt is refused the same way, undrawn.
      await expect(
        core._internals.perCallPrompt(guest, { key: KEY, realm: 'dev', scheme: 'http' }, {
          provider: 'swarm',
          method: 'swarm_publishData',
          view: {},
        })
      ).rejects.toMatchObject(refusedCustody);
      expect(promptsSent()).toEqual([]);
    });

    test('the two Auto-approve boxes under it: set from the page, cleared with Agent control, held for one grant only', async () => {
      await addCore(guest, [{ id: 'files:own' }]);
      const set = (on, auto) => handlers['dapps:set-agent-control']({ sender: win }, { key: KEY, on, auto });
      expect((await details()).agentAutoApprove).toEqual({ add: false, copy: false });
      expect(await set(true, 'add')).toMatchObject({ ok: true, agentAutoApprove: { add: true, copy: false } });
      expect(rowsOf('change').at(-1)).toMatchObject({
        event: 'agent-auto-approve',
        detail: { what: 'add', on: true },
      });
      expect(await set(true, 'copy')).toMatchObject({ ok: true, agentAutoApprove: { add: true, copy: true } });
      expect(await set(false, 'copy')).toMatchObject({ ok: true, agentAutoApprove: { add: true, copy: false } });
      // There are only the two.
      expect(await set(true, 'rename')).toMatchObject({ ok: false, agentAutoApprove: { add: true, copy: false } });
      // On a tab the Agent holds, a write now runs unasked; a copy still asks.
      agentHolds = true;
      chromeSent.length = 0;
      expect((await request(guest, 'files_write', { name: 'a.txt', data: 'x', type: 'text/plain' })).error).toBeUndefined();
      expect(promptsSent()).toEqual([]);
      agentHolds = false;
      // Agent control switched off clears both, and they stay off when it is back on.
      expect(await setControl(false)).toMatchObject({ agentControl: false, agentAutoApprove: { add: false, copy: false } });
      expect(await set(true, 'add')).toMatchObject({ ok: false });
      expect(await setControl(true)).toMatchObject({ agentControl: true, agentAutoApprove: { add: false, copy: false } });
      // Held only for the grant it was set under: given up and granted again, it is off.
      expect(await set(true, 'add')).toMatchObject({ ok: true, agentAutoApprove: { add: true, copy: false } });
      grants.revoke(KEY, ['files:own']);
      expect((await details()).agentAutoApprove).toEqual({ add: false, copy: false });
      expect(await set(true, 'copy')).toMatchObject({ ok: true, agentAutoApprove: { add: false, copy: false } });
    });

    test('off refuses before the unlock prompt; back on needs the vault open and prompts again', async () => {
      await addCore(guest, [{ id: 'safe:store' }]);
      await setControl(false);
      agentHolds = true;
      identityKeys._setForTests({ ...OPEN_IDENTITY, locked: true });
      chromeSent.length = 0;
      expect((await request(guest, 'safe_set', { key: 'k', json: '1' })).error).toMatchObject(refusedCustody);
      expect(promptsSent()).toEqual([]);
      // Turning it back on widens: the unlock prompt; dismissed, it stays off.
      const pending = setControl(true);
      expect((await answerPrompt({ outcome: 'dismissed' })).kind).toBe('unlock');
      expect(await pending).toMatchObject({ refused: 'locked', agentControl: false });
      expect((await details()).agentControl).toBe(false);
      identityKeys._setForTests(OPEN_IDENTITY);
      expect(await setControl(true)).toMatchObject({ ok: true, agentControl: true });
      expect(rowsOf('change').at(-1)).toMatchObject({ event: 'agent-control', detail: { on: true } });
      chromeSent.length = 0;
      const write = request(guest, 'safe_set', { key: 'k', json: '1' });
      expect((await answerPrompt({ outcome: 'deny' })).kind).toBe('custody-write');
      expect((await write).error).toMatchObject(refusedCustody);
    });
  });

  test('the tiles’ data: what the dApp holds under each provider, and the files it published', async () => {
    await addCore(guest, [{ id: 'safe:store' }, { id: 'files:own' }, { id: 'swarm:publish' }]);
    await request(guest, 'files_write', { name: 'a.txt', data: 'a', type: 'text/plain' });
    await request(guest, 'files_setPublication', { name: 'a.txt', provider: 'swarm', ref: 'a'.repeat(64) });
    const d = await details();
    expect(d.sections.map((s) => [s.id, s.holds])).toEqual([
      ['safe', true],
      ['files', true],
      ['swarm', true],
    ]);
    expect(d.sections.find((s) => s.id === 'swarm').published).toBe(1);
    // Declared and never granted, with no data: a section for the chrome, no tile.
    await handlers['dapps:revoke']({ sender: win }, { key: KEY, ids: ['safe:store'] });
    expect((await details()).sections.find((s) => s.id === 'safe')).toMatchObject({ holds: false });
  });
});

describe('the details page after the hands-on pass (2026-11-30)', () => {
  const win = {
    id: 882,
    getType: () => 'window',
    isDestroyed: () => false,
    send: (c, p) => chromeSent.push([c, p]),
    on: () => {},
  };
  const details = () => handlers['dapps:get']({}, KEY);
  const copy = (name, key = KEY) => handlers['dapps:safe-copy']({ sender: win }, { key, name });
  const { clipboard } = require('electron');
  const copied = () => clipboard.writeText.mock.calls.map(([text]) => text);
  let guest;
  beforeEach(async () => {
    guest = makeGuest(URL_CORE);
    await request(guest, 'dapp_getManifest');
    clipboard.writeText.mockReset();
    clipboard.writeText.mockImplementation(async () => {});
  });

  describe('copy on a key of the Safe tile (dapps:safe-copy)', () => {
    beforeEach(async () => {
      await addCore(guest, [{ id: 'safe:store' }]);
      chromeSent.length = 0;
    });

    test('main writes the clipboard: compact JSON, a JSON string as its text, bytes as base64; the page gets kind and size', async () => {
      await request(guest, 'safe_set', { key: 'note', json: '{ "title": "Day 3",\n "tags": ["a", "b"] }' });
      await request(guest, 'safe_set', { key: 'a/token', json: '"hunter2"' });
      await request(guest, 'safe_set', { key: 'raw', bytes: new Uint8Array([1, 2, 3, 250]) });
      expect(await copy('note')).toEqual({ ok: true, kind: 'json', size: 41 });
      expect(await copy('a/token')).toEqual({ ok: true, kind: 'json', size: 9 });
      expect(await copy('raw')).toEqual({ ok: true, kind: 'bytes', size: 4 });
      expect(copied()).toEqual(['{"title":"Day 3","tags":["a","b"]}', 'hunter2', 'AQID+g==']);
      // Nothing of a value rides on the page's own data. Each copy is in the
      // session log with its kind and size, and never the Safe key's name.
      expect(JSON.stringify(await details())).not.toContain('hunter2');
      const copies = rowsOf('change').filter((r) => r.event === 'safe-copied');
      expect(copies.map((r) => r.detail)).toEqual([
        { kind: 'json', size: 41 },
        { kind: 'json', size: 9 },
        { kind: 'bytes', size: 4 },
      ]);
      expect(JSON.stringify(copies)).not.toMatch(/note|a\/token|raw|hunter2/);
      expect(promptsSent()).toEqual([]);
    });

    test('a key that is not there, a name that is no key, a dApp that is not added: nothing is copied', async () => {
      expect(await copy('nothing')).toEqual({ ok: false, missing: true });
      expect(await copy('not a key')).toMatchObject({ ok: false, error: { code: -32602 } });
      expect(await copy(undefined)).toMatchObject({ ok: false, error: { code: -32602 } });
      expect(await copy('k', 'dev:nothing:1')).toEqual({ ok: false });
      expect(copied()).toEqual([]);
      expect(promptsSent()).toEqual([]);
    });

    test('a clipboard that refuses is an error, without the value', async () => {
      await request(guest, 'safe_set', { key: 'k', json: '"secret"' });
      clipboard.writeText.mockImplementation(async () => {
        throw new Error('clipboard busy: secret');
      });
      const out = await copy('k');
      expect(out).toMatchObject({ ok: false, error: { code: -32603 } });
      expect(JSON.stringify(out)).not.toContain('secret');
    });

    test('locked, it asks for the unlock first, as the export does; sealed, it answers nothing', async () => {
      await request(guest, 'safe_set', { key: 'k', json: '"secret"' });
      identityKeys._setForTests({ ...OPEN_IDENTITY, locked: true });
      chromeSent.length = 0;
      const pending = copy('k');
      expect((await answerPrompt({ outcome: 'dismissed' })).kind).toBe('unlock');
      expect(await pending).toEqual({ ok: false, refused: 'locked' });
      identityKeys._setForTests({ ...OPEN_IDENTITY, locked: true, sealed: true });
      chromeSent.length = 0;
      expect(await copy('k')).toMatchObject({ ok: false, refused: 'locked', sealed: true });
      expect(promptsSent()).toEqual([]);
      expect(copied()).toEqual([]);
      identityKeys._setForTests(OPEN_IDENTITY);
      expect(await copy('k')).toEqual({ ok: true, kind: 'json', size: 8 });
      expect(copied()).toEqual(['secret']);
    });
  });

  test('a section is active while one of its provider’s permissions is switched on', async () => {
    await addCore(guest, [{ id: 'safe:store' }, { id: 'files:own' }, { id: 'files:read' }]);
    await request(guest, 'safe_set', { key: 'k', json: '1' });
    const flags = async () =>
      (await details()).sections.filter((s) => s.holds).map((s) => [s.id, s.active]);
    const flip = (id, on) => handlers['dapps:set-capability']({ sender: win }, { key: KEY, id, on });
    expect(await flags()).toEqual([
      ['safe', true],
      ['files', true],
    ]);
    // One of two Files rows off: the provider still has one on.
    await flip('files:own', false);
    expect(await flags()).toEqual([
      ['safe', true],
      ['files', true],
    ]);
    // Its only row off: the tile stays for its data, inactive.
    await flip('safe:store', false);
    expect(await flags()).toEqual([
      ['safe', false],
      ['files', true],
    ]);
    await flip('safe:store', true);
    expect((await flags())[0]).toEqual(['safe', true]);
    // A row left paused by an earlier build is not on either.
    await handlers['dapps:set-capability-enabled']({ sender: win }, { key: KEY, id: 'files:read', enabled: false });
    expect((await flags())[1]).toEqual(['files', false]);
  });
});

describe('the explorer and the log page after the agreed mocks (stage 3)', () => {
  const win = {
    id: 881,
    getType: () => 'window',
    isDestroyed: () => false,
    send: (c, p) => chromeSent.push([c, p]),
    on: () => {},
  };

  test('Export writes the log as JSON lines to the file the user picks, locked or not', async () => {
    const electron = require('electron');
    const guest = makeGuest(URL_CORE);
    await request(guest, 'dapp_getManifest');
    await addCore(guest, [{ id: 'files:own' }]);
    await request(guest, 'files_write', { name: 'a.txt', data: 'a', type: 'text/plain' });
    const target = path.join(tmpDir, 'log.jsonl');
    electron.dialog.showSaveDialog = jest.fn(async () => ({ canceled: true }));
    expect(await handlers['dapps:log-export']({ sender: win })).toEqual({ ok: false, canceled: true });
    expect(fs.existsSync(target)).toBe(false);
    // Like Clear, it is not gated by the lock: no unlock prompt.
    identityKeys._setForTests({ ...OPEN_IDENTITY, locked: true });
    chromeSent.length = 0;
    electron.dialog.showSaveDialog = jest.fn(async () => ({ canceled: false, filePath: target }));
    const out = await handlers['dapps:log-export']({ sender: win });
    expect(promptsSent()).toEqual([]);
    expect(electron.dialog.showSaveDialog.mock.calls[0][1]).toMatchObject({
      filters: [{ name: 'JSON lines', extensions: ['jsonl'] }],
    });
    const text = fs.readFileSync(target, 'utf8');
    expect(text.endsWith('\n')).toBe(true);
    const lines = text.trimEnd().split('\n').map((l) => JSON.parse(l));
    expect(out).toEqual({ ok: true, exported: lines.length });
    expect(lines[0]).toMatchObject({ type: 'session', event: 'new' });
    expect(lines.find((l) => l.type === 'change' && l.event === 'dapp-added')).toMatchObject({
      session: lines[0].session,
      dapp: { key: KEY },
    });
    expect(lines.find((l) => l.type === 'dapp')).toMatchObject({
      provider: 'files',
      action: 'files_write',
      target: 'a.txt',
    });
    // The export is itself a change entry.
    expect(rowsOf('change').at(-1)).toMatchObject({ event: 'data-exported', detail: { what: 'log' } });
    // Before the first unlock the page is the locked screen: nothing is exported.
    identityKeys._setForTests({ ...OPEN_IDENTITY, sealed: true, locked: true });
    electron.dialog.showSaveDialog.mockClear();
    expect(await handlers['dapps:log-export']({ sender: win })).toMatchObject({ refused: 'locked' });
    expect(electron.dialog.showSaveDialog).not.toHaveBeenCalled();
    delete electron.dialog.showSaveDialog;
  });
});

describe('freedom://files after the hands-on pass (2026-11-30): a row’s Publish to Swarm and Copy', () => {
  const { plainCopies, PUBLISH_PAGE } = require('./plain-copies');
  const electron = require('electron');
  const win = {
    id: 883,
    getType: () => 'window',
    isDestroyed: () => false,
    send: (c, p) => chromeSent.push([c, p]),
    on: () => {},
  };
  const REF = 'e'.repeat(64);
  const dappFile = (name) => ({ realm: 'dev', author: KEY, name });
  const mine = { realm: 'web', author: 'user', name: 'mine.txt' };
  const stage = (target, sender = win) => handlers['dapps:files-stage-publish']({ sender }, target);
  const copy = (target, sender = win) => handlers['dapps:files-copy']({ sender }, target);
  const listed = async (name) =>
    (await handlers['dapps:files-list']({})).items.find((f) => f.name === name);
  const tempFiles = () => {
    const walk = (d) =>
      fs.existsSync(d)
        ? fs
            .readdirSync(d, { withFileTypes: true })
            .flatMap((x) => (x.isDirectory() ? walk(path.join(d, x.name)) : [path.join(d, x.name)]))
        : [];
    return walk(path.join(tmpDir, 'tmp'));
  };

  beforeEach(async () => {
    plainCopies.clear();
    electron.clipboard.write.mockReset();
    electron.clipboard.write.mockImplementation(async () => {});
    electron.clipboard.writeText.mockReset();
    const guest = makeGuest(URL_CORE);
    await request(guest, 'dapp_getManifest');
    await addCore(guest, [{ id: 'files:own' }]);
    await request(guest, 'files_write', {
      name: 'p.txt',
      data: 'kept private',
      type: 'text/plain',
      visibility: 'private',
    });
    await request(guest, 'files_write', { name: 's.txt', data: 'shared', type: 'text/plain' });
    const userFile = path.join(tmpDir, 'mine.txt');
    fs.writeFileSync(userFile, 'mine');
    await filesService.userAdd(userFile);
    chromeSent.length = 0;
  });
  afterEach(() => plainCopies.clear());

  describe('Publish to Swarm stages the file (dapps:files-stage-publish)', () => {
    test('a plaintext copy in the profile’s temp area, and only `{ ok, id }` for the page', async () => {
      const out = await stage(dappFile('s.txt'));
      expect(Object.keys(out).sort()).toEqual(['id', 'ok']);
      expect(out.ok).toBe(true);
      expect(out.id).toMatch(/^[0-9a-f]{64}$/);
      const files = tempFiles();
      expect(files).toHaveLength(1);
      expect(path.basename(files[0])).toBe('s.txt');
      expect(fs.readFileSync(files[0], 'utf8')).toBe('shared');
      // Not in the user's Downloads or anywhere a dialog chose: under <userData>/tmp.
      expect(path.relative(path.join(tmpDir, 'tmp'), files[0]).startsWith('..')).toBe(false);
      if (process.platform !== 'win32') expect(fs.statSync(files[0]).mode & 0o777).toBe(0o600);
      // The id names it for the publish page alone.
      expect(plainCopies.describe(out.id, { page: PUBLISH_PAGE })).toEqual({ name: 's.txt', size: 6 });
      expect(plainCopies.describe(out.id, { page: 'files' })).toBeNull();
      const entry = plainCopies.redeem(out.id, { page: PUBLISH_PAGE });
      expect(entry).toMatchObject({
        name: 's.txt',
        type: 'text/plain',
        author: KEY,
        realm: 'dev',
        cid: (await listed('s.txt')).cid,
      });
      // Staging publishes nothing, records nothing and logs nothing.
      expect((await listed('s.txt')).publications).toBeUndefined();
      expect(changeEvents()).not.toContain('file-published');
    });

    test('the export’s gate: unsealed is enough; sealed, nothing is staged', async () => {
      identityKeys._setForTests({ ...OPEN_IDENTITY, locked: true });
      expect((await stage(dappFile('s.txt'))).ok).toBe(true);
      expect((await stage(mine)).ok).toBe(true);
      expect(promptsSent()).toEqual([]);
      expect(tempFiles()).toHaveLength(2);
      plainCopies.clear();
      identityKeys._setForTests({ ...OPEN_IDENTITY, locked: true, sealed: true });
      expect(await stage(dappFile('s.txt'))).toMatchObject({ ok: false, refused: 'locked', sealed: true });
      identityKeys._setForTests({ exists: false, sealed: false, locked: false });
      expect(await stage(dappFile('s.txt'))).toMatchObject({ ok: false, refused: 'no_identity' });
      expect(tempFiles()).toEqual([]);
      expect(plainCopies.size()).toBe(0);
    });

    test('a private file is refused, whatever asks: only a file in Shared is staged', async () => {
      const read = jest.spyOn(filesService, 'userRead');
      try {
        expect(await stage(dappFile('p.txt'))).toEqual({ ok: false, refused: 'private' });
        // Unlocked or not: it is what the file is, not a gate the user can pass.
        identityKeys._setForTests({ ...OPEN_IDENTITY, locked: true });
        expect(await stage(dappFile('p.txt'))).toEqual({ ok: false, refused: 'private' });
        // Its bytes are never read, nothing is written in the clear and nothing asks for the unlock.
        expect(read).not.toHaveBeenCalled();
      } finally {
        read.mockRestore();
      }
      expect(promptsSent()).toEqual([]);
      expect(tempFiles()).toEqual([]);
      expect(plainCopies.size()).toBe(0);
      // The same dApp's shared file is staged.
      expect((await stage(dappFile('s.txt'))).ok).toBe(true);
    });

    test('a private window stages nothing; a file that is not there is missing; no path is taken', async () => {
      const privateSender = { ...win, isPrivate: true };
      expect(await stage(dappFile('s.txt'), privateSender)).toEqual({
        ok: false,
        refused: 'private_window',
      });
      for (const target of [
        dappFile('nope.txt'),
        { realm: 'web', author: KEY, name: 's.txt' },
        { path: path.join(tmpDir, 'mine.txt') },
        { realm: 'dev', author: KEY, name: '../mine.txt' },
        {},
        undefined,
        null,
        's.txt',
      ])
        expect(await stage(target)).toEqual({ ok: false, missing: true });
      expect(tempFiles()).toEqual([]);
    });
  });

  describe('the publication is recorded on the file (onUserPublished)', () => {
    test('a verified Swarm record, a change entry, and the pages are told', async () => {
      const { id } = await stage(dappFile('s.txt'));
      const staged = plainCopies.redeem(id, { page: PUBLISH_PAGE });
      const told = [];
      const before = electron.BrowserWindow.getAllWindows;
      electron.BrowserWindow.getAllWindows = () => [
        { isDestroyed: () => false, webContents: { send: (c, p) => told.push([c, p]) } },
      ];
      try {
        expect(core.onUserPublished(staged, REF.toUpperCase())).toBe(true);
      } finally {
        electron.BrowserWindow.getAllWindows = before;
      }
      expect((await listed('s.txt')).publications).toEqual({
        swarm: { ref: REF, at: expect.any(Number), verified: true },
      });
      expect((await listed('s.txt')).location).toBe('published');
      expect((await listed('p.txt')).publications).toBeUndefined();
      expect(rowsOf('change').at(-1)).toMatchObject({
        event: 'file-published',
        by: 'user',
        dapp: { key: KEY },
        detail: { name: 's.txt', provider: 'swarm' },
      });
      expect(told).toEqual([['dapps:changed', { key: null }]]);
    });

    test('the user’s own file: the entry names no dApp', async () => {
      const { id } = await stage(mine);
      expect(core.onUserPublished(plainCopies.redeem(id, { page: PUBLISH_PAGE }), REF)).toBe(true);
      expect((await listed('mine.txt')).publications.swarm).toMatchObject({ ref: REF, verified: true });
      const row = rowsOf('change').at(-1);
      expect(row).toMatchObject({ event: 'file-published', detail: { name: 'mine.txt' } });
      expect(row.dapp).toBeUndefined();
    });

    test('content changed, renamed or deleted since it was staged: no record and no entry', async () => {
      const guest = makeGuest(URL_CORE);
      const staged = async (name) =>
        plainCopies.redeem((await stage(dappFile(name))).id, { page: PUBLISH_PAGE });
      const changed = await staged('s.txt');
      await request(guest, 'files_write', { name: 's.txt', data: 'other bytes', type: 'text/plain' });
      expect(core.onUserPublished(changed, REF)).toBe(false);
      expect((await listed('s.txt')).publications).toBeUndefined();
      // A reference that is not one, and nothing at all.
      expect(core.onUserPublished(await staged('s.txt'), 'not-a-reference')).toBe(false);
      expect(core.onUserPublished(undefined, REF)).toBe(false);
      const gone = await staged('s.txt');
      await handlers['dapps:files-delete']({ sender: win }, { items: [dappFile('s.txt')] });
      expect(core.onUserPublished(gone, REF)).toBe(false);
      expect(changeEvents()).not.toContain('file-published');
      // Sealed since: the index cannot be read, the publish is not undone, nothing throws.
      const sealedLater = plainCopies.redeem((await stage(mine)).id, { page: PUBLISH_PAGE });
      identityKeys._setForTests({ ...OPEN_IDENTITY, locked: true, sealed: true });
      expect(core.onUserPublished(sealedLater, REF)).toBe(false);
    });
  });

  describe('Copy puts the file itself on the clipboard (dapps:files-copy)', () => {
    const onClipboard = () => plainCopies.clipboardPath();

    test('main writes a plaintext copy and names it on the clipboard as a file; the page gets no path', async () => {
      expect(await copy(dappFile('p.txt'))).toEqual({ ok: true, name: 'p.txt', size: 12 });
      expect(electron.clipboard.write).toHaveBeenCalledTimes(1);
      const [[item]] = electron.clipboard.write.mock.calls[0];
      expect(item).toBeInstanceOf(electron.ClipboardItem);
      const file = onClipboard();
      expect(tempFiles()).toEqual([file]);
      expect(path.basename(file)).toBe('p.txt');
      expect(fs.readFileSync(file, 'utf8')).toBe('kept private');
      if (process.platform !== 'win32') {
        expect(fs.statSync(file).mode & 0o777).toBe(0o600);
        expect(fs.statSync(path.dirname(file)).mode & 0o777).toBe(0o700);
      }
      // What is written names the file; it is never the file's text.
      const written = await Promise.all(
        item.types.map(async (t) => Buffer.from(await item.entries[t].arrayBuffer()))
      );
      for (const bytes of written) expect(bytes.toString()).not.toContain('kept private');
      const names = written.map((b) => `${b.toString()}${b.toString('utf16le')}`).join('\n');
      expect(names).toContain('p.txt');
      expect(electron.clipboard.writeText).not.toHaveBeenCalled();
      // Logged as the Safe's copy is: the file's name, size and mark.
      expect(rowsOf('change').at(-1)).toMatchObject({
        event: 'file-copied',
        by: 'user',
        dapp: { key: KEY },
        detail: { name: 'p.txt', size: 12, mark: 'private' },
      });
    });

    test('the copy outlives the click and is replaced by the next Copy', async () => {
      await copy(dappFile('p.txt'));
      const first = onClipboard();
      expect(fs.existsSync(first)).toBe(true);
      expect(await copy(mine)).toEqual({ ok: true, name: 'mine.txt', size: 4 });
      const second = onClipboard();
      expect(second).not.toBe(first);
      expect(fs.existsSync(first)).toBe(false);
      expect(tempFiles()).toEqual([second]);
      expect(fs.readFileSync(second, 'utf8')).toBe('mine');
      const row = rowsOf('change').at(-1);
      expect(row).toMatchObject({ event: 'file-copied', detail: { name: 'mine.txt', size: 4, mark: 'shared' } });
      expect(row.dapp).toBeUndefined();
      // The quit deletes it.
      plainCopies.clear();
      expect(tempFiles()).toEqual([]);
    });

    test('where the clipboard cannot take a file the answer is a refusal, with no text fallback', async () => {
      await copy(dappFile('s.txt'));
      const kept = onClipboard();
      const entries = changeEvents().length;
      electron.clipboard.write.mockRejectedValueOnce(new Error('no pasteboard'));
      expect(await copy(dappFile('p.txt'))).toEqual({ ok: false, refused: 'clipboard_unavailable' });
      expect(electron.clipboard.writeText).not.toHaveBeenCalled();
      // The refused copy is gone; the file the clipboard still names is not.
      expect(tempFiles()).toEqual([kept]);
      expect(onClipboard()).toBe(kept);
      expect(changeEvents()).toHaveLength(entries);
      // A build of Electron without the write.
      const write = electron.clipboard.write;
      delete electron.clipboard.write;
      try {
        expect(await copy(dappFile('p.txt'))).toEqual({ ok: false, refused: 'clipboard_unavailable' });
      } finally {
        electron.clipboard.write = write;
      }
      expect(tempFiles()).toEqual([kept]);
    });

    test('the export’s gate: unsealed is enough; sealed or with no identity nothing is copied', async () => {
      identityKeys._setForTests({ ...OPEN_IDENTITY, locked: true });
      expect((await copy(dappFile('p.txt'))).ok).toBe(true);
      expect(promptsSent()).toEqual([]);
      plainCopies.clear();
      electron.clipboard.write.mockClear();
      identityKeys._setForTests({ ...OPEN_IDENTITY, locked: true, sealed: true });
      expect(await copy(dappFile('p.txt'))).toMatchObject({ ok: false, refused: 'locked', sealed: true });
      identityKeys._setForTests({ exists: false, sealed: false, locked: false });
      expect(await copy(dappFile('p.txt'))).toMatchObject({ ok: false, refused: 'no_identity' });
      expect(electron.clipboard.write).not.toHaveBeenCalled();
      expect(tempFiles()).toEqual([]);
    });

    test('a file that is not there is missing, and nothing touches the clipboard', async () => {
      for (const target of [dappFile('nope.txt'), { path: '/etc/hosts' }, {}, undefined])
        expect(await copy(target)).toEqual({ ok: false, missing: true });
      expect(electron.clipboard.write).not.toHaveBeenCalled();
      expect(tempFiles()).toEqual([]);
    });
  });
});

describe('freedom://files in folders (SPEC §10.5): what the user’s nodes hold', () => {
  const win = {
    id: 885,
    getType: () => 'window',
    isDestroyed: () => false,
    send: (c, p) => chromeSent.push([c, p]),
    on: () => {},
  };
  const ref = (c) => c.repeat(64);
  const NOTES = 'notes.eth';
  const nodes = (sender) => handlers['dapps:files-nodes'](sender ? { sender } : {});
  const list = () => handlers['dapps:files-list']({});
  const toShared = (target, sender = win) => handlers['dapps:files-copy-to-shared']({ sender }, target);
  const nodeDelete = (target) => handlers['dapps:files-node-delete']({ sender: win }, target);
  const pin = (c, extra = {}) => ({
    ref: ref(c),
    reference: ref(c),
    path: '',
    address: `bzz://${ref(c)}/`,
    what: 'file',
    name: `${c}.txt`,
    origin: 'freedom://publish',
    others: [],
    outside: false,
    added: 1,
    size: 2,
    ...extra,
  });
  /** A production dapp the user added, with a context to write its files with. */
  const addNotes = () => {
    dappsStore.upsert(NOTES, { realm: 'web', manifest: { name: 'Field Notes' }, addedAt: 1 });
    grants.ensureEntry(NOTES);
    return { key: NOTES, realm: 'web', check: () => ({ ok: true, row: {} }) };
  };
  const write = (ctx, name, content, visibility = 'private') =>
    filesService.write(ctx, { name, data: Buffer.from(content), type: 'text/plain', visibility });

  beforeEach(() => {
    mockSwarm = { running: true, entries: [] };
    mockRadicle = { running: true, entries: [] };
    mockSeedsOf = () => [];
    mockSeedKeys = () => [];
    mockSwarmFiles = {};
    mockSwarmReads.length = 0;
    mockUnpins.length = 0;
    mockUnpinFails = false;
    mockNodeUnseeds.length = 0;
    mockNodeUnseedFails = false;
    mockUnseedCalls.length = 0;
    mockUnseedFails = false;
  });
  afterEach(() => {
    mockSwarm = { running: false, entries: [] };
    mockRadicle = { running: false, entries: [] };
    mockSeedsOf = () => ['rad:z1', 'rad:z2'];
    shipped.providerStatuses.mockImplementation(() => ({
      swarm: { status: 'available' },
      radicle: { status: 'available' },
    }));
  });

  describe('the folders (dapps:files-nodes)', () => {
    test('one for each node provider, running or not, in the registry’s order', async () => {
      mockSwarm = { running: false, entries: [] };
      expect(await nodes()).toEqual({
        folders: [
          { provider: 'swarm', running: false, available: true, entries: [] },
          { provider: 'radicle', running: true, available: true, entries: [] },
        ],
        gone: {},
      });
      // A provider whose setting is off is still the host's: listed, and said to be unavailable (§12.4).
      shipped.providerStatuses.mockImplementation(() => ({
        swarm: { status: 'unavailable', reason: 'disabled' },
        radicle: { status: 'available' },
      }));
      expect((await nodes()).folders.map((f) => [f.provider, f.available])).toEqual([
        ['swarm', false],
        ['radicle', true],
      ]);
    });

    test('a Swarm entry names who published it: the user, Freedom Agent, a dapp, or no one the host knows', async () => {
      addNotes();
      mockSwarm = {
        running: true,
        entries: [
          pin('a'),
          pin('b', { origin: 'freedom://agent' }),
          pin('c', { origin: NOTES, others: ['freedom://publish', 'press.example'] }),
          pin('d', { origin: 'dev:lab:3000' }),
          pin('e', { origin: null, outside: true, added: null, size: null }),
        ],
      };
      const out = await nodes();
      expect(out.folders[0].entries.map((e) => [e.name, e.author, e.others, e.realm, e.outside])).toEqual([
        ['a.txt', 'user', [], 'web', false],
        ['b.txt', 'agent', [], 'web', false],
        ['c.txt', NOTES, ['user', 'press.example'], 'web', false],
        ['d.txt', 'dev:lab:3000', [], 'dev', false],
        // Put on the node outside the host: the user's own doing.
        ['e.txt', 'user', [], 'web', true],
      ]);
      // The history's own word for who published is not sent on, nor what main reads an entry's file by.
      expect(
        out.folders[0].entries.every((e) => !('origin' in e) && !('reference' in e) && !('path' in e))
      ).toBe(true);
      expect(out.folders[0].entries[0]).toMatchObject({ ref: ref('a'), address: `bzz://${ref('a')}/`, added: 1, size: 2 });
      // An added dapp is named by the page's own list; a site that was never added is not a removed dapp.
      expect(out.gone).toEqual({
        'press.example': { name: null, removed: false },
        'dev:lab:3000': { name: null, removed: false },
      });
    });

    test('a removed dapp keeps the name the host last had for it, until it is added again', async () => {
      const guest = makeGuest(URL_CORE);
      await request(guest, 'dapp_getManifest');
      await addCore(guest, [{ id: 'files:own' }]);
      mockSwarm = { running: true, entries: [pin('a', { origin: KEY })] };
      expect((await nodes()).gone).toEqual({});
      expect((await list()).gone).toEqual({});
      core.removeDapp(KEY);
      expect(dappsStore.removedOf(KEY)).toMatchObject({ name: 'Fixture' });
      expect((await nodes()).gone).toEqual({ [KEY]: { name: 'Fixture', removed: true } });
      // The files' answer names it too, with no file of it left: the page hears
      // of a removal there, and does not ask the nodes again to learn of it.
      expect((await list()).gone).toEqual({ [KEY]: { name: 'Fixture', removed: true } });
      await request(guest, 'dapp_getManifest');
      await addCore(guest, [{ id: 'files:own' }]);
      expect(dappsStore.removedOf(KEY)).toBeNull();
      expect((await nodes()).gone).toEqual({});
      expect((await list()).gone).toEqual({});
      // The development realm is wiped whole: nothing of it is left to name.
      core.removeDapp(KEY);
      expect(dappsStore.removedOf(KEY)).not.toBeNull();
      dappsStore.wipeDev();
      expect(dappsStore.removedOf(KEY)).toBeNull();
    });

    test('a site whose sheet was never answered leaves no name behind', () => {
      dappsStore.upsert('press.example', { realm: 'web', name: 'Small Press' });
      dappsStore.remove('press.example');
      expect(dappsStore.removedOf('press.example')).toBeNull();
    });

    test('a repository is the dapp’s whose seed record names it, the first where a file holds more; else the user’s', async () => {
      addNotes();
      dappsStore.upsert('radio.eth', { realm: 'web', manifest: { name: 'Radio' }, addedAt: 2 });
      grants.ensureEntry('radio.eth');
      mockSeedsOf = (key) => (key === NOTES ? ['rad:z1', 'rad:z2'] : key === 'radio.eth' ? ['rad:z2'] : []);
      mockSeedKeys = () => [NOTES, 'radio.eth'];
      mockRadicle = {
        running: true,
        entries: [
          { rid: 'rad:z1', name: 'heartwood' },
          { rid: 'rad:z2', name: null },
          { rid: 'rad:zHand', name: 'by-hand' },
        ],
      };
      expect((await nodes()).folders[1]).toEqual({
        provider: 'radicle',
        running: true,
        available: true,
        entries: [
          { rid: 'rad:z1', name: 'heartwood', author: NOTES, realm: 'web' },
          // `radicle_seed` writes one record a repository (providers/radicle.md §8):
          // a second, of a file edited by hand, names no one on the page.
          { rid: 'rad:z2', name: null, author: NOTES, realm: 'web' },
          // Seeded by hand, the user's own, or kept when its dapp was removed.
          { rid: 'rad:zHand', name: 'by-hand', author: 'user', realm: 'web' },
        ],
      });
    });

    test('a repository seeded by a site that was never added is named as such, as its pins are', async () => {
      addNotes();
      // The site connected to Radicle the shipped way: the dapps store has nothing of it,
      // the Radicle store has its seed records (providers/radicle.md §8).
      mockSeedsOf = (key) => (key === 'press.example' ? ['rad:z1', 'rad:z2'] : key === NOTES ? ['rad:z2'] : []);
      mockSeedKeys = () => ['press.example', NOTES];
      mockRadicle = { running: true, entries: [{ rid: 'rad:z1', name: 'zine' }, { rid: 'rad:z2', name: null }] };
      const out = await nodes();
      expect(out.folders[1].entries.map((e) => [e.rid, e.author, e.others])).toEqual([
        ['rad:z1', 'press.example', undefined],
        ['rad:z2', 'press.example', undefined],
      ]);
      expect(out.gone).toEqual({ 'press.example': { name: null, removed: false } });
    });

    test('a dapp re-added after a signing-key change, its sheet not yet answered, reads as not added', async () => {
      addNotes();
      // A record with no grants: what Re-add… leaves until the next sheet is answered.
      dappsStore.upsert('press.example', { realm: 'web', name: 'Small Press' });
      mockSeedsOf = (key) => (key === 'press.example' ? ['rad:z1'] : []);
      mockSeedKeys = () => ['press.example'];
      mockRadicle = { running: true, entries: [{ rid: 'rad:z1', name: 'zine' }] };
      const out = await nodes();
      expect(out.folders[1].entries.map((e) => [e.rid, e.author])).toEqual([['rad:z1', 'press.example']]);
      expect(out.gone).toEqual({ 'press.example': { name: null, removed: false } });
    });

    test('nothing is listed while the dApps surfaces are closed, and the files list names no one', async () => {
      mockSwarm = { running: true, entries: [pin('a')] };
      identityKeys._setForTests({ ...OPEN_IDENTITY, sealed: true });
      expect(await nodes()).toEqual({ folders: [], gone: {} });
      identityKeys._setForTests({ exists: false, sealed: false, locked: false });
      expect(await nodes()).toEqual({ folders: [], gone: {} });
    });
  });

  describe('Copy to Shared (dapps:files-copy-to-shared)', () => {
    test('a dapp’s private file: a copy of the user’s in Shared, the original left, the dapp told nothing', async () => {
      const ctx = addNotes();
      await write(ctx, 'journal.md', 'private words');
      const target = { from: 'file', realm: 'web', author: NOTES, name: 'journal.md' };
      expect(await toShared(target)).toEqual({ ok: true, name: 'journal.md', size: 13 });
      const files = (await list()).items.map((f) => [f.author, f.name, f.visibility, f.location]);
      expect(files).toEqual(
        expect.arrayContaining([
          [NOTES, 'journal.md', 'private', 'local'],
          ['user', 'journal.md', 'shared', 'local'],
        ])
      );
      expect(files).toHaveLength(2);
      expect((await filesService.userRead('web', 'user', 'journal.md')).bytes.toString()).toBe('private words');
      // A name the user's files already have gains a numeric suffix.
      expect(await toShared(target)).toMatchObject({ ok: true, name: 'journal (2).md' });
      expect(rowsOf('change').filter((r) => r.event === 'file-copied-to-shared')).toMatchObject([
        { dapp: { key: NOTES }, detail: { name: 'journal.md', size: 13, from: 'private' } },
        { detail: { name: 'journal (2).md', from: 'private' } },
      ]);
      // Nothing of it is an entry of the dapp's own activity log.
      expect(logOf(NOTES)).toEqual([]);
    });

    test('it makes a private file readable by other dapps, so it needs the vault unlocked', async () => {
      const ctx = addNotes();
      await write(ctx, 'journal.md', 'p');
      identityKeys._setForTests({ ...OPEN_IDENTITY, locked: true });
      chromeSent.length = 0;
      const pending = toShared({ from: 'file', realm: 'web', author: NOTES, name: 'journal.md' });
      const prompt = await answerPrompt({ outcome: 'dismissed' });
      expect(prompt).toMatchObject({ kind: 'unlock' });
      expect(await pending).toEqual({ ok: false, refused: 'locked' });
      expect((await list()).items.map((f) => f.author)).toEqual([NOTES]);
      expect(changeEvents()).not.toContain('file-copied-to-shared');
    });

    test('only a private file is copied; nothing of the development realm is; what is not there is missing', async () => {
      const ctx = addNotes();
      await write(ctx, 'open.txt', 's', 'shared');
      expect(await toShared({ from: 'file', realm: 'web', author: NOTES, name: 'open.txt' })).toEqual({
        ok: false,
        missing: true,
      });
      for (const target of [
        { from: 'file', realm: 'web', author: NOTES, name: 'nope.txt' },
        { from: 'file', realm: 'web' },
        { from: 'held', realm: 'web', owner: NOTES, id: 'nope' },
        {},
        undefined,
      ])
        expect(await toShared(target)).toEqual({ ok: false, missing: true });
      const guest = makeGuest(URL_CORE);
      await request(guest, 'dapp_getManifest');
      await addCore(guest, [{ id: 'files:own' }]);
      await request(guest, 'files_write', { name: 'd.txt', data: 'd', type: 'text/plain', visibility: 'private' });
      for (const from of ['file', 'held'])
        expect(await toShared({ from, realm: 'dev', author: KEY, owner: KEY, name: 'd.txt' })).toEqual({
          ok: false,
          refused: 'development',
        });
      expect((await list()).items.filter((f) => f.author === 'user')).toEqual([]);
    });

    test('a file held from a previous build: copied the same way, and it stays where it is', async () => {
      const ctx = addNotes();
      await write(ctx, 'drafts.md', 'held words');
      expect(filesService.holdDapp(NOTES)).toMatchObject({ private: 1 });
      const [held] = (await list()).held;
      expect(held).toMatchObject({ owner: NOTES, name: 'drafts.md', realm: 'web' });
      expect(await toShared({ from: 'held', realm: 'web', owner: NOTES, id: held.id })).toEqual({
        ok: true,
        name: 'drafts.md',
        size: 10,
      });
      const after = await list();
      expect(after.items.map((f) => [f.author, f.name, f.visibility])).toEqual([['user', 'drafts.md', 'shared']]);
      expect(after.held).toHaveLength(1);
      expect(rowsOf('change').at(-1)).toMatchObject({
        event: 'file-copied-to-shared',
        dapp: { key: NOTES },
        detail: { from: 'previous-build' },
      });
    });

    test('Delete on a previous build’s file is logged as one, and folds with its own kind alone (§6.12)', async () => {
      const ctx = addNotes();
      await write(ctx, 'drafts.md', 'held words');
      await write(ctx, 'notes.md', 'more held words');
      expect(filesService.holdDapp(NOTES)).toMatchObject({ private: 2 });
      await write(ctx, 'own.md', 'the new build’s own');
      const del = (args) => handlers['dapps:files-delete']({ sender: win }, args);
      const heldOf = (f) => ({ realm: f.realm, owner: f.owner, id: f.id });
      const [first, second] = (await list()).held;
      expect(await del({ held: [heldOf(first)] })).toEqual({ ok: true });
      expect(await del({ held: [heldOf(second)] })).toEqual({ ok: true });
      expect(await del({ items: [{ realm: 'web', author: NOTES, name: 'own.md' }] })).toEqual({ ok: true });
      expect((await list()).held).toEqual([]);
      expect(rowsOf('change').slice(-2)).toMatchObject([
        { event: 'files-deleted', dapp: { key: NOTES }, count: 2, detail: { from: 'previous-build' } },
        { event: 'files-deleted', dapp: { key: NOTES }, detail: { files: 1 } },
      ]);
      expect(rowsOf('change').at(-1).detail.from).toBeUndefined();
      expect(rowsOf('change').at(-1).count || 1).toBe(1);
    });

    test('the one file a Swarm entry is: read from the node, with the host’s own verified record', async () => {
      mockSwarm = { running: true, entries: [pin('a', { name: 'seed-list.json', origin: 'freedom://agent' })] };
      mockSwarmFiles[ref('a')] = { name: 'seed-list.json', type: 'application/json', bytes: Buffer.from('{"a":1}') };
      // Nothing private is shared: the pool open is enough.
      identityKeys._setForTests({ ...OPEN_IDENTITY, locked: true });
      chromeSent.length = 0;
      expect(await toShared({ from: 'swarm', ref: ref('A') })).toEqual({ ok: true, name: 'seed-list.json', size: 7 });
      expect(promptsSent()).toEqual([]);
      expect((await list()).items).toMatchObject([
        {
          author: 'user',
          name: 'seed-list.json',
          type: 'application/json',
          visibility: 'shared',
          publications: { swarm: { ref: ref('a'), verified: true } },
        },
      ]);
      expect(rowsOf('change').at(-1)).toMatchObject({
        event: 'file-copied-to-shared',
        detail: { name: 'seed-list.json', size: 7, from: 'swarm' },
      });
      // The node gave no name: the entry's.
      mockSwarmFiles[ref('a')] = { name: '', type: '', bytes: Buffer.from('{}') };
      expect(await toShared({ from: 'swarm', ref: ref('a') })).toMatchObject({ ok: true, name: 'seed-list (2).json' });
      expect(mockSwarmReads).toEqual([
        [ref('a'), ''],
        [ref('a'), ''],
      ]);
    });

    test('the copy is named as the row is, made a name the pool takes', async () => {
      mockSwarm = {
        running: true,
        entries: [
          // Text published on freedom://publish: listed as "Text", uploaded under the node's "data".
          pin('a', { name: 'Text' }),
          // A pin from outside whose one file is in a folder: its row shows the path.
          pin('b', { name: 'notes/read\u2028me.md', path: 'notes/read\u2028me.md', outside: true, origin: null }),
          // A row with only its reference to show takes the node's name for the file.
          pin('c', { name: ref('c') }),
          pin('d', { name: ref('d') }),
        ],
      };
      mockSwarmFiles[ref('a')] = { name: 'data', type: 'text/plain', bytes: Buffer.from('hello') };
      mockSwarmFiles[ref('b')] = { name: 'readme.md', type: 'text/markdown', bytes: Buffer.from('# hi') };
      mockSwarmFiles[ref('c')] = { name: 'photo.png', type: '', bytes: Buffer.from('png') };
      mockSwarmFiles[ref('d')] = { name: '', type: '', bytes: Buffer.from('?') };
      expect(await toShared({ from: 'swarm', ref: ref('a') })).toMatchObject({ ok: true, name: 'Text' });
      expect(await toShared({ from: 'swarm', ref: ref('b') })).toMatchObject({ ok: true, name: 'readme.md' });
      expect(await toShared({ from: 'swarm', ref: ref('c') })).toMatchObject({ ok: true, name: 'photo.png' });
      expect(await toShared({ from: 'swarm', ref: ref('d') })).toMatchObject({ ok: true, name: ref('d') });
      // The file in a folder is read by its path in the manifest.
      expect(mockSwarmReads[1]).toEqual([ref('b'), 'notes/read\u2028me.md']);
    });

    test('an encrypted publish is read by its whole reference, the key with it', async () => {
      const whole = ref('a') + ref('f');
      mockSwarm = {
        running: true,
        entries: [pin('a', { name: 'draft.md', reference: whole, address: `bzz://${whole}/` })],
      };
      mockSwarmFiles[ref('a')] = { name: 'draft.md', type: 'text/markdown', bytes: Buffer.from('# draft') };
      expect(await toShared({ from: 'swarm', ref: ref('a') })).toMatchObject({ ok: true, name: 'draft.md' });
      expect(mockSwarmReads).toEqual([[whole, '']]);
    });

    test('not a folder, not an entry of the development realm, not what the node does not list or give', async () => {
      mockSwarm = {
        running: true,
        entries: [
          pin('a', { what: 'folder', name: 'site' }),
          pin('b', { origin: 'dev:lab:3000' }),
          pin('c'),
          pin('d'),
        ],
      };
      for (const c of ['a', 'b', 'c', 'd']) mockSwarmFiles[ref(c)] = { name: 'x.txt', type: 'text/plain', bytes: Buffer.from('x') };
      expect(await toShared({ from: 'swarm', ref: ref('a') })).toEqual({ ok: false, missing: true });
      expect(await toShared({ from: 'swarm', ref: ref('b') })).toEqual({ ok: false, refused: 'development' });
      expect(await toShared({ from: 'swarm', ref: ref('e') })).toEqual({ ok: false, missing: true });
      expect(await toShared({ from: 'swarm', ref: 'nope' })).toEqual({ ok: false, missing: true });
      delete mockSwarmFiles[ref('c')];
      expect(await toShared({ from: 'swarm', ref: ref('c') })).toEqual({ ok: false, missing: true });
      // What Add would refuse is refused the same way.
      const { LIMITS } = require('./files-service');
      mockSwarmFiles[ref('d')] = { name: 'big.bin', type: '', bytes: { length: LIMITS.FILE + 1 } };
      expect(await toShared({ from: 'swarm', ref: ref('d') })).toMatchObject({
        ok: false,
        error: { data: { reason: 'file_too_large', limit: LIMITS.FILE } },
      });
      expect((await list()).items).toEqual([]);
      expect(changeEvents()).not.toContain('file-copied-to-shared');
    });

    test('refused while the dApps surfaces are closed', async () => {
      identityKeys._setForTests({ ...OPEN_IDENTITY, sealed: true });
      expect(await toShared({ from: 'swarm', ref: ref('a') })).toMatchObject({ ok: false, refused: 'locked' });
    });
  });

  describe('Delete on a node entry (dapps:files-node-delete)', () => {
    test('a Swarm entry is unpinned, and nothing else changes: no file, no record', async () => {
      const added = await filesService.userAddCopy({
        name: 'zine.pdf',
        data: Buffer.from('%PDF-1.4'),
        publication: { provider: 'swarm', ref: ref('a') },
      });
      mockSwarm = { running: true, entries: [pin('a', { name: 'zine.pdf' })] };
      // The log names the entry as the folder lists it, whatever the page says of it.
      expect(await nodeDelete({ provider: 'swarm', ref: ref('A'), name: 'not its name' })).toEqual({ ok: true });
      expect(mockUnpins).toEqual([ref('a')]);
      expect((await list()).items).toMatchObject([
        { name: 'zine.pdf', cid: added.cid, publications: { swarm: { ref: ref('a'), verified: true } } },
      ]);
      expect(rowsOf('change').at(-1)).toMatchObject({
        event: 'node-entry-deleted',
        detail: { provider: 'swarm', name: 'zine.pdf' },
      });
    });

    test('only an entry the folder lists is deleted: a pin that is never listed is not the page’s to unpin', async () => {
      mockSwarm = { running: true, entries: [pin('a')] };
      mockRadicle = { running: true, entries: [{ rid: 'rad:zHand', name: 'by-hand' }] };
      expect(await nodeDelete({ provider: 'swarm', ref: ref('b') })).toEqual({ ok: false, missing: true });
      expect(await nodeDelete({ provider: 'swarm', ref: 'nope' })).toEqual({ ok: false, missing: true });
      expect(await nodeDelete({ provider: 'radicle', rid: 'rad:z9' })).toEqual({ ok: false, missing: true });
      expect(await nodeDelete({ provider: 'radicle', rid: 'https://example.org/' })).toEqual({ ok: false, missing: true });
      // A node that does not answer has deleted nothing.
      mockSwarm = { running: false, entries: [] };
      mockRadicle = { running: false, entries: [] };
      expect(await nodeDelete({ provider: 'swarm', ref: ref('a') })).toEqual({ ok: false });
      expect(await nodeDelete({ provider: 'radicle', rid: 'rad:zHand' })).toEqual({ ok: false });
      expect(mockUnpins).toEqual([]);
      expect(mockNodeUnseeds).toEqual([]);
      expect(changeEvents()).not.toContain('node-entry-deleted');
    });

    test('a node that could not is answered as not done, and nothing is logged', async () => {
      mockSwarm = { running: true, entries: [pin('a')] };
      mockRadicle = { running: true, entries: [{ rid: 'rad:zHand', name: 'by-hand' }] };
      mockUnpinFails = true;
      expect(await nodeDelete({ provider: 'swarm', ref: ref('a') })).toMatchObject({ ok: false });
      mockNodeUnseedFails = true;
      expect(await nodeDelete({ provider: 'radicle', rid: 'rad:zHand' })).toEqual({ ok: false });
      expect(await nodeDelete({ provider: 'ipfs', ref: ref('a') })).toEqual({ ok: false });
      expect(await nodeDelete()).toEqual({ ok: false });
      expect(changeEvents()).not.toContain('node-entry-deleted');
    });

    test('a repository a dapp seeded is unseeded as Unseed on its details page does, with every seed record', async () => {
      addNotes();
      mockSeedsOf = (key) => (key === NOTES ? ['rad:z1'] : []);
      mockRadicle = { running: true, entries: [{ rid: 'rad:z1', name: 'heartwood' }] };
      const rp = require('../radicle/radicle-permissions');
      expect(await nodeDelete({ provider: 'radicle', rid: 'rad:z1' })).toEqual({ ok: true });
      expect(mockUnseedCalls.map((c) => [c.method, c.rid, c.origin, c.opts.userDriven])).toEqual([
        ['radicle_unseed', 'rad:z1', NOTES, true],
      ]);
      expect(mockNodeUnseeds).toEqual([]);
      expect(rp.removeSeedRecord).toHaveBeenCalledWith('rad:z1');
      expect(rowsOf('change').at(-1)).toMatchObject({
        event: 'node-entry-deleted',
        detail: { provider: 'radicle', name: 'heartwood' },
      });
      // The dapp's own unseed failed: still seeded, its record kept.
      rp.removeSeedRecord.mockClear();
      mockUnseedFails = true;
      expect(await nodeDelete({ provider: 'radicle', rid: 'rad:z1' })).toEqual({ ok: false });
      expect(rp.removeSeedRecord).not.toHaveBeenCalled();
    });

    test('a repository no dapp seeded is the user’s own unseed, on the node', async () => {
      mockRadicle = { running: true, entries: [{ rid: 'rad:zHand', name: null }] };
      expect(await nodeDelete({ provider: 'radicle', rid: 'rad:zHand' })).toEqual({ ok: true });
      expect(mockNodeUnseeds).toEqual(['rad:zHand']);
      expect(mockUnseedCalls).toEqual([]);
      expect(rowsOf('change').at(-1).detail).toEqual({ provider: 'radicle', name: 'rad:zHand' });
    });

    test('refused while the dApps surfaces are closed, with the nodes untouched', async () => {
      identityKeys._setForTests({ ...OPEN_IDENTITY, sealed: true });
      expect(await nodeDelete({ provider: 'swarm', ref: ref('a') })).toMatchObject({ ok: false, refused: 'locked' });
      expect(mockUnpins).toEqual([]);
    });
  });
});

describe('Unseed on a dapp’s details page (dapps:radicle-unseed)', () => {
  const unseed = (rid, key = KEY) => handlers['dapps:radicle-unseed']({}, { key, rid });

  beforeEach(async () => {
    mockSeedsOf = () => ['rad:z1', 'rad:z2'];
    mockUnseedFails = false;
    mockUnseedCalls.length = 0;
    const guest = makeGuest(URL_CORE);
    await request(guest, 'dapp_getManifest');
    await addCore(guest, [{ id: 'files:own' }]);
  });
  afterEach(() => {
    mockUnseedFails = false;
  });

  test('the node is asked to stop seeding that one repository, as the user’s own act, and it is logged', async () => {
    expect(await unseed('rad:z1')).toEqual({ ok: true });
    expect(mockUnseedCalls.map((c) => [c.method, c.rid, c.origin, c.opts.userDriven])).toEqual([
      ['radicle_unseed', 'rad:z1', KEY, true],
    ]);
    const logged = rowsOf('change').filter((r) => r.event === 'provider-control');
    expect(logged).toHaveLength(1);
    expect(logged[0].detail).toMatchObject({ provider: 'radicle', action: 'unseed', target: 'rad:z1' });
  });

  test('a repository Radicle could not unseed is answered as not done, and nothing is logged', async () => {
    mockUnseedFails = true;
    expect(await unseed('rad:z1')).toEqual({ ok: false });
    expect(mockUnseedCalls).toHaveLength(1);
    expect(changeEvents()).not.toContain('provider-control');
  });

  test('refused while the dApps surfaces are closed, with the node untouched', async () => {
    identityKeys._setForTests({ ...OPEN_IDENTITY, sealed: true });
    expect(await unseed('rad:z1')).toMatchObject({ ok: false, refused: 'locked' });
    expect(mockUnseedCalls).toHaveLength(0);
  });
});

describe('the Swarm tile’s Feed identity (providers/swarm.md §9.2)', () => {
  const swarmDetails = shipped.swarmDetails;
  afterEach(() => {
    shipped.swarmDetails = swarmDetails;
    delete shipped.swarmIdentityAddress;
  });
  const identity = { id: 'app-scoped:0', mode: 'app-scoped', label: null, address: null };
  const withIdentity = (address) => {
    shipped.swarmDetails = () => ({
      connected: true,
      feeds: [],
      publishHistory: [],
      identity: { ...identity, address },
    });
  };
  const identityOf = async () =>
    (await handlers['dapps:get']({}, KEY)).sections.find((s) => s.id === 'swarm').swarm.identity;

  test('an identity no feed gave an address is asked of the vault; one that has it is left', async () => {
    const guest = makeGuest(URL_CORE);
    await request(guest, 'dapp_getManifest');
    await addCore(guest, [{ id: 'files:own' }]);
    withIdentity(null);
    shipped.swarmIdentityAddress = jest.fn(async () => '0xabc');
    expect(await identityOf()).toEqual({ ...identity, address: '0xabc' });
    expect(shipped.swarmIdentityAddress).toHaveBeenCalledWith(KEY);
    // The vault locked: no address, and the line reads “-”.
    shipped.swarmIdentityAddress = jest.fn(async () => null);
    expect((await identityOf()).address).toBeNull();
    // A feed of the identity gave it: the vault is not asked.
    withIdentity('0xfeed');
    shipped.swarmIdentityAddress.mockClear();
    expect((await identityOf()).address).toBe('0xfeed');
    expect(shipped.swarmIdentityAddress).not.toHaveBeenCalled();
  });
});
