#!/usr/bin/env node
// End-to-end live Swarm run for the dapp fixture, with nothing published
// anywhere:
//
//   node test-dapps/_tools/live-swarm.js [--keep]
//
// 1. fetches the pinned Bee release (fetch-bee.js) and starts `bee dev` on
//    127.0.0.1:1633: an in-memory node with no network and a free postage
//    batch;
// 2. buys a batch and uploads test-dapps/swarm as a collection with
//    index.html as its index document, which yields the folder's reference
//    (content-addressed, so the same one a mainnet publish would give);
// 3. runs test-e2e/live/dapps-swarm.spec.js against it: Freedom adopts the
//    node on 1633 (the live fixtures seed that decision) and serves
//    bzz://<reference>/ from it; the fixture's publish, feed and GSOC checks
//    spend the dev batch, so the whole battery runs.
//
// The node is stopped afterwards unless --keep is given. A node already on
// 1633 is used as it is (no batch is bought; the upload needs one it has).

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const { fetchBee } = require('./fetch-bee');

const REPO = path.resolve(__dirname, '..', '..');
const FIXTURE = path.join(REPO, 'test-dapps', 'swarm');
const API = 'http://127.0.0.1:1633';
const HEALTH_TIMEOUT_MS = 60_000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function health() {
  try {
    const res = await fetch(`${API}/health`, { signal: AbortSignal.timeout(3_000) });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function startDevNode() {
  const bee = await fetchBee();
  const child = spawn(
    bee,
    ['dev', '--api-addr', '127.0.0.1:1633', '--cors-allowed-origins', '*', '--verbosity', '2'],
    { stdio: ['ignore', 'inherit', 'inherit'] }
  );
  child.on('exit', (code, signal) => {
    if (!child.stopping) console.error(`[live-swarm] bee dev exited (${signal || code})`);
  });
  const t0 = Date.now();
  for (;;) {
    if (child.exitCode !== null) throw new Error('bee dev exited before answering /health');
    const h = await health();
    if (h?.status === 'ok') {
      console.log(`[live-swarm] bee dev ${h.version} up on ${API}`);
      return child;
    }
    if (Date.now() - t0 > HEALTH_TIMEOUT_MS)
      throw new Error('bee dev did not answer /health in time');
    await sleep(500);
  }
}

async function usableBatch() {
  const res = await fetch(`${API}/stamps`);
  const { stamps = [] } = await res.json();
  const usable = stamps.find((s) => s.usable);
  if (usable) return usable.batchID;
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

async function main() {
  const keep = process.argv.includes('--keep');
  let node = null;
  const existing = await health();
  if (existing) console.log(`[live-swarm] using the node already on ${API} (${existing.version})`);
  else node = await startDevNode();
  try {
    const batchID = await usableBatch();
    const reference = await uploadFixture(batchID);
    console.log('[live-swarm] running test-e2e/live/dapps-swarm.spec.js');
    const r = spawnSync(
      'npx',
      ['playwright', 'test', '--project=live', 'test-e2e/live/dapps-swarm.spec.js'],
      {
        cwd: REPO,
        env: { ...process.env, FREEDOM_LIVE_DAPP_BZZ: reference, FREEDOM_LIVE_SWARM_LOCAL: '1' },
        stdio: 'inherit',
      }
    );
    process.exitCode = r.status ?? 1;
  } finally {
    if (node && !keep) {
      node.stopping = true;
      node.kill('SIGTERM');
    } else if (node) {
      console.log('[live-swarm] bee dev left running (--keep)');
      node.unref();
    }
  }
}

main().catch((err) => {
  console.error(`[live-swarm] ${err.message}`);
  process.exit(1);
});
