// The local networks behind the manual guide. Nothing here reaches a public
// network: Swarm is `bee dev` behind the shim (live-swarm.js), IPFS a Kubo
// with no peers behind a local routing index (live-ipfs-local.js), Radicle a
// baked home with no seeds (radicle-home.js). Each start answers
// { ok, …, stop } or { ok: false, reason }, and the guide goes on without it.

'use strict';

const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const REPO = path.resolve(ROOT, '..');

/** A fixture folder with the shared scripts beside it, as a web dapp is published. */
function bundle(label, into) {
  const dir = path.join(into, label);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.cpSync(path.join(ROOT, label), dir, { recursive: true });
  fs.cpSync(path.join(ROOT, '_common'), path.join(dir, '_common'), { recursive: true });
  const rid = path.join(ROOT, 'radicle', 'fixture-rid.json');
  if (fs.existsSync(rid)) fs.copyFileSync(rid, path.join(dir, '_common', 'fixture-rid.json'));
  return dir;
}

async function uploadToSwarm(api, batchID, dir) {
  const tar = path.join(os.tmpdir(), `guide-${path.basename(dir)}-${process.pid}.tar`);
  execFileSync('tar', ['--format', 'ustar', '-cf', tar, '-C', dir, ...fs.readdirSync(dir).sort()]);
  try {
    const res = await fetch(`${api}/bzz?name=${path.basename(dir)}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-tar',
        'Swarm-Collection': 'true',
        'Swarm-Index-Document': 'index.html',
        'Swarm-Postage-Batch-Id': batchID,
      },
      body: fs.readFileSync(tar),
    });
    if (!res.ok) throw new Error(`uploading ${path.basename(dir)}: HTTP ${res.status}`);
    return (await res.json()).reference;
  } finally {
    fs.rmSync(tar, { force: true });
  }
}

/** Free when nothing accepts a connection there. */
function portFree(port) {
  return new Promise((resolve) => {
    const s = net.connect(port, '127.0.0.1');
    s.once('connect', () => {
      s.destroy();
      resolve(false);
    });
    s.once('error', () => resolve(true));
  });
}

async function startSwarm({ workDir, labels }) {
  const { API, DEV_API, startDevNode, usableBatch } = require('../live-swarm');
  const { createShim } = require('../bee-dev-shim');
  // A node of the user's may be there: it is never used, let alone charged.
  for (const port of [1633, 1643])
    if (!(await portFree(port)))
      return { ok: false, reason: `port ${port} is in use; stop what runs there to test Swarm` };
  let node = null;
  let shim = null;
  const stop = async () => {
    if (shim) await shim.close().catch(() => {});
    if (node && node.exitCode === null) {
      node.stopping = true;
      node.kill('SIGTERM');
    }
  };
  try {
    fs.mkdirSync(workDir, { recursive: true });
    node = await startDevNode({ output: fs.openSync(path.join(workDir, 'bee.log'), 'w') });
    shim = createShim({ upstream: DEV_API });
    await shim.listen(1633);
    const batchID = await usableBatch();
    const refs = {};
    for (const label of labels)
      refs[label] = await uploadToSwarm(API, batchID, bundle(label, workDir));
    return { ok: true, api: API, refs, stop };
  } catch (err) {
    await stop();
    return { ok: false, reason: err.message };
  }
}

async function startIpfs({ workDir }) {
  const {
    startKubo,
    startIndex,
    bumpedCopy,
    ipfs,
    KEY_NAME,
    PORTS,
  } = require('../live-ipfs-local');
  const addon = path.join(
    REPO,
    'native',
    'freedom-ipfs-node',
    'build',
    'Release',
    'freedom_ipfs_native.node'
  );
  if (!fs.existsSync(addon))
    return { ok: false, reason: 'the native IPFS addon is missing; run npm run ipfs:download' };
  try {
    execFileSync('ipfs', ['version'], { stdio: 'ignore' });
  } catch {
    return { ok: false, reason: 'Kubo (the ipfs command) is not installed' };
  }
  for (const port of Object.values(PORTS))
    if (!(await portFree(port))) return { ok: false, reason: `port ${port} is in use` };
  let kubo = null;
  let index = null;
  const stop = async () => {
    index?.close();
    if (kubo && kubo.daemon.exitCode === null) {
      kubo.daemon.kill('SIGTERM');
      await new Promise((r) => kubo.daemon.once('exit', r));
    }
  };
  try {
    fs.mkdirSync(workDir, { recursive: true });
    kubo = await startKubo(workDir, { output: fs.openSync(path.join(workDir, 'kubo.log'), 'w') });
    const { env } = kubo;
    const add = (dir) => ipfs(env, ['add', '-rQ', '--cid-version=1', dir]);
    const base = add(path.join(ROOT, 'ipfs'));
    fs.rmSync(path.join(workDir, 'ipfs-bumped'), { recursive: true, force: true });
    const bumped = add(bumpedCopy(workDir));
    const keys = ipfs(env, ['key', 'list', '-l'])
      .split('\n')
      .map((l) => l.trim().split(/\s+/));
    const name = keys.find(([, n]) => n === KEY_NAME)?.[0] || ipfs(env, ['key', 'gen', KEY_NAME]);
    const publish = (cid) =>
      ipfs(env, [
        'name',
        'publish',
        `--key=${KEY_NAME}`,
        '--allow-offline',
        '--ttl=10s',
        '--lifetime=48h',
        `/ipfs/${cid}`,
      ]);
    publish(base);
    index = await startIndex(kubo);
    return {
      ok: true,
      base,
      bumped,
      name,
      version: '1.0.0',
      router: `http://127.0.0.1:${PORTS.index}/routing/v1`,
      publish(which) {
        publish(which === 'bumped' ? bumped : base);
        this.version = which === 'bumped' ? '1.0.1' : '1.0.0';
      },
      stop,
    };
  } catch (err) {
    await stop();
    return { ok: false, reason: err.message };
  }
}

/** Bakes the home in a process of its own: the addon allows one node per process. */
function bakeRadicle({ home, reset }) {
  try {
    const out = execFileSync(
      process.execPath,
      [
        path.join(__dirname, '..', 'radicle-home.js'),
        '--home',
        home,
        ...(reset ? ['--reset'] : []),
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
    );
    return { ok: true, home, rid: out.match(/RID (rad:\S+)/)?.[1] || null };
  } catch (err) {
    return {
      ok: false,
      reason: (err.stderr || err.message || '').toString().trim().split('\n').pop(),
    };
  }
}

/**
 * Creating an identity gives the Radicle node a new key and an empty storage,
 * the baked repository with it. A copy is kept beside the profile and put
 * back while Freedom is down.
 */
function keepRadicle(home, copy) {
  const storage = path.join(home, 'storage');
  if (!fs.existsSync(storage) || !fs.readdirSync(storage).length) return;
  if (fs.existsSync(copy)) return;
  fs.mkdirSync(copy, { recursive: true });
  for (const d of ['storage', 'cobs'])
    if (fs.existsSync(path.join(home, d)))
      fs.cpSync(path.join(home, d), path.join(copy, d), { recursive: true });
}

function putRadicleBack(home, copy) {
  const storage = path.join(home, 'storage');
  if (!fs.existsSync(copy)) return false;
  if (fs.existsSync(storage) && fs.readdirSync(storage).length) return false;
  for (const d of ['storage', 'cobs'])
    if (fs.existsSync(path.join(copy, d)))
      fs.cpSync(path.join(copy, d), path.join(home, d), { recursive: true });
  return true;
}

module.exports = { keepRadicle, putRadicleBack, startSwarm, startIpfs, bakeRadicle, portFree };
