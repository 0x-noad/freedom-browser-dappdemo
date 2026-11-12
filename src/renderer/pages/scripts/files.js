// freedom://files: the files explorer (providers/files.md §9.3). freedomAPI
// is exposed by webview-preload.js; the store lives in src/main/dapps.

(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const api = () => (typeof freedomAPI !== 'undefined' ? freedomAPI : null);
  const MB = 1024 * 1024;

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

  let shared = [];
  let selected = new Set();
  let realm = 'web';
  let privateKey = null;
  let authorFilter = '';
  const isDevKey = (key) => typeof key === 'string' && key.startsWith('dev:');

  const keyOf = (f) => `${f.author}\u0000${f.name}`;

  // `freedom://files/author/<encodedKey>` (the details page's Files link)
  // opens the explorer filtered to that author, in that key's realm.
  function readHashFilter() {
    const [kind, encoded] = location.hash.replace(/^#/, '').split('/');
    if (kind !== 'author' || !encoded) return;
    try {
      authorFilter = decodeURIComponent(encoded);
    } catch {
      return;
    }
    realm = isDevKey(authorFilter) ? 'dev' : 'web';
    $('realm').value = realm;
  }

  function renderAuthorOptions() {
    const sel = $('author');
    const authors = [...new Set(shared.map((f) => f.author))].sort();
    if (authorFilter && !authors.includes(authorFilter)) authors.push(authorFilter);
    sel.replaceChildren();
    const all = document.createElement('option');
    all.value = '';
    all.textContent = 'all';
    sel.appendChild(all);
    for (const a of authors) {
      const o = document.createElement('option');
      o.value = a;
      o.textContent = a;
      sel.appendChild(o);
    }
    sel.value = authorFilter;
  }

  function sortItems(items) {
    const by = $('sort').value;
    const c = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    return items.slice().sort((a, b) => {
      if (by === 'author') return c(a.author, b.author) || c(a.name, b.name);
      if (by === 'date') return c(b.ctime || 0, a.ctime || 0);
      if (by === 'location') return c(a.location, b.location) || c(a.name, b.name);
      return c(a.name, b.name);
    });
  }

  function renderShared() {
    const tb = $('shared-table').querySelector('tbody');
    tb.replaceChildren();
    const visible = authorFilter ? shared.filter((f) => f.author === authorFilter) : shared;
    for (const f of sortItems(visible)) {
      const tr = el('tr');
      const k = keyOf(f);
      tr.classList.toggle('selected', selected.has(k));
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = selected.has(k);
      cb.addEventListener('change', () => {
        if (cb.checked) selected.add(k);
        else selected.delete(k);
        renderShared();
      });
      const td0 = el('td');
      td0.appendChild(cb);
      tr.appendChild(td0);
      tr.appendChild(el('td', null, f.name));
      tr.appendChild(el('td', 'mono', f.author));
      tr.appendChild(el('td', 'mono', f.type));
      tr.appendChild(el('td', null, fmtBytes(f.size)));
      tr.appendChild(el('td', null, fmtTime(f.ctime)));
      tr.appendChild(
        el(
          'td',
          null,
          f.location === 'published'
            ? `published${f.published?.verified ? '' : ' (dapp-reported)'}`
            : 'local'
        )
      );
      tb.appendChild(tr);
    }
    $('shared-empty').classList.toggle('hidden', visible.length > 0);
    $('export-selected').disabled = selected.size === 0;
    $('delete-selected').disabled = selected.size === 0;
  }

  async function loadShared() {
    const r = await api().filesShared(realm);
    $('store-unavailable').classList.toggle('hidden', r.ok);
    if (!r.ok) {
      shared = [];
      renderShared();
      return;
    }
    shared = r.items;
    selected = new Set([...selected].filter((k) => shared.some((f) => keyOf(f) === k)));
    $('pool-usage').textContent =
      `${fmtBytes(r.summary.poolUsed)} of ${fmtBytes(r.summary.poolCap)} used · ${r.summary.poolCount} files`;
    $('pool-cap').value = Math.round(r.summary.poolCap / MB);
    $('realm-tag').hidden = realm !== 'dev';
    $('realm-tag').textContent = 'dev';
    $('realm-tag').className = 'tag tag-dev';
    renderAuthorOptions();
    renderShared();
  }

  async function loadAllowances() {
    const list = await api().dappsList();
    const box = $('allowances');
    box.replaceChildren();
    for (const d of list) {
      // The tiles carry each dapp's usage, so no per-dapp details call is needed.
      const usage = d.usage || { sharedUsed: 0, sharedAllowance: 0, sharedCount: 0 };
      const row = el('div', 'row');
      const main = el('div', 'row-main');
      main.appendChild(el('div', 'row-title', `${d.name} · ${d.key}`));
      main.appendChild(
        el(
          'div',
          'row-help',
          `shared: ${fmtBytes(usage.sharedUsed)} of ${fmtBytes(usage.sharedAllowance)} · ${usage.sharedCount} files`
        )
      );
      row.appendChild(main);
      const ctl = el('div', 'row-controls');
      const input = document.createElement('input');
      input.type = 'number';
      input.className = 'num';
      input.min = '0';
      input.value = Math.round(usage.sharedAllowance / MB);
      input.addEventListener('change', async () => {
        await api().filesSetAllowance(d.key, Number(input.value) * MB);
        loadAllowances();
      });
      ctl.append(input, document.createTextNode(' MB allowance'));
      row.appendChild(ctl);
      box.appendChild(row);
    }
    if (!list.length) box.appendChild(el('p', 'muted', 'No dapps added'));
  }

  async function loadAgent() {
    const s = await api().dappsSummary();
    $('agent-read').checked = s.agent.read.enabled;
    $('agent-add').checked = s.agent.add.enabled;
    const scope = s.agent.read.scope || {};
    $('agent-read-types').value = (scope.types || []).join(', ');
    $('agent-read-authors').value = (scope.authors || []).join(', ');
    await loadAgentActivity();
  }

  // providers/files.md §9.4: the read scope has the files:read-shared shape;
  // a blank list is left out and two blank lists are no scope at all.
  function readScopeFromInputs() {
    const list = (id) =>
      $(id)
        .value.split(',')
        .map((v) => v.trim())
        .filter(Boolean);
    const types = list('agent-read-types');
    const authors = list('agent-read-authors');
    if (!types.length && !authors.length) return null;
    const scope = {};
    if (types.length) scope.types = types;
    if (authors.length) scope.authors = authors;
    return scope;
  }

  function saveAgentRead() {
    return api().dappsSetAgentAccess({
      read: { enabled: $('agent-read').checked, scope: readScopeFromInputs() },
    });
  }

  const AGENT_ACTIONS = { agent_list: 'listed', agent_read: 'read', agent_add: 'added' };

  async function loadAgentActivity() {
    const entries = (await api().dappsAgentActivity()) || [];
    const tb = $('agent-activity').querySelector('tbody');
    tb.replaceChildren();
    for (const e of entries) {
      const tr = el('tr');
      tr.appendChild(el('td', 'mono', fmtTime(e.t)));
      tr.appendChild(el('td', null, AGENT_ACTIONS[e.action] || e.action));
      tr.appendChild(el('td', 'mono', e.target || ''));
      tr.appendChild(el('td', null, Number.isFinite(e.size) ? fmtBytes(e.size) : ''));
      tr.appendChild(el('td', 'mono', e.conversation || ''));
      tb.appendChild(tr);
    }
    $('agent-activity').classList.toggle('hidden', entries.length === 0);
    $('agent-activity-empty').classList.toggle('hidden', entries.length > 0);
  }

  async function loadPrivate() {
    const r = await api().filesPrivate();
    const box = $('private-folders');
    const devBox = $('private-dev-folders');
    box.replaceChildren();
    devBox.replaceChildren();
    if (!r.ok) return;
    // SPEC §3.6, §10.8: development-realm folders go under their own heading.
    const dev = r.folders.filter((f) => f.realm === 'dev');
    $('private-dev-section').classList.toggle('hidden', dev.length === 0);
    for (const f of r.folders) {
      const row = el('div', 'row');
      const main = el('div', 'row-main');
      const title = el('div', 'row-title', `${f.name || '(removed dapp)'} · ${f.key}`);
      if (f.realm === 'dev') title.appendChild(el('span', 'tag tag-dev', ' dev'));
      // The record is gone or a signing-key warning is pending: a previous build's folder.
      if (f.previousBuild) title.appendChild(el('span', 'tag', ' previous build'));
      main.appendChild(title);
      main.appendChild(
        el('div', 'row-help', `${fmtBytes(f.used)} of ${fmtBytes(f.limit)} · ${f.count} files`)
      );
      row.appendChild(main);
      const ctl = el('div', 'row-controls');
      const open = el('button', 'btn small', 'Open');
      open.type = 'button';
      open.addEventListener('click', () => openPrivate(f));
      const exp = el('button', 'btn small', 'Export');
      exp.type = 'button';
      exp.addEventListener('click', () => api().dappsExportPrivate(f.key));
      const del = el('button', 'btn small danger', 'Delete');
      del.type = 'button';
      del.addEventListener('click', async () => {
        if (
          !window.confirm(
            `Delete every file in the private folder of ${f.key}? This cannot be undone.`
          )
        )
          return;
        await api().filesDeletePrivateFolder(f.key);
        refresh();
      });
      ctl.append(open, exp, del);
      row.appendChild(ctl);
      (f.realm === 'dev' ? devBox : box).appendChild(row);
    }
    $('private-empty').classList.toggle('hidden', r.folders.length > 0);
  }

  async function openPrivate(f) {
    privateKey = f.key;
    $('private-files').classList.remove('hidden');
    $('private-files-title').textContent = `${f.name || f.key} · private folder`;
    const r = await api().filesPrivateList(f.key);
    const tb = $('private-table').querySelector('tbody');
    tb.replaceChildren();
    for (const e of r.ok ? r.items : []) {
      const tr = el('tr');
      tr.appendChild(el('td', null, e.name));
      tr.appendChild(el('td', 'mono', e.type));
      tr.appendChild(el('td', null, fmtBytes(e.size)));
      tr.appendChild(el('td', null, fmtTime(e.mtime)));
      tr.appendChild(el('td', null, e.location));
      const td = el('td');
      const exp = el('button', 'btn small', 'Export');
      exp.type = 'button';
      exp.addEventListener('click', () =>
        api().filesExport({ root: 'private', key: f.key, name: e.name })
      );
      const del = el('button', 'btn small danger', 'Delete');
      del.type = 'button';
      del.addEventListener('click', async () => {
        await api().filesDelete({ root: 'private', key: f.key, name: e.name });
        openPrivate(f);
        loadPrivate();
      });
      td.append(exp, document.createTextNode(' '), del);
      tr.appendChild(td);
      tb.appendChild(tr);
    }
  }

  async function refresh() {
    await loadShared();
    await loadPrivate();
    await loadAllowances();
    await loadAgent();
    if (privateKey) {
      const r = await api().filesPrivate();
      const f = r.ok && r.folders.find((x) => x.key === privateKey);
      if (f) openPrivate(f);
      else $('private-files').classList.add('hidden');
    }
  }

  function wire() {
    $('sort').addEventListener('change', renderShared);
    $('realm').addEventListener('change', () => {
      realm = $('realm').value;
      selected = new Set();
      loadShared();
    });
    $('author').addEventListener('change', () => {
      authorFilter = $('author').value;
      selected = new Set();
      renderShared();
    });
    $('add-files').addEventListener('click', async () => {
      const r = await api().filesAdd(realm);
      if (r.errors?.length)
        window.alert(
          r.errors.map((e) => `${e.file}: ${e.error.data?.reason || e.error.message}`).join('\n')
        );
      loadShared();
    });
    $('export-selected').addEventListener('click', async () => {
      for (const f of shared.filter((x) => selected.has(keyOf(x)))) {
        await api().filesExport({ root: 'shared', realm, author: f.author, name: f.name });
      }
    });
    $('delete-selected').addEventListener('click', async () => {
      const items = shared.filter((x) => selected.has(keyOf(x)));
      if (
        !window.confirm(
          `Delete ${items.length} shared file(s)? Dapps reading them will see them disappear.`
        )
      )
        return;
      for (const f of items)
        await api().filesDelete({ root: 'shared', realm, author: f.author, name: f.name });
      selected = new Set();
      loadShared();
    });
    $('pool-cap').addEventListener('change', async () => {
      await api().filesSetPoolCap(Number($('pool-cap').value) * MB);
      loadShared();
    });
    $('agent-read').addEventListener('change', saveAgentRead);
    $('agent-read-scope-save').addEventListener('click', async () => {
      await saveAgentRead();
      loadAgent();
    });
    $('agent-add').addEventListener('change', () =>
      api().dappsSetAgentAccess({ add: { enabled: $('agent-add').checked } })
    );
    if (api().onDappsChanged) api().onDappsChanged(() => refresh());
  }

  if (!api()) {
    document.body.textContent = 'freedomAPI is unavailable on this page.';
    return;
  }
  readHashFilter();
  wire();
  refresh();
})();
