
describe('seed records (providers/radicle.md §8)', () => {
  const {
    grantPermission: grant,
    recordSeed,
    removeSeedRecord,
    seedOwner,
    listSeeds,
  } = require('./radicle-permissions');

  test('a dapp owns the repos it seeded; a repo with no record is user-seeded', () => {
    grant('name.eth');
    expect(seedOwner('rad:zAAA')).toBeNull();
    expect(recordSeed('name.eth', 'rad:zAAA')).toBe(true);
    expect(recordSeed('name.eth', 'rad:zAAA')).toBe(true);
    expect(listSeeds('name.eth')).toEqual(['rad:zAAA']);
    expect(seedOwner('rad:zAAA')).toBe('name.eth');
    expect(recordSeed('unknown.eth', 'rad:zBBB')).toBe(false);
  });

  test('where two dapps have a record of one repo, each is told it is its own', () => {
    grant('name.eth');
    grant('other.eth');
    recordSeed('name.eth', 'rad:zCCC');
    recordSeed('other.eth', 'rad:zCCC');
    expect(seedOwner('rad:zCCC', 'name.eth')).toBe('name.eth');
    expect(seedOwner('rad:zCCC', 'other.eth')).toBe('other.eth');
    // One with no record of it is told whose it is, never that it is its own.
    grant('third.eth');
    expect(seedOwner('rad:zCCC', 'third.eth')).not.toBe('third.eth');
    expect(seedOwner('rad:zCCC', 'third.eth')).not.toBeNull();
    removeSeedRecord('rad:zCCC');
  });

  test('an unseed by anyone drops the record', () => {
    grant('name.eth');
    recordSeed('name.eth', 'rad:zAAA');
    expect(removeSeedRecord('rad:zAAA')).toBe(true);
    expect(removeSeedRecord('rad:zAAA')).toBe(false);
    expect(seedOwner('rad:zAAA')).toBeNull();
    expect(listSeeds('name.eth')).toEqual([]);
  });

  test('a revoke keeps the records and ends the connection; a new connection has them still', () => {
    const rp = require('./radicle-permissions');
    grant('kept.eth');
    rp.grantSigning('kept.eth');
    rp.setAutoApprove('kept.eth', 'node', true);
    recordSeed('kept.eth', 'rad:zKEPT');
    expect(rp.revokePermission('kept.eth')).toBe(true);
    // No connection: nothing a connection gives is answered or can be set.
    expect(rp.getPermission('kept.eth')).toBeNull();
    expect(rp.hasSigningGrant('kept.eth')).toBe(false);
    expect(rp.getAutoApprove('kept.eth', 'node')).toBe(false);
    expect(rp.grantSigning('kept.eth')).toBe(false);
    expect(rp.setAutoApprove('kept.eth', 'node', true)).toBe(false);
    expect(rp.updateLastUsed('kept.eth')).toBe(false);
    expect(rp.revokePermission('kept.eth')).toBe(false);
    expect(rp.getAllPermissions().map((p) => p.origin)).not.toContain('kept.eth');
    // A seed while not connected is no one's.
    expect(recordSeed('kept.eth', 'rad:zLATER')).toBe(false);
    // The records are there, and its own.
    expect(listSeeds('kept.eth')).toEqual(['rad:zKEPT']);
    expect(seedOwner('rad:zKEPT')).toBe('kept.eth');
    // Connected again: the records with it, nothing else of the old connection.
    grant('kept.eth');
    expect(listSeeds('kept.eth')).toEqual(['rad:zKEPT']);
    expect(rp.hasSigningGrant('kept.eth')).toBe(false);
    expect(rp.getAutoApprove('kept.eth', 'node')).toBe(false);
    removeSeedRecord('rad:zKEPT');
  });

  test('records kept after a revoke go with the unseed, and the entry with the last of them', () => {
    const rp = require('./radicle-permissions');
    grant('gone.eth');
    recordSeed('gone.eth', 'rad:zONE');
    recordSeed('gone.eth', 'rad:zTWO');
    rp.revokePermission('gone.eth');
    expect(removeSeedRecord('rad:zONE')).toBe(true);
    expect(listSeeds('gone.eth')).toEqual(['rad:zTWO']);
    expect(removeSeedRecord('rad:zTWO')).toBe(true);
    expect(listSeeds('gone.eth')).toEqual([]);
    expect(seedOwner('rad:zTWO')).toBeNull();
    // Nothing is left under the key: a later connection starts clean.
    grant('gone.eth');
    expect(rp.getPermission('gone.eth').seeds).toBeUndefined();
  });

  test('a connection with no records is deleted whole by a revoke', () => {
    const rp = require('./radicle-permissions');
    grant('plain.example');
    expect(rp.revokePermission('plain.example')).toBe(true);
    expect(rp.getPermission('plain.example')).toBeNull();
    expect(listSeeds('plain.example')).toEqual([]);
  });
});
