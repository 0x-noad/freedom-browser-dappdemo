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
    files: {
      private: { why: 'Stores your notes on this device.' },
      'read-shared': { why: 'Imports images other dapps shared.', scope: { types: ['image/*'] } },
      'write-shared': { why: 'Shares notes you export.' },
    },
    swarm: { publish: { why: 'Publishes a note as a page when you ask.' } },
  },
});

describe('validateManifest', () => {
  test('accepts the SPEC.md §4.3 example and lists capability ids', () => {
    const r = validateManifest(base(), { scheme: 'bzz' });
    expect(r.ok).toBe(true);
    expect(r.capabilityIds.sort()).toEqual([
      'files:private',
      'files:read-shared',
      'files:write-shared',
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
    m.capabilities.files.private.why = 'x'.repeat(141);
    expect(validateManifest(m).ok).toBe(false);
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
    const m = base();
    m.capabilities.files.mkdir = { why: 'no' };
    expect(validateManifest(m).ok).toBe(false);
  });

  test('scope only where defined, with MIME pattern checks', () => {
    const m = base();
    m.capabilities.files.private.scope = { types: ['image/*'] };
    expect(validateManifest(m).ok).toBe(false);
    const m2 = base();
    m2.capabilities.files['read-shared'].scope = { types: ['not a mime'] };
    expect(validateManifest(m2).ok).toBe(false);
    const m3 = base();
    m3.capabilities.files['read-shared'].scope = { authors: ['name.eth', 'user'] };
    expect(validateManifest(m3).ok).toBe(true);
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
