// freedom://files: the files explorer (SPEC.md §10.5; providers/files.md
// §9.3, providers/swarm.md §9.4, providers/radicle.md §9.3): one table of
// what is in Files and what the user's own nodes hold. Its top level is
// folders that open in place: Shared, one for each node (Swarm, Radicle),
// and one for each dApp with private files, which ends with the folder of
// what a previous build left. A search or the toolbar's Filter shows one
// flat list of the matching entries instead. A row starts with the icon of
// what it is; its name is followed by the DEV tag when it is of the
// development realm; who it is from is an icon and one word (User, Agent,
// dApp); Location is the node that holds it now; its own actions are in its
// "⋯" menu. The page changes no mark: a private file is shared by copying
// it to Shared. What is listed, where, and what each menu holds is
// files-view.js's; this file draws it and runs the actions. freedomAPI is
// exposed by webview-preload.js; the stores and the nodes are asked in
// src/main/dapps. The parts are dapps-page-kit.js's.

(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const api = () => (typeof freedomAPI !== 'undefined' ? freedomAPI : null);
  const kit = () => window.DappsPageKit;
  const view = () => window.FilesView;

  const fmtTime = (t) => kit().fmtTime(t);
  /** The Added column's date: "26 Nov", with the year once it is another year's. */
  const fmtDay = (t) => kit().fmtDay(t);

  // Every file of both realms, what a signing-key change set aside, and the
  // added dApps by key (an author's name and icon).
  let items = [];
  let held = [];
  let dapps = new Map();
  // The authors of files that are no added dApp, as main names them.
  let goneFiles = {};
  // What the user's nodes hold, as they last answered: asked when the page
  // opens, when it regains focus and after an action here on a node, never
  // on a timer, and kept nowhere but here. Null until the first answer.
  let nodes = null;
  let nodesAsk = null;
  // The files' verified Swarm records the node has answered about, and those
  // it is being asked about now.
  const recordsAsked = new Set();
  const recordsAsking = new Set();
  let loaded = false;
  let authorFilter = '';
  let placeFilter = '';
  // The folders that are open. Every folder is closed each time the page opens.
  const open = new Set();
  // The row whose file was just copied: its menu button shows a check for a moment.
  let copiedId = null;
  let copiedTimer = null;
  // The heading chosen to sort by, `{ by, dir }`; while none is, a folder
  // reads repositories and folders of files first, then the files newest first.
  let sort = null;
  let filter = null;

  /**
   * Who the authors are: the added dApps, and what main says of those that
   * are not. The files' answer is the newer one and names every removed
   * dApp; of what the nodes last said, a dApp added since is no longer gone.
   */
  const who = () => ({ dapps, gone: view().goneOf(nodes?.gone, goneFiles, dapps) });
  const rowsNow = () => view().rowsOf({ items, held, nodes });

  /** The facts of a file that have no column, kept on its name: the type, the CID, the dates and each publication's reference. */
  function factsTitle(f) {
    const lines = [`${f.type || 'unknown type'}`, `CID ${f.cid}`];
    if (f.ctime) lines.push(`Added ${fmtTime(f.ctime)}`);
    if (f.mtime) lines.push(`Modified ${fmtTime(f.mtime)}`);
    for (const [id, rec] of Object.entries(f.publications || {}))
      lines.push(
        `${view().NODES[id]?.name || id} ${rec.ref} (${rec.verified ? 'verified by Freedom' : 'dApp-reported'})`
      );
    return lines.join('\n');
  }

  /** SPEC §6.11, §10.7: the host's unlock prompt, asked for from this page. */
  async function requestUnlock(label) {
    const r = await api().dappsRequestUnlock(label).catch(() => null);
    return Boolean(r && !r.refused);
  }

  /** A damaged store. */
  function renderNotice(r) {
    const notice = $('identity-notice');
    const damaged = r.state === 'unavailable';
    notice.textContent = damaged ? 'The files store is damaged and could not be opened.' : '';
    notice.classList.toggle('hidden', !damaged);
  }

  const targetOf = (row) => ({ realm: row.realm, author: row.author, name: row.name });
  const heldTarget = (row) => ({ realm: row.realm, owner: row.held.owner, id: row.held.id });

  // `freedom://files/author/<encodedKey>` (the details page's link, the
  // pane's Files button) opens the explorer with that author on in the Filter.
  function readHashFilter() {
    const [kind, encoded] = location.hash.replace(/^#/, '').split('/');
    authorFilter = '';
    if (kind !== 'author' || !encoded) return;
    try {
      authorFilter = decodeURIComponent(encoded);
    } catch {
      /* not a key: no filter */
    }
  }

  /**
   * The Filter's menu: All, then the authors under their heading (each dApp
   * by name, Agent, User), then the places under theirs (the two marks of
   * Files, then each node). One author and one place can be on together.
   */
  function filterOptions() {
    const rows = rowsNow();
    const authors = view()
      .authorOptions(view().flatOf(rows), authorFilter, who())
      .map((a) => ({ value: `author:${a.key}`, label: a.label, on: a.key === authorFilter }));
    const places = view().PLACES.map((p) => ({
      value: `place:${p.id}`,
      label: p.label,
      ...kit().PLACES[p.id],
      on: p.id === placeFilter,
    }));
    return [
      { value: '', label: 'All', on: !authorFilter && !placeFilter },
      ...(authors.length ? [{ heading: 'Author' }, ...authors] : []),
      { heading: 'Location' },
      ...places,
    ];
  }

  /** What the Filter's button reads: All, or the choices that are on. */
  function filterSummary() {
    const on = filterOptions().filter((o) => o.on && o.value);
    return on.length ? on.map((o) => o.label).join(' · ') : 'All';
  }

  /** The Filter's button carries what is on, as the list reads it. */
  function paintFilter() {
    if (!filter) return;
    filter.refresh();
    filter.trigger.dataset.author = authorFilter;
    filter.trigger.dataset.place = placeFilter;
  }

  function ensureFilter() {
    if (filter) return filter;
    const { dropdown, pickFilter } = kit();
    filter = dropdown({
      key: 'Filter',
      options: filterOptions,
      summary: filterSummary,
      test: 'files-filter',
      onChange: (picked) => {
        ({ author: authorFilter, place: placeFilter } = pickFilter(
          { author: authorFilter, place: placeFilter },
          picked
        ));
        paintFilter();
        render();
      },
    });
    $('filter-slot').replaceWith(filter.root);
    return filter;
  }

  const COLUMNS = [
    ['name', 'Name'],
    ['author', 'Author'],
    ['location', 'Location'],
    ['date', 'Added'],
    ['size', 'Size'],
  ];

  /** Whether the one flat list is shown: a search is typed or the Filter is on. */
  const isFlat = () => Boolean($('files-search').value.trim() || authorFilter || placeFilter);

  /** The rows of the flat list that the Filter and the search leave, in the order shown. */
  function flatRows(rows) {
    const left = view().matching(
      view().flatOf(rows),
      { author: authorFilter, place: placeFilter, q: $('files-search').value },
      who()
    );
    return view().sortRows(left, sort, who());
  }

  function headRow() {
    const { el } = kit();
    const tr = el('tr');
    // The column of each row's icon.
    const kind = el('th', 'kind');
    kind.setAttribute('aria-label', 'Type');
    tr.appendChild(kind);
    for (const [id, label] of COLUMNS) {
      const th = el('th', id === 'size' ? 'num' : id === 'location' ? 'where' : '');
      const b = el('button', 'dp-th', label);
      b.type = 'button';
      b.dataset.sort = id;
      b.dataset.test = 'files-sort';
      // §10.5: a heading sorts the entries inside each folder; the folders keep their order.
      if (sort && sort.by === id) {
        b.appendChild(el('span', 'dp-sort', sort.dir === 1 ? ' ↑' : ' ↓'));
        th.setAttribute('aria-sort', sort.dir === 1 ? 'ascending' : 'descending');
      }
      // Ascending, then descending, then the list's own order again.
      b.addEventListener('click', () => {
        sort = kit().nextSort(sort, id);
        render();
      });
      th.appendChild(b);
      tr.appendChild(th);
    }
    // The column of each row's menu.
    const more = el('th', 'more');
    more.setAttribute('aria-label', 'Actions');
    tr.appendChild(more);
    return tr;
  }

  /** A row's menu button: the three dots, or a check for a moment after its file was copied. */
  function paintMore(trigger, name, copied) {
    trigger.setAttribute('aria-label', copied ? `${name} copied` : `Actions for ${name}`);
    trigger.title = copied ? 'Copied' : 'Actions';
    trigger.classList.toggle('done', copied);
    trigger.replaceChildren(kit().icon(copied ? 'check' : 'more'));
  }

  // A menu's items, by the ids files-view.js lists for a row. Delete is every
  // menu's last item, in the danger colour, after a rule.
  const MENU_ITEMS = {
    publish: {
      label: 'Publish to Swarm',
      icon: 'swarm',
      provider: 'swarm',
      test: 'files-row-publish',
    },
    'to-shared': { label: 'Copy to Shared', icon: 'to-shared', test: 'files-row-to-shared' },
    open: { label: 'Open', icon: 'launch', test: 'files-row-open' },
    copy: { label: 'Copy', icon: 'copy', test: 'files-row-copy' },
    export: { label: 'Export', icon: 'export', test: 'files-row-export' },
    delete: { label: 'Delete', icon: 'trash', tone: 'danger', test: 'files-row-delete' },
  };

  /** What each item of a row's menu does, by the kind of row. */
  const ACTIONS = {
    file: {
      publish: (row) => publishToSwarm(row),
      'to-shared': (row) => copyToShared(row),
      copy: (row) => copyFile(row),
      delete: (row) => confirmDelete(row),
    },
    held: {
      'to-shared': (row) => copyToShared(row),
      export: (row) => api().filesExport({ held: [heldTarget(row)] }),
      delete: (row) => confirmDeleteHeld(row),
    },
    pin: {
      open: (row) => api().openInNewTab(row.address),
      'to-shared': (row) => copyToShared(row),
      copy: (row) => copyAddress(row, row.address),
      delete: (row) => confirmNodeDelete(row),
    },
    repo: {
      open: (row) => openRepository(row),
      copy: (row) => copyAddress(row, row.rid),
      delete: (row) => confirmNodeDelete(row),
    },
  };

  /** A row's menu (its "⋯"): what files-view.js lists for the row, in that order. */
  function rowMenu(row, publishToSwarm) {
    const { el, showMenu } = kit();
    const root = el('span', 'dp-dd');
    const trigger = el('button', 'dp-morebtn');
    trigger.type = 'button';
    trigger.dataset.test = 'files-more';
    trigger.setAttribute('aria-haspopup', 'menu');
    trigger.setAttribute('aria-expanded', 'false');
    paintMore(trigger, row.name, copiedId === row.id);
    const lines = view()
      .menuOf(row, { publishToSwarm })
      .flatMap((id) => [
        ...(id === 'delete' ? [{ separator: true }] : []),
        { value: id, ...MENU_ITEMS[id] },
      ]);
    trigger.addEventListener('click', (e) => {
      e.stopPropagation();
      showMenu(root, trigger, lines, (what) => ACTIONS[row.kind][what](row), {
        radio: false,
        align: 'right',
        float: true,
      });
    });
    root.appendChild(trigger);
    return root;
  }

  /**
   * The Author cell: an icon, then one word. The user's rows: a person and
   * **User**. The Agent's: the chrome's Agent glyph and **Agent**. A dApp's:
   * its own small icon and the word **dApp**, named by its tooltip (the
   * dApp's name, with "(DEV)" for a `dev:` dApp, §10.8); icon, word and the
   * arrow that shows after the word on hover and on focus are one link to
   * its details page. A dApp the user removed keeps the word: a grey bin on
   * a grey ground, its last name and "(removed)" in the tooltip, and no
   * link. A site that published and was never added: the word, a grey
   * question mark, and its address and "(not added)". The icons are one
   * size, so the words line up down the column.
   */
  function authorCell(row) {
    const { el, icon } = kit();
    const td = el('td');
    td.dataset.test = 'files-author-cell';
    const a = view().authorOf(row.author, who());
    td.dataset.who = a.state === 'user' || a.state === 'agent' ? a.state : 'dapp';
    td.dataset.state = a.state;
    const tip = view().authorTip(row, who());
    const mini = el('span', 'dp-mini');
    mini.setAttribute('aria-hidden', 'true');
    const word = el('span', 'dp-who-word', a.word);
    const linked = a.state === 'dapp';
    const cell = el(linked ? 'a' : 'span', 'dp-who');
    if (tip) cell.title = tip;
    if (a.state === 'user' || a.state === 'agent') {
      mini.classList.add('glyph');
      // The Agent's glyph keeps the stroke the chrome draws it with.
      mini.appendChild(a.state === 'agent' ? icon('agent', { strokeWidth: 1.8 }) : icon('user'));
    } else if (!linked) {
      mini.classList.add(a.state === 'removed' ? 'gone' : 'unknown');
      mini.appendChild(icon(a.state === 'removed' ? 'trash' : 'unknown'));
    } else if (typeof a.icon === 'string' && a.icon.startsWith('data:image/')) {
      const img = document.createElement('img');
      img.src = a.icon;
      img.alt = '';
      mini.appendChild(img);
    } else mini.textContent = kit().monogram(a.name.replace(/^dev:/, ''));
    cell.append(mini, word);
    if (linked) {
      cell.href = '#';
      cell.setAttribute('aria-label', tip);
      cell.dataset.test = 'files-author-link';
      cell.appendChild(icon('launch', { cls: 'dp-who-go' }));
      cell.addEventListener('click', (e) => {
        e.preventDefault();
        // The link of a folder's row opens the page and leaves the folder as it is.
        e.stopPropagation();
        api().openInNewTab(`freedom://dapps/${encodeURIComponent(row.author)}`);
      });
    }
    td.appendChild(cell);
    return td;
  }

  /**
   * The Name cell: the name, then the yellow DEV tag on a row of the
   * development realm (§10.8), then `tag` in muted words (a held file's
   * "previous build" in the flat list). A name too long for the column is
   * cut short before the tags, which keep their place.
   */
  function nameCell(row, name, tag) {
    const { el, devTag } = kit();
    const td = el('td', 'name');
    const line = el('span', 'dp-name');
    name.classList.add('dp-name-text');
    line.appendChild(name);
    if (row.realm === 'dev') {
      const dev = devTag();
      dev.dataset.test = 'files-row-dev';
      line.appendChild(dev);
    }
    if (tag) {
      const words = el('span', 'dp-ftag', tag);
      words.dataset.test = 'files-row-tag';
      line.appendChild(words);
    }
    td.appendChild(line);
    return td;
  }

  /** The icon of what an entry is: a file's family, a folder of files, a repository. */
  function kindIcon(row) {
    const { fileIcon, fileKind } = kit();
    if (row.kind === 'repo') {
      const mark = fileIcon('folder');
      mark.classList.add('dp-repo');
      return mark;
    }
    if (row.kind === 'pin' && row.what === 'folder') return fileIcon('folder', 'Folder');
    return fileIcon(fileKind(row.type, row.name));
  }

  /**
   * An entry's name, as plain text: no name in the table is a link, an entry
   * is opened from its menu. The name's tooltip is a file's facts, a Swarm
   * entry's address or a repository's id.
   */
  function nameNode(row) {
    const { el } = kit();
    const text = el('span', 'mono', row.name);
    if (row.kind === 'file') text.title = factsTitle(row.file);
    else if (row.kind === 'pin') text.title = row.address;
    else if (row.kind === 'repo') text.title = row.rid;
    else if (row.kind === 'held')
      text.title = [row.type || 'unknown type', row.added ? `Added ${fmtTime(row.added)}` : ''].filter(Boolean).join('\n');
    return text;
  }

  const ROW_TESTS = { file: 'files-row', held: 'files-held-row', pin: 'files-pin-row', repo: 'files-repo-row' };

  /**
   * An entry's row. `depth` is how far in it is set: 0 in the flat list, 1
   * inside a folder, 2 inside a previous-build folder.
   */
  function entryRow(row, { depth = 0, publishToSwarm = false } = {}) {
    const { el, fmtBytes, placeIcon } = kit();
    const tr = el('tr', depth === 2 ? 'dp-child dp-child2' : depth === 1 ? 'dp-child' : '');
    tr.dataset.test = ROW_TESTS[row.kind];
    tr.dataset.kind = row.kind;
    tr.dataset.name = row.name;
    tr.dataset.author = row.author;
    tr.dataset.realm = row.realm;
    if (row.kind === 'file') tr.dataset.visibility = row.visibility;
    if (row.kind === 'repo') tr.dataset.rid = row.rid;
    if (row.kind === 'pin') tr.dataset.ref = row.ref;
    tr.dataset.location = row.places.map((p) => p.place).join(' ');
    const kind = el('td', 'kind');
    kind.appendChild(kindIcon(row));
    const name = nameCell(row, nameNode(row), depth === 0 && row.kind === 'held' ? 'previous build' : '');
    // The node that holds the entry now; what is in Files alone has none.
    const where = el('td', 'where');
    where.dataset.test = 'files-location-cell';
    if (row.places.length) {
      const marks = el('span', 'dp-places');
      for (const p of row.places) {
        const mark = placeIcon(p.place, p.title);
        // The node is not running: the icon is the host's own record, dimmed.
        if (p.off) mark.classList.add('off');
        marks.appendChild(mark);
      }
      where.appendChild(marks);
    }
    const added = el('td', 'dim', fmtDay(row.added));
    if (row.added) added.title = fmtTime(row.added);
    const size = el('td', 'dim num', Number.isFinite(row.size) ? fmtBytes(row.size) : '');
    const more = el('td', 'more');
    more.appendChild(rowMenu(row, publishToSwarm));
    tr.append(kind, name, authorCell(row), where, added, size, more);
    return tr;
  }

  /** Opens or closes a folder in place. A folder inside closes with it, and stays closed when it opens again. */
  function toggleFolder(folder) {
    if (open.has(folder.id)) {
      open.delete(folder.id);
      if (folder.sub) open.delete(folder.sub.id);
    } else open.add(folder.id);
    render();
    // The rows were drawn again: the keyboard stays on the folder's own twist.
    for (const tr of $('files-table').querySelectorAll('tr.dp-folder'))
      if (tr.dataset.folder === folder.id) tr.querySelector('.dp-twist').focus();
  }

  /**
   * A folder's row: its twist and icon, its name, and the total size of
   * what is in it for a dApp's folder, its previous-build folder and Shared.
   * No Author, no Location, no date and no menu: a dApp's folder names its
   * dApp, and that name is the link (`folderName`). The whole row opens and
   * closes it.
   */
  function folderRow(folder, depth) {
    const { el, icon, fmtBytes, folderIcon } = kit();
    const isOpen = open.has(folder.id);
    const tr = el('tr', depth ? 'dp-folder dp-child dp-sub' : 'dp-folder');
    tr.dataset.test = 'files-folder';
    tr.dataset.folder = folder.id;
    tr.dataset.variant = folder.variant;
    tr.dataset.name = folder.name;
    tr.dataset.open = String(isOpen);
    const kind = el('td', 'kind');
    const twist = el('button', 'dp-twist');
    twist.type = 'button';
    twist.dataset.test = 'files-folder-twist';
    twist.setAttribute('aria-expanded', String(isOpen));
    twist.setAttribute('aria-label', `${isOpen ? 'Close' : 'Open'} ${folder.name}`);
    twist.appendChild(icon('twist'));
    kind.append(twist, folderIcon(folder.variant));
    const name = nameCell(folder, folderName(folder));
    const size = el('td', 'dim num', folder.size === null ? '' : fmtBytes(folder.size));
    size.dataset.test = 'files-folder-size';
    tr.append(kind, name, el('td'), el('td', 'where'), el('td', 'dim'), size, el('td', 'more'));
    tr.addEventListener('click', () => toggleFolder(folder));
    return tr;
  }

  /**
   * A folder's name. A dApp's folder and its previous-build folder: the name
   * is a link to the dApp's details page, as the Author cell's word is, and
   * on hover and on focus it is underlined and the arrow shows after it. A
   * dApp the user removed or a site never added: the name alone, its
   * tooltip saying which. Other folders: the name alone.
   */
  function folderName(folder) {
    const { el, icon } = kit();
    const text = el('span', 'dp-fname', folder.name);
    if (!folder.author) return text;
    const a = view().authorOf(folder.author, who());
    const tip = view().authorTip({ author: folder.author, realm: folder.realm }, who());
    if (a.state !== 'dapp') {
      if (tip) text.title = tip;
      return text;
    }
    const link = el('a', 'dp-flink');
    link.href = '#';
    link.title = tip;
    link.setAttribute('aria-label', tip);
    link.dataset.test = 'files-folder-link';
    link.append(text, icon('launch', { cls: 'dp-who-go' }));
    link.addEventListener('click', (e) => {
      e.preventDefault();
      // The link opens the page and leaves the folder as it is.
      e.stopPropagation();
      api().openInNewTab(`freedom://dapps/${encodeURIComponent(folder.author)}`);
    });
    return link;
  }

  /** The one line of an open folder with nothing in it: a node that is not running says so. */
  function noteRow(text, depth) {
    const { el } = kit();
    const tr = el('tr', depth === 2 ? 'dp-child dp-child2 dp-foldernote' : 'dp-child dp-foldernote');
    tr.dataset.test = 'files-folder-note';
    tr.appendChild(el('td', 'kind'));
    const line = el('td', 'dim', text);
    line.colSpan = COLUMNS.length + 1;
    tr.appendChild(line);
    return tr;
  }

  /** What an open folder shows beneath its row: its entries, or its one line. */
  function insideOf(folder, depth, publishToSwarm) {
    const list = view().sortRows(folder.rows, sort, who());
    if (list.length) return list.map((row) => entryRow(row, { depth, publishToSwarm }));
    // Shared and a node's folder alone can be open with nothing in them. A
    // dApp's folder is there for what it holds: its files, or the folder of
    // what a previous build left.
    if (folder.variant === 'private' || folder.variant === 'held') return [];
    return [noteRow(folder.note || (folder.variant === 'shared' ? 'No files yet' : 'Empty'), depth)];
  }

  /** The folders, each followed by what it shows while it is open. */
  function treeRows(rows) {
    const out = [];
    const nameOf = (key) => view().authorOf(key, who()).name;
    for (const folder of view().foldersOf(rows, { nameOf })) {
      out.push(folderRow(folder, 0));
      if (!open.has(folder.id)) continue;
      out.push(...insideOf(folder, 1, rows.publishTo.swarm));
      if (!folder.sub) continue;
      out.push(folderRow(folder.sub, 1));
      if (open.has(folder.sub.id)) out.push(...insideOf(folder.sub, 2, rows.publishTo.swarm));
    }
    return out;
  }

  function render() {
    const { closeMenu, menuOpenIn } = kit();
    const rows = rowsNow();
    const flat = isFlat();
    const table = $('files-table');
    // A row's open menu goes with the rows it was drawn in.
    if (menuOpenIn(table)) closeMenu();
    const drawn = flat
      ? flatRows(rows).map((row) => entryRow(row, { publishToSwarm: rows.publishTo.swarm }))
      : treeRows(rows);
    table.classList.toggle('dp-tree', !flat);
    table.dataset.view = flat ? 'flat' : 'folders';
    table.querySelector('thead').replaceChildren(headRow());
    table.querySelector('tbody').replaceChildren(...drawn);
    // The folders are always there; only the flat list can come up empty.
    table.classList.toggle('hidden', drawn.length === 0);
    $('files-empty').classList.toggle('hidden', drawn.length > 0);
  }

  /**
   * The verified Swarm records the node has not answered about: the host
   * just published the file (Publish to Swarm, from this page), after the
   * node last answered. A record the node's answer holds, and every record
   * there on the page's first look (which asked the nodes itself), is done with.
   */
  function newSwarmRecords() {
    const pinned = new Set(
      ((nodes?.folders || []).find((f) => f.provider === 'swarm')?.entries || []).map((e) => e.ref)
    );
    const fresh = [];
    for (const f of items) {
      const record = f.publications?.swarm;
      const ref = record?.verified ? view().refOf(record.ref) : null;
      if (!ref || recordsAsked.has(ref) || recordsAsking.has(ref)) continue;
      if (!loaded || pinned.has(ref)) recordsAsked.add(ref);
      else fresh.push(ref);
    }
    return fresh;
  }

  /**
   * Asks the nodes once more for records they have not answered about. A
   * question that was out already may be older than the publish, so it is
   * not this one's answer; a record is done with only when an answer came.
   */
  async function askForRecords(fresh) {
    for (const ref of fresh) recordsAsking.add(ref);
    const answered = await askNodesAgain();
    for (const ref of fresh) {
      recordsAsking.delete(ref);
      if (answered) recordsAsked.add(ref);
    }
  }

  async function loadFiles() {
    const { el, fmtBytes, plural, devTag } = kit();
    const [r, list] = await Promise.all([api().filesList(), api().dappsList().catch(() => [])]);
    dapps = new Map((list || []).map((d) => [d.key, d]));
    renderNotice(r);
    items = r.items;
    held = r.held;
    goneFiles = r.gone || {};
    // The page's first look asked the nodes already; after that, a publish
    // the host recorded since their last answer has them asked once more.
    const fresh = newSwarmRecords();
    if (fresh.length) askForRecords(fresh);
    $('add-files').disabled = !r.ok;
    // The line counts the pool's files; what a node holds counts toward no figure.
    const u = r.summary;
    $('pool-usage').textContent =
      `${plural(u.poolCount, 'file')} · ${fmtBytes(u.poolUsed)} of ${fmtBytes(u.poolCap)}`;
    // §10.8: the development pool is separate; its usage is beside the pool's when it holds anything.
    const dev = r.devSummary;
    const devBox = $('dev-usage');
    devBox.replaceChildren();
    devBox.classList.toggle('hidden', !dev?.poolCount);
    if (dev?.poolCount)
      devBox.append(
        devTag(),
        el('span', 'dp-dev-figures', `${plural(dev.poolCount, 'file')} · ${fmtBytes(dev.poolUsed)}`)
      );
    loaded = true;
    ensureFilter();
    paintFilter();
    render();
  }

  /**
   * Asks the user's nodes what they hold now (§10.5, **Asking the nodes**).
   * One question is out at a time. The table is drawn again only when the
   * answer differs from the last, so a menu open on a row stays open.
   */
  function askNodes() {
    if (nodesAsk) return nodesAsk;
    nodesAsk = api()
      .filesNodes()
      .catch(() => null)
      .then((r) => {
        nodesAsk = null;
        if (!r || !Array.isArray(r.folders)) return false;
        const same = JSON.stringify(r) === JSON.stringify(nodes);
        nodes = r;
        if (!loaded || same) return true;
        paintFilter();
        render();
        return true;
      });
    return nodesAsk;
  }

  /**
   * After something changed what a node holds: an answer asked for before it
   * is not the one waited on. Answers whether the nodes answered.
   */
  async function askNodesAgain() {
    if (nodesAsk) await nodesAsk;
    return askNodes();
  }

  /**
   * Delete on a file: the confirm, then main deletes the one file. It goes
   * from Files and from nowhere else: a copy the Swarm node holds stays
   * listed in the Swarm folder.
   */
  async function confirmDelete(row) {
    const notes = [
      row.visibility === 'shared' ? ' dApps reading a shared file will see it disappear.' : '',
      row.tied ? ' The copy on your Swarm node stays.' : '',
    ];
    if (!window.confirm(`Delete ${row.name}? This cannot be undone.${notes.join('')}`)) return;
    await api().filesDelete({ items: [targetOf(row)] });
    refresh();
  }

  /** Delete on a file of a previous build. */
  async function confirmDeleteHeld(row) {
    if (!window.confirm(`Delete ${row.name} of the previous build? This cannot be undone.`)) return;
    await api().filesDelete({ held: [heldTarget(row)] });
    refresh();
  }

  /** Open on a repository: its page, in a new tab. */
  function openRepository(row) {
    api().openInNewTab(row.rid);
  }

  /** Copy on a node entry: its `bzz://` address or its `rad:` id, as text; the row's button shows a check for a moment. */
  async function copyAddress(row, text) {
    const r = await api().copyText(text).catch(() => null);
    if (!r?.success) {
      window.alert(
        row.kind === 'repo'
          ? 'The repository’s id could not be put on the clipboard.'
          : 'The address could not be put on the clipboard.'
      );
      return;
    }
    showCopied(row);
  }

  /**
   * Delete on a node entry: it leaves the node and nothing else changes. A
   * Swarm entry is unpinned (a file of it in Files stays, and loses its
   * Location icon); a repository is unseeded, as Unseed on a details page does.
   */
  async function confirmNodeDelete(row) {
    const swarm = row.kind === 'pin';
    const text = swarm
      ? `Delete ${row.name}? This removes it from your Swarm node. It stays on the Swarm network until its postage runs out.`
      : `Delete ${row.name}? This unseeds the repository on this node.`;
    if (!window.confirm(text)) return;
    const r = await api()
      .filesNodeDelete(
        swarm
          ? { provider: 'swarm', ref: row.ref }
          : { provider: 'radicle', rid: row.rid }
      )
      .catch(() => null);
    // The node no longer holds it: there is nothing to say, and the next answer takes the row away.
    if (!r?.ok && !r?.missing)
      window.alert(
        swarm
          ? 'It is still on your Swarm node: the node could not remove it. Is the Swarm node running?'
          : 'The repository is still seeded: Radicle could not unseed it. Is the Radicle node running?'
      );
    await askNodesAgain();
  }

  /** What a refused or failed row action says; nothing for a dismissed unlock, which the pane already showed. */
  function refusalText(r, what, row) {
    if (!r) return `${what} failed.`;
    if (r.refused === 'locked' || r.refused === 'no_identity') return '';
    if (r.refused === 'private_window') return 'Publishing is unavailable in private windows.';
    if (r.refused === 'clipboard_unavailable')
      return 'This file could not be put on the clipboard. Use Export instead.';
    if (r.refused === 'development') return 'A file of the development realm is not copied to Shared.';
    if (r.refused === 'private') return 'A private file is not published to Swarm.';
    if (r.missing)
      return row?.kind === 'pin'
        ? 'Your Swarm node did not give that file.'
        : 'That file is no longer in your files.';
    const why = r.error?.data?.reason || r.error?.message;
    return `${what} failed${why ? `: ${why}` : '.'}`;
  }

  /**
   * Publish to Swarm: main stages a copy of the file and answers the id that
   * names it; freedom://publish opens with the file chosen there, and
   * nothing is uploaded until Publish is pressed on that page.
   */
  async function publishToSwarm(row) {
    const r = await api().filesStagePublish(targetOf(row)).catch(() => null);
    if (r?.ok && r.id) {
      api().openInNewTab(`freedom://publish/staged/${r.id}`);
      return;
    }
    const text = refusalText(r, 'Publish to Swarm', row);
    if (text) window.alert(text);
    refresh();
  }

  /** Copy: main puts the file itself on the system clipboard; the row's button shows a check for a moment. */
  async function copyFile(row) {
    const r = await api().filesCopy(targetOf(row)).catch(() => null);
    if (!r?.ok) {
      const text = refusalText(r, 'Copy', row);
      if (text) window.alert(text);
      return;
    }
    showCopied(row);
  }

  /**
   * Copy to Shared: main adds a copy to Shared with the user as its author,
   * as Add would, and leaves the original as it is. A dApp's private file
   * and a file of a previous build need the vault unlocked, asked for in the
   * pane; the one file a Swarm entry is, is read from the node. The row's
   * button shows a check for a moment.
   */
  async function copyToShared(row) {
    const target =
      row.kind === 'held'
        ? { from: 'held', ...heldTarget(row) }
        : row.kind === 'pin'
          ? { from: 'swarm', ref: row.ref }
          : { from: 'file', ...targetOf(row) };
    const r = await api().filesCopyToShared(target).catch(() => null);
    if (!r?.ok) {
      const text = refusalText(r, 'Copy to Shared', row);
      if (text) window.alert(text);
      return;
    }
    showCopied(row);
    refresh();
  }

  /** The row's menu button shows a check for a moment. */
  function showCopied(row) {
    copiedId = row.id;
    clearTimeout(copiedTimer);
    // The check goes back to the dots in place: a menu opened meanwhile stays open.
    copiedTimer = setTimeout(() => {
      copiedId = null;
      for (const b of document.querySelectorAll('#files-table .dp-morebtn.done'))
        paintMore(b, b.closest('tr').dataset.name, false);
    }, 1200);
    render();
  }

  /**
   * Export asks which files: all of them, or the ones shown when a filter or
   * the search is on. Only Files entries are exported: never what a node holds.
   */
  function exportFiles() {
    const { showMenu, plural } = kit();
    if (!items.length) return;
    const shown = isFlat() ? flatRows(rowsNow()).filter((row) => row.kind === 'file') : [];
    const choices = [{ value: 'all', label: `All ${plural(items.length, 'file')}` }];
    if (shown.length && shown.length !== items.length)
      choices.push({ value: 'shown', label: `The ${plural(shown.length, 'file')} shown` });
    showMenu(
      $('export-root'),
      $('export-files'),
      choices,
      (which) => api().filesExport({ items: (which === 'shown' ? shown : items).map(targetOf) }),
      { radio: false, align: 'right', itemTest: 'files-export-choice' }
    );
  }

  /**
   * SPEC §6.11, §10.7: while no identity exists the create identity screen,
   * and before the first unlock of a session the locked screen, and nothing
   * else: no list, figure or control.
   */
  async function sealed() {
    const st = await api().dappsIdentityState().catch(() => null);
    const none = Boolean(st && !st.exists);
    const on = Boolean(st && st.exists && st.sealed);
    $('no-identity').classList.toggle('hidden', !none);
    $('unlock').classList.toggle('hidden', !on);
    $('explorer').classList.toggle('hidden', on || none);
    return on || none;
  }

  /**
   * Reads Files again. The nodes are asked the first time, and after that
   * only when the page regains focus or acts on one: until then the folders
   * of the nodes are drawn from their last answer.
   */
  async function refresh() {
    if (await sealed()) {
      nodes = null;
      loaded = false;
      recordsAsked.clear();
      recordsAsking.clear();
      return;
    }
    if (!nodes) {
      // A node on this machine answers at once; the files do not wait for one that is slow.
      const answered = askNodes();
      await Promise.race([answered, new Promise((resolve) => setTimeout(resolve, 400))]);
    }
    await loadFiles();
  }

  /** The page is looked at again: the nodes are asked what they hold now. */
  function regainedFocus() {
    if (!loaded || $('explorer').classList.contains('hidden')) return;
    askNodes();
  }

  function wire() {
    $('files-search').addEventListener('input', render);
    $('add-files').addEventListener('click', async () => {
      const r = await api().filesAdd();
      if (r.errors?.length)
        window.alert(
          r.errors.map((e) => `${e.file}: ${e.error.data?.reason || e.error.message}`).join('\n')
        );
      loadFiles();
    });
    $('export-files').addEventListener('click', (e) => {
      e.stopPropagation();
      exportFiles();
    });
    $('unlock-btn').addEventListener('click', async () => {
      await requestUnlock('Open your dApp files');
      refresh();
    });
    // §10.7: Create identity is the host's onboarding, opened by the chrome.
    $('identity-btn').addEventListener('click', async () => {
      await api().dappsRequestIdentity().catch(() => null);
      refresh();
    });
    if (api().onDappsChanged) api().onDappsChanged(() => refresh());
    window.addEventListener('focus', regainedFocus);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') regainedFocus();
    });
    // The page's tab is reused for another dApp's link: a new fragment, no load.
    window.addEventListener('hashchange', () => {
      readHashFilter();
      refresh();
    });
  }

  if (!api()) {
    document.body.textContent = 'freedomAPI is unavailable on this page.';
    return;
  }
  readHashFilter();
  wire();
  refresh();
})();
