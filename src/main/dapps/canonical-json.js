/**
 * RFC 8785 (JSON Canonicalization Scheme) serialiser, used to verify signed
 * manifests (SPEC.md §4.6): the signature is over the canonical form of the
 * manifest object with `signature` removed.
 *
 * Rules: object keys sorted by UTF-16 code units, no whitespace, strings
 * escaped as ES2019 JSON.stringify does, numbers in the shortest ES
 * round-trip form (which JSON.stringify already produces). Manifests carry
 * no non-finite numbers, so those reject rather than serialise.
 */

function canonicalize(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('non-finite number cannot be canonicalised');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalize(v === undefined ? null : v)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const keys = Object.keys(value)
      .filter((k) => value[k] !== undefined)
      .sort((a, b) => {
        // Sort by UTF-16 code units, as RFC 8785 §3.2.3 requires.
        const n = Math.min(a.length, b.length);
        for (let i = 0; i < n; i++) {
          const d = a.charCodeAt(i) - b.charCodeAt(i);
          if (d !== 0) return d;
        }
        return a.length - b.length;
      });
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(value[k])}`).join(',')}}`;
  }
  throw new TypeError(`cannot canonicalise a ${typeof value}`);
}

module.exports = { canonicalize };
