/**
 * The Swarm tile's Feed identity (providers/swarm.md §9.2): a stored identity
 * is a mode and a key index, so its address comes from a feed it owns, or
 * from the vault.
 */

const KEY = 'dev:notes:8080';
const OWNER = '0x5c1f0a9e37d2b648f1c05a9e7d3b62841f0ca953';

let mockState;
let mockFeeds;
let mockWithOwners;

jest.mock('../swarm/swarm-permissions', () => ({
  getPermission: () => ({ autoApprove: { feeds: true } }),
}));
jest.mock('../swarm/feed-store', () => ({
  getOriginIdentityState: () => mockState,
  getAllFeeds: () => mockFeeds,
  getOriginIdentityStateWithOwners: (...args) => mockWithOwners(...args),
}));
jest.mock('../swarm/publish-history', () => ({ getEntries: () => [] }));

const shipped = require('./shipped-providers');

const identity = {
  id: 'app-scoped:3',
  mode: 'app-scoped',
  publisherKeyIndex: 3,
  label: 'App-scoped identity 4',
};

beforeEach(() => {
  mockState = { activeIdentityId: identity.id, identities: [identity] };
  mockFeeds = {};
  mockWithOwners = jest.fn(async () => ({
    activeIdentityId: identity.id,
    identities: [
      { ...identity, owner: OWNER },
      { id: 'bee-wallet', mode: 'bee-wallet', owner: '0xbee' },
    ],
  }));
});

describe('swarmDetails: the feed identity', () => {
  test('its address is the owner of a feed it wrote', () => {
    mockFeeds = {
      notebook: { topic: 't', owner: OWNER, identityId: identity.id, manifestReference: 'r' },
    };
    expect(shipped.swarmDetails(KEY).identity).toEqual({
      id: identity.id,
      mode: 'app-scoped',
      label: 'App-scoped identity 4',
      address: OWNER,
    });
  });

  test('a feed of another identity does not give it', () => {
    mockFeeds = { old: { topic: 't', owner: '0xother', identityId: 'bee-wallet' } };
    expect(shipped.swarmDetails(KEY).identity.address).toBeNull();
  });

  test('no identity, no line', () => {
    mockState = null;
    expect(shipped.swarmDetails(KEY).identity).toBeNull();
  });
});

describe('swarmIdentityAddress', () => {
  test('is the active identity’s address, derived by the feed store', async () => {
    await expect(shipped.swarmIdentityAddress(KEY)).resolves.toBe(OWNER);
    expect(mockWithOwners).toHaveBeenCalledWith(KEY);
  });

  test('is null while the vault is locked', async () => {
    mockWithOwners = jest.fn(async () => {
      throw new Error('Vault must be unlocked to inspect publisher identities');
    });
    await expect(shipped.swarmIdentityAddress(KEY)).resolves.toBeNull();
  });
});

describe('a revoke and the Radicle seed records (providers/radicle.md §8)', () => {
  const rp = require('../radicle/radicle-permissions');
  const DAPP = 'seeder.eth';

  test('the records are kept when the last Radicle row goes, and the details page still has them', () => {
    shipped.projectGrants(DAPP, [
      { id: 'radicle:node', alwaysAllow: true },
      { id: 'radicle:signing', alwaysAllow: false },
    ]);
    rp.recordSeed(DAPP, 'rad:zSEED');
    shipped.revokeProjected(DAPP, ['radicle:signing'], { remainingIds: ['radicle:node'] });
    expect(shipped.radicleDetails(DAPP)).toMatchObject({
      connected: true,
      signing: false,
      seeds: ['rad:zSEED'],
    });

    shipped.revokeProjected(DAPP, ['radicle:node'], { remainingIds: [] });
    expect(shipped.radicleDetails(DAPP)).toEqual({
      connected: false,
      signing: false,
      autoApprove: null,
      seeds: ['rad:zSEED'],
    });
    expect(rp.seedOwner('rad:zSEED')).toBe(DAPP);

    // The row granted again: the same records, Auto-approve off until it is set.
    shipped.projectGrants(DAPP, [{ id: 'radicle:node', alwaysAllow: false }]);
    expect(shipped.radicleDetails(DAPP)).toMatchObject({
      connected: true,
      autoApprove: { node: false, signing: false },
      seeds: ['rad:zSEED'],
    });
    rp.removeSeedRecord('rad:zSEED');
  });
});
