const path = require('path');
const fs = require('fs');
const os = require('os');

jest.mock('electron', () => ({
  app: { getPath: jest.fn(), isPackaged: false },
  safeStorage: {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'keychain',
    encryptString: (s) => Buffer.from(`wrapped:${s}`),
    decryptString: (b) => b.toString().replace(/^wrapped:/, ''),
  },
}));

const { app } = require('electron');
const cryptoStore = require('./crypto-store');
const grants = require('./grants-store');
const activity = require('./activity-log');
const { filesService } = require('./files-service');
const agentFiles = require('./agent-files');

let tmpDir;
beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dapp-agent-files-'));
  app.getPath.mockReturnValue(tmpDir);
  cryptoStore._reset();
  grants._reset?.();
  activity._reset?.();
  filesService._reset?.();
  filesService.removeAllListeners();
});
afterEach(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

const ALL = {
  'files:private': { scope: null },
  'files:read-shared': { scope: null },
  'files:write-shared': { scope: null },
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

test('list and read follow the read scope; reads are logged and raise no change', async () => {
  const ctx = ctxFor('name.eth');
  await filesService.write(ctx, {
    root: 'shared',
    name: 'notes.txt',
    data: Buffer.from('hello'),
    type: 'text/plain',
  });
  await filesService.write(ctx, {
    root: 'shared',
    name: 'pic.png',
    data: Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'),
    type: 'image/png',
  });
  grants.setAgentAccess({ read: { enabled: true, scope: { types: ['text/*'] } } });
  const changed = jest.fn();
  filesService.on('changed', changed);
  const listed = agentFiles.list({}, 'conv_1');
  expect(listed.items.map((e) => e.name)).toEqual(['notes.txt']);
  expect(listed.items[0].author).toBe('name.eth');
  const read = await agentFiles.read({ author: 'name.eth', name: 'notes.txt' }, 'conv_1');
  expect(read.text).toBe('hello');
  expect(read.entry.cid).toMatch(/^bafkrei/);
  // Out of scope reads as not_found (N4).
  await expect(agentFiles.read({ author: 'name.eth', name: 'pic.png' })).rejects.toThrow(
    expect.objectContaining({ data: { reason: 'not_found' } })
  );
  expect(changed).not.toHaveBeenCalled();
  const log = activity.get('agent');
  expect(log.map((e) => e.action)).toEqual(expect.arrayContaining(['agent_list', 'agent_read']));
  expect(log.find((e) => e.action === 'agent_read')).toMatchObject({
    target: 'name.eth/notes.txt',
    conversation: 'conv_1',
  });
});

test('binary files come back as bytes without text', async () => {
  const ctx = ctxFor('name.eth');
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  await filesService.write(ctx, { root: 'shared', name: 'pic.png', data: png, type: 'image/png' });
  grants.setAgentAccess({ read: { enabled: true, scope: null } });
  const read = await agentFiles.read({ author: 'name.eth', name: 'pic.png' });
  expect(read.text).toBeNull();
  expect(read.bytes.equals(png)).toBe(true);
});

test('add writes as author agent, create-only unless the Agent wrote it, visible to readers in scope', async () => {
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
  const listed = filesService.list(ctxFor('name.eth'), { root: 'shared', author: 'agent' });
  expect(listed.items.map((e) => e.name)).toEqual(['memo.txt']);
  // A declared type that contradicts the bytes is refused.
  await expect(agentFiles.add({
      name: 'x.txt',
      type: 'text/plain',
      data: Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'),
    })).rejects.toThrow(expect.objectContaining({ data: { reason: 'type_mismatch' } }));
  const adds = activity.get('agent').filter((e) => e.action === 'agent_add');
  expect(adds).toHaveLength(2);
  expect(adds.map((e) => e.conversation)).toEqual(expect.arrayContaining(['conv_2', null]));
  expect(adds.every((e) => e.target === 'agent/memo.txt')).toBe(true);
});

test('a shared file larger than an attachment may hold is refused before it is read', async () => {
  grants.setAgentAccess({ read: { enabled: true, scope: null } });
  const ctx = ctxFor('name.eth');
  await filesService.write(ctx, { root: 'shared', name: 'small.bin', data: Buffer.alloc(8), type: 'application/octet-stream' });
  const files = filesService.sharedAuthor('web', 'name.eth', false);
  // Pretend the index says the file is huge: the size check runs on the index, not the blob.
  files['small.bin'].size = 21 * 1024 * 1024;
  await expect(agentFiles.read({ author: 'name.eth', name: 'small.bin' })).rejects.toThrow(
    expect.objectContaining({ code: 4300, data: expect.objectContaining({ reason: 'file_too_large' }) })
  );
});
