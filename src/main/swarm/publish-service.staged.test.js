// A file sent from freedom://files to be published (its row's Publish to
// Swarm): swarm:staged-info, swarm:publish-staged and swarm:discard-staged.
// The staged copies are real files in a temp directory; the node is a mock,
// so nothing here reaches any Swarm network.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ipcHandlers = {};
jest.mock('electron', () => ({
  app: { getPath: jest.fn(), isPackaged: false },
  ipcMain: {
    handle: (channel, handler) => {
      ipcHandlers[channel] = handler;
    },
    removeHandler: () => {},
  },
  dialog: { showOpenDialog: jest.fn() },
  BrowserWindow: { getFocusedWindow: () => null, getAllWindows: () => [] },
}));

const mockUploadFile = jest.fn();
const mockGetPostageBatches = jest.fn();
jest.mock('@ethersphere/bee-js', () => ({
  Bee: jest.fn().mockImplementation(() => ({
    file: { upload: mockUploadFile },
    stamp: { getAll: mockGetPostageBatches },
  })),
}));
jest.mock('../service-registry', () => ({
  getAntApiUrl: jest.fn().mockReturnValue('http://127.0.0.1:1633'),
}));
jest.mock('electron-log', () => ({ info: jest.fn(), error: jest.fn(), warn: jest.fn() }));
jest.mock('./publish-history', () => ({
  addEntry: jest.fn(() => ({ id: 'history-1' })),
  updateEntry: jest.fn(),
}));
jest.mock('../private/private-windows', () => ({
  isPrivateWebContents: (wc) => wc?.isPrivate === true,
}));
const mockOnUserPublished = jest.fn(() => true);
jest.mock('../dapps/core', () => ({
  onUserPublished: (...args) => mockOnUserPublished(...args),
}));

const { app } = require('electron');
const { addEntry, updateEntry } = require('./publish-history');
const { plainCopies, PUBLISH_PAGE, STAGED_TTL_MS } = require('../dapps/plain-copies');
const { PAGES_DIR } = require('../ipc-sender-policy');
const { registerPublishIpc, USER_ORIGIN } = require('./publish-service');

registerPublishIpc();

// A sender as the policy sees one: the top frame of an internal page in a tab.
function pageEvent(file, { isPrivate = false, subFrame = false } = {}) {
  const url = pathToFileURL(path.join(PAGES_DIR, file)).href;
  const mainFrame = { url };
  const sender = { id: 7, getType: () => 'webview', mainFrame, isPrivate };
  return { sender, senderFrame: subFrame ? { url } : mainFrame };
}
const publishPage = (extra) => pageEvent('publish.html', extra);
const invoke = (channel, event, ...args) => ipcHandlers[channel](event, ...args);

const REF = 'ab'.repeat(32);
const makeBatch = (id) => ({
  batchID: { toHex: () => id },
  usable: true,
  remainingSize: { toBytes: () => 1_000_000_000 },
  duration: { toSeconds: () => 86400 },
});

let userData;
const tempFiles = () => {
  const walk = (d) =>
    fs.existsSync(d)
      ? fs
          .readdirSync(d, { withFileTypes: true })
          .flatMap((x) => (x.isDirectory() ? walk(path.join(d, x.name)) : [path.join(d, x.name)]))
      : [];
  return walk(path.join(userData, 'tmp'));
};
const stageNote = (extra = {}) =>
  plainCopies.stage({
    bytes: Buffer.from('kept private'),
    name: 'note.txt',
    type: 'text/plain',
    author: 'dev:files:8080',
    realm: 'dev',
    cid: 'bafy-note',
    page: PUBLISH_PAGE,
    ...extra,
  });

beforeEach(() => {
  jest.clearAllMocks();
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-staged-'));
  app.getPath.mockReturnValue(userData);
  plainCopies.clear();
  mockGetPostageBatches.mockResolvedValue([makeBatch('batch1')]);
  mockUploadFile.mockResolvedValue({ reference: { toHex: () => REF }, tagUid: 31 });
  mockOnUserPublished.mockReturnValue(true);
});
afterEach(() => {
  plainCopies.clear();
  fs.rmSync(userData, { recursive: true, force: true });
});

describe('what a staged id names (swarm:staged-info)', () => {
  test('the publish page is told the name and the size, and nothing else', async () => {
    const id = stageNote();
    expect(await invoke('swarm:staged-info', publishPage(), id)).toEqual({ name: 'note.txt', size: 12 });
    // Asking spends nothing and uploads nothing.
    expect(await invoke('swarm:staged-info', publishPage(), id)).toEqual({ name: 'note.txt', size: 12 });
    expect(mockUploadFile).not.toHaveBeenCalled();
    expect(addEntry).not.toHaveBeenCalled();
    expect(tempFiles()).toHaveLength(1);
  });

  test('nothing for another page, a sub-frame, a private window, or an id that names nothing', async () => {
    const id = stageNote();
    for (const event of [
      pageEvent('files.html'),
      pageEvent('dapps.html'),
      pageEvent('history.html'),
      publishPage({ subFrame: true }),
      publishPage({ isPrivate: true }),
      { sender: { id: 7 } },
      {},
    ])
      expect(await invoke('swarm:staged-info', event, id)).toBeNull();
    for (const bad of ['', 'x', null, undefined, 12, { id }, path.join(userData, 'tmp')])
      expect(await invoke('swarm:staged-info', publishPage(), bad)).toBeNull();
    // None of that spent it.
    expect(await invoke('swarm:staged-info', publishPage(), id)).toEqual({ name: 'note.txt', size: 12 });
  });
});

describe('publishing a staged file (swarm:publish-staged)', () => {
  test('publishes the staged copy through publishFile, with the history bookkeeping of a picked file', async () => {
    const id = stageNote();
    const [staged] = tempFiles();
    let streamed = null;
    mockUploadFile.mockImplementation(async (_batch, stream) => {
      const chunks = [];
      for await (const c of stream) chunks.push(c);
      streamed = Buffer.concat(chunks).toString();
      return { reference: { toHex: () => REF }, tagUid: 31 };
    });

    const result = await invoke('swarm:publish-staged', publishPage(), id);
    // The same shape swarm:publish-file answers, so the page's views are unchanged.
    expect(result).toEqual({ success: true, reference: REF, bzzUrl: `bzz://${REF}`, tagUid: 31 });
    expect(streamed).toBe('kept private');
    expect(mockUploadFile).toHaveBeenCalledWith(
      'batch1',
      expect.anything(),
      'note.txt',
      expect.objectContaining({ pin: true, deferred: true, size: 12, contentType: 'text/plain' })
    );
    expect(addEntry).toHaveBeenCalledWith({
      type: 'file',
      name: 'note.txt',
      status: 'uploading',
      origin: USER_ORIGIN,
    });
    expect(updateEntry).toHaveBeenCalledWith(
      'history-1',
      expect.objectContaining({ status: 'completed', reference: REF, bytesSize: 12 })
    );
    // The file in the pool is told, with what was staged (the CID included).
    expect(mockOnUserPublished).toHaveBeenCalledTimes(1);
    expect(mockOnUserPublished).toHaveBeenCalledWith(
      expect.objectContaining({
        realm: 'dev',
        author: 'dev:files:8080',
        name: 'note.txt',
        cid: 'bafy-note',
      }),
      REF
    );
    // The staged copy is gone, and no path reached the page.
    expect(fs.existsSync(staged)).toBe(false);
    expect(tempFiles()).toEqual([]);
    expect(JSON.stringify(result)).not.toContain(userData);
  });

  test('an id publishes once', async () => {
    const id = stageNote();
    expect((await invoke('swarm:publish-staged', publishPage(), id)).success).toBe(true);
    const again = await invoke('swarm:publish-staged', publishPage(), id);
    expect(again.success).toBe(false);
    expect(again.error).toMatch(/no longer waiting/);
    expect(mockUploadFile).toHaveBeenCalledTimes(1);
    expect(addEntry).toHaveBeenCalledTimes(1);
    expect(await invoke('swarm:staged-info', publishPage(), id)).toBeNull();
  });

  test('a private window is refused like swarm:publish-file, before anything is spent', async () => {
    const id = stageNote();
    expect(await invoke('swarm:publish-staged', publishPage({ isPrivate: true }), id)).toEqual({
      success: false,
      error: 'Publishing is unavailable in private windows',
    });
    expect(addEntry).not.toHaveBeenCalled();
    expect(mockUploadFile).not.toHaveBeenCalled();
    expect(mockOnUserPublished).not.toHaveBeenCalled();
    // A normal window's publish page can still publish it.
    expect((await invoke('swarm:publish-staged', publishPage(), id)).success).toBe(true);
  });

  test('another page cannot publish it, and its attempt spends the id and deletes the copy', async () => {
    for (const event of [pageEvent('files.html'), publishPage({ subFrame: true }), { sender: { id: 7 } }]) {
      const id = stageNote();
      const result = await invoke('swarm:publish-staged', event, id);
      expect(result.success).toBe(false);
      expect(result.error).toMatch(/no longer waiting/);
      expect(tempFiles()).toEqual([]);
      expect((await invoke('swarm:publish-staged', publishPage(), id)).success).toBe(false);
    }
    expect(mockUploadFile).not.toHaveBeenCalled();
    expect(addEntry).not.toHaveBeenCalled();
  });

  test('an expired id, an unknown one and a filesystem path publish nothing', async () => {
    const realNow = Date.now;
    const id = stageNote();
    const stray = path.join(userData, 'stray.txt');
    fs.writeFileSync(stray, 'not staged');
    try {
      Date.now = () => realNow() + STAGED_TTL_MS + 1;
      for (const bad of [id, 'f'.repeat(64), stray, '', null, undefined]) {
        const result = await invoke('swarm:publish-staged', publishPage(), bad);
        expect(result.success).toBe(false);
        expect(result.error).toMatch(/no longer waiting/);
      }
    } finally {
      Date.now = realNow;
    }
    expect(mockUploadFile).not.toHaveBeenCalled();
    expect(addEntry).not.toHaveBeenCalled();
    expect(tempFiles()).toEqual([]);
  });

  test('a failed upload marks the history entry failed, deletes the copy and records no publication', async () => {
    const id = stageNote();
    const [staged] = tempFiles();
    mockUploadFile.mockRejectedValue(new Error(`upload of ${staged} failed`));
    const result = await invoke('swarm:publish-staged', publishPage(), id);
    expect(result.success).toBe(false);
    // The path of the staged copy is never part of what the page is told.
    expect(result.error).toBe('upload of note.txt failed');
    expect(updateEntry).toHaveBeenCalledWith('history-1', {
      status: 'failed',
      errorMessage: 'upload of note.txt failed',
    });
    expect(mockOnUserPublished).not.toHaveBeenCalled();
    expect(tempFiles()).toEqual([]);
    // Spent all the same.
    expect((await invoke('swarm:publish-staged', publishPage(), id)).success).toBe(false);
  });

  test('no usable batch: the page is offered the setup, and the copy is deleted', async () => {
    mockGetPostageBatches.mockResolvedValue([]);
    const id = stageNote();
    const result = await invoke('swarm:publish-staged', publishPage(), id);
    expect(result).toMatchObject({ success: false, needsStorage: true });
    expect(tempFiles()).toEqual([]);
  });

  test('a copy that vanished before Publish is reported by name', async () => {
    const id = stageNote();
    fs.rmSync(tempFiles()[0]);
    expect(await invoke('swarm:publish-staged', publishPage(), id)).toEqual({
      success: false,
      error: 'File not found: note.txt',
    });
    expect(addEntry).not.toHaveBeenCalled();
  });

  test('a record that cannot be written does not undo the publish', async () => {
    mockOnUserPublished.mockImplementation(() => {
      throw new Error('index unreadable');
    });
    const id = stageNote();
    expect((await invoke('swarm:publish-staged', publishPage(), id)).success).toBe(true);
    expect(tempFiles()).toEqual([]);
  });
});

describe('Cancel on the staged view (swarm:discard-staged)', () => {
  test('the publish page discards the file; nobody else can', async () => {
    const id = stageNote();
    for (const event of [pageEvent('files.html'), publishPage({ subFrame: true }), {}])
      expect(await invoke('swarm:discard-staged', event, id)).toEqual({ success: false });
    expect(tempFiles()).toHaveLength(1);
    expect(await invoke('swarm:discard-staged', publishPage(), id)).toEqual({ success: true });
    expect(tempFiles()).toEqual([]);
    expect(await invoke('swarm:staged-info', publishPage(), id)).toBeNull();
    expect((await invoke('swarm:publish-staged', publishPage(), id)).success).toBe(false);
    expect(await invoke('swarm:discard-staged', publishPage(), id)).toEqual({ success: false });
    expect(mockUploadFile).not.toHaveBeenCalled();
  });
});
