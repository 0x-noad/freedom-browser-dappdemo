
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
});
