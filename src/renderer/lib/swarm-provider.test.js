const mockShowPermissionManifest = jest.fn();
const mockRouteToPublishSetup = jest.fn();

jest.mock('./dapp-provider.js', () => ({
  getPermissionKey: jest.fn(() => 'app.eth'),
}));

const mockIsTabAgentOwned = jest.fn(() => false);
jest.mock('./tabs.js', () => ({
  getDisplayUrlForWebview: jest.fn(() => 'bzz://app.eth/'),
  getNavigationKeyForWebview: jest.fn(() => 'tab-1:1'),
  isTabAgentOwned: (...args) => mockIsTabAgentOwned(...args),
}));

const mockIsAddedDapp = jest.fn(() => false);
const mockActivateDappsTabFor = jest.fn();
jest.mock('./dapps-tab.js', () => ({
  isAddedDapp: (...args) => mockIsAddedDapp(...args),
  activateDappsTabFor: (...args) => mockActivateDappsTabFor(...args),
}));

jest.mock('./wallet-ui.js', () => ({
  showSwarmConnect: jest.fn(),
  updateSwarmConnectionBanner: jest.fn(),
  showSwarmPublishApproval: jest.fn(),
  showSwarmFeedApproval: jest.fn(),
  showSwarmMessagingApproval: jest.fn(),
  showVaultUnlock: jest.fn(),
  showPermissionManifest: (...args) => mockShowPermissionManifest(...args),
  routeToPublishSetup: (...args) => mockRouteToPublishSetup(...args),
}));

function flush() {
  return new Promise((resolve) => setImmediate(resolve));
}

// [processId, routingId] of the guest's main frame and of a sub-frame.
const MAIN_FRAME = [7, 4];
const SUB_FRAME = [8, 5];

function createWebview() {
  const listeners = {};
  const dispatch = (name, event) => {
    for (const listener of listeners[name] || []) listener(event);
  };
  return {
    listeners,
    dispatch,
    addEventListener: jest.fn((name, listener) => {
      (listeners[name] ||= []).push(listener);
    }),
    getWebContentsId: jest.fn(() => 41),
    send: jest.fn(),
  };
}

// Set up the provider on a fresh webview whose main frame has committed, as
// Electron reports it before any message from the new document.
function setUp(setupSwarmProvider) {
  const webview = createWebview();
  setupSwarmProvider(webview);
  commitFrame(webview, MAIN_FRAME);
  return webview;
}

function commitFrame(webview, [frameProcessId, frameRoutingId], isMainFrame = true) {
  webview.dispatch('did-frame-navigate', { isMainFrame, frameProcessId, frameRoutingId });
}

function sendRequest(webview, request, frameId = MAIN_FRAME) {
  webview.dispatch('ipc-message', { channel: 'swarm:provider-request', frameId, args: [request] });
}

const responsesSentTo = (webview) =>
  webview.send.mock.calls.filter(([channel]) => channel === 'swarm:provider-response');

beforeAll(async () => {
  global.window = {
    electronAPI: { getSettings: jest.fn().mockResolvedValue({ enableIdentityWallet: true }) },
    addEventListener: jest.fn(),
    swarmManifest: {
      check: jest.fn(),
      decide: jest.fn(),
    },
    swarmPermissions: {
      getPermission: jest.fn().mockResolvedValue({ origin: 'app.eth', autoApprove: {} }),
      updateLastUsed: jest.fn().mockResolvedValue(true),
    },
    swarmProvider: { execute: jest.fn() },
  };
  await flush();
});

afterAll(() => {
  delete global.window;
});

describe('renderer Swarm manifest freshness gate', () => {
  let setupSwarmProvider;

  beforeAll(async () => {
    ({ setupSwarmProvider } = require('./swarm-provider.js'));
    await flush();
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('awaits one manifest sheet and decision before requestAccess consumes grants', async () => {
    window.swarmManifest.check.mockResolvedValue({
      kind: 'consent',
      token: 'opaque-token',
      model: { origin: 'app.eth', changed: [{ key: 'publish' }], removed: [] },
    });
    mockShowPermissionManifest.mockResolvedValue('allow');
    window.swarmManifest.decide.mockResolvedValue({ allowed: true, mode: 'allow' });
    window.swarmProvider.execute.mockResolvedValue({ result: { connected: true } });
    const webview = setUp(setupSwarmProvider);

    sendRequest(webview, { id: 1, method: 'swarm_requestAccess', params: {} });
    await flush();
    await flush();

    expect(window.swarmManifest.check).toHaveBeenCalledWith({
      origin: 'app.eth',
      committedUrl: 'bzz://app.eth/',
      navigationKey: 'tab-1:1',
      eager: true,
    });
    expect(window.swarmManifest.decide).toHaveBeenCalledWith('opaque-token', 'allow');
    expect(window.swarmProvider.execute).toHaveBeenCalledWith('swarm_requestAccess', {}, 'app.eth');
    expect(webview.send).toHaveBeenCalledWith('swarm:provider-response', {
      id: 1,
      result: { connected: true },
      error: null,
    });
  });

  test.each(['swarm_readChunk', 'swarm_readData'])('public read %s bypasses manifest discovery', async (method) => {
    window.swarmProvider.execute.mockResolvedValue({ result: { data: 'public' } });
    const webview = setUp(setupSwarmProvider);

    sendRequest(webview, { id: 2, method, params: { reference: 'abc' } });
    await flush();

    expect(window.swarmManifest.check).not.toHaveBeenCalled();
    expect(window.swarmProvider.execute).toHaveBeenCalledWith(method, { reference: 'abc' }, expect.any(String));
    expect(webview.send).toHaveBeenCalledWith('swarm:provider-response', {
      id: 2,
      result: { data: 'public' },
      error: null,
    });
  });
});

// Audit O-6 (#433): a compromised iframe renderer can still call
// ipcRenderer.sendToHost; its requests must not use the top page's grants.
describe('renderer Swarm bridge only serves the guest main frame', () => {
  let setupSwarmProvider;

  beforeAll(async () => {
    ({ setupSwarmProvider } = require('./swarm-provider.js'));
    await flush();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    window.swarmManifest.check.mockResolvedValue({ kind: 'fresh' });
    window.swarmProvider.execute.mockResolvedValue({ result: { reference: 'ref' } });
  });

  test('a publish request from a sub-frame is dropped before any grant is read', async () => {
    const webview = setUp(setupSwarmProvider);

    sendRequest(webview, { id: 10, method: 'swarm_publishData', params: { data: 'x' } }, SUB_FRAME);
    await flush();
    await flush();

    expect(window.swarmPermissions.getPermission).not.toHaveBeenCalled();
    expect(window.swarmManifest.check).not.toHaveBeenCalled();
    expect(window.swarmProvider.execute).not.toHaveBeenCalled();
    expect(responsesSentTo(webview)).toHaveLength(0);
  });

  test('a message without a frameId is dropped', async () => {
    const webview = setUp(setupSwarmProvider);

    webview.dispatch('ipc-message', {
      channel: 'swarm:provider-request',
      args: [{ id: 11, method: 'swarm_readChunk', params: { reference: 'abc' } }],
    });
    await flush();

    expect(window.swarmProvider.execute).not.toHaveBeenCalled();
    expect(responsesSentTo(webview)).toHaveLength(0);
  });

  test('nothing is served before the main frame has committed', async () => {
    const webview = createWebview();
    setupSwarmProvider(webview);

    sendRequest(webview, { id: 12, method: 'swarm_readChunk', params: { reference: 'abc' } });
    await flush();

    expect(window.swarmProvider.execute).not.toHaveBeenCalled();
    expect(responsesSentTo(webview)).toHaveLength(0);
  });

  test('follows the main frame across a commit; sub-frame commits are ignored', async () => {
    const webview = setUp(setupSwarmProvider);
    const NEXT_MAIN_FRAME = [9, 4];

    commitFrame(webview, SUB_FRAME, false);
    commitFrame(webview, NEXT_MAIN_FRAME);
    sendRequest(webview, { id: 13, method: 'swarm_readChunk', params: {} }, SUB_FRAME);
    sendRequest(webview, { id: 14, method: 'swarm_readChunk', params: {} }, MAIN_FRAME);
    sendRequest(webview, { id: 15, method: 'swarm_readChunk', params: {} }, NEXT_MAIN_FRAME);
    await flush();

    expect(window.swarmProvider.execute).toHaveBeenCalledTimes(1);
    expect(responsesSentTo(webview)).toEqual([
      ['swarm:provider-response', { id: 15, result: { reference: 'ref' }, error: null }],
    ]);
  });
});

describe('renderer Swarm bridge binds responses to the requesting document', () => {
  let setupSwarmProvider;

  beforeAll(async () => {
    ({ setupSwarmProvider } = require('./swarm-provider.js'));
    await flush();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    window.swarmManifest.check.mockResolvedValue({ kind: 'fresh' });
  });

  const deferred = () => {
    let resolve;
    const promise = new Promise((res) => { resolve = res; });
    return { promise, resolve };
  };

  test.each([
    ['did-navigate', { url: 'https://evil.example' }],
    ['destroyed', {}],
  ])('a result that settles after %s is never delivered', async (eventName, detail) => {
    const pending = deferred();
    window.swarmProvider.execute.mockReturnValue(pending.promise);
    const webview = setUp(setupSwarmProvider);

    sendRequest(webview, { id: 20, method: 'swarm_readChunk', params: { reference: 'abc' } });
    await flush();
    expect(window.swarmProvider.execute).toHaveBeenCalled();

    webview.dispatch(eventName, detail);
    pending.resolve({ result: { data: 'stale' } });
    await flush();

    expect(responsesSentTo(webview)).toHaveLength(0);
  });

  test('an error that settles after navigation is never delivered', async () => {
    const pending = deferred();
    window.swarmProvider.execute.mockReturnValue(pending.promise);
    const webview = setUp(setupSwarmProvider);

    sendRequest(webview, { id: 21, method: 'swarm_readChunk', params: { reference: 'abc' } });
    await flush();

    webview.dispatch('did-navigate', { url: 'https://evil.example' });
    pending.resolve({ error: { code: -32603, message: 'boom' } });
    await flush();

    expect(responsesSentTo(webview)).toHaveLength(0);
  });

  test('a request from the replacement document still gets its response', async () => {
    window.swarmProvider.execute.mockResolvedValue({ result: { data: 'fresh' } });
    const webview = setUp(setupSwarmProvider);

    webview.dispatch('did-navigate', { url: 'bzz://app.eth/next' });
    sendRequest(webview, { id: 22, method: 'swarm_readChunk', params: { reference: 'abc' } });
    await flush();

    expect(responsesSentTo(webview)).toEqual([
      ['swarm:provider-response', { id: 22, result: { data: 'fresh' }, error: null }],
    ]);
  });
});

describe('routing setup failures into the publish setup', () => {
  let setupSwarmProvider;

  beforeAll(async () => {
    ({ setupSwarmProvider } = require('./swarm-provider.js'));
    await flush();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    window.swarmManifest.check.mockResolvedValue({ kind: 'fresh' });
    window.swarmPermissions.getPermission.mockResolvedValue({
      origin: 'app.eth',
      autoApprove: { publish: true },
    });
  });

  const nodeUnavailable = (reason) => ({
    error: { code: 4900, message: `Node not available: ${reason}`, data: { reason } },
  });

  test('a publish refused for missing storage opens the setup, naming the site', async () => {
    window.swarmProvider.execute.mockResolvedValue(nodeUnavailable('no-usable-stamps'));
    const webview = setUp(setupSwarmProvider);

    sendRequest(webview, {
      id: 1,
      method: 'swarm_publishData',
      params: { data: 'hi', contentType: 'text/plain' },
    });
    await flush();
    await flush();

    expect(mockRouteToPublishSetup).toHaveBeenCalledWith('app.eth', 'no-usable-stamps');
    // The page still gets its error: routing is for the user, not the app.
    const [, response] = responsesSentTo(webview).at(-1);
    expect(response.error).toMatchObject({ code: 4900, data: { reason: 'no-usable-stamps' } });
  });

  test('a capability probe or a read never pulls the sidebar open', async () => {
    window.swarmProvider.execute.mockResolvedValue(nodeUnavailable('node-stopped'));
    const webview = setUp(setupSwarmProvider);

    sendRequest(webview, { id: 1, method: 'swarm_getCapabilities', params: {} });
    sendRequest(webview, { id: 2, method: 'swarm_readChunk', params: { reference: 'ab' } });
    await flush();
    await flush();

    expect(responsesSentTo(webview)).toHaveLength(2);
    expect(mockRouteToPublishSetup).not.toHaveBeenCalled();
  });

  test('other failures of a write do not route either', async () => {
    window.swarmProvider.execute.mockResolvedValue({
      error: { code: -32602, message: 'Invalid parameters', data: { reason: 'payload_too_large' } },
    });
    const webview = setUp(setupSwarmProvider);

    sendRequest(webview, {
      id: 1,
      method: 'swarm_publishData',
      params: { data: 'hi', contentType: 'text/plain' },
    });
    await flush();
    await flush();

    expect(mockRouteToPublishSetup).not.toHaveBeenCalled();
  });
});

describe('Agent custody and site auto-approve', () => {
  let setupSwarmProvider;
  let showSwarmPublishApproval;

  beforeAll(async () => {
    ({ setupSwarmProvider } = require('./swarm-provider.js'));
    ({ showSwarmPublishApproval } = require('./wallet-ui.js'));
    await flush();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    window.swarmManifest.check.mockResolvedValue({ kind: 'fresh' });
    window.swarmPermissions.getPermission.mockResolvedValue({
      origin: 'app.eth',
      autoApprove: { publish: true },
    });
    window.swarmProvider.execute.mockResolvedValue({ result: { reference: 'abc' } });
    showSwarmPublishApproval.mockImplementation((_key, _params, resolve) => resolve());
  });

  const publish = async (agentOwned) => {
    mockIsTabAgentOwned.mockImplementation((tabId) => agentOwned && tabId === 3);
    const webview = setUp(setupSwarmProvider);
    webview.dataset = { tabId: '3' };
    sendRequest(webview, { id: 1, method: 'swarm_publishData', params: { data: 'hi' } });
    await flush();
    await flush();
    return webview;
  };

  test('an Agent-held tab is prompted and main is told the user approved', async () => {
    await publish(true);
    expect(showSwarmPublishApproval).toHaveBeenCalledTimes(1);
    expect(window.swarmProvider.execute).toHaveBeenCalledWith(
      'swarm_publishData', { data: 'hi' }, 'app.eth', { webContentsId: 41, approval: 'user' }
    );
  });

  test("a user tab keeps the site's rule and main is told it answered", async () => {
    await publish(false);
    expect(showSwarmPublishApproval).not.toHaveBeenCalled();
    expect(window.swarmProvider.execute).toHaveBeenCalledWith(
      'swarm_publishData', { data: 'hi' }, 'app.eth', { webContentsId: 41, approval: 'auto' }
    );
  });

  // SPEC §6.2: the publish of a dapp added through window.dapp is asked in
  // the dApps pane (main's per-call prompt), never on the shipped screen.
  test("an added dapp's publish is asked in the dApps pane, not on the shipped screen", async () => {
    mockIsAddedDapp.mockImplementation(() => true);
    window.swarmPermissions.getPermission.mockResolvedValue({ origin: 'app.eth', autoApprove: {} });
    window.dapps = {
      get: jest.fn().mockResolvedValue({
        enabled: true,
        sections: [{ id: 'swarm', rows: [{ id: 'swarm:publish', held: true, enabled: true }] }],
      }),
      perCallPrompt: jest.fn().mockResolvedValue({ result: { approved: true, autoApprove: true } }),
    };
    try {
      const webview = setUp(setupSwarmProvider);
      webview.dataset = { tabId: '3' };
      sendRequest(webview, {
        id: 1,
        method: 'swarm_publishData',
        params: { data: 'hello', contentType: 'text/plain', name: 'a.txt' },
      });
      for (let i = 0; i < 4; i += 1) await flush();
      expect(showSwarmPublishApproval).not.toHaveBeenCalled();
      expect(window.dapps.perCallPrompt).toHaveBeenCalledWith(41, {
        provider: 'swarm',
        method: 'swarm_publishData',
        view: {
          title: 'Confirm publish',
          wants: 'wants to publish',
          action: 'Publish a file',
          info: expect.stringContaining('Swarm postage'),
          facts: [
            { label: 'Name', value: 'a.txt', mono: true },
            { label: 'Type', value: 'text/plain' },
            { label: 'Size', value: '5 B' },
          ],
        },
      });
      expect(window.swarmProvider.execute).toHaveBeenCalledWith(
        'swarm_publishData',
        { data: 'hello', contentType: 'text/plain', name: 'a.txt' },
        'app.eth',
        { webContentsId: 41, approval: 'user' }
      );
    } finally {
      mockIsAddedDapp.mockImplementation(() => false);
      delete window.dapps;
    }
  });
});

/** window.dapps as the details page's data has it: the manifest's rows, some of them held. */
function detailsWith(held) {
  const row = (id) => ({ id, held: held.includes(id), enabled: held.includes(id) });
  return {
    get: jest.fn().mockResolvedValue({
      enabled: true,
      sections: [
        { id: 'files', rows: [{ id: 'files:own', held: true, enabled: true }] },
        { id: 'swarm', rows: ['swarm:publish', 'swarm:feeds', 'swarm:signing'].map(row) },
      ],
    }),
    // SPEC §6.2: an added dapp's per-call prompt is main's, drawn in the dApps pane.
    perCallPrompt: jest.fn().mockResolvedValue({ result: { approved: true, autoApprove: false } }),
    awaitUnlock: jest.fn().mockResolvedValue({}),
    noteRefused: jest.fn().mockResolvedValue(true),
  };
}

const REFUSED_IN_PANE = {
  error: { code: 4001, message: 'User rejected the request', data: { reason: 'user_rejected' } },
};

describe('feed writes with a locked vault', () => {
  let setupSwarmProvider;
  let showSwarmFeedApproval;
  let showVaultUnlock;

  beforeAll(async () => {
    ({ setupSwarmProvider } = require('./swarm-provider.js'));
    ({ showSwarmFeedApproval, showVaultUnlock } = require('./wallet-ui.js'));
    await flush();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    window.swarmManifest.check.mockResolvedValue({ kind: 'fresh' });
    window.swarmPermissions.getPermission.mockResolvedValue({ origin: 'app.eth', autoApprove: {} });
    window.swarmPermissions.getAutoApprove = jest.fn().mockResolvedValue(false);
    window.swarmFeedStore = { hasFeedGrant: jest.fn().mockResolvedValue(true) };
    window.identity = { getStatus: jest.fn().mockResolvedValue({ isUnlocked: false }) };
    window.swarmProvider.execute.mockResolvedValue({ result: { ok: true } });
    showSwarmFeedApproval.mockImplementation((_key, _params, resolve) => resolve());
    showVaultUnlock.mockResolvedValue();
    // An added dapp holds its feed rows (the row check runs before the grant).
    window.dapps = detailsWith(['swarm:feeds', 'swarm:signing']);
  });

  afterAll(() => {
    delete window.swarmFeedStore;
    delete window.identity;
    delete window.dapps;
  });

  const writeEntry = async ({ agentOwned = false } = {}) => {
    mockIsTabAgentOwned.mockImplementation((tabId) => agentOwned && tabId === 3);
    const webview = setUp(setupSwarmProvider);
    webview.dataset = { tabId: '3' };
    sendRequest(webview, { id: 1, method: 'swarm_writeFeedEntry', params: { name: 'blog' } });
    for (let i = 0; i < 4; i += 1) await flush();
    return webview;
  };

  test('without an auto-approve rule, the unlock does not replace the feed approval', async () => {
    await writeEntry();
    expect(showSwarmFeedApproval).toHaveBeenCalledTimes(1);
    expect(showVaultUnlock).not.toHaveBeenCalled();
    expect(window.swarmProvider.execute).toHaveBeenCalledWith(
      'swarm_writeFeedEntry', { name: 'blog' }, 'app.eth', { webContentsId: 41, approval: 'user' }
    );
  });

  test('an Agent-held tab is prompted per operation even with the site rule on', async () => {
    window.swarmPermissions.getAutoApprove.mockResolvedValue(true);
    await writeEntry({ agentOwned: true });
    expect(showSwarmFeedApproval).toHaveBeenCalledTimes(1);
    expect(showVaultUnlock).not.toHaveBeenCalled();
    expect(window.swarmProvider.execute).toHaveBeenCalledWith(
      'swarm_writeFeedEntry', { name: 'blog' }, 'app.eth', { webContentsId: 41, approval: 'user' }
    );
  });

  test('a user tab with the site rule only unlocks, and main is told the rule answered', async () => {
    window.swarmPermissions.getAutoApprove.mockResolvedValue(true);
    await writeEntry();
    expect(showSwarmFeedApproval).not.toHaveBeenCalled();
    expect(showVaultUnlock).toHaveBeenCalledWith('app.eth');
    expect(window.swarmProvider.execute).toHaveBeenCalledWith(
      'swarm_writeFeedEntry', { name: 'blog' }, 'app.eth', { webContentsId: 41, approval: 'auto' }
    );
  });

  // SPEC §9.2: the prompt on an Agent-held tab is the custody rule's, so an
  // added dapp reads its refusal as agent_custody; a shipped origin, a user
  // tab and anything that is not a write keep the prompt's own 4001.
  describe('a refused prompt', () => {
    const refuse = (_key, _params, _resolve, reject) =>
      reject({ code: 4001, message: 'User rejected the request' });

    beforeEach(() => showSwarmFeedApproval.mockImplementation(refuse));
    afterEach(() => mockIsAddedDapp.mockImplementation(() => false));

    const errorOf = async (opts) => {
      const [[, { error }]] = responsesSentTo(await writeEntry(opts));
      expect(window.swarmProvider.execute).not.toHaveBeenCalled();
      return error;
    };

    test('is 4100 agent_custody for an added dapp on an Agent-held tab', async () => {
      mockIsAddedDapp.mockImplementation(() => true);
      window.dapps.perCallPrompt.mockResolvedValue(REFUSED_IN_PANE);
      expect(await errorOf({ agentOwned: true })).toMatchObject({
        code: 4100,
        data: { reason: 'agent_custody' },
      });
      expect(window.dapps.noteRefused).toHaveBeenCalledTimes(1);
    });

    test('keeps 4001 on a user tab, and for an origin that is not an added dapp', async () => {
      expect(await errorOf({ agentOwned: true })).toMatchObject({ code: 4001 });
      mockIsAddedDapp.mockImplementation(() => true);
      window.dapps.perCallPrompt.mockResolvedValue(REFUSED_IN_PANE);
      expect(await errorOf()).toMatchObject({ code: 4001 });
    });

    test('a prompt withdrawn with its document is not a refusal: nothing is logged', async () => {
      mockIsAddedDapp.mockImplementation(() => true);
      window.dapps.perCallPrompt.mockResolvedValue({
        error: { code: 4001, message: 'User rejected the request', data: { reason: 'navigated' } },
      });
      expect(await errorOf({ agentOwned: true })).toMatchObject({ code: 4001 });
      expect(window.dapps.noteRefused).not.toHaveBeenCalled();
    });
  });

  // SPEC §6.2: an added dapp's feed write is asked in the dApps pane, after
  // the unlock when the vault is locked; the shipped Feed Access screen and
  // unlock screen stay with sites that have no dapp record.
  describe('an added dapp', () => {
    beforeEach(() => mockIsAddedDapp.mockImplementation(() => true));
    afterEach(() => mockIsAddedDapp.mockImplementation(() => false));

    test('unlocks first, then is asked in the pane with the call\'s facts', async () => {
      await writeEntry();
      expect(showSwarmFeedApproval).not.toHaveBeenCalled();
      expect(showVaultUnlock).not.toHaveBeenCalled();
      expect(window.dapps.awaitUnlock).toHaveBeenCalledWith(41);
      expect(window.dapps.perCallPrompt).toHaveBeenCalledWith(41, {
        provider: 'swarm',
        method: 'swarm_writeFeedEntry',
        view: expect.objectContaining({
          title: 'Confirm feed',
          action: 'Write a Feed entry',
          facts: [{ label: 'Feed', value: 'blog', mono: true }],
        }),
      });
      expect(window.dapps.awaitUnlock.mock.invocationCallOrder[0]).toBeLessThan(
        window.dapps.perCallPrompt.mock.invocationCallOrder[0]
      );
      expect(window.swarmProvider.execute).toHaveBeenCalledWith(
        'swarm_writeFeedEntry', { name: 'blog' }, 'app.eth', { webContentsId: 41, approval: 'user' }
      );
    });

    test('with the row\'s always-allow on, only the unlock is asked', async () => {
      window.swarmPermissions.getAutoApprove.mockResolvedValue(true);
      await writeEntry();
      expect(window.dapps.awaitUnlock).toHaveBeenCalledTimes(1);
      expect(window.dapps.perCallPrompt).not.toHaveBeenCalled();
      expect(window.swarmProvider.execute).toHaveBeenCalledWith(
        'swarm_writeFeedEntry', { name: 'blog' }, 'app.eth', { webContentsId: 41, approval: 'auto' }
      );
    });
  });

  // SPEC §6.11: for a dapp added through window.dapp, dismissing the unlock
  // is "the vault is locked" — 4100 with data.reason 'locked' — while a
  // shipped origin keeps the unlock prompt's own 4001.
  describe('a dismissed unlock prompt', () => {
    const dismissed = { code: 4001, message: 'User dismissed unlock prompt' };

    afterEach(() => {
      mockIsAddedDapp.mockImplementation(() => false);
    });

    test('rejects 4100 locked for an added dapp, whose unlock prompt is the pane\'s', async () => {
      window.swarmPermissions.getAutoApprove.mockResolvedValue(true);
      mockIsAddedDapp.mockImplementation(() => true);
      window.dapps.awaitUnlock.mockResolvedValue({
        error: { code: 4100, message: 'The identity vault is locked', data: { reason: 'locked' } },
      });
      const webview = await writeEntry();
      const [[, { error }]] = responsesSentTo(webview);
      expect(error).toEqual({
        code: 4100,
        message: 'The identity vault is locked',
        data: { reason: 'locked' },
      });
      expect(window.dapps.awaitUnlock).toHaveBeenCalledWith(41);
      expect(showVaultUnlock).not.toHaveBeenCalled();
      expect(window.swarmProvider.execute).not.toHaveBeenCalled();
    });

    test('keeps the shipped 4001 for an origin that is not an added dapp', async () => {
      window.swarmPermissions.getAutoApprove.mockResolvedValue(true);
      showVaultUnlock.mockRejectedValue(dismissed);
      const webview = await writeEntry();
      const [[, { error }]] = responsesSentTo(webview);
      expect(error).toMatchObject({ code: 4001 });
      expect(window.swarmProvider.execute).not.toHaveBeenCalled();
    });
  });
});

describe('sealed: an added dapp waits on the session unlock first (SPEC §6.11)', () => {
  let setupSwarmProvider;
  let showSwarmPublishApproval;

  beforeAll(async () => {
    ({ setupSwarmProvider } = require('./swarm-provider.js'));
    ({ showSwarmPublishApproval } = require('./wallet-ui.js'));
    await flush();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    window.swarmManifest.check.mockResolvedValue({ kind: 'fresh' });
    window.swarmPermissions.getPermission.mockResolvedValue({ origin: 'app.eth', autoApprove: { publish: true } });
    window.swarmProvider.execute.mockResolvedValue({ result: { ok: true } });
  });

  afterAll(() => {
    delete window.dapps;
    mockIsAddedDapp.mockImplementation(() => false);
  });

  const send = async (method, params = {}) => {
    const webview = setUp(setupSwarmProvider);
    sendRequest(webview, { id: 1, method, params });
    for (let i = 0; i < 6; i += 1) await flush();
    return responsesSentTo(webview).map(([, payload]) => payload);
  };

  test('a dismissed unlock is the call answered 4100 locked: nothing is shown or forwarded', async () => {
    mockIsAddedDapp.mockImplementation(() => true);
    const locked = { code: 4100, message: 'The identity vault is locked', data: { reason: 'locked' } };
    window.dapps = { ...detailsWith(['swarm:publish']), awaitUnseal: jest.fn().mockResolvedValue({ error: locked }) };
    const [{ error }] = await send('swarm_publishData', { data: 'x' });
    expect(error).toMatchObject({ code: 4100, data: { reason: 'locked' } });
    expect(window.dapps.awaitUnseal).toHaveBeenCalledTimes(1);
    expect(showSwarmPublishApproval).not.toHaveBeenCalled();
    expect(window.swarmProvider.execute).not.toHaveBeenCalled();
  });

  test('a public read never asks; a site without a record never asks', async () => {
    mockIsAddedDapp.mockImplementation(() => true);
    window.dapps = { ...detailsWith(['swarm:publish']), awaitUnseal: jest.fn().mockResolvedValue({}) };
    await send('swarm_readData', { reference: 'a'.repeat(64) });
    expect(window.dapps.awaitUnseal).not.toHaveBeenCalled();
    mockIsAddedDapp.mockImplementation(() => false);
    await send('swarm_publishData', { data: 'x' });
    expect(window.dapps.awaitUnseal).not.toHaveBeenCalled();
  });
});

describe('rows a unified dapp does not hold (providers/swarm.md §7)', () => {
  let setupSwarmProvider;
  let showSwarmFeedApproval;
  let showSwarmMessagingApproval;

  beforeAll(async () => {
    ({ setupSwarmProvider } = require('./swarm-provider.js'));
    ({ showSwarmFeedApproval, showSwarmMessagingApproval } = require('./wallet-ui.js'));
    await flush();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    window.swarmManifest.check.mockResolvedValue({ kind: 'fresh' });
    window.swarmPermissions.getPermission.mockResolvedValue({ origin: 'app.eth', autoApprove: {} });
    window.swarmPermissions.getAutoApprove = jest.fn().mockResolvedValue(false);
    window.swarmPermissions.hasMessagingGrant = jest.fn().mockResolvedValue(false);
    window.swarmPermissions.grantMessaging = jest.fn().mockResolvedValue(undefined);
    window.swarmFeedStore = { hasFeedGrant: jest.fn().mockResolvedValue(false) };
    window.identity = { getStatus: jest.fn().mockResolvedValue({ isUnlocked: true }) };
    window.swarmProvider.execute.mockResolvedValue({ result: { ok: true } });
    showSwarmFeedApproval.mockImplementation((_key, _params, resolve) => resolve());
    showSwarmMessagingApproval.mockImplementation((_key, _params, resolve) => resolve());
  });

  afterAll(() => {
    delete window.swarmFeedStore;
    delete window.identity;
    mockIsAddedDapp.mockImplementation(() => false);
  });

  const send = async (method, params = {}) => {
    const webview = setUp(setupSwarmProvider);
    sendRequest(webview, { id: 1, method, params });
    for (let i = 0; i < 4; i += 1) await flush();
    return responsesSentTo(webview).map(([, payload]) => payload);
  };

  test('a messaging method without swarm:messaging is 4100 messaging_not_granted, no prompt', async () => {
    mockIsAddedDapp.mockImplementation(() => true);
    const [{ error }] = await send('swarm_getMessagingIdentity');
    expect(error).toMatchObject({ code: 4100, data: { reason: 'messaging_not_granted' } });
    expect(showSwarmMessagingApproval).not.toHaveBeenCalled();
    expect(window.swarmProvider.execute).not.toHaveBeenCalled();
  });

  test('a feed write without swarm:feeds is 4100 feed_not_granted, no prompt', async () => {
    mockIsAddedDapp.mockImplementation(() => true);
    window.dapps = detailsWith([]);
    const [{ error }] = await send('swarm_writeFeedEntry', { name: 'blog' });
    expect(error).toMatchObject({ code: 4100, data: { reason: 'feed_not_granted' } });
    expect(showSwarmFeedApproval).not.toHaveBeenCalled();
    delete window.dapps;
  });

  test('swarm:feeds revoked while swarm:signing stands: the shared shipped grant does not prompt', async () => {
    // The shipped store keeps one feed grant for both rows; the row decides.
    mockIsAddedDapp.mockImplementation(() => true);
    window.swarmFeedStore = { hasFeedGrant: jest.fn().mockResolvedValue(true) };
    window.identity = { getStatus: jest.fn().mockResolvedValue({ isUnlocked: true }) };
    window.dapps = detailsWith(['swarm:signing']);
    const [{ error }] = await send('swarm_createFeed', { name: 'after-revoke' });
    expect(error).toMatchObject({ code: 4100, data: { reason: 'feed_not_granted' } });
    expect(showSwarmFeedApproval).not.toHaveBeenCalled();
    expect(window.swarmProvider.execute).not.toHaveBeenCalled();
    // The signing row still works: asked in the pane, never on the shipped screen.
    const [{ error: signingError }] = await send('swarm_getSigningIdentity');
    expect(signingError).toBeNull();
    expect(showSwarmFeedApproval).not.toHaveBeenCalled();
    expect(window.dapps.perCallPrompt).toHaveBeenCalledWith(
      41,
      expect.objectContaining({ provider: 'swarm', method: 'swarm_getSigningIdentity' })
    );
    delete window.swarmFeedStore;
    delete window.identity;
    delete window.dapps;
  });

  test('a shipped (non-dapp) origin is still prompted for the grant', async () => {
    mockIsAddedDapp.mockImplementation(() => false);
    const [{ error }] = await send('swarm_getMessagingIdentity');
    expect(error).toBeNull();
    expect(showSwarmMessagingApproval).toHaveBeenCalledTimes(1);
    expect(window.swarmPermissions.grantMessaging).toHaveBeenCalledWith('app.eth');
  });
});
