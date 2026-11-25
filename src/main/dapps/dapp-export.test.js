const path = require('path');
const fs = require('fs');
const os = require('os');
const { freshFolder, writeSafe, writeFiles, portableName } = require('./dapp-export');

let dir;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dapp-export-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const index = (d) => JSON.parse(fs.readFileSync(path.join(d, 'index.json'), 'utf8'));

test('names are made safe for any file system and never climb out of the folder', () => {
  expect(portableName('a/b:c')).toBe('a_b_c');
  expect(portableName('..')).toBe('_');
  expect(portableName('../../etc/passwd')).toBe('.._.._etc_passwd');
  expect(portableName('CON.txt')).toBe('_CON.txt');
  expect(portableName('trailing. ')).toBe('trailing_');
});

test('a fresh folder never reuses one that is there', () => {
  const a = freshFolder(dir, 'name.eth safe');
  fs.writeFileSync(path.join(a, 'mine.txt'), 'kept');
  const b = freshFolder(dir, 'name.eth safe');
  expect(path.basename(b)).toBe('name.eth safe (2)');
  expect(fs.readdirSync(a)).toEqual(['mine.txt']);
});

test('a safe: one file per key, index.json says which is which', () => {
  const value = (key, kind, text) => ({
    key,
    kind,
    size: text.length,
    mtime: 7,
    data: Buffer.from(text),
  });
  const n = writeSafe(dir, [
    value('a/b', 'bytes', 'one'),
    value('a:b', 'bytes', 'two'),
    value('index', 'json', '3'),
  ]);
  expect(n).toBe(3);
  const ix = index(dir);
  expect(ix).toEqual({
    'a_b': { key: 'a/b', kind: 'bytes', size: 3, date: 7 },
    'a_b (2)': { key: 'a:b', kind: 'bytes', size: 3, date: 7 },
    'index (2).json': { key: 'index', kind: 'json', size: 1, date: 7 },
  });
  expect(fs.readFileSync(path.join(dir, 'a_b (2)'), 'utf8')).toBe('two');
});

test('files: facts beside the bytes; one that is gone by then is left out', async () => {
  const file = (name, author, extra) => ({
    extra,
    read: async () =>
      name && {
        entry: { name, author, visibility: 'shared', type: 'text/plain', cid: `cid-${author}` },
        bytes: Buffer.from(author || 'held'),
      },
  });
  const n = await writeFiles(dir, [
    file('Notes.txt', 'a.eth'),
    file('notes.txt', 'b.eth'),
    file(null),
    file('p.txt', undefined, { previousBuildOf: 'a.eth' }),
  ]);
  expect(n).toBe(3);
  expect(index(dir)).toEqual({
    'Notes.txt': expect.objectContaining({ name: 'Notes.txt', author: 'a.eth' }),
    // Case alone does not tell two files apart on every disk.
    'notes (2).txt': expect.objectContaining({
      name: 'notes.txt',
      author: 'b.eth',
      visibility: 'shared',
      type: 'text/plain',
      cid: 'cid-b.eth',
    }),
    'p.txt': expect.objectContaining({ author: null, previousBuildOf: 'a.eth' }),
  });
  expect(fs.readFileSync(path.join(dir, 'notes (2).txt'), 'utf8')).toBe('b.eth');
});
