const {
  validateManifest,
  parseManifest,
  extractInlineManifest,
  LIMITS,
} = require('./manifest-validator');

const base = () => ({
  schema: 'freedom-manifest/2',
  name: 'Notebook',
  description: 'Encrypted notes you can share with other dapps.',
  icon: './icon.png',
  version: '1.4.0',
  capabilities: {
    safe: { store: { why: 'Keeps the password that opens your notes.' } },
    files: {
      own: { why: 'Stores your notes on this device.' },
      read: { why: 'Imports images other dapps shared.' },
    },
    swarm: { publish: { why: 'Publishes a note as a page when you ask.' } },
  },
});

describe('validateManifest', () => {
  test('accepts the SPEC.md §4.3 example and lists capability ids', () => {
    const r = validateManifest(base(), { scheme: 'bzz' });
    expect(r.ok).toBe(true);
    expect(r.capabilityIds.sort()).toEqual([
      'files:own',
      'files:read',
      'safe:store',
      'swarm:publish',
    ]);
    expect(r.unknownProviders).toEqual([]);
  });

  test('accepts the minimal Appendix B manifest with empty capabilities', () => {
    const r = validateManifest({ ...base(), capabilities: {} });
    expect(r.ok).toBe(true);
    expect(r.capabilityIds).toEqual([]);
  });

  test('rejects unknown top-level fields and wrong schema', () => {
    expect(validateManifest({ ...base(), extra: 1 }).ok).toBe(false);
    expect(validateManifest({ ...base(), schema: 'freedom-manifest/1' }).ok).toBe(false);
  });

  test('enforces the length limits', () => {
    expect(validateManifest({ ...base(), name: 'x'.repeat(LIMITS.name + 1) }).ok).toBe(false);
    expect(validateManifest({ ...base(), description: 'x'.repeat(161) }).ok).toBe(false);
    const m = base();
    m.capabilities.files.own.why = 'x'.repeat(141);
    expect(validateManifest(m).ok).toBe(false);
  });

  test('a row’s `why` is named with its place, as every other line is', () => {
    const m = base();
    delete m.capabilities.files.own.why;
    m.capabilities.swarm.publish.why = 7;
    m.capabilities.safe.store.why = 'x'.repeat(141);
    expect(validateManifest(m).errors).toEqual(
      expect.arrayContaining([
        'capabilities.files.own.why: required',
        'capabilities.swarm.publish.why: must be a string',
        `capabilities.safe.store.why: longer than ${LIMITS.why} characters`,
      ])
    );
  });

  test('unknown provider ids keep the manifest valid and are reported', () => {
    const m = base();
    m.capabilities.chain = { 'read-state': { why: 'Reads a contract.' } };
    const r = validateManifest(m);
    expect(r.ok).toBe(true);
    expect(r.unknownProviders).toEqual(['chain']);
    expect(r.capabilityIds).toContain('chain:read-state');
  });

  test('an unknown provider is validated as the published schema does: rows need why, may carry more', () => {
    const m = base();
    m.capabilities.chain = { 'read-state': { why: 'Reads a contract.', contracts: ['0xabc'] } };
    expect(validateManifest(m).ok).toBe(true);
    m.capabilities.chain = { 'read-state': { contracts: ['0xabc'] } };
    expect(validateManifest(m).ok).toBe(false);
    m.capabilities.chain = { 'read-state': 'yes' };
    expect(validateManifest(m).ok).toBe(false);
  });

  test('a known provider block must name at least one capability', () => {
    const m = base();
    m.capabilities.files = {};
    expect(validateManifest(m).ok).toBe(false);
  });

  test('the dapp prefix is refused as a provider', () => {
    const m = base();
    m.capabilities.dapp = { x: { why: 'no' } };
    expect(validateManifest(m).ok).toBe(false);
  });

  test('unknown capability of a known provider is rejected', () => {
    for (const id of ['mkdir', 'private', 'read-shared', 'write-shared']) {
      const m = base();
      m.capabilities.files[id] = { why: 'no' };
      expect(validateManifest(m).ok).toBe(false);
    }
  });

  test('no capability carries a scope (SPEC.md §6.3): a scope on a Files or Safe row is rejected', () => {
    const m = base();
    m.capabilities.safe.store.scope = { types: ['image/*'] };
    expect(validateManifest(m).ok).toBe(false);
    const m2 = base();
    m2.capabilities.files.read.scope = { types: ['image/*'] };
    expect(validateManifest(m2).errors).toEqual([
      'capabilities.files.read: this capability takes no scope',
    ]);
  });

  test('icon form depends on scheme', () => {
    const dataIcon = 'data:image/png;base64,iVBORw0KGgo=';
    expect(validateManifest({ ...base(), icon: dataIcon }, { scheme: 'web3' }).ok).toBe(true);
    expect(validateManifest({ ...base(), icon: './icon.png' }, { scheme: 'web3' }).ok).toBe(false);
    expect(validateManifest({ ...base(), icon: dataIcon }, { scheme: 'ipfs' }).ok).toBe(false);
    expect(validateManifest({ ...base(), icon: '/icon.png' }).ok).toBe(false);
    expect(validateManifest({ ...base(), icon: '../icon.png' }).ok).toBe(false);
    expect(validateManifest({ ...base(), icon: 'https://x/icon.png' }).ok).toBe(false);
    expect(validateManifest({ ...base(), icon: 'assets/icon.png' }).ok).toBe(true);
  });

  test('optional fields: homepage, source, author, minSpecVersion', () => {
    expect(validateManifest({ ...base(), homepage: 'https://example.org/x' }).ok).toBe(true);
    expect(validateManifest({ ...base(), homepage: 'not a url' }).ok).toBe(false);
    expect(validateManifest({ ...base(), source: 'rad:z3gqcJUoA1n9HaHKufZs5FCSGazv5' }).ok).toBe(
      true
    );
    expect(validateManifest({ ...base(), source: 'rad://z3gqcJUoA1n9HaHKufZs5FCSGazv5' }).ok).toBe(
      true
    );
    expect(validateManifest({ ...base(), author: { name: 'A' } }).ok).toBe(true);
    expect(validateManifest({ ...base(), author: { name: 'A', x: 1 } }).ok).toBe(false);
    expect(validateManifest({ ...base(), minSpecVersion: '1' }).ok).toBe(true);
    expect(validateManifest({ ...base(), minSpecVersion: '0' }).ok).toBe(false);
  });

  test('releaseNote: `{ text, url? }` and no other key (§4.2, §5.3)', () => {
    const withNote = (releaseNote) => validateManifest({ ...base(), releaseNote });
    expect(withNote({ text: 'Fixes the export.' }).ok).toBe(true);
    // Line breaks are part of the text; the limit is 500 characters.
    expect(withNote({ text: 'One.\nTwo.' }).ok).toBe(true);
    expect(withNote({ text: 'x'.repeat(500) }).ok).toBe(true);
    expect(withNote({ text: 'x'.repeat(501) }).errors).toEqual([
      'releaseNote.text: longer than 500 characters',
    ]);
    expect(withNote({ text: '' }).errors).toEqual(['releaseNote.text: must not be empty']);
    expect(withNote({}).errors).toEqual(['releaseNote.text: required']);
    expect(withNote({ url: 'https://example.org/notes' }).errors).toEqual([
      'releaseNote.text: required',
    ]);
    expect(withNote({ text: 7 }).errors).toEqual(['releaseNote.text: must be a string']);
    expect(withNote('Fixes the export.').errors).toEqual(['releaseNote: must be an object']);
    // The address follows `homepage`'s pattern and limit.
    expect(withNote({ text: 'a', url: 'https://example.org/notes' }).ok).toBe(true);
    expect(withNote({ text: 'a', url: 'not a url' }).errors).toEqual([
      'releaseNote.url: must be a URL',
    ]);
    expect(withNote({ text: 'a', url: `https://example.org/${'x'.repeat(240)}` }).errors).toEqual([
      'releaseNote.url: longer than 256 characters',
    ]);
    // Nothing for the host to act on: no flag of urgency, no kind.
    expect(withNote({ text: 'a', urgent: true }).errors).toEqual([
      'releaseNote.urgent: unknown field',
    ]);
  });

  test('a release note of nothing but white space is refused (§4.2)', () => {
    const withNote = (text) => validateManifest({ ...base(), releaseNote: { text } });
    for (const blank of [' ', '\n\n', ' \t\r\n ', '\u00a0\u2003'])
      expect(withNote(blank).errors).toEqual(['releaseNote.text: must not be blank']);
    expect(withNote(' a ').ok).toBe(true);
    expect(withNote('\n.\n').ok).toBe(true);
  });

  test('a limit in characters counts Unicode code points, never UTF-16 units (§4.5)', () => {
    // One emoji is one code point and two UTF-16 units.
    const emoji = (n) => '\u{1F331}'.repeat(n);
    expect(emoji(1)).toHaveLength(2);
    expect(validateManifest({ ...base(), name: emoji(32) }).ok).toBe(true);
    expect(validateManifest({ ...base(), name: emoji(33) }).errors).toEqual([
      'name: longer than 32 characters',
    ]);
    expect(validateManifest({ ...base(), version: emoji(32) }).ok).toBe(true);
    expect(validateManifest({ ...base(), description: emoji(160) }).ok).toBe(true);
    expect(validateManifest({ ...base(), description: emoji(161) }).ok).toBe(false);
    expect(validateManifest({ ...base(), author: { name: emoji(64) } }).ok).toBe(true);
    expect(validateManifest({ ...base(), author: { name: emoji(65) } }).ok).toBe(false);
    expect(validateManifest({ ...base(), releaseNote: { text: emoji(500) } }).ok).toBe(true);
    expect(validateManifest({ ...base(), releaseNote: { text: emoji(501) } }).errors).toEqual([
      'releaseNote.text: longer than 500 characters',
    ]);
    const url = (n) => `https://example.org/${emoji(n)}`;
    expect(validateManifest({ ...base(), homepage: url(236) }).ok).toBe(true);
    expect(validateManifest({ ...base(), homepage: url(237) }).errors).toEqual([
      'homepage: longer than 256 characters',
    ]);
  });

  test('publicKey and signature are required together', () => {
    expect(validateManifest({ ...base(), publicKey: 'z' + 'A'.repeat(44) }).ok).toBe(false);
    expect(
      validateManifest({
        ...base(),
        publicKey: 'z' + 'A'.repeat(44),
        signature: 'z' + 'A'.repeat(88),
      }).ok
    ).toBe(true);
  });

  test('$schema is allowed in the served file only (§4.2, P60)', () => {
    const url = 'https://freedom.example/schemas/freedom-manifest-2.schema.json';
    expect(validateManifest({ ...base(), $schema: url }).ok).toBe(true);
    expect(validateManifest({ ...base(), $schema: url }, { scheme: 'ipfs' }).ok).toBe(true);
    expect(validateManifest({ ...base(), $schema: 1 }).ok).toBe(false);
    const web3 = { ...base(), icon: 'data:image/png;base64,AAAA', $schema: url };
    expect(validateManifest(web3, { scheme: 'web3', form: 'inline' }).errors).toEqual([
      '$schema: not allowed in an inline manifest',
    ]);
    const inline = Buffer.from(JSON.stringify(web3));
    expect(parseManifest(inline, { scheme: 'web3', form: 'inline' }).ok).toBe(false);
  });

  test('rotation needs publicKey and the two multibase fields (§4.6, P57)', () => {
    const key = 'z' + 'A'.repeat(44);
    const sig = 'z' + 'A'.repeat(88);
    expect(validateManifest({ ...base(), rotation: { from: key, signature: sig } }).errors).toEqual([
      'rotation: needs publicKey',
    ]);
    const signed = { ...base(), publicKey: key, signature: sig };
    expect(validateManifest({ ...signed, rotation: { from: key, signature: sig } }).ok).toBe(true);
    expect(validateManifest({ ...signed, rotation: { from: key } }).ok).toBe(false);
    expect(validateManifest({ ...signed, rotation: { from: key, signature: sig, x: 1 } }).ok).toBe(
      false
    );
    expect(validateManifest({ ...signed, rotation: 'yes' }).ok).toBe(false);
  });

  test('more than 64 capabilities is rejected', () => {
    const m = base();
    m.capabilities = {};
    for (let i = 0; i < 65; i++) m.capabilities[`p${i}`] = { a: { why: 'x' } };
    expect(validateManifest(m).ok).toBe(false);
  });
});

describe('parseManifest', () => {
  test('caps size per form and rejects non-JSON', () => {
    const bytes = Buffer.from(JSON.stringify(base()));
    expect(parseManifest(bytes, { scheme: 'bzz' }).ok).toBe(true);
    expect(parseManifest(Buffer.alloc(8 * 1024 + 1, 0x20), {}).ok).toBe(false);
    expect(parseManifest(Buffer.from('{nope'), {}).ok).toBe(false);
    const big = Buffer.alloc(9 * 1024, 0x20);
    expect(parseManifest(big, { form: 'inline' }).errors[0]).toMatch(/not JSON/);
  });
});

describe('extractInlineManifest', () => {
  test('finds the first freedom-manifest+json script', () => {
    const html = `<html><head><script type="application/freedom-manifest+json">{"a":1}</script>
      <script type="application/freedom-manifest+json">{"b":2}</script></head></html>`;
    expect(extractInlineManifest(html)).toBe('{"a":1}');
    expect(extractInlineManifest('<html></html>')).toBeNull();
  });
});
