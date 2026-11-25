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
jest.mock('../radicle/radicle-provider-ipc', () => ({
  executeRadicleMethod: async (method, params, origin, opts) => {
    mockUnseedCalls.push({ method, rid: params.rid, origin, opts, connected: mockRadicleConnected });
    return { rid: params.rid, seeded: false };
  },
}));
let mockRadicleConnected = true;
jest.mock('../radicle/radicle-permissions', () => ({
  listSeeds: () => ['rad:z1', 'rad:z2'],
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

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dapp-core-'));
  app.getPath.mockReturnValue(tmpDir);
  dappsStore._reset();
  grants._reset();
  activity._reset();
  identityKeys._reset();
  identityKeys._setForTests(OPEN_IDENTITY);
  filesService._reset();
  safeService._reset();
  agentHolds = false;
  core._internals.resetBudgets();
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
      isPrivateWebContents: () => false,
      isAgentPage: () => agentHolds,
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
    expect(grant.capabilities).toEqual([
      { id: 'files:own', tier: 'consent', alwaysAllow: false, enabled: true },
      { id: 'swarm:publish', tier: 'per-call', alwaysAllow: true, enabled: true },
    ]);
    expect(shipped.projectGrants).toHaveBeenCalledWith(
      'dev:core:8080',
      expect.arrayContaining([expect.objectContaining({ id: 'swarm:publish', alwaysAllow: true })])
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
    expect(activity.get('dev:core:8080').map((e) => e.action)).toEqual(['write', 'added']);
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
      expect(prompt.model.rows.map((r) => r.id)).toEqual(swarmIds);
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
    core.recordShippedActivity('dev:core:8080', 'swarm', 'swarm_publishData', {
      target: 'x',
      auto: true,
    });
    expect(activity.get('dev:core:8080')[0]).toMatchObject({
      provider: 'swarm',
      action: 'publishData',
      auto: true,
    });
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

  test('removal unlinks data, grants, record and activity', async () => {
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
    expect(activity.get('dev:core:8080')).toEqual([]);
    expect(filesService.userList('dev')).toEqual([]);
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

  test('an update that adds a row offers it unticked; a scope on a Files row makes the build invalid (§6.3)', async () => {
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
    expect(activity.get('dev:core:8080')[0].target).toContain('signing key rotated');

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
    });
    await handlers['dapps:prompt-answer']({}, { token: prompt.token, answer: { outcome: 'set', bytes: GiB } });
    expect((await p1).result.size).toBe(2048);
    expect(grants.getAllowance('dev:core:8080')).toBe(GiB);
    // Only the figure changed: no grant, no activity beyond the write itself.
    expect(activity.get('dev:core:8080').map((e) => e.action)).toEqual(['write', 'added']);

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
    const log = activity.get(KEY).filter((e) => e.provider === 'safe');
    expect(log.map((e) => [e.action, e.size])).toEqual([
      ['delete', 0],
      ['delete', 2],
      ['set', 2],
      ['set', 7],
    ]);
    expect(JSON.stringify(log)).not.toContain('my-key');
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
    const log = activity.get(KEY).filter((e) => e.provider === 'files');
    expect(log.map((e) => [e.action, e.source, e.target, e.mark])).toEqual([
      ['setVisibility', undefined, 'copy.txt', 'private'],
      ['copy', 'dev:other:8080/theirs.txt', 'copy.txt', 'shared'],
      ['rename', 'n.txt', 'm.txt', 'private'],
      ['write', undefined, 'n.txt', 'private'],
    ]);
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
      },
    });
    expect((await pending).error).toMatchObject({ code: 4100, data: { reason: 'agent_custody' } });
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
      expect((await pending).error).toBeUndefined();
    }
    expect(promptsSent()).toHaveLength(calls.length);
    // Files reads are not prompted.
    chromeSent.length = 0;
    expect((await request(guest, 'files_list', { author: 'self' })).result.items).toHaveLength(2);
    expect((await request(guest, 'files_read', { name: 'a.txt' })).result.size).toBe(5);
    expect(promptsSent()).toEqual([]);
  });

  test('a safe write shows its action and size, never the key or the value', async () => {
    const guest = await add();
    let pending = request(guest, 'safe_set', { key: 'the-key', json: '"the-value"' });
    const prompt = await answerPrompt({ outcome: 'allow' });
    expect(prompt.model.write).toEqual({ provider: 'safe', action: 'set', size: 11 });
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
    expect((await answerPrompt({ outcome: 'allow' })).kind).toBe('custody-safe-read');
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

  test('the explorer: marks change on dapp files, narrowing never gated, sharing is', async () => {
    const guest = makeGuest(URL_CORE);
    await request(guest, 'dapp_getManifest');
    await addCore(guest, [{ id: 'files:own' }]);
    await request(guest, 'files_write', { name: 'a.txt', data: 'a', type: 'text/plain' });
    const win = {
      id: 779,
      getType: () => 'window',
      isDestroyed: () => false,
      send: (c, p) => chromeSent.push([c, p]),
      on: () => {},
    };
    const setMark = (visibility) =>
      handlers['dapps:files-set-visibility'](
        { sender: win },
        { realm: 'dev', author: KEY, name: 'a.txt', visibility }
      );
    identityKeys._setForTests({ ...OPEN_IDENTITY, locked: true });
    chromeSent.length = 0;
    await setMark('private');
    expect(promptsSent()).toEqual([]);
    const list = await handlers['dapps:files-list']({});
    expect(list.items).toMatchObject([{ realm: 'dev', visibility: 'private' }]);
    const widening = setMark('shared');
    expect((await answerPrompt({ outcome: 'dismissed' })).kind).toBe('unlock');
    await widening;
    expect((await handlers['dapps:files-list']({})).items[0].visibility).toBe('private');
    // Sealed: usage and nothing else.
    identityKeys._setForTests({ ...OPEN_IDENTITY, sealed: true });
    expect(await handlers['dapps:files-list']({})).toMatchObject({
      ok: false,
      state: 'sealed',
      items: [],
      held: [],
      summary: { poolUsed: 0 },
    });
    // The pane's figures (§10.2).
    expect(await handlers['dapps:summary']({})).toMatchObject({
      safeTotal: 0,
      poolUsed: 0,
      store: 'sealed',
    });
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
