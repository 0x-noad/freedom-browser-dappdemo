'use strict';

// The registry's words as this host draws them (capability-registry.js;
// SPEC.md §10.10, §12.6).

const registry = require('./capability-registry');

describe('the registry’s prompt words', () => {
  test('a plain apostrophe is drawn typographically; identifiers stay as written', () => {
    expect(registry.infoOf('files:read')).toBe(
      'Allows this dApp to read `shared` files added by you, your other dApps or Freedom Agent. It cannot read other dApps’ `private` files.'
    );
    expect(registry.autoApproveInfoOf('radicle:node')).toBe(
      'Allows this dApp to seed and unseed repositories without asking each time. Turn it off in this dApp’s settings.'
    );
    // Not eligible for always-allow: no Auto-approve line.
    expect(registry.autoApproveInfoOf('files:own')).toBeNull();
    expect(registry.infoOf('nope:x')).toBeNull();
    expect(registry.custodySettings.add.info).toContain('dApp’s settings');
    const drawn = registry.prompts.map(({ when: _when, ...words }) => words);
    expect(JSON.stringify([drawn, registry.promptStrings, registry.custodySettings])).not.toMatch(
      /'/
    );
    expect(registry.promptWords('per-call', 'swarm_createFeed').methods).toEqual([
      'swarm_createFeed',
    ]);
  });

  test('a method’s prompt is its entry of that kind; a publish is worded by whether it has a name', () => {
    expect(registry.promptWords('custody', 'files_write')).toMatchObject({
      title: 'Write a file',
      autoApprove: 'add',
    });
    expect(registry.promptWords('storage', 'files_write')).toMatchObject({ title: 'More storage' });
    expect(registry.promptWords('custody', 'safe_keys')).toMatchObject({ title: 'Safe read' });
    const publish = (rows) =>
      registry.promptWords('per-call', 'swarm_publishData', { rows }).action;
    expect(publish(['Name', 'Type', 'Size'])).toBe('Publish a file');
    expect(publish(['Type', 'Size'])).toBe('Publish data');
    expect(publish([])).toBe('Publish data');
  });

  test('a method with no entry: its capability’s nameless entry where there is one, else none', () => {
    expect(
      registry.promptWords('per-call', 'radicle_future', { capability: 'radicle:signing' })
    ).toMatchObject({
      title: 'Confirm write',
      action: '{method}',
      content: 'Parameters',
    });
    // radicle_sync never prompts: the signed writes' entry is not its.
    expect(
      registry.promptWords('per-call', 'radicle_sync', { capability: 'radicle:node' })
    ).toBeNull();
    expect(
      registry.promptWords('per-call', 'swarm_subscribe', { capability: 'swarm:messaging' })
    ).toBeNull();
    expect(registry.promptWords('custody', 'files_list')).toBeNull();
  });

  test('every write the Agent’s tabs are asked about has its words', () => {
    // The actions core.js asks under (`custodyWrite`), as provider_action.
    for (const method of [
      'safe_set',
      'safe_delete',
      'files_write',
      'files_delete',
      'files_rename',
      'files_copy',
      'files_setVisibility',
      'files_setPublication',
    ])
      expect([method, registry.promptWords('custody', method)?.title]).toEqual([
        method,
        expect.any(String),
      ]);
    // Only the two file prompts that offer Auto-approve name a setting, and each has its line.
    const offers = registry.prompts
      .filter((p) => p.autoApprove)
      .map((p) => [p.methods[0], p.autoApprove]);
    expect(offers).toEqual([
      ['files_write', 'add'],
      ['files_copy', 'copy'],
    ]);
    for (const [, kind] of offers)
      expect(registry.custodySettings[kind].info).toEqual(expect.any(String));
  });
});
