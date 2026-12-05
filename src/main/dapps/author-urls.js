/**
 * The author's URLs (SPEC.md §4.2, **Author URLs**): a manifest's `homepage`,
 * `author.url`, `releaseNote.url` and a `source` that is a URL. A manifest
 * may give one any scheme. The host opens one only when its scheme is
 * `https`, a dapp scheme (`bzz`, `ipfs`, `ipns`, `web3`), `rad`, or, for a
 * development dapp, `http`. Any other is shown as text and never opened, and
 * where a surface would draw a link in its place it draws none: an author's
 * address never leads to the host's own pages (`freedom://`), to a local
 * file, to a script or to another program on the user's machine.
 */

const OPENED = new Set(['https', 'bzz', 'ipfs', 'ipns', 'web3', 'rad']);

/** Whether the host opens this address of an author's, for a dapp of the development realm or not. */
function opensAuthorUrl(url, { dev = false } = {}) {
  if (typeof url !== 'string') return false;
  // A scheme is compared as written in lower case: the manifest's pattern
  // admits no other, and nothing here opens what the validator would refuse.
  const scheme = /^([a-z][a-z0-9+.-]*):/.exec(url)?.[1];
  if (!scheme) return false;
  return OPENED.has(scheme) || (dev && scheme === 'http');
}

module.exports = { opensAuthorUrl };
