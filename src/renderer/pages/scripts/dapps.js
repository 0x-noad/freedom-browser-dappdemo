// freedom://dapps: the launcher (SPEC.md §10.3) and, with a key in the
// fragment, the details page (§10.4). freedomAPI is exposed by
// webview-preload.js; every decision runs in src/main/dapps/core.js.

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
    n.title = "The dapp's own words";
    return n;
  };

  // `#<encodedKey>` is the details page; `#<encodedKey>/remove` is the same
  // page with the §8.4 remove confirm already up (the chrome's key-change
  // warning sends its Remove here). An encoded key never contains a raw '/'.
  function route() {
    const hash = location.hash.replace(/^#/, '');
    const [encodedKey, intent] = hash.split('/');
    currentKey = encodedKey ? decodeURIComponent(encodedKey) : null;
    $('launcher').classList.toggle('hidden', Boolean(currentKey));
    $('details').classList.toggle('hidden', !currentKey);
    if (currentKey) loadDetails({ openRemove: intent === 'remove' });
    else {
      $('remove-confirm').classList.add('hidden');
      loadLauncher();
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

  function capRow(d, row) {
    const r = el('div', 'row');
    r.dataset.test = `cap-row-${row.id}`;
    const main = el('div', 'row-main');
    const title = el('div', 'row-title', `${row.id} · ${row.label}`);
    // SPEC §12.3: the experimental tag marks the row here as on the sheet.
    if (row.experimental) title.appendChild(el('span', 'tag tag-warn', 'experimental'));
    main.appendChild(title);
    if (row.why) main.appendChild(authorText('div', row.why, 'row-help'));
    const help = [];
    if (row.scope && (row.scope.types?.length || row.scope.authors?.length))
      help.push(`scope: ${JSON.stringify(row.scope)}`);
    help.push(`tier: ${row.tier}`);
    main.appendChild(el('div', 'row-help', help.join(' · ')));
    r.appendChild(main);
    const ctl = el('div', 'row-controls');
    const en = el('label');
    const encb = document.createElement('input');
    encb.type = 'checkbox';
    encb.checked = row.enabled;
    encb.addEventListener('change', async () => {
      await api().dappsSetCapabilityEnabled(d.key, row.id, encb.checked);
      loadDetails();
    });
    en.append(encb, document.createTextNode('enabled'));
    ctl.appendChild(en);
    if (row.alwaysAllowEligible) {
      const aa = el('label');
      const aacb = document.createElement('input');
      aacb.type = 'checkbox';
      aacb.checked = row.alwaysAllow;
      aacb.addEventListener('change', async () => {
        await api().dappsSetAlwaysAllow(d.key, row.id, aacb.checked);
        loadDetails();
      });
      aa.append(aacb, document.createTextNode('always allow'));
      ctl.appendChild(aa);
    }
    const rev = el('button', 'btn small', 'Revoke');
    rev.type = 'button';
    rev.addEventListener('click', async () => {
      await api().dappsRevoke(d.key, [row.id]);
      loadDetails();
    });
    ctl.appendChild(rev);
    r.appendChild(ctl);
    return r;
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
          ? `Update pending: v${d.pendingModel.fromVersion} → v${d.pendingModel.toVersion}. Review it in the Dapps pane on the dapp's tab.`
          : d.pendingModel.kind === 'key-change'
            ? 'The signing key changed. Re-add or remove the dapp from the Dapps pane.'
            : 'The current build has no valid manifest; calls are blocked until a valid build is approved.';
      pend.classList.remove('hidden');
    } else pend.classList.add('hidden');

    // Info (SPEC §10.4): everything read-only. URL fields open in a new tab
    // on a click only; author text is the dapp's own words (N12).
    const facts = $('d-facts');
    facts.replaceChildren();
    fact(facts, 'Version', d.version || '?');
    fact(facts, 'Root reference', d.reference || 'reference unavailable', true);
    // SPEC §4.6, §10.4: the key, or the warning an unsigned dapp carries.
    fact(facts, 'Signing key', d.publicKey || 'This dapp is not signed by its author.', Boolean(d.publicKey));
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
    fact(facts, 'Declared capabilities', d.manifestCapabilityIds.join(', ') || 'none');
    if (d.unknownProviders?.length) fact(facts, 'Unknown providers', d.unknownProviders.join(', '));

    const data = $('d-data');
    data.replaceChildren();
    // SPEC §6.11: the page stays open while the vault is locked; only a
    // store left by a previous identity is worth a notice here.
    const storeWarn = $('d-store-warning');
    const previous = d.store && Object.values(d.store).includes('previous-identity');
    storeWarn.classList.toggle('hidden', !previous);
    if (previous)
      storeWarn.textContent =
        'The dapp files on this device were encrypted under a previous identity and cannot be read; freedom://files can delete them.';
    fact(
      data,
      'Private folder',
      `${fmtBytes(d.usage.privateUsed)} of ${fmtBytes(d.usage.privateLimit)} · ${d.usage.privateCount} files`
    );
    fact(
      data,
      'Shared files',
      `${fmtBytes(d.usage.sharedUsed)} of ${fmtBytes(d.usage.sharedAllowance)} allowance · ${d.usage.sharedCount} files`
    );
    const link = el('dd');
    link.appendChild(
      openLink('Open in freedom://files', `freedom://files/author/${encodeURIComponent(d.key)}`)
    );
    data.appendChild(el('dt', null, 'Explorer'));
    data.appendChild(link);

    const sw = $('d-swarm');
    sw.replaceChildren();
    if (d.swarm) renderSwarm(sw, d.swarm);

    // Settings (SPEC §10.4), in order: Enabled, Capabilities, Storage,
    // Seeded repositories, Wallet, Remove dapp.
    const enabled = $('d-enabled');
    enabled.checked = d.enabled;
    enabled.onchange = async () => {
      await api().dappsSetEnabled(d.key, enabled.checked);
      loadDetails();
    };

    const caps = $('d-caps');
    caps.replaceChildren(...d.rows.map((r) => capRow(d, r)));
    if (!d.rows.length) caps.appendChild(el('p', 'muted', 'No capabilities granted'));

    renderStorage($('d-storage'), d);

    const rad = $('d-radicle');
    rad.replaceChildren();
    if (d.radicle) {
      rad.appendChild(el('h3', 'sub', 'Seeded repositories'));
      const ul = el('ul');
      if (d.radicle.seeds?.length) {
        for (const rid of d.radicle.seeds) {
          const li = el('li', null, `${rid} `);
          const btn = el('button', 'btn small', 'Unseed');
          btn.type = 'button';
          btn.addEventListener('click', async () => {
            await api().dappsRadicleUnseed(d.key, rid);
            loadDetails();
          });
          li.appendChild(btn);
          ul.appendChild(li);
        }
      } else ul.appendChild(el('li', 'muted', 'no repositories seeded by this dapp'));
      rad.appendChild(ul);
    }
    const w = $('d-wallet');
    w.replaceChildren();
    w.appendChild(el('h3', 'sub', 'Wallet'));
    if (d.wallet) {
      const p = el(
        'div',
        null,
        `connected: wallet #${d.wallet.walletIndex} on chain ${d.wallet.chainId} `
      );
      const btn = el('button', 'btn small', 'Disconnect');
      btn.type = 'button';
      btn.addEventListener('click', async () => {
        await api().dappsDisconnectWallet(d.key);
        loadDetails();
      });
      p.appendChild(btn);
      w.appendChild(p);
    } else w.appendChild(el('div', 'muted', 'not connected'));

    const tb = $('d-activity').querySelector('tbody');
    tb.replaceChildren();
    if (d.activityLocked) {
      // SPEC §6.12, §10.7: the log is under the shared key, unreadable while sealed.
      const tr = el('tr');
      const td = el('td', 'muted', 'The activity log opens after your first unlock. ');
      const btn = el('button', 'btn small', 'Unlock');
      btn.type = 'button';
      btn.dataset.test = 'dapp-activity-unlock';
      btn.addEventListener('click', async () => {
        await api().dappsRequestUnlock('Activity log').catch(() => null);
        loadDetails();
      });
      td.appendChild(btn);
      tr.appendChild(td);
      tb.appendChild(tr);
    }
    for (const e of d.activity) {
      const tr = el('tr');
      tr.appendChild(el('td', 'mono', fmtTime(e.t)));
      tr.appendChild(
        el('td', null, `${e.provider || ''} ${e.action}${e.auto ? ' (always-allow)' : ''}`)
      );
      tr.appendChild(el('td', 'mono', e.target || ''));
      tr.appendChild(el('td', null, e.size ? fmtBytes(e.size) : ''));
      tb.appendChild(tr);
    }
    if (!d.activity.length && !d.activityLocked) {
      const tr = el('tr');
      tr.appendChild(el('td', 'muted', 'No activity yet'));
      tb.appendChild(tr);
    }
    if (openRemove) openRemoveConfirm();
  }

  /**
   * providers/files.md §8.8, §9.2: the shared allowance as a preset chooser
   * (1, 2, 4, 8 GB), never above the pool cap; the current figure is kept as
   * an extra option when it is none of the presets. Lowering it deletes
   * nothing: writes fail 4300 until usage falls under it.
   */
  function renderStorage(box, d) {
    box.replaceChildren();
    const row = el('div', 'row');
    row.dataset.test = 'dapp-storage-row';
    const main = el('div', 'row-main');
    main.appendChild(el('div', 'row-title', 'Shared allowance'));
    main.appendChild(
      el(
        'div',
        'row-help',
        `${fmtBytes(d.usage.sharedUsed)} used of ${fmtBytes(d.usage.sharedAllowance)} · the pool cap is ${fmtBytes(d.usage.poolCap)}, set in the Dapps pane · lowering it deletes nothing`
      )
    );
    row.appendChild(main);
    const ctl = el('div', 'row-controls');
    const select = document.createElement('select');
    select.id = 'd-allowance';
    select.dataset.test = 'dapp-allowance';
    const current = d.usage.sharedAllowance;
    const options = ALLOWANCE_PRESETS.filter((b) => b <= d.usage.poolCap);
    if (!options.includes(current)) options.push(current);
    for (const bytes of options.sort((a, b) => a - b)) {
      const o = document.createElement('option');
      o.value = String(bytes);
      o.textContent = ALLOWANCE_PRESETS.includes(bytes) ? fmtBytes(bytes) : `${fmtBytes(bytes)} (custom)`;
      o.selected = bytes === current;
      select.appendChild(o);
    }
    select.addEventListener('change', async () => {
      await api().filesSetAllowance(d.key, Number(select.value));
      loadDetails();
    });
    ctl.appendChild(select);
    row.appendChild(ctl);
    box.appendChild(row);
  }

  // providers/swarm.md §9.2: identity, feeds and the publish history.
  function renderSwarm(sw, swarm) {
    sw.appendChild(el('h3', 'sub', 'Swarm'));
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
    $('d-remove').addEventListener('click', () => openRemoveConfirm());
    $('rc-cancel').addEventListener('click', () => {
      $('remove-confirm').classList.add('hidden');
      if (location.hash.endsWith('/remove')) location.hash = encodeURIComponent(currentKey);
    });
    $('rc-export').addEventListener('click', async () => {
      await api().dappsExportPrivate(currentKey);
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

  /** The §8.4 confirm: names the dapp and its bytes, offers an export, asks about shared files. */
  function openRemoveConfirm() {
    const d = details;
    if (!d) return;
    $('rc-title').textContent = `Remove ${d.name}?`;
    $('rc-body').textContent =
      `${d.key} holds ${fmtBytes(d.usage.privateUsed)} in its private folder (${d.usage.privateCount} files) and authored ${d.usage.sharedCount} shared files (${fmtBytes(d.usage.sharedUsed)}). Its grants, wallet connection, record and activity log are removed. This cannot be undone.`;
    $('rc-shared').checked = false;
    $('rc-shared-label').textContent =
      `Also remove its ${d.usage.sharedCount} shared files (${fmtBytes(d.usage.sharedUsed)}); other dapps may be reading them`;
    const seeds = d.radicle?.seeds || [];
    $('rc-unseed-row').classList.toggle('hidden', seeds.length === 0);
    $('rc-unseed').checked = false;
    $('rc-unseed-label').textContent =
      `Also stop seeding the ${seeds.length} Radicle repositories it asked for (kept by default)`;
    $('remove-confirm').classList.remove('hidden');
  }

  if (!api()) {
    document.body.textContent = 'freedomAPI is unavailable on this page.';
    return;
  }
  wire();
  route();
})();
