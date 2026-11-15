/**
 * One Files blob, sealed and opened (providers/files.md §8.1, §8.5):
 * AES-256-GCM under the per-profile key with the blob's relative path as
 * AAD, and the CIDv1 of the plaintext. Pure functions over Buffers and
 * paths, shared by the worker thread (files-worker.js) and the main-thread
 * fallback in files-service.js, so both seal bytes the same way. The same
 * envelope keeps the encrypted index and the activity log (crypto-store.js).
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { threadId } = require('worker_threads');
const { cidOf } = require('./cid');

const MAGIC = Buffer.from('FDF1', 'latin1');

function encrypt(key, plaintext, aad) {
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
  if (aad) cipher.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([MAGIC, nonce, tag, ct]);
}

function decrypt(key, blob, aad) {
  if (!blob || blob.length < 4 + 12 + 16 || !blob.subarray(0, 4).equals(MAGIC)) {
    throw new Error('not an encrypted dapp file');
  }
  const nonce = blob.subarray(4, 16);
  const tag = blob.subarray(16, 32);
  const ct = blob.subarray(32);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, nonce);
  if (aad) decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}

let tmpSeq = 0;

/**
 * Hashes `bytes`, seals them under `aad` and writes the result to `file`
 * atomically (temp file beside it, then rename). Two writers never share a
 * temp name: pid, thread and a counter are in it.
 * @returns {string} the CID of the plaintext
 */
function sealToFile(key, bytes, aad, file) {
  const cid = cidOf(bytes);
  const tmp = `${file}.${process.pid}.${threadId}.${++tmpSeq}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    fs.writeFileSync(tmp, encrypt(key, bytes, aad));
    fs.renameSync(tmp, file);
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      /* the temp file is the lesser problem */
    }
    throw err;
  }
  return cid;
}

/** Reads `file` and opens it under `aad`. */
function openFile(key, aad, file) {
  return decrypt(key, fs.readFileSync(file), aad);
}

module.exports = { MAGIC, encrypt, decrypt, sealToFile, openFile };
