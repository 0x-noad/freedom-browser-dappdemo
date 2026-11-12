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

describe('fetchManifest', () => {
  const { fetchManifest } = require('./manifest-fetcher');
  const manifest = {
    schema: 'freedom-manifest/2',
    name: 'Fixture',
    description: 'A fixture.',
    icon: './icon.png',
    version: '1.0.0',
    capabilities: { files: { private: { why: 'Keeps data.' } } },
  };
  const body = Buffer.from(JSON.stringify(manifest));
  const ipfs = { key: `ipfs://${CID}`, scheme: 'ipfs', realm: 'web', origin: `ipfs://${CID}/` };
  const ipns = { key: `ipns://${KEY}`, scheme: 'ipns', realm: 'web', origin: `ipns://${KEY}/` };

  function session(routes) {
    const calls = [];
    return {
      calls,
      fetch: async (url, init) => {
        calls.push({ url, init });
        const r = routes[url] || { status: 404, body: Buffer.alloc(0) };
        return {
          ok: r.status >= 200 && r.status < 300,
          status: r.status,
          headers: {
            get: (k) => (r.headers || {})[k.toLowerCase()] ?? null,
            forEach: (fn) => Object.entries(r.headers || {}).forEach(([k, v]) => fn(v, k)),
          },
          arrayBuffer: async () =>
            r.body.buffer.slice(r.body.byteOffset, r.body.byteOffset + r.body.byteLength),
        };
      },
    };
  }

  test('the recorded build is not parsed or re-fetched: one GET, no icon (§4.7, §4.4)', async () => {
    const ses = session({
      [`${ipns.origin}freedom-manifest.json`]: {
        status: 200,
        body,
        headers: { 'x-ipfs-roots': CID },
      },
    });
    const r = await fetchManifest(ses, ipns, { knownReference: `ipfs:${CID}` });
    expect(r).toEqual({ status: 'ok', unchanged: true, reference: `ipfs:${CID}` });
    expect(ses.calls.map((c) => c.url)).toEqual([`${ipns.origin}freedom-manifest.json`]);
    // A different root is a full fetch, icon included.
    const r2 = await fetchManifest(ses, ipns, { knownReference: 'ipfs:bafyother' });
    expect(r2.status).toBe('ok');
    expect(r2.unchanged).toBeUndefined();
    expect(ses.calls.map((c) => c.url)).toContain(`${ipns.origin}icon.png`);
  });

  test('a redirect is followed within the origin only; a cross-origin 3xx is not followed', async () => {
    const ses = session({
      [`${ipfs.origin}freedom-manifest.json`]: {
        status: 301,
        body: Buffer.alloc(0),
        headers: { location: 'http://127.0.0.1:5001/api/v0/id' },
      },
    });
    const r = await fetchManifest(ses, ipfs);
    expect(r.status).toBe('invalid');
    expect(ses.calls.map((c) => c.url)).toEqual([`${ipfs.origin}freedom-manifest.json`]);
    expect(ses.calls[0].init.redirect).toBe('manual');

    const same = session({
      [`${ipfs.origin}freedom-manifest.json`]: {
        status: 302,
        body: Buffer.alloc(0),
        headers: { location: '/manifest-v2.json' },
      },
      [`${ipfs.origin}manifest-v2.json`]: { status: 200, body },
    });
    const r2 = await fetchManifest(same, ipfs);
    expect(r2.status).toBe('ok');
  });
});
