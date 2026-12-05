// What the user's nodes hold, as freedom://files lists it (SPEC.md §10.5 slot
// 1; providers/swarm.md §9.4, providers/radicle.md §9.3). The node, the
// publish history and Radicle are stood in for: nothing here reaches a node.

jest.mock('electron-log', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));

let mockBee = null;
jest.mock('../swarm/swarm-service', () => ({
  getBee: () => {
    if (!mockBee) throw new Error('Swarm node is not ready');
    return mockBee;
  },
}));
let mockHistory = [];
jest.mock('../swarm/publish-history', () => ({ getEntries: () => mockHistory }));
// What each pinned reference's root is: a manifest saved here with the node's
// own library, "never" (a read that does not end) or nothing (no manifest).
const crypto = require('crypto');
const { MantarayNode } = require('@ethersphere/bee-js');
const sha = (data) => crypto.createHash('sha256').update(data).digest('hex');
const bytesOf = (text) => Uint8Array.from(Buffer.from(text, 'hex'));
const chunks = new Map();
let roots = {};
// The roots that were read, the chunks read in all, and the reads that were ended.
const probes = [];
const ended = [];
let chunkReads = 0;
const nodeData = {
  upload: async (_batch, data) => {
    const address = sha(Buffer.from(data));
    chunks.set(address, Buffer.from(data));
    return { reference: { toUint8Array: () => bytesOf(address) } };
  },
  download: async (reference, _options, ask) => {
    const address =
      typeof reference === 'string'
        ? reference
        : Buffer.from(typeof reference.toUint8Array === 'function' ? reference.toUint8Array() : reference).toString('hex');
    if (address in roots) probes.push(address);
    if (roots[address] === 'never')
      return new Promise((_resolve, reject) => {
        ask.signal.addEventListener('abort', () => {
          ended.push(address);
          reject(new Error('ended'));
        });
      });
    const data = chunks.get(roots[address] || address);
    if (!data) throw new Error('not a manifest');
    chunkReads++;
    return { toUint8Array: () => Uint8Array.from(data) };
  },
};
/** Saves a manifest of `paths` as the root of the pin `pinned`; `index` is its index document. */
async function manifest(pinned, paths, index = null) {
  const node = new MantarayNode();
  if (index) node.addFork('/', '0'.repeat(64), { 'website-index-document': index });
  for (const path of paths) node.addFork(path, sha(path), { Filename: path });
  const saved = await node.saveRecursively({ data: nodeData }, 'b'.repeat(64));
  roots[pinned] = Buffer.from(saved.reference.toUint8Array()).toString('hex');
}
let mockRadicleStatus = 'running';
let mockRadicleOff = false;
let mockSeeded = async () => [];
jest.mock('../radicle-manager', () => ({
  STATUS: { RUNNING: 'running' },
  getCurrentStatus: () => ({ status: mockRadicleStatus }),
  isDisabledForProfile: () => mockRadicleOff,
}));
jest.mock('../radicle-embedded', () => ({ listSeededRepos: () => mockSeeded() }));

const nodeEntries = require('./node-entries');

const ref = (c) => c.repeat(64);
const hex = (value) => ({ toHex: () => value });
const publish = (id, type, reference, extra = {}) => ({
  id,
  type,
  name: `${type}-${id}`,
  status: 'completed',
  reference,
  origin: 'freedom://publish',
  bytesSize: 100 + id,
  timestamp: new Date(Date.UTC(2026, 10, id)).toISOString(),
  ...extra,
});
const beeWith = (pins, more = {}) => {
  // A pin with nothing said of its root has none: it is no manifest.
  for (const pin of pins) if (!(pin in roots)) roots[pin] = null;
  return {
    pin: { getAll: async () => pins.map(hex), remove: jest.fn(async () => {}) },
    data: nodeData,
    file: { downloadReadable: jest.fn() },
    ...more,
  };
};

beforeEach(() => {
  nodeEntries._reset();
  mockBee = null;
  mockHistory = [];
  chunks.clear();
  roots = {};
  probes.length = 0;
  ended.length = 0;
  chunkReads = 0;
  mockRadicleStatus = 'running';
  mockRadicleOff = false;
  mockSeeded = async () => [];
});
afterEach(() => jest.useRealTimers());

describe('a reference as the node lists a pin', () => {
  test('64 hexadecimal characters, lower case; an encrypted one is its address', () => {
    expect(nodeEntries.refOf(ref('A'))).toBe(ref('a'));
    expect(nodeEntries.refOf(`0x${ref('b')}`)).toBe(ref('b'));
    expect(nodeEntries.refOf(ref('c') + ref('d'))).toBe(ref('c'));
    expect(nodeEntries.refOf(hex(ref('e')))).toBe(ref('e'));
    for (const bad of ['', 'nope', ref('a').slice(1), `${ref('a')}00`, ref('g'), ref('a') + ref('g'), null, 7, {}])
      expect(nodeEntries.refOf(bad)).toBeNull();
  });
});

describe('the Swarm folder', () => {
  test('no node, or one that does not answer: not running, and nothing listed', async () => {
    expect(await nodeEntries.swarmEntries()).toEqual({ running: false, entries: [], pinned: new Set() });
    mockBee = { pin: { getAll: async () => ({ not: 'a list' }) } };
    expect((await nodeEntries.swarmEntries()).running).toBe(false);
    mockBee = {
      pin: {
        getAll: async () => {
          throw new Error('connection refused');
        },
      },
    };
    expect((await nodeEntries.swarmEntries()).running).toBe(false);
    jest.useFakeTimers();
    mockBee = { pin: { getAll: () => new Promise(() => {}) } };
    const asked = nodeEntries.swarmEntries();
    await jest.advanceTimersByTimeAsync(4000);
    expect((await asked).running).toBe(false);
  });

  test('a running node with nothing pinned is listed empty', async () => {
    mockBee = beeWith([]);
    expect(await nodeEntries.swarmEntries()).toEqual({ running: true, entries: [], pinned: new Set() });
  });

  test('a publish the host made: its name, who made it, when and how large, a file or a folder', async () => {
    mockBee = beeWith([ref('a'), ref('b'), ref('c')]);
    mockHistory = [
      publish(3, 'directory', ref('c'), { name: 'allotment-site', origin: 'freedom://agent' }),
      publish(1, 'file', ref('a'), { name: 'zine.pdf', origin: 'notes.eth' }),
      publish(2, 'data', `0x${ref('B')}`, { name: 'seed-list.json' }),
    ];
    const { running, entries, pinned } = await nodeEntries.swarmEntries();
    expect(running).toBe(true);
    expect(pinned).toEqual(new Set([ref('a'), ref('b'), ref('c')]));
    expect(entries).toEqual([
      {
        ref: ref('a'),
        reference: ref('a'),
        path: '',
        address: `bzz://${ref('a')}/`,
        what: 'file',
        name: 'zine.pdf',
        origin: 'notes.eth',
        others: [],
        outside: false,
        added: Date.UTC(2026, 10, 1),
        size: 101,
      },
      expect.objectContaining({ ref: ref('b'), what: 'file', name: 'seed-list.json', origin: 'freedom://publish' }),
      expect.objectContaining({ ref: ref('c'), what: 'folder', name: 'allotment-site', origin: 'freedom://agent' }),
    ]);
    // The history said what each is: no root is read.
    expect(probes).toEqual([]);
  });

  test('several publishes of one reference are one entry, under the first recorded, the others named', async () => {
    mockBee = beeWith([ref('a')]);
    mockHistory = [
      publish(9, 'file', ref('a'), { origin: 'freedom://publish' }),
      publish(4, 'file', ref('a'), { origin: 'notes.eth', name: 'first.txt' }),
      publish(6, 'file', ref('a'), { origin: 'radio.eth' }),
      publish(7, 'file', ref('a'), { origin: 'notes.eth' }),
      // A publish that did not complete gave the node nothing.
      publish(1, 'file', ref('a'), { origin: 'early.eth', status: 'failed' }),
    ];
    const [entry] = (await nodeEntries.swarmEntries()).entries;
    expect(entry).toMatchObject({
      name: 'first.txt',
      origin: 'notes.eth',
      others: ['radio.eth', 'freedom://publish'],
      added: Date.UTC(2026, 10, 4),
    });
  });

  test('a single chunk, a single-owner chunk and a feed update are never listed', async () => {
    mockBee = beeWith([ref('a'), ref('b'), ref('c'), ref('d'), ref('e')]);
    mockHistory = [
      publish(1, 'chunk', ref('a')),
      publish(2, 'soc', ref('b')),
      publish(3, 'feed-create', ref('c')),
      publish(4, 'feed-update', ref('d')),
      publish(5, 'feed-entry', ref('e')),
    ];
    expect((await nodeEntries.swarmEntries()).entries).toEqual([]);
    expect(probes).toEqual([]);
  });

  test('a pin the history does not know: listed when its root reads as a file or a folder of files', async () => {
    await manifest(ref('a'), ['press-catalogue.pdf'], 'press-catalogue.pdf');
    await manifest(ref('b'), ['index.html', 'css/site.css'], 'index.html');
    // No file in it, and no manifest at all: neither is an entry.
    await manifest(ref('c'), [], 'nothing.html');
    mockBee = beeWith([ref('a'), ref('b'), ref('c'), ref('d')]);
    const { entries } = await nodeEntries.swarmEntries();
    expect(entries).toEqual([
      {
        ref: ref('a'),
        reference: ref('a'),
        path: 'press-catalogue.pdf',
        address: `bzz://${ref('a')}/`,
        what: 'file',
        name: 'press-catalogue.pdf',
        origin: null,
        others: [],
        outside: true,
        added: null,
        size: null,
      },
      // A folder has no name of its own: its reference.
      expect.objectContaining({ ref: ref('b'), what: 'folder', name: ref('b'), path: '', outside: true }),
    ]);
    // A reference reads the same for ever: each root is read once.
    expect(probes).toHaveLength(4);
    await nodeEntries.swarmEntries();
    expect(probes).toHaveLength(4);
    // What did not read as a manifest may have been the node faltering: tried again later.
    jest.useFakeTimers({ now: Date.now() + 5 * 60 * 1000 });
    await manifest(ref('d'), ['found.txt']);
    expect((await nodeEntries.swarmEntries()).entries.map((e) => e.name)).toContain('found.txt');
    expect(probes).toHaveLength(5);
  });

  test('one file that its manifest does not serve at the root is a file, read by its path', async () => {
    // A folder of one file, with no index document: the root of it gives nothing.
    await manifest(ref('a'), ['notes/read me.md']);
    mockBee = beeWith([ref('a')]);
    expect((await nodeEntries.swarmEntries()).entries).toMatchObject([
      { what: 'file', name: 'notes/read me.md', path: 'notes/read me.md', reference: ref('a') },
    ]);
  });

  test('telling one file from several stops at the second file: a folder of thousands is not read whole', async () => {
    const paths = Array.from({ length: 3000 }, (_, i) => `dir${i % 40}/file-${i}.txt`);
    await manifest(ref('a'), paths, 'dir0/file-0.txt');
    mockBee = beeWith([ref('a')]);
    const saved = chunks.size;
    expect(saved).toBeGreaterThan(100);
    expect((await nodeEntries.swarmEntries()).entries).toMatchObject([{ what: 'folder', name: ref('a') }]);
    expect(chunkReads).toBeLessThan(20);
  });

  test('a root that is not read in time is not listed now, its read is ended, and it is asked again', async () => {
    jest.useFakeTimers();
    roots[ref('a')] = 'never';
    mockBee = beeWith([ref('a')]);
    const asked = nodeEntries.swarmEntries();
    await jest.advanceTimersByTimeAsync(3000);
    expect((await asked).entries).toEqual([]);
    // Nothing of the walk is left running on the node.
    expect(ended).toEqual([ref('a')]);
    await manifest(ref('a'), ['late.txt']);
    expect((await nodeEntries.swarmEntries()).entries).toMatchObject([{ name: 'late.txt' }]);
  });

  test('a name is the file’s own text: cleaned, and an empty one is the reference', async () => {
    mockBee = beeWith([ref('a'), ref('b')]);
    mockHistory = [publish(1, 'file', ref('a'), { name: ' zi‮ne\u0000.pdf ' }), publish(2, 'file', ref('b'), { name: '' })];
    expect((await nodeEntries.swarmEntries()).entries.map((e) => e.name)).toEqual(['zine.pdf', ref('b')]);
  });

  test('an encrypted publish keeps its key in the address, and is the pin of its first half', async () => {
    const full = ref('a') + ref('f');
    mockBee = beeWith([ref('a')]);
    mockHistory = [publish(1, 'file', full, { name: 'secret.txt' })];
    expect((await nodeEntries.swarmEntries()).entries[0]).toMatchObject({
      ref: ref('a'),
      // What the file is read by: the key is part of it.
      reference: full,
      address: `bzz://${full}/`,
    });
  });
});

describe('Delete on a Swarm entry', () => {
  test('unpins the reference on the node and touches nothing else', async () => {
    mockBee = beeWith([ref('a')]);
    expect(await nodeEntries.unpinSwarm(ref('A'))).toEqual({ ok: true });
    expect(mockBee.pin.remove).toHaveBeenCalledWith(ref('a'));
    expect(mockBee.file.downloadReadable).not.toHaveBeenCalled();
  });

  test('what is no reference is missing; a node that refuses is answered as not done', async () => {
    mockBee = beeWith([]);
    expect(await nodeEntries.unpinSwarm('nope')).toEqual({ ok: false, missing: true });
    expect(mockBee.pin.remove).not.toHaveBeenCalled();
    mockBee.pin.remove = jest.fn(async () => {
      throw new Error('not pinned');
    });
    expect(await nodeEntries.unpinSwarm(ref('a'))).toEqual({ ok: false, error: 'not pinned' });
    mockBee = null;
    expect(await nodeEntries.unpinSwarm(ref('a'))).toMatchObject({ ok: false });
  });
});

describe('the one file a Swarm entry is', () => {
  /** A file as the node streams it: `parts` one after another, counted as they are taken. */
  const file = (parts, extra = {}) => {
    const taken = { parts: 0 };
    let next = 0;
    const data = new ReadableStream(
      {
        pull(controller) {
          if (next >= parts.length) return controller.close();
          taken.parts++;
          controller.enqueue(Uint8Array.from(Buffer.from(parts[next++])));
          return undefined;
        },
      },
      { highWaterMark: 0 }
    );
    return { name: 'seed-list.json', contentType: 'application/json; charset=utf-8', data, taken, ...extra };
  };

  test('read from the node: its name, its content type, its bytes', async () => {
    mockBee = beeWith([ref('a')]);
    mockBee.file.downloadReadable = jest.fn(async () => file(['{"a"', ':1}']));
    const read = await nodeEntries.readSwarmFile(ref('A'));
    expect(mockBee.file.downloadReadable).toHaveBeenCalledWith(ref('a'), '', undefined, {
      signal: expect.any(AbortSignal),
    });
    expect(read).toEqual({ name: 'seed-list.json', type: 'application/json', bytes: Buffer.from('{"a":1}') });
  });

  test('an encrypted one by its whole reference; a file in a folder by its path, written as an address takes it', async () => {
    const whole = ref('a') + ref('f');
    mockBee = beeWith([ref('a')]);
    mockBee.file.downloadReadable = jest.fn(async () => file(['x']));
    await nodeEntries.readSwarmFile(whole);
    await nodeEntries.readSwarmFile(ref('a'), { path: 'notes/read me #1?.md' });
    expect(mockBee.file.downloadReadable.mock.calls.map((c) => [c[0], c[1]])).toEqual([
      [whole, ''],
      [ref('a'), 'notes/read%20me%20%231%3F.md'],
    ]);
  });

  test('larger than the caller takes: the read stops at the first byte past it, and the rest is never taken', async () => {
    mockBee = beeWith([ref('a')]);
    const large = file(Array.from({ length: 1000 }, () => '0123456789'));
    let asked = null;
    mockBee.file.downloadReadable = jest.fn(async (_ref, _path, _options, ask) => {
      asked = ask;
      return large;
    });
    expect(await nodeEntries.readSwarmFile(ref('a'), { cap: 25 })).toEqual({ tooLarge: true });
    expect(large.taken.parts).toBe(3);
    expect(asked.signal.aborted).toBe(true);
    mockBee.file.downloadReadable = jest.fn(async () => file(['123', '456']));
    expect(await nodeEntries.readSwarmFile(ref('a'), { cap: 6 })).toMatchObject({ bytes: Buffer.from('123456') });
  });

  test('a read that does not end is given up, and its request ended', async () => {
    jest.useFakeTimers();
    mockBee = beeWith([ref('a')]);
    let asked = null;
    mockBee.file.downloadReadable = jest.fn((_ref, _path, _options, ask) => {
      asked = ask;
      return new Promise(() => {});
    });
    const reading = nodeEntries.readSwarmFile(ref('a'), { ms: 5000 });
    await jest.advanceTimersByTimeAsync(4999);
    expect(asked.signal.aborted).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(await reading).toBeNull();
    expect(asked.signal.aborted).toBe(true);
  });

  test('no reference, no node, or a node that does not give it: null', async () => {
    expect(await nodeEntries.readSwarmFile('nope')).toBeNull();
    expect(await nodeEntries.readSwarmFile(ref('a'))).toBeNull();
    mockBee = beeWith([]);
    mockBee.file.downloadReadable = jest.fn(async () => {
      throw new Error('not found');
    });
    expect(await nodeEntries.readSwarmFile(ref('a'))).toBeNull();
  });
});

describe('the Radicle folder', () => {
  test('every repository the node seeds, once, with its own name where it has one', async () => {
    mockSeeded = async () => [
      { rid: 'rad:z1', name: 'heartwood', description: 'Radicle' },
      // A policy whose first fetch has not landed has no name yet.
      { rid: 'rad:z2' },
      { rid: 'rad:z1', name: 'again' },
      { name: 'no id' },
      null,
    ];
    expect(await nodeEntries.radicleEntries()).toEqual({
      running: true,
      entries: [
        { rid: 'rad:z1', name: 'heartwood' },
        { rid: 'rad:z2', name: null },
      ],
    });
  });

  test('a name is the repository’s own text: cleaned, and cut when long', async () => {
    mockSeeded = async () => [
      { rid: 'rad:z1', name: '  heart‮wood\u0000\n ' },
      { rid: 'rad:z2', name: 'n'.repeat(300) },
      { rid: 'rad:z3', name: ' ​\t' },
      { rid: 'rad:z4', name: 42 },
    ];
    expect((await nodeEntries.radicleEntries()).entries.map((e) => e.name)).toEqual([
      'heartwood',
      'n'.repeat(120),
      null,
      null,
    ]);
  });

  test('not running, off for the profile, or no answer: not running, and the node is not listed', async () => {
    let asked = 0;
    mockSeeded = async () => {
      asked += 1;
      return [{ rid: 'rad:z1' }];
    };
    for (const status of ['stopped', 'starting', 'error']) {
      mockRadicleStatus = status;
      expect(await nodeEntries.radicleEntries()).toEqual({ running: false, entries: [] });
    }
    mockRadicleStatus = 'running';
    mockRadicleOff = true;
    expect(await nodeEntries.radicleEntries()).toEqual({ running: false, entries: [] });
    expect(asked).toBe(0);
    mockRadicleOff = false;
    mockSeeded = async () => {
      throw new Error('repo listing failed');
    };
    expect(await nodeEntries.radicleEntries()).toEqual({ running: false, entries: [] });
    mockSeeded = async () => ({ error: 'no' });
    expect(await nodeEntries.radicleEntries()).toEqual({ running: false, entries: [] });
    jest.useFakeTimers();
    mockSeeded = () => new Promise(() => {});
    const pending = nodeEntries.radicleEntries();
    await jest.advanceTimersByTimeAsync(4000);
    expect(await pending).toEqual({ running: false, entries: [] });
  });
});
