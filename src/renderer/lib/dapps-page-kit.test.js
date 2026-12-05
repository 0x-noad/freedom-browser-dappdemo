// The sums of the dApps pages' kit (pages/scripts/dapps-page-kit.js): the
// width of a usage bar, where the allowance's two arrows lead, where a
// row's menu goes, which icon a file gets, and the files list's order and
// Filter (a heading's three states, folders first, a pick in the menu). The
// kit is a classic script the pages load; these parts are pure, so they run
// here without a document.

const kit = require('../pages/scripts/dapps-page-kit.js');

const GB = 1024 ** 3;
const PRESETS = [1, 2, 4, 8].map((n) => n * GB);

describe('a usage bar (the Files tile of a details page)', () => {
  test('nothing used is no fill', () => {
    expect(kit.meterWidth(0, GB)).toBe('0');
    expect(kit.meterWidth(-1, GB)).toBe('0');
    expect(kit.meterWidth(NaN, GB)).toBe('0');
    expect(kit.meterWidth(10, 0)).toBe('0');
  });

  test('anything used is at least a sliver, and the share is not rounded to whole percents', () => {
    // 425 KB of 1 GB is 0.04%: it used to round to a bar of no width.
    expect(kit.meterWidth(425 * 1024, GB)).toBe('max(3px, 0.0405%)');
    expect(kit.meterWidth(20, GB)).toBe('max(3px, 0%)');
    expect(kit.meterWidth(GB / 3, GB)).toBe('max(3px, 33.3333%)');
    expect(kit.meterWidth(GB / 2, GB)).toBe('max(3px, 50%)');
  });

  test('more than the allowance is a full bar', () => {
    expect(kit.meterWidth(3 * GB, 2 * GB)).toBe('max(3px, 100%)');
  });
});

describe('one form of date and time (SPEC §10; `format.time`)', () => {
  const at = (y, month, d, h, m) => new Date(y, month, d, h, m).getTime();
  test('a date and time: the day, the month’s first three letters, the year, the 24-hour clock', () => {
    expect(kit.fmtTime(at(2026, 10, 2, 9, 30))).toBe('2 Nov 2026 09:30');
    expect(kit.fmtTime(at(2026, 8, 14, 0, 5))).toBe('14 Sep 2026 00:05');
    expect(kit.fmtTime(0)).toBe('');
    expect(kit.fmtTime(undefined)).toBe('');
  });

  test('a date alone: the day and month, with the year once it is another year’s', () => {
    const now = at(2026, 11, 5, 12, 0);
    expect(kit.fmtDay(at(2026, 10, 2, 9, 30), now)).toBe('2 Nov');
    expect(kit.fmtDay(at(2025, 10, 2, 9, 30), now)).toBe('2 Nov 2025');
    expect(kit.fmtDay(0, now)).toBe('');
  });
});

describe('the allowance arrows (providers/files.md §8.8)', () => {
  const steps = (current, cap = 8 * GB) => kit.allowanceSteps(current, PRESETS, cap);

  test('up is the next larger preset, down the next smaller', () => {
    expect(steps(2 * GB)).toEqual({ up: 4 * GB, down: 1 * GB });
    expect(steps(4 * GB)).toEqual({ up: 8 * GB, down: 2 * GB });
  });

  test('an arrow has nowhere to go at the end of the range', () => {
    expect(steps(1 * GB)).toEqual({ up: 2 * GB, down: null });
    expect(steps(8 * GB)).toEqual({ up: null, down: 4 * GB });
  });

  test('no preset above the pool cap is offered', () => {
    expect(steps(2 * GB, 4 * GB)).toEqual({ up: 4 * GB, down: 1 * GB });
    expect(steps(4 * GB, 4 * GB)).toEqual({ up: null, down: 2 * GB });
    // A cap that is no preset itself: the presets beneath it.
    expect(steps(4 * GB, 6 * GB)).toEqual({ up: null, down: 2 * GB });
    // An allowance left above a cap that was lowered since: only down, to the cap's presets.
    expect(steps(8 * GB, 4 * GB)).toEqual({ up: null, down: 4 * GB });
  });

  test('a figure that is no preset steps to the nearest one in each direction', () => {
    expect(steps(3 * GB)).toEqual({ up: 4 * GB, down: 2 * GB });
    expect(steps(1024)).toEqual({ up: 1 * GB, down: null });
    expect(steps(12 * GB, 16 * GB)).toEqual({ up: null, down: 8 * GB });
  });

  test('the presets are taken in order whatever order they come in', () => {
    expect(kit.allowanceSteps(2 * GB, [8 * GB, 1 * GB, 4 * GB, 2 * GB], 8 * GB)).toEqual({
      up: 4 * GB,
      down: 1 * GB,
    });
  });
});

describe('a row’s menu, placed against the window (freedom://files)', () => {
  const view = { width: 1000, height: 600 };
  const menu = { width: 200, height: 120 };
  const at = (trigger, opts) => kit.floatPosition(trigger, menu, view, opts);
  const row = (top, right = 980) => ({ top, bottom: top + 28, left: right - 28, right });

  test('under its button, its right edge on the button’s', () => {
    expect(at(row(100), { align: 'right' })).toEqual({ top: 134, left: 780 });
    expect(at(row(100))).toEqual({ top: 134, left: 952 - 160 });
  });

  test('above the button when there is no room beneath (the last rows of the table)', () => {
    // 560 + 28 + 6 + 120 runs past the window: 560 - 6 - 120.
    expect(at(row(560), { align: 'right' })).toEqual({ top: 434, left: 780 });
    // Exactly fits beneath: stays beneath.
    expect(at(row(438), { align: 'right' }).top).toBe(472);
  });

  test('beneath all the same when there is no room above either', () => {
    const short = { width: 1000, height: 150 };
    expect(kit.floatPosition(row(60), menu, short, { align: 'right' }).top).toBe(94);
  });

  test('never off the window’s left or right edge', () => {
    expect(at(row(100, 100), { align: 'right' }).left).toBe(8);
    expect(at({ top: 100, bottom: 128, left: 950, right: 978 }).left).toBe(792);
  });

  test('the places of the Filter and the Location column: one icon each, private in its own tone', () => {
    expect(kit.PLACES).toEqual({
      shared: { icon: 'folder', provider: 'files' },
      private: { icon: 'files-private', tone: 'private' },
      swarm: { icon: 'swarm', provider: 'swarm' },
      radicle: { icon: 'radicle', provider: 'radicle' },
    });
  });

  test('the folders of freedom://files: Shared plain, a node’s with its icon, a dApp’s with a padlock', () => {
    expect(kit.FOLDER_ICONS).toEqual({
      shared: { label: 'Shared' },
      swarm: { label: 'Swarm', badge: 'swarm' },
      radicle: { label: 'Radicle', badge: 'radicle' },
      private: { label: 'Files (private)', badge: 'lock' },
      held: { label: 'Previous build', badge: 'lock' },
    });
    // A badge is the specification's own icon or one of the kit's drawings.
    for (const { badge } of Object.values(kit.FOLDER_ICONS))
      if (badge) expect(Boolean(kit.SPEC_ICONS[badge] || kit.ICONS[badge])).toBe(true);
    // What the page's menus and its Author column draw.
    for (const id of ['twist', 'to-shared', 'unknown', 'trash', 'launch', 'copy', 'export'])
      expect([id, Array.isArray(kit.ICONS[id]) && kit.ICONS[id].length > 0]).toEqual([id, true]);
  });

  test('Swarm and Radicle have no drawing of this host’s: theirs are the specification’s files (SPEC §12.2)', () => {
    expect(kit.SPEC_ICONS).toEqual({
      swarm: 'providers/icons/swarm.svg',
      radicle: 'providers/icons/radicle.svg',
    });
    for (const id of Object.keys(kit.SPEC_ICONS)) expect(kit.ICONS[id]).toBeUndefined();
  });
});

describe('the icon of a file, from its type and its name (freedom://files)', () => {
  const kind = kit.fileKind;

  test('the media type decides, whatever the name ends in', () => {
    expect(kind('image/png', 'a.png')).toBe('image');
    expect(kind('image/svg+xml', 'logo.svg')).toBe('image');
    expect(kind('image/jpeg', 'report.pdf')).toBe('image');
    expect(kind('video/mp4', 'clip.mp4')).toBe('video');
    expect(kind('application/mp4', 'clip')).toBe('video');
    expect(kind('audio/mpeg', 'song.mp3')).toBe('audio');
    expect(kind('application/ogg', 'song')).toBe('audio');
    expect(kind('application/pdf', 'paper.pdf')).toBe('pdf');
    expect(kind('application/pdf', 'paper.txt')).toBe('pdf');
  });

  test('archives', () => {
    for (const type of [
      'application/zip',
      'application/gzip',
      'application/x-tar',
      'application/x-7z-compressed',
      'application/vnd.rar',
      'application/zstd',
    ])
      expect([type, kind(type, 'x')]).toEqual([type, 'archive']);
  });

  test('code and JSON, the structured suffixes and `text/x-<language>` included', () => {
    for (const type of [
      'application/json',
      'application/ld+json',
      'application/manifest+json',
      'application/javascript',
      'text/javascript',
      'text/html',
      'text/css',
      'application/xml',
      'application/atom+xml',
      'application/wasm',
      'application/x-sh',
      'text/x-python',
      'text/x-c',
    ])
      expect([type, kind(type, 'x')]).toEqual([type, 'code']);
  });

  test('text and Markdown documents', () => {
    for (const type of [
      'text/markdown',
      'text/x-markdown',
      'application/rtf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.oasis.opendocument.text',
    ])
      expect([type, kind(type, 'x')]).toEqual([type, 'text']);
  });

  test('spreadsheets and CSV', () => {
    for (const type of [
      'text/csv',
      'text/tab-separated-values',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.oasis.opendocument.spreadsheet',
    ])
      expect([type, kind(type, 'x')]).toEqual([type, 'sheet']);
  });

  test('a type’s parameters and its case are not part of it', () => {
    expect(kind('text/html; charset=utf-8', 'x')).toBe('code');
    expect(kind('Application/JSON', 'x')).toBe('code');
    expect(kind(' image/PNG ', 'x')).toBe('image');
    expect(kind('text/plain;charset=utf-8', 'notes')).toBe('text');
  });

  test('where the type says little, the name’s extension decides', () => {
    for (const type of ['', undefined, null, 'application/octet-stream', 'application/x-unknown']) {
      expect([type, kind(type, 'photo.JPG')]).toEqual([type, 'image']);
      expect([type, kind(type, 'film.webm')]).toEqual([type, 'video']);
      expect([type, kind(type, 'song.flac')]).toEqual([type, 'audio']);
      expect([type, kind(type, 'paper.pdf')]).toEqual([type, 'pdf']);
      expect([type, kind(type, 'backup.tar.gz')]).toEqual([type, 'archive']);
      expect([type, kind(type, 'data.json')]).toEqual([type, 'code']);
      expect([type, kind(type, 'README.md')]).toEqual([type, 'text']);
      expect([type, kind(type, 'table.csv')]).toEqual([type, 'sheet']);
    }
  });

  test('plain text is refined by a name that ends as a kind of text, and stays text otherwise', () => {
    expect(kind('text/plain', 'notes.txt')).toBe('text');
    expect(kind('text/plain', 'README.md')).toBe('text');
    expect(kind('text/plain', 'app.js')).toBe('code');
    expect(kind('text/plain', 'data.json')).toBe('code');
    expect(kind('text/plain', 'table.csv')).toBe('sheet');
    expect(kind('text/plain', 'notes')).toBe('text');
    // The content is text, whatever the name claims.
    expect(kind('text/plain', 'photo.png')).toBe('text');
    expect(kind('text/plain', 'bundle.zip')).toBe('text');
    // Any other text type of no family is a document.
    expect(kind('text/vcard', 'me.vcf')).toBe('text');
  });

  test('anything else is a generic file', () => {
    expect(kind('application/octet-stream', 'blob.bin')).toBe('file');
    expect(kind('', 'no-extension')).toBe('file');
    expect(kind('', '')).toBe('file');
    expect(kind(undefined, undefined)).toBe('file');
    expect(kind('application/x-something', 'a.unknownext')).toBe('file');
    // A dot-file has no extension, and a trailing dot names none.
    expect(kind('', '.json')).toBe('file');
    expect(kind('', 'name.')).toBe('file');
  });

  test('a file is never a folder, and every kind it can be has an icon drawn in the kit', () => {
    const kinds = new Set(Object.keys(kit.FILE_KINDS));
    expect([...kinds].sort()).toEqual(
      [
        'archive',
        'audio',
        'code',
        'file',
        'folder',
        'image',
        'pdf',
        'sheet',
        'text',
        'video',
      ].sort()
    );
    const seen = new Set(
      [
        ['image/png', 'a'],
        ['video/mp4', 'a'],
        ['audio/ogg', 'a'],
        ['application/pdf', 'a'],
        ['application/zip', 'a'],
        ['application/json', 'a'],
        ['text/plain', 'a'],
        ['text/csv', 'a'],
        ['', 'a'],
        ['', 'folder'],
        ['inode/directory', 'folder'],
      ].map(([type, name]) => kind(type, name))
    );
    expect(seen.has('folder')).toBe(false);
    for (const k of seen) expect(kinds.has(k)).toBe(true);
    expect(seen.size).toBe(kinds.size - 1);
    // Each family's icon is one of the kit's drawings, in its stroke style
    // (shapes on the 24-unit grid, no fill of their own), and no two share one.
    const drawn = new Set();
    for (const [id, { icon, label }] of Object.entries(kit.FILE_KINDS)) {
      const shapes = kit.ICONS[icon];
      expect([id, Array.isArray(shapes) && shapes.length > 0]).toEqual([id, true]);
      for (const [tag, attrs] of shapes) {
        expect(['path', 'rect', 'circle']).toContain(tag);
        expect(attrs).not.toHaveProperty('fill');
        expect(attrs).not.toHaveProperty('stroke');
      }
      drawn.add(JSON.stringify(shapes));
      expect(label).toMatch(/\S/);
    }
    expect(drawn.size).toBe(kinds.size);
  });
});

describe('a click on a column heading (freedom://files)', () => {
  test('ascending, then descending, then no sort at all', () => {
    const first = kit.nextSort(null, 'name');
    expect(first).toEqual({ by: 'name', dir: 1 });
    const second = kit.nextSort(first, 'name');
    expect(second).toEqual({ by: 'name', dir: -1 });
    expect(kit.nextSort(second, 'name')).toBeNull();
  });

  test('a fourth click starts over', () => {
    let sort = null;
    const seen = [];
    for (let i = 0; i < 7; i++) {
      sort = kit.nextSort(sort, 'size');
      seen.push(sort ? sort.dir : 0);
    }
    expect(seen).toEqual([1, -1, 0, 1, -1, 0, 1]);
  });

  test('another heading starts ascending, whatever the first one was at', () => {
    expect(kit.nextSort({ by: 'name', dir: 1 }, 'date')).toEqual({ by: 'date', dir: 1 });
    expect(kit.nextSort({ by: 'name', dir: -1 }, 'date')).toEqual({ by: 'date', dir: 1 });
  });

  test('the sort it is given is left as it was', () => {
    const current = Object.freeze({ by: 'name', dir: 1 });
    expect(kit.nextSort(current, 'name')).not.toBe(current);
    expect(current).toEqual({ by: 'name', dir: 1 });
  });
});

describe('a pick in the Filter menu (freedom://files)', () => {
  const none = { author: '', place: '' };

  test('an author and a place are set apart, and can be on together', () => {
    const byAuthor = kit.pickFilter(none, 'author:user');
    expect(byAuthor).toEqual({ author: 'user', place: '' });
    expect(kit.pickFilter(byAuthor, 'place:private')).toEqual({ author: 'user', place: 'private' });
    expect(kit.pickFilter(none, 'place:device')).toEqual({ author: '', place: 'device' });
  });

  test('each group is single-choice: another item of a group takes the first one’s place', () => {
    const both = { author: 'user', place: 'private' };
    expect(kit.pickFilter(both, 'author:agent')).toEqual({ author: 'agent', place: 'private' });
    expect(kit.pickFilter(both, 'place:swarm')).toEqual({ author: 'user', place: 'swarm' });
  });

  test('the item that is already on clears its own group and leaves the other', () => {
    const both = { author: 'user', place: 'private' };
    expect(kit.pickFilter(both, 'author:user')).toEqual({ author: '', place: 'private' });
    expect(kit.pickFilter(both, 'place:private')).toEqual({ author: 'user', place: '' });
  });

  test('All clears both', () => {
    expect(kit.pickFilter({ author: 'user', place: 'private' }, '')).toEqual(none);
    expect(kit.pickFilter(none, '')).toEqual(none);
  });

  test('a dApp’s key keeps its own colons', () => {
    expect(kit.pickFilter(none, 'author:dev:files:4173').author).toBe('dev:files:4173');
    expect(kit.pickFilter(none, 'author:ipfs://bafy').author).toBe('ipfs://bafy');
    expect(
      kit.pickFilter({ author: 'dev:files:4173', place: '' }, 'author:dev:files:4173').author
    ).toBe('');
  });

  test('a value of neither group changes nothing', () => {
    expect(kit.pickFilter({ author: 'user', place: 'swarm' }, 'kind:image')).toEqual({
      author: 'user',
      place: 'swarm',
    });
  });
});

describe('who a file is from, when it is no dApp’s (freedom://files)', () => {
  const fs = require('fs');
  const path = require('path');

  test('the Agent’s icon is the chrome’s own Agent glyph, path for path', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    const button = html.slice(html.indexOf('id="agent-toggle-btn"'));
    const svg = button.slice(button.indexOf('<svg'), button.indexOf('</svg>'));
    const chrome = [...svg.matchAll(/<path d="([^"]+)"/g)].map((m) => m[1]);
    expect(chrome).toHaveLength(3);
    expect(kit.ICONS.agent.map(([tag, attrs]) => [tag, attrs.d])).toEqual(
      chrome.map((d) => ['path', d])
    );
  });

  test('the user’s icon is a person, in the kit’s stroke style', () => {
    expect(kit.ICONS.user.map(([tag]) => tag)).toEqual(['circle', 'path']);
    for (const [, attrs] of kit.ICONS.user) {
      expect(attrs).not.toHaveProperty('fill');
      expect(attrs).not.toHaveProperty('stroke');
    }
  });
});
