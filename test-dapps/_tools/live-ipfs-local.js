#!/usr/bin/env node
// End-to-end live IPFS run for the dapp fixture with nothing pinned anywhere:
//
//   node test-dapps/_tools/live-ipfs-local.js [--skip-update] [--keep]
//
// 1. starts a throwaway Kubo (`ipfs init --profile=test`: no bootstrap peers,
//    no mDNS) on private ports, adds test-dapps/ipfs and a copy with its
//    manifest version bumped, and publishes an IPNS name at the base build;
// 2. serves a local delegated-routing index (routing/v1): every block's
//    provider is the Kubo gateway over plain HTTP, and IPNS records are
//    proxied to Kubo. Freedom's native node asks only this index
//    (FREEDOM_IPFS_DELEGATED_ROUTERS), so the whole run stays on this
//    machine; Kubo's own routing API would do for the roots it recorded on
//    add, but it cannot provide the other blocks without peers;
// 3. runs test-e2e/live/dapps-ipfs.spec.js, including the update case (the
//    name is republished offline mid-test).
//
// Needs: the `ipfs` CLI (Kubo) and the native addon (`npm run ipfs:download`).
// The raw-CID case checks the native node's own path to a block (gateway
// ETag root); the ipns cases check its delegated name resolution. The public
// network is not involved: test-dapps/_tools/live-ipfs.js is the run against
// the pinned builds and the real routers.

'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');

const REPO = path.resolve(__dirname, '..', '..');
const FIXTURE = path.join(REPO, 'test-dapps', 'ipfs');
const BUMPED_VERSION = '1.0.1';
const KEY_NAME = 'ipfs-check-local';
const PORTS = { api: 5011, gateway: 8081, swarm: 4011, index: 8082 };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function ipfs(env, args, opts = {}) {
  const out = execFileSync('ipfs', args, {
    encoding: 'utf8',
    env,
    stdio: ['ignore', 'pipe', 'inherit'],
    ...opts,
  });
  return (out ?? '').toString().trim();
}

async function startKubo(root, { output = 'inherit' } = {}) {
  const env = { ...process.env, IPFS_PATH: path.join(root, 'kubo') };
  // A root that already holds a repo (the manual guide keeps one, so its IPNS
  // name stays the same from run to run) is used as it is.
  if (!fs.existsSync(path.join(env.IPFS_PATH, 'config')))
    ipfs(env, ['init', '--profile=test'], { stdio: ['ignore', 'ignore', 'ignore'] });
  ipfs(env, ['config', 'Addresses.API', `/ip4/127.0.0.1/tcp/${PORTS.api}`]);
  ipfs(env, ['config', 'Addresses.Gateway', `/ip4/127.0.0.1/tcp/${PORTS.gateway}`]);
  ipfs(env, [
    'config',
    '--json',
    'Addresses.Swarm',
    JSON.stringify([`/ip4/127.0.0.1/tcp/${PORTS.swarm}`]),
  ]);
  ipfs(env, ['config', '--json', 'Gateway.ExposeRoutingAPI', 'true']);
  ipfs(env, ['config', '--json', 'Discovery.MDNS.Enabled', 'false']);
  const daemon = spawn('ipfs', ['daemon'], { env, stdio: ['ignore', 'ignore', output] });
  const t0 = Date.now();
  for (;;) {
    if (daemon.exitCode !== null) throw new Error('ipfs daemon exited while starting');
    try {
      const res = await fetch(`http://127.0.0.1:${PORTS.api}/api/v0/id`, { method: 'POST' });
      if (res.ok) {
        const { ID } = await res.json();
        console.log(`[live-ipfs-local] kubo ${ipfs(env, ['version', '-n'])} up, peer ${ID}`);
        return { daemon, env, peerId: ID };
      }
    } catch {
      /* not yet */
    }
    if (Date.now() - t0 > 60_000) throw new Error('ipfs daemon did not answer in time');
    await sleep(300);
  }
}

function bumpedCopy(root) {
  const target = path.join(root, 'ipfs-bumped');
  fs.cpSync(FIXTURE, target, { recursive: true });
  const manifestPath = path.join(target, 'freedom-manifest.json');
  const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  m.version = BUMPED_VERSION;
  fs.writeFileSync(manifestPath, `${JSON.stringify(m, null, 2)}\n`);
  return target;
}

// A delegated-routing index (IPIP-337 routing/v1) for one local Kubo: the
// provider of every CID is its gateway over HTTP; IPNS records come from it.
function startIndex({ peerId }) {
  const gateway = `http://127.0.0.1:${PORTS.gateway}`;
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const providers = url.pathname.match(/^\/routing\/v1\/providers\/([^/]+)$/);
    const ipns = url.pathname.match(/^\/routing\/v1\/ipns\/([^/]+)$/);
    if (providers) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          Providers: [
            {
              Schema: 'peer',
              ID: peerId,
              Addrs: [`/ip4/127.0.0.1/tcp/${PORTS.gateway}/http`],
              Protocols: ['transport-ipfs-gateway-http'],
            },
          ],
        })
      );
      return;
    }
    if (ipns) {
      try {
        const upstream = await fetch(`${gateway}/routing/v1/ipns/${ipns[1]}`, {
          headers: { Accept: 'application/vnd.ipfs.ipns-record' },
        });
        const body = Buffer.from(await upstream.arrayBuffer());
        res.writeHead(upstream.status, {
          'Content-Type':
            upstream.headers.get('content-type') || 'application/vnd.ipfs.ipns-record',
        });
        res.end(body);
      } catch (err) {
        res.writeHead(502);
        res.end(err.message);
      }
      return;
    }
    res.writeHead(404);
    res.end();
  });
  return new Promise((resolve) => {
    server.listen(PORTS.index, '127.0.0.1', () => {
      console.log(`[live-ipfs-local] routing index on http://127.0.0.1:${PORTS.index}/routing/v1`);
      resolve(server);
    });
  });
}

async function main() {
  const args = process.argv.slice(2);
  const skipUpdate = args.includes('--skip-update');
  const keep = args.includes('--keep');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'freedom-ipfs-local-'));
  let kubo = null;
  let index = null;
  try {
    kubo = await startKubo(root);
    const { env } = kubo;
    const base = ipfs(env, ['add', '-rQ', '--cid-version=1', FIXTURE]);
    const bumped = skipUpdate
      ? null
      : ipfs(env, ['add', '-rQ', '--cid-version=1', bumpedCopy(root)]);
    const key = ipfs(env, ['key', 'gen', KEY_NAME]);
    ipfs(env, [
      'name',
      'publish',
      `--key=${KEY_NAME}`,
      '--allow-offline',
      '--ttl=10s',
      '--lifetime=48h',
      `/ipfs/${base}`,
    ]);
    console.log(`[live-ipfs-local] base ${base}${bumped ? `, bumped ${bumped}` : ''}, name ${key}`);
    index = await startIndex(kubo);

    console.log('[live-ipfs-local] running test-e2e/live/dapps-ipfs.spec.js');
    // Spawned asynchronously: a blocking spawn would stall this process's
    // event loop, and with it the routing index the node under test asks.
    const status = await new Promise((resolve, reject) => {
      const child = spawn(
        'npx',
        ['playwright', 'test', '--project=live', 'test-e2e/live/dapps-ipfs.spec.js'],
        {
          cwd: REPO,
          env: {
            ...env,
            FREEDOM_IPFS_DELEGATED_ROUTERS: `http://127.0.0.1:${PORTS.index}/routing/v1`,
            FREEDOM_LIVE_DAPP_CID: base,
            FREEDOM_LIVE_DAPP_IPNS: key,
            FREEDOM_LIVE_DAPP_IPNS_OFFLINE: '1',
            ...(bumped && {
              FREEDOM_LIVE_DAPP_UPDATE_CID: bumped,
              FREEDOM_LIVE_DAPP_IPNS_KEYNAME: KEY_NAME,
            }),
          },
          stdio: 'inherit',
        }
      );
      child.on('error', reject);
      child.on('exit', (code) => resolve(code));
    });
    process.exitCode = status ?? 1;
  } finally {
    if (keep) {
      console.log(
        `[live-ipfs-local] left running (--keep): kubo at ${root}, index on ${PORTS.index}`
      );
      kubo?.daemon.unref();
      index?.unref();
    } else {
      index?.close();
      if (kubo) {
        kubo.daemon.kill('SIGTERM');
        await new Promise((r) => kubo.daemon.once('exit', r));
      }
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
}

module.exports = { startIndex, startKubo, bumpedCopy, ipfs, KEY_NAME, PORTS };

if (require.main === module) {
  main().catch((err) => {
    console.error(`[live-ipfs-local] ${err.message}`);
    process.exit(1);
  });
}
