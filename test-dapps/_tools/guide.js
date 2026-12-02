#!/usr/bin/env node
// The manual test guide: one command serves the test dapps, brings up the
// local networks, starts Freedom on a profile of its own and opens the guide
// dapp, which walks through every screen and flow of the specification.
//
//   npm run guide:dapps                 start, or go on where you stopped
//   npm run guide:dapps -- --fresh      start over with an empty profile
//   npm run guide:dapps -- --surfaces   open on the Surfaces dApp instead:
//                                       every sheet, notice, prompt and state
//                                       of the pane, a button each, one page
//
// Options: --no-swarm, --no-ipfs, --no-radicle leave a network out;
// --port <n> serves the dapps elsewhere (default 8768); --home <dir> keeps the
// session elsewhere; --debug-port <n> opens Chromium's remote debugging, for
// driving the app from a script.
//
// Everything it writes is under test-dapps/_live/guide (gitignored): the
// profile, the logs, progress.json and report.md, the person's notes. Your
// own Freedom profiles are never opened. Quitting Freedom ends the session.

'use strict';

// Freedom needs Node 24 for some of the tools used here; whatever node ran
// this, Electron carries one.
if (Number(process.versions.node.split('.')[0]) < 24) {
  const { spawnSync } = require('node:child_process');
  const r = spawnSync(require('electron'), [__filename, ...process.argv.slice(2)], {
    stdio: 'inherit',
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  });
  process.exit(r.status ?? 1);
}

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { start: serve, fixtures } = require('../serve');
const { Variants } = require('./guide/variants');
const { startModel } = require('./guide/model');
const { Freedom } = require('./guide/freedom');
const {
  startSwarm,
  startIpfs,
  bakeRadicle,
  keepRadicle,
  putRadicleBack,
  portFree,
} = require('./guide/stacks');
const { createControl } = require('./guide/control');

const MARKER = 'freedom-dapps-guide';
// Published to the local Swarm, so there are dapps outside the development realm.
const SWARM_LABELS = ['prompts', 'files', 'reader', 'swarm'];

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const value = (n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : null);
const HOME = path.resolve(value('--home') || path.join(__dirname, '..', '_live', 'guide'));
const PROFILE = path.join(HOME, 'profile');
// Short: the Radicle node binds a socket under it. One per home.
const RADICLE_HOME = `/tmp/freedom-rad-${crypto.createHash('sha256').update(HOME).digest('hex').slice(0, 6)}`;
const say = (text) => console.log(`[guide] ${text}`);

function startOver() {
  if (fs.existsSync(PROFILE)) {
    // Only ever a folder this tool made.
    if (!fs.existsSync(path.join(PROFILE, MARKER)))
      throw new Error(`${PROFILE} was not made by this tool; move it away first`);
    fs.rmSync(PROFILE, { recursive: true, force: true });
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  for (const f of ['progress.json', 'report.md'])
    if (fs.existsSync(path.join(HOME, f)))
      fs.renameSync(path.join(HOME, f), path.join(HOME, f.replace('.', `-${stamp}.`)));
}

function prepareProfile({ swarm, ipfs, radicle }) {
  fs.mkdirSync(PROFILE, { recursive: true });
  fs.writeFileSync(path.join(PROFILE, MARKER), 'Made by test-dapps/_tools/guide.js\n');
  const file = path.join(PROFILE, 'settings.json');
  const first = !fs.existsSync(file);
  const settings = first
    ? { dappsDeveloperRealm: true, enableAi: true, startTorAtLaunch: false, autoUpdate: false }
    : JSON.parse(fs.readFileSync(file, 'utf8'));
  // A node starts only when its local network is up: the guide never joins a
  // public one.
  Object.assign(settings, {
    startAntAtLaunch: swarm.ok,
    startIpfsAtLaunch: ipfs.ok,
    startRadicleAtLaunch: radicle.ok,
  });
  fs.writeFileSync(file, JSON.stringify(settings, null, 2));
  fs.writeFileSync(
    path.join(PROFILE, 'external-node-decisions.json'),
    JSON.stringify({ bee: { choice: 'external', endpoints: ['http://127.0.0.1:1633'] } }, null, 2)
  );
}

async function main() {
  const port = Number(value('--port')) || 8768;
  if (!(await portFree(port)))
    throw new Error(`port ${port} is in use; stop the other fixture server or pass --port`);
  fs.mkdirSync(HOME, { recursive: true });
  const fresh = flag('--fresh') || !fs.existsSync(path.join(PROFILE, MARKER));
  if (fresh) startOver();

  const off = (name) => ({ ok: false, reason: `left out with --no-${name}` });
  say('starting the local networks');
  const radicle = flag('--no-radicle')
    ? off('radicle')
    : bakeRadicle({ home: RADICLE_HOME, reset: fresh });
  const radicleCopy = path.join(HOME, 'radicle');
  if (fresh) fs.rmSync(radicleCopy, { recursive: true, force: true });
  if (radicle.ok) keepRadicle(RADICLE_HOME, radicleCopy);
  const [swarm, ipfs] = await Promise.all([
    flag('--no-swarm')
      ? off('swarm')
      : startSwarm({ workDir: path.join(HOME, 'swarm'), labels: SWARM_LABELS }),
    flag('--no-ipfs') ? off('ipfs') : startIpfs({ workDir: path.join(HOME, 'ipfs') }),
  ]);
  for (const [name, s] of Object.entries({ swarm, ipfs, radicle }))
    say(`${name}: ${s.ok ? 'ready' : `not available (${s.reason})`}`);

  const url = (label) => `http://${label}.localhost:${port}/`;
  const model = await startModel({ url });
  const variants = new Variants();
  prepareProfile({ swarm, ipfs, radicle });
  const freedom = new Freedom({
    profileDir: PROFILE,
    logFile: path.join(HOME, 'freedom.log'),
    debugPort: value('--debug-port'),
    beforeStart: () => radicle.ok && putRadicleBack(RADICLE_HOME, radicleCopy),
    env: {
      FREEDOM_RADICLE_DATA: RADICLE_HOME,
      FREEDOM_SWARM_DEFERRED_UPLOADS: '1',
      ...(ipfs.ok && { FREEDOM_IPFS_DELEGATED_ROUTERS: ipfs.router }),
    },
  });
  const control = createControl({
    home: HOME,
    profileDir: PROFILE,
    port,
    url,
    freedom,
    variants,
    model,
    stacks: { swarm, ipfs, radicle },
    fixtures,
  });
  const { server } = await serve(port, {
    manifestFor: (label) => variants.manifestFor(label),
    control: control.handle,
    controlFor: control.callers,
  });

  let stopping = false;
  const shutdown = async (code = 0) => {
    if (stopping) return;
    stopping = true;
    say('stopping');
    freedom.onExit = () => {};
    await freedom.quit().catch(() => {});
    server.closeAllConnections?.();
    server.close();
    model.stop();
    await Promise.all([swarm.stop?.(), ipfs.stop?.()]);
    if (fs.existsSync(control.reportFile)) say(`your notes: ${control.reportFile}`);
    process.exit(code);
  };
  process.on('SIGINT', () => shutdown());
  process.on('SIGTERM', () => shutdown());
  freedom.onExit = () => {
    if (!control.restarting) shutdown();
  };
  const first = url(flag('--surfaces') ? 'surfaces' : 'guide');
  await freedom.start(first);
  say(`Freedom is open on ${first}`);
  say('quit Freedom or press Ctrl-C here to end the session');
}

main().catch((err) => {
  console.error(`[guide] ${err.message}`);
  process.exit(1);
});
