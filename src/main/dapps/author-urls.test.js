const { opensAuthorUrl } = require('./author-urls');

describe('which of an author’s URLs the host opens (SPEC §4.2)', () => {
  test('https, the dapp schemes and rad', () => {
    for (const url of [
      'https://example.org/notes',
      'bzz://c0ffee/notes',
      'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi/',
      'ipns://example.eth/',
      'web3://0x5c1f0000000000000000000000000000000a953/',
      'rad://z3gqcJUoA1n9HaHKufZs5FCSGazv5',
      'rad:z3gqcJUoA1n9HaHKufZs5FCSGazv5',
    ])
      expect([url, opensAuthorUrl(url)]).toEqual([url, true]);
  });

  test('http for a development dapp only', () => {
    expect(opensAuthorUrl('http://localhost:8080/notes')).toBe(false);
    expect(opensAuthorUrl('http://localhost:8080/notes', { dev: true })).toBe(true);
    expect(opensAuthorUrl('http://example.org/')).toBe(false);
  });

  test('nothing else: the host’s own pages, a file, a script, another program', () => {
    for (const url of [
      'freedom://settings',
      'freedom://dapps/log',
      'file:///etc/passwd',
      'javascript://%0aalert(1)',
      'data://text/html,hi',
      'chrome://gpu',
      'about://blank',
      'mailto://someone',
      'vscode://open',
      'ftp://example.org/',
      'ws://example.org/',
      'HTTPS://example.org/',
      ' https://example.org/',
      'example.org',
      '',
      null,
      undefined,
      7,
    ]) {
      expect([url, opensAuthorUrl(url)]).toEqual([url, false]);
      expect([url, opensAuthorUrl(url, { dev: true })]).toEqual([url, false]);
    }
  });
});
