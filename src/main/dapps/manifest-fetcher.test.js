const { resolveReference, rootFromNativeEtag, readCapped } = require('./manifest-fetcher');

describe('readCapped', () => {
  test('returns a body within the cap and refuses one past it without buffering it', async () => {
    const small = new Response(Buffer.alloc(100, 0x61));
    expect((await readCapped(small, 100)).length).toBe(100);
    // Streamed past the cap: the reader is cancelled at the first chunk over.
    let pulled = 0;
    const stream = new ReadableStream({
      pull(controller) {
        pulled++;
        if (pulled > 10) controller.close();
        else controller.enqueue(new Uint8Array(1024));
      },
    });
    expect(await readCapped(new Response(stream), 2048)).toBeNull();
    expect(pulled).toBeLessThan(10);
    // A declared length over the cap is refused before any read.
    const declared = new Response(Buffer.alloc(10), { headers: { 'content-length': '5000' } });
    expect(await readCapped(declared, 1000)).toBeNull();
    // A response without a stream (test doubles) falls back to arrayBuffer.
    const plain = { headers: {}, arrayBuffer: async () => new Uint8Array(3).buffer };
    expect((await readCapped(plain, 3)).length).toBe(3);
    expect(await readCapped(plain, 2)).toBeNull();
  });
});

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
