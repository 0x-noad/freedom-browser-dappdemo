'use strict';

// What a per-call prompt of an added dApp says of a call, and how the chrome
// asks main for it (lib/dapps-percall.js; SPEC.md §6.2).

global.window = {};
const { describePerCall, promptPerCall } = require('./dapps-percall.js');

afterAll(() => {
  delete global.window;
});

describe('what a per-call prompt says of a call', () => {
  test('a Swarm publish: a file by its name, type and size', () => {
    expect(
      describePerCall('swarm', 'swarm_publishData', {
        data: 'x'.repeat(4711),
        contentType: 'text/markdown',
        name: 'trip/day-3.md',
      })
    ).toEqual({
      title: 'Confirm publish',
      wants: 'wants to publish',
      action: 'Publish a file',
      info: expect.stringContaining('Swarm postage'),
      facts: [
        { label: 'Name', value: 'trip/day-3.md', mono: true },
        { label: 'Type', value: 'text/markdown' },
        { label: 'Size', value: '4.6 KB' },
      ],
    });
    expect(describePerCall('swarm', 'swarm_publishData', { data: 'x' }).action).toBe(
      'Publish data'
    );
  });

  test('several files: their count, the first paths and the total', () => {
    const view = describePerCall('swarm', 'swarm_publishFiles', {
      files: ['a', 'b', 'c', 'd'].map((p) => ({ path: `${p}.txt`, bytes: new Uint8Array(512) })),
    });
    expect(view.facts).toEqual([
      { label: 'Files', value: '4 files' },
      { label: 'Paths', value: 'a.txt, b.txt, c.txt …and 1 more', mono: true },
      { label: 'Size', value: '2 KB' },
    ]);
  });

  test('feeds, signing and sends each name their action', () => {
    const action = (method, params) => describePerCall('swarm', method, params).action;
    expect(action('swarm_createFeed', { name: 'blog' })).toBe('Create a Feed');
    expect(action('swarm_updateFeed', { feedId: 'blog', reference: 'ab' })).toBe('Update a Feed');
    expect(action('swarm_writeFeedEntry', { name: 'blog', data: 'x' })).toBe('Write a Feed entry');
    expect(action('swarm_writeSingleOwnerChunk', { identifier: 'ab', data: 'x' })).toBe(
      'Sign a chunk'
    );
    expect(action('swarm_getSigningIdentity')).toBe('Read the signing identity');
    expect(action('swarm_sendPss', { topic: 't', data: 'x' })).toBe('Send a private message');
    expect(action('swarm_sendGsoc', { topic: 't', data: 'x' })).toBe('Broadcast a message');
    expect(describePerCall('swarm', 'swarm_readData', {})).toBeNull();
  });

  test('a Radicle signed write shows every parameter main signs with', () => {
    expect(
      describePerCall('radicle', 'radicle_commentPatch', {
        rid: 'rad:z1',
        patchId: 'p1',
        revisionId: 'r2',
        body: 'Looks good',
      })
    ).toEqual({
      title: 'Confirm comment',
      wants: 'wants to comment as you',
      action: 'Comment on a patch',
      info: expect.stringContaining('can’t be recalled'),
      facts: [
        { label: 'Repository', value: 'rad:z1', mono: true },
        { label: 'Patch', value: 'p1', mono: true },
        { label: 'Revision', value: 'r2', mono: true },
      ],
      contentLabel: 'Comment',
      content: 'Looks good',
    });
    const reply = describePerCall('radicle', 'radicle_commentIssue', {
      rid: 'rad:z1',
      issueId: 'i1',
      body: 'Same',
      replyTo: 'c9',
    });
    expect(reply.facts.map((f) => f.label)).toEqual(['Repository', 'Issue', 'In reply to']);
    // Every action the prompt has words for says what it does behind its (i).
    for (const [provider, method] of [
      ['swarm', 'swarm_publishData'],
      ['swarm', 'swarm_publishFiles'],
      ['swarm', 'swarm_publishChunk'],
      ['swarm', 'swarm_createFeed'],
      ['swarm', 'swarm_updateFeed'],
      ['swarm', 'swarm_writeFeedEntry'],
      ['swarm', 'swarm_writeSingleOwnerChunk'],
      ['swarm', 'swarm_getSigningIdentity'],
      ['swarm', 'swarm_sendPss'],
      ['swarm', 'swarm_sendGsoc'],
      ['radicle', 'radicle_seed'],
      ['radicle', 'radicle_unseed'],
      ['radicle', 'radicle_createIssue'],
      ['radicle', 'radicle_commentIssue'],
      ['radicle', 'radicle_editIssueState'],
      ['radicle', 'radicle_commentPatch'],
    ])
      expect(describePerCall(provider, method, {}).info).toEqual(expect.any(String));
    // A write the prompt has no words for still shows its parameters.
    expect(describePerCall('radicle', 'radicle_future', { rid: 'rad:z1', x: 1 }).content).toBe(
      '{"rid":"rad:z1","x":1}'
    );
  });

  test('asking: main draws the prompt; a refusal is 4001, a withdrawn prompt is marked unanswered', async () => {
    window.dapps = {
      perCallPrompt: jest.fn().mockResolvedValue({ result: { approved: true, autoApprove: true } }),
    };
    expect(await promptPerCall(41, 'radicle', 'radicle_seed', { rid: 'rad:z1' })).toEqual({
      autoApprove: true,
    });
    expect(window.dapps.perCallPrompt).toHaveBeenCalledWith(41, {
      provider: 'radicle',
      method: 'radicle_seed',
      rid: 'rad:z1',
      view: expect.objectContaining({ action: 'Seed a repository' }),
    });
    const refusal = (reason) =>
      window.dapps.perCallPrompt.mockResolvedValue({
        error: { code: 4001, message: 'User rejected the request', data: { reason } },
      });
    refusal('user_rejected');
    await expect(promptPerCall(41, 'radicle', 'radicle_seed', { rid: 'rad:z1' })).rejects.toEqual({
      code: 4001,
      message: 'User rejected the request',
    });
    refusal('navigated');
    await expect(promptPerCall(41, 'radicle', 'radicle_seed', { rid: 'rad:z1' })).rejects.toEqual({
      code: 4001,
      message: 'User rejected the request',
      unanswered: true,
    });
    window.dapps.perCallPrompt.mockResolvedValue({
      error: { code: 4100, message: 'Not authorized', data: { reason: 'unauthorized' } },
    });
    await expect(
      promptPerCall(41, 'radicle', 'radicle_seed', { rid: 'rad:z1' })
    ).rejects.toMatchObject({
      code: 4100,
    });
    delete window.dapps;
  });
});
