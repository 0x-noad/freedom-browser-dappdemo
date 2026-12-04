// freedom://files: the files explorer (SPEC.md §10.5, providers/files.md
// §9.3; board R2-19C): one table across the page, of every file of every
// author and either mark, and of the Radicle repositories dApps seeded, each
// a folder. A row starts with the icon of what it is; its name is followed
// by the DEV tag when it is of the development realm; who it is from is an
// icon and one word (User, Agent, dApp); where it is (its mark and its
// publications) is the Location column's icons; its own actions (its mark,
// Publish to Swarm, Copy, Delete) are in its "⋯" menu. The toolbar's one
// Filter narrows the list by an author and by a place; folders come first
// until a heading is chosen to sort by. freedomAPI is exposed by
// webview-preload.js; the store lives in src/main/dapps. The parts are
// dapps-page-kit.js's.

(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const api = () => (typeof freedomAPI !== 'undefined' ? freedomAPI : null);
  const kit = () => window.DappsPageKit;

  const fmtTime = (t) => (t ? new Date(t).toLocaleString() : '');
  /** The Added column's date: "26 Nov", with the year once it is another year's. */
  const fmtDay = (t) => {
    if (!t) return '';
    const d = new Date(t);
    const sameYear = d.getFullYear() === new Date().getFullYear();
    return d.toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      ...(sameYear ? {} : { year: 'numeric' }),
    });
  };

  // Every file of both realms, the repositories dApps seeded (the folders),
  // what a signing-key change set aside, and the added dApps by key (an
  // author's name and icon).
  let items = [];
  let folders = [];
  let held = [];
  let dapps = new Map();
  let authorFilter = '';
  let placeFilter = '';
  // The row whose file was just copied: its menu button shows a check for a moment.
  let copiedKey = null;
  let copiedTimer = null;
  // The heading chosen to sort by, `{ by, dir }`; while none is, the list
  // reads folders first, then the files newest first.
  let sort = null;
  let filter = null;

  // The providers' display names (SPEC §10.5 slot 1; providers/swarm.md §9.4).
  const PROVIDERS = { swarm: 'Swarm', radicle: 'Radicle' };
  const providerName = (id) => PROVIDERS[id] || id;

  /**
   * Where a file is, as the Location column draws it and the Filter's
   * Location choices read it: each provider that holds a publication record
   * (Swarm first, then Radicle, then any other), then `private` for a
   * private file. A shared file with no record is on this device only: an
   * empty list.
   */
  function placesOf(f) {
    const pubs = f.publications || {};
    const order = (id) => (id === 'swarm' ? 0 : id === 'radicle' ? 1 : 2);
    const places = Object.keys(pubs)
      .sort((a, b) => order(a) - order(b) || a.localeCompare(b))
      .map((id) => ({
        place: id,
        // SPEC §10.5 slot 1: "dApp-reported" where the dApp wrote the record.
        title: `On ${providerName(id)}${pubs[id].verified ? '' : ' · dApp-reported'}`,
      }));
    if (f.visibility === 'private') places.push({ place: 'private', title: 'Private' });
    return places;
  }

  /**
   * A repository a dApp seeded, as a row of the list: a folder. It is named
   * by the repository's name when the node gave one and by its `rad:` id
   * otherwise, and it is on Radicle. Main has neither when it was seeded nor
   * its size, so Added and Size are empty.
   */
  const folderOf = (r) => ({
    folder: true,
    rid: r.rid,
    name: r.name || r.rid,
    author: r.author,
    realm: r.realm,
  });

  const isPublished = (f) => Boolean(f.folder) || Object.keys(f.publications || {}).length > 0;
  /** The Location heading's order: private first, then published, then on this device only. */
  const placeRank = (f) => (f.visibility === 'private' ? 0 : isPublished(f) ? 1 : 2);
  /** The Filter's Location choices: a place's rows, or the shared files that are nowhere but here. */
  const inPlace = (f, place) => {
    if (!place) return true;
    if (f.folder) return place === 'radicle';
    if (place === 'device') return f.visibility !== 'private' && !isPublished(f);
    if (place === 'private') return f.visibility === 'private';
    return Boolean((f.publications || {})[place]);
  };

  /** The inspector's facts, kept on the row: the type, the CID, the dates and each publication's reference. */
  function factsTitle(f) {
    const lines = [`${f.type || 'unknown type'}`, `CID ${f.cid}`];
    if (f.ctime) lines.push(`Added ${fmtTime(f.ctime)}`);
    if (f.mtime) lines.push(`Modified ${fmtTime(f.mtime)}`);
    for (const [id, rec] of Object.entries(f.publications || {}))
      lines.push(`${providerName(id)} ${rec.ref} (${rec.verified ? 'verified by Freedom' : 'dApp-reported'})`);
    return lines.join('\n');
  }

  /** SPEC §6.11, §10.7: the host's unlock prompt, asked for from this page. */
  async function requestUnlock(label) {
    const r = await api().dappsRequestUnlock(label).catch(() => null);
    return Boolean(r && !r.refused);
  }

  /** A damaged store, and the previous identity's entry (§6.11). */
  function renderIdentity(r) {
    const { fmtBytes, plural, button } = kit();
    const notice = $('identity-notice');
    const damaged = r.state === 'unavailable';
    notice.textContent = damaged ? 'The files store is damaged and could not be opened.' : '';
    notice.classList.toggle('hidden', !damaged);
    const prev = $('previous-identity');
    prev.replaceChildren();
    prev.classList.toggle('hidden', !r.previous);
    if (r.previous) {
      prev.appendChild(
        document.createTextNode(
          `From a previous identity: ${fmtBytes(r.previous.used)} in ${plural(r.previous.count, 'file')}, unreadable unless that recovery phrase is imported again.`
        )
      );
      prev.appendChild(
        button({
          text: 'Delete',
          cls: 'dp-act danger',
          test: 'files-purge-previous',
          onClick: async () => {
            if (!window.confirm('Delete the files a previous identity left? This cannot be undone.'))
              return;
            await api().filesPurgePrevious();
            refresh();
          },
        })
      );
    }
  }

  const isDappKey = (author) => author !== 'user' && author !== 'agent';
  const keyOf = (f) => `${f.folder ? 'folder' : f.realm}\u0000${f.author}\u0000${f.folder ? f.rid : f.name}`;
  const targetOf = (f) => ({ realm: f.realm, author: f.author, name: f.name });

  /** An author as the Filter names it: You, Freedom Agent, or the dApp's name (its key once it is removed). */
  function authorOf(key) {
    if (key === 'user') return { name: 'You', icon: null, letter: 'Y' };
    if (key === 'agent') return { name: 'Freedom Agent', icon: null, letter: 'A' };
    const d = dapps.get(key);
    const name = d?.name || key;
    return { name, icon: d?.icon || null, letter: kit().monogram(d?.name || key.replace(/^dev:/, '')) };
  }
  /** The Author cell's word: who a row is from, as one of three kinds. */
  const authorWord = (key) => (key === 'user' ? 'User' : key === 'agent' ? 'Agent' : 'dApp');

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

  /** The Filter's authors: each one with a file or a folder here, and the one that is on, by name. */
  function authorOptions() {
    const authors = [...new Set([...items, ...folders].map((f) => f.author))];
    if (authorFilter && !authors.includes(authorFilter)) authors.push(authorFilter);
    return authors
      .map((a) => ({ value: `author:${a}`, label: authorOf(a).name, on: a === authorFilter }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }

  /**
   * The Filter's places: each with the column's own icon. The two that are
   * only on this device are named by their mark: Files (private) and, last,
   * Files (shared).
   */
  function placeOptions() {
    const { PLACES } = kit();
    return [
      ...Object.entries(PLACES).map(([id, p]) => ({
        value: `place:${id}`,
        label: id === 'private' ? 'Files (private)' : p.label,
        icon: p.icon,
        provider: p.provider,
        tone: p.tone,
        on: id === placeFilter,
      })),
      // Shared and nowhere but here: the Files provider's own icon and tint.
      {
        value: 'place:device',
        label: 'Files (shared)',
        icon: 'folder',
        provider: 'files',
        on: placeFilter === 'device',
      },
    ];
  }

  /**
   * The Filter's menu: All, then the authors under their heading, then the
   * places under theirs. One author and one place can be on together.
   */
  function filterOptions() {
    const authors = authorOptions();
    return [
      { value: '', label: 'All', on: !authorFilter && !placeFilter },
      ...(authors.length ? [{ heading: 'Author' }, ...authors] : []),
      { heading: 'Location' },
      ...placeOptions(),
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

  const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const ORDERS = {
    name: (a, b) => compare(a.name, b.name),
    author: (a, b) => compare(authorOf(a.author).name, authorOf(b.author).name) || compare(a.name, b.name),
    location: (a, b) => compare(placeRank(a), placeRank(b)) || compare(a.name, b.name),
    date: (a, b) => compare(a.ctime || 0, b.ctime || 0) || compare(b.name, a.name),
    // A folder has no size: it sorts before the smallest file.
    size: (a, b) => compare(a.folder ? -1 : a.size, b.folder ? -1 : b.size) || compare(a.name, b.name),
  };

  /**
   * The rows in the order shown. A chosen heading orders folders and files
   * together; while none is chosen the folders come first, then the files,
   * each group newest first (a folder has no date: by name).
   */
  function sortItems(list) {
    const { by, dir } = sort || { by: 'date', dir: -1 };
    const sorted = list.slice().sort((a, b) => ORDERS[by](a, b) * dir);
    return sort ? sorted : kit().foldersFirst(sorted);
  }

  const COLUMNS = [
    ['name', 'Name'],
    ['author', 'Author'],
    ['location', 'Location'],
    ['date', 'Added'],
    ['size', 'Size'],
  ];

  /** What the search reads of a row: its name, a repository's id, and its author by name and by the cell's word. */
  const searchText = (f) =>
    [f.name, f.folder ? f.rid : '', authorOf(f.author).name, authorWord(f.author)].join('\n').toLowerCase();

  /** The files and folders the filters and the search leave, in the order shown. */
  function visibleItems() {
    const q = $('files-search').value.trim().toLowerCase();
    return sortItems(
      [...items, ...folders].filter(
        (f) =>
          (!authorFilter || f.author === authorFilter) &&
          inPlace(f, placeFilter) &&
          (!q || searchText(f).includes(q))
      )
    );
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
      // §10.5: sortable by author, date added and location (which carries the mark).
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

  const NO_MARK = 'Files you or Freedom Agent added are always shared';

  /** A row's menu button: the three dots, or a check for a moment after its file was copied. */
  function paintMore(trigger, name, copied) {
    trigger.setAttribute('aria-label', copied ? `${name} copied` : `Actions for ${name}`);
    trigger.title = copied ? 'Copied' : 'Actions';
    trigger.classList.toggle('done', copied);
    trigger.replaceChildren(kit().icon(copied ? 'check' : 'more'));
  }

  // Delete is every menu's last item, in the danger colour, after a rule.
  const DELETE_ITEMS = [
    { separator: true },
    { value: 'delete', label: 'Delete', icon: 'trash', tone: 'danger', test: 'files-row-delete' },
  ];

  /**
   * A row's menu (its "⋯"). A file's: re-mark it, publish it to Swarm, copy
   * it, delete it; the mark is set as code, as an identifier is in the pane's
   * notes. A folder's: open the repository, copy its id, stop seeding it.
   */
  function rowMenu(f) {
    const { el, showMenu } = kit();
    const k = keyOf(f);
    const root = el('span', 'dp-dd');
    const trigger = el('button', 'dp-morebtn');
    trigger.type = 'button';
    trigger.dataset.test = 'files-more';
    trigger.setAttribute('aria-haspopup', 'menu');
    trigger.setAttribute('aria-expanded', 'false');
    paintMore(trigger, f.name, copiedKey === k);
    const to = f.visibility === 'private' ? 'shared' : 'private';
    const actions = f.folder
      ? {
          open: () => openRepository(f),
          copy: () => copyRepositoryId(f),
          delete: () => confirmUnseed(f),
        }
      : {
          mark: () => remark(f, to),
          publish: () => publishToSwarm(f),
          copy: () => copyFile(f),
          delete: () => confirmDelete(f),
        };
    const lines = f.folder
      ? [
          { value: 'open', label: 'Open', icon: 'launch', test: 'files-row-open' },
          { value: 'copy', label: 'Copy', icon: 'copy', test: 'files-row-copy' },
          ...DELETE_ITEMS,
        ]
      : [
          {
            value: 'mark',
            label: 'Mark ',
            code: to,
            icon: to === 'private' ? 'lock' : 'share',
            test: 'files-row-mark',
            // Only a dApp's file has a mark to change.
            disabled: !isDappKey(f.author),
            title: isDappKey(f.author) ? '' : NO_MARK,
          },
          {
            value: 'publish',
            label: 'Publish to Swarm',
            icon: 'swarm',
            provider: 'swarm',
            test: 'files-row-publish',
          },
          { value: 'copy', label: 'Copy', icon: 'copy', test: 'files-row-copy' },
          ...DELETE_ITEMS,
        ];
    trigger.addEventListener('click', (e) => {
      e.stopPropagation();
      showMenu(root, trigger, lines, (what) => actions[what](), {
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
   * its details page. A dApp that is no longer added has no page to open:
   * its icon and the word, named by its key. The icons are one size, so the
   * words line up down the column.
   */
  function authorCell(f) {
    const { el, icon } = kit();
    const td = el('td');
    td.dataset.test = 'files-author-cell';
    td.dataset.who = isDappKey(f.author) ? 'dapp' : f.author;
    const mini = el('span', 'dp-mini');
    mini.setAttribute('aria-hidden', 'true');
    const word = el('span', 'dp-who-word', authorWord(f.author));
    if (!isDappKey(f.author)) {
      const who = el('span', 'dp-who');
      mini.classList.add('glyph');
      // The Agent's glyph keeps the stroke the chrome draws it with.
      mini.appendChild(f.author === 'agent' ? icon('agent', { strokeWidth: 1.8 }) : icon('user'));
      who.append(mini, word);
      td.appendChild(who);
      return td;
    }
    const a = authorOf(f.author);
    const added = dapps.has(f.author);
    const label = added ? `${a.name}${f.realm === 'dev' ? ' (DEV)' : ''}` : f.author;
    const who = el(added ? 'a' : 'span', 'dp-who');
    who.title = label;
    if (typeof a.icon === 'string' && a.icon.startsWith('data:image/')) {
      const img = document.createElement('img');
      img.src = a.icon;
      img.alt = '';
      mini.appendChild(img);
    } else mini.textContent = a.letter;
    who.append(mini, word);
    if (added) {
      who.href = '#';
      who.setAttribute('aria-label', label);
      who.dataset.test = 'files-author-link';
      who.appendChild(icon('launch', { cls: 'dp-who-go' }));
      who.addEventListener('click', (e) => {
        e.preventDefault();
        api().openInNewTab(`freedom://dapps/${encodeURIComponent(f.author)}`);
      });
    }
    td.appendChild(who);
    return td;
  }

  /**
   * The Name cell: the name, then the yellow DEV tag on a row of the
   * development realm (§10.8): a file in the development pool, whoever added
   * it, or a folder a `dev:` dApp seeded. A name too long for the column is
   * cut short before the tag, which keeps its place.
   */
  function nameCell(f, name) {
    const { el, devTag } = kit();
    const td = el('td', 'name');
    const line = el('span', 'dp-name');
    name.classList.add('dp-name-text');
    line.appendChild(name);
    if (f.realm === 'dev') {
      const tag = devTag();
      tag.dataset.test = 'files-row-dev';
      line.appendChild(tag);
    }
    td.appendChild(line);
    return td;
  }

  /** The cell of a row's menu button. */
  function moreCell(f) {
    const more = kit().el('td', 'more');
    more.appendChild(rowMenu(f));
    return more;
  }

  function fileRow(f) {
    const { el, fmtBytes, placeIcon, fileIcon, fileKind } = kit();
    const places = placesOf(f);
    const tr = el('tr');
    tr.dataset.name = f.name;
    tr.dataset.author = f.author;
    tr.dataset.realm = f.realm;
    tr.dataset.visibility = f.visibility;
    tr.dataset.location = places.map((p) => p.place).join(' ') || 'device';
    tr.dataset.test = 'files-row';
    const kind = el('td', 'kind');
    kind.appendChild(fileIcon(fileKind(f.type, f.name)));
    const nameText = el('span', 'mono', f.name);
    nameText.title = factsTitle(f);
    const name = nameCell(f, nameText);
    // Where the file is, in icons; a shared file that is only here has none.
    const where = el('td', 'where');
    where.dataset.test = 'files-location-cell';
    if (places.length) {
      const marks = el('span', 'dp-places');
      marks.append(...places.map((p) => placeIcon(p.place, p.title)));
      where.appendChild(marks);
    } else {
      // Shared and nowhere but here: the Files icon, as the Filter's Files (shared).
      const mark = el('span', 'dp-place');
      mark.dataset.place = 'files';
      mark.setAttribute('role', 'img');
      mark.setAttribute('aria-label', 'Files (shared)');
      mark.title = 'Files (shared)';
      mark.appendChild(kit().icon('folder'));
      const marks = el('span', 'dp-places');
      marks.appendChild(mark);
      where.appendChild(marks);
    }
    const size = el('td', 'dim num', fmtBytes(f.size));
    const added = el('td', 'dim', fmtDay(f.ctime));
    added.title = fmtTime(f.ctime);
    tr.append(kind, name, authorCell(f), where, added, size, moreCell(f));
    return tr;
  }

  /**
   * A repository a dApp seeded: the folder icon, its name (a link to the
   * repository's page, the destination a `rad:` source has on the details
   * page), the dApp, the Radicle icon. Its `rad:` id is the row's tooltip.
   */
  function folderRow(f) {
    const { el, placeIcon, fileIcon } = kit();
    const tr = el('tr');
    tr.dataset.name = f.name;
    tr.dataset.rid = f.rid;
    tr.dataset.author = f.author;
    tr.dataset.realm = f.realm;
    tr.dataset.location = 'radicle';
    tr.dataset.test = 'files-folder-row';
    tr.title = f.rid;
    const kind = el('td', 'kind');
    kind.appendChild(fileIcon('folder'));
    const link = el('a', 'mono dp-namelink', f.name);
    link.href = '#';
    link.dataset.test = 'files-folder-open';
    link.addEventListener('click', (e) => {
      e.preventDefault();
      openRepository(f);
    });
    const name = nameCell(f, link);
    const where = el('td', 'where');
    where.dataset.test = 'files-location-cell';
    const marks = el('span', 'dp-places');
    marks.appendChild(placeIcon('radicle', 'On Radicle'));
    where.appendChild(marks);
    tr.append(kind, name, authorCell(f), where, el('td', 'dim'), el('td', 'dim num'), moreCell(f));
    return tr;
  }

  /** A private file of a previous build (§8.11): its name, whose it was, and Export and Delete only. */
  function heldRow(f) {
    const { el, fmtBytes, button } = kit();
    const tr = el('tr');
    tr.dataset.test = 'files-held-row';
    const a = authorOf(f.owner);
    const target = { realm: f.realm, owner: f.owner, id: f.id };
    const ctl = el('td', 'acts');
    ctl.append(
      button({
        text: 'Export',
        iconName: 'export',
        cls: 'dp-act',
        test: 'files-held-export',
        onClick: () => api().filesExport({ held: [target] }),
      }),
      button({
        text: 'Delete',
        cls: 'dp-act danger',
        test: 'files-held-delete',
        onClick: async () => {
          if (!window.confirm(`Delete ${f.name} of the previous build? This cannot be undone.`)) return;
          await api().filesDelete({ held: [target] });
          refresh();
        },
      })
    );
    const who = el('td', 'dim', a.name);
    who.title = f.owner;
    tr.append(
      el('td', 'mono', f.name),
      who,
      el('td', 'dim', f.type || ''),
      el('td', 'dim', fmtDay(f.ctime)),
      el('td', 'dim num', fmtBytes(f.size)),
      ctl
    );
    return tr;
  }

  function render() {
    const { closeMenu, menuOpenIn } = kit();
    const shown = visibleItems();
    const table = $('files-table');
    // A row's open menu goes with the rows it was drawn in.
    if (menuOpenIn(table)) closeMenu();
    table.querySelector('thead').replaceChildren(headRow());
    table.querySelector('tbody').replaceChildren(...shown.map((f) => (f.folder ? folderRow(f) : fileRow(f))));
    table.classList.toggle('hidden', shown.length === 0);
    $('files-empty').classList.toggle('hidden', shown.length > 0);
    $('files-empty-text').textContent = items.length + folders.length ? 'No file matches' : 'No files yet';

    const heldShown = held.filter((f) => !authorFilter || f.owner === authorFilter);
    $('held-table').querySelector('tbody').replaceChildren(...heldShown.map(heldRow));
    $('held-section').classList.toggle('hidden', heldShown.length === 0);
  }

  async function loadFiles() {
    const { el, fmtBytes, plural, devTag } = kit();
    const [r, list] = await Promise.all([api().filesList(), api().dappsList().catch(() => [])]);
    dapps = new Map((list || []).map((d) => [d.key, d]));
    renderIdentity(r);
    items = r.items;
    folders = (r.repos || []).map(folderOf);
    held = r.held;
    $('add-files').disabled = !r.ok;
    // The line counts files; a folder is a repository Radicle keeps, not the pool.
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
    ensureFilter();
    paintFilter();
    render();
  }

  /** Delete in a file's menu: the confirm, then main deletes the one file. */
  async function confirmDelete(f) {
    const shared = f.visibility === 'shared';
    if (
      !window.confirm(
        `Delete ${f.name}? This cannot be undone.${shared ? ' dApps reading a shared file will see it disappear.' : ''}`
      )
    )
      return;
    await api().filesDelete({ items: [targetOf(f)] });
    refresh();
  }

  /** Open, and a folder's name: the repository's page, in a new tab. */
  function openRepository(f) {
    api().openInNewTab(f.rid);
  }

  /** Copy in a folder's menu: its `rad:` id, as text; the row's button shows a check for a moment. */
  async function copyRepositoryId(f) {
    const r = await api().copyText(f.rid).catch(() => null);
    if (!r?.success) {
      window.alert('The repository’s id could not be put on the clipboard.');
      return;
    }
    showCopied(f);
  }

  /**
   * Delete in a folder's menu: the node unseeds the repository, as
   * Unseed on the dApp's details page does (the same call in main).
   */
  async function confirmUnseed(f) {
    if (!window.confirm(`Delete ${f.name}? This unseeds the repository on this node.`)) return;
    const r = await api().dappsRadicleUnseed(f.author, f.rid).catch(() => null);
    if (!r?.ok && !r?.refused)
      window.alert('The repository is still seeded: Radicle could not unseed it. Is the Radicle node running?');
    refresh();
  }

  /**
   * Mark shared / Mark private in a row's menu: main applies it under the
   * explorer's own rules (only a dApp's file has a mark to change; marking a
   * file shared needs the vault unlocked, asked for in the pane) and the
   * list is read again, so a refusal shows as the mark it left.
   */
  async function remark(f, visibility) {
    if (!isDappKey(f.author) || f.visibility === visibility) return;
    await api().filesSetVisibilityMany([targetOf(f)], visibility);
    refresh();
  }

  /** What a refused or failed row action says; nothing for a dismissed unlock, which the pane already showed. */
  function refusalText(r, what) {
    if (!r) return `${what} failed.`;
    if (r.refused === 'locked' || r.refused === 'no_identity') return '';
    if (r.refused === 'private_window') return 'Publishing is unavailable in private windows.';
    if (r.refused === 'clipboard_unavailable')
      return 'This file could not be put on the clipboard. Use Export instead.';
    if (r.missing) return 'That file is no longer in your files.';
    return `${what} failed${r.error?.message ? `: ${r.error.message}` : '.'}`;
  }

  /**
   * Publish to Swarm: main stages a copy of the file and answers the id that
   * names it; freedom://publish opens with the file chosen there, and
   * nothing is uploaded until Publish is pressed on that page.
   */
  async function publishToSwarm(f) {
    const r = await api().filesStagePublish(targetOf(f)).catch(() => null);
    if (r?.ok && r.id) {
      api().openInNewTab(`freedom://publish/staged/${r.id}`);
      return;
    }
    const text = refusalText(r, 'Publish to Swarm');
    if (text) window.alert(text);
    refresh();
  }

  /** Copy: main puts the file itself on the system clipboard; the row's button shows a check for a moment. */
  async function copyFile(f) {
    const r = await api().filesCopy(targetOf(f)).catch(() => null);
    if (!r?.ok) {
      const text = refusalText(r, 'Copy');
      if (text) window.alert(text);
      return;
    }
    showCopied(f);
  }

  /** The row's menu button shows a check for a moment. */
  function showCopied(f) {
    copiedKey = keyOf(f);
    clearTimeout(copiedTimer);
    // The check goes back to the dots in place: a menu opened meanwhile stays open.
    copiedTimer = setTimeout(() => {
      copiedKey = null;
      for (const b of document.querySelectorAll('#files-table .dp-morebtn.done'))
        paintMore(b, b.closest('tr').dataset.name, false);
    }, 1200);
    render();
  }

  /** Export asks which files: all of them, or the ones shown when a filter or the search is on. Folders are not exported. */
  function exportFiles() {
    const { showMenu, plural } = kit();
    const shown = visibleItems().filter((f) => !f.folder);
    const choices = [{ value: 'all', label: `All ${plural(items.length, 'file')}` }];
    if (shown.length && shown.length !== items.length)
      choices.push({ value: 'shown', label: `The ${plural(shown.length, 'file')} shown` });
    if (!items.length) return;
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

  async function refresh() {
    if (await sealed()) return;
    await loadFiles();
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
