// The shim in front of `bee dev`: chunks, single-owner chunks, sequence feeds
// and GSOC delivery served from its store; everything else forwarded.
const http = require('node:http');
const WebSocket = require('ws');
const { Bee, PrivateKey, Identifier, Topic, FeedIndex } = require('@ethersphere/bee-js');
const { createShim } = require('./bee-dev-shim');

const BATCH = 'ab'.repeat(32);
let upstream, shim, bee, port;
const upstreamHits = [];

beforeAll(async () => {
  upstream = http.createServer((req, res) => {
    upstreamHits.push(`${req.method} ${req.url}`);
    if (req.url === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ status: 'ok', version: 'fake-dev' }));
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ code: 404, message: 'not found' }));
  });
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
  shim = createShim({ upstream: `http://127.0.0.1:${upstream.address().port}` });
  port = await shim.listen(0);
  bee = new Bee(`http://127.0.0.1:${port}`);
});
afterAll(async () => {
  await shim.close();
  await new Promise((r) => upstream.close(r));
});

test('forwards what it does not store', async () => {
  const res = await fetch(`http://127.0.0.1:${port}/health`);
  expect(await res.json()).toEqual({ status: 'ok', version: 'fake-dev' });
  expect(upstreamHits).toContain('GET /health');
});

test('content-addressed chunks: upload, chunk read, bytes read; unknown refs go upstream', async () => {
  const cac = bee.makeContentAddressedChunk(Buffer.from('hello shim'));
  const { reference } = await bee.chunk.upload(BATCH, cac.data, { deferred: true });
  expect(reference.toHex()).toBe(cac.address.toHex());
  expect(Buffer.from(await bee.chunk.download(reference))).toEqual(Buffer.from(cac.data));
  expect(Buffer.from((await bee.data.download(reference)).toUint8Array()).toString()).toBe(
    'hello shim'
  );
  await expect(bee.chunk.download('00'.repeat(32))).rejects.toMatchObject({ status: 404 });
  // Bytes that do not hash to their claimed address are refused.
  const res = await fetch(`http://127.0.0.1:${port}/chunks`, {
    method: 'POST',
    headers: { 'swarm-postage-batch-id': BATCH },
    body: Buffer.from('not a chunk'),
  });
  expect(res.status).toBe(400);
});

test('single-owner chunks and a sequence feed: writes, head lookup, index headers, exact reads', async () => {
  const signer = new PrivateKey(Buffer.alloc(32, 9));
  const topic = Topic.fromString('shim-feed');
  const owner = signer.publicKey().address();
  const writer = bee.feed.makeWriter(topic, signer);
  // No update yet: 404, as Bee answers.
  await expect(writer.downloadPayload()).rejects.toMatchObject({ status: 404 });
  // Two content chunks the feed will point at.
  const a = bee.makeContentAddressedChunk(Buffer.from('entry A'));
  const b = bee.makeContentAddressedChunk(Buffer.from('entry B'));
  await bee.chunk.upload(BATCH, a.data, { deferred: true });
  await bee.chunk.upload(BATCH, b.data, { deferred: true });
  const refA = a.address.toHex();
  const refB = b.address.toHex();
  await writer.uploadReference(BATCH, refA, { index: 0 });
  // GET /feeds: Bee serves the content the update names, with the index headers.
  let latest = await writer.downloadPayload();
  expect(latest.feedIndex.toBigInt()).toBe(0n);
  expect(latest.feedIndexNext.toBigInt()).toBe(1n);
  expect(Buffer.from(latest.payload.toUint8Array()).toString()).toBe('entry A');
  await writer.uploadReference(BATCH, refB, { index: 1 });
  latest = await writer.downloadPayload();
  expect(latest.feedIndex.toBigInt()).toBe(1n);
  expect(Buffer.from(latest.payload.toUint8Array()).toString()).toBe('entry B');
  // The reference read probes the head (root chunk only) and reads /chunks.
  const probed = await writer.downloadReference();
  expect(probed.reference.toHex()).toBe(refB);
  expect(probed.feedIndex.toBigInt()).toBe(1n);
  // An exact index read goes through /chunks too.
  const exact = await writer.downloadReference({ index: 0 });
  expect(exact.reference.toHex()).toBe(refA);
  // A third write with no index resolves the next one from GET /feeds.
  await writer.uploadReference(BATCH, refA);
  expect((await writer.downloadPayload()).feedIndex.toBigInt()).toBe(2n);
  void owner;
  void FeedIndex;
});

test('a GSOC subscriber receives the payload of every single-owner chunk stored at its address', async () => {
  const signer = new PrivateKey(Buffer.alloc(32, 5));
  const identifier = new Identifier(Buffer.alloc(32, 3));
  const address = bee
    .calculateSingleOwnerChunkAddress(identifier, signer.publicKey().address())
    .toHex();
  const ws = new WebSocket(`ws://127.0.0.1:${port}/gsoc/subscribe/${address}`);
  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  const received = new Promise((resolve) => ws.once('message', (d) => resolve(Buffer.from(d))));
  const message = Buffer.from('gsoc through the shim');
  await bee.messaging.gsocSend(BATCH, signer, identifier, message);
  expect(await received).toEqual(message);
  // The stored chunk is a valid SOC at that address.
  const raw = Buffer.from(await bee.chunk.download(address));
  const soc = bee.unmarshalSingleOwnerChunk(raw, address);
  expect(Buffer.from(soc.payload.toUint8Array())).toEqual(message);
  ws.close();
});
