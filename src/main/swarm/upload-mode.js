/**
 * Whether Freedom's Swarm uploads that are normally *direct* (the node pushes
 * the chunks to the network before answering: publishData, publishChunk and
 * every single-owner chunk, so feeds, the signing identity and GSOC sends)
 * should go *deferred* instead (the node stores first and syncs later).
 *
 * Production is direct: a publish only reports success once the bytes are on
 * the network. Bee's development mode (`bee dev`, which the live dapp
 * fixtures run against: an in-memory node with mocked back-ends and no peers)
 * refuses direct uploads outright, so the fixtures set
 * FREEDOM_SWARM_DEFERRED_UPLOADS=1 for that one node. Like the test harness
 * (test-mode.js), the switch is read only in the source tree: a packaged
 * build ignores it.
 */

function isPackaged() {
  try {
    return require('electron').app?.isPackaged === true;
  } catch {
    return false;
  }
}

function deferredUploads() {
  return process.env.FREEDOM_SWARM_DEFERRED_UPLOADS === '1' && !isPackaged();
}

module.exports = { deferredUploads };
