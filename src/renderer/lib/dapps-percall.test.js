'use strict';

// What a per-call prompt of an added dApp says of a call, and how the chrome
// asks main for it (lib/dapps-percall.js; SPEC.md §6.2).

global.window = {};
const { describePerCall, promptPerCall } = require('./dapps-percall.js');
const { prompts } = require('../../main/dapps/registry.json');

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
      facts: [
        { label: 'Name', value: 'trip/day-3.md', mono: true },
        { label: 'Type', value: 'text/markdown' },
        { label: 'Size', value: '4.6 KB' },
      ],
      given: ['data', 'contentType', 'name'],
    });
    // Without a name the call has no Name fact and names no `name` among
    // what it gave: main words it "Publish data" (SPEC §12.6, `whenParam`).
    const nameless = describePerCall('swarm', 'swarm_publishData', { data: 'x' });
    expect(nameless.facts.map((f) => f.label)).toEqual(['Type', 'Size']);
    expect(nameless.given).toEqual(['data']);
    // An empty name is no name.
    for (const name of ['', null, undefined])
      expect(describePerCall('swarm', 'swarm_publishData', { data: 'x', name }).given).toEqual([
        'data',
      ]);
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

  test('a Radicle signed write shows every parameter main signs with', () => {
    expect(
      describePerCall('radicle', 'radicle_commentPatch', {
        rid: 'rad:z1',
        patchId: 'p1',
        revisionId: 'r2',
        body: 'Looks good',
      })
    ).toEqual({
      facts: [
        { label: 'Repository', value: 'rad:z1', mono: true },
        { label: 'Patch', value: 'p1', mono: true },
        { label: 'Revision', value: 'r2', mono: true },
      ],
      content: 'Looks good',
      given: ['rid', 'patchId', 'revisionId', 'body'],
    });
    // A write the registry has no entry for still shows its parameters.
    expect(describePerCall('radicle', 'radicle_future', { rid: 'rad:z1', x: 1 })).toEqual({
      facts: [{ label: 'Repository', value: 'rad:z1', mono: true }],
      content: '{"rid":"rad:z1","x":1}',
      given: ['rid', 'x'],
    });
    expect(describePerCall('swarm', 'swarm_readData', {})).toBeNull();
  });

  test('a feed is shown by its name, and by its id where the call gives no name (providers/swarm.md §9.6)', () => {
    const reference = 'ab'.repeat(32);
    const feed = (params) => describePerCall('swarm', 'swarm_updateFeed', { reference, ...params }).facts[0];
    expect(feed({ name: 'blog', feedId: 'f1' })).toMatchObject({ label: 'Feed', value: 'blog' });
    expect(feed({ feedId: 'f1' })).toMatchObject({ label: 'Feed', value: 'f1' });
  });

  // The prompt's words are the specification's (registry.json, `prompts`):
  // main draws a fact only under a row its entry lists, so every fact this
  // module works out must carry the label of one, and a call with every
  // parameter must fill every row.
  test('every fact is a row of the method’s registry entry, and a full call fills them all', () => {
    const hex = 'ab'.repeat(32);
    const full = {
      swarm_publishData: [
        { data: 'x', contentType: 'text/plain', name: 'a.txt' },
        { data: 'x', contentType: 'text/plain' },
      ],
      swarm_publishFiles: [
        { files: [{ path: 'index.html', bytes: new Uint8Array(4) }], indexDocument: 'index.html' },
      ],
      swarm_publishChunk: [{ data: 'x' }],
      swarm_createFeed: [{ name: 'blog' }],
      swarm_updateFeed: [{ feedId: 'blog', reference: hex }],
      swarm_writeFeedEntry: [{ name: 'blog', index: 3, data: 'x' }],
      swarm_writeSingleOwnerChunk: [{ identifier: hex, data: 'x' }],
      swarm_getSigningIdentity: [{}],
      swarm_sendPss: [{ topic: 't', recipient: hex, targets: ['ab'], data: 'x' }],
      swarm_sendGsoc: [{ topic: 't', data: 'x' }],
      radicle_seed: [{ rid: 'rad:z1' }],
      radicle_unseed: [{ rid: 'rad:z1' }],
      radicle_createIssue: [{ rid: 'rad:z1', title: 'T', labels: ['bug'], description: 'D' }],
      radicle_commentIssue: [{ rid: 'rad:z1', issueId: 'i1', replyTo: 'c9', body: 'B' }],
      radicle_editIssueState: [{ rid: 'rad:z1', issueId: 'i1', state: 'closed' }],
      radicle_commentPatch: [{ rid: 'rad:z1', patchId: 'p1', revisionId: 'r2', body: 'B' }],
    };
    const perCall = prompts.filter((p) => p.kind === 'per-call');
    expect(perCall.flatMap((p) => p.methods).sort()).toEqual(
      Object.keys(full)
        .flatMap((m) => full[m].map(() => m))
        .sort()
    );
    for (const method of Object.keys(full)) {
      const entries = perCall.filter((p) => p.methods.includes(method));
      entries.forEach((entry, i) => {
        const view = describePerCall(entry.provider, method, full[method][i]);
        expect([method, view.facts.map((f) => f.label)]).toEqual([method, entry.rows]);
        expect([method, typeof view.content]).toEqual([
          method,
          entry.content ? 'string' : 'undefined',
        ]);
      });
    }
    // The entry that names no method: a Radicle signed write without one of its own.
    const other = perCall.find((p) => !p.methods.length);
    const view = describePerCall('radicle', 'radicle_future', { rid: 'rad:z1' });
    expect(view.facts.map((f) => f.label)).toEqual(other.rows);
    expect(other.content).toBe('Parameters');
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
      view: { facts: [{ label: 'Repository', value: 'rad:z1', mono: true }], given: ['rid'] },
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
