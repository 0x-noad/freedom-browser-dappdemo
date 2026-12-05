/**
 * What the user's own nodes hold now, for freedom://files (SPEC.md §10.5,
 * slot 1: node entries): the files and folders pinned on the Swarm node
 * (providers/swarm.md §9.4) and the repositories the Radicle node seeds
 * (providers/radicle.md §9.3).
 *
 * Each node is asked when the page asks, never on a timer, and nothing of
 * the answer is kept: whether a node runs is found out by asking it. The one
 * thing remembered, for the life of the process, is what a Swarm reference
 * reads as, which cannot change (and, for a few minutes, that one did not
 * read as anything).
 *
 * Every action here is the user's own, run in the main process on the
 * user's authority and under no dapp's grant.
 */

const log = require('electron-log');

// A node on this machine answers at once; one that does not is not running.
const ASK_MS = 4000;
// Reading one pin's root, to see what it is.
const PROBE_MS = 3000;
const PROBE_AT_ONCE = 8;

// The publish history's types (publish-history.js) that are a file or a
// folder of files, and those that are neither: a single chunk, a
// single-owner chunk and a feed update have no name and are pinned in
// numbers (providers/swarm.md §9.4, **Not listed**).
const FILE_TYPES = new Set(['data', 'file']);
const FOLDER_TYPES = new Set(['directory']);
const UNLISTED_TYPES = new Set(['chunk', 'soc', 'feed-create', 'feed-update', 'feed-entry']);

const REF = /^[0-9a-f]{64}$/;

function swarmService() {
  return require('../swarm/swarm-service');
}
function publishHistory() {
  return require('../swarm/publish-history');
}

/** `fn()`'s answer, or `otherwise` once `ms` have passed or it failed. */
async function within(ms, fn, otherwise) {
  let timer = null;
  try {
    return await Promise.race([
      Promise.resolve().then(fn),
      new Promise((resolve) => {
        timer = setTimeout(resolve, ms, otherwise);
      }),
    ]);
  } catch {
    return otherwise;
  } finally {
    clearTimeout(timer);
  }
}

/** A reference as the node's list of pins writes it: 64 hexadecimal characters, lower case. */
function refOf(value) {
  const text = typeof value === 'string' ? value : typeof value?.toHex === 'function' ? value.toHex() : '';
  const ref = text.toLowerCase().replace(/^0x/, '');
  // An encrypted reference carries its key after the address: the pin is the address.
  return REF.test(ref.slice(0, 64)) && (ref.length === 64 || ref.length === 128)
    ? ref.slice(0, 64)
    : null;
}

/**
 * The references the Swarm node has pinned, or null while the node is not
 * running (no node configured, or it does not answer).
 */
async function swarmPins() {
  const pins = await within(ASK_MS, () => swarmService().getBee().pin.getAll(), null);
  if (!Array.isArray(pins)) return null;
  return [...new Set(pins.map(refOf).filter(Boolean))];
}

/**
 * The publishes the host made, by the reference each gave: oldest first, so
 * the first of a reference is the one its entry is listed under. A publish
 * that did not complete gave nothing to the node.
 */
function publishesByRef() {
  const byRef = new Map();
  let entries = [];
  try {
    entries = publishHistory().getEntries();
  } catch (err) {
    log.warn('[dapps] reading the publish history failed:', err?.message || err);
  }
  const done = entries
    .filter((e) => e && e.status === 'completed' && refOf(e.reference))
    .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp) || a.id - b.id);
  for (const e of done) {
    const ref = refOf(e.reference);
    byRef.set(ref, [...(byRef.get(ref) || []), e]);
  }
  return byRef;
}

// What a reference the history does not know reads as: `{ what: 'file',
// name }`, `{ what: 'folder' }` or null (neither). Content-addressed, so it
// is read once.
const probed = new Map();
// A root that did not read as a manifest, by when it was tried. A chunk a
// dapp pinned never will; a node that faltered may the next time, so it is
// tried again, but not on every look at the page.
const unread = new Map();
const UNREAD_MS = 5 * 60 * 1000;

/** Reads a pin's root as a manifest: one file, a folder of files, or neither. */
async function probe(ref) {
  if (probed.has(ref)) return probed.get(ref);
  if (Date.now() - (unread.get(ref) ?? -Infinity) < UNREAD_MS) return null;
  let failed = false;
  const answer = await within(
    PROBE_MS,
    async () => {
      try {
        const { MantarayNode } = require('@ethersphere/bee-js');
        const bee = swarmService().getBee();
        const root = await MantarayNode.unmarshal(bee, ref);
        await root.loadRecursively(bee);
        const files = root.collect();
        if (files.length !== 1) return files.length ? { what: 'folder' } : null;
        const name = String(files[0].fullPathString || '').replace(/^\/+/, '');
        return { what: 'file', name: cleanName(name) };
      } catch {
        failed = true;
        return null;
      }
    },
    undefined
  );
  // Not answered in time: asked again the next time, and not listed now.
  if (answer === undefined) return null;
  if (failed) unread.set(ref, Date.now());
  else probed.set(ref, answer);
  return answer;
}

/** A name as the page may draw it: no control or format characters, and not long. */
function cleanName(name) {
  return typeof name === 'string'
    ? name
        .replace(/[\p{Cc}\p{Cf}]/gu, '')
        .trim()
        .slice(0, 255)
    : '';
}

/** `list` mapped through `fn`, a few at a time, in order. */
async function mapSome(list, fn, atOnce = PROBE_AT_ONCE) {
  const out = new Array(list.length);
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const i = next++;
      out[i] = await fn(list[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(atOnce, list.length) }, worker));
  return out;
}

/**
 * The Swarm folder's entries: each pin whose root reads as a file or as a
 * folder of files. `{ running, entries }`, `running: false` (and no entry)
 * while the node is not running.
 *
 * An entry: `{ ref, address, what, name, origin, others, outside, added,
 * size }`. From the publish history it takes who published it (`origin`:
 * the history's own word for the publish page, for Freedom Agent, or a
 * site's key), its name, when and how large; `others` are the origins of
 * later publishes of the same reference. A pin the history does not know
 * was put on the node outside the host (`outside`): its name is the file
 * name its root gives, else its reference, and it has no date and no size.
 */
async function swarmEntries() {
  const pins = await swarmPins();
  if (!pins) return { running: false, entries: [], pinned: new Set() };
  const history = publishesByRef();
  const known = [];
  const unknown = [];
  for (const ref of pins) {
    const made = history.get(ref);
    if (!made) unknown.push(ref);
    else if (made.some((e) => FILE_TYPES.has(e.type) || FOLDER_TYPES.has(e.type))) known.push(ref);
    else if (!made.every((e) => UNLISTED_TYPES.has(e.type))) unknown.push(ref);
  }
  const entries = known.map((ref) => {
    const made = history.get(ref).filter((e) => FILE_TYPES.has(e.type) || FOLDER_TYPES.has(e.type));
    const [first, ...later] = made;
    // The reference as it was published: an encrypted one keeps its key, or it could not be opened.
    const full = String(first.reference).toLowerCase().replace(/^0x/, '');
    return {
      ref,
      address: `bzz://${full}/`,
      what: FOLDER_TYPES.has(first.type) ? 'folder' : 'file',
      name: cleanName(first.name) || ref,
      origin: first.origin || null,
      others: [...new Set(later.map((e) => e.origin).filter((o) => o && o !== first.origin))],
      outside: false,
      added: Date.parse(first.timestamp) || null,
      size: Number.isFinite(first.bytesSize) ? first.bytesSize : null,
    };
  });
  const read = await mapSome(unknown, probe);
  unknown.forEach((ref, i) => {
    const is = read[i];
    if (!is) return;
    entries.push({
      ref,
      address: `bzz://${ref}/`,
      what: is.what,
      name: (is.what === 'file' && is.name) || ref,
      origin: null,
      others: [],
      outside: true,
      added: null,
      size: null,
    });
  });
  return { running: true, entries, pinned: new Set(pins) };
}

/** **Delete** on a Swarm entry: the reference is unpinned on the user's node, and nothing else changes. */
async function unpinSwarm(ref) {
  const clean = refOf(ref);
  if (!clean) return { ok: false, missing: true };
  try {
    await swarmService().getBee().pin.remove(clean);
    return { ok: true };
  } catch (err) {
    log.warn('[dapps] unpinning failed:', err?.message || err);
    return { ok: false, error: err?.message || String(err) };
  }
}

/**
 * The one file a Swarm entry is, read from the node: `{ name, type, bytes }`.
 * Null when the node does not give it. `cap` is the largest file the caller
 * takes: a larger one is answered `{ tooLarge: true }`, unread where the node
 * says its size first.
 */
async function readSwarmFile(ref, { cap = Infinity } = {}) {
  const clean = refOf(ref);
  if (!clean) return null;
  try {
    const file = await swarmService().getBee().file.download(clean);
    const bytes = Buffer.from(
      typeof file?.data?.toUint8Array === 'function' ? file.data.toUint8Array() : file?.data || []
    );
    if (bytes.length > cap) return { tooLarge: true, size: bytes.length };
    return {
      name: cleanName(file?.name),
      type: typeof file?.contentType === 'string' ? file.contentType.split(';')[0].trim() : '',
      bytes,
    };
  } catch (err) {
    log.warn('[dapps] reading a file from the Swarm node failed:', err?.message || err);
    return null;
  }
}

/**
 * The Radicle folder's entries: every repository the node seeds, with the
 * repository's own name where it has one. `{ running, entries }`.
 */
async function radicleEntries() {
  let node;
  try {
    node = require('../radicle-manager');
    if (node.isDisabledForProfile() || node.getCurrentStatus().status !== node.STATUS.RUNNING)
      return { running: false, entries: [] };
  } catch {
    return { running: false, entries: [] };
  }
  const repos = await within(ASK_MS, () => require('../radicle-embedded').listSeededRepos(), null);
  if (!Array.isArray(repos)) return { running: false, entries: [] };
  const seen = new Set();
  const entries = [];
  for (const repo of repos) {
    const rid = typeof repo?.rid === 'string' ? repo.rid : '';
    if (!rid || seen.has(rid)) continue;
    seen.add(rid);
    entries.push({ rid, name: cleanName(repo?.name).slice(0, 120) || null });
  }
  return { running: true, entries };
}

function _reset() {
  probed.clear();
  unread.clear();
}

module.exports = {
  swarmEntries,
  unpinSwarm,
  readSwarmFile,
  radicleEntries,
  refOf,
  _reset,
};
