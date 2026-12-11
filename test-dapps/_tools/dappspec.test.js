// The pin (dappspec.ref) and what this repository copies from the
// specification, checked at the pinned commit (the spec's S34). Without a
// checkout of the specification beside this one (or at DAPPSPEC_DIR) the
// copies are not checked; a checkout without the pinned commit fails.

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readPin, specAtPin, REF_FILE } = require('./dappspec');
const copied = require('./examples-copied.json');

const REPO = path.resolve(__dirname, '..', '..');
const ours = (file) => fs.readFileSync(path.join(REPO, file));

describe('dappspec.ref', () => {
  const write = (text) => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pin-')), 'dappspec.ref');
    fs.writeFileSync(file, text);
    return file;
  };

  test('holds a full commit hash and its draft tag', () => {
    const pin = readPin(REF_FILE);
    expect(pin.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(pin.tag === null || /^draft-\d{4}-\d{2}-\d{2}(\.\d+)?$/.test(pin.tag)).toBe(true);
    expect(fs.readFileSync(REF_FILE, 'utf8').endsWith('\n')).toBe(true);
  });

  test('a tag is optional; a short hash or another tag is refused', () => {
    expect(readPin(write(`${'a'.repeat(40)}\n`))).toEqual({ commit: 'a'.repeat(40), tag: null });
    expect(readPin(write(`${'a'.repeat(40)}\ndraft-2026-12-10.2\n`)).tag).toBe(
      'draft-2026-12-10.2'
    );
    expect(() => readPin(write('95c9157\n'))).toThrow(/full commit hash/);
    expect(() => readPin(write(`${'a'.repeat(40)}\nv1\n`))).toThrow(/draft-<date>/);
  });

  test('a checkout without the pinned commit is an error, no checkout is null', () => {
    expect(specAtPin({ dir: path.join(os.tmpdir(), 'no-such-spec'), pin: readPin() })).toBeNull();
    // This repository is a checkout too, and it has no such commit.
    expect(() => specAtPin({ dir: REPO, pin: { commit: 'f'.repeat(40), tag: null } })).toThrow(
      /does not have the pinned commit/
    );
  });
});

const spec = specAtPin();
const withSpec = spec ? describe : describe.skip;

withSpec('what this repository copies, at the pinned commit', () => {
  test('registry.json is the specification’s', () => {
    expect(ours('src/main/dapps/registry.json').equals(spec.show('registry.json'))).toBe(true);
  });

  test('the provider icons are the specification’s', () => {
    for (const name of ['swarm.svg', 'radicle.svg'])
      expect([
        name,
        ours(`src/renderer/assets/dapps/providers/icons/${name}`).equals(
          spec.show(`providers/icons/${name}`)
        ),
      ]).toEqual([name, true]);
  });

  test('every file of a copied fixture is the specification’s, but those extended here', () => {
    const differ = [];
    for (const folder of copied.folders) {
      const listed = spec.show(`examples/${folder}/`);
      expect([folder, Boolean(listed)]).toEqual([folder, true]);
      // `git show <commit>:<dir>/` lists the folder: a "tree <commit>:<dir>/"
      // line, a blank one, then a name a line (a subfolder's ends in "/").
      const names = listed
        .toString('utf8')
        .split('\n')
        .slice(2)
        .filter((name) => name && !name.endsWith('/'));
      for (const name of names) {
        const file = `${folder}/${name}`;
        if (copied.extended.includes(file)) continue;
        const here = path.join(REPO, 'test-dapps', file);
        if (!fs.existsSync(here) || !fs.readFileSync(here).equals(spec.show(`examples/${file}`)))
          differ.push(file);
      }
    }
    expect(differ).toEqual([]);
  });

  test('the specification has not changed an extended file since it was merged here', () => {
    const changed = copied.extended.filter((file) => {
      const then = spec.showAt(copied.syncedAt, `examples/${file}`);
      const now = spec.show(`examples/${file}`);
      return !then || !now || !then.equals(now);
    });
    expect(changed).toEqual([]);
  });

  test('an extended file is still the copy’s own, and the copy commit is the specification’s', () => {
    expect(spec.showAt(copied.copiedAt, 'examples/safe/freedom-manifest.json')).not.toBeNull();
    for (const file of copied.extended)
      expect([file, ours(`test-dapps/${file}`).equals(spec.show(`examples/${file}`))]).toEqual([
        file,
        false,
      ]);
  });
});
