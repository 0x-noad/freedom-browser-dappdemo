const fs = require('fs');
const os = require('os');
const path = require('path');

jest.mock('electron', () => ({ app: { getPath: jest.fn(), isPackaged: false } }));

const { app } = require('electron');
const {
  plainCopies,
  createPlainCopies,
  STAGED_TTL_MS,
  PUBLISH_PAGE,
  ROOT_PREFIX,
} = require('./plain-copies');

const posix = process.platform !== 'win32';
const modeOf = (p) => fs.statSync(p).mode & 0o777;

describe('plaintext copies of pool files (Publish to Swarm, Copy)', () => {
  let tmp;
  let clock;
  let roots;
  let store;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'plain-copies-'));
    clock = 1_000_000;
    roots = 0;
    store = createPlainCopies({
      now: () => clock,
      makeRoot: () => fs.mkdtempSync(path.join(tmp, `root${++roots}-`)),
    });
  });
  afterEach(() => {
    store.clear();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const stageNote = (extra = {}) =>
    store.stage({
      bytes: Buffer.from('kept private'),
      name: 'note.txt',
      type: 'text/plain',
      author: 'dev:files:8080',
      realm: 'dev',
      cid: 'bafy-note',
      page: PUBLISH_PAGE,
      ...extra,
    });
  const filesUnder = (dir) =>
    fs
      .readdirSync(dir, { withFileTypes: true })
      .flatMap((d) =>
        d.isDirectory() ? filesUnder(path.join(dir, d.name)) : [path.join(dir, d.name)]
      );

  test('staging writes one plaintext file, in a directory of its own, and answers an opaque id', () => {
    const id = stageNote();
    expect(id).toMatch(/^[0-9a-f]{64}$/);
    const files = filesUnder(tmp);
    expect(files).toHaveLength(1);
    expect(path.basename(files[0])).toBe('note.txt');
    expect(fs.readFileSync(files[0], 'utf8')).toBe('kept private');
    // Nothing of the path, the author or the content is in the id.
    expect(files[0]).not.toContain(id);
    if (posix) {
      expect(modeOf(files[0])).toBe(0o600);
      expect(modeOf(path.dirname(files[0]))).toBe(0o700);
    }
    // Each staged file has a fresh directory, under the one per-launch root.
    stageNote();
    const dirs = filesUnder(tmp).map((f) => path.dirname(f));
    expect(new Set(dirs).size).toBe(2);
    expect(new Set(dirs.map((d) => path.dirname(d))).size).toBe(1);
    expect(roots).toBe(1);
  });

  test('the file is named by its portable name', () => {
    stageNote({ name: 'a:b?.txt' });
    stageNote({ name: 'con' });
    expect(filesUnder(tmp).map((f) => path.basename(f)).sort()).toEqual(['_con', 'a_b_.txt']);
  });

  test('describe says what an id names without spending it; only the page it was made for is told', () => {
    const id = stageNote();
    expect(store.describe(id, { page: PUBLISH_PAGE })).toEqual({ name: 'note.txt', size: 12 });
    expect(store.describe(id, { page: PUBLISH_PAGE })).toEqual({ name: 'note.txt', size: 12 });
    for (const page of ['files', 'dapps', null, undefined])
      expect(store.describe(id, { page })).toBeNull();
    expect(store.describe(id)).toBeNull();
    for (const bad of ['', 'nope', 42, null, undefined, {}, id.slice(1)])
      expect(store.describe(bad, { page: PUBLISH_PAGE })).toBeNull();
    // A lookup from the wrong page spent nothing.
    expect(store.size()).toBe(1);
  });

  test('an id redeems once, with the path main keeps and what was staged', () => {
    const id = stageNote();
    const entry = store.redeem(id, { page: PUBLISH_PAGE });
    expect(entry).toMatchObject({
      name: 'note.txt',
      size: 12,
      type: 'text/plain',
      author: 'dev:files:8080',
      realm: 'dev',
      cid: 'bafy-note',
      expiresAt: clock + STAGED_TTL_MS,
    });
    expect(fs.readFileSync(entry.path, 'utf8')).toBe('kept private');
    expect(store.redeem(id, { page: PUBLISH_PAGE })).toEqual({ error: 'invalid' });
    expect(store.describe(id, { page: PUBLISH_PAGE })).toBeNull();
    // The file is the redeemer's until it releases it.
    expect(fs.existsSync(entry.path)).toBe(true);
    store.release(entry);
    expect(filesUnder(tmp)).toEqual([]);
  });

  test('a redeem from another kind of page is refused, spends the id and deletes the file', () => {
    const id = stageNote();
    expect(store.redeem(id, { page: 'files' })).toEqual({ error: 'invalid' });
    expect(filesUnder(tmp)).toEqual([]);
    expect(store.redeem(id, { page: PUBLISH_PAGE })).toEqual({ error: 'invalid' });
    const other = stageNote();
    expect(store.redeem(other)).toEqual({ error: 'invalid' });
    expect(filesUnder(tmp)).toEqual([]);
  });

  test('an id expires after ten minutes and its file is deleted', () => {
    expect(STAGED_TTL_MS).toBe(10 * 60 * 1000);
    const old = stageNote();
    clock += STAGED_TTL_MS - 1;
    const fresh = stageNote({ name: 'fresh.txt' });
    expect(store.describe(old, { page: PUBLISH_PAGE })).not.toBeNull();
    clock += 1;
    expect(store.describe(old, { page: PUBLISH_PAGE })).toBeNull();
    expect(store.redeem(old, { page: PUBLISH_PAGE })).toEqual({ error: 'invalid' });
    expect(filesUnder(tmp).map((f) => path.basename(f))).toEqual(['fresh.txt']);
    expect(store.describe(fresh, { page: PUBLISH_PAGE })).toEqual({ name: 'fresh.txt', size: 12 });
  });

  test('an expired file is deleted when it expires, with no lookup', () => {
    jest.useFakeTimers();
    try {
      const timed = createPlainCopies({
        makeRoot: () => fs.mkdtempSync(path.join(tmp, 'timed-')),
      });
      timed.stage({ bytes: Buffer.from('x'), name: 'x.txt', page: PUBLISH_PAGE });
      expect(filesUnder(tmp)).toHaveLength(1);
      jest.advanceTimersByTime(STAGED_TTL_MS - 1000);
      expect(filesUnder(tmp)).toHaveLength(1);
      jest.advanceTimersByTime(2000);
      expect(filesUnder(tmp)).toEqual([]);
      expect(timed.size()).toBe(0);
      timed.clear();
    } finally {
      jest.useRealTimers();
    }
  });

  test('discard deletes the staged file, for the page it was made for only', () => {
    const id = stageNote();
    expect(store.discard(id, { page: 'files' })).toBe(false);
    expect(filesUnder(tmp)).toHaveLength(1);
    expect(store.discard(id, { page: PUBLISH_PAGE })).toBe(true);
    expect(filesUnder(tmp)).toEqual([]);
    expect(store.discard(id, { page: PUBLISH_PAGE })).toBe(false);
    expect(store.redeem(id, { page: PUBLISH_PAGE })).toEqual({ error: 'invalid' });
  });

  test('staging needs bytes, a name and a page, and leaves nothing behind when refused', () => {
    expect(() => stageNote({ bytes: 'text' })).toThrow('bytes are required');
    expect(() => stageNote({ name: '' })).toThrow('name is required');
    expect(() => stageNote({ page: undefined })).toThrow('page is required');
    expect(filesUnder(tmp)).toEqual([]);
    expect(store.size()).toBe(0);
  });

  test('the clipboard copy stays until the next one is kept; a dropped one never replaces it', () => {
    const first = store.clipboardCopy({ bytes: Buffer.from('one'), name: 'one.txt' });
    expect(fs.readFileSync(first.path, 'utf8')).toBe('one');
    if (posix) {
      expect(modeOf(first.path)).toBe(0o600);
      expect(modeOf(path.dirname(first.path))).toBe(0o700);
    }
    first.keep();
    expect(store.clipboardPath()).toBe(first.path);
    // The clipboard refused the next file: the one it still names stays.
    const refused = store.clipboardCopy({ bytes: Buffer.from('two'), name: 'two.txt' });
    refused.drop();
    expect(fs.existsSync(refused.path)).toBe(false);
    expect(fs.existsSync(first.path)).toBe(true);
    expect(store.clipboardPath()).toBe(first.path);
    // The next Copy replaces it.
    const second = store.clipboardCopy({ bytes: Buffer.from('three'), name: 'one.txt' });
    expect(second.path).not.toBe(first.path);
    expect(fs.existsSync(first.path)).toBe(true);
    second.keep();
    expect(fs.existsSync(first.path)).toBe(false);
    expect(filesUnder(tmp)).toEqual([second.path]);
    // A staged file's expiry does not touch it.
    stageNote();
    clock += STAGED_TTL_MS + 1;
    expect(store.describe('x', { page: PUBLISH_PAGE })).toBeNull();
    expect(filesUnder(tmp)).toEqual([second.path]);
  });

  test('clear deletes every copy and the launch directory (the app is quitting)', () => {
    const id = stageNote();
    const redeemed = store.redeem(stageNote({ name: 'in-flight.txt' }), { page: PUBLISH_PAGE });
    store.clipboardCopy({ bytes: Buffer.from('c'), name: 'c.txt' }).keep();
    expect(filesUnder(tmp)).toHaveLength(3);
    store.clear();
    expect(fs.readdirSync(tmp)).toEqual([]);
    expect(fs.existsSync(redeemed.path)).toBe(false);
    expect(store.describe(id, { page: PUBLISH_PAGE })).toBeNull();
    expect(store.clipboardPath()).toBeNull();
    // A copy after a clear starts a new directory.
    stageNote();
    expect(roots).toBe(2);
  });

  test('a launch directory that vanished is made again', () => {
    stageNote();
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.mkdirSync(tmp);
    const id = stageNote({ name: 'again.txt' });
    expect(roots).toBe(2);
    expect(fs.existsSync(store.redeem(id, { page: PUBLISH_PAGE }).path)).toBe(true);
  });
});

describe('the app’s own store: the profile’s temp area', () => {
  let userData;
  beforeEach(() => {
    userData = fs.mkdtempSync(path.join(os.tmpdir(), 'plain-copies-profile-'));
    app.getPath.mockReturnValue(userData);
    plainCopies.clear();
  });
  afterEach(() => {
    plainCopies.clear();
    fs.rmSync(userData, { recursive: true, force: true });
  });

  test('copies live under <userData>/tmp, and what an earlier launch left there is deleted first', () => {
    const tmpArea = path.join(userData, 'tmp');
    const stale = path.join(tmpArea, `${ROOT_PREFIX}-crashed`, 'f-1');
    fs.mkdirSync(stale, { recursive: true });
    fs.writeFileSync(path.join(stale, 'left-behind.txt'), 'plaintext a crash left');
    const unrelated = path.join(tmpArea, 'swarm-publish-abc');
    fs.mkdirSync(unrelated);

    const id = plainCopies.stage({ bytes: Buffer.from('x'), name: 'x.txt', page: PUBLISH_PAGE });
    const entry = plainCopies.redeem(id, { page: PUBLISH_PAGE });
    expect(path.relative(tmpArea, entry.path).split(path.sep)[0]).toMatch(
      new RegExp(`^${ROOT_PREFIX}-`)
    );
    expect(fs.existsSync(path.join(tmpArea, `${ROOT_PREFIX}-crashed`))).toBe(false);
    // Another module's temp directory is not this one's to delete.
    expect(fs.existsSync(unrelated)).toBe(true);
    plainCopies.clear();
    expect(fs.readdirSync(tmpArea)).toEqual(['swarm-publish-abc']);
  });
});
