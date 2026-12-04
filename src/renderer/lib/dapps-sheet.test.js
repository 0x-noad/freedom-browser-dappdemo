'use strict';

// The parts of a dApps sheet (lib/dapps-sheet.js), built against a small
// stand-in for the DOM: the renderer suite runs without jsdom.

class FakeNode {
  constructor() {
    this.children = [];
  }
}

class FakeText extends FakeNode {
  constructor(text) {
    super();
    this.text = String(text);
  }
  get textContent() {
    return this.text;
  }
}

/** `tag.class[data-x="v"][type="range"]`: one compound selector, as the module and these tests use. */
function matcher(selector) {
  const tag = /^[a-z]+/i.exec(selector)?.[0] || null;
  const classes = [...selector.matchAll(/\.([\w-]+)/g)].map((m) => m[1]);
  const attrs = [...selector.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)].map((m) => [m[1], m[2]]);
  return (node) =>
    node instanceof FakeElement &&
    (!tag || node.tag === tag) &&
    classes.every((c) => node.classList.contains(c)) &&
    attrs.every(([name, value]) => {
      const actual = name.startsWith('data-')
        ? node.dataset[name.slice(5).replace(/-(\w)/g, (_, c) => c.toUpperCase())]
        : (node.attrs[name] ?? node[name]);
      return actual !== undefined && (value === undefined || String(actual) === value);
    });
}

class FakeElement extends FakeNode {
  constructor(tag) {
    super();
    this.tag = tag;
    this.className = '';
    this.dataset = {};
    this.attrs = {};
    this.style = {};
    this.listeners = {};
    this.hidden = false;
    const el = this;
    this.classList = {
      contains: (c) => el.className.split(/\s+/).includes(c),
      add: (c) => {
        if (!el.classList.contains(c)) el.className = `${el.className} ${c}`.trim();
      },
      remove: (c) => {
        el.className = el.className
          .split(/\s+/)
          .filter((x) => x !== c)
          .join(' ');
      },
      toggle: (c, on) => (on ? el.classList.add(c) : el.classList.remove(c)),
    };
  }
  get textContent() {
    return this.children.map((c) => c.textContent).join('');
  }
  set textContent(text) {
    this.children = text === '' ? [] : [new FakeText(text)];
  }
  setAttribute(name, value) {
    this.attrs[name] = String(value);
  }
  getAttribute(name) {
    return this.attrs[name] ?? null;
  }
  appendChild(child) {
    this.children.push(child);
    return child;
  }
  append(...nodes) {
    for (const n of nodes) this.children.push(n instanceof FakeNode ? n : new FakeText(n));
  }
  addEventListener(type, fn) {
    (this.listeners[type] ||= []).push(fn);
  }
  dispatchEvent(event) {
    for (const fn of this.listeners[event.type] || []) fn(event);
  }
  click() {
    if (this.disabled) return;
    if (this.tag === 'input' && this.type === 'checkbox') this.checked = !this.checked;
    this.dispatchEvent({ type: 'click' });
  }
  querySelectorAll(selector) {
    const matches = matcher(selector);
    const out = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (matches(child)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}

global.Node = FakeNode;
global.document = {
  createElement: (tag) => new FakeElement(tag),
  createElementNS: (_ns, tag) => new FakeElement(tag),
  createTextNode: (text) => new FakeText(text),
};

const {
  compactBytes,
  providerTag,
  richText,
  fillWords,
  permRow,
  permList,
  readToggles,
  kvTable,
  releaseNote,
  warnBox,
  allowanceSlider,
  removeTable,
  readRemoveOptions,
  meterWidth,
} = require('./dapps-sheet.js');

const { prompts } = require('../../main/dapps/registry.json');
const storageWords = prompts.find((p) => p.kind === 'storage');

afterAll(() => {
  delete global.Node;
  delete global.document;
});

const row = (over = {}) => ({
  id: 'files:own',
  provider: 'files',
  providerName: 'Files',
  label: 'Store files on this device',
  why: 'Saves your notes.',
  disclosure: 'Files this dApp stores go in your shared folder.',
  on: true,
  locked: false,
  ...over,
});
const OTHER = row({
  id: 'nostr:relay',
  provider: 'nostr',
  providerName: 'Other',
  other: true,
  label: 'nostr:relay',
  why: 'Posts drawings.',
  disclosure: 'The installed version of Freedom does not support the “nostr” provider.',
  on: false,
  locked: true,
});

describe('the parts of a dApps sheet', () => {
  test('a size is short: whole figures bare, one decimal below ten', () => {
    expect(compactBytes(0)).toBe('0 B');
    expect(compactBytes(1015)).toBe('1015 B');
    expect(compactBytes(1024)).toBe('1 KB');
    expect(compactBytes(4711)).toBe('4.6 KB');
    expect(compactBytes(310 * 1024 * 1024)).toBe('310 MB');
    expect(compactBytes(757 * 1024 + 300)).toBe('757 KB');
    expect(compactBytes(1024 * 1024 * 1024 - 1)).toBe('1 GB');
    expect(compactBytes(8 * 1024 ** 3)).toBe('8 GB');
    expect(compactBytes(NaN)).toBe('–');
  });

  test('a usage bar: nothing used is no fill, anything used is at least a sliver, never a whole percent', () => {
    const GB = 1024 ** 3;
    expect(meterWidth(0, 8 * GB)).toBe('0');
    expect(meterWidth(425 * 1024, 8 * GB)).toBe('max(3px, 0.0051%)');
    expect(meterWidth(1, 8 * GB)).toBe('max(3px, 0%)');
    expect(meterWidth(3 * GB, 8 * GB)).toBe('max(3px, 37.5%)');
    expect(meterWidth(9 * GB, 8 * GB)).toBe('max(3px, 100%)');
    // No cap, or figures that are not numbers: no fill.
    expect(meterWidth(5, 0)).toBe('0');
    expect(meterWidth(undefined, 8 * GB)).toBe('0');
  });

  test('a provider is a tag with its icon; one this host does not have is Other', () => {
    const tag = providerTag('safe', 'Safe');
    expect(tag.dataset.provider).toBe('safe');
    expect(tag.textContent).toBe('Safe');
    expect(tag.querySelector('svg')).not.toBeNull();
    expect(providerTag('nostr', 'Other').dataset.provider).toBe('other');
    expect(providerTag('nostr', 'Other').querySelector('svg')).not.toBeNull();
  });

  test('Swarm and Radicle are marked with the specification’s icon files, not a drawing of this host’s (SPEC §12.2)', () => {
    for (const [id, name] of [
      ['swarm', 'Swarm'],
      ['radicle', 'Radicle'],
    ]) {
      const tag = providerTag(id, name);
      expect(tag.dataset.provider).toBe(id);
      expect(tag.textContent).toBe(name);
      // An image of the file: nothing of it is redrawn, so nothing can be recoloured.
      expect(tag.querySelector('svg')).toBeNull();
      const img = tag.querySelector('img');
      expect(img.src).toBe(`assets/dapps/providers/icons/${id}.svg`);
      expect(img.alt).toBe('');
      expect(img.dataset.icon).toBe(id);
    }
  });

  test('a permission row: the tag, the words, an (i) that opens its note, the reason, a toggle on', () => {
    const r = permRow(row());
    expect(r.dataset.id).toBe('files:own');
    expect(r.querySelector('.dapps-provider').textContent).toBe('Files');
    expect(r.querySelector('.dapps-perm-text').textContent).toBe('Store files on this devicei');
    expect(r.querySelector('.dapps-perm-why').textContent).toBe('Saves your notes.');
    const toggle = r.querySelector('input[data-role="grant"]');
    expect(toggle.checked).toBe(true);
    expect(toggle.disabled).toBe(false);
    // No always-allow anywhere on a sheet: the toggle is the row's one control.
    expect(r.querySelectorAll('input')).toHaveLength(1);
    const info = r.querySelector('.dapps-info');
    const note = r.querySelector('.dapps-note');
    expect(note.hidden).toBe(true);
    info.click();
    expect(note.hidden).toBe(false);
    expect(info.getAttribute('aria-expanded')).toBe('true');
    expect(note.textContent).toBe('Files this dApp stores go in your shared folder.');
  });

  test('a held row is listed without the reason; a row no longer held is struck, with no toggle', () => {
    expect(permRow(row(), { why: false }).querySelector('.dapps-perm-why')).toBeNull();
    const gone = permRow(row(), { gone: true });
    expect(gone.querySelector('s').textContent).toBe('Store files on this device');
    expect(gone.querySelector('input')).toBeNull();
    expect(gone.querySelector('.dapps-info')).toBeNull();
  });

  test('a row of an unknown provider: tagged Other, the capability name, only its toggle disabled', () => {
    const r = permRow(OTHER);
    expect(r.dataset.other).toBe('true');
    expect(r.querySelector('.dapps-provider').dataset.provider).toBe('other');
    expect(r.querySelector('code').textContent).toBe('nostr:relay');
    expect(r.querySelector('.dapps-perm-why')).toBeNull();
    const toggle = r.querySelector('input[data-role="grant"]');
    expect(toggle.checked).toBe(false);
    expect(toggle.disabled).toBe(true);
    // The (i) still opens: the row is not dimmed as a whole.
    expect(r.querySelector('.dapps-info').disabled).toBeFalsy();
    r.querySelector('.dapps-info').click();
    expect(r.querySelector('.dapps-note').hidden).toBe(false);
  });

  test('the answer is every live toggle; a locked row is not answered for', () => {
    const box = document.createElement('div');
    box.append(
      ...permList('requested', 'Requested permissions', [row(), row({ id: 'files:read' }), OTHER])
    );
    box.querySelector('[data-id="files:read"]').querySelector('input').click();
    expect(readToggles(box)).toEqual([
      { id: 'files:own', ticked: true },
      { id: 'files:read', ticked: false },
    ]);
    expect(box.querySelector('.dapps-sheet-heading').textContent).toBe('Requested permissions');
  });

  test('a list heading can carry a tag', () => {
    const [heading] = permList('requested', 'Requested permissions', [row()], {
      tag: { text: 'new', kind: 'new' },
    });
    expect(heading.querySelector('.dapps-tag').textContent).toBe('new');
    expect(heading.querySelector('.dapps-tag').dataset.kind).toBe('new');
  });

  test('a table skips empty rows and opens the note of an (i) inside its own row', () => {
    const out = kvTable([
      { label: 'Provider', value: providerTag('safe', 'Safe') },
      {
        label: 'Action',
        value: 'Write a value',
        sub: '*with Freedom Agent in control',
        info: 'Only the size.',
        infoOn: 'value',
      },
      { label: 'Type', value: null },
      { label: 'Size', value: '1.2 KB' },
    ]);
    expect(out).toHaveLength(1);
    const [table] = out;
    const rows = table.querySelectorAll('.dapps-kv-row');
    expect(rows.map((r) => r.textContent)).toEqual([
      'ProviderSafe',
      'ActionWrite a valuei*with Freedom Agent in controlOnly the size.',
      'Size1.2 KB',
    ]);
    // Only the Action row is set apart.
    expect(rows.map((r) => r.classList.contains('action'))).toEqual([false, true, false]);
    expect(rows[1].querySelector('.dapps-kv-sub').textContent).toBe(
      '*with Freedom Agent in control'
    );
    const note = rows[1].querySelector('.dapps-note');
    expect(table.querySelector('.dapps-kv-value').querySelector('.dapps-info')).toBeNull();
    expect(
      table.querySelectorAll('.dapps-kv-value')[1].querySelector('.dapps-info')
    ).not.toBeNull();
    expect(note.hidden).toBe(true);
    expect(note.textContent).toBe('Only the size.');
  });

  test('a warning box: one sentence with its sign, or a sign for each', () => {
    const one = warnBox('Deleted data cannot be recovered.');
    expect(one.dataset.kind).toBe('amber');
    expect(one.querySelectorAll('svg')).toHaveLength(1);
    const two = warnBox(['This dApp is not signed by its author.', 'Requires Freedom Browser v0.8.8^'], {
      kind: 'red',
    });
    expect(two.dataset.kind).toBe('red');
    expect(two.querySelectorAll('.dapps-warn-line').map((l) => l.textContent)).toEqual([
      'This dApp is not signed by its author.',
      'Requires Freedom Browser v0.8.8^',
    ]);
  });

  test('registry text: `code`, **bold** and {braces} filled in', () => {
    const nodes = richText('Files are `shared` **while held**, then not.');
    expect(nodes.map((n) => [n.tag || 'text', n.textContent])).toEqual([
      ['text', 'Files are '],
      ['code', 'shared'],
      ['text', ' '],
      ['b', 'while held'],
      ['text', ', then not.'],
    ]);
    expect(
      fillWords('First {shown} of {total} characters.', { shown: '2,000', total: '4,612' })
    ).toBe('First 2,000 of 4,612 characters.');
    // A figure nothing was given for stays as written.
    expect(fillWords('needs {size}')).toBe('needs {size}');
  });

  test('the allowance slider starts from the current allowance and offers what main named', () => {
    const GiB = 1024 ** 3;
    const heard = [];
    const slider = allowanceSlider({
      current: GiB,
      stops: [2 * GiB, 4 * GiB, 8 * GiB],
      cap: 8 * GiB,
      needed: 1.2 * GiB,
      format: compactBytes,
      // The storage prompt's words, from the registry (main sends them).
      words: storageWords,
      onChange: (bytes) => heard.push(bytes),
    });
    const input = slider.querySelector('input[type="range"]');
    expect([input.min, input.max, input.value]).toEqual(['0', '3', '1']);
    expect(slider.querySelector('.dapps-slider-value').textContent).toBe('2 GB');
    expect(slider.querySelector('.dapps-slider-sub').textContent).toBe('needs 1.2 GB');
    expect(slider.querySelector('.dapps-slider-ticks').children.map((t) => t.textContent)).toEqual([
      '1 GBcurrent',
      '2 GB',
      '4 GB',
      '8 GBmax',
    ]);
    input.value = '3';
    input.dispatchEvent({ type: 'input' });
    // At rest on the current allowance there is nothing to allow.
    input.value = '0';
    input.dispatchEvent({ type: 'input' });
    expect(heard).toEqual([2 * GiB, 8 * GiB, null]);
  });

  test('the Remove dApp table: the action, then what is deleted; what always goes is ticked and locked', () => {
    const table = removeTable(
      [
        {
          id: 'safe',
          provider: 'safe',
          providerName: 'Safe',
          count: 14,
          unit: 'key',
          bytes: 1258291,
          on: true,
          locked: true,
        },
        {
          id: 'private',
          provider: 'files',
          providerName: 'Files',
          count: 1,
          unit: 'private file',
          bytes: 60 * 1024 * 1024,
          on: true,
          locked: true,
        },
        {
          id: 'previous-build',
          provider: 'files',
          providerName: 'Files',
          label: 'Previous build',
          bytes: 2 * 1024 * 1024,
          on: true,
          locked: true,
        },
        {
          id: 'shared',
          provider: 'files',
          providerName: 'Files',
          count: 12,
          unit: 'shared file',
          bytes: 26 * 1024 * 1024,
          option: 'removeShared',
          on: false,
          locked: false,
        },
        {
          id: 'seeds',
          provider: 'radicle',
          providerName: 'Radicle',
          count: 2,
          unit: 'seeded repo',
          option: 'unseed',
          on: false,
          locked: false,
        },
      ],
      { format: compactBytes }
    );
    const rows = table.querySelectorAll('.dapps-kv-row');
    expect(rows.map((r) => r.textContent)).toEqual([
      'ActionDelete dApp & dataiPrivate files and Safe entries are deleted by default; choose what else to delete from below.',
      'Safe14 keys1.2 MB',
      'Files1 private file60 MB',
      'FilesPrevious build2 MB',
      'Files12 shared files26 MB',
      'Radicle2 seeded repos',
    ]);
    const boxes = table.querySelectorAll('input[type="checkbox"]');
    expect(boxes.map((b) => [b.checked, b.disabled])).toEqual([
      [true, true],
      [true, true],
      [true, true],
      [false, false],
      [false, false],
    ]);
    expect(readRemoveOptions(table)).toEqual({ removeShared: false, unseed: false });
    table.querySelector('[data-test="dapp-remove-shared"]').click();
    expect(readRemoveOptions(table)).toEqual({ removeShared: true, unseed: false });
  });
});

describe('a build’s release note (SPEC §5.3, §5.7)', () => {
  const draw = (note, opts) => {
    const [heading, box] = releaseNote(note, opts);
    return { heading, box, one: (test) => box.querySelector(`[data-test="${test}"]`) };
  };

  test('the host’s heading, then the author’s words as plain text with their line breaks', () => {
    const text = 'Fixes the export.\nSee <b>https://example.org</b> for more.';
    const { heading, box, one } = draw({ heading: 'From the author', text });
    expect(heading.textContent).toBe('From the author');
    const words = one('dapp-release-note-text');
    // Plain text: one text node, nothing read as markup, no address made a link.
    expect(words.textContent).toBe(text);
    expect(words.children).toHaveLength(1);
    expect(words.classList.contains('dapps-author-text')).toBe(true);
    expect(box.querySelectorAll('a')).toEqual([]);
    // No address, no cut, no line of the host's: nothing else in the box.
    expect(box.querySelectorAll('button')).toEqual([]);
    expect(one('dapp-release-note-caution')).toBeNull();
  });

  test('the address is shown in full and opens on a click, not before', () => {
    const url = `https://example.org/${'release-notes/'.repeat(12)}2`;
    const onOpen = jest.fn();
    const { one } = draw({ heading: 'From the author', text: 'Notes.', url }, { onOpen });
    const link = one('dapp-release-note-url');
    expect(link.textContent).toBe(url);
    expect(onOpen).not.toHaveBeenCalled();
    link.click();
    expect(onOpen.mock.calls).toEqual([[url]]);
  });

  test('on the signing-key warning the host’s own line follows the note', () => {
    const { heading, box, one } = draw({
      heading: 'From the new signer',
      text: 'We rotated our key.',
      caution: 'Freedom cannot confirm this is the same author.',
    });
    expect(heading.textContent).toBe('From the new signer');
    expect(box.children.map((c) => c.dataset.test)).toEqual([
      'dapp-release-note-text',
      'dapp-release-note-caution',
    ]);
    expect(one('dapp-release-note-caution').textContent).toBe(
      'Freedom cannot confirm this is the same author.'
    );
    // The host's line is not set as the author's words.
    expect(one('dapp-release-note-caution').classList.contains('dapps-author-text')).toBe(false);
  });

  test('a long note, or one of many lines, is cut behind Show more', () => {
    const long = 'x'.repeat(500);
    const a = draw({ heading: 'From the author', text: long });
    const words = a.one('dapp-release-note-text');
    const more = a.one('dapp-release-note-more');
    expect(words.textContent).toBe(`${'x'.repeat(280)}…`);
    expect([more.textContent, more.getAttribute('aria-expanded')]).toEqual(['Show more', 'false']);
    more.click();
    expect(words.textContent).toBe(long);
    expect([more.textContent, more.getAttribute('aria-expanded')]).toEqual(['Show less', 'true']);
    more.click();
    expect(words.textContent).toBe(`${'x'.repeat(280)}…`);

    // 250 line breaks cannot push the notice's rows away: six lines are shown.
    const tall = Array.from({ length: 250 }, (_, n) => `${n}`).join('\n');
    const b = draw({ heading: 'From the author', text: tall });
    expect(b.one('dapp-release-note-text').textContent).toBe('0\n1\n2\n3\n4\n5…');

    // Six lines and 280 characters are shown whole.
    const six = draw({ heading: 'From the author', text: 'a\nb\nc\nd\ne\nf' });
    expect(six.one('dapp-release-note-more')).toBeNull();
    expect(draw({ heading: 'From the author', text: 'y'.repeat(280) }).one('dapp-release-note-more')).toBeNull();
  });
});
