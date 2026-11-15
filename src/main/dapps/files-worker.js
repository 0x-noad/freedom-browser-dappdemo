/**
 * Worker-thread side of the Files provider's blob work (files-blob-host.js):
 * hashing, encrypting and writing a file's bytes, and reading and decrypting
 * them back. A `files_write` of the largest allowed file holds a thread for
 * seconds; here that is this thread, not Electron's main thread, where it
 * would freeze every window. Protocol as in task-worker-host.js.
 */

const { isMainThread, parentPort } = require('node:worker_threads');
const blob = require('./files-blob');

function asBuffer(u8) {
  return Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength);
}

const OPS = {
  seal: (m) => ({ cid: blob.sealToFile(asBuffer(m.key), asBuffer(m.bytes), m.aad, m.file) }),
  open: (m) => {
    const out = blob.openFile(asBuffer(m.key), m.aad, m.file);
    return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
  },
};

if (!isMainThread && parentPort) {
  parentPort.on('message', (message) => {
    const op = OPS[message?.op];
    if (!op) return;
    try {
      parentPort.postMessage({ id: message.id, ok: true, result: op(message) });
    } catch (err) {
      parentPort.postMessage({
        id: message.id,
        ok: false,
        error: String(err?.message || err).slice(0, 500),
        code: err?.code,
      });
    }
  });
}
