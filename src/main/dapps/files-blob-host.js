/**
 * Main-process side of the Files provider's blob work: seals (hash, encrypt,
 * write) and opens (read, decrypt) file bytes on the worker thread in
 * files-worker.js, through the shared task-worker host. When the worker
 * cannot start, the same functions run on the main thread (files-blob.js),
 * as they did before the worker existed.
 *
 * Payloads cross to the worker by structured clone, one copy each way; the
 * hashing and the cipher, which take the time, run off the main thread.
 */

const path = require('path');
const blob = require('./files-blob');

// A 512 MiB file hashes and encrypts in a few seconds on a slow laptop; a
// request that takes this long is a worker gone wrong, not a large file.
const REQUEST_TIMEOUT_MS = 120_000;

// Created on the first seal or open: the Files service is required by code
// that never touches a file's bytes, and the host pulls in the app logger.
let host = null;
let taskWorker = null;

function hostInstance() {
  if (!host) {
    taskWorker = require('../task-worker-host');
    host = taskWorker.createTaskWorkerHost({
      name: 'DappFiles',
      workerPath: path.join(__dirname, 'files-worker.js'),
      timeoutMs: REQUEST_TIMEOUT_MS,
    });
  }
  return host;
}

async function runOrFallback(op, payload, fallback) {
  try {
    return await hostInstance().run(op, payload);
  } catch (err) {
    if (!(err instanceof taskWorker.TaskWorkerUnavailable)) throw err;
    return fallback();
  }
}

/**
 * Seals `bytes` under `aad` into `file`.
 * @returns {Promise<string>} the CID of the plaintext
 */
async function seal(key, bytes, aad, file) {
  const r = await runOrFallback('seal', { key, bytes, aad, file }, () => ({
    cid: blob.sealToFile(key, bytes, aad, file),
  }));
  return r.cid;
}

/** Opens `file` under `aad`. @returns {Promise<Buffer>} */
async function open(key, aad, file) {
  const out = await runOrFallback('open', { key, aad, file }, () => blob.openFile(key, aad, file));
  return Buffer.isBuffer(out) ? out : Buffer.from(out.buffer, out.byteOffset, out.byteLength);
}

/** Terminates the worker (app quit, tests). */
function stop() {
  if (host) host.stop();
}

function resetForTest(opts) {
  hostInstance().resetForTest(opts);
}

module.exports = { seal, open, stop, resetForTest };
