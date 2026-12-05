const path = require('path');
const fs = require('fs');
const os = require('os');

jest.mock('electron', () => ({ app: { getPath: jest.fn(), isPackaged: false } }));

const { app } = require('electron');
const identityKeys = require('./identity-keys');
const grants = require('./grants-store');
const { filesService, LIMITS } = require('./files-service');

const OPEN = { exists: true, sealed: false, locked: false };
const LOCKED = { ...OPEN, locked: true };
const SEALED = { ...OPEN, sealed: true };

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64'
);

let tmpDir;
beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dapp-files-'));
  app.getPath.mockReturnValue(tmpDir);
  identityKeys._reset();
  identityKeys._setForTests(OPEN);
  grants._reset();
  filesService._reset();
  filesService.removeAllListeners();
});
afterEach(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

function ctxFor(key, held = { 'files:own': {}, 'files:read': {} }) {
  return {
    key,
    realm: key.startsWith('dev:') ? 'dev' : 'web',
    check: (id) => {
      const row = held[id];
      if (!row) return { ok: false, reason: 'unauthorized' };
      if (row.enabled === false) return { ok: false, reason: 'disabled' };
      return { ok: true, row };
    },
  };
}

const err = (code, reason) =>
  expect.objectContaining({
    code,
    data: expect.objectContaining({ reason }),
  });
const invalid = (reason) => err(-32602, reason);

const text = (ctx, name, content = 'x', extra = {}) =>
  filesService.write(ctx, {
    name,
    data: Buffer.from(content),
    type: 'text/plain',
    ...extra,
  });

function events() {
  const seen = [];
  filesService.on('changed', (e) => seen.push(e));
  return seen;
}

const walk = (d) =>
  fs
    .readdirSync(d, { withFileTypes: true })
    .flatMap((x) => (x.isDirectory() ? walk(path.join(d, x.name)) : [path.join(d, x.name)]));

describe('reading and writing', () => {
  test('write, read, stat round-trip with a CID; nothing on disk names or holds the file', async () => {
    const ctx = ctxFor('name.eth');
    const e = await filesService.write(ctx, {
      name: 'notes.json',
      data: Buffer.from('{"n":1}'),
      type: 'application/json',
    });
    expect(e).toMatchObject({
      author: 'name.eth',
      visibility: 'shared',
      size: 7,
      location: 'local',
    });
    expect(e.cid.startsWith('bafkrei')).toBe(true);
    expect((await filesService.read(ctx, { name: 'notes.json' })).bytes.toString()).toBe('{"n":1}');
    expect(filesService.stat(ctx, { name: 'notes.json' })).toEqual(e);
    expect(filesService.stat(ctx, { author: 'self', name: 'notes.json' })).toEqual(e);
    expect(filesService.stat(ctx, { author: 'name.eth', name: 'notes.json' })).toEqual(e);
    for (const f of walk(path.join(tmpDir, 'dapp-files'))) {
      expect(f).not.toContain('notes');
      const bytes = fs.readFileSync(f);
      expect(bytes.includes('"n":1')).toBe(false);
      expect(bytes.includes('notes.json')).toBe(false);
    }
    // And it all comes back from disk.
    filesService._reset();
    expect(filesService.stat(ctx, { name: 'notes.json' })).toEqual(e);
  });

  test('conditions: ifMatch conflict, ifNoneMatch exists; readJson wants JSON bytes', async () => {
    const ctx = ctxFor('name.eth');
    const a = await filesService.writeJson(ctx, { name: 'doc.json', value: { v: 1 } });
    await filesService.writeJson(ctx, {
      name: 'doc.json',
      value: { v: 2 },
      ifMatch: a.cid,
    });
    await expect(
      filesService.writeJson(ctx, { name: 'doc.json', value: 3, ifMatch: a.cid })
    ).rejects.toEqual(err(4409, 'conflict'));
    await expect(text(ctx, 'doc.json', 'x', { ifNoneMatch: '*' })).rejects.toEqual(
      err(4409, 'exists')
    );
    expect((await filesService.readJson(ctx, { name: 'doc.json' })).value).toEqual({ v: 2 });
    await text(ctx, 'plain.txt', 'not json');
    await expect(filesService.readJson(ctx, { name: 'plain.txt' })).rejects.toEqual(
      invalid('invalid_json')
    );
  });

  test('a declared type must match what the bytes are', async () => {
    const ctx = ctxFor('name.eth');
    await expect(
      filesService.write(ctx, { name: 'bad.jpg', data: PNG, type: 'image/jpeg' })
    ).rejects.toEqual(invalid('type_mismatch'));
    const ok = await filesService.write(ctx, {
      name: 'dot.png',
      data: PNG,
      type: 'image/png',
    });
    expect(ok.type).toBe('image/png');
  });

  test('rename keeps the cid, the mark and the records, and raises one event', async () => {
    const ctx = ctxFor('name.eth');
    const w = await text(ctx, 'a.txt', 'hello', { visibility: 'private' });
    const seen = events();
    const r = await filesService.rename(ctx, { from: 'a.txt', to: 'b.txt' });
    expect(r).toMatchObject({ cid: w.cid, name: 'b.txt', visibility: 'private' });
    expect(seen).toEqual([
      expect.objectContaining({
        kind: 'renamed',
        name: 'b.txt',
        from: 'a.txt',
        author: 'name.eth',
        visibility: 'private',
        was: 'private',
      }),
    ]);
    await text(ctx, 'c.txt');
    await expect(filesService.rename(ctx, { from: 'b.txt', to: 'c.txt' })).rejects.toEqual(
      err(4409, 'exists')
    );
  });

  test('names that are Object.prototype properties are ordinary files', async () => {
    const ctx = ctxFor('name.eth');
    for (const name of ['constructor', '__proto__', 'toString', 'hasOwnProperty'])
      expect((await text(ctx, name)).name).toBe(name);
    expect(filesService.quotaFor(ctx, false).used).toBe(4);
    expect(() => filesService.stat(ctx, { name: 'valueOf' })).toThrow(invalid('not_found'));
    filesService._reset();
    expect(filesService.stat(ctx, { name: '__proto__' }).size).toBe(1);
    expect(() => filesService.stat(ctx, { author: 'constructor', name: 'x' })).toThrow(
      invalid('not_found')
    );
  });

  test('an I/O failure never names a path to the page', async () => {
    const ctx = ctxFor('name.eth');
    await text(ctx, 'a.txt');
    for (const f of walk(path.join(tmpDir, 'dapp-files'))) if (f.endsWith('.bin')) fs.unlinkSync(f);
    const e = await filesService.read(ctx, { name: 'a.txt' }).catch((x) => x);
    expect(e).toEqual(err(-32603, 'io_error'));
    expect(e.message).not.toContain('/');
  });

  test('a write whose grant went while its bytes were sealed leaves nothing behind', async () => {
    const held = { 'files:own': {} };
    const ctx = ctxFor('name.eth', held);
    const writing = text(ctx, 'a.txt');
    // The check at the start has passed; the one after sealing has not run yet.
    await Promise.resolve();
    delete held['files:own'];
    await expect(writing).rejects.toEqual(err(4100, 'unauthorized'));
    expect(filesService.userList('web')).toEqual([]);
    expect(
      walk(path.join(tmpDir, 'dapp-files')).filter((f) => f.endsWith('.bin'))
    ).toEqual([]);
  });
});

describe('grants and marks (§3, §4)', () => {
  test('files:own and files:read are separate doors', async () => {
    const a = ctxFor('a.eth');
    await text(a, 'mine.txt', 'x', { visibility: 'private' });
    await text(a, 'open.txt');
    const none = ctxFor('b.eth', {});
    expect(() => filesService.list(none, { author: 'self' })).toThrow(err(4100, 'unauthorized'));
    expect(() => filesService.list(none, { types: ['text/*'] })).toThrow(err(4100, 'unauthorized'));
    const off = ctxFor('b.eth', { 'files:own': { enabled: false } });
    expect(() => filesService.list(off, { author: 'self' })).toThrow(err(4100, 'disabled'));
    // Own files with files:read alone: the shared ones only.
    const reader = ctxFor('a.eth', { 'files:read': {} });
    expect(filesService.stat(reader, { name: 'open.txt' }).name).toBe('open.txt');
    expect(() => filesService.stat(reader, { name: 'mine.txt' })).toThrow(err(4100, 'unauthorized'));
    // files:own alone reaches no one else's file.
    const owner = ctxFor('b.eth', { 'files:own': {} });
    expect(() => filesService.stat(owner, { author: 'a.eth', name: 'open.txt' })).toThrow(
      err(4100, 'unauthorized')
    );
    await expect(text(reader, 'x.txt')).rejects.toEqual(err(4100, 'unauthorized'));
  });

  test("another author's private file is not_found, the same as no file at all", async () => {
    const a = ctxFor('a.eth');
    const b = ctxFor('b.eth');
    await text(a, 'mine.txt', 'x', { visibility: 'private' });
    const missing = (name) => {
      try {
        filesService.stat(b, { author: 'a.eth', name });
        return null;
      } catch (e) {
        return { code: e.code, data: e.data, message: e.message };
      }
    };
    expect(missing('mine.txt')).toMatchObject({ data: { reason: 'not_found' } });
    expect(missing('mine.txt')).toEqual(missing('never.txt'));
    await expect(
      filesService.copy(b, { from: { author: 'a.eth', name: 'mine.txt' }, to: { name: 'c.txt' } })
    ).rejects.toEqual(invalid('not_found'));
    // Writes reach only one's own namespace.
    await text(a, 'open.txt');
    expect(() => filesService.delete(b, { name: 'open.txt' })).toThrow(invalid('not_found'));
    expect(() =>
      filesService.setVisibility(b, { name: 'open.txt', visibility: 'private' })
    ).toThrow(invalid('not_found'));
  });

  test('listing: self sees both marks, every other query names types and sees shared files', async () => {
    const a = ctxFor('a.eth');
    const b = ctxFor('b.eth');
    await filesService.writeJson(a, { name: 'config.json', value: 1 });
    await filesService.writeJson(a, { name: 'secret.json', value: 1, visibility: 'private' });
    await text(a, 'notes.txt');
    await filesService.writeJson(b, { name: 'config.json', value: 2 });
    for (const params of [{}, { types: [] }, { types: ['*/*'] }, { author: 'a.eth' }, { author: 'b.eth' }])
      expect(() => filesService.list(b, params)).toThrow(invalid('types_required'));
    expect(() => filesService.list(b, { types: ['nonsense'] })).toThrow(invalid('invalid_params'));
    const names = (ctx, params) =>
      filesService.list(ctx, params).items.map((i) => `${i.author}/${i.name}`);
    expect(names(b, { types: ['application/json'] })).toEqual([
      'a.eth/config.json',
      'b.eth/config.json',
    ]);
    // Its own key by name is an ordinary query: shared files only.
    expect(names(a, { author: 'a.eth', types: ['application/json'] })).toEqual(['a.eth/config.json']);
    expect(names(b, { types: ['application/*'], author: 'a.eth' })).toEqual(['a.eth/config.json']);
    expect(names(b, { types: ['application/json', 'text/*'], suffix: '.txt' })).toEqual([
      'a.eth/notes.txt',
    ]);
    expect(names(a, { author: 'self' })).toEqual([
      'a.eth/config.json',
      'a.eth/notes.txt',
      'a.eth/secret.json',
    ]);
    expect(names(a, { author: 'self', visibility: 'private' })).toEqual(['a.eth/secret.json']);
    expect(names(a, { author: 'self', types: ['text/plain'] })).toEqual(['a.eth/notes.txt']);
    for (const params of [
      { author: 'self', visibility: 'secret' },
      { types: ['text/*'], visibility: 'shared' },
    ])
      expect(() => filesService.list(a, params)).toThrow(invalid('invalid_visibility'));
  });

  test('pages with a cursor', async () => {
    const ctx = ctxFor('name.eth');
    for (let i = 0; i < 5; i++) await text(ctx, `f${i}.txt`);
    const q = { author: 'self', prefix: 'f', limit: 2 };
    const l = filesService.list(ctx, q);
    expect(l.items.map((i) => i.name)).toEqual(['f0.txt', 'f1.txt']);
    expect(
      filesService.list(ctx, { ...q, cursor: l.nextCursor }).items.map((i) => i.name)
    ).toEqual(['f2.txt', 'f3.txt']);
    expect(() => filesService.list(ctx, { ...q, cursor: 'nope' })).toThrow(
      invalid('invalid_cursor')
    );
  });

  test('an overwrite keeps the mark unless it names one; setVisibility moves it', async () => {
    const ctx = ctxFor('name.eth');
    await text(ctx, 'a.txt', '1', { visibility: 'private' });
    const seen = events();
    expect((await text(ctx, 'a.txt', '2')).visibility).toBe('private');
    expect((await text(ctx, 'a.txt', '3', { visibility: 'shared' })).visibility).toBe('shared');
    await expect(text(ctx, 'a.txt', '4', { visibility: 'public' })).rejects.toEqual(
      invalid('invalid_visibility')
    );
    const e = filesService.setVisibility(ctx, { name: 'a.txt', visibility: 'private' });
    expect(e.visibility).toBe('private');
    // Naming the mark it already has changes nothing and raises nothing.
    filesService.setVisibility(ctx, { name: 'a.txt', visibility: 'private' });
    expect(() => filesService.setVisibility(ctx, { name: 'a.txt' })).toThrow(
      invalid('invalid_visibility')
    );
    expect(seen.map((x) => [x.kind, x.was, x.visibility])).toEqual([
      ['modified', 'private', 'private'],
      ['modified', 'private', 'shared'],
      ['visibility', 'shared', 'private'],
    ]);
    filesService._reset();
    expect(filesService.stat(ctx, { name: 'a.txt' }).visibility).toBe('private');
  });

  test("copy: an own source's mark wins; another author's file is shared, or keeps the mark it lands on", async () => {
    const a = ctxFor('a.eth');
    const b = ctxFor('b.eth');
    const src = await text(a, 'p.txt', 'own', { visibility: 'private' });
    const copied = await filesService.copy(a, { from: { name: 'p.txt' }, to: { name: 'q.txt' } });
    expect(copied).toMatchObject({ cid: src.cid, author: 'a.eth', visibility: 'private' });
    await text(a, 's.txt', 'shared');
    await filesService.copy(a, { from: { name: 'p.txt' }, to: { name: 's.txt' } });
    expect(filesService.stat(a, { name: 's.txt' }).visibility).toBe('private');
    const named = await filesService.copy(a, {
      from: { name: 'p.txt' },
      to: { name: 'r.txt' },
      visibility: 'shared',
    });
    expect(named.visibility).toBe('shared');
    // Another author's.
    const from = { author: 'a.eth', name: 'r.txt' };
    expect(await filesService.copy(b, { from, to: { name: 'n.txt' } })).toMatchObject({
      author: 'b.eth',
      visibility: 'shared',
    });
    await text(b, 'k.txt', 'k', { visibility: 'private' });
    expect((await filesService.copy(b, { from, to: { name: 'k.txt' } })).visibility).toBe('private');
    await expect(
      filesService.copy(b, { from, to: { name: 'k.txt' }, ifNoneMatch: '*' })
    ).rejects.toEqual(err(4409, 'exists'));
  });
});

describe('publication records (§8.6)', () => {
  test('setPublication validates, replaces, and raises `published`', async () => {
    const ctx = ctxFor('name.eth');
    await text(ctx, 'p.txt');
    const set = (provider, ref) =>
      filesService.setPublication(ctx, { name: 'p.txt', provider, ref });
    expect(() => set('swarm', 'nope')).toThrow(invalid('invalid_reference'));
    expect(() => set('radicle', 'a'.repeat(64))).toThrow(invalid('unknown_provider'));
    expect(() => set('constructor', 'a'.repeat(64))).toThrow(invalid('unknown_provider'));
    const seen = events();
    const e = set('swarm', 'A'.repeat(64));
    expect(e.location).toBe('published');
    expect(e.publications.swarm).toMatchObject({
      ref: 'a'.repeat(64),
      verified: false,
    });
    expect(seen[0]).toMatchObject({
      kind: 'published',
      publication: {
        provider: 'swarm',
        ref: 'a'.repeat(64),
        verified: false,
      },
    });
    expect(set('swarm', 'B'.repeat(64)).publications.swarm.ref).toBe('b'.repeat(64));
  });

  test('records follow the bytes: a rewrite of the same bytes keeps them, other bytes and copies do not', async () => {
    const ctx = ctxFor('name.eth');
    await text(ctx, 'a.txt', 'same');
    filesService.setPublication(ctx, {
      name: 'a.txt',
      provider: 'swarm',
      ref: 'a'.repeat(64),
    });
    expect((await text(ctx, 'a.txt', 'same')).location).toBe('published');
    const copy = await filesService.copy(ctx, { from: { name: 'a.txt' }, to: { name: 'b.txt' } });
    expect(copy.location).toBe('local');
    expect((await text(ctx, 'a.txt', 'other')).location).toBe('local');
  });

  test('a verified record lands on every file of the key with that CID; sealed, on none', async () => {
    const ctx = ctxFor('name.eth');
    const w = await text(ctx, 'pub.txt', 'spec', { visibility: 'private' });
    await text(ctx, 'twin.txt', 'spec');
    const mark = (key, ref) => filesService.markPublishedByCid(key, w.cid, ref);
    expect(mark('name.eth', 'b'.repeat(64)).sort()).toEqual(['pub.txt', 'twin.txt']);
    expect(filesService.stat(ctx, { name: 'pub.txt' }).publications.swarm).toMatchObject({
      ref: 'b'.repeat(64),
      verified: true,
    });
    expect(mark('other.eth', 'b'.repeat(64))).toEqual([]);
    expect(mark('name.eth', 'nope')).toEqual([]);
    identityKeys._setForTests(LOCKED);
    expect(mark('name.eth', 'c'.repeat(64))).toHaveLength(2);
    identityKeys._setForTests(SEALED);
    expect(mark('name.eth', 'd'.repeat(64))).toEqual([]);
  });
});

describe('a publication the user made from the explorer (Publish to Swarm)', () => {
  const REF = 'c'.repeat(64);

  test('a verified record on the one file, only while it is still the content that was published', async () => {
    const ctx = ctxFor('name.eth');
    const w = await text(ctx, 'pub.txt', 'published bytes', { visibility: 'private' });
    await text(ctx, 'twin.txt', 'published bytes');
    const seen = events();
    const set = (name, cid, ref = REF, provider = 'swarm') =>
      filesService.userSetPublication('web', 'name.eth', name, provider, ref, { cid });
    expect(set('pub.txt', w.cid, REF.toUpperCase())).toBe(true);
    expect(filesService.stat(ctx, { name: 'pub.txt' }).publications.swarm).toMatchObject({
      ref: REF,
      verified: true,
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      kind: 'published',
      name: 'pub.txt',
      publication: { provider: 'swarm', ref: REF, verified: true },
    });
    // The file named, not every file of that content.
    expect(filesService.stat(ctx, { name: 'twin.txt' }).location).toBe('local');

    // Replaced since it was staged: the CID no longer matches, so no record.
    const other = await text(ctx, 'changed.txt', 'first');
    await text(ctx, 'changed.txt', 'second');
    expect(set('changed.txt', other.cid)).toBe(false);
    expect(filesService.stat(ctx, { name: 'changed.txt' }).location).toBe('local');
    // Deleted, another author's, no CID, a wrong one, a bad reference, an unknown provider.
    expect(set('gone.txt', w.cid)).toBe(false);
    expect(
      filesService.userSetPublication('web', 'other.eth', 'pub.txt', 'swarm', REF, { cid: w.cid })
    ).toBe(false);
    expect(filesService.userSetPublication('web', 'name.eth', 'twin.txt', 'swarm', REF)).toBe(false);
    expect(set('twin.txt', '')).toBe(false);
    expect(set('twin.txt', `${w.cid}x`)).toBe(false);
    expect(set('twin.txt', w.cid, 'nope')).toBe(false);
    expect(set('twin.txt', w.cid, REF, 'radicle')).toBe(false);
    expect(set('twin.txt', w.cid, REF, 'constructor')).toBe(false);
    expect(filesService.stat(ctx, { name: 'twin.txt' }).location).toBe('local');
    expect(seen).toHaveLength(3);
  });

  test('the user’s own file, and a file in the development pool', async () => {
    const mine = path.join(tmpDir, 'mine.txt');
    fs.writeFileSync(mine, 'mine');
    const added = await filesService.userAdd(mine);
    expect(
      filesService.userSetPublication('web', 'user', 'mine.txt', 'swarm', REF, { cid: added.cid })
    ).toBe(true);
    expect(filesService.userList('web')[0].publications.swarm).toMatchObject({ ref: REF, verified: true });
    const dev = ctxFor('dev:core:8080');
    const w = await text(dev, 'd.txt', 'dev');
    // The realm is part of what names the file.
    expect(
      filesService.userSetPublication('web', 'dev:core:8080', 'd.txt', 'swarm', REF, { cid: w.cid })
    ).toBe(false);
    expect(
      filesService.userSetPublication('dev', 'dev:core:8080', 'd.txt', 'swarm', REF, { cid: w.cid })
    ).toBe(true);
  });
});

describe('Copy to Shared (SPEC §10.5, §9.3)', () => {
  const REF = 'd'.repeat(64);

  test('a new shared file of the user, under a free name, the type settled as Add settles it', async () => {
    const seen = events();
    const first = await filesService.userAddCopy({
      name: 'journal.md',
      type: 'text/markdown',
      data: Buffer.from('# one'),
    });
    expect(first).toMatchObject({
      name: 'journal.md',
      author: 'user',
      visibility: 'shared',
      type: 'text/markdown',
      size: 5,
      location: 'local',
    });
    // A name the user's files already have gains a numeric suffix.
    const second = await filesService.userAddCopy({ name: 'journal.md', data: Buffer.from('# two') });
    expect(second.name).toBe('journal (2).md');
    // A type the bytes do not bear out, and no type: what the bytes are, else what the name says.
    expect((await filesService.userAddCopy({ name: 'pic.bin', type: 'text/plain', data: PNG })).type).toBe(
      'image/png'
    );
    expect((await filesService.userAddCopy({ name: 'notes.txt', type: '', data: Buffer.from('n') })).type).toBe(
      'text/plain'
    );
    expect(seen.map((e) => [e.kind, e.author, e.name])).toEqual([
      ['created', 'user', 'journal.md'],
      ['created', 'user', 'journal (2).md'],
      ['created', 'user', 'pic.bin'],
      ['created', 'user', 'notes.txt'],
    ]);
    expect(filesService.userList('web').every((f) => f.author === 'user' && f.visibility === 'shared')).toBe(true);
    expect(filesService.userList('dev')).toEqual([]);
  });

  test('a copy read from a node carries the host’s own verified record', async () => {
    const copy = await filesService.userAddCopy({
      name: 'seed-list.json',
      type: 'application/json',
      data: Buffer.from('{}'),
      publication: { provider: 'swarm', ref: REF.toUpperCase() },
    });
    expect(copy.publications.swarm).toMatchObject({ ref: REF, verified: true });
    // No reference, a bad one, an unknown provider: the copy and no record.
    for (const publication of [
      { provider: 'swarm', ref: 'nope' },
      { provider: 'constructor', ref: REF },
      { provider: 'radicle', ref: REF },
    ])
      expect((await filesService.userAddCopy({ name: 'x.json', data: Buffer.from('{}'), publication })).location).toBe(
        'local'
      );
  });

  test('refused as Add refuses: a bad name, no bytes, the per-file cap', async () => {
    await expect(filesService.userAddCopy({ name: 'a/b.txt', data: Buffer.from('x') })).rejects.toEqual(
      err(-32602, 'invalid_name')
    );
    await expect(filesService.userAddCopy({ name: 'a.txt', data: 'x' })).rejects.toEqual(
      err(-32602, 'invalid_params')
    );
    await expect(
      filesService.userAddCopy({ name: 'big.bin', data: Buffer.alloc(LIMITS.FILE + 1) })
    ).rejects.toEqual(err(4300, 'file_too_large'));
    expect(filesService.userList('web')).toEqual([]);
  });
});

describe('quotas (§8.1, §8.2)', () => {
  test('one allowance covers both marks; the pool shows only to a holder', async () => {
    const ctx = ctxFor('name.eth');
    grants.ensureEntry('name.eth');
    await text(ctx, 'a.txt', 'abc', { visibility: 'private' });
    await text(ctx, 'b.txt', 'de');
    expect(filesService.quotaFor(ctx, false)).toEqual({
      used: 5,
      limit: grants.DEFAULT_ALLOWANCE,
      free: grants.DEFAULT_ALLOWANCE - 5,
      fileLimit: LIMITS.FILE,
    });
    expect(filesService.quotaFor(ctx, true).pool).toEqual({
      used: 5,
      limit: grants.DEFAULT_POOL_CAP,
      free: grants.DEFAULT_POOL_CAP - 5,
    });
    expect(filesService.usageFor('name.eth')).toMatchObject({
      sharedUsed: 2,
      sharedCount: 1,
      privateUsed: 3,
      privateCount: 1,
      heldUsed: 0,
      heldCount: 0,
      used: 5,
    });
  });

  test('file_too_large, dapp_quota and pool_quota, in that order, with limit and actual', async () => {
    const ctx = ctxFor('name.eth');
    grants.ensureEntry('name.eth');
    const quota = (reason, limit, actual) =>
      expect.objectContaining({ code: 4300, data: { reason, limit, actual } });
    await expect(
      filesService.write(ctx, {
        name: 'big',
        data: Buffer.alloc(LIMITS.FILE + 1),
        type: 'application/octet-stream',
      })
    ).rejects.toEqual(quota('file_too_large', LIMITS.FILE, LIMITS.FILE + 1));
    grants.setAllowance('name.eth', 10);
    await text(ctx, 'p.txt', 'aaaaaa', { visibility: 'private' });
    await expect(text(ctx, 's.txt', 'bbbbb')).rejects.toEqual(quota('dapp_quota', 10, 11));
    // Replacing counts the difference.
    await expect(text(ctx, 'p.txt', 'a'.repeat(10))).resolves.toBeDefined();
    // An allowance of 0 is a real limit, and no allowance exceeds the cap.
    grants.setAllowance('name.eth', 0);
    expect(grants.getAllowance('name.eth')).toBe(0);
    grants.setAllowance('name.eth', 1000);
    grants.setPoolCap(20);
    expect(grants.getAllowance('name.eth')).toBe(20);
    const other = ctxFor('other.eth');
    grants.ensureEntry('other.eth');
    await expect(text(other, 'o.txt', 'c'.repeat(11))).rejects.toEqual(
      quota('pool_quota', 20, 21)
    );
    grants.setPoolCap(5000);
    expect(grants.getAllowance('name.eth')).toBe(1000);
  });

  test('what the storage prompt would show, and when there is none', async () => {
    const ctx = ctxFor('name.eth');
    grants.ensureEntry('name.eth');
    grants.setAllowance('name.eth', 10);
    grants.setPoolCap(100);
    await text(ctx, 'a.txt', 'aaaa');
    expect(filesService.storagePromptFor(ctx, 'b.txt', 6)).toBeNull();
    expect(filesService.storagePromptFor(ctx, 'b.txt', 7)).toEqual({
      allowance: 10,
      used: 4,
      size: 7,
      cap: 100,
      needed: 11,
    });
    // Replacing a.txt frees its own bytes.
    expect(filesService.storagePromptFor(ctx, 'a.txt', 10)).toBeNull();
    // No room in the pool either: no figure would help.
    expect(filesService.storagePromptFor(ctx, 'b.txt', 97)).toBeNull();
  });
});

describe('locked and sealed (§6.11)', () => {
  test('a lock leaves files readable; a seal closes everything but the figures', async () => {
    const ctx = ctxFor('name.eth');
    await text(ctx, 'a.txt', 'abc', { visibility: 'private' });
    identityKeys._setForTests(LOCKED);
    expect((await filesService.read(ctx, { name: 'a.txt' })).size).toBe(3);
    expect(filesService.state()).toBe('open');
    identityKeys._setForTests(SEALED);
    expect(() => filesService.list(ctx, { author: 'self' })).toThrow(err(4100, 'locked'));
    await expect(text(ctx, 'b.txt')).rejects.toEqual(err(4100, 'locked'));
    expect(filesService.state()).toBe('sealed');
    expect(filesService.quotaFor(ctx, true)).toMatchObject({ used: 3, pool: { used: 3 } });
    expect(filesService.usageFor('name.eth')).toMatchObject({ privateUsed: 3, privateCount: 1 });
    // The counters name dapp keys and figures, never files.
    const plain = walk(path.join(tmpDir, 'dapp-files'))
      .filter((f) => f.endsWith('.json'))
      .map((f) => fs.readFileSync(f, 'utf8'))
      .join('');
    expect(plain).toContain('name.eth');
    expect(plain).not.toContain('a.txt');
    identityKeys._setForTests({ exists: false, sealed: true, locked: true });
    expect(filesService.state()).toBe('no-identity');
  });

  test('a removal while sealed is applied at the next unseal, its figures at once', async () => {
    const a = ctxFor('a.eth');
    await text(a, 'p.txt', 'abc', { visibility: 'private' });
    await text(a, 's.txt', 'de');
    const seen = events();
    identityKeys._setForTests(SEALED);
    expect(filesService.removeDapp('a.eth')).toEqual({ deferred: true });
    expect(filesService.usageFor('a.eth')).toMatchObject({
      privateUsed: 0,
      sharedUsed: 2,
    });
    expect(seen).toEqual([]);
    // A restart in between: the removal is on disk.
    filesService._reset();
    identityKeys._setForTests(OPEN);
    expect(filesService.userList('web').map((f) => f.name)).toEqual(['s.txt']);
    expect(walk(path.join(tmpDir, 'dapp-files')).filter((f) => f.endsWith('.bin'))).toHaveLength(1);
  });

  test('another recovery phrase opens an empty pool; the first one finds its files again', async () => {
    const ctx = ctxFor('name.eth');
    await text(ctx, 'a.txt', 'abc');
    expect(filesService.previousIdentity()).toBeNull();
    identityKeys._setForTests({ ...OPEN, keyring: 'another phrase' });
    expect(filesService.list(ctx, { author: 'self' }).items).toEqual([]);
    expect(filesService.state()).toBe('open');
    expect(filesService.previousIdentity()).toEqual({ used: 3, count: 1 });
    // It counts against nothing.
    expect(filesService.quotaFor(ctx, true)).toMatchObject({ used: 0, pool: { used: 0 } });
    identityKeys._setForTests(OPEN);
    expect((await filesService.read(ctx, { name: 'a.txt' })).size).toBe(3);
    identityKeys._setForTests({ ...OPEN, keyring: 'another phrase' });
    filesService.purgePreviousIdentity();
    expect(filesService.previousIdentity()).toBeNull();
    identityKeys._setForTests(OPEN);
    expect(filesService.list(ctx, { author: 'self' }).items).toEqual([]);
  });

  test('a damaged index is store_unavailable, not an empty pool', async () => {
    const ctx = ctxFor('name.eth');
    await text(ctx, 'a.txt');
    for (const f of walk(path.join(tmpDir, 'dapp-files')))
      if (f.endsWith('index.enc')) fs.writeFileSync(f, 'garbage');
    filesService._reset();
    expect(() => filesService.list(ctx, { author: 'self' })).toThrow(
      err(4900, 'store_unavailable')
    );
    expect(filesService.state()).toBe('unavailable');
    await expect(text(ctx, 'b.txt')).rejects.toEqual(err(4900, 'store_unavailable'));
  });
});

describe("the user's side (§8.10, §8.11, §9.3)", () => {
  test('adds as `user`, always shared; reads and deletes a dapp file', async () => {
    const ctx = ctxFor('name.eth');
    const p = path.join(tmpDir, 'photo.png');
    fs.writeFileSync(p, PNG);
    expect(await filesService.userAdd(p)).toMatchObject({
      author: 'user',
      type: 'image/png',
      name: 'photo.png',
      visibility: 'shared',
    });
    await expect(filesService.userAdd(p)).rejects.toEqual(err(4409, 'exists'));
    expect(filesService.list(ctx, { types: ['image/*'] }).items[0].author).toBe('user');
    await text(ctx, 'a.txt', 'x', { visibility: 'private' });
    expect(filesService.stat(ctx, { name: 'a.txt' }).visibility).toBe('private');
    expect((await filesService.userRead('web', 'name.eth', 'a.txt')).bytes.toString()).toBe('x');
    expect(await filesService.userRead('web', '__proto__', 'x')).toBeNull();
    expect(filesService.userDelete('web', 'name.eth', 'a.txt')).toBe(true);
    expect(filesService.userDelete('web', 'name.eth', 'a.txt')).toBe(false);
    expect(filesService.summary('web')).toMatchObject({ poolUsed: PNG.length, poolCount: 1 });
  });

  test("the Agent's namespace is its own: it overwrites itself and takes no one's name", async () => {
    const ctx = ctxFor('name.eth');
    await text(ctx, 'config.json', '{}');
    const add = (name, data) =>
      filesService.agentAdd({ name, type: 'text/plain', data: Buffer.from(data) });
    expect(await add('config.json', 'agent')).toMatchObject({
      author: 'agent',
      visibility: 'shared',
    });
    expect((await filesService.read(ctx, { name: 'config.json' })).bytes.toString()).toBe('{}');
    expect((await add('config.json', 'b')).size).toBe(1);
  });

  test('removal takes private files and what is held, shared ones when asked', async () => {
    const ctx = ctxFor('name.eth');
    await text(ctx, 'p.txt', 'p', { visibility: 'private' });
    await text(ctx, 's.txt', 's');
    const seen = events();
    expect(filesService.removeDapp('name.eth')).toEqual({ private: 1, shared: 0, held: 0 });
    expect(seen.map((e) => [e.name, e.kind])).toEqual([['p.txt', 'deleted']]);
    expect(filesService.userList('web').map((f) => f.author)).toEqual(['name.eth']);
    expect(filesService.removeDapp('name.eth', { removeShared: true })).toEqual({
      private: 0,
      shared: 1,
      held: 0,
    });
    expect(filesService.userList('web')).toEqual([]);
  });

  test('a signing-key change: private files held for the user, shared ones become theirs', async () => {
    const ctx = ctxFor('name.eth');
    const reader = ctxFor('b.eth');
    grants.ensureEntry('name.eth');
    await text(ctx, 'p.txt', 'private', { visibility: 'private' });
    await text(ctx, 's.txt', 'shared');
    const p = path.join(tmpDir, 's.txt');
    fs.writeFileSync(p, 'the user had one');
    await filesService.userAdd(p);
    const seen = events();
    expect(filesService.holdDapp('name.eth')).toEqual({ private: 1, shared: 1 });
    expect(seen.map((e) => [e.author, e.name, e.kind])).toEqual([
      ['name.eth', 's.txt', 'deleted'],
      ['user', 's (2).txt', 'created'],
    ]);
    // Nothing is the dapp's any more.
    expect(filesService.list(ctx, { author: 'self' }).items).toEqual([]);
    expect(filesService.usageFor('name.eth')).toMatchObject({
      used: 0,
      heldUsed: 7,
      heldCount: 1,
    });
    expect((await filesService.read(reader, { author: 'user', name: 's (2).txt' })).size).toBe(6);
    expect(() => filesService.stat(ctx, { name: 'p.txt' })).toThrow(invalid('not_found'));
    // Held bytes count against the cap and no allowance.
    expect(filesService.quotaFor(ctx, true)).toMatchObject({
      used: 0,
      pool: { used: 7 + 6 + 16 },
    });
    const [held] = filesService.userListHeld('web');
    expect(held).toMatchObject({ owner: 'name.eth', name: 'p.txt' });
    expect((await filesService.userReadHeld('web', 'name.eth', held.id)).bytes.toString()).toBe(
      'private'
    );
    // A second change adds to what is held, under the same name if need be.
    await text(ctx, 'p.txt', 'again', { visibility: 'private' });
    filesService.holdDapp('name.eth');
    expect(filesService.userListHeld('web')).toHaveLength(2);
    expect(filesService.userDeleteHeld('web', 'name.eth', held.id)).toBe(true);
    expect(filesService.userDeleteHeld('web', 'name.eth', held.id)).toBe(false);
    // Removing the dapp takes the rest.
    expect(filesService.removeDapp('name.eth')).toMatchObject({ held: 1 });
    expect(filesService.userListHeld('web')).toEqual([]);
  });

  test('a key change while sealed holds the files at the next unseal', async () => {
    const ctx = ctxFor('name.eth');
    await text(ctx, 'p.txt', 'p', { visibility: 'private' });
    identityKeys._setForTests(SEALED);
    expect(filesService.holdDapp('name.eth')).toEqual({ deferred: true });
    identityKeys._setForTests(OPEN);
    expect(filesService.list(ctx, { author: 'self' }).items).toEqual([]);
    expect(filesService.userListHeld('web')).toHaveLength(1);
  });

  test('the dev realm is walled from the web realm and wiped alone', async () => {
    const web = ctxFor('a.eth');
    const dev = ctxFor('dev:a:80');
    await filesService.writeJson(web, { name: 's.json', value: 1 });
    await filesService.writeJson(dev, { name: 'd.json', value: 1 });
    const json = { types: ['application/json'] };
    expect(filesService.list(dev, json).items.map((i) => i.name)).toEqual(['d.json']);
    expect(filesService.list(web, json).items.map((i) => i.name)).toEqual(['s.json']);
    expect(() => filesService.stat(dev, { author: 'a.eth', name: 's.json' })).toThrow(
      invalid('not_found')
    );
    // Sealed too: the directory goes, the web pool does not.
    identityKeys._setForTests(SEALED);
    filesService.wipeDev();
    expect(filesService.usageFor('dev:a:80').used).toBe(0);
    identityKeys._setForTests(OPEN);
    expect(filesService.list(dev, json).items).toEqual([]);
    expect(filesService.list(web, json).items).toHaveLength(1);
  });
});
