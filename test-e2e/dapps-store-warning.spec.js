// The §8.1 "not protected by the OS keychain" warning no longer exists: since
// the specification's 2026-11-20 revision the dapp data keys derive from the
// identity vault and no credential store is involved (SPEC.md §8.1). The
// vault's own surfaces are covered by dapps-identity.spec.js. Kept skipped
// until the file is removed.

const { test } = require('./fixtures');

test.describe.skip('credential store warnings (removed by the 2026-11-20 revision)', () => {
  test('placeholder', () => {});
});
