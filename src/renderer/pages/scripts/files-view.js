// What freedom://files lists and how (SPEC.md §10.5; providers/files.md
// §9.3, providers/swarm.md §9.4, providers/radicle.md §9.3): the rows of
// the table, the folders they are in, the one flat list a search or the
// Filter shows instead, who each row is from and what its menu holds. Pure:
// it reads what main answered (the pool's files, what a signing-key change
// set aside, what the user's nodes hold now) and decides what the page
// draws; files.js draws it. A classic script that sets `window.FilesView`;
// the unit tests load it as a module.

(function () {
  'use strict';

  // The node providers, in the registry's order (SPEC §12.1), with the
  // strings their documents give the page.
  const NODES = {
    swarm: { name: 'Swarm', on: 'On Swarm', off: 'Swarm node is not running' },
    radicle: { name: 'Radicle', on: 'On Radicle', off: 'Radicle node is not running' },
  };

  const isDappKey = (author) => author !== 'user' && author !== 'agent';

  /** A Swarm reference as the node lists a pin: its first 64 hexadecimal characters, lower case. */
  function refOf(value) {
    const text = String(value || '')
      .toLowerCase()
      .replace(/^0x/, '');
    return /^[0-9a-f]{64}$/.test(text.slice(0, 64)) && (text.length === 64 || text.length === 128)
      ? text.slice(0, 64)
      : null;
  }

  /** A provider's folder in the nodes' answer, or null: not asked yet, or the host has no such provider. */
  const nodeOf = (nodes, provider) => (nodes?.folders || []).find((f) => f.provider === provider) || null;

  /**
   * Every row of the page, by where it is: `{ shared, privateOf, heldOf,
   * swarm, radicle }`, with `listed[provider]` (the node's folder is in the
   * answer), `running[provider]` (the node answered) and `publishTo.swarm`
   * (the provider's verb is offered: its node runs and the provider is not
   * unavailable, SPEC §12.4).
   *
   * A row: `{ kind, id, name, author, realm, size, added, places }`, with
   * `kind` one of `file` (a Files entry), `held` (a private file of a
   * previous build), `pin` (a file or a folder pinned on the Swarm node) and
   * `repo` (a repository the Radicle node seeds). `places` is the Location
   * column: the node that holds the row now, as the node itself answered.
   */
  function rowsOf({ items = [], held = [], nodes = null } = {}) {
    const swarm = nodeOf(nodes, 'swarm');
    const radicle = nodeOf(nodes, 'radicle');
    const pins = new Map((swarm?.entries || []).map((e) => [e.ref, e]));

    // providers/swarm.md §9.4: a Files entry is tied to the pin whose
    // reference its verified record carries. A dApp-reported record ties nothing.
    const tiedShared = new Set();
    const tiedAny = new Set();
    const fileRow = (f) => {
      const record = f.publications?.swarm;
      const ref = record?.verified ? refOf(record.ref) : null;
      const pinned = Boolean(ref && pins.has(ref));
      if (pinned) {
        tiedAny.add(ref);
        if (f.visibility !== 'private') tiedShared.add(ref);
      }
      const places = [];
      if (pinned) places.push({ place: 'swarm', title: NODES.swarm.on });
      // The node is not running: the host's own record says it put the file there.
      else if (ref && swarm && !swarm.running)
        places.push({ place: 'swarm', title: NODES.swarm.off, off: true });
      return {
        kind: 'file',
        id: ['file', f.realm, f.author, f.name].join('\u0000'),
        name: f.name,
        author: f.author,
        realm: f.realm,
        type: f.type,
        size: f.size,
        added: f.ctime || null,
        visibility: f.visibility === 'private' ? 'private' : 'shared',
        tied: pinned,
        places,
        file: f,
      };
    };
    const files = items.map(fileRow);

    const heldOf = new Map();
    for (const h of held) {
      const row = {
        kind: 'held',
        id: ['held', h.realm, h.owner, h.id].join('\u0000'),
        name: h.name,
        author: h.owner,
        realm: h.realm,
        type: h.type,
        size: h.size,
        added: h.ctime || null,
        places: [],
        held: h,
      };
      heldOf.set(h.owner, [...(heldOf.get(h.owner) || []), row]);
    }

    const privateOf = new Map();
    for (const row of files) {
      if (row.visibility !== 'private') continue;
      privateOf.set(row.author, [...(privateOf.get(row.author) || []), row]);
    }

    return {
      publishTo: { swarm: Boolean(swarm?.running && swarm.available !== false) },
      listed: { swarm: Boolean(swarm), radicle: Boolean(radicle) },
      running: { swarm: Boolean(swarm?.running), radicle: Boolean(radicle?.running) },
      shared: files.filter((row) => row.visibility === 'shared'),
      privateOf,
      heldOf,
      swarm: (swarm?.entries || []).map((e) => ({
        kind: 'pin',
        id: ['pin', e.ref].join('\u0000'),
        name: e.name || e.ref,
        author: e.author || 'user',
        others: e.others || [],
        outside: Boolean(e.outside),
        realm: e.realm === 'dev' ? 'dev' : 'web',
        what: e.what === 'folder' ? 'folder' : 'file',
        // A folder of files sorts with the repositories, before the files.
        folder: e.what === 'folder',
        size: Number.isFinite(e.size) ? e.size : null,
        added: e.added || null,
        ref: e.ref,
        address: e.address,
        tied: tiedAny.has(e.ref),
        inShared: tiedShared.has(e.ref),
        places: [{ place: 'swarm', title: NODES.swarm.on }],
      })),
      radicle: (radicle?.entries || []).map((e) => ({
        kind: 'repo',
        id: ['repo', e.rid].join('\u0000'),
        // providers/radicle.md §9.3 names a repository by its id; Freedom
        // writes the repository's own name where the node gives one.
        name: e.name || e.rid,
        rid: e.rid,
        author: e.author || 'user',
        others: e.others || [],
        outside: false,
        realm: e.realm === 'dev' ? 'dev' : 'web',
        folder: true,
        size: null,
        added: null,
        places: [{ place: 'radicle', title: NODES.radicle.on }],
      })),
    };
  }

  const total = (rows) => rows.reduce((sum, row) => sum + (Number.isFinite(row.size) ? row.size : 0), 0);

  /**
   * The folders, in the page's order (SPEC §10.5, **Folders**): Shared, one
   * for each node provider of the host, then one for each dApp with a
   * private file or with files held from a previous build, by name. A
   * folder: `{ id, variant, name, author, realm, size, rows, note, sub }`;
   * `note` is the one line of a node that is not running, `sub` a dApp's
   * previous-build folder, which ends its own.
   */
  function foldersOf(rows, { nameOf = (key) => key } = {}) {
    const out = [
      {
        id: 'shared',
        variant: 'shared',
        name: 'Shared',
        author: null,
        realm: 'web',
        size: total(rows.shared),
        rows: rows.shared,
        note: null,
        sub: null,
      },
    ];
    for (const provider of Object.keys(NODES)) {
      if (!rows.listed[provider]) continue;
      out.push({
        id: provider,
        variant: provider,
        name: NODES[provider].name,
        author: null,
        realm: 'web',
        size: null,
        rows: rows[provider],
        note: rows.running[provider] ? null : NODES[provider].off,
        sub: null,
      });
    }
    const dapps = [...new Set([...rows.privateOf.keys(), ...rows.heldOf.keys()])]
      .map((key) => ({ key, name: nameOf(key) }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
    for (const { key, name } of dapps) {
      const own = rows.privateOf.get(key) || [];
      const before = rows.heldOf.get(key) || [];
      const realm = key.startsWith('dev:') ? 'dev' : 'web';
      out.push({
        id: `dapp:${key}`,
        variant: 'private',
        name,
        author: key,
        realm,
        // A dApp's folder counts what it holds from a previous build too.
        size: total(own) + total(before),
        rows: own,
        note: null,
        sub: before.length
          ? {
              id: `held:${key}`,
              variant: 'held',
              name: `${name} (previous build)`,
              author: key,
              realm,
              size: total(before),
              rows: before,
              note: null,
              sub: null,
            }
          : null,
      });
    }
    return out;
  }

  /**
   * The one flat list a search or the Filter shows: the entries of every
   * folder. A pin tied to a Files entry is not listed apart: the file
   * stands for both, with its Location icon and its own menu.
   */
  function flatOf(rows) {
    return [
      ...rows.shared,
      ...[...rows.privateOf.values()].flat(),
      ...[...rows.heldOf.values()].flat(),
      ...rows.swarm.filter((row) => !row.tied),
      ...rows.radicle,
    ];
  }

  // The Filter's places, in its order: the two marks of Files, then each node provider.
  const PLACES = [
    { id: 'shared', label: 'Files (shared)' },
    { id: 'private', label: 'Files (private)' },
    { id: 'swarm', label: NODES.swarm.name },
    { id: 'radicle', label: NODES.radicle.name },
  ];

  /**
   * Whether a row is in one of the Filter's places. A file is in the place
   * of its mark, a held file in Files (private); a node's place takes what
   * shows that node in Location, so a file tied to a pin is in both.
   */
  function inPlace(row, place) {
    if (!place) return true;
    if (place === 'shared') return row.kind === 'file' && row.visibility === 'shared';
    if (place === 'private') return row.kind === 'held' || (row.kind === 'file' && row.visibility === 'private');
    return row.places.some((p) => p.place === place);
  }

  /**
   * Who a row is from, as the Author cell and the Filter name them (SPEC
   * §10.5, **Author**): `{ state, word, name }`, and for an added dApp its
   * `icon`. `state` is `user`, `agent`, `dapp` (added: the cell opens its
   * details page), `removed` (a dApp the user removed: its last name, else
   * its key) or `unknown` (a site that published and was never added).
   */
  function authorOf(key, { dapps = new Map(), gone = {} } = {}) {
    if (key === 'user') return { state: 'user', word: 'User', name: 'User' };
    if (key === 'agent') return { state: 'agent', word: 'Agent', name: 'Agent' };
    const left = gone[key];
    const d = left ? null : dapps.get(key);
    if (d) return { state: 'dapp', word: 'dApp', name: d.name || key, icon: d.icon || null };
    // An author main names nothing about was a dApp once: the pool takes files from no one else.
    if (!left || left.removed) return { state: 'removed', word: 'dApp', name: left?.name || key };
    return { state: 'unknown', word: 'dApp', name: key };
  }

  /**
   * The authors that are no added dApp, from main's two answers: the files'
   * (`fresh`, read again on every change, naming every removed dApp) over
   * the nodes' (`before`, as old as the last time the nodes were asked). Of
   * the older one, a dApp that is added now is left out: it is no longer gone.
   */
  function goneOf(before, fresh, dapps = new Map()) {
    const kept = Object.entries(before || {}).filter(([key]) => !dapps.get(key)?.addedAt);
    return { ...Object.fromEntries(kept), ...(fresh || {}) };
  }

  /** An author by name, with what became of it: "Small Press (removed)", "press.example (not added)". */
  function authorLabel(key, who) {
    const a = authorOf(key, who);
    if (a.state === 'removed') return `${a.name} (removed)`;
    if (a.state === 'unknown') return `${a.name} (not added)`;
    return a.name;
  }

  /**
   * The Author cell's tooltip: an added dApp's name with "(DEV)" for a
   * `dev:` dApp; a removed or never added one's name and which it is;
   * "Added outside Freedom" on a node entry the host has no record of; and,
   * on a row several publishes or seed records made, the others by name.
   */
  function authorTip(row, who) {
    const a = authorOf(row.author, who);
    const lines = [];
    if (a.state === 'dapp') lines.push(`${a.name}${row.realm === 'dev' ? ' (DEV)' : ''}`);
    else if (a.state === 'removed' || a.state === 'unknown') lines.push(authorLabel(row.author, who));
    else if (row.outside) lines.push('Added outside Freedom');
    if (row.others?.length) lines.push(`Also: ${row.others.map((key) => authorLabel(key, who)).join(', ')}`);
    return lines.join('\n');
  }

  /** What the search reads of a row: its name, a node entry's address or id, and its author by name and by the cell's word. */
  function searchText(row, who) {
    const a = authorOf(row.author, who);
    return [
      row.name,
      row.kind === 'repo' ? row.rid : '',
      row.kind === 'pin' ? row.address : '',
      row.kind === 'held' ? 'previous build' : '',
      a.name,
      a.word,
    ]
      .join('\n')
      .toLowerCase();
  }

  /** The rows of the flat list that an author, a place and the search leave. */
  function matching(list, { author = '', place = '', q = '' } = {}, who) {
    const needle = q.trim().toLowerCase();
    return list.filter(
      (row) =>
        (!author || row.author === author) &&
        inPlace(row, place) &&
        (!needle || searchText(row, who).includes(needle))
    );
  }

  const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  /** The Location heading's order: on a node first, then what is in Files alone. */
  const placeRank = (row) => (row.places.length ? 0 : 1);
  const ORDERS = {
    name: (a, b) => compare(a.name, b.name),
    author: (a, b, who) =>
      compare(authorOf(a.author, who).name, authorOf(b.author, who).name) || compare(a.name, b.name),
    location: (a, b) => compare(placeRank(a), placeRank(b)) || compare(a.name, b.name),
    date: (a, b) => compare(a.added || 0, b.added || 0) || compare(b.name, a.name),
    // What has no size sorts before the smallest file.
    size: (a, b) => compare(a.size ?? -1, b.size ?? -1) || compare(a.name, b.name),
  };

  /**
   * Rows in the order shown. A chosen heading (`{ by, dir }`) orders them
   * all together; while none is chosen the repositories and the folders of
   * files come first, then the rest, each group newest first (what has no
   * date: by name).
   */
  function sortRows(list, sort, who) {
    const { by, dir } = sort || { by: 'date', dir: -1 };
    const sorted = list.slice().sort((a, b) => ORDERS[by](a, b, who) * dir);
    return sort ? sorted : [...sorted.filter((row) => row.folder), ...sorted.filter((row) => !row.folder)];
  }

  /**
   * What a row's menu holds, by where the row is (SPEC §10.5, **An entry's
   * menu**), as action ids in order; Delete is always last.
   *
   * - A file in Shared: `publish` (Publish to Swarm; absent while Swarm is
   *   unavailable, and once the node holds the file), `copy`.
   * - A file in a dApp's folder: `to-shared`, `copy`.
   * - A Swarm entry: `open`, `to-shared` (one file only, and not the pin of
   *   a file already in Shared), `copy`.
   * - A repository: `open`, `copy`.
   * - A file of a previous build: `to-shared`, `export`.
   *
   * Nothing of the development realm is copied to Shared (§10.8).
   */
  function menuOf(row, { publishToSwarm = false } = {}) {
    const toShared = row.realm === 'dev' ? [] : ['to-shared'];
    if (row.kind === 'held') return [...toShared, 'export', 'delete'];
    if (row.kind === 'repo') return ['open', 'copy', 'delete'];
    if (row.kind === 'pin')
      return ['open', ...(row.what === 'file' && !row.inShared ? toShared : []), 'copy', 'delete'];
    if (row.visibility === 'private') return [...toShared, 'copy', 'delete'];
    return [...(publishToSwarm && !row.tied ? ['publish'] : []), 'copy', 'delete'];
  }

  /**
   * The Filter's authors: each dApp with an entry, by name, then Agent,
   * then User; `on` is the one chosen, listed even when it has no entry.
   */
  function authorOptions(list, on, who) {
    const keys = new Set(list.map((row) => row.author));
    if (on) keys.add(on);
    const dappKeys = [...keys].filter(isDappKey);
    return [
      ...dappKeys
        .map((key) => ({ key, label: authorLabel(key, who) }))
        .sort((a, b) => a.label.localeCompare(b.label) || a.key.localeCompare(b.key)),
      ...['agent', 'user'].filter((key) => keys.has(key)).map((key) => ({ key, label: authorLabel(key, who) })),
    ];
  }

  const api = {
    NODES,
    PLACES,
    isDappKey,
    refOf,
    rowsOf,
    foldersOf,
    flatOf,
    inPlace,
    authorOf,
    goneOf,
    authorLabel,
    authorTip,
    searchText,
    matching,
    sortRows,
    menuOf,
    authorOptions,
  };
  if (typeof window !== 'undefined') window.FilesView = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
