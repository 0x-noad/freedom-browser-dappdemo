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
// What each reference's root reads as: a list of file paths, or a throw when it is no manifest.
let mockManifests = {};
const mockProbes = [];
jest.mock('@ethersphere/bee-js', () => ({
  MantarayNode: {
    unmarshal: async (bee, ref) => {
      mockProbes.push(ref);
      const paths = mockManifests[ref];
      if (paths === 'never') return new Promise(() => {});
      if (!paths) throw new Error('not a manifest');
      return {
        loadRecursively: async () => {},
        collect: () => paths.map((p) => ({ fullPathString: p })),
      };
    },
  },
}));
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
const beeWith = (pins, more = {}) => ({
  pin: { getAll: async () => pins.map(hex), remove: jest.fn(async () => {}) },
  file: { download: jest.fn() },
  ...more,
});

beforeEach(() => {
  nodeEntries._reset();
  mockBee = null;
  mockHistory = [];
  mockManifests = {};
  mockProbes.length = 0;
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
    for (const bad of ['', 'nope', ref('a').slice(1), `${ref('a')}00`, ref('g'), null, 7, {}])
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
    expect(mockProbes).toEqual([]);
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
    expect(mockProbes).toEqual([]);
  });

  test('a pin the history does not know: listed when its root reads as a file or a folder of files', async () => {
    mockBee = beeWith([ref('a'), ref('b'), ref('c'), ref('d')]);
    mockManifests = {
      [ref('a')]: ['/press-catalogue.pdf'],
      [ref('b')]: ['index.html', 'css/site.css'],
      // No file in it, and no manifest at all: neither is an entry.
      [ref('c')]: [],
    };
    const { entries } = await nodeEntries.swarmEntries();
    expect(entries).toEqual([
      {
        ref: ref('a'),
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
      expect.objectContaining({ ref: ref('b'), what: 'folder', name: ref('b'), outside: true }),
    ]);
    // A reference reads the same for ever: each root is read once.
    expect(mockProbes).toHaveLength(4);
    await nodeEntries.swarmEntries();
    expect(mockProbes).toHaveLength(4);
    // What did not read as a manifest may have been the node faltering: tried again later.
    jest.useFakeTimers({ now: Date.now() + 5 * 60 * 1000 });
    mockManifests[ref('d')] = ['found.txt'];
    expect((await nodeEntries.swarmEntries()).entries.map((e) => e.name)).toContain('found.txt');
    expect(mockProbes).toHaveLength(5);
  });

  test('a root that is not read in time is not listed now, and is asked again', async () => {
    jest.useFakeTimers();
    mockBee = beeWith([ref('a')]);
    mockManifests = { [ref('a')]: 'never' };
    const asked = nodeEntries.swarmEntries();
    await jest.advanceTimersByTimeAsync(3000);
    expect((await asked).entries).toEqual([]);
    mockManifests = { [ref('a')]: ['late.txt'] };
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
      address: `bzz://${full}/`,
    });
  });
});

describe('Delete on a Swarm entry', () => {
  test('unpins the reference on the node and touches nothing else', async () => {
    mockBee = beeWith([ref('a')]);
    expect(await nodeEntries.unpinSwarm(ref('A'))).toEqual({ ok: true });
    expect(mockBee.pin.remove).toHaveBeenCalledWith(ref('a'));
    expect(mockBee.file.download).not.toHaveBeenCalled();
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
  const file = (bytes, extra = {}) => ({
    name: 'seed-list.json',
    contentType: 'application/json; charset=utf-8',
    data: { toUint8Array: () => Uint8Array.from(Buffer.from(bytes)) },
    ...extra,
  });

  test('read from the node: its name, its content type, its bytes', async () => {
    mockBee = beeWith([ref('a')]);
    mockBee.file.download = jest.fn(async () => file('{"a":1}'));
    const read = await nodeEntries.readSwarmFile(ref('a'));
    expect(mockBee.file.download).toHaveBeenCalledWith(ref('a'));
    expect(read).toEqual({ name: 'seed-list.json', type: 'application/json', bytes: Buffer.from('{"a":1}') });
  });

  test('larger than the caller takes: answered as too large, with its size', async () => {
    mockBee = beeWith([ref('a')]);
    mockBee.file.download = jest.fn(async () => file('123456'));
    expect(await nodeEntries.readSwarmFile(ref('a'), { cap: 5 })).toEqual({ tooLarge: true, size: 6 });
    expect(await nodeEntries.readSwarmFile(ref('a'), { cap: 6 })).toMatchObject({ bytes: Buffer.from('123456') });
  });

  test('no reference, no node, or a node that does not give it: null', async () => {
    expect(await nodeEntries.readSwarmFile('nope')).toBeNull();
    expect(await nodeEntries.readSwarmFile(ref('a'))).toBeNull();
    mockBee = beeWith([]);
    mockBee.file.download = jest.fn(async () => {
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
