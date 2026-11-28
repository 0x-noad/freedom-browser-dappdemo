// freedom://dapps: the launcher (SPEC.md §10.3), with a key in the fragment
// the details page (§10.4), and with `log` the session log's own page
// (§10.9). Before the first unlock of a session all three show the unlock
// screen and nothing else (§10.7). freedomAPI is exposed by
// webview-preload.js; every decision runs in src/main/dapps/core.js. The log
// is drawn by dapp-log-view.js, as in the dApps pane.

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
  const monogram = (name) => (name || '?').trim().slice(0, 1).toUpperCase() || '?';
  const paintIcon = (node, icon, name) => {
    node.replaceChildren();
    if (icon) {
      const img = document.createElement('img');
      img.src = icon;
      img.alt = '';
      node.appendChild(img);
    } else node.textContent = monogram(name);
  };

  let currentKey = null;
  let details = null;
  const GB = 1024 * 1024 * 1024;
  // providers/files.md §8.8: the allowance presets; the pane holds the cap's.
  const ALLOWANCE_PRESETS = [1, 2, 4, 8].map((n) => n * GB);
  /** SPEC §11 N12: manifest text as the author's words, set apart from the host's. */
  const authorText = (tag, text, cls) => {
    const n = el(tag, `${cls ? `${cls} ` : ''}author-text`, text);
    n.title = "The dApp's own words";
    return n;
  };

  const logView = () => window.DappLogView;
  // `log` is never a dapp key: every name carries its suffix and every other
  // key its scheme (§10.9).
  const LOG_ROUTE = 'log';

  const show = (view) => {
    for (const id of ['no-identity', 'unlock', 'launcher', 'details', 'log'])
      $(id).classList.toggle('hidden', id !== view);
  };

  // `#<encodedKey>` is the details page; `#<encodedKey>/remove` is the same
  // page with the §8.4 remove confirm already up (the chrome's key-change
  // warning sends its Remove here). An encoded key never contains a raw '/'.
  // `#log` is the session log's page.
  let routing = 0;
  async function route() {
    const turn = ++routing;
    const hash = location.hash.replace(/^#/, '');
    const [encodedKey, intent] = hash.split('/');
    // §10.7: while no identity exists the create identity screen, and before
    // the first unlock the unlock screen, and nothing else.
    const identity = await api().dappsIdentityState().catch(() => null);
    if (turn !== routing) return;
    if (identity && (!identity.exists || identity.sealed)) {
      currentKey = null;
      details = null;
      $('remove-confirm').classList.add('hidden');
      show(identity.exists ? 'unlock' : 'no-identity');
      return;
    }
    const onLog = encodedKey === LOG_ROUTE;
    currentKey = encodedKey && !onLog ? decodeURIComponent(encodedKey) : null;
    show(onLog ? 'log' : currentKey ? 'details' : 'launcher');
    if (currentKey) loadDetails({ openRemove: intent === 'remove' });
    else {
      $('remove-confirm').classList.add('hidden');
      if (onLog) loadLog();
      else loadLauncher();
    }
  }

  function tile(d) {
    const b = el('button', 'tile');
    b.type = 'button';
    b.dataset.key = d.key;
    b.dataset.test = 'dapp-tile';
    const icon = el('span', 'icon');
    paintIcon(icon, d.icon, d.name);
    b.appendChild(icon);
    b.appendChild(authorText('div', d.name, 'name'));
    b.appendChild(el('div', 'key', d.key));
    b.appendChild(el('div', 'version', d.version ? `v${d.version}` : ''));
    // SPEC §10.3: at most one badge.
    const badge = tileBadge(d);
    if (badge) {
      const badges = el('div', 'badges');
      badges.appendChild(el('span', badge.warn ? 'tag tag-warn' : 'tag', badge.text));
      b.appendChild(badges);
    }
    b.addEventListener('click', () => {
      location.hash = encodeURIComponent(d.key);
    });
    return b;
  }

  /** SPEC §10.3: "update pending", "paused", "manifest missing" / "manifest invalid", "signing key changed", "needs a newer Freedom". */
  function tileBadge(d) {
    if (d.pending === 'update') return { text: 'update pending', warn: true };
    if (d.pending === 'key-change') return { text: 'signing key changed', warn: true };
    if (d.pending === 'invalid') return { text: 'manifest invalid', warn: true };
    if (d.pending) return { text: 'manifest missing', warn: true };
    if (!d.enabled) return { text: 'paused', warn: false };
    if (d.needsNewerHost) return { text: 'needs a newer Freedom', warn: true };
    return null;
  }

  async function loadLauncher() {
    const list = await api().dappsList();
    const web = list.filter((d) => d.realm !== 'dev');
    const dev = list.filter((d) => d.realm === 'dev');
    $('tiles').replaceChildren(...web.map(tile));
    $('dev-tiles').replaceChildren(...dev.map(tile));
    $('dev-section').classList.toggle('hidden', dev.length === 0);
    $('launcher-empty').classList.toggle('hidden', list.length > 0);
  }

  function fact(dl, k, v, mono) {
    dl.appendChild(el('dt', null, k));
    const dd = el('dd');
    if (mono) dd.appendChild(el('code', null, v));
    else dd.textContent = v;
    dl.appendChild(dd);
  }

  const button = (label, onClick, cls = '') => {
    const b = el('button', `btn small ${cls}`.trim(), label);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  };

  const check = (label, checked, onChange) => {
    const l = el('label');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = checked;
    cb.addEventListener('change', () => onChange(cb.checked));
    l.append(cb, document.createTextNode(label));
    return l;
  };

  /** One row of the page: a title, help lines, controls at the end. */
  function rowOf({ title, help = [], controls = [], test }) {
    const r = el('div', 'row');
    if (test) r.dataset.test = test;
    const main = el('div', 'row-main');
    main.appendChild(typeof title === 'string' ? el('div', 'row-title', title) : title);
    for (const h of help) main.appendChild(typeof h === 'string' ? el('div', 'row-help', h) : h);
    r.appendChild(main);
    if (controls.length) {
      const ctl = el('div', 'row-controls');
      ctl.append(...controls);
      r.appendChild(ctl);
    }
    return r;
  }

  /** A capability the dapp declares or holds (SPEC §10.4): enabled, always-allow where eligible, revoke. */
  function capRow(d, row) {
    const help = [];
    if (row.why) help.push(authorText('div', row.why, 'row-help'));
    let controls = [];
    if (row.ungrantable) help.push('This browser does not have this provider.');
    else if (!row.held) help.push('Not granted.');
    else {
      controls = [
        check('enabled', row.enabled, async (on) => {
          await api().dappsSetCapabilityEnabled(d.key, row.id, on);
          loadDetails();
        }),
      ];
      if (row.alwaysAllowEligible)
        controls.push(
          check('always allow', row.alwaysAllow, async (on) => {
            await api().dappsSetAlwaysAllow(d.key, row.id, on);
            loadDetails();
          })
        );
      controls.push(
        button('Revoke', async () => {
          await api().dappsRevoke(d.key, [row.id]);
          loadDetails();
        })
      );
    }
    return rowOf({
      title: row.ungrantable ? row.id : `${row.id} · ${row.label}`,
      help,
      controls,
      test: `cap-row-${row.id}`,
    });
  }

  /** Opens an app URL (`bzz://…`, `rad:…`, `freedom://…`) in a new tab. */
  function openLink(label, url, cls) {
    const a = el('a', cls || 'back-link', label);
    a.href = '#';
    a.title = url;
    a.addEventListener('click', (e) => {
      e.preventDefault();
      api().openInNewTab(url);
    });
    return a;
  }

  async function loadDetails({ openRemove = false } = {}) {
    const key = currentKey;
    details = await api().dappsGet(key);
    if (key !== currentKey) return;
    const d = details;
    // The not-found state toggles its own element and leaves the details
    // markup in place: the page is routed again on every dapps:changed.
    $('d-missing').classList.toggle('hidden', Boolean(d));
    $('d-body').classList.toggle('hidden', !d);
    if (!d) {
      $('remove-confirm').classList.add('hidden');
      return;
    }
    paintIcon($('d-icon'), d.icon, d.name);
    $('d-name').textContent = d.name;
    $('d-key').textContent = d.key;
    $('d-description').textContent = d.description || '';
    $('d-description').classList.toggle('hidden', !d.description);
    const meta = $('d-meta');
    meta.replaceChildren();
    if (d.realm === 'dev') meta.appendChild(el('span', 'tag tag-dev', 'dev'));
    if (!d.enabled) meta.appendChild(el('span', 'tag', 'paused'));

    const pend = $('d-pending');
    if (d.pendingModel) {
      pend.className = `notice ${d.pendingModel.kind === 'update' ? '' : 'warn'}`;
      pend.textContent =
        d.pendingModel.kind === 'update'
          ? `Update pending: v${d.pendingModel.fromVersion} → v${d.pendingModel.toVersion}. Review it in the dApps pane on the dApp's tab.`
          : d.pendingModel.kind === 'key-change'
            ? 'The signing key changed. Re-add or remove the dApp from the dApps pane.'
            : 'The current build has no valid manifest; calls are blocked until a valid build is approved.';
      pend.classList.remove('hidden');
    } else pend.classList.add('hidden');

    // Dapp (SPEC §10.4). URL fields open in a new tab on a click only; author
    // text is the dapp's own words (N12).
    const facts = $('d-facts');
    facts.replaceChildren();
    fact(facts, 'Version', d.version || '?');
    fact(facts, 'Root reference', d.reference || 'reference unavailable', true);
    // SPEC §4.6, §10.4: the key, or the warning an unsigned dapp carries.
    fact(facts, 'Signing key', d.publicKey || 'This dApp is not signed by its author.', Boolean(d.publicKey));
    if (d.homepage) {
      facts.appendChild(el('dt', null, 'Homepage'));
      const dd = el('dd');
      dd.appendChild(openLink(d.homepage, d.homepage));
      facts.appendChild(dd);
    }
    if (d.source) {
      facts.appendChild(el('dt', null, 'Source'));
      const dd = el('dd');
      // providers/radicle.md §9.2: a `rad:` source opens the repository page.
      dd.appendChild(openLink(d.source, d.source));
      facts.appendChild(dd);
    }
    if (d.author) {
      facts.appendChild(el('dt', null, 'Author'));
      const dd = el('dd');
      dd.appendChild(authorText('span', d.author.name || ''));
      if (d.author.url) {
        dd.appendChild(document.createTextNode(' '));
        dd.appendChild(openLink(d.author.url, d.author.url));
      }
      facts.appendChild(dd);
    }
    if (d.minSpecVersion) {
      // SPEC §4.2: marked when above the host's; nothing is blocked.
      facts.appendChild(el('dt', null, 'Needs Freedom spec'));
      const dd = el('dd');
      dd.dataset.test = 'dapp-min-spec';
      dd.appendChild(document.createTextNode(`${d.minSpecVersion} or newer`));
      if (d.needsNewerHost) dd.appendChild(el('span', 'tag tag-warn', 'newer than this Freedom'));
      facts.appendChild(dd);
    }
    fact(facts, 'Added', fmtTime(d.addedAt));

    const enabled = $('d-enabled');
    enabled.checked = d.enabled;
    enabled.onchange = async () => {
      await api().dappsSetEnabled(d.key, enabled.checked);
      loadDetails();
    };

    $('d-providers').replaceChildren(...d.sections.map((sec) => providerSection(d, sec)));

    // The wallet is not a provider; no connection, no section (SPEC §6.14, §10.4).
    const w = $('d-wallet');
    w.replaceChildren();
    w.classList.toggle('hidden', !d.wallet);
    if (d.wallet) {
      w.appendChild(el('h2', 'section-title', 'Wallet'));
      w.appendChild(
        rowOf({
          title: `Wallet #${d.wallet.walletIndex}`,
          help: [`connected on chain ${d.wallet.chainId}`],
          controls: [
            button('Disconnect', async () => {
              await api().dappsDisconnectWallet(d.key);
              loadDetails();
            }),
          ],
        })
      );
    }

    renderActivity(d);
    if (openRemove) openRemoveConfirm();
  }

  /**
   * SPEC §10.4, §6.12: the dapp activity log: the dapp's entries since it was
   * last added or its list last cleared, newest first and grouped by visit,
   * with a filter by provider. A visit with no entry is still listed, so the
   * log shows every time the dapp was used.
   */
  function renderActivity(d) {
    const box = $('d-activity');
    const select = $('d-activity-provider');
    const visits = d.activity || [];
    const providers = [...new Set(visits.flatMap((v) => v.entries.map((e) => e.provider)))].sort();
    const chosen = providers.includes(select.value) ? select.value : '';
    select.replaceChildren(el('option', null, 'All'));
    select.firstChild.value = '';
    for (const id of providers) {
      const o = el('option', null, id);
      o.value = id;
      select.appendChild(o);
    }
    select.value = chosen;
    box.replaceChildren();
    const shown = visits.filter((v) => !chosen || v.entries.some((e) => e.provider === chosen));
    for (const v of shown) {
      const block = el('div', 'visit');
      block.dataset.test = 'dapp-visit';
      const when =
        v.end === null
          ? `${fmtTime(v.start)}, open now`
          : v.end === v.start
            ? fmtTime(v.start)
            : `${fmtTime(v.start)} to ${new Date(v.end).toLocaleTimeString()}`;
      const count = v.entries.reduce((n, e) => n + (e.count || 1), 0);
      const parts = [v.folded ? `${plural(v.visits, 'more visit')} that day` : 'Visit', when];
      if (v.version) parts.push(`v${v.version}`);
      parts.push(plural(count, 'action'));
      block.appendChild(el('div', 'visit-head', parts.join(' · ')));
      if (v.entries.length)
        block.appendChild(logView().entriesTable(v.entries, { newestFirst: true, provider: chosen }));
      box.appendChild(block);
    }
    if (!shown.length) box.appendChild(el('p', 'muted', 'No activity yet'));
  }

  // ---- freedom://dapps/log (§10.9) -------------------------------------------

  const logFilter = { dapp: '', type: '', provider: '' };
  const logExpanded = new Set();

  function fillSelect(select, options, value) {
    const first = select.firstElementChild;
    select.replaceChildren(first);
    for (const [v, label] of options) {
      const o = el('option', null, label);
      o.value = v;
      select.appendChild(o);
    }
    select.value = options.some(([v]) => v === value) ? value : '';
    return select.value;
  }

  /** Every session the store holds, newest first, each drawn as the pane draws it. */
  async function loadLog() {
    const sessions = (await api().dappsLogSessions()) || [];
    if (location.hash.replace(/^#/, '') !== LOG_ROUTE) return;
    const dapps = new Map();
    const providers = new Set();
    for (const s of sessions)
      for (const r of s.rows) {
        if (r.dapp?.key) dapps.set(r.dapp.key, r.dapp.name || r.dapp.key);
        for (const e of r.entries || []) if (e.provider) providers.add(e.provider);
      }
    logFilter.dapp = fillSelect(
      $('log-filter-dapp'),
      [...dapps].sort((a, b) => a[1].localeCompare(b[1])).map(([k, name]) => [k, `${name} (${k})`]),
      logFilter.dapp
    );
    logFilter.provider = fillSelect(
      $('log-filter-provider'),
      [...providers].sort().map((id) => [id, id]),
      logFilter.provider
    );
    const filtering = Boolean(logFilter.dapp || logFilter.type || logFilter.provider);
    const box = $('log-sessions');
    box.replaceChildren(
      ...sessions.map((s) =>
        logView().sessionElement(s, {
          filter: filtering ? logFilter : null,
          expanded: (row) => logExpanded.has(`${s.id}/${row.id}`),
          onToggle: (row, on) =>
            on ? logExpanded.add(`${s.id}/${row.id}`) : logExpanded.delete(`${s.id}/${row.id}`),
        })
      )
    );
    if (!sessions.length) box.appendChild(el('p', 'muted', 'Nothing is logged yet'));
  }

  /** SPEC §10.4: a provider's section, in the order main sends them; its own document says what is in it. */
  function providerSection(d, sec) {
    const box = el('section');
    box.dataset.test = `dapp-section-${sec.id}`;
    const title = el('h2', 'section-title', sec.name);
    if (sec.experimental) title.appendChild(el('span', 'tag tag-warn', 'experimental'));
    box.appendChild(title);
    const render = { safe: renderSafe, files: renderFiles, swarm: renderSwarm, radicle: renderRadicle }[
      sec.id
    ];
    if (render) render(box, d, sec);
    const rows = el('div', 'rows');
    rows.append(...sec.rows.map((r) => capRow(d, r)));
    if (!sec.rows.length) rows.appendChild(el('p', 'muted', 'No capabilities granted'));
    box.appendChild(rows);
    return box;
  }

  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

  /** providers/safe.md §9.2: usage always; the keys while unlocked, never their values. */
  function renderSafe(box, d, sec) {
    const dl = el('dl', 'facts');
    fact(
      dl,
      'Used',
      `${fmtBytes(sec.usage.used)} of ${fmtBytes(sec.usage.limit)} · ${plural(sec.usage.count, 'key')} of ${sec.usage.countLimit}`
    );
    box.appendChild(dl);
    const controls = el('div', 'toolbar');
    const confirmAll = async () => {
      if (!window.confirm(`Delete everything ${d.name} keeps in its safe? This cannot be undone.`))
        return;
      await api().safeDeleteAll(d.key);
      loadDetails();
    };
    if (sec.locked) {
      const unlock = button('Unlock', async () => {
        await api().dappsRequestUnlock('Open a safe').catch(() => null);
        loadDetails();
      });
      unlock.dataset.test = 'safe-unlock';
      controls.append(
        el('span', 'muted', 'The keys open when you unlock your identity.'),
        unlock
      );
    } else if (sec.usage.count) {
      const exp = button('Export', () => api().safeExport(d.key));
      exp.dataset.test = 'safe-export';
      controls.appendChild(exp);
    }
    if (sec.usage.count) {
      const all = button('Delete all', confirmAll, 'danger');
      all.dataset.test = 'safe-delete-all';
      controls.appendChild(all);
    }
    if (controls.childElementCount) box.appendChild(controls);
    if (sec.unavailable)
      box.appendChild(el('div', 'notice warn', 'This safe is damaged and could not be opened.'));
    if (sec.items?.length) {
      const table = el('table', 'files');
      table.dataset.test = 'safe-keys';
      const head = el('tr');
      for (const h of ['Key', 'Kind', 'Size', 'Changed', '']) head.appendChild(el('th', null, h));
      const tbody = el('tbody');
      for (const i of sec.items) {
        const tr = el('tr');
        tr.appendChild(el('td', 'mono', i.key));
        tr.appendChild(el('td', null, i.kind));
        tr.appendChild(el('td', null, fmtBytes(i.size)));
        tr.appendChild(el('td', null, fmtTime(i.mtime)));
        const td = el('td');
        td.appendChild(
          button('Delete', async () => {
            await api().safeDelete(d.key, i.key);
            loadDetails();
          })
        );
        tr.appendChild(td);
        tbody.appendChild(tr);
      }
      const thead = el('thead');
      thead.appendChild(head);
      table.append(thead, tbody);
      box.appendChild(table);
    }
    // §8.7: what a signing-key change left, the user's alone.
    const apart = el('div', 'rows');
    for (const h of sec.held) {
      apart.appendChild(
        rowOf({
          title: 'Previous build',
          help: [`${fmtBytes(h.used)} · ${plural(h.count, 'key')} · set aside ${fmtTime(h.at)}`],
          controls: [
            button('Export', () => api().safeExport(d.key, h.id)),
            button(
              'Delete',
              async () => {
                if (!window.confirm('Delete the safe of the previous build? This cannot be undone.'))
                  return;
                await api().safeDeleteHeld(d.key, h.id);
                loadDetails();
              },
              'danger'
            ),
          ],
          test: 'safe-held',
        })
      );
    }
    if (sec.previous) {
      apart.appendChild(
        rowOf({
          title: 'From a previous identity',
          help: [
            `${fmtBytes(sec.previous.used)} · unreadable unless that recovery phrase is imported again`,
          ],
          controls: [
            button(
              'Delete',
              async () => {
                if (
                  !window.confirm(
                    'Delete what a previous identity left of this safe? This cannot be undone.'
                  )
                )
                  return;
                await api().safePurgePrevious(d.key);
                loadDetails();
              },
              'danger'
            ),
          ],
          test: 'safe-previous',
        })
      );
    }
    if (apart.childElementCount) box.appendChild(apart);
  }

  /** providers/files.md §9.2: usage split by mark, the allowance, the way into the explorer. */
  function renderFiles(box, d, sec) {
    const u = sec.usage;
    const dl = el('dl', 'facts');
    fact(dl, 'Used', `${fmtBytes(u.used)} of ${fmtBytes(u.allowance)}`);
    fact(dl, 'Shared', `${fmtBytes(u.sharedUsed)} · ${plural(u.sharedCount, 'file')}`);
    fact(dl, 'Private', `${fmtBytes(u.privateUsed)} · ${plural(u.privateCount, 'file')}`);
    if (u.heldCount)
      fact(
        dl,
        'Previous build',
        `${fmtBytes(u.heldUsed)} · ${plural(u.heldCount, 'private file')}, yours to export or delete in freedom://files`
      );
    dl.appendChild(el('dt', null, 'Explorer'));
    const link = el('dd');
    link.appendChild(
      openLink('Open in freedom://files', `freedom://files/author/${encodeURIComponent(d.key)}`)
    );
    dl.appendChild(link);
    box.appendChild(dl);
    box.appendChild(allowanceRow(d, u));
  }

  /**
   * providers/files.md §8.8: the allowance as a preset chooser (1, 2, 4,
   * 8 GB), never above the pool cap; the current figure is kept as an extra
   * option when it is none of the presets. Lowering it deletes nothing.
   */
  function allowanceRow(d, u) {
    const select = document.createElement('select');
    select.id = 'd-allowance';
    select.dataset.test = 'dapp-allowance';
    const options = ALLOWANCE_PRESETS.filter((b) => b <= u.poolCap);
    if (!options.includes(u.allowance)) options.push(u.allowance);
    for (const bytes of options.sort((a, b) => a - b)) {
      const o = document.createElement('option');
      o.value = String(bytes);
      o.textContent = ALLOWANCE_PRESETS.includes(bytes)
        ? fmtBytes(bytes)
        : `${fmtBytes(bytes)} (custom)`;
      o.selected = bytes === u.allowance;
      select.appendChild(o);
    }
    select.addEventListener('change', async () => {
      await api().filesSetAllowance(d.key, Number(select.value));
      loadDetails();
    });
    return rowOf({
      title: 'Allowance',
      help: [
        `Covers its files of both marks. Total dApp storage is ${fmtBytes(u.poolCap)}, set in the dApps pane. Lowering it deletes nothing.`,
      ],
      controls: [select],
      test: 'dapp-storage-row',
    });
  }

  /** providers/radicle.md §9.2: the repositories this dapp seeded. */
  function renderRadicle(box, d, sec) {
    const rows = el('div', 'rows');
    for (const rid of sec.radicle?.seeds || []) {
      rows.appendChild(
        rowOf({
          title: rid,
          help: ['seeded by this dApp'],
          controls: [
            button('Unseed', async () => {
              await api().dappsRadicleUnseed(d.key, rid);
              loadDetails();
            }),
          ],
          test: 'radicle-seed',
        })
      );
    }
    box.appendChild(el('h3', 'sub', 'Seeded repositories'));
    box.appendChild(
      rows.childElementCount ? rows : el('p', 'muted', 'No repositories seeded by this dApp')
    );
  }

  // providers/swarm.md §9.2: identity, feeds and the publish history.
  function renderSwarm(box, _d, sec) {
    const { swarm } = sec;
    if (!swarm) return;
    const sw = el('div', 'subblock');
    box.appendChild(sw);
    const ul = el('ul');
    const id = swarm.identity;
    const idLi = el('li', null, 'publisher identity: ');
    if (id) {
      idLi.appendChild(
        document.createTextNode(`${id.mode || 'app-scoped'}${id.label ? ` (${id.label})` : ''} · `)
      );
      idLi.appendChild(el('code', null, id.address || 'no address'));
    } else idLi.appendChild(document.createTextNode('none yet'));
    ul.appendChild(idLi);
    const feeds = swarm.feeds || [];
    if (!feeds.length) ul.appendChild(el('li', null, 'feeds: none'));
    for (const f of feeds) {
      const li = el('li', null, `feed ${f.name}: `);
      li.appendChild(el('code', null, `topic ${f.topic || '–'}`));
      li.appendChild(
        document.createTextNode(
          ` · last index ${f.lastIndex ?? '–'} · ${f.updatedAt ? `updated ${fmtTime(f.updatedAt)}` : 'never updated'}`
        )
      );
      if (f.reference) {
        li.appendChild(document.createTextNode(' · '));
        li.appendChild(openLink(`bzz://${f.reference}/`, `bzz://${f.reference}/`));
      }
      ul.appendChild(li);
    }
    const history = swarm.publishHistory || [];
    if (!history.length) ul.appendChild(el('li', null, 'publish history: none'));
    else {
      const li = el('li', null, 'publish history:');
      const inner = el('ul');
      for (const e of history) {
        const row = el('li');
        if (e.reference) row.appendChild(openLink(e.reference, `bzz://${e.reference}/`));
        else row.appendChild(el('code', null, 'reference unavailable'));
        row.appendChild(
          document.createTextNode(
            ` · ${Number.isFinite(e.bytesSize) ? fmtBytes(e.bytesSize) : '–'} · ${fmtTime(e.completedAt || e.timestamp)}${e.status && e.status !== 'completed' ? ` · ${e.status}` : ''}`
          )
        );
        inner.appendChild(row);
      }
      li.appendChild(inner);
      ul.appendChild(li);
    }
    sw.appendChild(ul);
  }

  function wire() {
    $('back-link').addEventListener('click', (e) => {
      e.preventDefault();
      location.hash = '';
    });
    $('d-launch').addEventListener('click', async () => {
      const url = await api().dappsCanonicalUrl(currentKey);
      if (url) api().openInNewTab(url);
    });
    $('d-clear-activity').addEventListener('click', async () => {
      await api().dappsClearActivity(currentKey);
      loadDetails();
    });
    $('d-activity-provider').addEventListener('change', () => {
      if (details) renderActivity(details);
    });
    $('unlock-btn').addEventListener('click', async () => {
      await api().dappsRequestUnlock('dApps').catch(() => null);
      route();
    });
    // §10.7: Create identity is the host's onboarding, opened by the chrome.
    $('identity-btn').addEventListener('click', async () => {
      await api().dappsRequestIdentity().catch(() => null);
      route();
    });
    $('log-back').addEventListener('click', (e) => {
      e.preventDefault();
      location.hash = '';
    });
    for (const [id, field] of [
      ['log-filter-dapp', 'dapp'],
      ['log-filter-type', 'type'],
      ['log-filter-provider', 'provider'],
    ])
      $(id).addEventListener('change', () => {
        logFilter[field] = $(id).value;
        loadLog();
      });
    // §10.9: Clear deletes the whole store after a confirm; it is not gated by the lock.
    $('log-clear').addEventListener('click', async () => {
      if (
        !window.confirm(
          'Clear the whole log? Every session and every dApp’s activity is deleted. This cannot be undone.'
        )
      )
        return;
      await api().dappsLogClear();
      logExpanded.clear();
      loadLog();
    });
    $('d-remove').addEventListener('click', () => openRemoveConfirm());
    $('rc-cancel').addEventListener('click', () => {
      $('remove-confirm').classList.add('hidden');
      if (location.hash.endsWith('/remove')) location.hash = encodeURIComponent(currentKey);
    });
    $('rc-export').addEventListener('click', async () => {
      await api().dappsExport(currentKey);
    });
    $('rc-ok').addEventListener('click', async () => {
      const key = currentKey;
      const removeShared = $('rc-shared').checked;
      const unseed = $('rc-unseed').checked;
      $('remove-confirm').classList.add('hidden');
      // Back to the launcher first: main broadcasts dapps:changed before the
      // removal resolves, and the re-route must not land on a removed key.
      location.hash = '';
      await api().dappsRemove(key, removeShared, unseed);
    });
    window.addEventListener('hashchange', route);
    if (api().onDappsChanged) api().onDappsChanged(() => route());
  }

  /** The §8.4 confirm: names the dapp and what it holds under each provider, offers an export, asks about shared files. */
  function openRemoveConfirm() {
    const d = details;
    if (!d) return;
    $('rc-title').textContent = `Remove ${d.name}?`;
    const { safe, files } = d.usage;
    const held = d.sections.find((s) => s.id === 'safe')?.held || [];
    const parts = [
      `${fmtBytes(safe.used)} in its safe (${plural(safe.count, 'key')})`,
      `${fmtBytes(files.privateUsed)} in private files (${files.privateCount})`,
      `${fmtBytes(files.sharedUsed)} in shared files (${files.sharedCount})`,
    ];
    if (held.length || files.heldCount)
      parts.push(
        `${fmtBytes(held.reduce((n, h) => n + h.used, 0) + files.heldUsed)} held from a previous build`
      );
    const previous = d.sections.find((s) => s.previous)?.previous;
    if (previous)
      parts.push(
        `${fmtBytes(previous.used)} in a safe from a previous identity, which cannot be exported`
      );
    $('rc-body').textContent =
      `${d.key} holds ${parts.join(', ')}. Its safe, its private files, anything held from a previous build and any safe a previous identity left are deleted, with its grants, wallet connection and record. This cannot be undone. What it did stays in the session log, under its name and key, until it ages out or you clear the log.`;
    $('rc-shared').checked = false;
    $('rc-shared-label').textContent =
      `Also remove its ${plural(files.sharedCount, 'shared file')} (${fmtBytes(files.sharedUsed)}); other dApps may be reading them`;
    $('rc-unseed-row').classList.toggle('hidden', d.seeds.length === 0);
    $('rc-unseed').checked = false;
    $('rc-unseed-label').textContent =
      `Also stop seeding the ${plural(d.seeds.length, 'Radicle repository', 'Radicle repositories')} it asked for (kept by default)`;
    $('remove-confirm').classList.remove('hidden');
  }

  if (!api()) {
    document.body.textContent = 'freedomAPI is unavailable on this page.';
    return;
  }
  wire();
  route();
})();
