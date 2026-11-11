'use strict';

const { createDappFilesTools, safeFilesError } = require('./pi-dapp-files-tools');

function createSdk() {
  return {
    createAgentSession: jest.fn(),
    createBashTool: jest.fn(),
    createEditTool: jest.fn(),
    createExtensionRuntime: jest.fn(),
    createFindTool: jest.fn(),
    createGrepTool: jest.fn(),
    createLsTool: jest.fn(),
    createReadTool: jest.fn(),
    createWriteTool: jest.fn(),
    defineTool: jest.fn((tool) => tool),
    ModelRuntime: jest.fn(),
    SessionManager: jest.fn(),
    SettingsManager: jest.fn(),
  };
}

function fakeAgentFiles({ read = false, add = false } = {}) {
  return {
    access: () => ({ read: { enabled: read, scope: null }, add: { enabled: add } }),
    list: jest.fn(() => ({
      items: [{ name: 'a.txt', author: 'user', size: 1, type: 'text/plain', cid: 'bafk' }],
    })),
    read: jest.fn(({ name }) =>
      name === 'a.txt'
        ? {
            entry: { name, author: 'user', type: 'text/plain', size: 5 },
            bytes: Buffer.from('hello'),
            text: 'hello',
          }
        : {
            entry: { name, author: 'user', type: 'image/png', size: 3 },
            bytes: Buffer.from('png'),
            text: null,
          }
    ),
    add: jest.fn((p) => ({ name: p.name, author: 'agent', size: p.data.length, type: p.type })),
    existing: jest.fn(() => null),
  };
}

describe('dapp files tools', () => {
  test('are absent while both switches are off, and only the granted ones appear', async () => {
    expect(
      await createDappFilesTools({
        sdk: createSdk(),
        agentFiles: fakeAgentFiles(),
        conversationId: 'c',
      })
    ).toEqual([]);
    const readOnly = await createDappFilesTools({
      sdk: createSdk(),
      agentFiles: fakeAgentFiles({ read: true }),
      conversationId: 'c',
    });
    expect(readOnly.map((t) => t.name)).toEqual(['dapp_files_list', 'dapp_files_read']);
    const addOnly = await createDappFilesTools({
      sdk: createSdk(),
      agentFiles: fakeAgentFiles({ add: true }),
      conversationId: 'c',
      requestApproval: jest.fn(),
    });
    expect(addOnly.map((t) => t.name)).toEqual(['dapp_files_add']);
  });

  test('read returns text inline and binary as a conversation attachment', async () => {
    const attachmentStore = { importBytes: jest.fn(async () => ({ resourceId: 'attachment_x' })) };
    const [, read] = await createDappFilesTools({
      sdk: createSdk(),
      agentFiles: fakeAgentFiles({ read: true }),
      conversationId: 'c',
      attachmentStore,
    });
    const text = await read.execute('call', { author: 'user', name: 'a.txt' });
    expect(text.content[0].text).toContain('hello');
    expect(text.details.asAttachment).toBe(false);
    const bin = await read.execute('call', { author: 'user', name: 'p.png' });
    expect(attachmentStore.importBytes).toHaveBeenCalledWith(
      'c',
      expect.objectContaining({ name: 'p.png', mimeType: 'image/png' })
    );
    expect(bin.details).toMatchObject({ asAttachment: true, resourceId: 'attachment_x' });
  });

  test('add passes the approval barrier with name, type and size, and stops when declined', async () => {
    const agentFiles = fakeAgentFiles({ add: true });
    const requestApproval = jest.fn(async () => 'approved');
    const [add] = await createDappFilesTools({
      sdk: createSdk(),
      agentFiles,
      conversationId: 'c',
      requestApproval,
    });
    const result = await add.execute('call', { name: 'memo.txt', type: 'text/plain', text: 'hi' });
    expect(requestApproval).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'dapp_files_add',
        dappFile: { name: 'memo.txt', type: 'text/plain', bytes: 2, overwrite: false },
      })
    );
    expect(agentFiles.add).toHaveBeenCalledWith(
      { name: 'memo.txt', type: 'text/plain', data: Buffer.from('hi') },
      'c'
    );
    expect(result.details.bytesWritten).toBe(2);

    requestApproval.mockResolvedValueOnce('declined');
    await expect(
      add.execute('call', { name: 'memo.txt', type: 'text/plain', text: 'x' })
    ).rejects.toMatchObject({
      code: 'DAPP_FILES_DECLINED',
    });
    expect(agentFiles.add).toHaveBeenCalledTimes(1);
    await expect(add.execute('call', { name: 'memo.txt', type: 'text/plain' })).rejects.toThrow(
      'exactly one'
    );
  });

  test('Files errors reach the Agent by reason, never by path', () => {
    const err = Object.assign(new Error('Conflict'), { code: 4409, data: { reason: 'exists' } });
    expect(safeFilesError(err)).toMatchObject({
      code: 'DAPP_FILES_EXISTS',
      message: 'Dapp files: exists',
    });
    expect(safeFilesError(new Error('/Users/x/secret failed')).message).toBe(
      'The dapp file could not be used'
    );
  });
});
