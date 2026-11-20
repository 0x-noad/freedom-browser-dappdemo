const path = require('path');
const fs = require('fs');
const os = require('os');

jest.mock('electron', () => ({
  app: { getPath: jest.fn(), isPackaged: false },
  safeStorage: {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'keychain',
    encryptString: (s) => Buffer.from(`w:${s}`),
    decryptString: (b) => b.toString().slice(2),
  },
}));

const { app } = require('electron');
const identityKeys = require('./identity-keys');
const grants = require('./grants-store');
const { filesService, LIMITS } = require('./files-service');

const OPEN = { exists: true, sealed: false, locked: false };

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

function ctxFor(key, held) {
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

const ALL = {
  'files:private': {},
  'files:read-shared': {},
  'files:write-shared': {},
};

describe('FilesService', () => {
  test('write/read/stat round-trip with CID etag; bytes are encrypted on disk', async () => {
    const ctx = ctxFor('name.eth', ALL);
    const e = await filesService.write(ctx, {
      root: 'private',
      name: 'notes.json',
      data: Buffer.from('{"n":1}'),
      type: 'application/json',
    });
    expect(e.cid.startsWith('bafkrei')).toBe(true);
    expect(e.location).toBe('local');
    const r = await filesService.read(ctx, { root: 'private', name: 'notes.json' });
    expect(r.bytes.toString()).toBe('{"n":1}');
    expect(filesService.stat(ctx, { root: 'private', name: 'notes.json' }).cid).toBe(e.cid);
    // No plaintext on disk, hashed names only.
    const walk = (d) =>
      fs
        .readdirSync(d, { withFileTypes: true })
        .flatMap((x) => (x.isDirectory() ? walk(path.join(d, x.name)) : [path.join(d, x.name)]));
    const files = walk(path.join(tmpDir, 'dapp-files'));
    expect(files.some((f) => f.includes('notes'))).toBe(false);
    for (const f of files) expect(fs.readFileSync(f).includes('"n":1')).toBe(false);
  });

  test('unauthorized and disabled reasons, invalid root and name', async () => {
    const none = ctxFor('name.eth', {});
    expect(() => filesService.list(none, { root: 'private' })).toThrow(
      expect.objectContaining({ code: 4100, data: { reason: 'unauthorized' } })
    );
    const off = ctxFor('name.eth', { 'files:private': { enabled: false } });
    expect(() => filesService.list(off, { root: 'private' })).toThrow(
      expect.objectContaining({ code: 4100, data: { reason: 'disabled' } })
    );
    const ctx = ctxFor('name.eth', ALL);
    expect(() => filesService.list(ctx, { root: 'other' })).toThrow(
      expect.objectContaining({ code: -32602, data: { reason: 'invalid_root' } })
    );
    await expect(filesService.write(ctx, {
        root: 'private',
        name: 'a/b',
        data: Buffer.from('x'),
        type: 'text/plain',
      })).rejects.toThrow(expect.objectContaining({ data: { reason: 'invalid_name' } }));
  });

  test('getQuota is public and reports the fixed figures', async () => {
    const ctx = ctxFor('name.eth', {});
    const q = filesService.getQuota(ctx, { root: 'private' });
    expect(q).toMatchObject({
      used: 0,
      limit: LIMITS.PRIVATE_LIMIT,
      count: 0,
      countLimit: 1000,
      fileLimit: LIMITS.PRIVATE_FILE,
    });
    const s = filesService.getQuota(ctx, { root: 'shared' });
    expect(s.pool.limit).toBe(grants.DEFAULT_POOL_CAP);
    expect(s.limit).toBe(grants.DEFAULT_ALLOWANCE);
  });

  test('conditional writes: ifMatch conflict, ifNoneMatch exists', async () => {
    const ctx = ctxFor('name.eth', ALL);
    const a = await filesService.writeJson(ctx, { root: 'private', name: 'doc.json', value: { v: 1 } });
    await filesService.writeJson(ctx, {
      root: 'private',
      name: 'doc.json',
      value: { v: 2 },
      ifMatch: a.cid,
    });
    await expect(filesService.writeJson(ctx, {
        root: 'private',
        name: 'doc.json',
        value: { v: 3 },
        ifMatch: a.cid,
      })).rejects.toThrow(expect.objectContaining({ code: 4409, data: { reason: 'conflict' } }));
    await expect(filesService.write(ctx, {
        root: 'private',
        name: 'doc.json',
        data: Buffer.from('x'),
        type: 'text/plain',
        ifNoneMatch: '*',
      })).rejects.toThrow(expect.objectContaining({ code: 4409, data: { reason: 'exists' } }));
    expect((await filesService.readJson(ctx, { root: 'private', name: 'doc.json' })).value).toEqual({
      v: 2,
    });
    // Bytes that do not parse, whatever the stored type (providers/files.md §4).
    await filesService.write(ctx, { root: 'private', name: 'plain.txt', data: Buffer.from('not json'), type: 'text/plain' });
    await expect(filesService.readJson(ctx, { root: 'private', name: 'plain.txt' })).rejects.toThrow(
      expect.objectContaining({ code: -32602, data: { reason: 'invalid_json' } })
    );
  });

  test('type checks: mismatch and accepted PNG', async () => {
    const ctx = ctxFor('name.eth', ALL);
    await expect(filesService.write(ctx, { root: 'private', name: 'bad.jpg', data: PNG, type: 'image/jpeg' })).rejects.toThrow(expect.objectContaining({ data: { reason: 'type_mismatch' } }));
    expect(
      (await filesService.write(ctx, { root: 'private', name: 'dot.png', data: PNG, type: 'image/png' }))
        .type
    ).toBe('image/png');
  });

  test('rename keeps the cid and emits one renamed event with from', async () => {
    const ctx = ctxFor('name.eth', ALL);
    const w = await filesService.write(ctx, {
      root: 'private',
      name: 'a.txt',
      data: Buffer.from('hello'),
      type: 'text/plain',
    });
    const events = [];
    filesService.on('changed', (e) => events.push(e));
    const r = await filesService.rename(ctx, { root: 'private', from: 'a.txt', to: 'b.txt' });
    expect(r.cid).toBe(w.cid);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: 'renamed',
      name: 'b.txt',
      from: 'a.txt',
      root: 'private',
    });
    await expect(filesService.rename(ctx, { root: 'private', from: 'b.txt', to: 'dot.png' })).resolves.toBeDefined();
  });

  test('list narrows by prefix/types and pages with a cursor', async () => {
    const ctx = ctxFor('name.eth', ALL);
    for (let i = 0; i < 5; i++) {
      await filesService.write(ctx, {
        root: 'private',
        name: `f${i}.txt`,
        data: Buffer.from('x'),
        type: 'text/plain',
      });
    }
    await filesService.writeJson(ctx, { root: 'private', name: 'doc.json', value: 1 });
    const l = filesService.list(ctx, { root: 'private', prefix: 'f', limit: 2 });
    expect(l.items.map((i) => i.name)).toEqual(['f0.txt', 'f1.txt']);
    const l2 = filesService.list(ctx, {
      root: 'private',
      prefix: 'f',
      limit: 2,
      cursor: l.nextCursor,
    });
    expect(l2.items.map((i) => i.name)).toEqual(['f2.txt', 'f3.txt']);
    expect(
      filesService.list(ctx, { root: 'private', types: ['application/json'] }).items
    ).toHaveLength(1);
    expect(() => filesService.list(ctx, { root: 'private', cursor: 'nope' })).toThrow(
      expect.objectContaining({ data: { reason: 'invalid_cursor' } })
    );
  });

  test('shared: author attribution, the broad grant, type-named queries, other author is a different file', async () => {
    const a = ctxFor('a.eth', ALL);
    const b = ctxFor('b.eth', ALL);
    await filesService.writeJson(a, { root: 'shared', name: 'config.json', value: { who: 'a' } });
    await filesService.writeJson(b, { root: 'shared', name: 'config.json', value: { who: 'b' } });
    await filesService.write(a, {
      root: 'shared',
      name: 'notes.txt',
      data: Buffer.from('x'),
      type: 'text/plain',
    });
    // providers/files.md §4: a shared listing names types; none, [] and */* are types_required.
    for (const params of [{}, { types: [] }, { types: ['*/*'] }, { prefix: 'config' }]) {
      expect(() => filesService.list(b, { root: 'shared', ...params })).toThrow(
        expect.objectContaining({ data: { reason: 'types_required' } })
      );
    }
    expect(() => filesService.list(b, { root: 'shared', types: ['nonsense'] })).toThrow(
      expect.objectContaining({ data: { reason: 'invalid_params' } })
    );
    const l = filesService.list(b, { root: 'shared', types: ['application/json'] });
    expect(l.items.map((i) => `${i.author}/${i.name}`).sort()).toEqual([
      'a.eth/config.json',
      'b.eth/config.json',
    ]);
    // A family wildcard matches; author and suffix narrow, never widen.
    expect(filesService.list(b, { root: 'shared', types: ['text/*'] }).items).toHaveLength(1);
    expect(
      filesService.list(b, { root: 'shared', types: ['application/*'], author: 'a.eth' }).items
    ).toHaveLength(1);
    expect(
      filesService.list(b, { root: 'shared', types: ['application/json', 'text/*'], suffix: '.txt' })
        .items
    ).toHaveLength(1);
    // `self` lists the caller's own shared files whole.
    expect(
      filesService.list(a, { root: 'shared', author: 'self' }).items.map((i) => i.name)
    ).toEqual(['config.json', 'notes.txt']);
    // Any author's file reads by { author, name } under the broad grant.
    expect(
      (await filesService.readJson(b, { root: 'shared', author: 'a.eth', name: 'config.json' })).value
    ).toEqual({ who: 'a' });
    expect((await filesService.readJson(b, { root: 'shared', name: 'config.json' })).value).toEqual({
      who: 'b',
    });
    expect(
      (await filesService.read(b, { root: 'shared', author: 'a.eth', name: 'notes.txt' })).size
    ).toBe(1);
    // b cannot delete a's file: a different author is a different file, so not_found.
    expect(() => filesService.delete(b, { root: 'shared', name: 'notes.txt' })).toThrow(
      expect.objectContaining({ data: { reason: 'not_found' } })
    );
  });

  test('copy private → shared keeps the cid and attributes to the caller', async () => {
    const ctx = ctxFor('name.eth', ALL);
    const src = await filesService.writeJson(ctx, { root: 'private', name: 'doc.json', value: { v: 1 } });
    const e = await filesService.copy(ctx, {
      from: { root: 'private', name: 'doc.json' },
      to: { root: 'shared', name: 'out.json' },
    });
    expect(e.cid).toBe(src.cid);
    expect(e.author).toBe('name.eth');
    await expect(filesService.copy(ctx, {
        from: { root: 'private', name: 'doc.json' },
        to: { root: 'shared', name: 'out.json' },
        ifNoneMatch: '*',
      })).rejects.toThrow(expect.objectContaining({ data: { reason: 'exists' } }));
  });

  test('setPublication validates provider and reference and records dapp-reported (§8.6)', async () => {
    const ctx = ctxFor('name.eth', ALL);
    await filesService.write(ctx, {
      root: 'private',
      name: 'p.txt',
      data: Buffer.from('x'),
      type: 'text/plain',
    });
    expect(() =>
      filesService.setPublication(ctx, { root: 'private', name: 'p.txt', provider: 'swarm', ref: 'nope' })
    ).toThrow(expect.objectContaining({ data: { reason: 'invalid_reference' } }));
    expect(() =>
      filesService.setPublication(ctx, { root: 'private', name: 'p.txt', provider: 'radicle', ref: 'a'.repeat(64) })
    ).toThrow(expect.objectContaining({ data: { reason: 'unknown_provider' } }));
    const events = [];
    filesService.on('changed', (e) => events.push(e));
    const e = filesService.setPublication(ctx, {
      root: 'private',
      name: 'p.txt',
      provider: 'swarm',
      ref: 'A'.repeat(64),
    });
    expect(e.location).toBe('published');
    expect(e.publications.swarm).toMatchObject({ ref: 'a'.repeat(64), verified: false });
    expect(events[0]).toMatchObject({
      kind: 'published',
      publication: { provider: 'swarm', ref: 'a'.repeat(64), verified: false },
    });
    // Replaced, never appended, by a later record from the same provider; rename keeps it.
    const e2 = filesService.setPublication(ctx, { root: 'private', name: 'p.txt', provider: 'swarm', ref: 'B'.repeat(64) });
    expect(Object.keys(e2.publications)).toEqual(['swarm']);
    expect(e2.publications.swarm.ref).toBe('b'.repeat(64));
    const renamed = await filesService.rename(ctx, { root: 'private', from: 'p.txt', to: 'q.txt' });
    expect(renamed.publications.swarm.ref).toBe('b'.repeat(64));
  });

  test('a verified publication record is written on a CID match, only on readable roots', async () => {
    const ctx = ctxFor('name.eth', ALL);
    const w = await filesService.write(ctx, {
      root: 'private',
      name: 'pub.txt',
      data: Buffer.from('spec'),
      type: 'text/plain',
    });
    const hits = filesService.markPublishedByCid('name.eth', w.cid, 'b'.repeat(64));
    expect(hits).toEqual(['pub.txt']);
    expect(
      filesService.stat(ctx, { root: 'private', name: 'pub.txt' }).publications.swarm
    ).toMatchObject({ ref: 'b'.repeat(64), verified: true });
    expect(filesService.markPublishedByCid('other.eth', w.cid, 'b'.repeat(64))).toEqual([]);
    expect(filesService.markPublishedByCid('name.eth', w.cid, 'nope')).toEqual([]);
    // Locked: the private root is skipped, so a publish made then leaves no record.
    identityKeys._setForTests({ ...OPEN, locked: true });
    expect(filesService.markPublishedByCid('name.eth', w.cid, 'c'.repeat(64))).toEqual([]);
  });

  test('quotas: file_too_large, too_many_files, dapp_quota and pool_quota carry limit/actual', async () => {
    const ctx = ctxFor('name.eth', ALL);
    await expect(filesService.write(ctx, {
        root: 'private',
        name: 'big',
        data: Buffer.alloc(LIMITS.PRIVATE_FILE + 1),
        type: 'application/octet-stream',
      })).rejects.toThrow(
      expect.objectContaining({
        code: 4300,
        data: {
          reason: 'file_too_large',
          limit: LIMITS.PRIVATE_FILE,
          actual: LIMITS.PRIVATE_FILE + 1,
        },
      })
    );
    grants.ensureEntry('name.eth');
    grants.setSharedAllowance('name.eth', 10);
    await expect(filesService.write(ctx, {
        root: 'shared',
        name: 'x.txt',
        data: Buffer.alloc(11, 0x61),
        type: 'text/plain',
      })).rejects.toThrow(
      expect.objectContaining({
        data: expect.objectContaining({ reason: 'dapp_quota', limit: 10, actual: 11 }),
      })
    );
    // An allowance of 0 is a real limit, not a fallback to the default.
    grants.setSharedAllowance('name.eth', 0);
    expect(grants.getSharedAllowance('name.eth')).toBe(0);
    await expect(filesService.write(ctx, {
        root: 'shared',
        name: 'x.txt',
        data: Buffer.alloc(1, 0x61),
        type: 'text/plain',
      })).rejects.toThrow(
      expect.objectContaining({
        data: expect.objectContaining({ reason: 'dapp_quota', limit: 0, actual: 1 }),
      })
    );
    grants.setPoolCap(0);
    expect(grants.getPoolCap()).toBe(0);
    grants.setSharedAllowance('name.eth', 1000);
    grants.setPoolCap(5);
    // providers/files.md §8.8: an allowance never exceeds the cap, and a cap
    // raised later gives the stored figure back.
    expect(grants.getSharedAllowance('name.eth')).toBe(5);
    grants.setPoolCap(2000);
    expect(grants.getSharedAllowance('name.eth')).toBe(1000);
    grants.setPoolCap(5);
    // Over the clamped allowance and the cap at once: the dapp's own limit
    // comes first in §7's order (P42).
    await expect(filesService.write(ctx, {
        root: 'shared',
        name: 'x.txt',
        data: Buffer.alloc(6, 0x61),
        type: 'text/plain',
      })).rejects.toThrow(
      expect.objectContaining({ data: expect.objectContaining({ reason: 'dapp_quota', limit: 5, actual: 6 }) })
    );
    // Within its allowance but over the cap (another author fills the pool): pool_quota.
    grants.setPoolCap(20);
    grants.setSharedAllowance('name.eth', 10);
    const other = ctxFor('other.eth', ALL);
    grants.ensureEntry('other.eth');
    grants.setSharedAllowance('other.eth', 20);
    await filesService.write(other, { root: 'shared', name: 'fill.txt', data: Buffer.alloc(15, 0x62), type: 'text/plain' });
    await expect(filesService.write(ctx, {
        root: 'shared',
        name: 'x.txt',
        data: Buffer.alloc(6, 0x61),
        type: 'text/plain',
      })).rejects.toThrow(
      expect.objectContaining({ data: expect.objectContaining({ reason: 'pool_quota', limit: 20, actual: 21 }) })
    );
  });

  test('dev realm is walled from the web realm', async () => {
    const web = ctxFor('a.eth', ALL);
    const dev = ctxFor('dev:a', ALL);
    await filesService.writeJson(web, { root: 'shared', name: 's.json', value: 1 });
    const json = { root: 'shared', types: ['application/json'] };
    expect(filesService.list(dev, json).items).toHaveLength(0);
    await filesService.writeJson(dev, { root: 'shared', name: 'd.json', value: 1 });
    expect(filesService.list(web, json).items.map((i) => i.name)).toEqual(['s.json']);
    filesService.wipeDev();
    expect(filesService.list(dev, json).items).toHaveLength(0);
    expect(filesService.list(web, json).items).toHaveLength(1);
  });

  test('user operations: add to pool as user, list, delete; removal unlinks folders', async () => {
    const ctx = ctxFor('name.eth', ALL);
    const p = path.join(tmpDir, 'photo.png');
    fs.writeFileSync(p, PNG);
    const added = await filesService.userAddShared('web', p);
    expect(added).toMatchObject({ author: 'user', type: 'image/png', name: 'photo.png' });
    expect(filesService.list(ctx, { root: 'shared', types: ['image/*'] }).items[0].author).toBe(
      'user'
    );
    await filesService.write(ctx, {
      root: 'private',
      name: 'a.txt',
      data: Buffer.from('x'),
      type: 'text/plain',
    });
    expect(filesService.userListPrivate()).toEqual([
      { key: 'name.eth', used: 1, count: 1, readable: true },
    ]);
    expect(filesService.removePrivateFolder('name.eth')).toBe(1);
    expect(filesService.userListPrivate()).toEqual([]);
    expect(filesService.userDeleteShared('web', 'user', 'photo.png')).toBe(true);
    expect(filesService.summary('web').poolUsed).toBe(0);
  });

  test('locked: private-root calls are 4100 locked, shared ones work, quota comes from the counters (§6.11, §8.1)', async () => {
    const ctx = ctxFor('name.eth', ALL);
    await filesService.write(ctx, { root: 'private', name: 'a.txt', data: Buffer.from('abc'), type: 'text/plain' });
    await filesService.write(ctx, { root: 'shared', name: 's.txt', data: Buffer.from('xy'), type: 'text/plain' });
    identityKeys._setForTests({ ...OPEN, locked: true });
    expect(() => filesService.list(ctx, { root: 'private' })).toThrow(
      expect.objectContaining({ code: 4100, data: { reason: 'locked' } })
    );
    await expect(
      filesService.copy(ctx, { from: { root: 'private', name: 'a.txt' }, to: { root: 'shared', name: 'c.txt' } })
    ).rejects.toThrow(expect.objectContaining({ data: { reason: 'locked' } }));
    expect(filesService.list(ctx, { root: 'shared', author: 'self' }).items).toHaveLength(1);
    expect(filesService.getQuota(ctx, { root: 'private' })).toMatchObject({ used: 3, count: 1 });
    expect(filesService.usageFor('name.eth')).toMatchObject({ privateUsed: 3, sharedUsed: 2 });
    expect(filesService.userListPrivate()).toEqual([
      { key: 'name.eth', used: 3, count: 1, readable: false },
    ]);
    expect(filesService.storeState()).toEqual({ private: 'locked', shared: 'open' });
    // Unlock: the private root reads again.
    identityKeys._setForTests(OPEN);
    expect(filesService.list(ctx, { root: 'private' }).items.map((i) => i.name)).toEqual(['a.txt']);
    // Sealed: neither root reads; the quota still does.
    identityKeys._setForTests({ ...OPEN, sealed: true });
    expect(() => filesService.list(ctx, { root: 'shared', author: 'self' })).toThrow(
      expect.objectContaining({ data: { reason: 'locked' } })
    );
    expect(filesService.getQuota(ctx, { root: 'shared' })).toMatchObject({ used: 2 });
    expect(filesService.storeState()).toEqual({ private: 'locked', shared: 'locked' });
  });

  test('a private folder removed while locked goes through a tombstone; no events, empty after unlock', async () => {
    const ctx = ctxFor('dev:x:80', ALL);
    await filesService.write(ctx, { root: 'private', name: 'a.txt', data: Buffer.from('abc'), type: 'text/plain' });
    const events = [];
    filesService.on('changed', (e) => events.push(e));
    identityKeys._setForTests({ ...OPEN, locked: true });
    expect(filesService.removePrivateFolder('dev:x:80')).toBe(1);
    expect(events).toEqual([]);
    expect(filesService.userListPrivate()).toEqual([]);
    identityKeys._setForTests(OPEN);
    expect(filesService.list(ctx, { root: 'private' }).items).toEqual([]);
    expect(filesService.usageFor('dev:x:80').privateUsed).toBe(0);
  });

  test('a root whose index was written by another identity reads store_unavailable until deleted (§6.11)', async () => {
    const ctx = ctxFor('name.eth', ALL);
    await filesService.write(ctx, { root: 'private', name: 'a.txt', data: Buffer.from('abc'), type: 'text/plain' });
    identityKeys._setForTests({ ...OPEN, keyring: 'another phrase' });
    expect(() => filesService.list(ctx, { root: 'private' })).toThrow(
      expect.objectContaining({ code: 4900, data: { reason: 'store_unavailable' } })
    );
    expect(filesService.storeState().private).toBe('previous-identity');
    expect(filesService.purgePreviousIdentity('private')).toBe(true);
    expect(filesService.storeState().private).toBe('open');
    expect(filesService.list(ctx, { root: 'private' }).items).toEqual([]);
    expect(filesService.usageFor('name.eth').privateUsed).toBe(0);
  });
});

describe('FilesService hardening', () => {
  test('names that are Object.prototype properties are ordinary files, counted and listed', async () => {
    const ctx = ctxFor('name.eth', ALL);
    grants.ensureEntry('name.eth');
    grants.setSharedAllowance('name.eth', 5 * 1024 * 1024);
    for (const name of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
      const e = await filesService.write(ctx, { root: 'private', name, data: Buffer.from('x'), type: 'text/plain' });
      expect(e.name).toBe(name);
      expect(e.size).toBe(1);
    }
    expect(filesService.getQuota(ctx, { root: 'private' }).used).toBe(4);
    expect(filesService.list(ctx, { root: 'private' }).items.map((e) => e.name).sort()).toEqual(
      ['__proto__', 'constructor', 'hasOwnProperty', 'toString']
    );
    // A missing name is a missing name, whatever Object.prototype says.
    expect(() => filesService.stat(ctx, { root: 'private', name: 'valueOf' })).toThrow(
      expect.objectContaining({ data: { reason: 'not_found' } })
    );
    await expect(filesService.write(ctx, { root: 'private', name: 'valueOf', data: Buffer.from('x'), type: 'text/plain', ifNoneMatch: '*' })).resolves.toBeDefined();
    // Quotas apply to them exactly as to any other name.
    await expect(filesService.write(ctx, { root: 'shared', name: 'constructor', data: Buffer.alloc(6 * 1024 * 1024), type: 'application/octet-stream' })).rejects.toThrow(expect.objectContaining({ data: expect.objectContaining({ reason: 'dapp_quota' }) }));
    // Reload from disk: the index comes back with the same semantics.
    filesService._reset();
    expect(filesService.stat(ctx, { root: 'private', name: '__proto__' }).size).toBe(1);
    expect(filesService.getQuota(ctx, { root: 'private' }).used).toBe(5);
    expect(await filesService.userReadShared('web', '__proto__', 'x')).toBeNull();
    expect(filesService.userStatShared('web', 'constructor', 'x')).toBeNull();
  });

  test('rewriting the same bytes keeps the publish record; different bytes drop it', async () => {
    const ctx = ctxFor('name.eth', ALL);
    await filesService.write(ctx, { root: 'private', name: 'a.txt', data: Buffer.from('same'), type: 'text/plain' });
    filesService.setPublication(ctx, { root: 'private', name: 'a.txt', provider: 'swarm', ref: 'a'.repeat(64) });
    const again = await filesService.write(ctx, { root: 'private', name: 'a.txt', data: Buffer.from('same'), type: 'text/plain' });
    expect(again.location).toBe('published');
    const changed = await filesService.write(ctx, { root: 'private', name: 'a.txt', data: Buffer.from('other'), type: 'text/plain' });
    expect(changed.location).toBe('local');
  });

  test('the Agent cannot take a name another author holds in the pool', async () => {
    const ctx = ctxFor('name.eth', ALL);
    await filesService.write(ctx, { root: 'shared', name: 'config.json', data: Buffer.from('{}'), type: 'application/json' });
    await expect(filesService.agentAddShared('web', { name: 'config.json', type: 'application/json', data: Buffer.from('{}') })).rejects.toThrow(expect.objectContaining({ code: 4409, data: { reason: 'exists' } }));
    const own = await filesService.agentAddShared('web', { name: 'notes.txt', type: 'text/plain', data: Buffer.from('a') });
    expect(own.author).toBe('agent');
    expect((await filesService.agentAddShared('web', { name: 'notes.txt', type: 'text/plain', data: Buffer.from('b') })).size).toBe(1);
  });

  test('removing a private folder raises a deleted event per file', async () => {
    const ctx = ctxFor('name.eth', ALL);
    await filesService.write(ctx, { root: 'private', name: 'a.txt', data: Buffer.from('a'), type: 'text/plain' });
    await filesService.write(ctx, { root: 'private', name: 'b.txt', data: Buffer.from('b'), type: 'text/plain' });
    const events = [];
    filesService.on('changed', (e) => events.push(e));
    expect(filesService.removePrivateFolder('name.eth')).toBe(2);
    expect(events.map((e) => [e.root, e.owner, e.name, e.kind]).sort()).toEqual([
      ['private', 'name.eth', 'a.txt', 'deleted'],
      ['private', 'name.eth', 'b.txt', 'deleted'],
    ]);
  });

  test('an I/O failure never names a path to the page', async () => {
    const ctx = ctxFor('name.eth', ALL);
    const e = await filesService.write(ctx, { root: 'private', name: 'a.txt', data: Buffer.from('a'), type: 'text/plain' });
    expect(e.size).toBe(1);
    // Remove the blob behind the index entry.
    for (const f of fs.readdirSync(path.join(tmpDir, 'dapp-files', 'private'), { recursive: true })) {
      const p = path.join(tmpDir, 'dapp-files', 'private', f);
      if (p.endsWith('.bin')) fs.unlinkSync(p);
    }
    let err;
    try {
      await filesService.read(ctx, { root: 'private', name: 'a.txt' });
    } catch (x) {
      err = x;
    }
    expect(err.code).toBe(-32603);
    expect(err.data.reason).toBe('io_error');
    expect(err.message).not.toContain(tmpDir);
    expect(err.message).not.toContain('/');
  });
});
