const crypto = require('crypto');
const { verifyManifestSignature, verifyRotation, signManifest } = require('./manifest-signature');
const { canonicalize } = require('./canonical-json');
const { validateManifest } = require('./manifest-validator');

const manifest = {
  schema: 'freedom-manifest/2',
  name: 'Signed',
  description: 'A signed manifest.',
  icon: './icon.png',
  version: '1.0.0',
  capabilities: { files: { private: { why: 'Keeps data.' } } },
};

describe('canonicalize', () => {
  test('sorts keys, drops whitespace, keeps nested order rules', () => {
    expect(canonicalize({ b: 1, a: [true, null, 'x'], c: { z: 1, y: 2 } })).toBe(
      '{"a":[true,null,"x"],"b":1,"c":{"y":2,"z":1}}'
    );
  });
  test('sorts by UTF-16 code units', () => {
    expect(canonicalize({ é: 1, z: 2, A: 3 })).toBe('{"A":3,"z":2,"é":1}');
  });
});

describe('signed manifests', () => {
  test('sign then verify round-trips and passes the validator patterns', () => {
    const seed = crypto.randomBytes(32);
    const signed = signManifest(manifest, seed);
    expect(signed.publicKey.startsWith('z')).toBe(true);
    expect(validateManifest(signed).ok).toBe(true);
    expect(verifyManifestSignature(signed)).toEqual({ ok: true, publicKey: signed.publicKey });
  });

  test('a changed field fails verification', () => {
    const signed = signManifest(manifest, crypto.randomBytes(32));
    const tampered = { ...signed, version: '9.9.9' };
    expect(verifyManifestSignature(tampered).ok).toBe(false);
  });

  test('a different key fails verification', () => {
    const a = signManifest(manifest, crypto.randomBytes(32));
    const b = signManifest(manifest, crypto.randomBytes(32));
    expect(verifyManifestSignature({ ...a, publicKey: b.publicKey }).ok).toBe(false);
  });

  test('malformed fields are reported', () => {
    expect(verifyManifestSignature({ ...manifest, publicKey: 'zabc', signature: 'zabc' })).toEqual({
      ok: false,
      reason: 'bad_public_key',
    });
  });

  test('rotation: the old key endorses the new publicKey string (§4.6)', () => {
    const seedA = crypto.randomBytes(32);
    const seedB = crypto.randomBytes(32);
    const a = signManifest(manifest, seedA);
    const rotated = signManifest({ ...manifest, version: '2.0.0' }, seedB, seedA);
    expect(validateManifest(rotated).ok).toBe(true);
    expect(rotated.rotation.from).toBe(a.publicKey);
    expect(verifyManifestSignature(rotated).ok).toBe(true);
    expect(verifyRotation(rotated)).toEqual({ ok: true, from: a.publicKey });
    // Another key claiming to be the endorser, or a tampered new key, fails.
    const c = signManifest(manifest, crypto.randomBytes(32));
    expect(verifyRotation({ ...rotated, rotation: { ...rotated.rotation, from: c.publicKey } })).toEqual(
      { ok: false, reason: 'rotation_mismatch' }
    );
    expect(verifyRotation({ ...rotated, publicKey: c.publicKey })).toEqual({
      ok: false,
      reason: 'rotation_mismatch',
    });
    expect(verifyRotation({ ...rotated, rotation: { from: 'zabc', signature: 'zabc' } })).toEqual({
      ok: false,
      reason: 'bad_rotation',
    });
    expect(() => signManifest(manifest, seedA, seedA)).toThrow(/same key/);
  });
});
