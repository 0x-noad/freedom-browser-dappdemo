// What freedom://files lists and how (SPEC.md §10.5; providers/files.md §9.3,
// providers/swarm.md §9.4, providers/radicle.md §9.3): the folders, the one
// flat list of a search or the Filter, who each row is from, where it is and
// what its menu holds. The view is a classic script the page loads; the
// model is pure, so it runs here without a document.

const view = require('../pages/scripts/files-view.js');

const ref = (c) => c.repeat(64);
const NOTES = 'fieldnotes.eth';
const WEATHER = 'weatherlog.eth';
const LAB = 'dev:lab:3000';
const dapps = new Map([
  [NOTES, { key: NOTES, name: 'Field Notes', icon: 'data:image/png;base64,AA' }],
  [WEATHER, { key: WEATHER, name: 'Weather Log' }],
  [LAB, { key: LAB, name: 'Prompt lab' }],
]);
const gone = {
  'smallpress.eth': { name: 'Small Press', removed: true },
  'old.eth': { name: null, removed: true },
  'press.example': { name: null, removed: false },
};
const who = { dapps, gone };

const file = (name, author, extra = {}) => ({
  name,
  author,
  realm: author.startsWith('dev:') ? 'dev' : 'web',
  visibility: 'shared',
  type: 'text/plain',
  size: 100,
  ctime: 1000,
  cid: `cid-${name}`,
  ...extra,
});
const verified = (c) => ({ publications: { swarm: { ref: ref(c), verified: true } } });
const reported = (c) => ({ publications: { swarm: { ref: ref(c), verified: false } } });

const items = [
  file('allotment-rota.txt', 'user', { ctime: 5000, size: 1400 }),
  file('planting-plan.md', 'agent', { ctime: 4000, size: 5200 }),
  file('zine.pdf', NOTES, { ...verified('a'), ctime: 3000, size: 1200000, type: 'application/pdf' }),
  file('map.png', NOTES, { ...reported('b'), ctime: 2000, size: 96000 }),
  file('journal.md', NOTES, { visibility: 'private', size: 350000 }),
  file('readings.csv', WEATHER, { visibility: 'private', size: 18000 }),
  file('scratch.txt', LAB, { visibility: 'private', size: 10 }),
];
const held = [
  { owner: NOTES, id: 'h1', realm: 'web', name: 'journal.md', type: 'text/markdown', size: 180000, ctime: 900 },
  { owner: NOTES, id: 'h2', realm: 'web', name: 'drafts.md', type: 'text/markdown', size: 32000, ctime: 800 },
  { owner: 'radio.eth', id: 'h3', realm: 'web', name: 'tape.txt', type: 'text/plain', size: 7, ctime: 700 },
];
const pin = (c, name, extra = {}) => ({
  ref: ref(c),
  address: `bzz://${ref(c)}/`,
  what: 'file',
  name,
  author: 'user',
  others: [],
  outside: false,
  realm: 'web',
  added: 100,
  size: 50,
  ...extra,
});
const nodes = {
  folders: [
    {
      provider: 'swarm',
      running: true,
      entries: [
        pin('a', 'zine.pdf', { author: NOTES, added: 3000, size: 1200000 }),
        pin('c', 'allotment-site', { what: 'folder' }),
        pin('d', 'seed-list.json', { author: 'agent', others: [NOTES, 'press.example'] }),
        pin('e', 'press-catalogue.pdf', { author: 'smallpress.eth' }),
        pin('f', ref('f'), { outside: true, added: null, size: null }),
        pin('9', 'lab.txt', { author: LAB, realm: 'dev' }),
      ],
    },
    {
      provider: 'radicle',
      running: true,
      entries: [
        { rid: 'rad:z1', name: 'heartwood', author: NOTES, realm: 'web' },
        { rid: 'rad:z2', name: null, author: 'user', realm: 'web' },
      ],
    },
  ],
  gone: {},
};
const rows = () => view.rowsOf({ items, held, nodes });
const names = (list) => list.map((row) => row.name);

describe('a Swarm reference as the node lists a pin', () => {
  test('its first 64 hexadecimal characters, lower case; anything else is none', () => {
    expect(view.refOf(ref('A'))).toBe(ref('a'));
    expect(view.refOf(`0x${ref('b')}`)).toBe(ref('b'));
    expect(view.refOf(ref('c') + ref('d'))).toBe(ref('c'));
    for (const bad of ['', 'nope', ref('a').slice(1), `${ref('a')}00`, ref('g'), null, undefined])
      expect(view.refOf(bad)).toBeNull();
  });
});

describe('the rows', () => {
  test('a file of the pool is in exactly one place: Shared, or its dApp’s', () => {
    const r = rows();
    expect(names(r.shared)).toEqual(['allotment-rota.txt', 'planting-plan.md', 'zine.pdf', 'map.png']);
    expect([...r.privateOf.keys()]).toEqual([NOTES, WEATHER, LAB]);
    expect(names(r.privateOf.get(NOTES))).toEqual(['journal.md']);
    // What a previous build left is listed apart, never among the dApp's own.
    expect([...r.heldOf.keys()]).toEqual([NOTES, 'radio.eth']);
    expect(names(r.heldOf.get(NOTES))).toEqual(['journal.md', 'drafts.md']);
    expect(r.heldOf.get(NOTES)[0]).toMatchObject({ kind: 'held', author: NOTES, size: 180000, added: 900, places: [] });
  });

  test('Location is the node that holds the entry now, and nothing else', () => {
    const r = rows();
    const places = Object.fromEntries(r.shared.map((row) => [row.name, row.places]));
    // The node holds the reference of the file's verified record.
    expect(places['zine.pdf']).toEqual([{ place: 'swarm', title: 'On Swarm' }]);
    // A dApp-reported record never produces an icon, and a file on no node has an empty cell.
    expect(places['map.png']).toEqual([]);
    expect(places['allotment-rota.txt']).toEqual([]);
    expect(r.privateOf.get(NOTES)[0].places).toEqual([]);
    expect(r.swarm.every((row) => row.places[0].place === 'swarm' && row.places[0].title === 'On Swarm')).toBe(true);
    expect(r.radicle[0].places).toEqual([{ place: 'radicle', title: 'On Radicle' }]);
  });

  test('a verified record whose reference the node no longer holds shows nothing', () => {
    const r = view.rowsOf({ items: [file('gone.txt', 'user', verified('7'))], nodes });
    expect(r.shared[0]).toMatchObject({ places: [], tied: false });
  });

  test('while the Swarm node is not running: the host’s own record, dimmed, with the node’s line', () => {
    const off = { folders: [{ provider: 'swarm', running: false, entries: [] }], gone: {} };
    const r = view.rowsOf({ items, held, nodes: off });
    const places = Object.fromEntries(r.shared.map((row) => [row.name, row.places]));
    expect(places['zine.pdf']).toEqual([{ place: 'swarm', title: 'Swarm node is not running', off: true }]);
    expect(places['map.png']).toEqual([]);
    expect(r.swarm).toEqual([]);
    expect(r.running).toEqual({ swarm: false, radicle: false });
  });

  test('before the nodes have answered nothing is drawn of them', () => {
    const r = view.rowsOf({ items, held });
    expect(r.shared.every((row) => row.places.length === 0)).toBe(true);
    expect(r.listed).toEqual({ swarm: false, radicle: false });
    expect(r.publishTo).toEqual({ swarm: false });
  });

  test('Publish to Swarm is offered while the node runs and Swarm is not unavailable', () => {
    const swarm = (extra) => view.rowsOf({ nodes: { folders: [{ provider: 'swarm', entries: [], ...extra }] } });
    expect(swarm({ running: true, available: true }).publishTo.swarm).toBe(true);
    expect(swarm({ running: true }).publishTo.swarm).toBe(true);
    expect(swarm({ running: false, available: true }).publishTo.swarm).toBe(false);
    // Its setting is off (SPEC §12.4), whatever the node answers.
    expect(swarm({ running: true, available: false }).publishTo.swarm).toBe(false);
    expect(rows().publishTo.swarm).toBe(true);
  });

  test('a pin knows the file it is the pin of; a repository is named by its own name, else its id', () => {
    const r = rows();
    const pins = Object.fromEntries(r.swarm.map((row) => [row.name, row]));
    expect(pins['zine.pdf']).toMatchObject({ kind: 'pin', tied: true, inShared: true, what: 'file' });
    expect(pins['seed-list.json']).toMatchObject({ tied: false, inShared: false, others: [NOTES, 'press.example'] });
    expect(pins['allotment-site']).toMatchObject({ what: 'folder', folder: true });
    expect(pins[ref('f')]).toMatchObject({ outside: true, size: null, added: null });
    expect(r.radicle.map((row) => [row.name, row.rid, row.author, row.folder])).toEqual([
      ['heartwood', 'rad:z1', NOTES, true],
      ['rad:z2', 'rad:z2', 'user', true],
    ]);
    // A repository has one seed record at most: its row names no others.
    expect(r.radicle.every((row) => !('others' in row))).toBe(true);
    // A private file's verified record ties the pin, but the pin is not one of a file in Shared.
    const priv = view.rowsOf({ items: [file('p.txt', NOTES, { visibility: 'private', ...verified('d') })], nodes });
    expect(priv.swarm.find((row) => row.ref === ref('d'))).toMatchObject({ tied: true, inShared: false });
  });
});

describe('the folders', () => {
  const nameOf = (key) => view.authorOf(key, who).name;
  const folders = () => view.foldersOf(rows(), { nameOf });

  test('Shared, each node the host has, then each dApp with private or held files, by name', () => {
    expect(folders().map((f) => [f.id, f.variant, f.name])).toEqual([
      ['shared', 'shared', 'Shared'],
      ['swarm', 'swarm', 'Swarm'],
      ['radicle', 'radicle', 'Radicle'],
      [`dapp:${NOTES}`, 'private', 'Field Notes'],
      [`dapp:${LAB}`, 'private', 'Prompt lab'],
      // A removed dApp's held files are still the user's to see: under its last name, else its key.
      ['dapp:radio.eth', 'private', 'radio.eth'],
      [`dapp:${WEATHER}`, 'private', 'Weather Log'],
    ]);
  });

  test('a folder’s row: the dApp for a dApp’s folder, a total size for Shared and a dApp’s, none for a node’s', () => {
    const byId = Object.fromEntries(folders().map((f) => [f.id, f]));
    expect(byId.shared).toMatchObject({ author: null, size: 1400 + 5200 + 1200000 + 96000 });
    expect(byId.swarm).toMatchObject({ author: null, size: null, note: null });
    expect(byId.radicle.size).toBeNull();
    // A dApp's folder counts what it holds from a previous build too.
    expect(byId[`dapp:${NOTES}`]).toMatchObject({ author: NOTES, realm: 'web', size: 350000 + 180000 + 32000 });
    expect(byId[`dapp:${LAB}`]).toMatchObject({ realm: 'dev', sub: null });
  });

  test('a dApp’s folder ends with its previous-build folder, the one folder inside another', () => {
    const byId = Object.fromEntries(folders().map((f) => [f.id, f]));
    expect(byId[`dapp:${NOTES}`].sub).toMatchObject({
      id: `held:${NOTES}`,
      variant: 'held',
      name: 'Field Notes (previous build)',
      author: NOTES,
      size: 212000,
    });
    expect(names(byId[`dapp:${NOTES}`].rows)).toEqual(['journal.md']);
    expect(names(byId[`dapp:${NOTES}`].sub.rows)).toEqual(['journal.md', 'drafts.md']);
    // Held files and no private file: the dApp still has its folder, whose size counts them.
    expect(byId['dapp:radio.eth']).toMatchObject({ rows: [], size: 7 });
    expect(byId['dapp:radio.eth'].sub.name).toBe('radio.eth (previous build)');
    expect(byId[`dapp:${WEATHER}`].sub).toBeNull();
  });

  test('a node that is not running is listed empty with its one line; one the answer lacks is not listed', () => {
    const off = {
      folders: [
        { provider: 'swarm', running: false, entries: [] },
        { provider: 'radicle', running: false, entries: [] },
      ],
    };
    const list = view.foldersOf(view.rowsOf({ items: [], nodes: off }));
    expect(list.map((f) => [f.id, f.note, f.rows.length])).toEqual([
      ['shared', null, 0],
      ['swarm', 'Swarm node is not running', 0],
      ['radicle', 'Radicle node is not running', 0],
    ]);
    const lacking = view.foldersOf(view.rowsOf({ items: [], nodes: { folders: [off.folders[1]] } }));
    expect(lacking.map((f) => f.id)).toEqual(['shared', 'radicle']);
    // Not asked yet: only Shared, which is always there.
    expect(view.foldersOf(view.rowsOf({})).map((f) => f.id)).toEqual(['shared']);
  });
});

describe('the flat list of a search or the Filter', () => {
  const flat = () => view.flatOf(rows());

  test('the entries of every folder; a pin tied to a Files entry is not listed apart', () => {
    const list = flat();
    expect(list.filter((row) => row.name === 'zine.pdf').map((row) => row.kind)).toEqual(['file']);
    expect(list.map((row) => row.kind)).toEqual([
      ...Array(4).fill('file'),
      ...Array(3).fill('file'),
      ...Array(3).fill('held'),
      ...Array(5).fill('pin'),
      'repo',
      'repo',
    ]);
  });

  test('the places: the two marks of Files, then the nodes', () => {
    expect(view.PLACES.map((p) => [p.id, p.label])).toEqual([
      ['shared', 'Files (shared)'],
      ['private', 'Files (private)'],
      ['swarm', 'Swarm'],
      ['radicle', 'Radicle'],
    ]);
    const inPlace = (place) => names(view.matching(flat(), { place }, who));
    expect(inPlace('shared')).toEqual(['allotment-rota.txt', 'planting-plan.md', 'zine.pdf', 'map.png']);
    // Files (private) matches a held file too.
    expect(inPlace('private')).toEqual([
      'journal.md',
      'readings.csv',
      'scratch.txt',
      'journal.md',
      'drafts.md',
      'tape.txt',
    ]);
    // The file that stands for its pin matches the Swarm place as well as its own.
    expect(inPlace('swarm')).toEqual([
      'zine.pdf',
      'allotment-site',
      'seed-list.json',
      'press-catalogue.pdf',
      ref('f'),
      'lab.txt',
    ]);
    expect(inPlace('radicle')).toEqual(['heartwood', 'rad:z2']);
    expect(inPlace('')).toHaveLength(flat().length);
  });

  test('an author and a place can be on together; the search reads names and authors', () => {
    const match = (f) => names(view.matching(flat(), f, who));
    expect(match({ author: NOTES })).toEqual(['zine.pdf', 'map.png', 'journal.md', 'journal.md', 'drafts.md', 'heartwood']);
    expect(match({ author: NOTES, place: 'private' })).toEqual(['journal.md', 'journal.md', 'drafts.md']);
    expect(match({ q: ' PDF ' })).toEqual(['zine.pdf', 'press-catalogue.pdf']);
    // By the author's name, by the cell's word, by a repository's id, by an address.
    expect(match({ q: 'weather' })).toEqual(['readings.csv']);
    expect(match({ q: 'agent' })).toEqual(['planting-plan.md', 'seed-list.json']);
    expect(match({ q: 'rad:z1' })).toEqual(['heartwood']);
    expect(match({ q: `bzz://${ref('c')}` })).toEqual(['allotment-site']);
    expect(match({ q: 'previous build' })).toEqual(['journal.md', 'drafts.md', 'tape.txt']);
    expect(match({ q: 'no such thing' })).toEqual([]);
  });

  test('the Filter’s authors: each dApp by name, then Agent, then User', () => {
    expect(view.authorOptions(flat(), '', who)).toEqual([
      { key: NOTES, label: 'Field Notes' },
      { key: LAB, label: 'Prompt lab' },
      { key: 'radio.eth', label: 'radio.eth (removed)' },
      { key: 'smallpress.eth', label: 'Small Press (removed)' },
      { key: WEATHER, label: 'Weather Log' },
      { key: 'agent', label: 'Agent' },
      { key: 'user', label: 'User' },
    ]);
    // The one that is on is listed even with no entry (the details page's link).
    expect(view.authorOptions([], 'nowhere.eth', who)).toEqual([{ key: 'nowhere.eth', label: 'nowhere.eth (removed)' }]);
    expect(view.authorOptions([], '', who)).toEqual([]);
  });
});

describe('who a row is from', () => {
  test('User, Agent, an added dApp, a removed one, a site that was never added', () => {
    expect(view.authorOf('user', who)).toEqual({ state: 'user', word: 'User', name: 'User' });
    expect(view.authorOf('agent', who)).toEqual({ state: 'agent', word: 'Agent', name: 'Agent' });
    expect(view.authorOf(NOTES, who)).toEqual({
      state: 'dapp',
      word: 'dApp',
      name: 'Field Notes',
      icon: 'data:image/png;base64,AA',
    });
    expect(view.authorOf('smallpress.eth', who)).toEqual({ state: 'removed', word: 'dApp', name: 'Small Press' });
    // No name was kept: its key.
    expect(view.authorOf('old.eth', who)).toMatchObject({ state: 'removed', name: 'old.eth' });
    expect(view.authorOf('press.example', who)).toEqual({ state: 'unknown', word: 'dApp', name: 'press.example' });
    // Main names nothing of it and the page has no dApp for it: it was one once.
    expect(view.authorOf('nowhere.eth', who)).toMatchObject({ state: 'removed', name: 'nowhere.eth' });
    // What main says of a key stands, whatever the page's own list still holds.
    expect(view.authorOf(NOTES, { dapps, gone: { [NOTES]: { name: 'Field Notes', removed: true } } }).state).toBe(
      'removed'
    );
  });

  test('the nodes’ answer is older than the files’: a dApp removed or added since reads as it is now', () => {
    const nodesSaid = {
      // Removed when the nodes were asked, added again since: an added dApp once more.
      [NOTES]: { name: 'Field Notes', removed: true },
      // Never added, and still not: a record of it without an answer to its sheet changes nothing.
      'press.example': { name: null, removed: false },
      'radio.example': { name: null, removed: false },
    };
    const filesSay = { 'smallpress.eth': { name: 'Small Press', removed: true } };
    const now = new Map([
      [NOTES, { ...dapps.get(NOTES), addedAt: 1764806400000 }],
      ['radio.example', { key: 'radio.example', name: 'Radio', addedAt: null }],
    ]);
    const gone = view.goneOf(nodesSaid, filesSay, now);
    expect(gone).toEqual({
      'press.example': { name: null, removed: false },
      'radio.example': { name: null, removed: false },
      'smallpress.eth': { name: 'Small Press', removed: true },
    });
    expect(view.authorOf(NOTES, { dapps: now, gone }).state).toBe('dapp');
    // Removed since the nodes were asked: the files' answer names it, by its last name.
    expect(view.authorLabel('smallpress.eth', { dapps: now, gone })).toBe('Small Press (removed)');
    expect(view.authorLabel('radio.example', { dapps: now, gone })).toBe('radio.example (not added)');
    // The files' answer is the one that stands where both speak of a key.
    expect(view.goneOf({ 'a.eth': { name: 'Old', removed: true } }, { 'a.eth': { name: 'New', removed: true } })).toEqual({
      'a.eth': { name: 'New', removed: true },
    });
    expect(view.goneOf(undefined, undefined)).toEqual({});
  });

  test('the tooltip: the dApp’s name, (DEV), (removed), (not added), Added outside Freedom, and the others', () => {
    const tip = (row) => view.authorTip({ others: [], ...row }, who);
    expect(tip({ author: NOTES, realm: 'web' })).toBe('Field Notes');
    expect(tip({ author: LAB, realm: 'dev' })).toBe('Prompt lab (DEV)');
    expect(tip({ author: 'smallpress.eth' })).toBe('Small Press (removed)');
    expect(tip({ author: 'old.eth' })).toBe('old.eth (removed)');
    expect(tip({ author: 'press.example' })).toBe('press.example (not added)');
    expect(tip({ author: 'user' })).toBe('');
    expect(tip({ author: 'agent' })).toBe('');
    expect(tip({ author: 'user', outside: true })).toBe('Added outside Freedom');
    // Several sources made one row: the first recorded, the others named.
    expect(tip({ author: 'agent', others: [NOTES, 'press.example', 'user'] })).toBe(
      'Also: Field Notes, press.example (not added), User'
    );
    expect(tip({ author: NOTES, realm: 'web', others: [WEATHER] })).toBe('Field Notes\nAlso: Weather Log');
  });
});

describe('the order', () => {
  const list = () => view.flatOf(rows());

  test('while no heading is chosen: repositories and folders of files first, then newest first', () => {
    const sorted = view.sortRows(list(), null, who);
    // A repository has no date: by name.
    expect(names(sorted).slice(0, 3)).toEqual(['allotment-site', 'heartwood', 'rad:z2']);
    expect(names(sorted).slice(3, 6)).toEqual(['allotment-rota.txt', 'planting-plan.md', 'zine.pdf']);
    // The list given is not reordered.
    expect(names(list()).slice(0, 2)).toEqual(['allotment-rota.txt', 'planting-plan.md']);
  });

  test('a heading orders everything together, either way', () => {
    const by = (sort) => names(view.sortRows(rows().shared, sort, who));
    expect(by({ by: 'name', dir: 1 })).toEqual(['allotment-rota.txt', 'map.png', 'planting-plan.md', 'zine.pdf']);
    expect(by({ by: 'name', dir: -1 })).toEqual(['zine.pdf', 'planting-plan.md', 'map.png', 'allotment-rota.txt']);
    expect(by({ by: 'size', dir: 1 })).toEqual(['allotment-rota.txt', 'planting-plan.md', 'map.png', 'zine.pdf']);
    expect(by({ by: 'date', dir: 1 })).toEqual(['map.png', 'zine.pdf', 'planting-plan.md', 'allotment-rota.txt']);
    // By the author's name: Agent, Field Notes (twice, by name), User.
    expect(by({ by: 'author', dir: 1 })).toEqual(['planting-plan.md', 'map.png', 'zine.pdf', 'allotment-rota.txt']);
    // What a node holds first.
    expect(by({ by: 'location', dir: 1 })[0]).toBe('zine.pdf');
    // What has no size sorts before the smallest.
    expect(names(view.sortRows(rows().swarm, { by: 'size', dir: 1 }, who))[0]).toBe(ref('f'));
  });
});

describe('a row’s menu', () => {
  const r = rows();
  const shared = Object.fromEntries(r.shared.map((row) => [row.name, row]));
  const pins = Object.fromEntries(r.swarm.map((row) => [row.name, row]));

  test('a file in Shared: Publish to Swarm unless the node holds it, Copy, Delete', () => {
    const on = { publishToSwarm: true };
    expect(view.menuOf(shared['allotment-rota.txt'], on)).toEqual(['publish', 'copy', 'delete']);
    expect(view.menuOf(shared['map.png'], on)).toEqual(['publish', 'copy', 'delete']);
    expect(view.menuOf(shared['zine.pdf'], on)).toEqual(['copy', 'delete']);
    // The verb is absent while Swarm is unavailable.
    expect(view.menuOf(shared['allotment-rota.txt'])).toEqual(['copy', 'delete']);
  });

  test('a file in a dApp’s folder: Copy to Shared, Copy, Delete, and no Publish to Swarm', () => {
    expect(view.menuOf(r.privateOf.get(NOTES)[0])).toEqual(['to-shared', 'copy', 'delete']);
    // Nothing of the development realm is copied to Shared.
    expect(view.menuOf(r.privateOf.get(LAB)[0])).toEqual(['copy', 'delete']);
  });

  test('a Swarm entry: Open, Copy to Shared for one file that is not already in Shared, Copy, Delete', () => {
    expect(view.menuOf(pins['seed-list.json'])).toEqual(['open', 'to-shared', 'copy', 'delete']);
    expect(view.menuOf(pins['zine.pdf'])).toEqual(['open', 'copy', 'delete']);
    expect(view.menuOf(pins['allotment-site'])).toEqual(['open', 'copy', 'delete']);
    expect(view.menuOf(pins['lab.txt'])).toEqual(['open', 'copy', 'delete']);
  });

  test('a repository: Open, Copy, Delete; a held file: Copy to Shared, Export, Delete and nothing else', () => {
    expect(view.menuOf(r.radicle[0])).toEqual(['open', 'copy', 'delete']);
    expect(view.menuOf(r.heldOf.get(NOTES)[0])).toEqual(['to-shared', 'export', 'delete']);
    expect(view.menuOf({ kind: 'held', realm: 'dev' })).toEqual(['export', 'delete']);
  });

  test('no menu holds an item that changes a mark', () => {
    const all = [...view.flatOf(r), ...r.swarm].flatMap((row) => view.menuOf(row, { publishToSwarm: true }));
    expect(new Set(all)).toEqual(new Set(['publish', 'to-shared', 'open', 'copy', 'export', 'delete']));
  });
});
