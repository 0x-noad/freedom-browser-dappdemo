'use strict';

// The registry's words as this host draws them (capability-registry.js;
// SPEC.md §10.10, §12.6).

const fs = require('node:fs');
const path = require('node:path');

const registry = require('./capability-registry');
const kit = require('../../renderer/pages/scripts/dapps-page-kit.js');

const RENDERER = path.join(__dirname, '..', '..', 'renderer');

describe('the registry’s provider icons (SPEC.md §12.2)', () => {
  const icons = Object.entries(registry.providers)
    .filter(([, p]) => p.icon)
    .map(([id, p]) => [id, p.icon]);

  test('Swarm and Radicle have one; Safe and Files have none', () => {
    expect(icons).toEqual([
      ['swarm', 'providers/icons/swarm.svg'],
      ['radicle', 'providers/icons/radicle.svg'],
    ]);
  });

  test('each is shipped under the renderer’s assets, and the pane and the pages draw that file', () => {
    const sheet = fs.readFileSync(path.join(RENDERER, 'lib', 'dapps-sheet.js'), 'utf8');
    for (const [id, file] of icons) {
      const shipped = path.join(RENDERER, 'assets', 'dapps', file);
      expect([id, fs.existsSync(shipped)]).toEqual([id, true]);
      // The pages' kit (a classic script) and the pane's sheet (a module) name the same file.
      expect(kit.SPEC_ICONS[id]).toBe(file);
      expect(sheet).toContain(`${id}: '${file}',`);
      // The file is the specification's, byte for byte, wherever its checkout is beside this one.
      const spec = path.join(__dirname, '..', '..', '..', '..', 'FreedomBrowserDappSpec', file);
      if (fs.existsSync(spec))
        expect(fs.readFileSync(shipped).equals(fs.readFileSync(spec))).toBe(true);
    }
    expect(Object.keys(kit.SPEC_ICONS)).toEqual(icons.map(([id]) => id));
  });
});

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
    // SPEC §12.6: the entry whose every `whenParam` name holds for the call.
    const publish = (given) =>
      registry.promptWords('per-call', 'swarm_publishData', { given }).action;
    expect(publish(['data', 'name', 'contentType'])).toBe('Publish a file');
    expect(publish(['data', 'contentType'])).toBe('Publish data');
    expect(publish([])).toBe('Publish data');
    expect(registry.promptWords('per-call', 'swarm_publishData').action).toBe('Publish data');
    // Every method with two entries of one kind tells them apart by `whenParam`.
    const seen = new Map();
    for (const p of registry.prompts)
      for (const m of p.methods) {
        const id = `${p.kind} ${m}`;
        seen.set(id, [...(seen.get(id) || []), p]);
      }
    for (const [id, entries] of seen)
      if (entries.length > 1) expect([id, entries.every((p) => p.whenParam)]).toEqual([id, true]);
  });

  test('a standing note is read from the registry with its id', () => {
    expect(registry.promptWords('custody', 'files_setVisibility')).toMatchObject({
      note: expect.any(String),
      noteId: 'visibility-own-files',
    });
    for (const p of registry.prompts)
      expect([p.title, Boolean(p.note)]).toEqual([p.title, Boolean(p.noteId)]);
  });

  test('a method with no entry: its capability’s `fallback` entry where there is one, else none', () => {
    expect(
      registry.promptWords('per-call', 'radicle_future', { capability: 'radicle:signing' })
    ).toMatchObject({
      title: 'Confirm write',
      action: '{method}',
      content: 'Parameters',
      fallback: true,
    });
    // The fallback is the one entry that lists no method.
    expect(registry.prompts.filter((p) => !p.methods.length)).toEqual([
      expect.objectContaining({ fallback: true, capability: 'radicle:signing' }),
    ]);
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
