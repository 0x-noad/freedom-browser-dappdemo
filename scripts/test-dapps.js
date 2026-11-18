#!/usr/bin/env node
// The dapp test suite in one command, unattended:
//
//   npm run test:dapps [-- --only lint,unit,harness] [--skip live-ipfs] [--network]
//
// Stages, in order: lint, unit (the dapps, Swarm, Radicle and renderer suites
// plus the fixture tools), harness (the Playwright harness specs for
// window.dapp), live-swarm (the fixture on a `bee dev` node behind the shim),
// live-radicle (the fixture on the isolated Radicle node), live-ipfs (the
// fixture on a throwaway Kubo), live-wallet (the wallet connection of an added
// dapp with a seeded vault), and with --network also live-web3 (an ERC-8244 app
// read from Ethereum mainnet). A stage whose prerequisite is missing is
// skipped with the reason; every other stage runs, and the exit status is
// non-zero when any stage failed. The summary is printed and written to
// test-results/dapps-suite.md.
//
// Prerequisites: `npm ci`; the Radicle addon (`npm run radicle:download`); the
// Bee binary, fetched into bee-bin/ by the first live-swarm run; Kubo's `ipfs`
// on PATH for live-ipfs; git 2.28+ (Apple's /usr/bin/git is fine, an old
// Homebrew git in /usr/local/bin is not).

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const list = (name) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1].split(',').map((s) => s.trim()) : null;
};
const only = list('--only');
const skip = list('--skip') || [];
const network = flag('--network');

function which(bin) {
  try {
    return execFileSync('which', [bin], { encoding: 'utf8' }).trim() || null;
  } catch {
    return null;
  }
}

// `git init -b` (the Radicle fixtures) needs 2.28+; prefer the newest git.
function gitPathPrefix() {
  const best = { bin: null, n: 0 };
  for (const bin of ['git', '/usr/bin/git', '/opt/homebrew/bin/git']) {
    try {
      const m = execFileSync(bin, ['--version'], { encoding: 'utf8' }).match(/(\d+)\.(\d+)/);
      const n = Number(m[1]) * 1000 + Number(m[2]);
      if (n > best.n) Object.assign(best, { bin, n });
    } catch {
      // not present
    }
  }
  if (best.n < 2028) return { error: 'git 2.28 or newer is needed (git init -b)' };
  return { prefix: best.bin === 'git' ? null : path.dirname(best.bin) };
}

const radicleAddon = path.join(
  ROOT,
  'radicle-bin',
  `${process.platform === 'darwin' ? 'mac' : 'linux'}-${process.arch === 'arm64' ? 'arm64' : 'x64'}`,
  'libradicle.node'
);
// The native IPFS addon, where live-fixtures.js looks for it.
const ipfsAddon = fs.existsSync(
  path.join(ROOT, 'native', 'freedom-ipfs-node', 'build', 'Release', 'freedom_ipfs_native.node')
);

const STAGES = [
  {
    name: 'lint',
    cmd: ['npx', ['eslint', '.']],
  },
  {
    name: 'unit',
    cmd: [
      'npx',
      [
        'jest',
        'src/main/dapps',
        'src/main/swarm',
        'src/main/radicle',
        'src/renderer/lib',
        'src/shared',
        'test-dapps/_tools',
      ],
    ],
  },
  {
    name: 'harness',
    cmd: ['npx', ['playwright', 'test', '--project=harness', ...harnessSpecs()]],
  },
  {
    name: 'live-swarm',
    cmd: ['node', ['test-dapps/_tools/live-swarm.js']],
    env: () => {
      const g = gitPathPrefix();
      return g.prefix ? { PATH: `${g.prefix}:${process.env.PATH}` } : {};
    },
  },
  {
    name: 'live-radicle',
    cmd: ['npx', ['playwright', 'test', '--project=live', 'test-e2e/live/dapps-radicle.spec.js']],
    missing: () => {
      if (!fs.existsSync(radicleAddon))
        return `no Radicle addon at ${radicleAddon} (npm run radicle:download)`;
      const g = gitPathPrefix();
      return g.error || null;
    },
    env: () => {
      const g = gitPathPrefix();
      return g.prefix ? { PATH: `${g.prefix}:${process.env.PATH}` } : {};
    },
  },
  {
    name: 'live-wallet',
    cmd: ['npx', ['playwright', 'test', '--project=live', 'test-e2e/live/dapps-wallet.spec.js']],
  },
  {
    name: 'live-ipfs',
    cmd: ['node', ['test-dapps/_tools/live-ipfs-local.js']],
    missing: () => {
      if (!which('ipfs')) return 'Kubo (`ipfs`) is not on PATH';
      if (!ipfsAddon) return 'no native IPFS addon (npm run ipfs:download)';
      return null;
    },
  },
  {
    name: 'live-web3',
    cmd: ['npx', ['playwright', 'test', '--project=live', 'test-e2e/live/dapps-web3.spec.js']],
    missing: () => (network ? null : 'network stage; pass --network to run it'),
  },
];

function harnessSpecs() {
  return fs
    .readdirSync(path.join(ROOT, 'test-e2e'))
    .filter((f) => /^dapps.*\.spec\.js$/.test(f))
    .sort()
    .map((f) => `test-e2e/${f}`);
}

function run(stage) {
  return new Promise((resolve) => {
    const [bin, cmdArgs] = stage.cmd;
    const started = Date.now();
    const child = spawn(bin, cmdArgs, {
      cwd: ROOT,
      stdio: 'inherit',
      env: { ...process.env, ...(stage.env ? stage.env() : {}) },
    });
    child.on('error', (err) =>
      resolve({ status: 'fail', detail: err.message, ms: Date.now() - started })
    );
    child.on('exit', (code, signal) =>
      resolve({
        status: code === 0 ? 'pass' : 'fail',
        detail: code === 0 ? '' : `exit ${signal || code}`,
        ms: Date.now() - started,
      })
    );
  });
}

async function main() {
  const results = [];
  for (const stage of STAGES) {
    if ((only && !only.includes(stage.name)) || skip.includes(stage.name)) {
      results.push({ name: stage.name, status: 'skip', detail: 'not selected', ms: 0 });
      continue;
    }
    const reason = stage.missing ? stage.missing() : null;
    if (reason) {
      console.log(`\n[test-dapps] ${stage.name}: skipped, ${reason}`);
      results.push({ name: stage.name, status: 'skip', detail: reason, ms: 0 });
      continue;
    }
    console.log(`\n[test-dapps] ${stage.name}: ${stage.cmd[0]} ${stage.cmd[1].join(' ')}`);
    results.push({ name: stage.name, ...(await run(stage)) });
  }

  const lines = [
    `# Dapp suite, ${new Date().toISOString()}`,
    '',
    '| stage | result | time | note |',
    '|---|---|---|---|',
    ...results.map(
      (r) =>
        `| ${r.name} | ${r.status} | ${r.ms ? `${Math.round(r.ms / 1000)} s` : ''} | ${r.detail} |`
    ),
  ];
  const report = lines.join('\n') + '\n';
  const out = path.join(ROOT, 'test-results', 'dapps-suite.md');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, report);
  console.log(`\n${report}\nreport: ${path.relative(ROOT, out)}`);
  process.exitCode = results.some((r) => r.status === 'fail') ? 1 : 0;
}

main().catch((err) => {
  console.error(`[test-dapps] ${err.message}`);
  process.exitCode = 1;
});
