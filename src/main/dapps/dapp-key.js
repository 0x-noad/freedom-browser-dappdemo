/**
 * Dapp identity (SPEC.md §3): which top-level documents are dapps and what
 * their dapp key is. Derived in the main process from a frame's committed
 * URL, never from anything the page says about itself (N1).
 *
 *   bzz/ipfs/ipns/web3 origins → getPermissionKey (src/shared/origin-utils.js)
 *   http://<label>.localhost[:port], developer setting on → `dev:<label>:<port>`
 *   (the port is part of the identity, §3.6: every loopback service answers
 *   for every `*.localhost` host)
 *   anything else → not a dapp
 */

const { getPermissionKey } = require('../../shared/origin-utils');

const DAPP_SCHEMES = new Set(['bzz', 'ipfs', 'ipns', 'web3']);
const DEV_HOST_RE = /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.localhost$/i;

/**
 * @param {string} url the frame's committed URL
 * @param {{ devRealm?: boolean }} [opts]
 * @returns {{ key: string, scheme: string, realm: 'web'|'dev', origin: string } | null}
 */
function describeDappOrigin(url, opts = {}) {
  if (typeof url !== 'string' || !url) return null;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const scheme = parsed.protocol.replace(/:$/, '').toLowerCase();
  if (DAPP_SCHEMES.has(scheme)) {
    const key = getPermissionKey(url);
    if (!key) return null;
    return { key, scheme, realm: 'web', origin: `${scheme}://${parsed.host}/` };
  }
  if (scheme === 'http' && opts.devRealm) {
    const m = DEV_HOST_RE.exec(parsed.hostname);
    if (!m) return null;
    return {
      key: `dev:${m[1].toLowerCase()}:${parsed.port || '80'}`,
      scheme: 'dev',
      realm: 'dev',
      origin: `http://${parsed.host}/`,
    };
  }
  return null;
}

/** True for a key in the development realm (§3.6). */
function isDevKey(key) {
  return typeof key === 'string' && key.startsWith('dev:');
}

/** The realm a key belongs to. */
function realmOfKey(key) {
  return isDevKey(key) ? 'dev' : 'web';
}

module.exports = { describeDappOrigin, isDevKey, realmOfKey, DAPP_SCHEMES };
