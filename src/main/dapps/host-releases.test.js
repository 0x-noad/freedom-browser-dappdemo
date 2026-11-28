const { HOST_RELEASES, releaseForSpec, requiresFreedomLine } = require('./host-releases');
const { resolveState } = require('./dapp-state');

describe('the release a manifest needs (SPEC.md §4.2)', () => {
  const TABLE = [
    { release: '0.8.8', specVersion: '1' },
    { release: '0.10.0', specVersion: '2' },
    { release: '0.9.2', specVersion: '2' },
    { release: '1.0.0', specVersion: '4' },
  ];

  test('the earliest release that implements the specification asked for, or a later one', () => {
    expect(releaseForSpec('1', TABLE)).toBe('0.8.8');
    // 0.9.2 comes before 0.10.0: releases compare by their numbers, not as text.
    expect(releaseForSpec('2', TABLE)).toBe('0.9.2');
    // No release stops at 3: the first that has it is the one with 4.
    expect(releaseForSpec('3', TABLE)).toBe('1.0.0');
    expect(releaseForSpec('5', TABLE)).toBeNull();
    expect(releaseForSpec('two', TABLE)).toBeNull();
    expect(releaseForSpec(undefined, TABLE)).toBeNull();
  });

  test('the marker names the release when the host knows it', () => {
    expect(requiresFreedomLine('2', TABLE)).toBe('Requires Freedom Browser v0.9.2^');
    expect(requiresFreedomLine('1', TABLE)).toBe('Requires Freedom Browser v0.8.8^');
  });

  test('and falls back to the specification number when it cannot', () => {
    expect(requiresFreedomLine('5', TABLE)).toBe('Requires Freedom BrowserSpec v5.');
    expect(requiresFreedomLine('2', [])).toBe('Requires Freedom BrowserSpec v2.');
    expect(requiresFreedomLine(null, TABLE)).toBe('Requires a newer Freedom.');
  });

  test("this build's own table: every row a release and a specVersion; nothing above what it implements", () => {
    const { SPEC_VERSION } = require('./capability-registry');
    expect(HOST_RELEASES.length).toBeGreaterThan(0);
    for (const row of HOST_RELEASES) {
      expect(row.release).toMatch(/^\d+\.\d+\.\d+$/);
      expect(row.specVersion).toMatch(/^\d+$/);
      expect(Number(row.specVersion)).toBeLessThanOrEqual(Number(SPEC_VERSION));
    }
    expect(releaseForSpec(SPEC_VERSION)).not.toBeNull();
    expect(requiresFreedomLine(String(Number(SPEC_VERSION) + 1))).toBe(
      `Requires Freedom BrowserSpec v${Number(SPEC_VERSION) + 1}.`
    );
  });

  test('the Update Freedom state says the same thing as the sheet', () => {
    const facts = { dapp: true, added: true, identityExists: true, needsNewerHost: true };
    expect(resolveState({ ...facts, minSpecVersion: '7' }).helper).toBe(requiresFreedomLine('7'));
    expect(resolveState({ ...facts, minSpecVersion: null }).helper).toBe(
      'Requires a newer Freedom.'
    );
  });
});
