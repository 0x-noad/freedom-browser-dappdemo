const path = require('path');
const fs = require('fs');
const os = require('os');

jest.mock('electron', () => ({
  app: { getPath: jest.fn(), isPackaged: false },
}));

const { app } = require('electron');
const identityKeys = require('./identity-keys');
const grants = require('./grants-store');
const activity = require('./activity-log');
const { filesService } = require('./files-service');
const agentFiles = require('./agent-files');

let tmpDir;
beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dapp-agent-files-'));
  app.getPath.mockReturnValue(tmpDir);
  identityKeys._reset();
  identityKeys._setForTests({ exists: true, sealed: false, locked: false });
  grants._reset?.();
  activity._reset?.();
  filesService._reset?.();
  filesService.removeAllListeners();
});
afterEach(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

const ALL = {
  'files:own': {},
  'files:read': {},
};
function ctxFor(key) {
  return {
    key,
    realm: 'web',
    check: (id) => (ALL[id] ? { ok: true, row: ALL[id] } : { ok: false, reason: 'unauthorized' }),
  };
}

test('every tool refuses while its switch is off', async () => {
  expect(() => agentFiles.list({})).toThrow(expect.objectContaining({ code: 4100 }));
  await expect(agentFiles.read({ author: 'user', name: 'a.txt' })).rejects.toThrow(
    expect.objectContaining({ code: 4100 })
  );
  await expect(agentFiles.add({ name: 'a.txt', type: 'text/plain', data: Buffer.from('x') })).rejects.toThrow(expect.objectContaining({ code: 4100 }));
});

test('list names types (§4), read takes any shared file; reads are logged and raise no change', async () => {
  const ctx = ctxFor('name.eth');
  await filesService.write(ctx, {
    name: 'notes.txt',
    data: Buffer.from('hello'),
    type: 'text/plain',
  });
  await filesService.write(ctx, {
    name: 'pic.png',
    data: Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'),
    type: 'image/png',
  });
  grants.setAgentAccess({ read: { enabled: true } });
  const changed = jest.fn();
  filesService.on('changed', changed);
  // The Agent lists by type like a dapp, with no "self" exemption.
  for (const params of [{}, { types: [] }, { types: ['*/*'] }, { author: 'name.eth' }]) {
    expect(() => agentFiles.list(params)).toThrow(
      expect.objectContaining({ code: -32602, data: { reason: 'types_required' } })
    );
  }
  const listed = agentFiles.list({ types: ['text/*'] }, 'conv_1');
  expect(listed.items.map((e) => e.name)).toEqual(['notes.txt']);
  expect(listed.items[0].author).toBe('name.eth');
  expect(agentFiles.list({ types: ['image/png'], suffix: '.png' }).items.map((e) => e.name)).toEqual([
    'pic.png',
  ]);
  const read = await agentFiles.read({ author: 'name.eth', name: 'notes.txt' }, 'conv_1');
  expect(read.text).toBe('hello');
  expect(read.entry.cid).toMatch(/^bafkrei/);
  // Any shared file reads by { author, name }; an absent one is not_found (N4).
  expect((await agentFiles.read({ author: 'name.eth', name: 'pic.png' })).text).toBeNull();
  await expect(agentFiles.read({ author: 'name.eth', name: 'nope.png' })).rejects.toThrow(
    expect.objectContaining({ data: { reason: 'not_found' } })
  );
  expect(changed).not.toHaveBeenCalled();
  // SPEC §6.12: each file it listed or read is in the session log, grouped by
  // the conversation it served, with the file's author, name, type and size.
  const groups = activity.currentSession().rows.filter((r) => r.kind === 'agent-conversation');
  const conv = groups.find((g) => g.conversation === 'conv_1');
  // A listing is one entry with the patterns asked for and the number of files returned.
  expect(conv.entries).toMatchObject([
    { event: 'listed', detail: { patterns: ['text/*'], files: 1 } },
    { event: 'read', author: 'name.eth', name: 'notes.txt', fileType: 'text/plain', size: 5 },
  ]);
  expect(conv.entries[0]).not.toHaveProperty('name');
  // Calls outside any conversation are a group of their own.
  const none = groups.find((g) => g.conversation === null);
  expect(none.entries.map((e) => [e.event, e.name, e.detail?.patterns])).toEqual([
    ['listed', undefined, ['image/png']],
    ['read', 'pic.png', undefined],
  ]);
  // No dapp's activity log carries an Agent entry.
  expect(activity.dappActivity('name.eth')).toEqual([]);
});

test("a private file does not exist for the Agent (§9.1): not listed, not_found, the same as no file", async () => {
  const ctx = ctxFor('name.eth');
  const write = (name, visibility) =>
    filesService.write(ctx, { name, data: Buffer.from('x'), type: 'text/plain', visibility });
  await write('mine.txt', 'private');
  await write('open.txt', 'shared');
  grants.setAgentAccess({ read: { enabled: true } });
  expect(agentFiles.list({ types: ['text/*'] }).items.map((e) => e.name)).toEqual(['open.txt']);
  const failure = (name) =>
    agentFiles.read({ author: 'name.eth', name }).catch((e) => [e.code, e.data, e.message]);
  expect(await failure('mine.txt')).toEqual(await failure('never.txt'));
  expect((await failure('mine.txt'))[1]).toEqual({ reason: 'not_found' });
  // Re-marked, it is gone from the next call.
  filesService.setVisibility(ctx, { name: 'open.txt', visibility: 'private' });
  expect(agentFiles.list({ types: ['text/*'] }).items).toEqual([]);
});

test("an Agent add takes no one else's name", async () => {
  const ctx = ctxFor('name.eth');
  await filesService.write(ctx, { name: 'a.txt', data: Buffer.from('mine'), type: 'text/plain' });
  grants.setAgentAccess({ add: { enabled: true } });
  await agentFiles.add({ name: 'a.txt', type: 'text/plain', data: Buffer.from('agent') });
  expect((await filesService.read(ctx, { name: 'a.txt' })).bytes.toString()).toBe('mine');
});

test('sealed, every tool is locked; a lock after that changes nothing (§6.11)', async () => {
  const ctx = ctxFor('name.eth');
  await filesService.write(ctx, { name: 'a.txt', data: Buffer.from('x'), type: 'text/plain' });
  grants.setAgentAccess({ read: { enabled: true }, add: { enabled: true } });
  identityKeys._setForTests({ exists: true, sealed: false, locked: true });
  expect(agentFiles.list({ types: ['text/*'] }).items).toHaveLength(1);
  identityKeys._setForTests({ exists: true, sealed: true, locked: true });
  const locked = expect.objectContaining({ code: 4100, data: { reason: 'locked' } });
  expect(() => agentFiles.list({ types: ['text/*'] })).toThrow(locked);
  await expect(agentFiles.read({ author: 'name.eth', name: 'a.txt' })).rejects.toEqual(locked);
  await expect(
    agentFiles.add({ name: 'b.txt', type: 'text/plain', data: Buffer.from('x') })
  ).rejects.toEqual(locked);
});

test('binary files come back as bytes without text', async () => {
  const ctx = ctxFor('name.eth');
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  await filesService.write(ctx, { name: 'pic.png', data: png, type: 'image/png' });
  grants.setAgentAccess({ read: { enabled: true } });
  const read = await agentFiles.read({ author: 'name.eth', name: 'pic.png' });
  expect(read.text).toBeNull();
  expect(read.bytes.equals(png)).toBe(true);
});

test('add writes as author agent, create-only unless the Agent wrote it, visible to typed readers', async () => {
  grants.setAgentAccess({ add: { enabled: true } });
  const changed = jest.fn();
  filesService.on('changed', changed);
  const entry = await agentFiles.add(
    { name: 'memo.txt', type: 'text/plain', data: Buffer.from('v1') },
    'conv_2'
  );
  expect(entry).toMatchObject({ name: 'memo.txt', author: 'agent', size: 2, type: 'text/plain' });
  expect(changed).toHaveBeenCalledWith(
    expect.objectContaining({ author: 'agent', kind: 'created' })
  );
  expect(agentFiles.existing('memo.txt')).toMatchObject({ size: 2 });
  const again = await agentFiles.add({ name: 'memo.txt', type: 'text/plain', data: Buffer.from('v2!') });
  expect(again.size).toBe(3);
  expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'modified' }));
  // A dapp with shared read sees it under author `agent`.
  const listed = filesService.list(ctxFor('name.eth'), {
    types: ['text/plain'],
    author: 'agent',
  });
  expect(listed.items.map((e) => e.name)).toEqual(['memo.txt']);
  // A declared type that contradicts the bytes is refused.
  await expect(agentFiles.add({
      name: 'x.txt',
      type: 'text/plain',
      data: Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'),
    })).rejects.toThrow(expect.objectContaining({ data: { reason: 'type_mismatch' } }));
  const groups = activity.currentSession().rows.filter((r) => r.kind === 'agent-conversation');
  const adds = groups.flatMap((g) => g.entries.filter((e) => e.event === 'added'));
  expect(adds).toHaveLength(2);
  expect(groups.map((g) => g.conversation)).toEqual(expect.arrayContaining(['conv_2', null]));
  expect(adds.every((e) => e.author === 'agent' && e.name === 'memo.txt')).toBe(true);
});

test('a shared file larger than an attachment may hold is refused before it is read', async () => {
  grants.setAgentAccess({ read: { enabled: true } });
  const ctx = ctxFor('name.eth');
  await filesService.write(ctx, { name: 'small.bin', data: Buffer.alloc(8), type: 'application/octet-stream' });
  // Pretend the index says the file is huge: the size check runs on the index, not the blob.
  filesService.entryOf('web', 'name.eth', 'small.bin').size = 21 * 1024 * 1024;
  await expect(agentFiles.read({ author: 'name.eth', name: 'small.bin' })).rejects.toThrow(
    expect.objectContaining({ code: 4300, data: expect.objectContaining({ reason: 'file_too_large' }) })
  );
});
