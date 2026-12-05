// The parts freedom://dapps and freedom://files are both built from (the
// agreed boards R2-15A, R2-16D, R2-18A, R2-19C and R2-20A): the stroked
// icons, a dApp's icon with its state dot, the provider tag, the DEV tag, the
// Settings toggle, the small checkbox, a copy button, a terminal line's link,
// a dropdown filter and a row's menu, the mark of where a file is, the icon of
// what a file is (chosen from its type and its name), with the two sums a
// tile needs (a usage bar's width, the allowance's next steps) and the three
// the files list needs (a heading's next sort, folders first, a pick in its
// Filter). A classic script: each page loads it and reads
// `window.DappsPageKit`. It decides nothing: the pages hand it what main sent.

(function () {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };

  // Each icon is its shapes on a 24-unit grid, stroked in the current colour.
  const ICONS = {
    grid: [
      ['rect', { x: 3, y: 3, width: 7, height: 7, rx: 1.5 }],
      ['rect', { x: 14, y: 3, width: 7, height: 7, rx: 1.5 }],
      ['rect', { x: 3, y: 14, width: 7, height: 7, rx: 1.5 }],
      ['rect', { x: 14, y: 14, width: 7, height: 7, rx: 1.5 }],
    ],
    log: [
      ['rect', { x: 3, y: 4, width: 18, height: 16, rx: 2 }],
      ['path', { d: 'm7 9 3 3-3 3' }],
      ['path', { d: 'M13 15h4' }],
    ],
    folder: [
      ['path', { d: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z' }],
    ],
    // A private file: the Files folder in the Files colour, and in front of it,
    // lower right and a little smaller, the padlock in the icon's own colour.
    // The folder is cut away around the padlock (a mask, so the gap shows
    // whatever ground the icon sits on).
    'files-private': [
      [
        'mask',
        { id: 'dp-files-private-cut', maskUnits: 'userSpaceOnUse', x: 0, y: 0, width: 24, height: 24 },
        [
          ['rect', { x: 0, y: 0, width: 24, height: 24, fill: '#fff', stroke: 'none' }],
          [
            'g',
            { transform: 'translate(11.5 10.5) scale(0.56)', fill: '#000', stroke: '#000', 'stroke-width': 8 },
            [
              ['rect', { x: 4, y: 11, width: 16, height: 10, rx: 2 }],
              ['path', { d: 'M8 11V7a4 4 0 0 1 8 0v4', fill: 'none' }],
            ],
          ],
        ],
      ],
      [
        'path',
        {
          d: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
          mask: 'url(#dp-files-private-cut)',
          style: 'stroke: var(--dapp-provider-files)',
        },
      ],
      [
        'g',
        { transform: 'translate(11.5 10.5) scale(0.56)', 'stroke-width': 3 },
        [
          ['rect', { x: 4, y: 11, width: 16, height: 10, rx: 2 }],
          ['path', { d: 'M8 11V7a4 4 0 0 1 8 0v4' }],
        ],
      ],
    ],
    copy: [
      ['rect', { x: 9, y: 9, width: 11, height: 11, rx: 2 }],
      ['path', { d: 'M5 15V6a2 2 0 0 1 2-2h9' }],
    ],
    check: [['path', { d: 'm5 12.5 4.5 4.5L19 7.5' }]],
    pause: [
      ['rect', { x: 6, y: 5, width: 4, height: 14, rx: 1 }],
      ['rect', { x: 14, y: 5, width: 4, height: 14, rx: 1 }],
    ],
    resume: [['path', { d: 'M7 5v14l11-7z' }]],
    launch: [
      ['path', { d: 'M7 17 17 7' }],
      ['path', { d: 'M8 7h9v9' }],
    ],
    about: [
      ['rect', { x: 4, y: 4, width: 16, height: 16, rx: 3 }],
      ['path', { d: 'M9 4v16' }],
    ],
    lock: [
      ['rect', { x: 4, y: 11, width: 16, height: 10, rx: 2 }],
      ['path', { d: 'M8 11V7a4 4 0 0 1 8 0v4' }],
    ],
    identity: [
      ['circle', { cx: 8, cy: 15, r: 4 }],
      ['path', { d: 'm10.8 12.2 9.2-9.2' }],
      ['path', { d: 'm17 6 3 3' }],
      ['path', { d: 'm14 9 2 2' }],
    ],
    other: [
      [
        'path',
        { d: 'M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z' },
      ],
      ['path', { d: 'M12 9v4M12 17h.01' }],
    ],
    wallet: [
      ['rect', { x: 3, y: 6, width: 18, height: 14, rx: 2 }],
      ['path', { d: 'M16 13h2' }],
      ['path', { d: 'M3 10h18' }],
    ],
    export: [
      ['path', { d: 'M12 4v12' }],
      ['path', { d: 'm7 11 5 5 5-5' }],
      ['path', { d: 'M4 20h16' }],
    ],
    add: [
      ['path', { d: 'M12 16V4' }],
      ['path', { d: 'm7 9 5-5 5 5' }],
      ['path', { d: 'M4 20h16' }],
    ],
    trash: [
      ['path', { d: 'M4 7h16' }],
      ['path', { d: 'M10 11v6M14 11v6' }],
      ['path', { d: 'M6 7l1 13h10l1-13' }],
      ['path', { d: 'M9 7V4h6v3' }],
    ],
    disconnect: [
      ['path', { d: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4' }],
      ['path', { d: 'm16 17 5-5-5-5' }],
      ['path', { d: 'M21 12H9' }],
    ],
    search: [
      ['circle', { cx: 11, cy: 11, r: 7 }],
      ['path', { d: 'm20 20-4-4' }],
    ],
    chevron: [['path', { d: 'm6 9 6 6 6-6' }]],
    // A folder's twist in freedom://files: it points right, and down once the folder is open.
    twist: [['path', { d: 'm9 6 6 6-6 6' }]],
    // Copy to Shared: the folder with a plus.
    'to-shared': [
      ['path', { d: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z' }],
      ['path', { d: 'M12 10v6M9 13h6' }],
    ],
    // An author the host has no dApp for: a question mark.
    unknown: [
      ['path', { d: 'M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3' }],
      ['path', { d: 'M12 17h.01' }],
    ],
    up: [['path', { d: 'm6 15 6-6 6 6' }]],
    down: [['path', { d: 'm6 9 6 6 6-6' }]],
    more: [
      ['circle', { cx: 5, cy: 12, r: 1 }],
      ['circle', { cx: 12, cy: 12, r: 1 }],
      ['circle', { cx: 19, cy: 12, r: 1 }],
    ],
    // Who a file is from when it is no dApp's (freedom://files): the user, a
    // person; Freedom Agent, the chrome's own Agent glyph (the toolbar
    // button's three sparks in index.html, path for path).
    user: [
      ['circle', { cx: 12, cy: 8, r: 4 }],
      ['path', { d: 'M4 21a8 8 0 0 1 16 0' }],
    ],
    agent: [
      ['path', { d: 'm12 3 1.2 3.8L17 8l-3.8 1.2L12 13l-1.2-3.8L7 8l3.8-1.2L12 3Z' }],
      ['path', { d: 'm18.5 13 .8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2Z' }],
      ['path', { d: 'm5.5 13 .7 2.3 2.3.7-2.3.7L5.5 19l-.7-2.3-2.3-.7 2.3-.7.7-2.3Z' }],
    ],
    // What a file is (freedom://files): a sheet of paper with its corner
    // folded for a document, a frame for a picture or a film, a box, a grid.
    file: [
      ['path', { d: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z' }],
      ['path', { d: 'M14 3v5h5' }],
    ],
    text: [
      ['path', { d: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z' }],
      ['path', { d: 'M14 3v5h5' }],
      ['path', { d: 'M9 13h6M9 17h6' }],
    ],
    pdf: [
      ['path', { d: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z' }],
      ['path', { d: 'M14 3v5h5' }],
      ['rect', { x: 8.5, y: 12, width: 7, height: 5, rx: 1 }],
    ],
    image: [
      ['rect', { x: 3, y: 4, width: 18, height: 16, rx: 2 }],
      ['circle', { cx: 8.5, cy: 9.5, r: 1.5 }],
      ['path', { d: 'm21 15-4.5-4.5L7 20' }],
    ],
    video: [
      ['rect', { x: 3, y: 5, width: 18, height: 14, rx: 2 }],
      ['path', { d: 'm10 9 5 3-5 3z' }],
    ],
    audio: [
      ['path', { d: 'M9 18V6l10-2v12' }],
      ['circle', { cx: 6.5, cy: 18, r: 2.5 }],
      ['circle', { cx: 16.5, cy: 16, r: 2.5 }],
    ],
    archive: [
      ['rect', { x: 3, y: 4, width: 18, height: 5, rx: 1 }],
      ['path', { d: 'M5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9' }],
      ['path', { d: 'M10 13h4' }],
    ],
    code: [
      ['path', { d: 'm8 8-4 4 4 4' }],
      ['path', { d: 'm16 8 4 4-4 4' }],
      ['path', { d: 'm13.5 6-3 12' }],
    ],
    sheet: [
      ['rect', { x: 3, y: 4, width: 18, height: 16, rx: 2 }],
      ['path', { d: 'M3 9.5h18M3 14.5h18M9.5 4v16' }],
    ],
  };
  // The Safe's tag is the padlock; the Files tag is the folder.
  const PROVIDER_ICONS = { safe: 'lock', files: 'folder', swarm: 'swarm', radicle: 'radicle' };

  // SPEC §12.2: Swarm and Radicle are marked with the specification's own
  // icons (its registry's `providers.<id>.icon`): the files as they are, never
  // redrawn and never recoloured for a theme or a state. Safe and Files have
  // none there, so theirs are this host's.
  const SPEC_ICON_DIR = '../assets/dapps/';
  const SPEC_ICONS = {
    swarm: 'providers/icons/swarm.svg',
    radicle: 'providers/icons/radicle.svg',
  };

  /** A provider's icon from the specification: an image of its file. */
  function specIcon(provider) {
    const img = document.createElement('img');
    img.className = 'dp-spec-icon';
    img.dataset.icon = provider;
    img.src = `${SPEC_ICON_DIR}${SPEC_ICONS[provider]}`;
    img.alt = '';
    img.draggable = false;
    return img;
  }

  function icon(name, { strokeWidth = 2, cls } = {}) {
    if (Object.prototype.hasOwnProperty.call(SPEC_ICONS, name)) return specIcon(name);
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', String(strokeWidth));
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    if (cls) svg.setAttribute('class', cls);
    // A shape is [tag, attributes] or, for a group or a mask, [tag, attributes, shapes].
    const draw = (parent, shapes) => {
      for (const [tag, attrs, inner] of shapes) {
        const shape = document.createElementNS(SVG_NS, tag);
        for (const [k, v] of Object.entries(attrs)) shape.setAttribute(k, String(v));
        if (inner) draw(shape, inner);
        parent.appendChild(shape);
      }
    };
    draw(svg, ICONS[name] || []);
    return svg;
  }

  // One form of date and time on every surface and in every tooltip (SPEC
  // §10; surfaces/strings.json `format.time`): "2 Nov 2026 09:30", written
  // out here so it never follows the system's language or region. The log's
  // drawing has the same (dapp-log-view.js `fmtDateTime`).
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const two = (n) => String(n).padStart(2, '0');
  /** A date alone: "2 Nov", with the year once it is another year's ("2 Nov 2025"). */
  function fmtDay(t, now = Date.now()) {
    if (!t) return '';
    const d = new Date(t);
    const year = d.getFullYear() === new Date(now).getFullYear() ? '' : ` ${d.getFullYear()}`;
    return `${d.getDate()} ${MONTHS[d.getMonth()]}${year}`;
  }
  /** A date and time: "2 Nov 2026 09:30". */
  function fmtTime(t) {
    if (!t) return '';
    const d = new Date(t);
    return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()} ${two(d.getHours())}:${two(d.getMinutes())}`;
  }

  const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];
  /** A size as the boards print it: whole figures bare ("1 GB", "310 MB"), one decimal below ten ("4.6 KB"). */
  function fmtBytes(bytes) {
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

  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

  /** A long reference or address shortened to its ends: `e2b8c1…51f3`. */
  function shorten(value, head = 6, tail = 4) {
    const s = String(value || '');
    if (s.length <= head + tail + 1) return s;
    return `${s.slice(0, head)}…${tail > 0 ? s.slice(-tail) : ''}`;
  }

  /**
   * The width of a usage bar's fill, as a CSS value: the share used, to a
   * fraction of a percent, and never thinner than a sliver once anything is
   * used at all (a few kilobytes of a gigabyte round to 0%).
   */
  function meterWidth(used, total) {
    if (!(used > 0) || !(total > 0)) return '0';
    const share = Math.min(100, (used / total) * 100);
    return `max(3px, ${Number(share.toFixed(4))}%)`;
  }

  /**
   * providers/files.md §8.8: where the allowance's two arrows lead from
   * `current`: the next larger and the next smaller preset, never above the
   * pool cap; null at the end of the range. A figure that is no preset steps
   * to the nearest one in each direction.
   */
  function allowanceSteps(current, presets, poolCap) {
    const options = presets.filter((b) => b <= poolCap).sort((a, b) => a - b);
    const larger = options.filter((b) => b > current);
    const smaller = options.filter((b) => b < current);
    return {
      up: larger.length ? larger[0] : null,
      down: smaller.length ? smaller[smaller.length - 1] : null,
    };
  }

  const monogram = (name) => (name || '?').trim().slice(0, 1).toUpperCase() || '?';

  /**
   * A dApp's icon: its own artwork (main re-encodes it to a data: image) or
   * its monogram, with the state dot on its corner when it has a state away
   * from its tab (§10.1). The dot's label is the state's, for screen readers.
   */
  function appIcon({ icon: src, name, state = null, size = '' }) {
    const wrap = el('span', `dp-icon-wrap ${size}`.trim());
    const face = el('span', 'dp-icon');
    face.setAttribute('aria-hidden', 'true');
    if (typeof src === 'string' && src.startsWith('data:image/')) {
      const img = document.createElement('img');
      img.src = src;
      img.alt = '';
      face.appendChild(img);
    } else face.textContent = monogram(name);
    wrap.appendChild(face);
    if (state) {
      const dot = el('span', 'dp-dot');
      dot.dataset.colour = state.colour;
      dot.dataset.state = state.id;
      dot.setAttribute('role', 'img');
      dot.setAttribute('aria-label', state.label);
      dot.title = state.label;
      wrap.appendChild(dot);
    }
    return wrap;
  }

  /** The yellow DEV tag of a `dev:` dApp (§10.8). */
  const devTag = () => el('span', 'dapps-dev-tag', 'DEV');

  /** A provider's tag: its icon and name in the provider's colour. `About` and `Wallet` are grey. */
  function providerTag(id, name) {
    const tag = el('span', 'dp-ptag');
    tag.dataset.provider = id;
    tag.append(icon(PROVIDER_ICONS[id] || id), document.createTextNode(name));
    return tag;
  }

  // The places of freedom://files, each with its icon in its colour: the two
  // marks of Files, which the Filter offers, and the nodes, which the Filter
  // offers and the Location column draws for what a node holds.
  const PLACES = {
    shared: { icon: 'folder', provider: 'files' },
    private: { icon: 'files-private', tone: 'private' },
    swarm: { icon: 'swarm', provider: 'swarm' },
    radicle: { icon: 'radicle', provider: 'radicle' },
  };

  /** A place's icon for a table cell, named for screen readers; `title` is its tooltip. */
  function placeIcon(place, title) {
    const known = PLACES[place];
    const mark = el('span', 'dp-place');
    mark.dataset.place = known ? place : 'other';
    mark.setAttribute('role', 'img');
    mark.setAttribute('aria-label', title);
    mark.title = title;
    mark.appendChild(icon(known ? known.icon : 'other'));
    return mark;
  }

  // What a file is (freedom://files), for its row's icon: a family, drawn
  // with the family's icon in the family's tint. A folder is a repository.
  const FILE_KINDS = {
    folder: { icon: 'folder', label: 'Repository' },
    image: { icon: 'image', label: 'Image' },
    video: { icon: 'video', label: 'Video' },
    audio: { icon: 'audio', label: 'Audio' },
    pdf: { icon: 'pdf', label: 'PDF' },
    archive: { icon: 'archive', label: 'Archive' },
    code: { icon: 'code', label: 'Code' },
    text: { icon: 'text', label: 'Document' },
    sheet: { icon: 'sheet', label: 'Spreadsheet' },
    file: { icon: 'file', label: 'File' },
  };

  const ARCHIVE_TYPES = new Set([
    'application/zip',
    'application/x-zip-compressed',
    'application/x-tar',
    'application/gzip',
    'application/x-gzip',
    'application/x-bzip',
    'application/x-bzip2',
    'application/x-xz',
    'application/zstd',
    'application/x-7z-compressed',
    'application/x-rar-compressed',
    'application/vnd.rar',
    'application/java-archive',
    'application/vnd.ipld.car',
  ]);
  const SHEET_TYPES = new Set([
    'text/csv',
    'application/csv',
    'text/tab-separated-values',
    'application/vnd.ms-excel',
    'application/vnd.oasis.opendocument.spreadsheet',
    'application/vnd.apple.numbers',
  ]);
  const TEXT_TYPES = new Set([
    'text/markdown',
    'text/x-markdown',
    'text/rtf',
    'application/rtf',
    'application/msword',
    'application/vnd.oasis.opendocument.text',
  ]);
  const CODE_TYPES = new Set([
    'application/json',
    'application/javascript',
    'application/ecmascript',
    'application/typescript',
    'application/xml',
    'application/wasm',
    'application/x-sh',
    'application/x-shellscript',
    'application/x-httpd-php',
    'application/yaml',
    'application/x-yaml',
    'application/toml',
    'application/sql',
    'text/javascript',
    'text/ecmascript',
    'text/html',
    'text/css',
    'text/xml',
    'text/yaml',
  ]);
  const kindsByExtension = (kinds) => {
    const map = new Map();
    for (const [kind, list] of Object.entries(kinds))
      for (const ext of list.split(' ')) map.set(ext, kind);
    return map;
  };
  const KIND_BY_EXTENSION = kindsByExtension({
    image: 'png jpg jpeg gif webp svg bmp ico avif heic heif tif tiff',
    video: 'mp4 m4v mov webm mkv avi ogv mpg mpeg',
    audio: 'mp3 wav ogg oga flac m4a aac opus mid midi weba',
    pdf: 'pdf',
    archive: 'zip tar gz tgz bz2 xz zst 7z rar jar car',
    sheet: 'csv tsv xls xlsx ods numbers',
    code: 'json jsonl js mjs cjs jsx ts tsx html htm css xml yaml yml toml sh py rb go rs c h cpp java sol sql php wasm ipynb',
    text: 'txt text md markdown rtf doc docx odt log',
  });
  // What a name's ending may still say of a file whose type is plain text.
  const TEXT_KINDS = new Set(['code', 'sheet', 'text']);

  /** The family a media type names, or null when it names none of them. */
  function kindOfType(mime) {
    if (mime.startsWith('image/')) return 'image';
    if (mime.startsWith('video/') || mime === 'application/mp4') return 'video';
    if (mime.startsWith('audio/') || mime === 'application/ogg') return 'audio';
    if (mime === 'application/pdf') return 'pdf';
    if (ARCHIVE_TYPES.has(mime)) return 'archive';
    if (SHEET_TYPES.has(mime) || mime.includes('spreadsheet')) return 'sheet';
    if (TEXT_TYPES.has(mime) || mime.includes('wordprocessing')) return 'text';
    if (CODE_TYPES.has(mime) || mime.endsWith('+json') || mime.endsWith('+xml')) return 'code';
    // Source code travels as `text/x-<language>`.
    if (mime.startsWith('text/x-')) return 'code';
    return null;
  }

  /**
   * What a file is, for its row's icon in freedom://files: one of FILE_KINDS
   * but `folder`. The media type decides; where it says little (none, plain
   * text, a type of no family here) the name's extension does, and plain text
   * stays text whatever its name ends in unless that is a kind of text.
   */
  function fileKind(type, name) {
    const mime = String(type || '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    const named = kindOfType(mime);
    if (named) return named;
    const base = String(name || '');
    const dot = base.lastIndexOf('.');
    const byName = (dot > 0 && KIND_BY_EXTENSION.get(base.slice(dot + 1).toLowerCase())) || null;
    if (mime.startsWith('text/')) return byName && TEXT_KINDS.has(byName) ? byName : 'text';
    return byName || 'file';
  }

  /**
   * A row's first cell (freedom://files): the icon of what the row is, named
   * for screen readers. `label` names a folder that is no repository.
   */
  function fileIcon(kind, label) {
    const known = FILE_KINDS[kind] ? kind : 'file';
    const named = label || FILE_KINDS[known].label;
    const mark = el('span', 'dp-ficon');
    mark.dataset.kind = known;
    mark.setAttribute('role', 'img');
    mark.setAttribute('aria-label', named);
    mark.title = named;
    mark.appendChild(icon(FILE_KINDS[known].icon));
    return mark;
  }

  // The folders of freedom://files (SPEC §10.5): Shared is the plain folder;
  // a node provider's is the folder in the provider's colour with the
  // provider's icon over its lower right corner; a dApp's has a padlock in
  // outline there, and its previous-build folder is that drawing in grey.
  const FOLDER_ICONS = {
    shared: { label: 'Shared' },
    swarm: { label: 'Swarm', badge: 'swarm' },
    radicle: { label: 'Radicle', badge: 'radicle' },
    private: { label: 'Files (private)', badge: 'lock' },
    held: { label: 'Previous build', badge: 'lock' },
  };

  /** A folder's icon (freedom://files): `variant` is one of FOLDER_ICONS. */
  function folderIcon(variant) {
    const known = FOLDER_ICONS[variant] ? variant : 'shared';
    const { label, badge } = FOLDER_ICONS[known];
    const mark = fileIcon('folder', label);
    if (!badge) return mark;
    mark.classList.add('dp-pfolder');
    mark.dataset.folder = known;
    const plate = el('span', 'dp-fbadge');
    plate.appendChild(icon(badge, { strokeWidth: 2.2, cls: 'dp-flock' }));
    mark.appendChild(plate);
    return mark;
  }

  /**
   * What a click on a column heading leaves (freedom://files): `current` is
   * the chosen sort, `{ by, dir }`, or null while none is. A heading starts
   * ascending, its second click turns it, its third clears the sort; a click
   * on another heading starts that one ascending.
   */
  function nextSort(current, by) {
    if (!current || current.by !== by) return { by, dir: 1 };
    return current.dir === 1 ? { by, dir: -1 } : null;
  }

  /**
   * What a pick in the Filter menu leaves (freedom://files): `picked` is an
   * item's value, "" (All), `author:<key>` or `place:<id>`. All clears both
   * groups; an item sets its own group and leaves the other; the item that
   * is already on clears its group.
   */
  function pickFilter({ author = '', place = '' }, picked) {
    const cut = String(picked).indexOf(':');
    if (cut < 0) return { author: '', place: '' };
    const group = picked.slice(0, cut);
    const id = picked.slice(cut + 1);
    if (group === 'author') return { author: author === id ? '' : id, place };
    if (group === 'place') return { author, place: place === id ? '' : id };
    return { author, place };
  }

  /** The Settings toggle. `onChange(on, input)` runs on a click; the caller repaints from main's answer. */
  function toggle({ checked = false, label, disabled = false, test, onChange }) {
    const wrap = el('label', 'dp-toggle');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.setAttribute('role', 'switch');
    input.checked = Boolean(checked);
    input.disabled = Boolean(disabled);
    if (label) input.setAttribute('aria-label', label);
    if (test) input.dataset.test = test;
    if (onChange) input.addEventListener('change', () => onChange(input.checked, input));
    wrap.append(input, el('span', 'dp-slider'));
    return wrap;
  }

  /** A small checkbox with its word beside it (Auto-approve), or bare. */
  function checkbox({ checked = false, text, label, disabled = false, test, onChange }) {
    const wrap = el('label', text ? 'dp-check labelled' : 'dp-check');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = Boolean(checked);
    input.disabled = Boolean(disabled);
    if (label || text) input.setAttribute('aria-label', label || text);
    if (test) input.dataset.test = test;
    if (onChange) input.addEventListener('change', () => onChange(input.checked, input));
    wrap.append(input, el('span', 'dp-box'));
    if (text) wrap.appendChild(document.createTextNode(text));
    if (disabled) wrap.classList.add('disabled');
    return wrap;
  }

  /** A button with an icon before its word. `kind`: `dp-btn` (toolbar) or `dp-act` (a row's small action). */
  function button({ text, iconName, cls = 'dp-btn', label, test, onClick }) {
    const b = el('button', cls);
    b.type = 'button';
    if (iconName) b.appendChild(icon(iconName));
    if (text) b.appendChild(document.createTextNode(text));
    if (label) b.setAttribute('aria-label', label);
    if (test) b.dataset.test = test;
    if (onClick) b.addEventListener('click', onClick);
    return b;
  }

  /** A copy button: copies `text` and shows a check for a moment. */
  function copyButton(text, label = 'Copy') {
    const b = el('button', 'dp-iconbtn');
    b.type = 'button';
    b.setAttribute('aria-label', label);
    b.title = label;
    b.dataset.test = 'dp-copy';
    b.appendChild(icon('copy'));
    b.addEventListener('click', async (e) => {
      e.stopPropagation();
      try {
        await freedomAPI.copyText(String(text));
        b.replaceChildren(icon('check'));
        setTimeout(() => b.replaceChildren(icon('copy')), 1200);
      } catch {
        /* the clipboard refused: the value is still on the page */
      }
    });
    return b;
  }

  /** A link that opens an app URL in a new tab on a click only (§10.4), with the ↗ mark. */
  function newTabLink(text, url, { test } = {}) {
    const a = el('a', 'dp-link');
    a.href = '#';
    a.title = url;
    if (test) a.dataset.test = test;
    a.append(document.createTextNode(text), icon('launch'));
    a.addEventListener('click', (e) => {
      e.preventDefault();
      freedomAPI.openInNewTab(url);
    });
    return a;
  }

  /**
   * A word of a terminal line that does something: underlined, in the line's
   * own font. With `url` it opens that address in a new tab on a click only;
   * otherwise it runs `onClick`.
   */
  function termLink(text, { url, onClick, danger = false, test, title, label } = {}) {
    const b = el('button', danger ? 'dp-tlink danger' : 'dp-tlink', text);
    b.type = 'button';
    if (test) b.dataset.test = test;
    if (title || url) b.title = title || url;
    if (label) b.setAttribute('aria-label', label);
    if (url) b.setAttribute('role', 'link');
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      if (url) freedomAPI.openInNewTab(url);
      else if (onClick) onClick(e);
    });
    return b;
  }

  // One menu is open at a time; a click anywhere else, or Escape, closes it.
  let openMenu = null;
  function closeMenu() {
    if (!openMenu) return;
    openMenu.menu.remove();
    openMenu.trigger.setAttribute('aria-expanded', 'false');
    openMenu = null;
  }
  // (No document under the unit tests, which run the pure parts alone.)
  if (typeof document !== 'undefined') {
    document.addEventListener('click', (e) => {
      if (openMenu && !openMenu.root.contains(e.target)) closeMenu();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !openMenu) return;
      const { trigger } = openMenu;
      closeMenu();
      if (trigger.isConnected) trigger.focus();
    });
    // A floating menu is placed once, against the window: it does not follow
    // its row when the page moves under it, so it closes instead. A scroll
    // that brought the row into view just before the menu opened is told
    // after it: the menu stays while its trigger is where it was placed from.
    const closeFloating = () => {
      if (openMenu?.float) closeMenu();
    };
    const closeMoved = () => {
      if (!openMenu?.float) return;
      const now = openMenu.trigger.getBoundingClientRect();
      if (Math.abs(now.top - openMenu.from.top) < 1 && Math.abs(now.left - openMenu.from.left) < 1) return;
      closeMenu();
    };
    window.addEventListener('scroll', closeMoved, true);
    window.addEventListener('resize', closeFloating);
  }

  /**
   * Where a floating menu goes: under its trigger, or above it when there is
   * no room beneath and there is above; its right edge on the trigger's for
   * `align: 'right'`; never off the window's left or right edge.
   */
  function floatPosition(trigger, menu, view, { align = 'left', gap = 6, margin = 8 } = {}) {
    const below = trigger.bottom + gap;
    const above = trigger.top - gap - menu.height;
    const fitsBelow = below + menu.height <= view.height - margin;
    const top = fitsBelow || above < margin ? below : above;
    const wanted = align === 'right' ? trigger.right - menu.width : trigger.left;
    const left = Math.max(margin, Math.min(wanted, view.width - margin - menu.width));
    return { top: Math.round(top), left: Math.round(left) };
  }

  /**
   * Opens a menu under `trigger`, inside `root` (their shared, positioned
   * parent). `items`: [{ value, label, code?, dot?, icon?, provider?, tone?,
   * on?, disabled?, title?, test? }]; `code` is a word set as code after the
   * label, `tone: 'danger'` sets an item in the danger colour,
   * `{ separator: true }` is a rule between two groups, and
   * `{ heading: 'Author' }` is a small heading that is no item: the items
   * after it, up to the next heading or rule, are a group it names. `float`
   * places the menu against the window instead of inside `root`, for a
   * trigger whose ancestors would clip it (a table's row). `itemTest` is
   * the `data-test` of an item that names none of its own.
   */
  function showMenu(
    root,
    trigger,
    items,
    onPick,
    { radio = true, align = 'left', float = false, itemTest } = {}
  ) {
    if (openMenu && openMenu.trigger === trigger) {
      closeMenu();
      return;
    }
    closeMenu();
    const menu = el('div', align === 'right' ? 'dp-menu end' : 'dp-menu');
    if (float) menu.classList.add('float');
    menu.setAttribute('role', 'menu');
    // Where the next item goes: the menu, or the group under the last heading.
    let into = menu;
    for (const it of items) {
      if (it.separator) {
        const rule = el('div', 'dp-menu-sep');
        rule.setAttribute('role', 'separator');
        menu.appendChild(rule);
        into = menu;
        continue;
      }
      if (it.heading) {
        into = el('div', 'dp-menu-group');
        into.setAttribute('role', 'group');
        into.setAttribute('aria-label', it.heading);
        const head = el('div', 'dp-menu-h', it.heading);
        head.setAttribute('aria-hidden', 'true');
        into.appendChild(head);
        menu.appendChild(into);
        continue;
      }
      const b = el('button', it.on ? 'dp-menu-i on' : 'dp-menu-i');
      b.type = 'button';
      b.setAttribute('role', radio ? 'menuitemradio' : 'menuitem');
      if (radio) b.setAttribute('aria-checked', String(Boolean(it.on)));
      b.dataset.value = it.value;
      if (it.test || itemTest) b.dataset.test = it.test || itemTest;
      if (it.title) b.title = it.title;
      if (it.disabled) b.disabled = true;
      if (it.dot) {
        const dot = el('i', 'dp-menu-dot');
        dot.dataset.type = it.dot;
        b.appendChild(dot);
      }
      if (it.tone) b.dataset.tone = it.tone;
      if (it.icon) {
        const svg = icon(it.icon);
        if (it.provider) b.dataset.provider = it.provider;
        b.appendChild(svg);
      }
      if (it.node) b.appendChild(it.node);
      b.appendChild(document.createTextNode(it.label));
      if (it.code) b.appendChild(el('code', 'dp-code', it.code));
      if (it.on) b.appendChild(icon('check', { cls: 'dp-menu-check' }));
      b.addEventListener('click', () => {
        closeMenu();
        onPick(it.value);
      });
      into.appendChild(b);
    }
    root.appendChild(menu);
    if (float) {
      const at = floatPosition(
        trigger.getBoundingClientRect(),
        menu.getBoundingClientRect(),
        { width: window.innerWidth, height: window.innerHeight },
        { align }
      );
      menu.style.top = `${at.top}px`;
      menu.style.left = `${at.left}px`;
    }
    trigger.setAttribute('aria-expanded', 'true');
    const { top, left } = trigger.getBoundingClientRect();
    openMenu = { root, trigger, menu, float, from: { top, left } };
    menu.querySelector('.dp-menu-i.on:not(:disabled), .dp-menu-i:not(:disabled)')?.focus();
  }

  /** Whether a menu is open under `node` (a list about to be redrawn closes its own). */
  const menuOpenIn = (node) => Boolean(openMenu && node.contains(openMenu.root));

  /**
   * A dropdown filter: a button reading "Key Value ⌄" that opens a menu of
   * radio items. `options()` is asked on every open, so it follows the data.
   * Returns { root, trigger, set(value) }. With `summary` the choice is the
   * caller's to keep (a menu of more than one group): `options()` answers
   * the items as the menu takes them, each with its own `on`, headings
   * among them; the button reads `summary()`, painted again after
   * `onChange(picked)` and on `refresh()`.
   */
  function dropdown({ key, options, value = '', test, onChange, summary }) {
    const root = el('span', 'dp-dd');
    const trigger = el('button', 'dp-select');
    trigger.type = 'button';
    trigger.setAttribute('aria-haspopup', 'menu');
    trigger.setAttribute('aria-expanded', 'false');
    if (test) trigger.dataset.test = test;
    const k = el('span', 'k', key);
    const v = el('span', 'v');
    trigger.append(k, v, icon('chevron'));
    root.appendChild(trigger);
    let current = value;
    const paint = () => {
      if (summary) {
        v.textContent = summary();
        return;
      }
      const list = options();
      const hit = list.find((o) => o.value === current) || list[0];
      current = hit ? hit.value : '';
      v.textContent = hit ? hit.short || hit.label : '';
      trigger.dataset.value = current;
    };
    trigger.addEventListener('click', (e) => {
      e.stopPropagation();
      showMenu(
        root,
        trigger,
        summary ? options() : options().map((o) => ({ ...o, on: o.value === current })),
        (picked) => {
          if (summary) {
            onChange(picked);
            paint();
            return;
          }
          current = picked;
          paint();
          onChange(picked);
        },
        { itemTest: test ? `${test}-option` : undefined }
      );
    });
    paint();
    return {
      root,
      trigger,
      get value() {
        return current;
      },
      set(next) {
        current = next;
        paint();
      },
      refresh: paint,
    };
  }

  const kit = {
    el,
    ICONS,
    SPEC_ICONS,
    icon,
    fmtBytes,
    fmtDay,
    fmtTime,
    plural,
    shorten,
    meterWidth,
    allowanceSteps,
    monogram,
    appIcon,
    devTag,
    providerTag,
    PLACES,
    placeIcon,
    FILE_KINDS,
    fileKind,
    fileIcon,
    FOLDER_ICONS,
    folderIcon,
    nextSort,
    pickFilter,
    toggle,
    checkbox,
    button,
    copyButton,
    newTabLink,
    termLink,
    showMenu,
    closeMenu,
    menuOpenIn,
    floatPosition,
    dropdown,
  };
  if (typeof window !== 'undefined') window.DappsPageKit = kit;
  if (typeof module !== 'undefined' && module.exports) module.exports = kit;
})();
