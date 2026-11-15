const { describeDappOrigin, isDevKey, realmOfKey } = require('./dapp-key');

describe('describeDappOrigin', () => {
  test('dapp schemes key by name or raw reference', () => {
    expect(describeDappOrigin('bzz://name.eth/page?x=1#y')).toEqual({
      key: 'name.eth',
      scheme: 'bzz',
      realm: 'web',
      origin: 'bzz://name.eth/',
    });
    expect(describeDappOrigin('ipfs://site.wei/docs/').key).toBe('site.wei');
    expect(
      describeDappOrigin('ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi/a').key
    ).toBe('ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi');
    expect(describeDappOrigin(`bzz://${'a'.repeat(64)}/x`).key).toBe(`bzz://${'a'.repeat(64)}`);
    expect(describeDappOrigin('web3://0x' + '1'.repeat(40) + ':100/swap').key).toBe(
      'web3://0x' + '1'.repeat(40) + ':100'
    );
    expect(
      describeDappOrigin('ipns://k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8/')
        .scheme
    ).toBe('ipns');
  });

  test('http(s) is never a dapp outside the dev realm', () => {
    expect(describeDappOrigin('https://app.example.com/')).toBeNull();
    expect(describeDappOrigin('http://game.localhost:8080/')).toBeNull();
    expect(describeDappOrigin('https://game.localhost:8080/', { devRealm: true })).toBeNull();
    expect(describeDappOrigin('http://localhost:8080/', { devRealm: true })).toBeNull();
    expect(describeDappOrigin('http://127.0.0.1:8080/', { devRealm: true })).toBeNull();
    expect(describeDappOrigin('http://a.b.localhost:8080/', { devRealm: true })).toBeNull();
    expect(describeDappOrigin('file:///x/pages/settings.html')).toBeNull();
  });

  test('dev realm keys', () => {
    expect(describeDappOrigin('http://Game.localhost:8080/play', { devRealm: true })).toEqual({
      key: 'dev:game:8080',
      scheme: 'dev',
      realm: 'dev',
      origin: 'http://game.localhost:8080/',
    });
    expect(describeDappOrigin('http://game.localhost/', { devRealm: true }).key).toBe('dev:game:80');
    expect(isDevKey('dev:game:8080')).toBe(true);
    expect(realmOfKey('name.eth')).toBe('web');
  });
});
