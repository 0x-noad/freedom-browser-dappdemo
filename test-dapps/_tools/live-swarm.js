#!/usr/bin/env node
// End-to-end live Swarm run for the dapp fixture, with nothing published
// anywhere:
//
//   node test-dapps/_tools/live-swarm.js [--keep]
//   node test-dapps/_tools/live-swarm.js --node http://127.0.0.1:<port> [--ref <hex>]
//
// Without --node:
// 1. fetches the pinned Bee release (fetch-bee.js) and starts `bee dev` on
//    127.0.0.1:1633: an in-memory node with no network and a free postage
//    batch;
// 2. buys a batch and uploads test-dapps/swarm as a collection with
//    index.html as its index document, which yields the folder's reference
//    (content-addressed, so the same one a mainnet publish would give);
// 3. runs test-e2e/live/dapps-swarm.spec.js against it: Freedom adopts the
//    node on 1633 (the live fixtures seed that decision) and serves
//    bzz://<reference>/ from it; the fixture's publish check reaches the
//    node and fails there (dev mode refuses direct uploads), which the spec
//    asserts as the known limit.
//
// With --node, the full write battery runs against a real node that another
// Freedom owns (its managed Ant on its profile's port), with the postage that
// Freedom bought: a TCP proxy on 127.0.0.1:1633 forwards to that API, so the
// Freedom under test adopts "the node on 1633" like any other. --ref names
// the fixture's reference as already published from that Freedom; without it
// the fixture is uploaded through the proxy with the node's usable batch
// (never bought here). The spec runs with FREEDOM_LIVE_SWARM_FUNDED=1: every
// row ticked, a seeded vault for the publisher key, every write asserted.
//
// The dev node is stopped afterwards unless --keep is given. A node already
// on 1633 is used as it is (no batch is bought; the upload needs one it has).

'use strict';

const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { fetchBee } = require('./fetch-bee');
const { createShim } = require('./bee-dev-shim');

const REPO = path.resolve(__dirname, '..', '..');
const FIXTURE = path.join(REPO, 'test-dapps', 'swarm');
const API = 'http://127.0.0.1:1633';
// The dev node itself listens here; the shim on 1633 stores what dev mode
// cannot (chunks, single-owner chunks, feeds, GSOC) and forwards the rest.
const DEV_API = 'http://127.0.0.1:1643';
const HEALTH_TIMEOUT_MS = 60_000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function health(base = API) {
  try {
    const res = await fetch(`${base}/health`, { signal: AbortSignal.timeout(3_000) });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function startDevNode({ output = 'inherit' } = {}) {
  const bee = await fetchBee();
  const child = spawn(
    bee,
    ['dev', '--api-addr', '127.0.0.1:1643', '--cors-allowed-origins', '*', '--verbosity', '2'],
    { stdio: ['ignore', output, output] }
  );
  child.on('exit', (code, signal) => {
    if (!child.stopping) console.error(`[live-swarm] bee dev exited (${signal || code})`);
  });
  const t0 = Date.now();
  for (;;) {
    if (child.exitCode !== null) throw new Error('bee dev exited before answering /health');
    const h = await health(DEV_API);
    if (h?.status === 'ok') {
      console.log(`[live-swarm] bee dev ${h.version} up on ${DEV_API}`);
      return child;
    }
    if (Date.now() - t0 > HEALTH_TIMEOUT_MS)
      throw new Error('bee dev did not answer /health in time');
    await sleep(500);
  }
}

// A plain TCP proxy 127.0.0.1:1633 → the given API, so Freedom adopts the
// node on its default port. Raw sockets, so the GSOC subscription's
// websocket upgrade passes through like any other request.
async function startProxy(targetUrl) {
  if (await health()) throw new Error(`a node already answers on ${API}; stop it or use it`);
  const target = new URL(targetUrl);
  const port = Number(target.port);
  const host = target.hostname;
  if (!port) throw new Error(`--node needs a port: ${targetUrl}`);
  const server = net.createServer((client) => {
    const upstream = net.connect(port, host);
    client.pipe(upstream).pipe(client);
    const drop = () => {
      client.destroy();
      upstream.destroy();
    };
    client.on('error', drop);
    upstream.on('error', drop);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(1633, '127.0.0.1', resolve);
  });
  const h = await health();
  if (!h) {
    server.close();
    throw new Error(`${targetUrl} does not answer /health through the proxy`);
  }
  console.log(`[live-swarm] proxy 127.0.0.1:1633 → ${host}:${port} (${h.version})`);
  return server;
}

async function usableBatch({ buy = true } = {}) {
  const res = await fetch(`${API}/stamps`);
  const { stamps = [] } = await res.json();
  const usable = stamps.find((s) => s.usable);
  if (usable) return usable.batchID;
  if (!buy) throw new Error('the node has no usable postage batch; buy one in its Freedom first');
  const bought = await fetch(`${API}/stamps/100000000/20`, { method: 'POST' });
  if (!bought.ok) throw new Error(`buying a batch: HTTP ${bought.status} ${await bought.text()}`);
  const { batchID } = await bought.json();
  for (let i = 0; i < 60; i++) {
    const s = await (await fetch(`${API}/stamps/${batchID}`)).json();
    if (s.usable) return batchID;
    await sleep(1_000);
  }
  throw new Error(`batch ${batchID} never became usable`);
}

function fixtureTar() {
  const files = fs
    .readdirSync(FIXTURE)
    .filter((f) => !f.startsWith('.') && fs.statSync(path.join(FIXTURE, f)).isFile())
    .sort();
  const out = path.join(
    fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'swarm-fixture-')),
    'swarm.tar'
  );
  execFileSync('tar', ['--format', 'ustar', '-cf', out, '-C', FIXTURE, ...files]);
  return out;
}

async function uploadFixture(batchID) {
  const tar = fixtureTar();
  const res = await fetch(`${API}/bzz?name=swarm`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-tar',
      'Swarm-Collection': 'true',
      'Swarm-Index-Document': 'index.html',
      'Swarm-Postage-Batch-Id': batchID,
    },
    body: fs.readFileSync(tar),
  });
  if (!res.ok) throw new Error(`upload: HTTP ${res.status} ${await res.text()}`);
  const { reference } = await res.json();
  const check = await fetch(`${API}/bzz/${reference}/freedom-manifest.json`);
  if (!check.ok) throw new Error(`the node does not serve bzz/${reference}/freedom-manifest.json`);
  const manifest = await check.json();
  console.log(
    `[live-swarm] fixture uploaded: bzz://${reference}/ (${manifest.name} ${manifest.version})`
  );
  return reference;
}

function argValue(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : null;
}

async function verifyPublished(reference) {
  const check = await fetch(`${API}/bzz/${reference}/freedom-manifest.json`);
  if (!check.ok) throw new Error(`the node does not serve bzz/${reference}/freedom-manifest.json`);
  const manifest = await check.json();
  console.log(`[live-swarm] fixture at bzz://${reference}/ (${manifest.name} ${manifest.version})`);
}

async function main() {
  const keep = process.argv.includes('--keep');
  const nodeUrl = argValue('--node');
  const givenRef = (argValue('--ref') || '').trim().toLowerCase();
  if (givenRef && !/^[0-9a-f]{64}$/.test(givenRef)) throw new Error(`--ref is not a 64-hex reference`);
  let node = null;
  let proxy = null;
  let shim = null;
  if (nodeUrl) {
    proxy = await startProxy(nodeUrl);
  } else {
    const existing = await health();
    if (existing) console.log(`[live-swarm] using the node already on ${API} (${existing.version})`);
    else {
      node = await startDevNode();
      shim = createShim({ upstream: DEV_API });
      await shim.listen(1633);
      console.log(`[live-swarm] shim 127.0.0.1:1633 → ${DEV_API} (chunks, soc, feeds, gsoc stored in the shim)`);
    }
  }
  try {
    let reference = givenRef;
    if (reference) {
      await verifyPublished(reference);
      // The spec's publish check needs a usable batch on the node.
      await usableBatch({ buy: false });
    } else {
      const batchID = await usableBatch({ buy: !nodeUrl });
      reference = await uploadFixture(batchID);
    }
    console.log('[live-swarm] running test-e2e/live/dapps-swarm.spec.js');
    // The dev node refuses direct uploads: the publish, chunk and SOC paths go
    // deferred for this run (src/main/swarm/upload-mode.js).
    const mode = nodeUrl
      ? { FREEDOM_LIVE_SWARM_FUNDED: '1' }
      : { FREEDOM_LIVE_SWARM_LOCAL: '1', FREEDOM_SWARM_DEFERRED_UPLOADS: '1' };
    // Spawned asynchronously: a blocking spawn would stall this process's
    // event loop, and with it the proxy the node under test is reached through.
    const status = await new Promise((resolve, reject) => {
      const child = spawn(
        'npx',
        ['playwright', 'test', '--project=live', 'test-e2e/live/dapps-swarm.spec.js'],
        {
          cwd: REPO,
          env: { ...process.env, FREEDOM_LIVE_DAPP_BZZ: reference, ...mode },
          stdio: 'inherit',
        }
      );
      child.on('error', reject);
      child.on('exit', (code) => resolve(code));
    });
    process.exitCode = status ?? 1;
  } finally {
    proxy?.close();
    if (shim && !keep) await shim.close();
    if (node && !keep) {
      node.stopping = true;
      node.kill('SIGTERM');
    } else if (node) {
      console.log('[live-swarm] bee dev and the shim left running (--keep); Ctrl-C stops them');
    }
  }
}

module.exports = { API, DEV_API, health, startDevNode, usableBatch };

if (require.main === module) {
  main().catch((err) => {
    console.error(`[live-swarm] ${err.message}`);
    process.exit(1);
  });
}
