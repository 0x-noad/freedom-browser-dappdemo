#!/usr/bin/env node
// Signs a freedom-manifest/2 (SPEC.md §4.6) with an Ed25519 seed.
//   node test-dapps/_tools/sign-manifest.js <manifest.json> <seed-hex|-> [out.json]
// A seed of `-` derives a deterministic test seed from the manifest's name.
'use strict';
const fs = require('fs');
const crypto = require('crypto');
const { signManifest } = require('../../src/main/dapps/manifest-signature');

const [input, seedArg, out] = process.argv.slice(2);
if (!input || !seedArg) {
  console.error('usage: sign-manifest.js <manifest.json> <seed-hex|-> [out.json]');
  process.exit(2);
}
const manifest = JSON.parse(fs.readFileSync(input, 'utf8'));
const seed =
  seedArg === '-'
    ? crypto.createHash('sha256').update(`freedom-dapp-fixture:${manifest.name}`).digest()
    : Buffer.from(seedArg, 'hex');
const signed = signManifest(manifest, seed);
fs.writeFileSync(out || input, JSON.stringify(signed, null, 2) + '\n');
console.log(`signed with publicKey ${signed.publicKey}`);
