/**
 * Fetching the `/2` manifest (SPEC.md §4.1, §4.7) and resolving the root
 * reference (§5.1) for a dapp origin, through the host's own protocol
 * handlers: `session.fetch` routes bzz:, ipfs:, ipns: and web3: URLs through
 * the handlers registered with protocol.handle, so the bytes are the ones a
 * page would see, verified the same way.
 *
 * Result:
 *   { status: 'ok', manifest, manifestHash, capabilityIds, unknownProviders,
 *     reference, publicKey, icon, name }
 *   { status: 'absent' | 'invalid' | 'unresolved', reference, errors? }
 */

const crypto = require('crypto');
const { parseManifest, extractInlineManifest } = require('./manifest-validator');
const { verifyManifestSignature, verifyRotation } = require('./manifest-signature');
const { processIcon, decodeDataUri, MAX_BYTES: ICON_MAX } = require('./icon');
const { LIMITS } = require('./manifest-validator');
const { announceMainProcessFetch } = require('./main-fetches');

const FETCH_TIMEOUT_MS = 15000;
// A gateway's redirect is followed only within the dapp's own origin, and
// only this many times: a 3xx must never aim a dweb fetch at an http origin.
const MAX_SAME_ORIGIN_REDIRECTS = 3;
const MAX_HTML_BYTES = 4 * 1024 * 1024;

let contentNameResolver = null;
function resolveName(host) {
  if (!contentNameResolver) {
    try {
      contentNameResolver = require('../content-name-resolver').resolveContentName;
    } catch {
      contentNameResolver = async () => null;
    }
  }
  return contentNameResolver(host);
}

/**
 * Reads a response body up to `cap` bytes and returns it as a Buffer, or
 * null once the body proves larger: a declared Content-Length over the cap
 * is refused before any read, and a stream is cancelled at the first chunk
 * past it, so an oversized body is never held in memory.
 */
async function readCapped(res, cap) {
  const declared =
    typeof res.headers?.get === 'function' ? Number(res.headers.get('content-length')) : NaN;
  if (Number.isFinite(declared) && declared > cap) return null;
  if (!res.body || typeof res.body.getReader !== 'function') {
    const ab = await res.arrayBuffer();
    return ab.byteLength > cap ? null : Buffer.from(ab);
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > cap) {
      reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
  }
  return Buffer.concat(chunks, total);
}

async function fetchBytes(ses, url, cap, extraHeaders = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  const release = announceMainProcessFetch(url);
  try {
    const res = await fetchSameOrigin(ses, url, {
      method: 'GET',
      cache: 'no-store',
      redirect: 'manual',
      signal: controller.signal,
      headers: { Accept: '*/*', ...extraHeaders },
    });
    const headers = {};
    res.headers.forEach((v, k) => {
      headers[k.toLowerCase()] = v;
    });
    let bytes = null;
    if (res.ok) {
      bytes = await readCapped(res, cap);
      if (!bytes) return { status: res.status, headers, bytes: null, oversized: true };
    }
    return { status: res.status, headers, bytes };
  } finally {
    release();
    clearTimeout(timer);
  }
}

/**
 * `session.fetch` with redirects followed by hand: only to the same origin
 * (scheme and host), at most MAX_SAME_ORIGIN_REDIRECTS times. Any other 3xx
 * is returned as it is, which the callers read as absent or invalid.
 */
async function fetchSameOrigin(ses, url, init) {
  let current = String(url);
  // `URL.origin` is "null" for the dweb schemes: compare the parts by hand.
  const sameOrigin = (a, b) => a.protocol === b.protocol && a.host === b.host;
  const start = new URL(current);
  for (let hop = 0; ; hop++) {
    const res = await ses.fetch(current, init);
    if (res.status < 300 || res.status > 399 || hop >= MAX_SAME_ORIGIN_REDIRECTS) return res;
    const location = typeof res.headers?.get === 'function' ? res.headers.get('location') : null;
    if (!location) return res;
    let next;
    try {
      next = new URL(location, current);
    } catch {
      return res;
    }
    if (!sameOrigin(next, start)) return res;
    current = next.toString();
  }
}

function hashOf(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function isNameHost(host) {
  return /\.(eth|box|wei|gwei|tez)$/i.test(host);
}

const NATIVE_ETAG_RE = /^(?:W\/)?"?fi1:([a-z0-9]+):/i;

/** The root CID in a freedom-ipfs native gateway ETag, or null. */
function rootFromNativeEtag(etag) {
  if (typeof etag !== 'string') return null;
  const m = NATIVE_ETAG_RE.exec(etag.trim());
  return m ? m[1].toLowerCase() : null;
}

/** Resolves the root reference for a served scheme (§5.1). */
async function resolveReference(desc, headers) {
  const host = new URL(desc.origin).hostname;
  if (desc.scheme === 'dev') return null;
  if (desc.scheme === 'ipfs' || desc.scheme === 'ipns') {
    const roots = headers && headers['x-ipfs-roots'];
    if (roots) {
      const first = roots.split(',')[0].trim();
      if (first) return `ipfs:${first.toLowerCase()}`;
    }
    // freedom-ipfs's native gateway sends no X-Ipfs-Roots, but its ETag names
    // the resolved root: "fi1:<root cid>:<path>:<size>". That is the
    // reference an ipns load resolved to (§5.1).
    const fromEtag = rootFromNativeEtag(headers && headers.etag);
    if (fromEtag) return `ipfs:${fromEtag}`;
    if (desc.scheme === 'ipfs' && !isNameHost(host)) return `ipfs:${host.toLowerCase()}`;
  }
  if (desc.scheme === 'bzz' && !isNameHost(host)) return `bzz:${host.toLowerCase()}`;
  if (isNameHost(host)) {
    try {
      const r = await resolveName(host);
      if (r && r.type === 'ok' && r.decoded)
        return `${r.protocol}:${String(r.decoded).toLowerCase()}`;
    } catch {
      /* fall through */
    }
    return null;
  }
  // ipns://<key> without a roots header: unresolvable here.
  return null;
}

function provenanceHash(headers) {
  const raw = headers && headers['x-freedom-onchain-provenance'];
  if (!raw) return null;
  try {
    const p = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    return typeof p.htmlHash === 'string' ? `web3:${p.htmlHash.toLowerCase()}` : null;
  } catch {
    return null;
  }
}

async function fetchIcon(ses, desc, manifest) {
  try {
    if (desc.scheme === 'web3') {
      const d = decodeDataUri(manifest.icon);
      return d ? processIcon(d.bytes, d.type) : null;
    }
    const url = new URL(manifest.icon, desc.origin).toString();
    if (!url.startsWith(desc.origin)) return null;
    const r = await fetchBytes(ses, url, ICON_MAX, { Accept: 'image/*' });
    if (!r.bytes) return null;
    return processIcon(r.bytes, r.headers['content-type']);
  } catch {
    return null;
  }
}

/**
 * @param {Electron.Session} ses the dapp's session
 * @param {{ key, scheme, realm, origin }} desc from dapp-key.js
 */
async function fetchManifest(ses, desc, { knownReference = null } = {}) {
  let bytes;
  let headers;
  let form = 'served';
  try {
    if (desc.scheme === 'web3') {
      form = 'inline';
      const r = await fetchBytes(ses, desc.origin, MAX_HTML_BYTES, { Accept: 'text/html' });
      headers = r.headers;
      if (r.status >= 500) return { status: 'unresolved', reference: null };
      if (!r.bytes)
        return {
          status: r.status === 404 ? 'absent' : 'invalid',
          reference: provenanceHash(headers),
        };
      const reference = provenanceHash(headers);
      // The same build as recorded: the recorded manifest governs (§4.7).
      if (knownReference && reference === knownReference)
        return { status: 'ok', unchanged: true, reference };
      const inline = extractInlineManifest(r.bytes.toString('utf8'));
      if (inline === null) return { status: 'absent', reference };
      bytes = Buffer.from(inline, 'utf8');
    } else {
      const r = await fetchBytes(ses, `${desc.origin}freedom-manifest.json`, LIMITS.servedBytes, {
        Accept: 'application/json',
      });
      headers = r.headers;
      if (r.status >= 500) return { status: 'unresolved', reference: null };
      if (r.oversized) {
        return {
          status: 'invalid',
          reference: await resolveReference(desc, headers),
          errors: [`manifest: larger than ${LIMITS.servedBytes} bytes`],
        };
      }
      if (!r.bytes) {
        const reference = await resolveReference(desc, headers);
        return { status: r.status === 404 ? 'absent' : 'invalid', reference };
      }
      bytes = r.bytes;
      if (knownReference) {
        const reference = await resolveReference(desc, headers);
        // The same build as recorded: the recorded manifest and icon govern,
        // nothing more is fetched (§4.7, §4.4).
        if (reference === knownReference) return { status: 'ok', unchanged: true, reference };
      }
    }
  } catch (err) {
    return { status: 'unresolved', reference: null, errors: [String(err?.message || err)] };
  }

  const reference =
    desc.scheme === 'web3' ? provenanceHash(headers) : await resolveReference(desc, headers);
  const parsed = parseManifest(bytes, { scheme: desc.scheme, form });
  if (!parsed.ok) return { status: 'invalid', reference, errors: parsed.errors };
  const manifest = parsed.manifest;
  let publicKey = null;
  let rotation = null;
  if (manifest.publicKey) {
    const v = verifyManifestSignature(manifest);
    if (!v.ok) return { status: 'invalid', reference, errors: [`signature: ${v.reason}`] };
    publicKey = v.publicKey;
    // §4.6: a rotation that does not verify is ignored, not an error; the
    // record decides whether `from` is the key it holds (§5.7).
    if (manifest.rotation) {
      const r = verifyRotation(manifest);
      if (r.ok) rotation = { from: r.from };
    }
  }
  const icon = await fetchIcon(ses, desc, manifest);
  return {
    status: 'ok',
    manifest,
    manifestHash: hashOf(bytes),
    capabilityIds: parsed.capabilityIds,
    unknownProviders: parsed.unknownProviders,
    reference,
    publicKey,
    rotation,
    icon,
    name: manifest.name,
  };
}

module.exports = {
  fetchManifest,
  resolveReference,
  rootFromNativeEtag,
  readCapped,
  FETCH_TIMEOUT_MS,
};
