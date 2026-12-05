/**
 * Validator for `freedom-manifest/2` (SPEC.md §4), written by hand against
 * `schemas/freedom-manifest-2.schema.json` so the main process needs no
 * schema library. The published schema is the contract; this file mirrors
 * it rule for rule, and `manifest-validator.test.js` runs the same
 * accept/reject fixtures the schema checker uses.
 *
 * `validateManifest(value, { scheme })` returns
 *   { ok: true, manifest, capabilityIds, unknownProviders }
 * or
 *   { ok: false, errors: [string] }.
 *
 * `scheme` is the dapp's origin scheme (`bzz`, `ipfs`, `ipns`, `web3`, or
 * `dev`); the icon form depends on it (§4.4).
 */

const LIMITS = Object.freeze({
  servedBytes: 8 * 1024,
  inlineBytes: 32 * 1024,
  name: 32,
  version: 32,
  description: 160,
  why: 140,
  capabilities: 64,
  authorName: 64,
  releaseNote: 500,
  url: 256,
});

const KNOWN_PROVIDERS = Object.freeze({
  // No capability carries a scope in this revision (SPEC.md §6.3).
  safe: { store: { scope: false } },
  files: {
    own: { scope: false },
    read: { scope: false },
  },
  swarm: {
    publish: { scope: false },
    feeds: { scope: false },
    signing: { scope: false },
    messaging: { scope: false },
  },
  radicle: {
    node: { scope: false },
    signing: { scope: false },
  },
});

const TOP_FIELDS = new Set([
  'schema',
  'name',
  'description',
  'icon',
  'version',
  'capabilities',
  'releaseNote',
  'homepage',
  'source',
  'author',
  'minSpecVersion',
  'publicKey',
  'signature',
  'rotation',
  '$schema',
]);

const URL_RE = /^[a-z][a-z0-9+.-]*:\/\/[^\s]+$/;
const RID_RE = /^rad:(\/\/)?z[1-9A-HJ-NP-Za-km-z]{20,60}(\/.*)?$/;
const PROVIDER_ID_RE = /^[a-z][a-z0-9-]{0,31}$/;
const CAP_NAME_RE = /^[a-z][a-z0-9-]{0,31}$/;
const MIME_PATTERN_RE = /^[a-z0-9!#$&^_.+-]+\/([a-z0-9!#$&^_.+-]+|\*)$/;
const PUBLIC_KEY_RE = /^z[1-9A-HJ-NP-Za-km-z]{40,60}$/;
const SIGNATURE_RE = /^z[1-9A-HJ-NP-Za-km-z]{80,100}$/;
const MIN_SPEC_RE = /^[1-9][0-9]*$/;
const DATA_ICON_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
// A same-origin relative path: no scheme, no leading `/`, no `..` segment,
// no control characters (schema `$defs.relativePath`).
const RELATIVE_PATH_RE =
  // eslint-disable-next-line no-control-regex -- the schema refuses control characters
  /^(?![a-zA-Z][a-zA-Z0-9+.-]*:)(\.\/)?(?!\/)(?!.*(^|\/)\.\.(\/|$))[^\u0000-\u001f]+$/;

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/**
 * A string's length as its limit counts it (§4.5): in Unicode code points, as
 * the schema's `maxLength` does, and never in UTF-16 code units. A name of 32
 * emoji is within its limit.
 */
function chars(v) {
  let n = 0;
  for (const _ of v) n++;
  return n;
}

function str(errors, obj, key, max, required, where = key) {
  const v = obj[key];
  if (v === undefined) {
    if (required) errors.push(`${where}: required`);
    return;
  }
  if (typeof v !== 'string') errors.push(`${where}: must be a string`);
  else if (v.length < 1) errors.push(`${where}: must not be empty`);
  else if (chars(v) > max) errors.push(`${where}: longer than ${max} characters`);
}

function validateScope(errors, where, scope, kind) {
  if (kind === false) {
    if (scope !== undefined) errors.push(`${where}: this capability takes no scope`);
    return;
  }
  if (scope === undefined) return;
  if (!isPlainObject(scope)) {
    errors.push(`${where}.scope: must be an object`);
    return;
  }
  for (const k of Object.keys(scope)) {
    if (k !== 'types' && k !== 'authors') errors.push(`${where}.scope.${k}: unknown field`);
  }
  for (const k of ['types', 'authors']) {
    const list = scope[k];
    if (list === undefined) continue;
    if (!Array.isArray(list)) {
      errors.push(`${where}.scope.${k}: must be an array`);
      continue;
    }
    if (list.length > 32) errors.push(`${where}.scope.${k}: more than 32 items`);
    if (new Set(list).size !== list.length) errors.push(`${where}.scope.${k}: duplicate items`);
    for (const item of list) {
      if (typeof item !== 'string') errors.push(`${where}.scope.${k}: items must be strings`);
      else if (k === 'types' && !MIME_PATTERN_RE.test(item))
        errors.push(`${where}.scope.types: "${item}" is not a MIME pattern`);
      else if (k === 'authors' && (item.length < 1 || chars(item) > 256))
        errors.push(`${where}.scope.authors: item length out of range`);
    }
  }
}

function validateCapabilities(errors, caps) {
  const ids = [];
  const unknownProviders = [];
  if (!isPlainObject(caps)) {
    errors.push('capabilities: must be an object');
    return { ids, unknownProviders };
  }
  for (const provider of Object.keys(caps)) {
    if (!PROVIDER_ID_RE.test(provider)) {
      errors.push(`capabilities.${provider}: not a provider id`);
      continue;
    }
    if (provider === 'dapp') {
      errors.push('capabilities.dapp: the core prefix is not a provider');
      continue;
    }
    const block = caps[provider];
    if (!isPlainObject(block)) {
      errors.push(`capabilities.${provider}: must be an object`);
      continue;
    }
    const known = KNOWN_PROVIDERS[provider];
    if (!known) unknownProviders.push(provider);
    // Each known provider's schema requires at least one row; an unknown
    // provider's block is an object of rows that each carry `why`, and may
    // carry fields a future revision defines (the published schema's shape).
    if (known && Object.keys(block).length === 0) {
      errors.push(`capabilities.${provider}: must name at least one capability`);
    }
    for (const name of Object.keys(block)) {
      const where = `capabilities.${provider}.${name}`;
      if (known && !CAP_NAME_RE.test(name)) {
        errors.push(`${where}: not a capability name`);
        continue;
      }
      if (known && !known[name]) {
        errors.push(`${where}: unknown capability`);
        continue;
      }
      const row = block[name];
      if (!isPlainObject(row)) {
        errors.push(`${where}: must be an object`);
        continue;
      }
      if (known) {
        for (const k of Object.keys(row)) {
          if (k !== 'why' && k !== 'scope') errors.push(`${where}.${k}: unknown field`);
        }
      }
      str(errors, row, 'why', LIMITS.why, true, `${where}.why`);
      if (known) validateScope(errors, where, row.scope, known[name].scope);
      ids.push(`${provider}:${name}`);
    }
  }
  if (ids.length > LIMITS.capabilities)
    errors.push(`capabilities: more than ${LIMITS.capabilities}`);
  return { ids, unknownProviders };
}

/**
 * @param {unknown} value parsed JSON
 * @param {{ scheme?: string }} [opts]
 */
function validateManifest(value, opts = {}) {
  const errors = [];
  if (!isPlainObject(value)) return { ok: false, errors: ['manifest: must be a JSON object'] };

  for (const k of Object.keys(value)) {
    if (!TOP_FIELDS.has(k)) errors.push(`${k}: unknown field`);
  }
  // §4.2: `$schema` is the editor's hint, ignored by the host, allowed in the
  // served file only; inline on web3:// it is a manifest error.
  if (value.$schema !== undefined) {
    if (typeof value.$schema !== 'string') errors.push('$schema: must be a string');
    else if (opts.form === 'inline' || opts.scheme === 'web3')
      errors.push('$schema: not allowed in an inline manifest');
  }
  if (value.schema !== 'freedom-manifest/2') errors.push('schema: must be "freedom-manifest/2"');
  str(errors, value, 'name', LIMITS.name, true);
  str(errors, value, 'description', LIMITS.description, true);
  str(errors, value, 'version', LIMITS.version, true);
  str(errors, value, 'icon', 22000, true);

  if (typeof value.icon === 'string' && value.icon.length) {
    const isData = DATA_ICON_RE.test(value.icon);
    const isPath = !isData && RELATIVE_PATH_RE.test(value.icon) && chars(value.icon) <= 256;
    if (!isData && !isPath) errors.push('icon: must be a relative path or an image data: URI');
    else if (opts.scheme === 'web3' && !isData) errors.push('icon: must be a data: URI on web3://');
    else if (opts.scheme && opts.scheme !== 'web3' && isData)
      errors.push('icon: must be a relative path on this scheme');
  }

  if (value.capabilities === undefined) errors.push('capabilities: required');
  const { ids, unknownProviders } = validateCapabilities(errors, value.capabilities || {});

  // §4.2, §5.3: the author's note on this build, `{ text, url? }` and no other key.
  if (value.releaseNote !== undefined) {
    const note = value.releaseNote;
    if (!isPlainObject(note)) errors.push('releaseNote: must be an object');
    else {
      for (const k of Object.keys(note)) {
        if (k !== 'text' && k !== 'url') errors.push(`releaseNote.${k}: unknown field`);
      }
      str(errors, note, 'text', LIMITS.releaseNote, true, 'releaseNote.text');
      // A note of nothing but white space says nothing (schema `pattern: \S`).
      if (typeof note.text === 'string' && note.text.length && !/\S/.test(note.text))
        errors.push('releaseNote.text: must not be blank');
      if (note.url !== undefined) {
        str(errors, note, 'url', LIMITS.url, false, 'releaseNote.url');
        if (typeof note.url === 'string' && !URL_RE.test(note.url))
          errors.push('releaseNote.url: must be a URL');
      }
    }
  }

  if (value.homepage !== undefined) {
    str(errors, value, 'homepage', LIMITS.url);
    if (typeof value.homepage === 'string' && !URL_RE.test(value.homepage))
      errors.push('homepage: must be a URL');
  }
  if (value.source !== undefined) {
    str(errors, value, 'source', LIMITS.url);
    if (
      typeof value.source === 'string' &&
      !RID_RE.test(value.source) &&
      !URL_RE.test(value.source)
    )
      errors.push('source: must be a Radicle RID or a URL');
  }
  if (value.author !== undefined) {
    if (!isPlainObject(value.author)) errors.push('author: must be an object');
    else {
      for (const k of Object.keys(value.author)) {
        if (k !== 'name' && k !== 'url') errors.push(`author.${k}: unknown field`);
      }
      str(errors, value.author, 'name', LIMITS.authorName, true);
      if (value.author.url !== undefined) {
        str(errors, value.author, 'url', LIMITS.url);
        if (typeof value.author.url === 'string' && !URL_RE.test(value.author.url))
          errors.push('author.url: must be a URL');
      }
    }
  }
  if (value.minSpecVersion !== undefined) {
    if (typeof value.minSpecVersion !== 'string' || !MIN_SPEC_RE.test(value.minSpecVersion))
      errors.push('minSpecVersion: must be a positive integer string');
  }
  if (value.publicKey !== undefined || value.signature !== undefined) {
    if (value.publicKey === undefined) errors.push('publicKey: required with signature');
    if (value.signature === undefined) errors.push('signature: required with publicKey');
    if (value.publicKey !== undefined && !PUBLIC_KEY_RE.test(String(value.publicKey)))
      errors.push('publicKey: must be multibase base58btc');
    if (value.signature !== undefined && !SIGNATURE_RE.test(String(value.signature)))
      errors.push('signature: must be multibase base58btc');
  }
  if (value.rotation !== undefined) {
    // §4.6: the previous key's endorsement of `publicKey`; needs `publicKey`.
    if (value.publicKey === undefined) errors.push('rotation: needs publicKey');
    if (!isPlainObject(value.rotation)) errors.push('rotation: must be an object');
    else {
      for (const k of Object.keys(value.rotation)) {
        if (k !== 'from' && k !== 'signature') errors.push(`rotation.${k}: unknown field`);
      }
      if (!PUBLIC_KEY_RE.test(String(value.rotation.from)))
        errors.push('rotation.from: must be multibase base58btc');
      if (!SIGNATURE_RE.test(String(value.rotation.signature)))
        errors.push('rotation.signature: must be multibase base58btc');
    }
  }

  if (errors.length) return { ok: false, errors };
  return { ok: true, manifest: value, capabilityIds: ids, unknownProviders };
}

/**
 * Parses manifest bytes with the size cap for the form (§4.5) and validates.
 * `form` is `served` or `inline`.
 */
function parseManifest(bytes, { scheme, form = 'served' } = {}) {
  const cap = form === 'inline' ? LIMITS.inlineBytes : LIMITS.servedBytes;
  if (!bytes || bytes.length > cap) {
    return { ok: false, errors: [`manifest: larger than ${cap} bytes`] };
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(bytes).toString('utf8'));
  } catch {
    return { ok: false, errors: ['manifest: not JSON'] };
  }
  return validateManifest(parsed, { scheme, form });
}

/**
 * Picks the inline manifest out of raw HTML (web3:// only, §4.1): the first
 * `<script type="application/freedom-manifest+json">` element's text.
 */
function extractInlineManifest(html) {
  if (typeof html !== 'string') return null;
  const re =
    /<script\b[^>]*\btype\s*=\s*["']application\/freedom-manifest\+json["'][^>]*>([\s\S]*?)<\/script\s*>/i;
  const m = re.exec(html);
  return m ? m[1].trim() : null;
}

module.exports = {
  LIMITS,
  KNOWN_PROVIDERS,
  validateManifest,
  validateScope,
  parseManifest,
  extractInlineManifest,
};
