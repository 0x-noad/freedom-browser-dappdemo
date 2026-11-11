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

  function route() {
    const hash = location.hash.replace(/^#/, '');
    currentKey = hash ? decodeURIComponent(hash) : null;
    $('launcher').classList.toggle('hidden', Boolean(currentKey));
    $('details').classList.toggle('hidden', !currentKey);
    if (currentKey) loadDetails();
    else loadLauncher();
  }

  function tile(d) {
    const b = el('button', 'tile');
    b.type = 'button';
    b.dataset.key = d.key;
    b.dataset.test = 'dapp-tile';
    const icon = el('span', 'icon');
    paintIcon(icon, d.icon, d.name);
    b.appendChild(icon);
    b.appendChild(el('div', 'name', d.name));
    b.appendChild(el('div', 'key', d.key));
    b.appendChild(el('div', 'version', d.version ? `v${d.version}` : ''));
    const badges = el('div', 'badges');
    if (d.pending)
      badges.appendChild(
        el(
          'span',
          'tag tag-warn',
          d.pending === 'update'
            ? 'update pending'
            : d.pending === 'key-change'
              ? 'key changed'
              : d.pending === 'invalid'
                ? 'manifest invalid'
                : 'manifest missing'
        )
      );
    if (!d.enabled) badges.appendChild(el('span', 'tag', 'paused'));
    if (d.signed) badges.appendChild(el('span', 'tag tag-signed', 'signed'));
    if (badges.childElementCount) b.appendChild(badges);
    b.addEventListener('click', () => {
      location.hash = encodeURIComponent(d.key);
    });
    return b;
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
    main.appendChild(el('div', 'row-title', `${row.id} · ${row.label}`));
    const help = [];
    if (row.why) help.push(row.why);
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

  async function loadDetails() {
    details = await api().dappsGet(currentKey);
    const d = details;
    if (!d) {
      $('details').replaceChildren(
        el('p', 'subtitle', 'No such dapp. '),
        (() => {
          const a = el('a', 'back-link', '← All dapps');
          a.href = '#';
          return a;
        })()
      );
      return;
    }
    paintIcon($('d-icon'), d.icon, d.name);
    $('d-name').textContent = d.name;
    $('d-key').textContent = d.key;
    $('d-meta').replaceChildren();
    const meta = $('d-meta');
    meta.appendChild(document.createTextNode(`v${d.version || '?'} · ${d.scheme}`));
    if (d.realm === 'dev') meta.appendChild(el('span', 'tag tag-dev', 'dev'));
    meta.appendChild(
      el('span', d.publicKey ? 'tag tag-signed' : 'tag', d.publicKey ? 'signed' : 'unsigned')
    );
    if (!d.enabled) meta.appendChild(el('span', 'tag', 'paused'));
    $('d-description').textContent = d.description || '';
    $('d-pause').textContent = d.enabled ? 'Pause' : 'Resume';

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

    const facts = $('d-facts');
    facts.replaceChildren();
    fact(facts, 'Root reference', d.reference || 'reference unavailable', true);
    fact(facts, 'Signing key', d.publicKey || 'unsigned', true);
    if (d.homepage) fact(facts, 'Homepage', d.homepage);
    if (d.source) fact(facts, 'Source', d.source);
    if (d.author)
      fact(facts, 'Author', d.author.url ? `${d.author.name} (${d.author.url})` : d.author.name);
    if (d.minSpecVersion) fact(facts, 'Needs specVersion', d.minSpecVersion);
    fact(facts, 'Added', fmtTime(d.addedAt));
    fact(facts, 'Declared capabilities', d.manifestCapabilityIds.join(', ') || 'none');
    if (d.unknownProviders?.length) fact(facts, 'Unknown providers', d.unknownProviders.join(', '));

    const caps = $('d-caps');
    caps.replaceChildren(...d.rows.map((r) => capRow(d, r)));
    if (!d.rows.length) caps.appendChild(el('p', 'muted', 'No capabilities granted'));

    const data = $('d-data');
    data.replaceChildren();
    const storeWarn = $('d-store-warning');
    const weak = d.storeProtection === 'weak' || d.storeProtection === 'none';
    storeWarn.classList.toggle('hidden', !weak);
    if (weak) {
      storeWarn.textContent =
        d.storeProtection === 'none'
          ? 'Not protected by the OS keychain: this system has no credential store, so this dapp\'s files are guarded only by file permissions and any disk encryption you run.'
          : 'Not protected by the OS keychain: the credential store on this system offers no real protection, so this dapp\'s files are guarded only by file permissions and any disk encryption you run.';
    }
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
    const a = el('a', 'back-link', 'Open in freedom://files');
    a.href = '#';
    a.addEventListener('click', (e) => {
      e.preventDefault();
      api().openInNewTab('freedom://files');
    });
    data.appendChild(el('dt', null, 'Explorer'));
    link.appendChild(a);
    data.appendChild(link);

    const sw = $('d-swarm');
    sw.replaceChildren();
    if (d.swarm) {
      sw.appendChild(el('h3', null, 'Swarm'));
      const ul = el('ul');
      ul.appendChild(el('li', null, `connection: ${d.swarm.connected ? 'connected' : 'none'}`));
      ul.appendChild(
        el(
          'li',
          null,
          `publisher identity: ${d.swarm.identity ? `${d.swarm.identity.mode || d.swarm.identity.identityMode || 'app-scoped'} ${d.swarm.identity.address || d.swarm.identity.owner || ''}` : 'none yet'}`
        )
      );
      ul.appendChild(
        el(
          'li',
          null,
          `feeds: ${d.swarm.feeds.length ? d.swarm.feeds.map((f) => `${f.name} (index ${f.lastIndex ?? '–'})`).join(', ') : 'none'}`
        )
      );
      ul.appendChild(el('li', null, `publish history: ${d.swarm.publishHistory.length} entries`));
      sw.appendChild(ul);
    }
    const rad = $('d-radicle');
    rad.replaceChildren();
    if (d.radicle) {
      rad.appendChild(el('h3', null, 'Radicle'));
      const ul = el('ul');
      ul.appendChild(
        el(
          'li',
          null,
          `connection: ${d.radicle.connected ? 'connected' : 'none'}; signing: ${d.radicle.signing ? 'granted' : 'no'}`
        )
      );
      if (d.radicle.seeds?.length) {
        for (const rid of d.radicle.seeds) {
          const li = el('li', null, `seeded: ${rid} `);
          const btn = el('button', 'btn small', 'Unseed');
          btn.type = 'button';
          btn.addEventListener('click', async () => {
            await api().dappsRadicleUnseed(d.key, rid);
            loadDetails();
          });
          li.appendChild(btn);
          ul.appendChild(li);
        }
      } else ul.appendChild(el('li', null, 'no repositories seeded by this dapp'));
      rad.appendChild(ul);
    }
    const w = $('d-wallet');
    w.replaceChildren();
    w.appendChild(el('h3', null, 'Wallet'));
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
    if (!d.activity.length) {
      const tr = el('tr');
      tr.appendChild(el('td', 'muted', 'No activity yet'));
      tb.appendChild(tr);
    }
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
    $('d-pause').addEventListener('click', async () => {
      await api().dappsSetEnabled(currentKey, !details.enabled);
      loadDetails();
    });
    $('d-clear-activity').addEventListener('click', async () => {
      await api().dappsClearActivity(currentKey);
      loadDetails();
    });
    $('d-remove').addEventListener('click', () => {
      const d = details;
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
    });
    $('rc-cancel').addEventListener('click', () => $('remove-confirm').classList.add('hidden'));
    $('rc-export').addEventListener('click', async () => {
      await api().dappsExportPrivate(currentKey);
    });
    $('rc-ok').addEventListener('click', async () => {
      await api().dappsRemove(currentKey, $('rc-shared').checked, $('rc-unseed').checked);
      $('remove-confirm').classList.add('hidden');
      location.hash = '';
    });
    window.addEventListener('hashchange', route);
    if (api().onDappsChanged) api().onDappsChanged(() => route());
  }

  if (!api()) {
    document.body.textContent = 'freedomAPI is unavailable on this page.';
    return;
  }
  wire();
  route();
})();
