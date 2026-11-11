#!/usr/bin/env node
// End-to-end live IPFS run for the dapp fixture, from the command line:
//
//   node test-dapps/_tools/live-ipfs.js [--pinned] [--skip-update] [--key-name ipfs-check]
//
// --pinned skips Pinata and uses the CIDs already pinned for the suite (the
// base build and the 1.0.1 build listed in test-dapps/README.md), so only a
// local Kubo daemon is needed.
//
// 1. pins test-dapps/ipfs on Pinata (pin-pinata.js) and a copy with its
//    manifest version bumped to 1.0.1;
// 2. makes sure a local Kubo daemon answers and owns the IPNS key, publishing
//    the name at the base build;
// 3. waits until Freedom's own native node can fetch both builds (the
//    repo's smoke script, which finds providers through delegated routing);
// 4. runs test-e2e/live/dapps-ipfs.spec.js with the matching environment.
//
// Needs: the Pinata credential pin-pinata.js reads, the `ipfs` CLI with a
// running daemon, and the native addon (`npm run ipfs:download`).

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { pinFolder } = require('./pin-pinata');

const REPO = path.resolve(__dirname, '..', '..');
const FIXTURE = path.join(REPO, 'test-dapps', 'ipfs');
const BUMPED_VERSION = '1.0.1';
const PINNED = {
  base: 'bafybeihw76npioufgxqelcbdub6dmucs6jqj6dp2izy4ufsfpmnademqia',
  bumped: 'bafybeieatltgbsarmi6kdgbclkv6xlhpkfhyfvchi7ngd6qpqwkne7samu',
};
const REACH_TIMEOUT_MS = 10 * 60_000;

function ipfs(args, opts = {}) {
  return execFileSync('ipfs', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    ...opts,
  }).trim();
}

function daemonUp() {
  try {
    ipfs(['swarm', 'peers'], { stdio: ['ignore', 'pipe', 'ignore'] });
    return true;
  } catch {
    return false;
  }
}

function keyFor(name) {
  const lines = ipfs(['key', 'list', '-l']).split('\n');
  for (const line of lines) {
    const [id, keyName] = line.trim().split(/\s+/);
    if (keyName === name) return id;
  }
  return ipfs(['key', 'gen', name]);
}

function bumpedCopy() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ipfs-check-bumped-'));
  const target = path.join(dir, 'ipfs');
  fs.cpSync(FIXTURE, target, { recursive: true });
  const manifestPath = path.join(target, 'freedom-manifest.json');
  const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  m.version = BUMPED_VERSION;
  fs.writeFileSync(manifestPath, `${JSON.stringify(m, null, 2)}\n`);
  return target;
}

function nativeCanFetch(cid, expect) {
  const r = spawnSync(
    process.execPath,
    [path.join(REPO, 'scripts', 'smoke-freedom-ipfs-native.js')],
    {
      env: {
        ...process.env,
        FREEDOM_IPFS_NATIVE_SMOKE_PATH: `/ipfs/${cid}/freedom-manifest.json`,
        FREEDOM_IPFS_NATIVE_SMOKE_EXPECT: expect,
        FREEDOM_IPFS_NATIVE_SMOKE_LIVE: 'strict',
        FREEDOM_IPFS_NATIVE_SMOKE_ATTEMPTS: '2',
      },
      stdio: ['ignore', 'ignore', 'pipe'],
      encoding: 'utf8',
    }
  );
  return r.status === 0;
}

async function waitReachable(cid, expect, label) {
  const t0 = Date.now();
  for (;;) {
    if (nativeCanFetch(cid, expect)) {
      console.log(
        `[live-ipfs] ${label} ${cid} reachable by Freedom's node after ${Math.round((Date.now() - t0) / 1000)} s`
      );
      return;
    }
    if (Date.now() - t0 > REACH_TIMEOUT_MS)
      throw new Error(`${label} ${cid} not reachable by Freedom's node within 10 min`);
    await new Promise((r) => setTimeout(r, 20_000));
  }
}

async function main() {
  const args = process.argv.slice(2);
  const skipUpdate = args.includes('--skip-update');
  const usePinned = args.includes('--pinned');
  const keyIdx = args.indexOf('--key-name');
  const keyName = keyIdx >= 0 ? args[keyIdx + 1] : 'ipfs-check';

  if (!daemonUp()) throw new Error('no local Kubo daemon answers; start `ipfs daemon` first');

  let base;
  let bumped = null;
  if (usePinned) {
    base = { cid: PINNED.base };
    if (!skipUpdate) bumped = { cid: PINNED.bumped };
    console.log(
      `[live-ipfs] using the pinned builds ${base.cid}${bumped ? ` and ${bumped.cid}` : ''}`
    );
  } else {
    base = await pinFolder(FIXTURE, { name: 'ipfs-check-1.0.0' });
    console.log(
      `[live-ipfs] base build pinned: ${base.cid}${base.local && base.local !== base.cid ? ` (local hash ${base.local})` : ''}`
    );
    if (!skipUpdate) {
      const dir = bumpedCopy();
      bumped = await pinFolder(dir, { name: `ipfs-check-${BUMPED_VERSION}` });
      console.log(`[live-ipfs] bumped build pinned: ${bumped.cid}`);
    }
  }

  const ipnsKey = keyFor(keyName);
  console.log(`[live-ipfs] publishing ${keyName} (${ipnsKey}) at the base build…`);
  ipfs(['name', 'publish', `--key=${keyName}`, '--ttl=10s', '--lifetime=48h', `/ipfs/${base.cid}`]);

  await waitReachable(base.cid, '"1.0.0"', 'base build');
  if (bumped) await waitReachable(bumped.cid, `"${BUMPED_VERSION}"`, 'bumped build');

  const env = {
    ...process.env,
    FREEDOM_LIVE_DAPP_CID: base.cid,
    FREEDOM_LIVE_DAPP_IPNS: ipnsKey,
    ...(bumped && {
      FREEDOM_LIVE_DAPP_UPDATE_CID: bumped.cid,
      FREEDOM_LIVE_DAPP_IPNS_KEYNAME: keyName,
    }),
  };
  console.log('[live-ipfs] running test-e2e/live/dapps-ipfs.spec.js');
  const r = spawnSync(
    'npx',
    ['playwright', 'test', '--project=live', 'test-e2e/live/dapps-ipfs.spec.js'],
    {
      cwd: REPO,
      env,
      stdio: 'inherit',
    }
  );
  process.exit(r.status ?? 1);
}

main().catch((err) => {
  console.error(`[live-ipfs] ${err.message}`);
  process.exit(1);
});
