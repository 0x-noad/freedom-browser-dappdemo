// freedom://files: the files explorer (SPEC.md §10.5, providers/files.md
// §9.3; board R2-19C): one table across the page, of every file of every
// author and either mark. freedomAPI is exposed by webview-preload.js; the
// store lives in src/main/dapps. The parts are dapps-page-kit.js's.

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

  // Every file of both realms, what a signing-key change set aside, and the
  // added dApps by key (an author's name and icon).
  let items = [];
  let held = [];
  let dapps = new Map();
  let selected = new Set();
  let authorFilter = '';
  let markFilter = '';
  // The list reads newest first until a column is chosen.
  let sortBy = 'date';
  let sortDir = -1;
  let sortChosen = false;
  let filters = null;

  // The providers' display names for the location column (SPEC §10.5 slot 1; providers/swarm.md §9.4).
  const PROVIDERS = { swarm: 'Swarm' };
  const providerName = (id) => PROVIDERS[id] || id;

  /** SPEC §10.5 slot 1: the provider names that hold a record, "dApp-reported" where the dApp wrote it. */
  function locationText(f) {
    const pubs = f.publications || {};
    const ids = Object.keys(pubs);
    if (!ids.length) return 'local';
    return ids
      .map((id) => `${providerName(id)}${pubs[id].verified ? '' : ' · dApp-reported'}`)
      .join(', ');
  }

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
  const keyOf = (f) => `${f.realm}\u0000${f.author}\u0000${f.name}`;
  const targetOf = (f) => ({ realm: f.realm, author: f.author, name: f.name });

  /** An author as the list names it: You, Freedom Agent, or the dApp's name (its key once it is removed). */
  function authorOf(key) {
    if (key === 'user') return { name: 'You', icon: null, letter: 'Y' };
    if (key === 'agent') return { name: 'Freedom Agent', icon: null, letter: 'A' };
    const d = dapps.get(key);
    const name = d?.name || key;
    return { name, icon: d?.icon || null, letter: kit().monogram(d?.name || key.replace(/^dev:/, '')) };
  }

  // `freedom://files/author/<encodedKey>` (the details page's link, the
  // pane's Files button) opens the explorer filtered to that author.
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

  function authorOptions() {
    const authors = [...new Set(items.map((f) => f.author))];
    if (authorFilter && !authors.includes(authorFilter)) authors.push(authorFilter);
    return [
      { value: '', label: 'All' },
      ...authors
        .map((a) => ({ value: a, label: authorOf(a).name }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    ];
  }

  const MARKS = [
    { value: '', label: 'All' },
    { value: 'shared', label: 'shared' },
    { value: 'private', label: 'private' },
  ];

  function ensureFilters() {
    if (filters) return filters;
    const { dropdown } = kit();
    const author = dropdown({
      key: 'Author',
      options: authorOptions,
      value: authorFilter,
      test: 'files-author',
      onChange: (v) => {
        authorFilter = v;
        render();
      },
    });
    const mark = dropdown({
      key: 'Visibility',
      options: () => MARKS,
      test: 'files-mark',
      onChange: (v) => {
        markFilter = v;
        render();
      },
    });
    $('author-slot').replaceWith(author.root);
    $('mark-slot').replaceWith(mark.root);
    filters = { author, mark };
    return filters;
  }

  function sortItems(list) {
    const c = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    const by = {
      name: (a, b) => c(a.name, b.name),
      author: (a, b) => c(authorOf(a.author).name, authorOf(b.author).name) || c(a.name, b.name),
      visibility: (a, b) => c(a.visibility, b.visibility) || c(a.name, b.name),
      location: (a, b) => c(locationText(a), locationText(b)) || c(a.name, b.name),
      date: (a, b) => c(a.ctime || 0, b.ctime || 0) || c(b.name, a.name),
      size: (a, b) => c(a.size, b.size) || c(a.name, b.name),
    }[sortBy];
    return list.slice().sort((a, b) => by(a, b) * sortDir);
  }

  const COLUMNS = [
    ['name', 'Name'],
    ['author', 'Author'],
    ['visibility', 'Visibility'],
    ['location', 'Location'],
    ['date', 'Added'],
    ['size', 'Size'],
  ];

  /** The files the filters and the search leave, in the order shown. */
  function visibleItems() {
    const q = $('files-search').value.trim().toLowerCase();
    return sortItems(
      items.filter(
        (f) =>
          (!authorFilter || f.author === authorFilter) &&
          (!markFilter || f.visibility === markFilter) &&
          (!q || f.name.toLowerCase().includes(q) || authorOf(f.author).name.toLowerCase().includes(q))
      )
    );
  }

  function headRow(shown) {
    const { el, checkbox } = kit();
    const tr = el('tr');
    const pick = el('th', 'pick');
    const all = shown.length > 0 && shown.every((f) => selected.has(keyOf(f)));
    pick.appendChild(
      checkbox({
        checked: all,
        label: 'Select all',
        test: 'files-select-all',
        disabled: shown.length === 0,
        onChange: (on) => {
          for (const f of shown) {
            if (on) selected.add(keyOf(f));
            else selected.delete(keyOf(f));
          }
          render();
        },
      })
    );
    tr.appendChild(pick);
    for (const [id, label] of COLUMNS) {
      const th = el('th', id === 'size' ? 'num' : '');
      const b = el('button', 'dp-th', label);
      b.type = 'button';
      b.dataset.sort = id;
      // §10.5: sortable by author, date added, visibility and location.
      if (sortChosen && sortBy === id) {
        b.appendChild(el('span', 'dp-sort', sortDir === 1 ? ' ↑' : ' ↓'));
        th.setAttribute('aria-sort', sortDir === 1 ? 'ascending' : 'descending');
      }
      b.addEventListener('click', () => {
        sortDir = sortChosen && sortBy === id ? -sortDir : 1;
        sortBy = id;
        sortChosen = true;
        render();
      });
      th.appendChild(b);
      tr.appendChild(th);
    }
    return tr;
  }

  function fileRow(f) {
    const { el, checkbox, fmtBytes, icon, devTag } = kit();
    const k = keyOf(f);
    const tr = el('tr', selected.has(k) ? 'sel' : '');
    tr.dataset.name = f.name;
    tr.dataset.author = f.author;
    tr.dataset.visibility = f.visibility;
    tr.dataset.test = 'files-row';
    const flip = (on) => {
      if (on) selected.add(k);
      else selected.delete(k);
      render();
    };
    const pick = el('td', 'pick');
    pick.appendChild(
      checkbox({ checked: selected.has(k), label: `Select ${f.name}`, test: 'files-select', onChange: flip })
    );
    const name = el('td');
    const nameText = el('span', 'mono', f.name);
    nameText.title = factsTitle(f);
    name.appendChild(nameText);
    const a = authorOf(f.author);
    const author = el('td');
    const who = el('span', 'dp-who');
    who.title = f.author;
    const mini = el('span', 'dp-mini');
    mini.setAttribute('aria-hidden', 'true');
    if (typeof a.icon === 'string' && a.icon.startsWith('data:image/')) {
      const img = document.createElement('img');
      img.src = a.icon;
      img.alt = '';
      mini.appendChild(img);
    } else mini.textContent = a.letter;
    who.append(mini, document.createTextNode(a.name));
    // §10.8: a `dev:` author carries the DEV tag.
    if (f.realm === 'dev') who.appendChild(devTag());
    author.appendChild(who);
    const vis = el('td', 'dim');
    if (f.visibility === 'private') {
      const badge = el('span', 'dp-lockbadge');
      badge.append(icon('lock'), document.createTextNode('private'));
      vis.appendChild(badge);
    } else vis.textContent = 'shared';
    const size = el('td', 'dim num', fmtBytes(f.size));
    const added = el('td', 'dim', fmtDay(f.ctime));
    added.title = fmtTime(f.ctime);
    tr.append(pick, name, author, vis, el('td', 'dim', locationText(f)), added, size);
    // A click anywhere on the row ticks it, as its box does.
    tr.addEventListener('click', (e) => {
      if (e.target.closest('label, button, a, input')) return;
      flip(!selected.has(k));
    });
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
        onClick: () => api().filesExport({ held: [target] }),
      }),
      button({
        text: 'Delete',
        cls: 'dp-act danger',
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

  const chosen = () => items.filter((f) => selected.has(keyOf(f)));

  function render() {
    const { plural } = kit();
    const shown = visibleItems();
    const table = $('files-table');
    table.querySelector('thead').replaceChildren(headRow(shown));
    table.querySelector('tbody').replaceChildren(...shown.map(fileRow));
    table.classList.toggle('hidden', shown.length === 0);
    $('files-empty').classList.toggle('hidden', shown.length > 0);
    $('files-empty-text').textContent = items.length ? 'No file matches' : 'No files yet';

    const heldShown = held.filter((f) => !authorFilter || f.owner === authorFilter);
    $('held-table').querySelector('tbody').replaceChildren(...heldShown.map(heldRow));
    $('held-section').classList.toggle('hidden', heldShown.length === 0);

    // Delete and the two mark changes show only while rows are ticked.
    const picked = chosen();
    $('selection').classList.toggle('hidden', picked.length === 0);
    $('selected-count').textContent = `${picked.length} selected`;
    // Only a dApp's file has a mark to change: `user` and `agent` files are always shared.
    const remarkable = picked.filter((f) => isDappKey(f.author));
    const noMark = 'Files you or Freedom Agent added are always shared';
    const priv = $('make-private');
    priv.disabled = !remarkable.some((f) => f.visibility === 'shared');
    priv.title = remarkable.length ? '' : noMark;
    const shared = $('make-shared');
    shared.disabled = !remarkable.some((f) => f.visibility === 'private');
    shared.title = remarkable.length ? '' : noMark;
    $('export-files').title = picked.length ? `Export ${plural(picked.length, 'file')}` : '';
  }

  async function loadFiles() {
    const { fmtBytes, plural, devTag } = kit();
    const [r, list] = await Promise.all([api().filesList(), api().dappsList().catch(() => [])]);
    dapps = new Map((list || []).map((d) => [d.key, d]));
    renderIdentity(r);
    items = r.items;
    held = r.held;
    selected = new Set([...selected].filter((k) => items.some((f) => keyOf(f) === k)));
    $('add-files').disabled = !r.ok;
    const u = r.summary;
    $('pool-usage').textContent =
      `${plural(u.poolCount, 'file')} · ${fmtBytes(u.poolUsed)} of ${fmtBytes(u.poolCap)}`;
    // §10.8: the development pool is separate; its usage is beside the pool's when it holds anything.
    const dev = r.devSummary;
    const devBox = $('dev-usage');
    devBox.replaceChildren();
    devBox.classList.toggle('hidden', !dev?.poolCount);
    if (dev?.poolCount)
      devBox.append(devTag(), document.createTextNode(`${plural(dev.poolCount, 'file')} · ${fmtBytes(dev.poolUsed)}`));
    const f = ensureFilters();
    f.author.set(authorFilter);
    authorFilter = f.author.value;
    render();
  }

  async function confirmDelete(list) {
    if (!list.length) return;
    const shared = list.some((f) => f.visibility === 'shared');
    if (
      !window.confirm(
        `Delete ${list.length === 1 ? list[0].name : `${list.length} files`}? This cannot be undone.${shared ? ' dApps reading a shared file will see it disappear.' : ''}`
      )
    )
      return;
    await api().filesDelete({ items: list.map(targetOf) });
    refresh();
  }

  /**
   * Make private / Make shared for the ticked rows: main applies it under
   * the explorer's own rules (only a dApp's file has a mark to change;
   * marking a file shared needs the vault unlocked) and says how many changed.
   */
  async function remark(visibility) {
    const list = chosen().filter((f) => isDappKey(f.author) && f.visibility !== visibility);
    if (!list.length) return;
    await api().filesSetVisibilityMany(list.map(targetOf), visibility);
    refresh();
  }

  /** Export writes the ticked files; with none ticked it asks which: all of them, or the ones shown. */
  function exportFiles() {
    const { showMenu, closeMenu, plural } = kit();
    const picked = chosen();
    if (picked.length) {
      closeMenu();
      api().filesExport({ items: picked.map(targetOf) });
      return;
    }
    const shown = visibleItems();
    const choices = [{ value: 'all', label: `All ${plural(items.length, 'file')}` }];
    if (shown.length && shown.length !== items.length)
      choices.push({ value: 'shown', label: `The ${plural(shown.length, 'file')} shown` });
    if (!items.length) return;
    showMenu(
      $('export-root'),
      $('export-files'),
      choices,
      (which) => api().filesExport({ items: (which === 'shown' ? shown : items).map(targetOf) }),
      { radio: false, align: 'right' }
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
    $('delete-selected').addEventListener('click', () => confirmDelete(chosen()));
    $('make-private').addEventListener('click', () => remark('private'));
    $('make-shared').addEventListener('click', () => remark('shared'));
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
