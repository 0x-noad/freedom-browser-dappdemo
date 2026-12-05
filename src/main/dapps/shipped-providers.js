/**
 * Integration points with the shipped providers (providers/swarm.md §10,
 * providers/radicle.md §10, SPEC.md §6.14): the unified sheet writes Swarm
 * and Radicle rows into those providers' own stores exactly as their shipped
 * sheets would, revocation removes them, and the core's pause and
 * update-pending rules are checked before a shipped call runs.
 *
 * Every store is required lazily so this module loads in tests without the
 * whole Swarm tree.
 */

const { isKnownCapability } = require('./capability-registry');

function swarmPermissions() {
  return require('../swarm/swarm-permissions');
}
function feedStore() {
  return require('../swarm/feed-store');
}
function radiclePermissions() {
  return require('../radicle/radicle-permissions');
}
function walletPermissions() {
  return require('../wallet/dapp-permissions');
}

function safe(fn, fallback) {
  try {
    return fn();
  } catch (err) {
    console.warn('[dapps] shipped-provider store call failed:', err?.message || err);
    return fallback;
  }
}

/**
 * Writes the ticked rows of one provider into its store.
 * `rows` is [{ id, alwaysAllow }] for that provider only.
 */
function projectGrants(key, rows) {
  const swarmRows = rows.filter((r) => r.id.startsWith('swarm:'));
  const radicleRows = rows.filter((r) => r.id.startsWith('radicle:'));
  if (swarmRows.length) {
    safe(() => {
      const sp = swarmPermissions();
      // A connection the key already has is kept: granting it again would
      // reset what its other rows set on it (their auto-approve flags).
      if (!sp.getPermission(key)) sp.grantPermission(key);
      for (const r of swarmRows) {
        const tier = r.id.slice('swarm:'.length);
        if (tier === 'feeds' || tier === 'signing') {
          const fs = feedStore();
          if (!fs.hasIdentityMode(key)) fs.createAppScopedIdentity(key, { source: 'dapp-sheet' });
          fs.grantFeedAccess(key, { source: 'dapp-sheet' });
        }
        if (tier === 'messaging') sp.grantMessaging(key, { source: 'dapp-sheet' });
        sp.setAutoApprove(key, tier, Boolean(r.alwaysAllow), { source: 'dapp-sheet' });
      }
    });
  }
  if (radicleRows.length) {
    safe(() => {
      const rp = radiclePermissions();
      // As for Swarm: an existing connection keeps its signing grant, its
      // auto-approve flags and its seed records.
      if (!rp.getPermission(key)) rp.grantPermission(key);
      for (const r of radicleRows) {
        const tier = r.id.slice('radicle:'.length);
        if (tier === 'signing') rp.grantSigning(key);
        rp.setAutoApprove(key, tier, Boolean(r.alwaysAllow));
      }
    });
  }
}

/** Removes the shipped grants for the given capability ids (revoke or remove). */
function revokeProjected(key, ids, { remainingIds = [] } = {}) {
  const swarmIds = ids.filter((id) => id.startsWith('swarm:'));
  const radicleIds = ids.filter((id) => id.startsWith('radicle:'));
  const remainingSwarm = remainingIds.filter((id) => id.startsWith('swarm:'));
  const remainingRadicle = remainingIds.filter((id) => id.startsWith('radicle:'));
  if (swarmIds.length) {
    safe(() => {
      const sp = swarmPermissions();
      for (const id of swarmIds) {
        const tier = id.slice('swarm:'.length);
        sp.setAutoApprove(key, tier, false, { source: 'dapp-sheet' });
        if (tier === 'messaging') sp.revokeMessaging(key, { source: 'dapp-sheet' });
        if (
          (tier === 'feeds' || tier === 'signing') &&
          !remainingSwarm.includes('swarm:feeds') &&
          !remainingSwarm.includes('swarm:signing')
        ) {
          feedStore().revokeFeedAccess(key, { source: 'dapp-sheet' });
        }
      }
      if (remainingSwarm.length === 0) sp.revokePermission(key, { source: 'dapp-sheet' });
    });
  }
  if (radicleIds.length) {
    safe(() => {
      const rp = radiclePermissions();
      for (const id of radicleIds) {
        const tier = id.slice('radicle:'.length);
        rp.setAutoApprove(key, tier, false);
        // The signing grant goes with its row (providers/radicle.md §8).
        if (tier === 'signing' && typeof rp.revokeSigning === 'function') rp.revokeSigning(key);
      }
      if (remainingRadicle.length === 0) rp.revokePermission(key);
    });
  }
}

/** Mirrors an always-allow change into the shipped auto-approve flag. */
function projectAlwaysAllow(key, id, on) {
  if (id.startsWith('swarm:')) {
    safe(() =>
      swarmPermissions().setAutoApprove(key, id.slice(6), Boolean(on), { source: 'dapp-sheet' })
    );
  } else if (id.startsWith('radicle:')) {
    safe(() => radiclePermissions().setAutoApprove(key, id.slice(8), Boolean(on)));
  }
}

/** The wallet connection for a key (§6.14), read-only. */
function walletConnection(key) {
  return safe(() => {
    const p = walletPermissions().getPermission(key);
    if (!p) return null;
    return { walletIndex: p.walletIndex, chainId: p.chainId, connectedAt: p.connectedAt };
  }, null);
}

/**
 * The connection as the details page's Wallet tile shows it: the account's
 * address and the chain's name and logo, read from the wallet's own records.
 * Either is null where the wallet cannot say.
 */
async function walletAccount(key) {
  const connection = walletConnection(key);
  if (!connection) return null;
  let address = null;
  try {
    const wallets = await require('../identity-manager').getDerivedWallets();
    address = wallets.find((w) => w.index === connection.walletIndex)?.address || null;
  } catch (err) {
    console.warn('[dapps] wallet account lookup failed:', err?.message || err);
  }
  const chain = safe(() => require('../wallet/chains').getChain(connection.chainId), null);
  return {
    ...connection,
    address,
    chainName: chain?.name || null,
    chainLogo: chain?.logo || null,
  };
}

function disconnectWallet(key) {
  safe(() => walletPermissions().revokePermission(key));
}

/** Swarm records for the details page (§9.2 of providers/swarm.md). */
function swarmDetails(key) {
  return safe(
    () => {
      const sp = swarmPermissions();
      const fs = feedStore();
      const permission = sp.getPermission(key);
      // Feeds are keyed by name in the origin entry; the active publisher
      // identity is the entry's activeIdentityId among its identities.
      const state = fs.getOriginIdentityState(key);
      const active = state
        ? (state.identities || []).find((i) => i.id === state.activeIdentityId) || null
        : null;
      const feeds = Object.entries(fs.getAllFeeds(key));
      // A stored identity is its mode and key index, not its address: that is
      // derived from the vault. A feed keeps its owner's address, so a feed
      // of the active identity gives it while the vault is locked.
      const ownedFeed = active
        ? feeds.find(([, f]) => f.identityId === active.id && f.owner)
        : null;
      let history;
      try {
        const ph = require('../swarm/publish-history');
        history = ph.getEntries().filter((e) => e.origin === key);
      } catch {
        history = [];
      }
      return {
        connected: Boolean(permission),
        autoApprove: permission?.autoApprove || null,
        identity: active
          ? {
              id: active.id,
              mode: active.mode || state.identityMode || null,
              label: active.label || null,
              address: ownedFeed ? ownedFeed[1].owner : null,
            }
          : null,
        feeds: feeds.map(([name, f]) => ({
          name,
          topic: f.topic,
          owner: f.owner || null,
          lastIndex: f.lastIndex ?? null,
          // The feed store keeps the time of the last write as `lastUpdated`.
          updatedAt: f.updatedAt ?? f.lastUpdated ?? null,
          reference: f.manifestReference || f.reference || null,
        })),
        publishHistory: history.slice(0, 50),
        // The details page's Swarm tile: every finished publish, counted whole.
        publishCount: history.length,
        publishedBytes: history
          .filter((e) => !e.status || e.status === 'completed')
          .reduce((n, e) => n + (Number.isFinite(e.bytesSize) ? e.bytesSize : 0), 0),
      };
    },
    { connected: false, feeds: [], publishHistory: [] }
  );
}

/**
 * The address of the dapp's active feed identity, derived from the vault: for
 * an identity with no feed yet. Null while the vault is locked.
 */
async function swarmIdentityAddress(key) {
  try {
    const state = await feedStore().getOriginIdentityStateWithOwners(key);
    const active = (state?.identities || []).find((i) => i.id === state.activeIdentityId);
    return active?.owner || null;
  } catch {
    // Locked: the feed store cannot derive it.
    return null;
  }
}

function radicleDetails(key) {
  return safe(
    () => {
      const rp = radiclePermissions();
      const permission = rp.getPermission(key);
      return {
        connected: Boolean(permission),
        signing: rp.hasSigningGrant(key),
        autoApprove: permission?.autoApprove || null,
        // Kept through a revoke: read as records, not from the connection.
        seeds: rp.listSeeds(key),
      };
    },
    { connected: false, signing: false, seeds: [] }
  );
}

/** Provider availability for `dapp_getProviders` (§7.4). */
function providerStatuses(settings) {
  const out = {};
  const walletOn = settings?.enableIdentityWallet !== false;
  out.swarm = walletOn ? { status: 'available' } : { status: 'unavailable', reason: 'disabled' };
  out.radicle = safe(
    () => {
      const { isDisabledForProfile } = require('../radicle-manager');
      return isDisabledForProfile()
        ? { status: 'unavailable', reason: 'profile-disabled' }
        : { status: 'available' };
    },
    { status: 'available' }
  );
  return out;
}

module.exports = {
  projectGrants,
  revokeProjected,
  projectAlwaysAllow,
  walletConnection,
  walletAccount,
  disconnectWallet,
  swarmDetails,
  swarmIdentityAddress,
  radicleDetails,
  providerStatuses,
  isKnownCapability,
};
