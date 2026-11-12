#!/usr/bin/env node
// Fetches the official Bee release the live Swarm dapp run uses in dev mode
// (`bee dev`: an in-memory node with a free postage batch and no network), so
// test-dapps/swarm never has to be published anywhere.
//
//   node test-dapps/_tools/fetch-bee.js
//
// Installs bee-bin/<os>-<arch>/bee (gitignored) for this machine only. The
// archive's sha256 is checked against the release's checksums file, and that
// file against the digest pinned here, so a swapped binary is detected.
// Bump BEE_RELEASE_TAG and the digest together.

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');
const { execFileSync } = require('node:child_process');

const BEE_RELEASE_TAG = 'v2.7.0';
// sha256 of bee_2.7.0_checksums.txt, recorded when the release was pinned.
// 2.7.0 is the last release with `bee dev` (2.8 removed it).
let PINNED_CHECKSUMS_DIGEST =
  process.env.BEE_CHECKSUMS_DIGEST ||
  'a3578d246b434178d1af3ab0bb5456a61c6914a79c711742ed3a72859f3ca0f4';
const RELEASE_BASE = `https://github.com/ethersphere/bee/releases/download/${BEE_RELEASE_TAG}`;

const REPO = path.resolve(__dirname, '..', '..');
const platformMap = { darwin: 'mac', linux: 'linux', win32: 'win' };
const OUT_DIR = path.join(
  REPO,
  'bee-bin',
  `${platformMap[process.platform] || process.platform}-${process.arch}`
);
const BEE_PATH = path.join(OUT_DIR, process.platform === 'win32' ? 'bee.exe' : 'bee');

function assetName() {
  const goOs = { darwin: 'darwin', linux: 'linux', win32: 'windows' }[process.platform];
  const goArch = { arm64: 'arm64', x64: 'amd64' }[process.arch];
  if (!goOs || !goArch)
    throw new Error(`no Bee release asset for ${process.platform}-${process.arch}`);
  return process.platform === 'win32'
    ? `bee-${goOs}-${goArch}.exe`
    : `bee-${goOs}-${goArch}.tar.gz`;
}

async function download(url) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

async function fetchBee() {
  if (fs.existsSync(BEE_PATH)) return BEE_PATH;
  const name = assetName();
  const sumsName = `bee_${BEE_RELEASE_TAG.slice(1)}_checksums.txt`;
  console.error(`Downloading Bee ${BEE_RELEASE_TAG} (${name})…`);
  const [sums, archive] = await Promise.all([
    download(`${RELEASE_BASE}/${sumsName}`),
    download(`${RELEASE_BASE}/${name}`),
  ]);
  if (PINNED_CHECKSUMS_DIGEST && sha256(sums) !== PINNED_CHECKSUMS_DIGEST) {
    throw new Error(`${sumsName} does not match the pinned digest`);
  }
  if (!PINNED_CHECKSUMS_DIGEST) PINNED_CHECKSUMS_DIGEST = sha256(sums);
  const line = sums
    .toString('utf8')
    .split('\n')
    .find((l) => l.trim().endsWith(` ${name}`) || l.trim().endsWith(`*${name}`));
  if (!line) throw new Error(`${sumsName} has no entry for ${name}`);
  const expected = line.trim().split(/\s+/)[0].toLowerCase();
  const actual = sha256(archive);
  if (actual !== expected) throw new Error(`${name}: sha256 ${actual}, expected ${expected}`);

  fs.mkdirSync(OUT_DIR, { recursive: true });
  if (name.endsWith('.tar.gz')) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bee-dl-'));
    const archivePath = path.join(tmp, name);
    fs.writeFileSync(archivePath, archive);
    execFileSync('tar', ['-xzf', archivePath, '-C', tmp]);
    const extracted = fs.readdirSync(tmp).find((f) => f === 'bee' || f.startsWith('bee-'));
    if (!extracted || extracted === name) throw new Error(`${name}: no bee binary in the archive`);
    fs.copyFileSync(path.join(tmp, extracted), BEE_PATH);
    fs.rmSync(tmp, { recursive: true, force: true });
  } else {
    fs.writeFileSync(BEE_PATH, archive);
  }
  fs.chmodSync(BEE_PATH, 0o755);
  console.error(
    `Installed ${BEE_PATH} (sha256 verified; checksums digest ${PINNED_CHECKSUMS_DIGEST})`
  );
  return BEE_PATH;
}

module.exports = { fetchBee, BEE_PATH, BEE_RELEASE_TAG };

if (require.main === module) {
  fetchBee()
    .then((p) => console.log(p))
    .catch((err) => {
      console.error(err.message);
      process.exit(1);
    });
}
