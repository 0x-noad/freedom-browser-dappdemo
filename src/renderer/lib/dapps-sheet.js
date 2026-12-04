/**
 * The parts every dApps sheet, notice and prompt in the pane is built from
 * (docs/dapps.md, "After the agreed mocks": stage 2): a provider's tag, a
 * permission row with its toggle, a list of them under a heading, the
 * label and value table of a prompt, the warning boxes, the storage
 * allowance slider and the Remove dApp checklist. Nothing here decides
 * anything: dapps-ui.js hands each builder what main sent and reads the
 * toggles back.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
};

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];

/**
 * A size as the sheets print it, short enough for a table's value column:
 * whole figures bare ("1 GB", "310 MB"), one decimal below ten ("4.6 KB").
 */
export function compactBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '–';
  let k = 0;
  let v = bytes;
  while (v >= 1024 && k < UNITS.length - 1) {
    v /= 1024;
    k++;
  }
  if (!Number.isInteger(v) && v >= 10 && Math.round(v) >= 1024 && k < UNITS.length - 1) {
    v = 1;
    k++;
  }
  const figure = Number.isInteger(v) ? String(v) : v < 10 ? v.toFixed(1) : String(Math.round(v));
  return `${figure} ${UNITS[k]}`;
}

/**
 * The width of a usage bar's fill, as a CSS value: the share used, to a
 * fraction of a percent, and never thinner than a sliver once anything is
 * used at all (a few kilobytes of the pool round to 0%). The pages' kit has
 * the same sum (pages/scripts/dapps-page-kit.js).
 */
export function meterWidth(used, total) {
  if (!(used > 0) || !(total > 0)) return '0';
  const share = Math.min(100, (used / total) * 100);
  return `max(3px, ${Number(share.toFixed(4))}%)`;
}

/** A stroked 24-unit icon from its shapes: `[['path', { d }], ['rect', { x, … }]]`. */
export function icon(shapes, { strokeWidth = 2 } = {}) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', String(strokeWidth));
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  for (const [tag, attrs] of shapes) {
    const shape = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) shape.setAttribute(k, String(v));
    svg.appendChild(shape);
  }
  return svg;
}

const WARNING_SIGN = [
  ['path', { d: 'M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z' }],
  ['path', { d: 'M12 9v4M12 17h.01' }],
];

export const ICONS = Object.freeze({
  warning: WARNING_SIGN,
  copy: [
    ['rect', { x: 9, y: 9, width: 11, height: 11, rx: 2 }],
    ['path', { d: 'M5 15V6a2 2 0 0 1 2-2h9' }],
  ],
  check: [['path', { d: 'm5 12.5 4.5 4.5L19 7.5' }]],
  cross: [
    ['path', { d: 'M6.5 6.5l11 11' }],
    ['path', { d: 'M17.5 6.5l-11 11' }],
  ],
  newTab: [
    ['path', { d: 'M7 17 17 7' }],
    ['path', { d: 'M8 7h9v9' }],
  ],
  touchId: [
    ['path', { d: 'M12 11v3a8 8 0 0 1-1 4' }],
    ['path', { d: 'M8 11a4 4 0 0 1 8 0v1a12 12 0 0 1-1 5' }],
    ['path', { d: 'M5 9a7 7 0 0 1 14 0v2' }],
    ['path', { d: 'M5 13v-1' }],
    ['path', { d: 'M19 15a16 16 0 0 1-1 4' }],
  ],
});

// A provider's icon, beside its name wherever a row or a prompt names it.
// A provider this host does not have is "Other", under the warning sign.
const PROVIDER_ICONS = Object.freeze({
  safe: [
    ['rect', { x: 4, y: 11, width: 16, height: 10, rx: 2 }],
    ['path', { d: 'M8 11V7a4 4 0 0 1 8 0v4' }],
  ],
  files: [
    ['path', { d: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z' }],
  ],
  other: WARNING_SIGN,
});

// SPEC §12.2: Swarm and Radicle are marked with the specification's own
// icons (its registry's `providers.<id>.icon`): the files as they are, never
// redrawn and never recoloured for a theme or a state. Safe and Files have
// none there, so theirs above are this host's.
const SPEC_ICON_DIR = 'assets/dapps/';
export const SPEC_ICONS = Object.freeze({
  swarm: 'providers/icons/swarm.svg',
  radicle: 'providers/icons/radicle.svg',
});

/** A provider's icon from the specification: an image of its file. */
export function specIcon(provider) {
  const img = document.createElement('img');
  img.className = 'dapps-spec-icon';
  img.dataset.icon = provider;
  img.src = `${SPEC_ICON_DIR}${SPEC_ICONS[provider]}`;
  img.alt = '';
  img.draggable = false;
  return img;
}

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

/** The provider's tag: its icon and its display name, in the provider's colour. */
export function providerTag(provider, name) {
  const fromSpec = hasOwn(SPEC_ICONS, provider);
  const known = fromSpec || hasOwn(PROVIDER_ICONS, provider);
  const tag = el('span', 'dapps-provider');
  tag.dataset.provider = known ? provider : 'other';
  tag.append(
    fromSpec ? specIcon(provider) : icon(PROVIDER_ICONS[known ? provider : 'other']),
    document.createTextNode(name)
  );
  return tag;
}

/**
 * Text as the specification's registry writes it: a `backticked` run becomes
 * code, a **starred** run bold, the rest stays text.
 */
export function richText(text) {
  return String(text)
    .split('`')
    .flatMap((part, i) =>
      i % 2
        ? [el('code', null, part)]
        : part
            .split('**')
            .map((run, j) => (j % 2 ? el('b', null, run) : document.createTextNode(run)))
    );
}

/** A registry string with its `{braces}` filled in: `fillWords('needs {size}', { size: '2 MB' })`. */
export function fillWords(text, values = {}) {
  return String(text ?? '').replace(/\{(\w+)\}/g, (whole, name) =>
    Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : whole
  );
}

let noteSeq = 0;

/**
 * An (i) and the blue note it opens. The caller places both: the button
 * beside its line, the note close under it.
 */
export function infoPair(text, label) {
  const note = el('p', 'dapps-note dapps-note-inline');
  if (typeof text === 'string') note.append(...richText(text));
  else note.append(...[].concat(text));
  note.id = `dapps-sheet-note-${++noteSeq}`;
  note.hidden = true;
  const button = el('button', 'dapps-info', 'i');
  button.type = 'button';
  button.setAttribute('aria-label', label);
  button.setAttribute('aria-controls', note.id);
  button.setAttribute('aria-expanded', 'false');
  button.addEventListener('click', () => {
    const on = button.getAttribute('aria-expanded') !== 'true';
    button.setAttribute('aria-expanded', String(on));
    note.hidden = !on;
  });
  return { button, note };
}

/** The chrome's pill toggle at the sheet's size, with the checkbox the answer is read from. */
export function toggle({ on = false, locked = false, label, test } = {}) {
  const wrap = el('label', 'toggle-switch dapps-switch');
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = Boolean(on) && !locked;
  input.disabled = Boolean(locked);
  input.setAttribute('role', 'switch');
  if (label) input.setAttribute('aria-label', label);
  if (test) input.dataset.test = test;
  wrap.append(input, el('span', 'toggle-slider'));
  return { wrap, input };
}

/** A scope in words; `null` or an empty scope is the provider's everything (§6.3). */
function scopeSummary(scope) {
  const parts = [];
  if (scope?.types?.length) parts.push(`types ${scope.types.join(', ')}`);
  if (scope?.authors?.length) parts.push(`from ${scope.authors.join(', ')}`);
  return parts.length ? parts.join('; ') : 'everything';
}

/**
 * One permission (§6.5): the provider's tag, the capability in words with
 * its (i), the toggle on the right and the author's reason beneath. `gone`
 * draws a row that is no longer held: struck, with no toggle.
 */
export function permRow(row, { gone = false, why = true } = {}) {
  const wrap = el('div', 'dapps-perm');
  wrap.dataset.id = row.id;
  wrap.dataset.test = 'dapp-sheet-row';
  if (row.other) wrap.dataset.other = 'true';
  wrap.appendChild(
    providerTag(
      row.other ? 'other' : row.provider,
      row.experimental ? `${row.providerName} · experimental` : row.providerName
    )
  );
  const text = el('span', 'dapps-perm-text');
  const words = row.scopeChange
    ? `${row.label} (wider scope: ${scopeSummary(row.scope)}; now ${scopeSummary(row.heldScope)})`
    : row.label;
  if (gone) {
    wrap.classList.add('gone');
    text.appendChild(el('s', null, words));
    wrap.appendChild(text);
    return wrap;
  }
  const info = row.disclosure ? infoPair(row.disclosure, 'About this permission') : null;
  // The manifest's capability name stands for a row this host has no words for.
  const label = el(row.other ? 'code' : 'span', 'dapps-perm-label');
  // The (i) stays on the line of the last word it follows.
  const cut = info && !row.other ? words.lastIndexOf(' ') : -1;
  label.textContent = cut > 0 ? words.slice(0, cut + 1) : words;
  text.appendChild(label);
  if (info) {
    const tail = el('span', 'dapps-perm-tail');
    if (cut > 0) tail.appendChild(document.createTextNode(words.slice(cut + 1)));
    tail.appendChild(info.button);
    text.appendChild(tail);
  }
  const sw = toggle({
    on: row.on !== false,
    locked: Boolean(row.locked),
    label: `Grant: ${row.label}`,
    test: `dapp-sheet-toggle-${row.id}`,
  });
  sw.input.dataset.role = 'grant';
  wrap.append(text, sw.wrap);
  // A row this host cannot grant carries no reason: its (i) says what it is.
  if (why && row.why && !row.other) {
    // SPEC §11 N12: the manifest's `why` is the author's words.
    const reason = el('span', 'dapps-perm-why', row.why);
    reason.title = "The dApp's own words";
    wrap.appendChild(reason);
  }
  if (info) wrap.appendChild(info.note);
  return wrap;
}

/** A list's heading: small capitals, with an optional tag after it. */
export function listHeading(title, { tag = null, info = null } = {}) {
  const head = el('div', 'dapps-sheet-heading');
  const words = el('span', null, title);
  if (tag) {
    const t = el('span', 'dapps-tag', tag.text);
    t.dataset.kind = tag.kind;
    words.appendChild(t);
  }
  if (info) words.appendChild(info);
  head.appendChild(words);
  return head;
}

/** A heading and the rows under it; `name` is what the answer and the tests know the list by. */
export function permList(name, title, rows, { gone = false, why = true, tag = null } = {}) {
  const list = el('div', 'dapps-perm-list');
  list.dataset.list = name;
  list.dataset.test = `dapp-sheet-list-${name}`;
  for (const row of rows) list.appendChild(permRow(row, { gone, why }));
  return [listHeading(title, { tag }), list];
}

/** The toggles of every row with one, as the sheet's answer: `[{ id, ticked }]`. */
export function readToggles(container) {
  return [...container.querySelectorAll('.dapps-perm')]
    .map((r) => ({ id: r.dataset.id, input: r.querySelector('input[data-role="grant"]') }))
    .filter((r) => r.input && !r.input.disabled)
    .map((r) => ({ id: r.id, ticked: r.input.checked === true }));
}

/**
 * The bordered label and value table of a notice or a prompt. A row is
 * `{ label, value, mono, sub, info, infoLabel, infoOn, test }`: `value` a
 * string or a node; `sub` a muted line in italics under the value; `info`
 * the text its (i) opens, inside the row it explains; `infoOn` says which
 * side carries the (i) (`label`, the default, or `value`). The Action row's
 * value is set in bold, apart from the facts under it.
 */
export function kvTable(rows, { test } = {}) {
  const table = el('div', 'dapps-kv');
  if (test) table.dataset.test = test;
  for (const row of rows) {
    if (!row || row.value === undefined || row.value === null || row.value === '') continue;
    const line = el('div', 'dapps-kv-row');
    if (row.label === 'Action') line.classList.add('action');
    if (row.test) line.dataset.test = row.test;
    const label = el('span', 'dapps-kv-label');
    if (row.label instanceof Node) label.appendChild(row.label);
    else label.appendChild(el('span', row.monoLabel ? 'dapps-mono' : null, row.label));
    const value = el('span', 'dapps-kv-value');
    if (row.value instanceof Node) value.appendChild(row.value);
    else value.appendChild(el('span', row.mono ? 'dapps-mono' : null, row.value));
    const pair = row.info
      ? infoPair(row.info, row.infoLabel || `About ${String(row.label).toLowerCase()}`)
      : null;
    if (pair) (row.infoOn === 'value' ? value : label).appendChild(pair.button);
    if (row.sub) {
      // The value over its line, as one block the label centres against.
      const sub = el('span', 'dapps-kv-sub', row.sub);
      if (row.subTest) sub.dataset.test = row.subTest;
      const stack = el('span', 'dapps-kv-stack');
      stack.append(value, sub);
      line.append(label, stack);
    } else line.append(label, value);
    if (pair) line.appendChild(pair.note);
    table.appendChild(line);
  }
  return [table];
}

/**
 * A warning box: amber for the consequence of what is being confirmed, red
 * for a build that cannot be trusted or read. One line with a large sign, or
 * `lines` each with its own (a line is a string, or nodes).
 */
export function warnBox(lines, { kind = 'amber', long = false, test } = {}) {
  const list = [].concat(lines);
  const box = el('div', 'dapps-warn');
  box.dataset.kind = kind;
  if (test) box.dataset.test = test;
  const fill = (target, content) => {
    const text = el('span');
    if (typeof content === 'string') text.textContent = content;
    else text.append(...[].concat(content));
    target.append(icon(WARNING_SIGN), text);
  };
  if (list.length === 1 && !long) {
    fill(box, list[0]);
    return box;
  }
  box.classList.add('list');
  if (long) box.classList.add('long');
  for (const content of list) {
    const line = el('div', 'dapps-warn-line');
    fill(line, content);
    box.appendChild(line);
  }
  return box;
}

/** A preview of content: monospace on the page colour, scrolling within its own height. */
export function contentBlock(title, content, { caption = null, test } = {}) {
  const pre = el('pre', 'dapps-pre', content);
  if (test) pre.dataset.test = test;
  const out = [listHeading(title), pre];
  if (caption) {
    const line = el('p', 'dapps-sheet-caption', caption);
    if (test) line.dataset.test = `${test}-cut`;
    out.push(line);
  }
  return out;
}

// A release note is shown whole up to this much; a longer one, or one of
// more lines, is cut behind **Show more** (SPEC §5.3 allows it), so an
// author's 500 characters of line breaks cannot push the notice's own rows
// out of sight.
const NOTE_LINES = 6;
const NOTE_CHARS = 280;

/** The opening of a long note, or null when the note is shown whole. */
function noteOpening(text) {
  const lines = text.split('\n');
  let opening = lines.slice(0, NOTE_LINES).join('\n');
  if (opening.length > NOTE_CHARS) opening = opening.slice(0, NOTE_CHARS);
  return opening.length < text.length ? opening.trimEnd() : null;
}

/**
 * A build's release note (SPEC §5.3, §5.7): the host's heading; the author's
 * own words as plain text with their line breaks, never as markup and with
 * no address in them made a link (§11 N12); the note's address in full,
 * which opens a tab on a click and not before; and the host's own line
 * after them, when the notice has one. `note` is `{ heading, text, url?,
 * caution? }`; `onOpen(url)` opens the address.
 */
export function releaseNote(note, { onOpen } = {}) {
  const box = el('div', 'dapps-release');
  box.dataset.test = 'dapp-release-note';
  const words = el('p', 'dapps-release-text dapps-author-text');
  words.dataset.test = 'dapp-release-note-text';
  words.title = 'The dApp’s own words';
  const opening = noteOpening(note.text);
  words.textContent = opening === null ? note.text : `${opening}…`;
  box.appendChild(words);
  if (opening !== null) {
    const more = el('button', 'dapps-release-more', 'Show more');
    more.type = 'button';
    more.dataset.test = 'dapp-release-note-more';
    more.setAttribute('aria-expanded', 'false');
    more.addEventListener('click', () => {
      const open = more.getAttribute('aria-expanded') !== 'true';
      more.setAttribute('aria-expanded', String(open));
      words.textContent = open ? note.text : `${opening}…`;
      more.textContent = open ? 'Show less' : 'Show more';
    });
    box.appendChild(more);
  }
  if (note.url) {
    const link = el('button', 'dapps-release-url');
    link.type = 'button';
    link.dataset.test = 'dapp-release-note-url';
    link.title = 'Opens in a new tab';
    link.append(el('span', null, note.url), icon(ICONS.newTab));
    link.addEventListener('click', () => onOpen?.(note.url));
    box.appendChild(link);
  }
  if (note.caution) {
    const caution = el('p', 'dapps-release-caution', note.caution);
    caution.dataset.test = 'dapp-release-note-caution';
    box.appendChild(caution);
  }
  return [listHeading(note.heading), box];
}

/**
 * The storage allowance slider (providers/files.md §8.8). It starts from the
 * current allowance, its first stop, and offers each figure main named above
 * it; the stops are evenly spaced. `onChange(bytes | null)` hears the choice:
 * null while the thumb rests on the current allowance, where there is
 * nothing to allow.
 */
export function allowanceSlider({ current, stops, cap, needed, format, words, onChange }) {
  const values = [current, ...stops];
  const last = values.length - 1;
  const wrap = el('div', 'dapps-slider');
  wrap.dataset.test = 'dapp-storage-slider';
  const head = el('div', 'dapps-slider-head');
  const value = el('span', 'dapps-slider-value');
  value.dataset.test = 'dapp-storage-value';
  head.append(
    value,
    el('span', 'dapps-slider-sub', fillWords(words.needs, { size: format(needed) }))
  );
  const track = el('div', 'dapps-slider-track');
  const fill = el('span', 'dapps-slider-fill');
  const thumb = el('span', 'dapps-slider-thumb');
  const input = document.createElement('input');
  input.type = 'range';
  input.min = '0';
  input.max = String(last);
  input.step = '1';
  input.className = 'dapps-slider-input';
  input.dataset.test = 'dapp-storage-range';
  input.setAttribute('aria-label', 'Storage allowance');
  track.append(fill, thumb, input);
  const ticks = el('div', 'dapps-slider-ticks');
  const tickEls = values.map((bytes, i) => {
    const tick = el('span', null, format(bytes));
    tick.style.left = `${last ? (i / last) * 100 : 0}%`;
    if (i === 0) tick.appendChild(el('small', null, words.marks.current));
    else if (bytes === cap) tick.appendChild(el('small', null, words.marks.cap));
    ticks.appendChild(tick);
    return tick;
  });
  const paint = () => {
    const i = Number(input.value);
    const at = `${last ? (i / last) * 100 : 0}%`;
    fill.style.width = at;
    thumb.style.left = at;
    value.textContent = format(values[i]);
    input.setAttribute('aria-valuetext', format(values[i]));
    tickEls.forEach((t, n) => t.classList.toggle('on', n === i));
    onChange?.(i === 0 ? null : values[i]);
  };
  input.addEventListener('input', paint);
  // The smallest figure that lets the write through.
  input.value = String(Math.min(1, last));
  paint();
  wrap.append(head, track, ticks);
  return wrap;
}

/** "14 keys", "1 shared file". */
const counted = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'}`;

/**
 * The Remove dApp checklist (§8.4): one table whose first row names the
 * action, with an (i) saying what goes by default; under one divider, a row
 * per thing deleted, set in a little on both sides: provider tag, figures on
 * the right, checkbox. What always goes with the dApp is ticked and locked;
 * the rest is the user's choice.
 */
export function removeTable(rows, { format }) {
  const table = el('div', 'dapps-kv dapps-remove');
  table.dataset.test = 'dapp-remove-table';
  const action = el('div', 'dapps-kv-row action');
  const about = infoPair(
    'Private files and Safe entries are deleted by default; choose what else to delete from below.',
    'About this action'
  );
  const value = el('span', 'dapps-kv-value', 'Delete dApp & data');
  value.appendChild(about.button);
  action.append(el('span', 'dapps-kv-label', 'Action'), value, about.note);
  table.appendChild(action);
  for (const row of rows) {
    const line = el('label', 'dapps-kv-row dapps-remove-row');
    line.dataset.id = row.id;
    if (row.locked) line.classList.add('locked');
    const tag = el('span', 'dapps-remove-provider');
    tag.appendChild(providerTag(row.provider, row.providerName));
    const what = el('span', 'dapps-remove-what', row.label || counted(row.count, row.unit));
    if (Number.isFinite(row.bytes))
      what.appendChild(el('span', 'dapps-remove-size', format(row.bytes)));
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.className = 'dapps-check';
    box.checked = Boolean(row.on);
    box.disabled = Boolean(row.locked);
    box.dataset.test = `dapp-remove-${row.id}`;
    if (row.option) box.dataset.option = row.option;
    if (row.locked) box.title = 'Always deleted with the dApp';
    line.append(tag, what, box);
    table.appendChild(line);
  }
  return table;
}

/** The removal's answers: `{ removeShared, unseed }` from the rows that carry an option. */
export function readRemoveOptions(table) {
  const out = {};
  for (const box of table.querySelectorAll('input[data-option]'))
    out[box.dataset.option] = box.checked;
  return out;
}
