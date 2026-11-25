/**
 * The capability registry (SPEC.md §12.5): every grantable capability with
 * its tier, consent string and provider. `registry.json` is a copy of the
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

module.exports = {
  registry,
  providers,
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
