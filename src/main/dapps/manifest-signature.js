/**
 * Signed manifests (SPEC.md §4.6).
 *
 * `publicKey` is a 32-byte Ed25519 key and `signature` a 64-byte Ed25519
 * signature, both multibase base58btc (`z…`). The signature covers the
 * RFC 8785 canonical JSON of the manifest with `signature` removed. In v1
 * the key is verified against nothing else: it establishes continuity
 * across updates (§5.7), not identity.
 */

const crypto = require('crypto');
const { canonicalize } = require('./canonical-json');
const { multibaseDecode, base58Encode } = require('./base58');

// DER prefix for an Ed25519 SubjectPublicKeyInfo (RFC 8410), followed by the
// 32 raw key bytes.
const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
// DER prefix for an Ed25519 PKCS#8 private key, followed by the 32-byte seed.
const PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

function signedBytes(manifest) {
  const copy = { ...manifest };
  delete copy.signature;
  return Buffer.from(canonicalize(copy), 'utf8');
}

/**
 * Returns `{ ok: true, publicKey }` (the multibase string as given) when the
 * manifest's signature verifies, `{ ok: false, reason }` otherwise.
 */
function verifyManifestSignature(manifest) {
  const pk = multibaseDecode(manifest.publicKey);
  const sig = multibaseDecode(manifest.signature);
  if (!pk || pk.length !== 32) return { ok: false, reason: 'bad_public_key' };
  if (!sig || sig.length !== 64) return { ok: false, reason: 'bad_signature' };
  try {
    const keyObject = crypto.createPublicKey({
      key: Buffer.concat([SPKI_PREFIX, Buffer.from(pk)]),
      format: 'der',
      type: 'spki',
    });
    const ok = crypto.verify(null, signedBytes(manifest), keyObject, Buffer.from(sig));
    return ok ? { ok: true, publicKey: manifest.publicKey } : { ok: false, reason: 'mismatch' };
  } catch {
    return { ok: false, reason: 'verify_failed' };
  }
}

/**
 * Signs a manifest with a 32-byte Ed25519 seed and returns a copy carrying
 * `publicKey` and `signature`. Used by the authoring tool and the tests.
 */
function signManifest(manifest, seed) {
  const privateKey = crypto.createPrivateKey({
    key: Buffer.concat([PKCS8_PREFIX, Buffer.from(seed)]),
    format: 'der',
    type: 'pkcs8',
  });
  const spki = crypto.createPublicKey(privateKey).export({ format: 'der', type: 'spki' });
  const raw = spki.subarray(spki.length - 32);
  const withKey = { ...manifest, publicKey: `z${base58Encode(raw)}` };
  delete withKey.signature;
  const signature = crypto.sign(null, signedBytes(withKey), privateKey);
  return { ...withKey, signature: `z${base58Encode(signature)}` };
}

module.exports = { verifyManifestSignature, signManifest, signedBytes };
