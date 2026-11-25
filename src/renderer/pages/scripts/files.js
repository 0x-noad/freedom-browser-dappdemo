// freedom://files: the files explorer (SPEC.md §10.5, providers/files.md §9.3). freedomAPI
// is exposed by webview-preload.js; the store lives in src/main/dapps.

(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const api = () => (typeof freedomAPI !== 'undefined' ? freedomAPI : null);

  const fmtBytes = (n) => {
    if (!Number.isFinite(n)) return '–';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let v = n;
    let i = 0;
    while (v >= 1024 && i < units.length - 1) {
      v /= 1024;
      i++;
    }
    return `${i === 0 ? v : v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
  };
  const fmtTime = (t) => (t ? new Date(t).toLocaleString() : '');
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };

  // Every file of both realms, and what a signing-key change set aside.
  let items = [];
  let held = [];
  let selected = new Set();
  let authorFilter = '';
  let inspected = null;
  // The providers' display names for the location column and the inspector
  // (SPEC §10.5 slot 1, slot 2; providers/swarm.md §9.4).
  const PROVIDERS = { swarm: { name: 'Swarm', link: (ref) => `bzz://${ref}/` } };
  const providerName = (id) => PROVIDERS[id]?.name || id;

  /** SPEC §10.5 slot 1: the provider names that hold a record, "dapp-reported" where the dapp wrote it. */
  function locationText(f) {
    const pubs = f.publications || {};
    const ids = Object.keys(pubs);
    if (!ids.length) return 'local';
    return ids
      .map((id) => `${providerName(id)}${pubs[id].verified ? '' : ' (dapp-reported)'}`)
      .join(', ');
  }

  /** SPEC §10.5 slot 2: the Files facts and one group per provider with a record. */
  function renderInspector(f) {
    const box = $('inspector');
    if (!f) {
      box.classList.add('hidden');
      return;
    }
    box.classList.remove('hidden');
    $('inspector-title').textContent = f.name;
    const facts = $('inspector-facts');
    facts.replaceChildren();
    const fact = (k, v, mono) => {
      facts.appendChild(el('dt', null, k));
      const dd = el('dd');
      if (mono) dd.appendChild(el('code', null, v));
      else dd.textContent = v;
      facts.appendChild(dd);
    };
    fact('Author', f.author, true);
    fact('Visibility', f.visibility);
    fact('Type', f.type, true);
    fact('Size', fmtBytes(f.size));
    fact('CID', f.cid, true);
    if (f.ctime) fact('Added', fmtTime(f.ctime));
    fact('Modified', fmtTime(f.mtime));
    fact('Location', locationText(f));
    const groups = $('inspector-providers');
    groups.replaceChildren();
    for (const [id, rec] of Object.entries(f.publications || {})) {
      groups.appendChild(el('h4', 'sub', providerName(id)));
      const dl = el('dl', 'facts');
      dl.appendChild(el('dt', null, 'Reference'));
      const ref = el('dd');
      ref.appendChild(el('code', null, rec.ref));
      dl.appendChild(ref);
      dl.appendChild(el('dt', null, 'Recorded'));
      dl.appendChild(
        el('dd', null, `${fmtTime(rec.at)} · ${rec.verified ? 'verified by Freedom' : 'dapp-reported'}`)
      );
      const link = PROVIDERS[id]?.link?.(rec.ref);
      if (link) {
        dl.appendChild(el('dt', null, 'Open'));
        const dd = el('dd');
        const a = el('a', 'back-link', link);
        a.href = '#';
        // SPEC §10.4 rule: opens in a new tab on a click only.
        a.addEventListener('click', (e) => {
          e.preventDefault();
          api().openInNewTab(link);
        });
        dd.appendChild(a);
        dl.appendChild(dd);
      }
      groups.appendChild(dl);
    }
  }

  /** SPEC §6.11, §10.7: the host's unlock prompt, asked for from this page. */
  async function requestUnlock(label) {
    const r = await api().dappsRequestUnlock(label).catch(() => null);
    return Boolean(r && !r.refused);
  }

  /** The vault's standing (§10.7) and the previous identity's entry (§6.11). */
  function renderIdentity(r) {
    const notice = $('identity-notice');
    notice.replaceChildren();
    const sealed = r.state === 'sealed';
    // SPEC §10.7: sealed, usage and Unlock only.
    document.querySelector('main').classList.toggle('is-sealed', sealed);
    const text = {
      'no-identity':
        'No identity yet: dapp files are kept under your identity, and nothing can be added until one exists.',
      sealed: 'Your identity is sealed until your first unlock: files open after it. ',
      unavailable: 'The files store is damaged and could not be opened.',
    }[r.state];
    notice.classList.toggle('hidden', !text);
    if (text) notice.appendChild(document.createTextNode(text));
    if (sealed) {
      const btn = button('Unlock', async () => {
        await requestUnlock('Open your dapp files');
        refresh();
      });
      btn.dataset.test = 'files-unlock';
      notice.appendChild(btn);
    }
    const prev = $('previous-identity');
    prev.replaceChildren();
    prev.classList.toggle('hidden', !r.previous);
    if (r.previous) {
      prev.appendChild(
        document.createTextNode(
          `From a previous identity: ${fmtBytes(r.previous.used)} in ${r.previous.count} files, unreadable unless that recovery phrase is imported again. `
        )
      );
      const btn = button(
        'Delete',
        async () => {
          if (!window.confirm('Delete the files a previous identity left? This cannot be undone.'))
            return;
          await api().filesPurgePrevious();
          refresh();
        },
        'danger'
      );
      btn.dataset.test = 'files-purge-previous';
      prev.appendChild(btn);
    }
  }

  const button = (label, onClick, cls = '') => {
    const b = el('button', `btn small ${cls}`.trim(), label);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  };

  const isDappKey = (author) => author !== 'user' && author !== 'agent';
  const keyOf = (f) => `${f.realm}\u0000${f.author}\u0000${f.name}`;
  const targetOf = (f) => ({ realm: f.realm, author: f.author, name: f.name });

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

  function renderAuthorOptions() {
    const sel = $('author');
    const authors = [...new Set(items.map((f) => f.author))].sort();
    if (authorFilter && !authors.includes(authorFilter)) authors.push(authorFilter);
    sel.replaceChildren();
    for (const a of ['', ...authors]) {
      const o = document.createElement('option');
      o.value = a;
      o.textContent = a || 'all';
      sel.appendChild(o);
    }
    sel.value = authorFilter;
  }

  function sortItems(list) {
    const by = $('sort').value;
    const c = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    return list.slice().sort((a, b) => {
      if (by === 'author') return c(a.author, b.author) || c(a.name, b.name);
      if (by === 'date') return c(b.ctime || 0, a.ctime || 0);
      if (by === 'visibility') return c(b.visibility, a.visibility) || c(a.name, b.name);
      if (by === 'location') return c(a.location, b.location) || c(a.name, b.name);
      return c(a.name, b.name);
    });
  }

  const HEADINGS = ['', 'Name', 'Author', 'Visibility', 'Type', 'Size', 'Added', 'Location', ''];

  function fileRow(f) {
    const tr = el('tr');
    const k = keyOf(f);
    tr.dataset.name = f.name;
    tr.classList.toggle('selected', selected.has(k));
    tr.classList.toggle('inspected', Boolean(inspected && keyOf(inspected) === k));
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = selected.has(k);
    cb.setAttribute('aria-label', `Select ${f.name}`);
    cb.addEventListener('change', () => {
      if (cb.checked) selected.add(k);
      else selected.delete(k);
      render();
    });
    const pick = el('td');
    pick.appendChild(cb);
    const name = el('td');
    const open = el('button', 'link-btn', f.name);
    open.type = 'button';
    open.addEventListener('click', () => {
      inspected = inspected && keyOf(inspected) === k ? null : f;
      render();
    });
    name.appendChild(open);
    tr.append(
      pick,
      name,
      el('td', 'mono', f.author),
      el('td', null, f.visibility),
      el('td', 'mono', f.type),
      el('td', null, fmtBytes(f.size)),
      el('td', null, fmtTime(f.ctime)),
      el('td', null, locationText(f))
    );
    // SPEC §10.5 slot 3: Export, Delete and, for a dapp's file, the mark change.
    const actions = el('td', 'actions');
    actions.appendChild(button('Export', () => api().filesExport({ items: [targetOf(f)] })));
    if (isDappKey(f.author)) {
      const to = f.visibility === 'shared' ? 'private' : 'shared';
      const mark = button(to === 'private' ? 'Make private' : 'Share', async () => {
        await api().filesSetVisibility({ ...targetOf(f), visibility: to });
        refresh();
      });
      mark.dataset.test = 'files-mark-change';
      actions.appendChild(mark);
    }
    actions.appendChild(button('Delete', () => confirmDelete([f])));
    tr.appendChild(actions);
    return tr;
  }

  function fillTable(table, list) {
    const head = el('tr');
    for (const h of HEADINGS) head.appendChild(el('th', null, h));
    table.querySelector('thead').replaceChildren(head);
    table.querySelector('tbody').replaceChildren(...sortItems(list).map(fileRow));
  }

  function heldRow(f) {
    const row = el('div', 'row');
    row.dataset.test = 'files-held-row';
    const main = el('div', 'row-main');
    main.appendChild(el('div', 'row-title', f.name));
    main.appendChild(
      el('div', 'row-help', `${f.owner} · ${f.type} · ${fmtBytes(f.size)} · ${fmtTime(f.ctime)}`)
    );
    const controls = el('div', 'row-controls');
    const target = { realm: f.realm, owner: f.owner, id: f.id };
    controls.append(
      button('Export', () => api().filesExport({ held: [target] })),
      button(
        'Delete',
        async () => {
          if (!window.confirm(`Delete ${f.name} of the previous build? This cannot be undone.`))
            return;
          await api().filesDelete({ held: [target] });
          refresh();
        },
        'danger'
      )
    );
    row.append(main, controls);
    return row;
  }

  function render() {
    const mark = $('mark').value;
    const visible = items.filter(
      (f) => (!authorFilter || f.author === authorFilter) && (!mark || f.visibility === mark)
    );
    const web = visible.filter((f) => f.realm !== 'dev');
    const dev = visible.filter((f) => f.realm === 'dev');
    fillTable($('files-table'), web);
    fillTable($('dev-table'), dev);
    $('files-table').classList.toggle('hidden', web.length === 0);
    $('files-empty').classList.toggle('hidden', web.length > 0);
    const heldIn = (realm) =>
      held
        .filter((f) => f.realm === realm && (!authorFilter || f.owner === authorFilter))
        .map(heldRow);
    $('held-rows').replaceChildren(...heldIn('web'));
    $('dev-held-rows').replaceChildren(...heldIn('dev'));
    $('held-section').classList.toggle('hidden', !$('held-rows').childElementCount);
    $('dev-section').classList.toggle(
      'hidden',
      dev.length === 0 && !$('dev-held-rows').childElementCount
    );
    $('export-selected').disabled = selected.size === 0;
    $('delete-selected').disabled = selected.size === 0;
    renderInspector(inspected);
  }

  async function loadFiles() {
    const r = await api().filesList();
    renderIdentity(r);
    items = r.items;
    held = r.held;
    selected = new Set([...selected].filter((k) => items.some((f) => keyOf(f) === k)));
    inspected = (inspected && items.find((f) => keyOf(f) === keyOf(inspected))) || null;
    $('add-files').disabled = !r.ok;
    const u = r.summary;
    $('pool-usage').textContent =
      `${fmtBytes(u.poolUsed)} of ${fmtBytes(u.poolCap)} used · ${u.poolCount} files`;
    $('pool-cap-line').textContent =
      `${fmtBytes(u.poolCap)} cap · ${fmtBytes(u.poolUsed)} used · set in the Dapps pane (Total dapp storage)`;
    renderAuthorOptions();
    render();
  }

  async function confirmDelete(list) {
    const shared = list.some((f) => f.visibility === 'shared');
    if (
      !window.confirm(
        `Delete ${list.length === 1 ? list[0].name : `${list.length} files`}? This cannot be undone.${shared ? ' Dapps reading a shared file will see it disappear.' : ''}`
      )
    )
      return;
    await api().filesDelete({ items: list.map(targetOf) });
    refresh();
  }

  async function loadAllowances() {
    const list = await api().dappsList();
    const box = $('allowances');
    box.replaceChildren();
    for (const d of list) {
      // The tiles carry each dapp's usage, so no per-dapp details call is needed.
      const u = d.usage.files;
      const row = el('div', 'row');
      const main = el('div', 'row-main');
      main.appendChild(el('div', 'row-title', `${d.name} · ${d.key}`));
      main.appendChild(
        el(
          'div',
          'row-help',
          `${fmtBytes(u.used)} of ${fmtBytes(u.allowance)} · ${u.sharedCount} shared, ${u.privateCount} private`
        )
      );
      row.appendChild(main);
      const ctl = el('div', 'row-controls');
      // The allowance is set on the details page (providers/files.md §9.2).
      const a = el('a', 'back-link', 'Set on the details page');
      a.href = '#';
      a.addEventListener('click', (e) => {
        e.preventDefault();
        api().openInNewTab(`freedom://dapps/${encodeURIComponent(d.key)}`);
      });
      ctl.appendChild(a);
      row.appendChild(ctl);
      box.appendChild(row);
    }
    if (!list.length) box.appendChild(el('p', 'muted', 'No dapps added'));
  }

  async function loadAgent() {
    const s = await api().dappsSummary();
    $('agent-read').checked = s.agent.read.enabled;
    $('agent-add').checked = s.agent.add.enabled;
    await loadAgentActivity();
  }

  // providers/files.md §9.4: plain switches. Turning one on widens (SPEC
  // §6.11): main prompts for unlock and answers with the unchanged record
  // when it is dismissed, so the box is set from the answer.
  async function saveAgentAccess(patch) {
    const r = await api().dappsSetAgentAccess(patch);
    if (r && r.read) $('agent-read').checked = Boolean(r.read.enabled);
    if (r && r.add) $('agent-add').checked = Boolean(r.add.enabled);
  }

  const AGENT_ACTIONS = { agent_list: 'listed', agent_read: 'read', agent_add: 'added' };

  async function loadAgentActivity() {
    const r = (await api().dappsAgentActivity()) || [];
    const locked = !Array.isArray(r) && r.locked;
    const entries = Array.isArray(r) ? r : [];
    const tb = $('agent-activity').querySelector('tbody');
    tb.replaceChildren();
    if (locked) {
      // SPEC §6.12, §10.7: the Agent log is under the files key, unreadable while sealed.
      const tr = el('tr');
      const td = el('td', 'muted', 'The Agent log opens after your first unlock. ');
      const btn = el('button', 'btn small', 'Unlock');
      btn.type = 'button';
      btn.dataset.test = 'files-agent-log-unlock';
      btn.addEventListener('click', async () => {
        await requestUnlock('Agent log');
        refresh();
      });
      td.appendChild(btn);
      tr.appendChild(td);
      tb.appendChild(tr);
    }
    for (const e of entries) {
      const tr = el('tr');
      tr.appendChild(el('td', 'mono', fmtTime(e.t)));
      tr.appendChild(el('td', null, AGENT_ACTIONS[e.action] || e.action));
      tr.appendChild(el('td', 'mono', e.target || ''));
      tr.appendChild(el('td', null, Number.isFinite(e.size) ? fmtBytes(e.size) : ''));
      tr.appendChild(el('td', 'mono', e.conversation || ''));
      tb.appendChild(tr);
    }
    $('agent-activity').classList.toggle('hidden', entries.length === 0 && !locked);
    $('agent-activity-empty').classList.toggle('hidden', entries.length > 0 || locked);
  }

  async function refresh() {
    await loadFiles();
    await loadAllowances();
    await loadAgent();
  }

  const chosen = () => items.filter((f) => selected.has(keyOf(f)));

  function wire() {
    $('sort').addEventListener('change', render);
    $('mark').addEventListener('change', render);
    $('author').addEventListener('change', () => {
      authorFilter = $('author').value;
      render();
    });
    $('add-files').addEventListener('click', async () => {
      const r = await api().filesAdd();
      if (r.errors?.length)
        window.alert(
          r.errors.map((e) => `${e.file}: ${e.error.data?.reason || e.error.message}`).join('\n')
        );
      loadFiles();
    });
    $('export-selected').addEventListener('click', () =>
      api().filesExport({ items: chosen().map(targetOf) })
    );
    $('delete-selected').addEventListener('click', () => confirmDelete(chosen()));
    $('agent-log-clear').addEventListener('click', async () => {
      await api().dappsClearActivity('agent');
      loadAgent();
    });
    $('agent-read').addEventListener('change', () =>
      saveAgentAccess({ read: { enabled: $('agent-read').checked } })
    );
    $('agent-add').addEventListener('change', () =>
      saveAgentAccess({ add: { enabled: $('agent-add').checked } })
    );
    if (api().onDappsChanged) api().onDappsChanged(() => refresh());
    // The page's tab is reused for another dapp's link: a new fragment, no load.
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
