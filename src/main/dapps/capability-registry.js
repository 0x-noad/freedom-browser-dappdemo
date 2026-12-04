/**
 * The capability registry (SPEC.md §12.5): every grantable capability with
 * its tier, consent string and provider, and the words of every prompt a
 * call can raise (SPEC.md §10.10). `registry.json` is a copy of the
 * specification's `registry.json`; this module indexes it.
 */

const registry = require('./registry.json');

const byId = new Map(registry.capabilities.map((c) => [c.id, c]));
const providers = registry.providers;

function getCapability(id) {
  return byId.get(id) || null;
}

function providerOf(id) {
  return typeof id === 'string' && id.includes(':') ? id.split(':')[0] : null;
}

function isKnownCapability(id) {
  return byId.has(id);
}

function isKnownProvider(id) {
  return Object.prototype.hasOwnProperty.call(providers, id);
}

function tierOf(id) {
  const c = byId.get(id);
  return c ? c.tier : null;
}

function alwaysAllowEligible(id) {
  const c = byId.get(id);
  return Boolean(c && c.tier === 'per-call' && c.alwaysAllow === 'eligible');
}

/** Methods answered by a provider, from the registry rows. */
function providerMethods(providerId) {
  const out = new Set();
  for (const c of registry.capabilities) {
    if (c.provider === providerId) for (const m of c.methods) out.add(m);
  }
  // Public-tier methods no capability lists (SPEC.md §12.6).
  for (const m of providers[providerId]?.publicMethods || []) out.add(m);
  return [...out];
}

/**
 * A string as it is drawn: the registry writes a plain apostrophe, which this
 * host draws typographically. Applies to every string of an object or list.
 */
function drawn(value) {
  if (typeof value === 'string') return value.replaceAll("'", '’');
  if (Array.isArray(value)) return value.map(drawn);
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, drawn(v)]));
  return value;
}

/** A capability's (i) line on the consent sheet and the details page, or null. */
function infoOf(id) {
  return drawn(byId.get(id)?.info) || null;
}

/** The (i) line of a capability's Auto-approve control, or null where it has none. */
function autoApproveInfoOf(id) {
  return drawn(byId.get(id)?.autoApproveInfo) || null;
}

// The words every prompt shares, the per-dapp Freedom Agent settings and the
// prompts themselves, as drawn. A prompt's `methods`, `capability` and `when`
// are identifiers and stay as written.
const promptStrings = drawn(registry.promptStrings);
const custodySettings = drawn(registry.custodySettings);
const prompts = registry.prompts.map(({ methods, capability, when, ...words }) => ({
  ...drawn(words),
  methods,
  capability,
  ...(when ? { when } : {}),
}));

/**
 * The words of the prompt a call raises: its registry entry of that `kind`
 * (`per-call`, `custody` or `storage`). Where a method has more than one
 * entry of a kind (a publish with and without a name), the entry is the
 * shortest one whose rows hold every fact the call has (`rows`, by label). A
 * method with no entry of its own takes the entry of its `capability` that
 * names no method, where there is one (a Radicle signed write). Null when
 * there is none.
 */
function promptWords(kind, method, { capability = null, rows = [] } = {}) {
  const own = prompts.filter((p) => p.kind === kind && p.methods.includes(method));
  if (own.length > 1) {
    const fits = own
      .filter((p) => rows.every((label) => p.rows.includes(label)))
      .sort((a, b) => a.rows.length - b.rows.length);
    return fits[0] || own[0];
  }
  return (
    own[0] ||
    prompts.find((p) => p.kind === kind && p.capability === capability && !p.methods.length) ||
    null
  );
}

module.exports = {
  registry,
  providers,
  infoOf,
  autoApproveInfoOf,
  promptStrings,
  custodySettings,
  prompts,
  promptWords,
  getCapability,
  providerOf,
  isKnownCapability,
  isKnownProvider,
  tierOf,
  alwaysAllowEligible,
  providerMethods,
  CORE_METHODS: registry.coreMethods.public,
  SPEC_VERSION: registry.specVersion,
};
