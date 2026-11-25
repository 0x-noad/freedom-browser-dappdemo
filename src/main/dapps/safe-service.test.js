const path = require('path');
const fs = require('fs');
const os = require('os');

jest.mock('electron', () => ({ app: { getPath: jest.fn(), isPackaged: false } }));

const { app } = require('electron');
const identityKeys = require('./identity-keys');
const { safeService, SAFE_LIMITS } = require('./safe-service');

const OPEN = { exists: true, sealed: false, locked: false };
const LOCKED = { ...OPEN, locked: true };
const OTHER = { ...OPEN, keyring: 'another phrase' };

const A = { key: 'a.eth', realm: 'web' };
const B = { key: 'b.eth', realm: 'web' };
const DEV = { key: 'dev:x:80', realm: 'dev' };

let tmpDir;
beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dapp-safe-'));
  app.getPath.mockReturnValue(tmpDir);
  identityKeys._reset();
  identityKeys._setForTests(OPEN);
  safeService._reset();
  safeService.removeAllListeners();
});
afterEach(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

const err = (code, reason) =>
  expect.objectContaining({ code, data: expect.objectContaining({ reason }) });

const json = (ctx, key, value, extra) =>
  safeService.set(ctx, { key, kind: 'json', data: Buffer.from(JSON.stringify(value)), ...extra });
const bytes = (ctx, key, data, extra) =>
  safeService.set(ctx, { key, kind: 'bytes', data: Buffer.from(data), ...extra });
const read = (ctx, key) => safeService.get(ctx, { key })?.data.toString();

const walk = (d) =>
  fs.existsSync(d)
    ? fs
        .readdirSync(d, { withFileTypes: true })
        .flatMap((x) => (x.isDirectory() ? walk(path.join(d, x.name)) : [path.join(d, x.name)]))
    : [];
const onDisk = () => walk(path.join(tmpDir, 'dapp-safe'));

function events() {
  const seen = [];
  safeService.on('changed', (e) => seen.push(e));
  return seen;
}

describe('values', () => {
  test('set, get, delete, across a restart; nothing on disk names or holds them', () => {
    const item = json(A, 'profile:main', { secret: 'hunter2' });
    expect(item).toMatchObject({
      key: 'profile:main',
      kind: 'json',
      size: 20,
    });
    expect(typeof item.etag).toBe('string');
    bytes(A, 'raw', [1, 2, 3]);
    safeService._reset();
    const got = safeService.get(A, { key: 'profile:main' });
    expect(got).toMatchObject(item);
    expect(JSON.parse(got.data)).toEqual({ secret: 'hunter2' });
    expect([...safeService.get(A, { key: 'raw' }).data]).toEqual([1, 2, 3]);
    for (const f of onDisk()) {
      expect(f).not.toContain('profile');
      const content = fs.readFileSync(f);
      for (const s of ['hunter2', 'profile:main']) expect(content.includes(s)).toBe(false);
    }
    expect(safeService.delete(A, { key: 'raw' })).toBe(3);
    expect(safeService.delete(A, { key: 'raw' })).toBeNull();
    expect(safeService.get(A, { key: 'raw' })).toBeNull();
    expect(onDisk().filter((f) => f.endsWith('.bin'))).toHaveLength(1);
  });

  test("each dapp sees its own safe; keys like an object's own properties are ordinary", () => {
    json(A, 'k', 1);
    expect(safeService.get(B, { key: 'k' })).toBeNull();
    expect(safeService.get(A, { key: 'constructor' })).toBeNull();
    json(A, '__proto__', 'x');
    expect(read(A, '__proto__')).toBe('"x"');
    expect(safeService.usage('a.eth').count).toBe(2);
  });

  test('keys and values are checked', () => {
    for (const key of ['', 'a b', 'é', 'x'.repeat(129), 5, undefined, 'a\\b'])
      expect(() => safeService.get(A, { key })).toThrow(err(-32602, 'invalid_key'));
    expect(json(A, 'aZ0._:/-', 1).key).toBe('aZ0._:/-');
    expect(() => safeService.set(A, { key: 'k', kind: 'text', data: Buffer.from('x') })).toThrow(
      err(-32602, 'invalid_value')
    );
    expect(() => safeService.set(A, { key: 'k', kind: 'bytes', data: 'x' })).toThrow(
      err(-32602, 'invalid_value')
    );
  });

  test('conditions: ifMatch and ifNoneMatch; the etag moves with the value', () => {
    const one = json(A, 'k', 1);
    expect(() => json(A, 'k', 2, { ifNoneMatch: '*' })).toThrow(err(4409, 'exists'));
    const two = json(A, 'k', 2, { ifMatch: one.etag });
    expect(two.etag).not.toBe(one.etag);
    expect(() => json(A, 'k', 3, { ifMatch: one.etag })).toThrow(err(4409, 'conflict'));
    expect(() => json(A, 'none', 3, { ifMatch: one.etag })).toThrow(err(4409, 'conflict'));
    // The same bytes as another kind are another value.
    expect(bytes(A, 'k', '2').etag).not.toBe(two.etag);
    expect(read(A, 'k')).toBe('2');
  });

  test('keys pages in order, narrows by prefix, and a cursor survives changes', () => {
    for (const k of ['b/2', 'b/1', 'a', 'b/3', 'B/1']) json(A, k, 1);
    const names = (p) => safeService.keys(A, p).items.map((i) => i.key);
    expect(names()).toEqual(['B/1', 'a', 'b/1', 'b/2', 'b/3']);
    const first = safeService.keys(A, { prefix: 'b/', limit: 2 });
    expect(first.items.map((i) => i.key)).toEqual(['b/1', 'b/2']);
    safeService.delete(A, { key: 'b/1' });
    expect(names({ prefix: 'b/', limit: 2, cursor: first.nextCursor })).toEqual(['b/3']);
    expect(() => safeService.keys(A, { cursor: 'nope' })).toThrow(err(-32602, 'invalid_cursor'));
    expect(() => safeService.keys(A, { limit: 0 })).toThrow(err(-32602, 'invalid_params'));
  });

  test('events carry the key and the change, never a value', () => {
    const seen = events();
    const { etag } = json(A, 'k', 1);
    safeService.delete(A, { key: 'k' });
    safeService.delete(A, { key: 'k' });
    expect(seen).toEqual([
      { owner: 'a.eth', key: 'k', change: 'set', etag },
      { owner: 'a.eth', key: 'k', change: 'deleted' },
    ]);
  });
});

describe('limits (§8.1, §7)', () => {
  const quota = (reason, limit, actual) =>
    expect.objectContaining({ code: 4300, data: { reason, limit, actual } });

  test('value_too_large, too_many_keys, safe_quota', () => {
    expect(() => bytes(A, 'k', Buffer.alloc(SAFE_LIMITS.VALUE + 1))).toThrow(
      quota('value_too_large', SAFE_LIMITS.VALUE, SAFE_LIMITS.VALUE + 1)
    );
    const full = Buffer.alloc(SAFE_LIMITS.VALUE);
    for (let i = 0; i < 8; i++) bytes(A, `v${i}`, full);
    expect(() => bytes(A, 'more', 'x')).toThrow(
      quota('safe_quota', SAFE_LIMITS.BYTES, SAFE_LIMITS.BYTES + 1)
    );
    // Replacing counts the difference, so a full safe still takes a new value for a key it has.
    expect(bytes(A, 'v0', full).size).toBe(SAFE_LIMITS.VALUE);
    expect(safeService.quotaFor('a.eth')).toEqual({
      used: SAFE_LIMITS.BYTES,
      limit: SAFE_LIMITS.BYTES,
      free: 0,
      count: 8,
      countLimit: SAFE_LIMITS.KEYS,
      valueLimit: SAFE_LIMITS.VALUE,
    });
    // One dapp's safe leaves another's alone.
    expect(bytes(B, 'k', 'x').size).toBe(1);
  });

  test('a thousand keys and no more', () => {
    const items = safeService.load('a.eth');
    for (let i = 0; i < SAFE_LIMITS.KEYS; i++)
      items[`k${i}`] = { id: 'x', kind: 'json', size: 1, etag: 'e', mtime: 0 };
    expect(() => json(A, 'one-more', 1)).toThrow(
      quota('too_many_keys', SAFE_LIMITS.KEYS, SAFE_LIMITS.KEYS + 1)
    );
  });
});

describe('locked (§6.11, §8.3)', () => {
  test('a lock closes the safe and forgets it; the figures stay', () => {
    json(A, 'k', 'v');
    identityKeys._setForTests(LOCKED);
    for (const call of [
      () => safeService.get(A, { key: 'k' }),
      () => json(A, 'k', 2),
      () => safeService.delete(A, { key: 'k' }),
      () => safeService.keys(A),
    ])
      expect(call).toThrow(err(4100, 'locked'));
    expect(safeService.open.size).toBe(0);
    expect(safeService.userItems('a.eth')).toBeNull();
    expect(safeService.quotaFor('a.eth')).toMatchObject({ used: 3, count: 1 });
    expect(safeService.totalUsed('web')).toBe(3);
    identityKeys._setForTests(OPEN);
    expect(read(A, 'k')).toBe('"v"');
  });

  test('Delete all works while locked and raises nothing then', () => {
    json(A, 'k', 'v');
    json(B, 'k', 'v');
    identityKeys._setForTests(LOCKED);
    const seen = events();
    safeService.deleteAll('a.eth');
    expect(seen).toEqual([]);
    expect(safeService.usage('a.eth')).toEqual({ used: 0, count: 0 });
    identityKeys._setForTests(OPEN);
    expect(safeService.keys(A).items).toEqual([]);
    expect(read(B, 'k')).toBe('"v"');
    safeService.deleteAll('b.eth');
    expect(seen).toEqual([{ owner: 'b.eth', key: 'k', change: 'deleted' }]);
    expect(onDisk().filter((f) => f.endsWith('.bin'))).toEqual([]);
  });

  test('a damaged safe is store_unavailable, not an empty one, and touches no other', () => {
    json(A, 'k', 'v');
    json(B, 'k', 'v');
    const dir = safeService.safeDir('a.eth');
    fs.writeFileSync(path.join(dir, 'index.enc'), 'garbage');
    safeService._reset();
    expect(() => safeService.keys(A)).toThrow(err(4900, 'store_unavailable'));
    expect(() => json(A, 'k', 1)).toThrow(err(4900, 'store_unavailable'));
    expect(read(B, 'k')).toBe('"v"');
  });

  test('a previous identity: one figure, unreadable, back with its phrase', () => {
    json(A, 'k', 'v');
    identityKeys._setForTests(OTHER);
    expect(safeService.get(A, { key: 'k' })).toBeNull();
    expect(safeService.previousIdentity('a.eth')).toEqual({ used: 3, count: 1 });
    expect(safeService.previousIdentity('b.eth')).toBeNull();
    expect(safeService.quotaFor('a.eth').used).toBe(0);
    identityKeys._setForTests(OPEN);
    expect(read(A, 'k')).toBe('"v"');
    identityKeys._setForTests(OTHER);
    safeService.purgePreviousIdentity('a.eth');
    expect(safeService.previousIdentity('a.eth')).toBeNull();
    identityKeys._setForTests(OPEN);
    expect(safeService.get(A, { key: 'k' })).toBeNull();
  });
});

describe('removal and signing-key change (§8.6, §8.7)', () => {
  test('a key change sets the safe aside for the user, locked or not', () => {
    json(A, 'k', 'old build');
    identityKeys._setForTests(LOCKED);
    expect(safeService.hold('a.eth')).toBe(true);
    const [held] = safeService.heldFor('a.eth');
    expect(held).toMatchObject({ key: 'a.eth', used: 11, count: 1 });
    expect(safeService.usage('a.eth')).toEqual({ used: 0, count: 0 });
    identityKeys._setForTests(OPEN);
    // The re-added build starts empty and cannot reach it.
    expect(safeService.get(A, { key: 'k' })).toBeNull();
    json(A, 'k', 'new');
    const values = safeService.heldValues('a.eth', held.id);
    expect(values).toHaveLength(1);
    expect(values[0].data.toString()).toBe('"old build"');
    expect(safeService.heldValues('b.eth', held.id)).toBeNull();
    expect(safeService.heldValues('a.eth', '../x')).toBeNull();
    // A second change holds a second safe.
    safeService.hold('a.eth');
    expect(safeService.heldFor('a.eth')).toHaveLength(2);
    expect(safeService.deleteHeld('a.eth', held.id)).toBe(true);
    expect(safeService.deleteHeld('a.eth', held.id)).toBe(false);
    expect(safeService.heldFor('a.eth')).toHaveLength(1);
  });

  test('an empty safe leaves nothing to hold', () => {
    expect(safeService.hold('a.eth')).toBe(false);
    json(A, 'k', 1);
    safeService.delete(A, { key: 'k' });
    expect(safeService.hold('a.eth')).toBe(false);
    expect(safeService.heldFor('a.eth')).toEqual([]);
  });

  test('removing the dapp takes everything of its safe, held and previous identities included', () => {
    json(A, 'k', 1);
    safeService.hold('a.eth');
    json(A, 'k', 2);
    json(B, 'k', 3);
    identityKeys._setForTests(OTHER);
    json(A, 'k', 4);
    identityKeys._setForTests({ ...OTHER, locked: true });
    safeService.removeAll('a.eth');
    for (const st of [OPEN, OTHER]) {
      identityKeys._setForTests(st);
      expect(safeService.get(A, { key: 'k' })).toBeNull();
      expect(safeService.heldFor('a.eth')).toEqual([]);
      expect(safeService.previousIdentity('a.eth')).toBeNull();
    }
    identityKeys._setForTests(OPEN);
    expect(read(B, 'k')).toBe('3');
    expect(onDisk().filter((f) => f.endsWith('.bin'))).toHaveLength(1);
  });

  test('wiping dev data takes dev safes alone', () => {
    json(A, 'k', 1);
    json(DEV, 'k', 2);
    safeService.hold('dev:x:80');
    json(DEV, 'k', 3);
    identityKeys._setForTests(LOCKED);
    safeService.wipeDev();
    identityKeys._setForTests(OPEN);
    expect(safeService.get(DEV, { key: 'k' })).toBeNull();
    expect(safeService.heldFor('dev:x:80')).toEqual([]);
    expect(safeService.totalUsed('dev')).toBe(0);
    expect(read(A, 'k')).toBe('1');
  });
});

test('the user sees keys, kinds, sizes and dates, and deletes one at a time', () => {
  json(A, 'b', 1);
  bytes(A, 'a', 'xy');
  const items = safeService.userItems('a.eth');
  expect(items.map((i) => [i.key, i.kind, i.size])).toEqual([
    ['a', 'bytes', 2],
    ['b', 'json', 1],
  ]);
  expect(items[0]).not.toHaveProperty('data');
  expect(safeService.deleteKey('a.eth', 'a')).toBe(2);
  expect(safeService.userItems('a.eth')).toHaveLength(1);
  expect(safeService.userValues('a.eth')[0].data.toString()).toBe('1');
});
