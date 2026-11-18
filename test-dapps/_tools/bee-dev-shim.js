#!/usr/bin/env node
// A store for what Bee's development mode lacks, in front of `bee dev`.
//
// `bee dev` (an in-memory node with mocked back-ends, no peers) serves and
// takes /bzz and /bytes uploads, stamps and feed manifests, but has no chunk
// store behind `POST /chunks` and `POST /soc`: both answer "operation (is) not
// supported in dev mode". Freedom's publishChunk, feed updates, signing-
// identity writes and GSOC sends all go through those two routes, so the
// dapp write battery could not run on the dev node.
//
// This shim listens where Freedom expects the node (127.0.0.1:1633) and
// forwards everything to the dev node except:
//
//   POST /chunks                    stores the content-addressed chunk
//   POST /soc/<owner>/<id>?sig=     stores the single-owner chunk, delivers
//                                   its payload to GSOC subscribers of its
//                                   address
//   GET  /chunks/<ref>              a stored chunk, else the dev node
//   GET  /bytes/<ref>               a stored single chunk's payload, else
//                                   the dev node
//   GET  /feeds/<owner>/<topic>     the latest sequence-feed update among
//                                   the stored single-owner chunks, with
//                                   Bee's swarm-feed-index headers
//   GET  /gsoc/subscribe/<address>  a WebSocket that receives every stored
//                                   single-owner chunk at that address
//
// Chunks are validated with bee-js's own unmarshallers (BMT hash, SOC
// signature), so a bad chunk is refused as Bee would refuse it. Nothing here
// is persisted; the store lives as long as the process.
//
//   node test-dapps/_tools/bee-dev-shim.js [--listen 1633] [--upstream http://127.0.0.1:1643]
//
// test-dapps/_tools/live-swarm.js starts it in front of the dev node it runs.

'use strict';

const http = require('node:http');
const net = require('node:net');
const { WebSocketServer } = require('ws');
const { Bee, Bytes, Identifier, EthAddress, FeedIndex } = require('@ethersphere/bee-js');

const MAX_BODY = 1024 * 1024;
const CHUNK_PAYLOAD = 4096;
const SPAN = 8;
const HEX64 = /^[0-9a-f]{64}$/;
const HEX40 = /^[0-9a-f]{40}$/;

function createShim({ upstream }) {
  const up = new URL(upstream);
  // Used for its chunk helpers only; it never talks to this URL.
  const bee = new Bee(upstream);
  /** @type {Map<string, Buffer>} address → the bytes GET /chunks returns */
  const chunks = new Map();
  /** @type {Map<string, Set<import('ws')>>} SOC address → subscribers */
  const gsoc = new Map();
  const wss = new WebSocketServer({ noServer: true });

  const json = (res, status, body) => {
    const text = JSON.stringify(body);
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(text),
    });
    res.end(text);
  };
  const bytes = (res, status, buf, headers = {}) => {
    res.writeHead(status, {
      'content-type': 'application/octet-stream',
      'content-length': buf.length,
      ...headers,
    });
    res.end(buf);
  };
  const readBody = (req) =>
    new Promise((resolve, reject) => {
      const parts = [];
      let size = 0;
      req.on('data', (d) => {
        size += d.length;
        if (size > MAX_BODY) {
          reject(Object.assign(new Error('body too large'), { status: 413 }));
          req.destroy();
          return;
        }
        parts.push(d);
      });
      req.on('end', () => resolve(Buffer.concat(parts)));
      req.on('error', reject);
    });
  const hex = (s) =>
    String(s || '')
      .toLowerCase()
      .replace(/^0x/, '');

  function forward(req, res, extraHeaders = null) {
    const proxied = http.request(
      {
        host: up.hostname,
        port: up.port,
        method: req.method,
        path: req.url,
        headers: { ...req.headers, host: up.host },
      },
      (upRes) => {
        res.writeHead(upRes.statusCode, { ...upRes.headers, ...(extraHeaders || {}) });
        upRes.pipe(res);
      }
    );
    proxied.on('error', (err) => {
      if (!res.headersSent)
        json(res, 502, { code: 502, message: `dev node unreachable: ${err.message}` });
      else res.destroy();
    });
    req.pipe(proxied);
  }

  // Bee's cac.Valid: 8 span bytes plus 1 to 4096 payload bytes; a span at or
  // below 4096 names the payload length exactly, a larger span is an
  // intermediate chunk whose payload is whole 32-byte references.
  function validChunkData(data) {
    if (data.length < SPAN + 1 || data.length > SPAN + CHUNK_PAYLOAD) return false;
    const span = data.readBigUInt64LE(0) & 0x00ffffffffffffffn;
    const payload = data.length - SPAN;
    return span <= BigInt(CHUNK_PAYLOAD) ? BigInt(payload) === span : payload % 32 === 0;
  }

  /** The bytes a content-addressed chunk stands for when it is a whole blob, else null. */
  function singleChunkPayload(raw) {
    let cac;
    try {
      cac = bee.unmarshalContentAddressedChunk(raw);
    } catch {
      return null;
    }
    const span = cac.span.toBigInt();
    if (span > BigInt(CHUNK_PAYLOAD)) return null;
    return Buffer.from(cac.payload.toUint8Array()).subarray(0, Number(span));
  }

  function socAddress(ownerHex, idHex) {
    return bee
      .calculateSingleOwnerChunkAddress(new Identifier(idHex), new EthAddress(ownerHex))
      .toHex();
  }

  /** The stored SOC at (owner, topic, index) of a sequence feed, or null. */
  function feedUpdate(ownerHex, topicHex, index) {
    const topic = Buffer.from(topicHex, 'hex');
    const idx = FeedIndex.fromBigInt(BigInt(index)).toUint8Array();
    // The sequence-feed identifier: keccak256(topic ‖ index), as bee-js makes it.
    const idHex = Bytes.keccak256(Buffer.concat([topic, Buffer.from(idx)])).toHex();
    const address = socAddress(ownerHex, idHex);
    const raw = chunks.get(address);
    return raw ? { address, raw } : null;
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const parts = url.pathname.split('/').filter(Boolean);
    try {
      if (req.method === 'POST' && parts.length === 1 && parts[0] === 'chunks') {
        const body = await readBody(req);
        let cac;
        try {
          if (!validChunkData(body)) throw new Error('span and payload disagree');
          cac = bee.unmarshalContentAddressedChunk(body);
        } catch (err) {
          return json(res, 400, { code: 400, message: `invalid chunk: ${err.message}` });
        }
        const reference = cac.address.toHex();
        chunks.set(reference, body);
        return json(res, 201, { reference });
      }
      if (req.method === 'POST' && parts.length === 3 && parts[0] === 'soc') {
        const owner = hex(parts[1]);
        const id = hex(parts[2]);
        const sig = hex(url.searchParams.get('sig'));
        if (!HEX40.test(owner) || !HEX64.test(id) || sig.length !== 130) {
          return json(res, 400, { code: 400, message: 'bad owner, identifier or signature' });
        }
        const body = await readBody(req);
        const raw = Buffer.concat([Buffer.from(id, 'hex'), Buffer.from(sig, 'hex'), body]);
        const address = socAddress(owner, id);
        try {
          bee.unmarshalSingleOwnerChunk(raw, address);
        } catch (err) {
          return json(res, 400, {
            code: 400,
            message: `invalid single owner chunk: ${err.message}`,
          });
        }
        chunks.set(address, raw);
        const payload = body.subarray(SPAN);
        for (const ws of gsoc.get(address) || []) {
          if (ws.readyState === ws.OPEN) ws.send(payload, { binary: true });
        }
        return json(res, 201, { reference: address });
      }
      if (req.method === 'GET' && parts.length === 2 && parts[0] === 'chunks') {
        const raw = chunks.get(hex(parts[1]));
        if (raw) return bytes(res, 200, raw);
        return forward(req, res);
      }
      if (req.method === 'GET' && parts.length === 2 && parts[0] === 'bytes') {
        const raw = chunks.get(hex(parts[1]));
        const payload = raw && singleChunkPayload(raw);
        if (payload) return bytes(res, 200, payload);
        return forward(req, res);
      }
      if (req.method === 'GET' && parts.length === 3 && parts[0] === 'feeds') {
        const owner = hex(parts[1]);
        const topic = hex(parts[2]);
        if (!HEX40.test(owner) || !HEX64.test(topic)) {
          return json(res, 400, { code: 400, message: 'bad owner or topic' });
        }
        // A sequence feed's updates are contiguous from 0: the head is the
        // last index that exists.
        let latest = null;
        for (let i = 0; ; i++) {
          const u = feedUpdate(owner, topic, i);
          if (!u) break;
          latest = { index: i, ...u };
        }
        if (!latest) return json(res, 404, { code: 404, message: 'feed update not found' });
        const soc = bee.unmarshalSingleOwnerChunk(latest.raw, latest.address);
        const cac = bee.makeContentAddressedChunk(soc.payload, soc.span);
        const headers = {
          'swarm-feed-index': FeedIndex.fromBigInt(BigInt(latest.index)).toHex(),
          'swarm-feed-index-next': FeedIndex.fromBigInt(BigInt(latest.index + 1)).toHex(),
          'swarm-soc-signature': soc.signature.toHex(),
        };
        const onlyRoot = [...url.searchParams.keys()].some(
          (k) => k.toLowerCase() === 'swarm-only-root-chunk'
        );
        // Bee's feeds.GetWrappedChunk: an update whose payload is an 8-byte
        // timestamp and a 32-byte reference (bee-js uploadReference) stands
        // for the content at that reference; any other payload is the
        // content itself.
        const payload = Buffer.from(cac.payload.toUint8Array());
        if (payload.length === 40) {
          const ref = payload.subarray(8).toString('hex');
          const target = chunks.get(ref);
          if (onlyRoot && target) return bytes(res, 200, target, headers);
          const content = target && singleChunkPayload(target);
          if (content) return bytes(res, 200, content, headers);
          // Not stored here: the dev node has it (a /bzz or /bytes upload).
          req.url = `/bytes/${ref}`;
          return forward(req, res, headers);
        }
        if (onlyRoot) return bytes(res, 200, Buffer.from(cac.data), headers);
        if (cac.span.toBigInt() > BigInt(CHUNK_PAYLOAD)) {
          return json(res, 404, {
            code: 404,
            message: 'feed update payload is not a single chunk',
          });
        }
        return bytes(res, 200, payload.subarray(0, Number(cac.span.toBigInt())), headers);
      }
      return forward(req, res);
    } catch (err) {
      if (!res.headersSent)
        json(res, err.status || 500, { code: err.status || 500, message: err.message });
      else res.destroy();
    }
  }

  const server = http.createServer(handle);

  server.on('upgrade', (req, socket, head) => {
    const m = /^\/gsoc\/subscribe\/([0-9a-fA-F]{64})(?:\?.*)?$/.exec(req.url || '');
    if (m) {
      const address = m[1].toLowerCase();
      wss.handleUpgrade(req, socket, head, (ws) => {
        if (!gsoc.has(address)) gsoc.set(address, new Set());
        gsoc.get(address).add(ws);
        ws.on('close', () => gsoc.get(address)?.delete(ws));
        ws.on('error', () => gsoc.get(address)?.delete(ws));
      });
      return;
    }
    // Any other socket (PSS) is the dev node's: splice the raw connection.
    const target = net.connect(Number(up.port), up.hostname, () => {
      const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const k = req.rawHeaders[i];
        const v = k.toLowerCase() === 'host' ? up.host : req.rawHeaders[i + 1];
        lines.push(`${k}: ${v}`);
      }
      target.write(lines.join('\r\n') + '\r\n\r\n');
      if (head?.length) target.write(head);
      socket.pipe(target).pipe(socket);
    });
    target.on('error', () => socket.destroy());
    socket.on('error', () => target.destroy());
  });

  return {
    server,
    chunks,
    listen: (port = 1633, host = '127.0.0.1') =>
      new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => resolve(server.address().port));
      }),
    close: () =>
      new Promise((resolve) => {
        for (const set of gsoc.values()) for (const ws of set) ws.terminate();
        wss.close();
        server.close(() => resolve());
      }),
  };
}

module.exports = { createShim };

if (require.main === module) {
  const arg = (name, dflt) => {
    const i = process.argv.indexOf(name);
    return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
  };
  const upstream = arg('--upstream', 'http://127.0.0.1:1643');
  const shim = createShim({ upstream });
  shim.listen(Number(arg('--listen', '1633'))).then((port) => {
    console.log(
      `[bee-dev-shim] 127.0.0.1:${port} → ${upstream} (chunks, soc, feeds, gsoc stored here)`
    );
  });
}
