#!/usr/bin/env node
// Pins a folder on Pinata from the command line and prints its CID.
//
//   node test-dapps/_tools/pin-pinata.js <folder> [--name <label>]
//
// Auth: the PINATA_JWT environment variable, or the file
// ~/.config/freedom-dapps/pinata.jwt (one line, the JWT of a Pinata API key
// with the pinFileToIPFS scope). The secret is read from disk and sent only
// to api.pinata.cloud; it is never printed.
//
// The folder is uploaded as a directory with CIDv1 so that its hash is the
// same one `ipfs add -rQ --cid-version=1 <folder>` computes; when the ipfs
// CLI is installed the two are compared and a mismatch is reported.

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const PIN_URL = 'https://api.pinata.cloud/pinning/pinFileToIPFS';

function readJwt() {
  const fromEnv = (process.env.PINATA_JWT || '').trim();
  if (fromEnv) return fromEnv;
  const file = path.join(os.homedir(), '.config', 'freedom-dapps', 'pinata.jwt');
  try {
    const v = fs.readFileSync(file, 'utf8').trim();
    if (v) return v;
  } catch {
    /* absent */
  }
  throw new Error(`No Pinata credential: set PINATA_JWT or create ${file}`);
}

function walk(dir, base = '') {
  const out = [];
  for (const entry of fs
    .readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.')) continue;
    const rel = base ? `${base}/${entry.name}` : entry.name;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(abs, rel));
    else if (entry.isFile()) out.push({ rel, abs });
  }
  return out;
}

function localCid(folder) {
  try {
    return execFileSync('ipfs', ['add', '-rQ', '--cid-version=1', '--only-hash', folder], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
}

async function pinFolder(folder, { name } = {}) {
  const jwt = readJwt();
  const root = path.resolve(folder);
  if (!fs.statSync(root).isDirectory()) throw new Error(`${folder} is not a directory`);
  const label = name || path.basename(root);
  const files = walk(root);
  if (!files.length) throw new Error(`${folder} is empty`);
  const form = new FormData();
  for (const f of files) {
    // Pinata wraps every part whose name shares a first path segment in one
    // directory, which becomes the pinned root.
    form.append('file', new Blob([fs.readFileSync(f.abs)]), `${label}/${f.rel}`);
  }
  form.append('pinataOptions', JSON.stringify({ cidVersion: 1 }));
  form.append('pinataMetadata', JSON.stringify({ name: label }));
  const res = await fetch(PIN_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${jwt}` },
    body: form,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Pinata ${res.status}: ${text.slice(0, 300)}`);
  const body = JSON.parse(text);
  if (!body.IpfsHash) throw new Error(`Pinata answered without a CID: ${text.slice(0, 300)}`);
  return { cid: body.IpfsHash, size: body.PinSize, files: files.length, local: localCid(root) };
}

module.exports = { pinFolder, readJwt };

if (require.main === module) {
  const args = process.argv.slice(2);
  const folder = args.find((a) => !a.startsWith('--'));
  const nameIdx = args.indexOf('--name');
  const name = nameIdx >= 0 ? args[nameIdx + 1] : undefined;
  if (!folder) {
    console.error('usage: pin-pinata.js <folder> [--name <label>]');
    process.exit(2);
  }
  pinFolder(folder, { name })
    .then((r) => {
      console.log(r.cid);
      if (r.local && r.local !== r.cid) {
        console.error(`warning: Pinata's CID differs from the local ipfs add hash (${r.local})`);
      }
      console.error(`pinned ${r.files} files, ${r.size} bytes`);
    })
    .catch((err) => {
      console.error(err.message);
      process.exit(1);
    });
}
