/**
 * base58btc (Bitcoin alphabet) decode/encode, for the multibase `z…` fields
 * of a signed manifest (SPEC.md §4.6). `src/shared/cid-utils.js` keeps its
 * own private copy for CIDs; this one is exported for the manifest path.
 */

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const MAP = new Map();
for (let i = 0; i < ALPHABET.length; i++) MAP.set(ALPHABET[i], i);

function base58Decode(str) {
  if (typeof str !== 'string' || str.length === 0) return null;
  let num = 0n;
  for (const ch of str) {
    const v = MAP.get(ch);
    if (v === undefined) return null;
    num = num * 58n + BigInt(v);
  }
  let leading = 0;
  while (leading < str.length && str[leading] === '1') leading++;
  const bytes = [];
  for (let n = num; n > 0n; n >>= 8n) bytes.unshift(Number(n & 0xffn));
  const out = new Uint8Array(leading + bytes.length);
  out.set(bytes, leading);
  return out;
}

function base58Encode(bytes) {
  let num = 0n;
  for (const b of bytes) num = (num << 8n) | BigInt(b);
  let out = '';
  for (; num > 0n; num /= 58n) out = ALPHABET[Number(num % 58n)] + out;
  let leading = 0;
  while (leading < bytes.length && bytes[leading] === 0) leading++;
  return '1'.repeat(leading) + out;
}

/** Decode a multibase base58btc string (`z` prefix). Returns null when malformed. */
function multibaseDecode(str) {
  if (typeof str !== 'string' || str[0] !== 'z') return null;
  return base58Decode(str.slice(1));
}

module.exports = { base58Decode, base58Encode, multibaseDecode };
