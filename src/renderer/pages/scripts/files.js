// freedom://files: the files explorer (providers/files.md §9.3). freedomAPI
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

  let shared = [];
  let selected = new Set();
  let realm = 'web';
  let privateKey = null;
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
    if (f.author !== undefined) fact('Author', f.author, true);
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

  /** The vault's standing across the page: sealed, and roots left by a previous identity. */
  function renderIdentity(state, identity) {
    const notice = $('identity-notice');
    notice.replaceChildren();
    const sealed = identity && identity.exists && identity.sealed;
    notice.classList.toggle('hidden', !sealed && identity?.exists !== false);
    if (identity && identity.exists === false) {
      notice.appendChild(
        document.createTextNode('No identity yet: dapp files are kept under your identity, and nothing can be added until one exists.')
      );
    } else if (sealed) {
      notice.appendChild(
        document.createTextNode('Your identity is sealed until your first unlock: files open after it. ')
      );
      const btn = el('button', 'btn small', 'Unlock');
      btn.type = 'button';
      btn.dataset.test = 'files-unlock';
      btn.addEventListener('click', async () => {
        await requestUnlock('Open your dapp files');
        refresh();
      });
      notice.appendChild(btn);
    }
    const prev = $('previous-identity');
    prev.replaceChildren();
    const roots = Object.entries(state || {})
      .filter(([, v]) => v === 'previous-identity')
      .map(([k]) => k);
    prev.classList.toggle('hidden', roots.length === 0);
    for (const root of roots) {
      const line = el('div');
      line.appendChild(
        document.createTextNode(
          `${root === 'private' ? 'The private folders' : 'The shared folder'} on this device belong to a previous identity and cannot be read. `
        )
      );
      const btn = el('button', 'btn small danger', 'Delete');
      btn.type = 'button';
      btn.dataset.test = `files-purge-${root}`;
      btn.addEventListener('click', async () => {
        if (!window.confirm(`Delete the ${root} dapp files left by a previous identity? This cannot be undone.`)) return;
        await api().filesPurgePrevious(root);
        refresh();
      });
      line.appendChild(btn);
      prev.appendChild(line);
    }
  }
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
      const nameCell = el('td', null, f.name);
      nameCell.className = 'file-name';
      nameCell.addEventListener('click', () => {
        inspected = inspected && keyOf(inspected) === k ? null : f;
        renderInspector(inspected);
        renderShared();
      });
      tr.classList.toggle('inspected', Boolean(inspected && keyOf(inspected) === k));
      tr.appendChild(nameCell);
      tr.appendChild(el('td', 'mono', f.author));
      tr.appendChild(el('td', 'mono', f.type));
      tr.appendChild(el('td', null, fmtBytes(f.size)));
      tr.appendChild(el('td', null, fmtTime(f.ctime)));
      tr.appendChild(el('td', null, locationText(f)));
      tb.appendChild(tr);
    }
    $('shared-empty').classList.toggle('hidden', visible.length > 0);
    $('export-selected').disabled = selected.size === 0;
    $('delete-selected').disabled = selected.size === 0;
  }

  async function loadShared() {
    const r = await api().filesShared(realm);
    renderIdentity(r.state, r.identity);
    if (!r.ok) {
      // SPEC §10.7: while sealed (or the shared root is unreadable) the list
      // is empty but the usage figures still show.
      shared = [];
      renderShared();
      renderInspector(null);
      if (r.summary) {
        $('pool-usage').textContent = `${fmtBytes(r.summary.poolUsed)} of ${fmtBytes(r.summary.poolCap)} used · ${r.summary.poolCount} files`;
        $('pool-cap-line').textContent = `${fmtBytes(r.summary.poolCap)} cap · ${fmtBytes(r.summary.poolUsed)} used · set in the Dapps pane (Total dapp storage)`;
      }
      return;
    }
    shared = r.items;
    selected = new Set([...selected].filter((k) => shared.some((f) => keyOf(f) === k)));
    if (inspected) {
      inspected = shared.find((f) => keyOf(f) === keyOf(inspected)) || null;
      renderInspector(inspected);
    }
    $('pool-usage').textContent =
      `${fmtBytes(r.summary.poolUsed)} of ${fmtBytes(r.summary.poolCap)} used · ${r.summary.poolCount} files`;
    $('pool-cap-line').textContent =
      `${fmtBytes(r.summary.poolCap)} cap · ${fmtBytes(r.summary.poolUsed)} used · set in the Dapps pane (Total dapp storage)`;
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
      // SPEC §6.12, §10.7: the Agent log is under the shared key, unreadable while sealed.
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
      if (f.readable === false) {
        // SPEC §10.5, §10.7: usage only, with Unlock in place of the contents and Export.
        const unlock = el('button', 'btn small', 'Unlock');
        unlock.type = 'button';
        unlock.dataset.test = 'files-private-unlock';
        unlock.addEventListener('click', async () => {
          await requestUnlock(f.name || f.key);
          refresh();
        });
        ctl.appendChild(unlock);
      } else {
        const open = el('button', 'btn small', 'Open');
        open.type = 'button';
        open.addEventListener('click', () => openPrivate(f));
        const exp = el('button', 'btn small', 'Export');
        exp.type = 'button';
        exp.addEventListener('click', () => api().dappsExportPrivate(f.key));
        ctl.append(open, exp);
      }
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
      ctl.appendChild(del);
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
      tr.appendChild(el('td', null, locationText(e)));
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
  }

  if (!api()) {
    document.body.textContent = 'freedomAPI is unavailable on this page.';
    return;
  }
  readHashFilter();
  wire();
  refresh();
})();
