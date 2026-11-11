const { resolveReference, rootFromNativeEtag } = require('./manifest-fetcher');

const CID = 'bafybeihw76npioufgxqelcbdub6dmucs6jqj6dp2izy4ufsfpmnademqia';
const KEY = 'k51qzi5uqu5dlgsh7j1d3xsjtht8mbn5drrl3man1k6eypsmcxvhuzz6qyk79c';

describe('rootFromNativeEtag', () => {
  test('reads the root CID out of a freedom-ipfs native gateway ETag', () => {
    expect(rootFromNativeEtag(`"fi1:${CID}:freedom-manifest.json:494"`)).toBe(CID);
    expect(rootFromNativeEtag(`W/"fi1:${CID}:index.html:1973"`)).toBe(CID);
    expect(rootFromNativeEtag(`fi1:${CID.toUpperCase()}:x:1`)).toBe(CID);
  });
  test('ignores other ETags', () => {
    expect(rootFromNativeEtag('"abc123"')).toBeNull();
    expect(rootFromNativeEtag(`"fi2:${CID}:x:1"`)).toBeNull();
    expect(rootFromNativeEtag(undefined)).toBeNull();
  });
});

describe('resolveReference (§5.1)', () => {
  const ipns = { key: `ipns://${KEY}`, scheme: 'ipns', realm: 'web', origin: `ipns://${KEY}/` };
  const ipfs = { key: `ipfs://${CID}`, scheme: 'ipfs', realm: 'web', origin: `ipfs://${CID}/` };

  test('X-Ipfs-Roots wins when present', async () => {
    expect(
      await resolveReference(ipns, {
        'x-ipfs-roots': `${CID},bafyother`,
        etag: '"fi1:bafyother:x:1"',
      })
    ).toBe(`ipfs:${CID}`);
  });
  test('an ipns load without a roots header takes the root from the native ETag', async () => {
    expect(await resolveReference(ipns, { etag: `"fi1:${CID}:freedom-manifest.json:494"` })).toBe(
      `ipfs:${CID}`
    );
  });
  test('an ipns load with neither is unknown', async () => {
    expect(await resolveReference(ipns, { etag: '"plain"' })).toBeNull();
    expect(await resolveReference(ipns, {})).toBeNull();
  });
  test('a raw ipfs origin is its own reference', async () => {
    expect(await resolveReference(ipfs, {})).toBe(`ipfs:${CID}`);
  });
  test('a dev origin has none', async () => {
    expect(
      await resolveReference(
        { key: 'dev:x', scheme: 'dev', realm: 'dev', origin: 'http://x.localhost/' },
        {}
      )
    ).toBeNull();
  });
});
