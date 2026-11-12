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
jest.mock('electron-log', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));
jest.mock('../settings-store', () => ({
  loadSettings: () => ({ dappsDeveloperRealm: true, dappsShowIndicator: true }),
  onSettingsChanged: () => () => {},
}));
jest.mock('./shipped-providers', () => ({
  projectGrants: jest.fn(),
  revokeProjected: jest.fn(),
  projectAlwaysAllow: jest.fn(),
  walletConnection: () => null,
  disconnectWallet: jest.fn(),
  swarmDetails: () => ({ connected: false, feeds: [], publishHistory: [] }),
  radicleDetails: () => ({ connected: false, signing: false, seeds: [] }),
  providerStatuses: () => ({ swarm: { status: 'available' }, radicle: { status: 'available' } }),
}));

const { app } = require('electron');
const dappsStore = require('./dapps-store');
const grants = require('./grants-store');
const activity = require('./activity-log');
const cryptoStore = require('./crypto-store');
const { filesService } = require('./files-service');
const shipped = require('./shipped-providers');
const core = require('./core');

const MANIFEST_BYTES = (m) => Buffer.from(JSON.stringify(m));
const manifestV1 = {
  schema: 'freedom-manifest/2',
  name: 'Fixture',
  description: 'A fixture.',
  icon: './icon.png',
  version: '1.0.0',
  capabilities: {
    files: {
      private: { why: 'Keeps data.' },
      'read-shared': { why: 'Reads.', scope: { types: ['image/*'] } },
    },
    swarm: { publish: { why: 'Publishes.' } },
  },
};

let tmpDir;
let fetchResponses;
let nextHostId = 1;
function makeSession() {
  return {
    fetch: async (url) => {
      const r = fetchResponses[url] || { status: 404, body: Buffer.alloc(0) };
      return {
        ok: r.status >= 200 && r.status < 300,
        status: r.status,
        headers: { forEach: (fn) => Object.entries(r.headers || {}).forEach(([k, v]) => fn(v, k)) },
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
const request = (guest, method, params) =>
  handlers['dapp:request'](eventFor(guest), { method, params });

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dapp-core-'));
  app.getPath.mockReturnValue(tmpDir);
  dappsStore._reset();
  grants._reset();
  activity._reset();
  cryptoStore._reset();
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
    const m = (await request(guest, 'dapp_getManifest')).result;
    expect(m).toEqual({ version: '1.0.0', reference: '', signed: false, updatePending: false });
    expect((await request(guest, 'files_getQuota', { root: 'private' })).result.limit).toBe(
      536870912
    );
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
    // Scope outside the manifest's is not_in_manifest either.
    expect(
      (
        await request(guest, 'dapp_requestCapabilities', {
          capabilities: [{ id: 'files:read-shared', scope: { types: ['text/*'] } }],
        })
      ).error
    ).toMatchObject({ data: { reason: 'not_in_manifest' } });

    const pending = request(guest, 'dapp_requestCapabilities', {
      capabilities: [{ id: 'files:private' }, { id: 'swarm:publish' }],
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(chromeSent).toHaveLength(1);
    const [channel, prompt] = chromeSent[0];
    expect(channel).toBe('dapps:prompt');
    expect(prompt.kind).toBe('consent');
    expect(prompt.model.key).toBe('dev:core');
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
      'dev:core',
      expect.arrayContaining([expect.objectContaining({ id: 'swarm:publish', alwaysAllow: true })])
    );
    expect(dappsStore.get('dev:core').manifest.version).toBe('1.0.0');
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
    expect(activity.get('dev:core').map((e) => e.action)).toEqual(['write', 'added']);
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
      { key: 'dev:core', scheme: 'dev', realm: 'dev', origin: 'http://core.localhost:8080/' },
      guest2.session,
      { force: true }
    );
    expect(dappsStore.get('dev:core').pending.kind).toBe('update');
    expect((await request(guest2, 'files_list', { root: 'private' })).error).toMatchObject({
      code: 4100,
      data: { reason: 'update_pending' },
    });
    const m = (await request(guest2, 'dapp_getManifest')).result;
    expect(m).toMatchObject({ version: '1.0.0', updatePending: true, pendingVersion: '2.0.0' });

    const model = core.pendingModel('dev:core');
    expect(model.addedRows.map((r) => r.id)).toEqual(['files:write-shared']);
    expect(model.removed.map((r) => r.id).sort()).toEqual(['files:read-shared', 'swarm:publish']);
    expect(core.resolvePending('dev:core', 'decline')).toEqual({ ok: true, declined: true });
    expect(dappsStore.get('dev:core').pending.kind).toBe('update');
    expect(
      core.resolvePending('dev:core', 'approve', [{ id: 'files:write-shared', ticked: false }])
        .applied
    ).toBe(true);
    const g = grants.getGrant('dev:core');
    expect(g.capabilities.map((c) => c.id)).toEqual(['files:private']);
    expect(shipped.revokeProjected).toHaveBeenCalledWith(
      'dev:core',
      ['swarm:publish'],
      expect.anything()
    );
    expect(dappsStore.get('dev:core').manifest.version).toBe('2.0.0');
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
    expect(grants.getGrant('dev:core').capabilities[0].alwaysAllow).toBe(true);
    delete fetchResponses['http://core.localhost:8080/freedom-manifest.json'];
    await core._internals.checkSite(
      { key: 'dev:core', scheme: 'dev', realm: 'dev', origin: 'http://core.localhost:8080/' },
      makeSession(),
      { force: true }
    );
    expect(dappsStore.get('dev:core').pending.kind).toBe('missing');
    expect(grants.getGrant('dev:core').capabilities[0].alwaysAllow).toBe(false);
    expect((await request(guest, 'files_list', { root: 'private' })).error.data.reason).toBe(
      'no_manifest'
    );
    expect(core.shippedCallRefusal('dev:core', 'swarm')).toBeNull();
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
    expect(core.isUnifiedDapp('dev:core')).toBe(true);
    expect(core.isUnifiedDapp('http://core.localhost:8080')).toBe(false);
    expect(core.shippedCallRefusal('dev:core', 'swarm')).toBeNull();
    await handlers['dapps:set-enabled']({}, { key: 'dev:core', enabled: false });
    expect(core.shippedCallRefusal('dev:core', 'swarm')).toMatchObject({
      code: 4100,
      data: { reason: 'disabled' },
    });
    expect(shipped.disconnectWallet).toHaveBeenCalledWith('dev:core');
    core.recordShippedActivity('dev:core', 'swarm', 'swarm_publishData', {
      target: 'x',
      auto: true,
    });
    expect(activity.get('dev:core')[0]).toMatchObject({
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
    expect(core.shippedCallRefusal('dev:core', 'swarm', 'publish')).toBeNull();
    expect(core.shippedCallRefusal('dev:core', 'swarm', 'messaging')).toMatchObject({
      code: 4100,
      data: { reason: 'messaging_not_granted' },
    });
    expect(core.shippedCallRefusal('dev:core', 'swarm', 'feeds')).toMatchObject({
      code: 4100,
      data: { reason: 'feed_not_granted' },
    });
    expect(core.shippedCallRefusal('dev:core', 'swarm', 'signing')).toMatchObject({
      code: 4100,
      data: { reason: 'feed_not_granted' },
    });
    // A per-call row without always-allow must have been prompted for.
    expect(core.shippedPromptRequired('dev:core', 'radicle', 'signing')).toBe(false);
    grants.setCapabilities('dev:core', [{ id: 'radicle:signing', alwaysAllow: false }]);
    expect(core.shippedPromptRequired('dev:core', 'radicle', 'signing')).toBe(true);
    grants.setAlwaysAllow('dev:core', 'radicle:signing', true);
    expect(core.shippedPromptRequired('dev:core', 'radicle', 'signing')).toBe(false);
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
    const r = core.removeDapp('dev:core');
    expect(r.privateFiles).toBe(1);
    expect(dappsStore.get('dev:core')).toBeNull();
    expect(grants.getGrant('dev:core').capabilities).toEqual([]);
    expect(activity.get('dev:core')).toEqual([]);
    expect(filesService.userListPrivate()).toEqual([]);
  });
});
