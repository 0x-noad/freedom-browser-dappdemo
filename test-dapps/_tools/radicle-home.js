#!/usr/bin/env node
// Bakes an isolated Radicle home for running the radicle fixture by hand:
//
//   node test-dapps/_tools/radicle-home.js [--home <dir>] [--reset]
//
// The home gets a fresh identity, a node config with no seeds and no peers
// (nothing created here reaches the public network), and the repository in
// test-dapps/_tools/radicle-fixture/ imported as two commits with one issue.
// The RID is printed and written to <home>/fixture.json and to
// test-dapps/radicle/fixture-rid.json (gitignored), which the fixture page
// reads to prefill its RID field. A home that already holds a fixture is
// reused; --reset rebuilds it.
//
// Then launch Freedom on that home:
//
//   FREEDOM_RADICLE_DATA=<dir> npm start
//
// with startRadicleAtLaunch on (Settings, or the Radicle tab's Start). The
// home must stay short: the node binds node/control.sock and sockaddr_un caps
// the path (the default /tmp/freedom-rad-dapps is fine). Needs the addon
// from `npm run radicle:download` and git 2.28+ (`git init -b`).

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const FIXTURE_SRC = path.join(__dirname, 'radicle-fixture');
const RID_FILE = path.join(ROOT, 'test-dapps', 'radicle', 'fixture-rid.json');

function argValue(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : null;
}

function addonPath() {
  const platform = process.platform === 'darwin' ? 'mac' : 'linux';
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  return path.join(ROOT, 'radicle-bin', `${platform}-${arch}`, 'libradicle.node');
}

// `git init -b` needs 2.28+; an old Homebrew git in /usr/local/bin shadows
// Apple's on some Macs, so the newest of the candidates is used.
function gitBinary() {
  const candidates = ['git', '/usr/bin/git', '/opt/homebrew/bin/git'];
  let best = null;
  for (const bin of candidates) {
    try {
      const v = execFileSync(bin, ['--version'], { encoding: 'utf8' }).match(/(\d+)\.(\d+)/);
      const n = Number(v[1]) * 1000 + Number(v[2]);
      if (!best || n > best.n) best = { bin, n };
    } catch {
      // not present
    }
  }
  if (!best || best.n < 2028) throw new Error('git 2.28 or newer is needed (git init -b)');
  return best.bin;
}

async function bake(home) {
  const addon = require(addonPath());
  const call = async (name, ...args) => {
    const value = JSON.parse(await addon[name](...args));
    if (value.error) throw new Error(value.error);
    return value;
  };
  const git = gitBinary();
  const workdir = path.join(home, 'fixture-repo');
  fs.mkdirSync(workdir, { recursive: true });
  const run = (args) =>
    execFileSync(git, args, {
      cwd: workdir,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'dapp-fixture',
        GIT_AUTHOR_EMAIL: 'fixture@dapps.localhost',
        GIT_COMMITTER_NAME: 'dapp-fixture',
        GIT_COMMITTER_EMAIL: 'fixture@dapps.localhost',
      },
    });
  fs.copyFileSync(path.join(FIXTURE_SRC, 'README.md'), path.join(workdir, 'README.md'));
  run(['init', '-q', '-b', 'main']);
  run(['add', '.']);
  run(['commit', '-q', '-m', 'initial commit']);
  const firstCommit = run(['rev-parse', 'HEAD']).trim();
  fs.copyFileSync(path.join(FIXTURE_SRC, 'index.js'), path.join(workdir, 'index.js'));
  run(['add', '.']);
  run(['commit', '-q', '-m', 'add index.js']);
  const secondCommit = run(['rev-parse', 'HEAD']).trim();

  // The first start writes Heartwood's default network config; replace it
  // with an isolated one before anything is imported.
  await call('start', home, 'dapp-fixture');
  await call('shutdown');
  const configPath = path.join(home, 'config.json');
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  config.preferredSeeds = [];
  config.node.peers = { type: 'static' };
  config.node.connect = [];
  config.node.listen = [];
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2));

  await call('start', home, 'dapp-fixture');
  const { rid } = await call(
    'importRepo',
    workdir,
    'dapp-fixture',
    'Repository for the Radicle dapp fixture',
    'main'
  );
  await call('createIssue', rid, 'Fixture issue', 'Opened by radicle-home.js.', JSON.stringify([]));
  await call('shutdown');
  return { rid, firstCommit, secondCommit };
}

async function main() {
  const home = path.resolve(argValue('--home') || '/tmp/freedom-rad-dapps');
  const reset = process.argv.includes('--reset');
  const fixtureFile = path.join(home, 'fixture.json');
  if (reset) fs.rmSync(home, { recursive: true, force: true });
  let fixture = null;
  if (fs.existsSync(fixtureFile)) {
    fixture = JSON.parse(fs.readFileSync(fixtureFile, 'utf8'));
    console.log(`[radicle-home] reusing ${home}`);
  } else {
    if (!fs.existsSync(addonPath())) {
      throw new Error(`no libradicle addon at ${addonPath()}; run npm run radicle:download`);
    }
    if (fs.existsSync(home) && fs.readdirSync(home).length) {
      throw new Error(`${home} exists without a fixture; pass --reset to rebuild it`);
    }
    fs.mkdirSync(home, { recursive: true });
    fixture = { home, bakedAt: new Date().toISOString(), ...(await bake(home)) };
    fs.writeFileSync(fixtureFile, JSON.stringify(fixture, null, 2));
  }
  fs.writeFileSync(RID_FILE, JSON.stringify({ rid: fixture.rid, home: fixture.home }, null, 2));
  console.log(`[radicle-home] RID ${fixture.rid}`);
  console.log(
    `[radicle-home] commits ${fixture.firstCommit.slice(0, 8)} ${fixture.secondCommit.slice(0, 8)}`
  );
  console.log(`[radicle-home] prefill written to ${path.relative(ROOT, RID_FILE)}`);
  console.log(
    `[radicle-home] launch: FREEDOM_RADICLE_DATA=${home} npm start   (with startRadicleAtLaunch on)`
  );
  if (os.platform() === 'darwin' && home.length > 60) {
    console.warn('[radicle-home] the home path is long; the node socket may not bind');
  }
}

main().catch((err) => {
  console.error(`[radicle-home] ${err.message}`);
  process.exit(1);
});
