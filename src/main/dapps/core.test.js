const path = require('path');
const fs = require('fs');
const os = require('os');

// Electron surface the core touches: stores under userData, a sender frame,
// a chrome window to draw prompts in, and safeStorage for the files key.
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
  safeStorage: {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'keychain',
    encryptString: (s) => Buffer.from(`w:${s}`),
    decryptString: (b) => b.toString().slice(2),
  },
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
    files: {
      private: { why: 'Keeps data.' },
      'read-shared': { why: 'Reads.' },
    },
    swarm: { publish: { why: 'Publishes.' } },
  },
};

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
    core.registerDappsIpc({ isPrivateWebContents: () => false, isAgentPage: () => false });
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
    expect(p.providers.map((x) => x.id)).toEqual(['files', 'swarm', 'radicle']);
    // A site without a record learns the host build, not the user's state (§6.2).
    for (const prov of p.providers) {
      expect(prov).not.toHaveProperty('status');
      expect(prov).not.toHaveProperty('reason');
      expect(prov.methods.length).toBeGreaterThan(0);
    }
    expect(p.providers[0].limits.privateBytes).toBe(536870912);
    // The limits are this build's fixed figures; the pool cap is the user's.
    expect(p.providers[0].limits).not.toHaveProperty('poolBytes');
    const m = (await request(guest, 'dapp_getManifest')).result;
    expect(m).toEqual({ version: '1.0.0', reference: '', signed: false, updatePending: false });
    const priv = (await request(guest, 'files_getQuota', { root: 'private' })).result;
    expect(priv).toMatchObject({ limit: 536870912, used: 0, free: 536870912, count: 0 });
    // The shared defaults do not follow the user's cap either.
    grants.setPoolCap(5);
    const sh = (await request(guest, 'files_getQuota', { root: 'shared' })).result;
    expect(sh).not.toHaveProperty('pool');
    expect(sh).toMatchObject({ used: 0, limit: 1024 ** 3, free: 1024 ** 3 });
    grants.setPoolCap(8 * 1024 ** 3);
    expect((await request(guest, 'files_list', { root: 'private' })).error).toMatchObject({
      code: 4100,
      data: { reason: 'unauthorized' },
    });
    expect((await request(guest, 'nope_x')).error.code).toBe(4200);
    expect((await request(guest, 'dapp_fetch', { url: 'ipfs://x' })).error.code).toBe(4200);
  });

  test('consent: not_in_manifest without a sheet; the sheet is sent to the chrome; Add records the dapp', async () => {
    const guest = makeGuest('http://core.localhost:8080/');
    await request(guest, 'dapp_getManifest');
    expect(
      (
        await request(guest, 'dapp_requestCapabilities', {
          capabilities: [{ id: 'files:write-shared' }],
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
          capabilities: [{ id: 'files:read-shared', scope: { types: ['text/*'] } }],
        })
      ).error
    ).toMatchObject({ code: -32602, data: { reason: 'invalid_params' } });

    const pending = request(guest, 'dapp_requestCapabilities', {
      capabilities: [{ id: 'files:private' }, { id: 'swarm:publish' }],
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(chromeSent).toHaveLength(1);
    const [channel, prompt] = chromeSent[0];
    expect(channel).toBe('dapps:prompt');
    expect(prompt.kind).toBe('consent');
    expect(prompt.model.key).toBe('dev:core:8080');
    expect(prompt.model.isFirst).toBe(true);
    expect(prompt.model.rows.map((r) => r.id)).toEqual(['files:private', 'swarm:publish']);
    expect(prompt.model.rows[1].alwaysAllowEligible).toBe(true);
    // A second sheet in the same window is busy.
    expect(
      (
        await request(guest, 'dapp_requestCapabilities', {
          capabilities: [{ id: 'files:private' }],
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
            { id: 'files:private', ticked: true },
            { id: 'swarm:publish', ticked: true, alwaysAllow: true },
          ],
        },
      }
    );
    const grant = (await pending).result;
    expect(grant.enabled).toBe(true);
    expect(grant.capabilities).toEqual([
      { id: 'files:private', tier: 'consent', alwaysAllow: false, enabled: true },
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
        capabilities: [{ id: 'files:private' }, { id: 'swarm:publish' }],
      })
    ).result;
    expect(again.capabilities).toHaveLength(2);
    expect(chromeSent).toHaveLength(0);
    // Files work now and are rate-limited per key.
    const w = (
      await request(guest, 'files_write', {
        root: 'private',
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
        capabilities: [{ id: 'files:private' }],
      });
      await new Promise((r) => setTimeout(r, 10));
      await handlers['dapps:prompt-answer'](
        {},
        {
          token: chromeSent[0][1].token,
          answer: { outcome: 'add', rows: [{ id: 'files:private', ticked: true }] },
        }
      );
      expect((await pending).result.capabilities.map((c) => c.id)).toEqual(['files:private']);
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
        'files:private',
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
      capabilities: [{ id: 'files:private' }],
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
          capabilities: [{ id: 'files:private' }],
        })
      ).error.data.reason
    ).toBe('user_rejected');
    expect(
      (
        await request(guest, 'dapp_requestCapabilities', {
          capabilities: [{ id: 'files:private' }],
        })
      ).error.data.reason
    ).toBe('user_rejected');
    expect(
      (
        await request(guest, 'dapp_requestCapabilities', {
          capabilities: [{ id: 'files:private' }],
        })
      ).error.data.reason
    ).toBe('cooldown');
    guest.emit('did-navigate');
    chromeSent.length = 0;
    request(guest, 'dapp_requestCapabilities', { capabilities: [{ id: 'files:private' }] });
    await new Promise((r) => setTimeout(r, 10));
    expect(chromeSent).toHaveLength(1);
  });

  test('navigation withdraws a pending sheet with 4001 navigated', async () => {
    const guest = makeGuest('http://core.localhost:8080/');
    await request(guest, 'dapp_getManifest');
    const pending = request(guest, 'dapp_requestCapabilities', {
      capabilities: [{ id: 'files:private' }],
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
      capabilities: [{ id: 'files:private' }, { id: 'swarm:publish' }],
    });
    await new Promise((r) => setTimeout(r, 10));
    await handlers['dapps:prompt-answer'](
      {},
      {
        token: chromeSent[0][1].token,
        answer: {
          outcome: 'add',
          rows: [
            { id: 'files:private', ticked: true },
            { id: 'swarm:publish', ticked: true },
          ],
        },
      }
    );
    await pending;

    const v2 = {
      ...manifestV1,
      version: '2.0.0',
      capabilities: { files: { private: { why: 'Keeps data.' }, 'write-shared': { why: 'New.' } } },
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
    expect((await request(guest2, 'files_list', { root: 'private' })).error).toMatchObject({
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
    expect(model.addedRows.map((r) => r.id)).toEqual(['files:write-shared']);
    expect(model.removed.map((r) => r.id).sort()).toEqual(['files:read-shared', 'swarm:publish']);
    expect(core.resolvePending('dev:core:8080', 'decline')).toEqual({ ok: true, declined: true });
    expect(dappsStore.get('dev:core:8080').pending.kind).toBe('update');
    expect(
      core.resolvePending('dev:core:8080', 'approve', [{ id: 'files:write-shared', ticked: false }])
        .applied
    ).toBe(true);
    const g = grants.getGrant('dev:core:8080');
    expect(g.capabilities.map((c) => c.id)).toEqual(['files:private']);
    expect(shipped.revokeProjected).toHaveBeenCalledWith(
      'dev:core:8080',
      ['swarm:publish'],
      expect.anything()
    );
    expect(dappsStore.get('dev:core:8080').manifest.version).toBe('2.0.0');
    expect((await request(guest2, 'files_list', { root: 'private' })).result.items).toEqual([]);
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
    expect((await request(guest, 'files_list', { root: 'private' })).error.data.reason).toBe(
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
      capabilities: [{ id: 'files:private' }],
    });
    await new Promise((r) => setTimeout(r, 10));
    await handlers['dapps:prompt-answer'](
      {},
      {
        token: chromeSent[0][1].token,
        answer: { outcome: 'add', rows: [{ id: 'files:private', ticked: true }] },
      }
    );
    await pending;
    await request(guest, 'files_write', {
      root: 'private',
      name: 'a.txt',
      data: 'hi',
      type: 'text/plain',
    });
    const r = core.removeDapp('dev:core:8080');
    expect(r.privateFiles).toBe(1);
    expect(dappsStore.get('dev:core:8080')).toBeNull();
    expect(grants.getGrant('dev:core:8080').capabilities).toEqual([]);
    expect(activity.get('dev:core:8080')).toEqual([]);
    expect(filesService.userListPrivate()).toEqual([]);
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
    await addWithRows(guest, ['files:private']);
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
    await addWithRows(guest, ['files:private', 'swarm:publish']);
    expect(
      (
        await request(guest, 'dapp_requestCapabilities', {
          capabilities: [{ id: 'files:private', scope: { types: 'x' } }],
        })
      ).error
    ).toMatchObject({ code: -32602, data: { reason: 'invalid_params' } });
    expect(
      (
        await request(guest, 'dapp_requestCapabilities', {
          capabilities: [{ id: 'files:private', scope: { other: [] } }],
        })
      ).error
    ).toMatchObject({ code: -32602 });
    const pending = request(guest, 'dapp_requestCapabilities', {
      capabilities: [{ id: 'files:private' }, { id: 'swarm:publish' }, { id: 'files:read-shared' }],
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
            { id: 'files:private', ticked: true },
            { id: 'swarm:publish', ticked: false },
            { id: 'files:read-shared', ticked: true },
          ],
        },
      }
    );
    const grant = (await pending).result;
    expect(grant.capabilities.map((c) => c.id).sort()).toEqual(['files:private', 'files:read-shared']);
    expect(shipped.revokeProjected).toHaveBeenCalledWith('dev:core:8080', ['swarm:publish'], {
      remainingIds: ['files:private'],
    });
  });

  test('an answer from a window that did not draw the sheet is ignored', async () => {
    const guest = makeGuest('http://core.localhost:8080/');
    await request(guest, 'dapp_getManifest');
    const pending = request(guest, 'dapp_requestCapabilities', { capabilities: [{ id: 'files:private' }] });
    await new Promise((r) => setTimeout(r, 10));
    const token = chromeSent.at(-1)[1].token;
    expect(
      await handlers['dapps:prompt-answer'](
        { sender: { id: 999 } },
        { token, answer: { outcome: 'add', rows: [{ id: 'files:private', ticked: true }] } }
      )
    ).toBe(false);
    expect(grants.isAdded('dev:core:8080')).toBe(false);
    core._internals.broker.cancelForGuest(guest.id, 'navigated');
    await expect(pending).resolves.toMatchObject({ error: { data: { reason: 'navigated' } } });
  });

  test('a never-added site without a manifest is no_manifest; with one it is unauthorized', async () => {
    const guest = makeGuest('http://none.localhost:8080/');
    await request(guest, 'dapp_getProviders');
    expect((await request(guest, 'files_list', { root: 'private' })).error).toMatchObject({
      code: 4100,
      data: { reason: 'no_manifest' },
    });
    const withManifest = makeGuest('http://core.localhost:8080/');
    await request(withManifest, 'dapp_getManifest');
    expect((await request(withManifest, 'files_list', { root: 'private' })).error).toMatchObject({
      data: { reason: 'unauthorized' },
    });
  });

  test('acknowledging a missing manifest keeps the recorded reference and manifest (§5.6)', async () => {
    const guest = makeGuest('http://core.localhost:8080/');
    await addWithRows(guest, ['files:private']);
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
    await addWithRows(guest, ['files:read-shared']);
    expect(grants.getGrant('dev:core:8080').capabilities[0].scope).toBeFalsy();
    const scoped = JSON.parse(JSON.stringify(manifestV1));
    scoped.version = '1.1.0';
    scoped.capabilities.files['read-shared'].scope = { types: ['image/*'] };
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
      await addCore(guest, [{ id: 'files:private' }]);
      // Added: status and reason are reported; the pool stays hidden without a shared row.
      const p = (await request(guest, 'dapp_getProviders')).result;
      expect(p.providers.every((x) => x.status === 'available')).toBe(true);
      const sh = (await request(guest, 'files_getQuota', { root: 'shared' })).result;
      expect(sh).not.toHaveProperty('pool');
      expect(sh.free).toBe(sh.limit - sh.used);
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

  test('files:read-shared takes no scope; a shared listing names types; dapp_getIdentityState (§6.3, §4, §7.4)', async () => {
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
          capabilities: [{ id: 'files:read-shared', scope: { types: ['image/png'] } }],
        })
      ).error
    ).toMatchObject({ code: -32602, data: { reason: 'invalid_params' } });
    const g = await addCore(guest, [{ id: 'files:read-shared' }]);
    expect(g.capabilities[0]).toMatchObject({ id: 'files:read-shared' });
    expect(g.capabilities[0].scope).toBeUndefined();
    expect((await request(guest, 'files_list', { root: 'shared' })).error).toMatchObject({
      code: -32602,
      data: { reason: 'types_required' },
    });
    expect((await request(guest, 'files_subscribe', { root: 'shared' })).error).toMatchObject({
      data: { reason: 'types_required' },
    });
    expect(
      (await request(guest, 'files_list', { root: 'shared', types: ['image/*'] })).result.items
    ).toEqual([]);
    expect(
      (await request(guest, 'files_list', { root: 'shared', author: 'self' })).result.items
    ).toEqual([]);
    expect(
      (await request(guest, 'files_subscribe', { root: 'shared', types: ['text/*'], suffix: '.s' }))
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
      capabilities: [{ id: 'files:private' }],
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
      (await request(guest, 'dapp_requestCapabilities', { capabilities: [{ id: 'files:private' }] }))
        .error
    ).toMatchObject({ data: { reason: 'no_identity' } });
    expect(chromeSent).toHaveLength(0);
    // Every other capability-gated call stays `unauthorized`; the public tier works.
    expect((await request(guest, 'files_list', { root: 'private' })).error).toMatchObject({
      data: { reason: 'unauthorized' },
    });
    expect((await request(guest, 'files_getQuota', { root: 'private' })).result.used).toBe(0);
    // A fresh document asks again; the identity comes into being while the
    // step waits (onboarding completes): it settles into the sheet.
    guest.emit('did-navigate');
    pending = request(guest, 'dapp_requestCapabilities', { capabilities: [{ id: 'files:private' }] });
    await new Promise((r) => setTimeout(r, 10));
    expect(chromeSent[chromeSent.length - 1][1]).toMatchObject({ kind: 'create-identity' });
    identityKeys._setForTests(OPEN_IDENTITY);
    await new Promise((r) => setTimeout(r, 10));
    const sheet = chromeSent[chromeSent.length - 1][1];
    expect(sheet.kind).toBe('consent');
    await handlers['dapps:prompt-answer']({}, {
      token: sheet.token,
      answer: { outcome: 'add', rows: [{ id: 'files:private', ticked: true }] },
    });
    expect((await pending).result.capabilities.map((c) => c.id)).toEqual(['files:private']);

    // Locked: a private write shows the unlock prompt; getQuota never does.
    identityKeys._setForTests({ ...OPEN_IDENTITY, locked: true });
    expect((await request(guest, 'files_getQuota', { root: 'private' })).result.used).toBe(0);
    chromeSent.length = 0;
    const write = () =>
      request(guest, 'files_write', { root: 'private', name: 'a.txt', data: 'hi', type: 'text/plain' });
    pending = write();
    await new Promise((r) => setTimeout(r, 10));
    const unlock = chromeSent[chromeSent.length - 1][1];
    expect(unlock).toMatchObject({ kind: 'unlock', model: { root: 'private', locked: true } });
    // The unlock comes from elsewhere (the pane's Unlock): the prompt settles and the write proceeds.
    identityKeys._setForTests(OPEN_IDENTITY);
    expect((await pending).result.size).toBe(2);
    // A dismissed prompt is `locked`, cached for the document; a reload forgets it.
    identityKeys._setForTests({ ...OPEN_IDENTITY, locked: true });
    chromeSent.length = 0;
    pending = write();
    await new Promise((r) => setTimeout(r, 10));
    await handlers['dapps:prompt-answer']({}, {
      token: chromeSent[chromeSent.length - 1][1].token,
      answer: { outcome: 'dismissed' },
    });
    expect((await pending).error).toMatchObject({ code: 4100, data: { reason: 'locked' } });
    chromeSent.length = 0;
    expect((await write()).error).toMatchObject({ data: { reason: 'locked' } });
    expect(chromeSent).toHaveLength(0);
    // Shared calls are not gated once unsealed; sealed gates them too.
    expect((await request(guest, 'files_list', { root: 'shared', types: ['text/*'] })).error).toMatchObject({
      data: { reason: 'unauthorized' },
    });
    guest.emit('did-navigate');
    identityKeys._setForTests({ ...OPEN_IDENTITY, sealed: true });
    pending = write();
    await new Promise((r) => setTimeout(r, 10));
    expect(chromeSent[chromeSent.length - 1][1]).toMatchObject({ kind: 'unlock', model: { sealed: true } });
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
    await addCore(guest, [{ id: 'files:private' }]);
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
    expect(grants.getGrant('dev:core:8080').capabilities.map((c) => c.id)).toEqual(['files:private']);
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

  test('a shared write over the allowance raises the storage prompt; a preset lets it through, Not now is 4300 and cached (files.md §8.8, P58)', async () => {
    const GiB = 1024 * 1024 * 1024;
    const guest = makeGuest('http://core.localhost:8080/');
    await request(guest, 'dapp_getManifest');
    fetchResponses['http://core.localhost:8080/freedom-manifest.json'] = {
      status: 200,
      body: MANIFEST_BYTES({
        ...manifestV1,
        capabilities: { files: { 'write-shared': { why: 'Writes.' } } },
      }),
    };
    core._internals.siteCache.clear();
    await request(guest, 'dapp_getManifest');
    await addCore(guest, [{ id: 'files:write-shared' }]);
    grants.setSharedAllowance('dev:core:8080', 1024);
    let gestureAt = Date.now();
    core._internals.setGestureProbe(() => gestureAt);
    const write = (name) =>
      request(guest, 'files_write', {
        root: 'shared',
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
    expect(grants.getSharedAllowance('dev:core:8080')).toBe(GiB);
    // Only the figure changed: no grant, no activity beyond the write itself.
    expect(activity.get('dev:core:8080').map((e) => e.action)).toEqual(['write', 'added']);

    // Not now: 4300 dapp_quota, and the decline is cached for the document.
    grants.setSharedAllowance('dev:core:8080', 1024);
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

  test('files_getQuota shows the pool only to a dapp holding a shared row (N3)', async () => {
    const guest = makeGuest('http://core.localhost:8080/');
    await addCore(guest, [{ id: 'files:private' }, { id: 'files:read-shared' }]);
    const sh = (await request(guest, 'files_getQuota', { root: 'shared' })).result;
    expect(sh.pool).toMatchObject({ limit: expect.any(Number), used: expect.any(Number), free: expect.any(Number) });
    expect(sh.free).toBe(Math.min(sh.limit - sh.used, sh.pool.free));
    grants.revoke('dev:core:8080', ['files:read-shared']);
    expect((await request(guest, 'files_getQuota', { root: 'shared' })).result).not.toHaveProperty('pool');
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
