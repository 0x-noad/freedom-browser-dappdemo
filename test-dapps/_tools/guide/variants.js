// The manifests the manual guide serves in place of a fixture's own, so every
// notice of SPEC.md §5 can be raised without editing a file: `changing` takes
// ordinary updates, a missing and an invalid manifest, a newer host; `signed`
// takes the same key, a rotated key, another key and no key at all;
// `surfaces`, the dApp that shows every surface on itself, takes all of them.

'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { signManifest } = require('../../../src/main/dapps/manifest-signature');

const ROOT = path.resolve(__dirname, '..', '..');
const text = (label) => fs.readFileSync(path.join(ROOT, label, 'freedom-manifest.json'), 'utf8');
const read = (label) => JSON.parse(text(label));
const seed = (text) => crypto.createHash('sha256').update(text).digest();

/** The seed `sign-manifest.js -` derives, which signed the fixture as checked in. */
const FIRST_KEY = seed('freedom-dapp-fixture:Signed check');
const SECOND_KEY = seed('freedom-dapp-guide:second key');
const THIRD_KEY = seed('freedom-dapp-guide:third key');

// SPEC §4.2, §5.3: the author's note on a build. Version 2.0.0 carries one
// with an address, so its update notice shows the row “Release notes:”
// with its link “More from the author”; a build under another key, or
// under none, carries one too, which the signing-key warning does not
// show. Version 1.1.0 has none: the notice without the row.
const NOTE_V2 = {
  text: 'Version 2 reads your shared files.\nNothing you saved before is changed.',
  url: 'https://example.org/releases/2.0.0',
};
const NOTE_NEW_KEY = { text: 'We moved to a new signing key.' };
const NOTE_UNSIGNED = { text: 'This build is not signed yet.' };

function changing(base) {
  const { swarm: _dropped, ...kept } = base.capabilities;
  const manifests = {
    'v1.1': { ...base, version: '1.1.0', description: 'Its manifest changed: an ordinary update.' },
    v2: {
      ...base,
      version: '2.0.0',
      releaseNote: NOTE_V2,
      capabilities: {
        ...kept,
        files: { ...kept.files, read: { why: 'New in version 2.' } },
        radicle: { node: { why: 'New in version 2.' } },
      },
    },
    'needs-newer': { ...base, version: '3.0.0', minSpecVersion: '9' },
    'unknown-provider': {
      ...base,
      version: '4.0.0',
      capabilities: { ...base.capabilities, camera: { capture: { why: 'Not in this browser.' } } },
    },
  };
  return {
    ...Object.fromEntries(
      Object.entries(manifests).map(([k, m]) => [k, { status: 200, body: JSON.stringify(m) }])
    ),
    missing: { status: 404, body: 'not found' },
    invalid: {
      status: 200,
      body: JSON.stringify({
        ...base,
        version: '',
        name: 'A name far longer than a manifest may carry',
      }),
    },
  };
}

function signed(base) {
  const bare = { ...base };
  delete bare.publicKey;
  delete bare.signature;
  const as = (version, key, from, patch = {}) => ({
    status: 200,
    body: JSON.stringify(signManifest({ ...bare, version, ...patch }, key, from)),
  });
  return {
    update: as('1.1.0', FIRST_KEY),
    rotated: as('1.2.0', SECOND_KEY, FIRST_KEY),
    'new-key': as('1.3.0', THIRD_KEY, undefined, { releaseNote: NOTE_NEW_KEY }),
    unsigned: {
      status: 200,
      body: JSON.stringify({ ...bare, version: '1.4.0', releaseNote: NOTE_UNSIGNED }),
    },
  };
}

/** The seed `sign-manifest.js -` derives for the Surfaces fixture, which signed it as checked in. */
const SURFACES_KEY = seed('freedom-dapp-fixture:Surfaces');

/**
 * Every manifest the Surfaces dApp serves of itself. Its own file is signed,
 * so an added record holds a key: the updates keep it, `rotated` hands it on,
 * `new-key` and `unsigned` do not (a signing-key warning on an added dApp;
 * on one that is not added, `unsigned` is the sheet's unsigned edge).
 */
function surfaces(base, file) {
  const bare = { ...base };
  delete bare.publicKey;
  delete bare.signature;
  const body = (m) => ({ status: 200, body: JSON.stringify(m) });
  const as = (patch, key = SURFACES_KEY, from) =>
    body(signManifest({ ...bare, ...patch }, key, from));
  const { messaging: _dropped, ...swarmKept } = bare.capabilities.swarm;
  return {
    // The file's own bytes: the same build to a record added from the file.
    signed: { status: 200, body: file },
    unsigned: body(bare),
    'v1.1': as({ version: '1.1.0', description: 'Its manifest changed: an ordinary update.' }),
    v2: as({
      version: '2.0.0',
      releaseNote: NOTE_V2,
      capabilities: {
        ...bare.capabilities,
        files: { ...bare.capabilities.files, read: { why: 'New in version 2.' } },
        swarm: swarmKept,
      },
    }),
    rotated: as({ version: '1.2.0' }, SECOND_KEY, SURFACES_KEY),
    'new-key': as({ version: '1.3.0', releaseNote: NOTE_NEW_KEY }, THIRD_KEY),
    'needs-newer': as({ version: '3.0.0', minSpecVersion: '9' }),
    'unknown-provider': as({
      version: '4.0.0',
      capabilities: { ...bare.capabilities, camera: { capture: { why: 'Not in this browser.' } } },
    }),
    missing: { status: 404, body: 'not found' },
    invalid: body({ ...bare, version: '', name: 'A name far longer than a manifest may carry' }),
  };
}

/** label -> { variant -> { status, body } }; `base` is the fixture's own file. */
function buildVariants() {
  return {
    changing: changing(read('changing')),
    signed: signed(read('signed')),
    surfaces: surfaces(read('surfaces'), text('surfaces')),
  };
}

class Variants {
  constructor() {
    this.all = buildVariants();
    this.current = {};
  }

  list() {
    return Object.fromEntries(
      Object.entries(this.all).map(([label, v]) => [
        label,
        { current: this.current[label] || 'base', names: ['base', ...Object.keys(v)] },
      ])
    );
  }

  set(label, name) {
    if (!this.all[label]) throw new Error(`no variants for "${label}"`);
    if (name !== 'base' && !this.all[label][name]) throw new Error(`no variant "${name}"`);
    this.current[label] = name;
  }

  /** The serve.js hook. */
  manifestFor(label) {
    const name = this.current[label];
    return (name && name !== 'base' && this.all[label]?.[name]) || null;
  }
}

module.exports = { Variants, buildVariants };
