// freedom://dapps: the launcher (SPEC.md §10.3, board R2-15A), with a key in
// the fragment the details page (§10.4, R2-16D), and with `log` the session
// log's own page (§10.9, R2-18A). While no identity exists all three show the
// create identity screen, and before the first unlock of a session the locked
// screen, and nothing else (§10.7, R2-20A). freedomAPI is exposed by
// webview-preload.js; every decision runs in src/main/dapps/core.js. The
// parts are dapps-page-kit.js's; the log is drawn by dapp-log-view.js, as in
// the dApps pane.

(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const api = () => (typeof freedomAPI !== 'undefined' ? freedomAPI : null);
  const kit = () => window.DappsPageKit;
  const logView = () => window.DappLogView;

  const fmtTime = (t) => kit().fmtTime(t);

  let currentKey = null;
  let details = null;
  const GB = 1024 * 1024 * 1024;
  // providers/files.md §8.8: the allowance presets; the pane holds the cap's.
  const ALLOWANCE_PRESETS = [1, 2, 4, 8].map((n) => n * GB);

  // `log` is never a dapp key: every name carries its suffix and every other
  // key its scheme (§10.9).
  const LOG_ROUTE = 'log';
  // False until the log page has drawn its box since it was last shown.
  let logOpened = false;

  const show = (view) => {
    for (const id of ['no-identity', 'unlock', 'launcher', 'details', 'log'])
      $(id).classList.toggle('hidden', id !== view);
  };

  // `#<encodedKey>` is the details page; `#<encodedKey>/remove` is the same
  // page asking at once for the §8.4 Remove dApp sheet, which the dApps pane
  // draws. An encoded key never contains a raw '/'.
  // `#log` is the session log's page; `#log/<encoded words>` is the same page
  // with those words already in its search (History on a details page).
  let routing = 0;
  async function route() {
    const turn = ++routing;
    const hash = location.hash.replace(/^#/, '');
    const [encodedKey, intent] = hash.split('/');
    // §10.7: while no identity exists the create identity screen, and before
    // the first unlock the locked screen, and nothing else.
    const identity = await api().dappsIdentityState().catch(() => null);
    if (turn !== routing) return;
    if (identity && (!identity.exists || identity.sealed)) {
      currentKey = null;
      details = null;
      show(identity.exists ? 'unlock' : 'no-identity');
      return;
    }
    const onLog = encodedKey === LOG_ROUTE;
    if (onLog) logSearchFromRoute(intent);
    currentKey = encodedKey && !onLog ? decodeURIComponent(encodedKey) : null;
    show(onLog ? 'log' : currentKey ? 'details' : 'launcher');
    if (!onLog) logOpened = false;
    if (currentKey) loadDetails({ openRemove: intent === 'remove' });
    else if (onLog) loadLog();
    else loadLauncher();
  }

  // ---- the launcher (§10.3; R2-15A) -------------------------------------------

  let launcherList = [];

  /** A tile: the icon with its state dot, then the name, the key and the version, a line each. */
  function tile(d) {
    const { el, appIcon, devTag } = kit();
    const b = el('button', 'dp-tile');
    b.type = 'button';
    b.dataset.key = d.key;
    b.dataset.test = 'dapp-tile';
    if (d.state) b.dataset.state = d.state.id;
    b.appendChild(appIcon({ icon: d.icon, name: d.name, state: d.state, size: 'tile' }));
    const text = el('div', 'dp-tile-text');
    const name = el('span', 'dp-tile-name', d.name);
    name.dataset.test = 'dapp-tile-name';
    text.appendChild(name);
    text.appendChild(el('span', 'dp-tile-key', d.key));
    const meta = el('span', 'dp-tile-meta');
    // The version as the tag the details page gives it.
    if (d.version) {
      const version = el('span', 'dp-tag', `v${d.version}`);
      version.dataset.test = 'dapp-tile-version';
      meta.appendChild(version);
    }
    // §10.8: a `dev:` dApp sits among the rest and carries the DEV tag.
    if (d.realm === 'dev') meta.appendChild(devTag());
    text.appendChild(meta);
    b.appendChild(text);
    b.addEventListener('click', () => {
      location.hash = encodeURIComponent(d.key);
    });
    return b;
  }

  function renderLauncher() {
    const { plural } = kit();
    const q = $('launcher-search').value.trim().toLowerCase();
    const shown = launcherList.filter(
      (d) => !q || d.name.toLowerCase().includes(q) || d.key.toLowerCase().includes(q)
    );
    $('launcher-count').textContent = plural(launcherList.length, 'dApp');
    $('tiles').replaceChildren(...shown.map(tile));
    $('launcher-empty').classList.toggle('hidden', shown.length > 0);
    $('launcher-empty-text').textContent = launcherList.length ? 'No dApp matches' : 'No dApps yet';
  }

  async function loadLauncher() {
    const list = await api().dappsList();
    const byName = (a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key);
    // As the board has them: by name, the `dev:` dApps after the rest, with no heading.
    launcherList = [
      ...list.filter((d) => d.realm !== 'dev').sort(byName),
      ...list.filter((d) => d.realm === 'dev').sort(byName),
    ];
    renderLauncher();
  }

  // ---- the details page (§10.4; R2-16D) -----------------------------------------

  /** A small outlined action: accent ink, or red for a destructive one. */
  const act = (text, iconName, onClick, { danger = false, test } = {}) =>
    kit().button({ text, iconName, cls: danger ? 'dp-act danger' : 'dp-act', test, onClick });

  /** A tile of the left column: a provider tag, then its lines. */
  function tileBox(id, name) {
    const { el, providerTag } = kit();
    const box = el('div', 'dp-card');
    box.dataset.test = `dapp-section-${id}`;
    const head = el('div', 'dp-card-h');
    head.appendChild(providerTag(id, name));
    box.appendChild(head);
    return box;
  }

  /** A label and its value on one line; `value` is text or nodes. */
  function line(label, value, { mono = false, test, title } = {}) {
    const { el } = kit();
    const row = el('div', 'dp-f');
    if (test) row.dataset.test = test;
    row.appendChild(el('span', null, label));
    const v = el('span', mono ? 'mono' : '');
    for (const part of Array.isArray(value) ? value : [value])
      v.append(typeof part === 'string' ? document.createTextNode(part) : part);
    if (title) v.title = title;
    row.appendChild(v);
    return row;
  }

  /** A terminal box of a tile: the activity log's box, font and colours. */
  function termBox(test) {
    const box = kit().el('div', 'dp-term dlog dp-tterm');
    box.dataset.test = test;
    return box;
  }

  /** The actions that end a terminal line, as `[one | two]`. */
  function termActions(...links) {
    const { el } = kit();
    const span = el('span', 'dp-tacts');
    span.appendChild(el('span', 'dlog-dim', '['));
    links.forEach((link, n) => {
      if (n) span.appendChild(el('span', 'dlog-dim', ' | '));
      span.appendChild(link);
    });
    span.appendChild(el('span', 'dlog-dim', ']'));
    return span;
  }

  /** SPEC §5.6: the dApp's latest build has no valid manifest, so no call of it works. */
  function isBlocked(d) {
    const kind = d?.pendingModel?.kind;
    return kind === 'missing' || kind === 'invalid';
  }

  /** The build's root reference (`bzz:<hash>`, `ipfs:<cid>`) as the board prints it: `bzz://e2b8c1…51f3`. */
  function buildText(d) {
    const { shorten } = kit();
    const m = /^([a-z0-9]+):(.+)$/.exec(String(d.reference));
    return m ? `${m[1]}://${shorten(m[2])}` : shorten(d.reference);
  }

  /**
   * The head of the About tile, where the page names the dApp: its icon with
   * the state dot, the name with its tags, the key with a copy button; then
   * Pause or Resume, and Launch, side by side.
   */
  function aboutHead(d) {
    const { el, appIcon, devTag, copyButton, button } = kit();
    const head = el('div', 'dp-about-head');
    head.dataset.test = 'dapp-about-head';
    const id = el('div', 'dp-about-id');
    const iconSlot = el('span', 'dp-about-icon');
    iconSlot.id = 'd-icon';
    iconSlot.appendChild(appIcon({ icon: d.icon, name: d.name, state: d.state, size: 'head' }));
    const text = el('div', 'dp-about-text');
    const title = el('h1', 'dp-about-name');
    const name = el('span', 'dp-about-n', d.name);
    name.id = 'd-name';
    name.title = d.name;
    // Its tags, on their own line under the key: the version, then signed or
    // unsigned (§4.6: the warning an unsigned dApp carries), then DEV.
    const tags = el('div', 'dp-about-tags');
    tags.id = 'd-tags';
    if (d.version) {
      const version = el('span', 'dp-tag', `v${d.version}`);
      version.dataset.test = 'dapp-version';
      tags.appendChild(version);
    }
    const signed = el('span', d.signed ? 'dp-tag ok' : 'dp-tag bad', d.signed ? 'signed' : 'unsigned');
    signed.dataset.test = 'dapp-signed';
    if (!d.signed) signed.title = 'This dApp is not signed by its author.';
    tags.appendChild(signed);
    if (d.realm === 'dev') tags.appendChild(devTag());
    title.append(name);
    const keyRow = el('div', 'dp-about-key');
    const key = el('span', 'dp-about-k', d.key);
    key.id = 'd-key';
    key.dataset.test = 'dapp-key';
    key.title = d.key;
    const copy = el('span');
    copy.id = 'd-key-copy';
    copy.appendChild(copyButton(d.key, 'Copy the key'));
    keyRow.append(key, copy);
    text.append(title, keyRow, tags);

    const acts = el('div', 'dp-about-acts');
    // §6.9: the whole-dApp pause. Paused, its calls reject until it is resumed; nothing is deleted.
    const pause = button({
      text: d.enabled ? 'Pause' : 'Resume',
      iconName: d.enabled ? 'pause' : 'resume',
      test: 'dapp-pause',
      onClick: async () => {
        await api().dappsSetEnabled(d.key, !d.enabled);
        loadDetails();
      },
    });
    pause.id = 'd-pause';
    pause.dataset.enabled = String(d.enabled);
    const launch = button({
      text: 'Launch',
      iconName: 'launch',
      cls: 'dp-btn primary',
      test: 'dapp-launch',
      onClick: async () => {
        const url = await api().dappsCanonicalUrl(d.key);
        if (url) api().openInNewTab(url);
      },
    });
    launch.id = 'd-launch';
    // Blocked, there is nothing to launch or pause until a valid build arrives.
    pause.disabled = launch.disabled = isBlocked(d);
    acts.append(pause, launch);
    // The icon stands beside all four rows: a square as tall as they are
    // together, sized from their measured height (and again if it changes).
    id.append(text, acts);
    head.append(iconSlot, id);
    const fit = () => {
      const side = Math.round(id.getBoundingClientRect().height);
      if (side > 0) iconSlot.style.width = iconSlot.style.height = `${side}px`;
    };
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(fit).observe(id);
    return head;
  }

  /**
   * About, always the first tile: the head that names the dApp, then the
   * manifest's own facts, each only when known. Author text is the dApp's own
   * words (§11 N12).
   */
  function aboutTile(d) {
    const { el, copyButton, newTabLink, shorten } = kit();
    const box = tileBox('about', 'About');
    box.appendChild(aboutHead(d));
    if (d.description) {
      const row = el('div', 'dp-f col');
      row.appendChild(el('span', null, 'Description'));
      const quote = el('span', 'dp-why', d.description);
      quote.title = "The dApp's own words";
      quote.dataset.test = 'dapp-description';
      row.appendChild(quote);
      box.appendChild(row);
    }
    if (d.reference)
      box.appendChild(
        line('Build', [buildText(d), copyButton(d.reference, 'Copy the build reference')], {
          mono: true,
          test: 'dapp-build',
          title: d.reference,
        })
      );
    if (d.publicKey)
      box.appendChild(
        line('Signed by', [shorten(d.publicKey), copyButton(d.publicKey, 'Copy the signing key')], {
          mono: true,
          test: 'dapp-signed-by',
          title: d.publicKey,
        })
      );
    const host = (url) => String(url).replace(/^https?:\/\//, '').replace(/\/$/, '');
    // §10.4, §4.2: an author's URL opens in a new tab on a click only, and
    // only where main says the host opens it (`d.opens`). Another is the
    // address as text, in full on hover, and opens nothing.
    const authorUrl = (text, url, opens, test) => {
      if (opens) return newTabLink(text, url, { test });
      const plain = el('span', 'dp-author-url', text);
      plain.title = url;
      plain.dataset.test = test;
      return plain;
    };
    if (d.homepage) box.appendChild(line('Homepage', authorUrl(shorten(host(d.homepage), 28, 0), d.homepage, d.opens?.homepage, 'dapp-homepage')));
    // providers/radicle.md §9.2: a `rad:` source opens the repository page.
    if (d.source)
      box.appendChild(
        line('Source', authorUrl(shorten(host(d.source), d.source.startsWith('rad:') ? 16 : 28, 0), d.source, d.opens?.source, 'dapp-source'))
      );
    // One value: the author's name, as a link when the manifest gives a URL
    // the host opens (the URL itself when it gives no name).
    if (d.author?.name || d.author?.url) {
      let value;
      if (d.author.url && d.opens?.author) value = newTabLink(d.author.name || shorten(host(d.author.url), 28, 0), d.author.url, { test: 'dapp-author-link' });
      else value = el('span', 'dp-author', d.author.name || shorten(host(d.author.url), 28, 0));
      value.classList.add('dp-author');
      if (d.author.name) value.title = d.author.url ? `${d.author.url} · the dApp's own words` : "The dApp's own words";
      else if (!d.opens?.author) value.title = d.author.url;
      box.appendChild(line('Author', value, { test: 'dapp-author' }));
    }
    if (d.minSpecVersion && d.needsNewerHost) {
      // §4.2: marked when above the host's; nothing is blocked.
      const tag = el('span', 'dp-tag warn', 'newer than this Freedom');
      box.appendChild(line('Needs spec', [`${d.minSpecVersion} or newer`, tag], { test: 'dapp-min-spec' }));
    }
    if (d.releaseNote) {
      // §10.4, §5.3: the approved build's release note, the author's words
      // with their line breaks; its address in full, opened on a click only.
      const row = el('div', 'dp-f col');
      row.dataset.test = 'dapp-release-note';
      row.appendChild(el('span', null, 'Release note'));
      const quote = el('span', 'dp-why dp-release', d.releaseNote.text);
      quote.title = "The dApp's own words";
      quote.dataset.test = 'dapp-release-note-text';
      row.appendChild(quote);
      if (d.releaseNote.url) {
        const link = authorUrl(d.releaseNote.url, d.releaseNote.url, d.opens?.releaseNote, 'dapp-release-note-url');
        link.classList.add('dp-release-url');
        row.appendChild(link);
      }
      box.appendChild(row);
    }
    return box;
  }

  const confirmThen = (question, run) => async () => {
    if (!window.confirm(question)) return;
    await run();
    loadDetails();
  };

  /**
   * One key of the safe as a terminal line: its name, kind and size in
   * columns, then `[copy | delete]`. Copy asks main to put the value on the
   * clipboard: the value itself never comes to this page.
   */
  function safeKeyLine(d, item) {
    const { el, fmtBytes, termLink } = kit();
    const row = el('div', 'dp-trow');
    row.dataset.test = 'safe-key';
    row.dataset.key = item.key;
    const name = el('span', 'dp-tname', item.key);
    name.title = `${item.key} · changed ${fmtTime(item.mtime)}`;
    const copy = termLink('copy', {
      test: 'safe-copy',
      label: `Copy the value of ${item.key}`,
      onClick: async () => {
        const r = await api()
          .safeCopy(d.key, item.key)
          .catch(() => null);
        if (!r?.ok) {
          // Refused at the unlock prompt, or the key went meanwhile: drawn again from what main holds.
          loadDetails();
          return;
        }
        copy.textContent = 'copied';
        setTimeout(() => {
          copy.textContent = 'copy';
        }, 1200);
      },
    });
    const del = termLink('delete', {
      test: 'safe-delete',
      label: `Delete ${item.key}`,
      onClick: confirmThen(`Delete ${item.key}? This cannot be undone.`, () => api().safeDelete(d.key, item.key)),
    });
    row.append(
      name,
      el('span', 'dlog-dim', item.kind),
      el('span', 'dlog-dim dp-tnum', fmtBytes(item.size)),
      termActions(copy, del)
    );
    return row;
  }

  /**
   * providers/safe.md §9.2: usage always; the keys while unlocked, each with
   * copy and delete, and never a value on the page.
   */
  function safeTile(d, sec) {
    const { el, fmtBytes, plural } = kit();
    const box = tileBox('safe', 'Safe');
    const row = el('div', 'dp-card-row');
    const v = el('div', 'dp-v', `${fmtBytes(sec.usage.used)} `);
    v.dataset.test = 'safe-usage';
    // providers/safe.md §9.2: its usage of 64 MB and of the key count's limit.
    v.title = `${fmtBytes(sec.usage.used)} of ${fmtBytes(sec.usage.limit)} · ${sec.usage.count} of ${sec.usage.countLimit} keys`;
    v.appendChild(el('small', null, plural(sec.usage.count, 'key')));
    row.appendChild(v);
    if (sec.locked) {
      // §10.7: Unlock in place of the key list and of Export.
      row.appendChild(
        act(
          'Unlock',
          'lock',
          async () => {
            await api().dappsRequestUnlock('Open a safe').catch(() => null);
            loadDetails();
          },
          { test: 'safe-unlock' }
        )
      );
    } else if (sec.usage.count) {
      row.appendChild(act('Export', 'export', () => api().safeExport(d.key), { test: 'safe-export' }));
    }
    // Delete all: the bin beside Export, while the keys can be seen.
    if (sec.usage.count && !sec.locked) {
      const all = act(
        'Delete',
        'trash',
        confirmThen(`Delete everything ${d.name} keeps in its safe? This cannot be undone.`, () =>
          api().safeDeleteAll(d.key)
        ),
        { danger: true, test: 'safe-delete-all' }
      );
      all.setAttribute('aria-label', 'Delete all');
      all.title = 'Delete all';
      const ctl = el('div', 'dp-card-acts');
      ctl.append(...[...row.querySelectorAll('button')], all);
      row.appendChild(ctl);
    }
    box.appendChild(row);
    if (sec.unavailable)
      box.appendChild(el('p', 'dp-warnline', 'This safe is damaged and could not be opened.'));
    if (sec.usage.count) {
      const term = termBox('safe-term');
      const grid = el('div', 'dp-tgrid');
      for (const item of sec.items || []) grid.appendChild(safeKeyLine(d, item));
      if (grid.childElementCount) term.appendChild(grid);
      else if (sec.locked)
        term.appendChild(el('div', 'dlog-dim', 'Unlock to view your Safe.'));
      if (term.childElementCount) box.appendChild(term);
    }
    // §8.7, §6.11: what a signing-key change or a change of identity left, the user's alone.
    for (const h of sec.held) {
      const row2 = el('div', 'dp-apart');
      row2.dataset.test = 'safe-held';
      const text = el('div', 'dp-apart-text');
      text.appendChild(el('span', 'dp-apart-t', 'Previous build'));
      text.appendChild(
        el('span', 'dp-sub2', `${fmtBytes(h.used)} · ${plural(h.count, 'key')} · set aside ${fmtTime(h.at)}`)
      );
      const ctl = el('div', 'dp-apart-ctl');
      ctl.append(
        act('Export', 'export', () => api().safeExport(d.key, h.id), { test: 'safe-held-export' }),
        act(
          'Delete',
          null,
          confirmThen('Delete the safe of the previous build? This cannot be undone.', () =>
            api().safeDeleteHeld(d.key, h.id)
          ),
          { danger: true, test: 'safe-held-delete' }
        )
      );
      row2.append(text, ctl);
      box.appendChild(row2);
    }
    if (sec.previous) {
      const row2 = el('div', 'dp-apart');
      row2.dataset.test = 'safe-previous';
      const text = el('div', 'dp-apart-text');
      text.appendChild(el('span', 'dp-apart-t', 'From a previous identity'));
      text.appendChild(
        el(
          'span',
          'dp-sub2',
          `${fmtBytes(sec.previous.used)} · unreadable unless that recovery phrase is imported again`
        )
      );
      const ctl = el('div', 'dp-apart-ctl');
      ctl.appendChild(
        act(
          'Delete',
          null,
          confirmThen('Delete what a previous identity left of this safe? This cannot be undone.', () =>
            api().safePurgePrevious(d.key)
          ),
          { danger: true, test: 'safe-previous-delete' }
        )
      );
      row2.append(text, ctl);
      box.appendChild(row2);
    }
    return box;
  }

  /**
   * providers/files.md §9.2: used of the allowance (the allowance figure is
   * its own control), a meter, the count and the previous build's size.
   */
  function filesTile(d, sec) {
    const { el, fmtBytes, plural, newTabLink, meterWidth } = kit();
    const u = sec.usage;
    const box = tileBox('files', 'Files');
    const v = el('div', 'dp-v mid', `${fmtBytes(u.used)} `);
    v.dataset.test = 'files-usage';
    const of = el('small', null, 'of ');
    of.appendChild(allowanceStepper(d, u));
    v.appendChild(of);
    box.appendChild(v);
    const meter = el('div', 'dp-meter');
    meter.dataset.test = 'files-meter';
    const fill = el('i');
    // Anything used at all draws a sliver: a few kilobytes of a gigabyte is still a bar.
    fill.style.width = meterWidth(u.used, u.allowance);
    meter.appendChild(fill);
    box.appendChild(meter);
    const sub = el('div', 'dp-sub2');
    sub.dataset.test = 'files-counts';
    // The way into the explorer, filtered to this dApp's files.
    const link = newTabLink(
      plural(u.sharedCount + u.privateCount, 'file'),
      `freedom://files/author/${encodeURIComponent(d.key)}`,
      { test: 'files-open-explorer' }
    );
    sub.appendChild(link);
    if (u.heldCount) sub.appendChild(document.createTextNode(` · previous build ${fmtBytes(u.heldUsed)}`));
    box.appendChild(sub);
    return box;
  }

  /**
   * providers/files.md §8.8: the allowance, shown as the figure after "of"
   * in a small field with two arrows. Up is the next larger preset (1, 2, 4,
   * 8 GB), down the next smaller, never above the pool cap; a figure that is
   * none of the presets steps to the nearest one. Lowering it deletes nothing.
   */
  function allowanceStepper(d, u) {
    const { el, fmtBytes, icon, allowanceSteps } = kit();
    const field = el('span', 'dp-stepper');
    field.id = 'd-allowance';
    field.dataset.test = 'dapp-allowance';
    field.dataset.value = String(u.allowance);
    field.setAttribute('role', 'group');
    field.setAttribute('aria-label', 'Storage allowance');
    field.title = `Covers its files of both marks. Total dApp storage is ${fmtBytes(u.poolCap)}, set in the dApps pane. Lowering it deletes nothing.`;
    field.appendChild(el('span', 'dp-stepper-v', fmtBytes(u.allowance)));
    const steps = allowanceSteps(u.allowance, ALLOWANCE_PRESETS, u.poolCap);
    const arrows = el('span', 'dp-stepper-arrows');
    for (const [dir, to, label] of [
      ['up', steps.up, 'Raise the allowance'],
      ['down', steps.down, 'Lower the allowance'],
    ]) {
      const b = el('button');
      b.type = 'button';
      b.dataset.test = `dapp-allowance-${dir}`;
      b.disabled = to === null;
      b.setAttribute('aria-label', to === null ? label : `${label} to ${fmtBytes(to)}`);
      b.appendChild(icon(dir, { strokeWidth: 3 }));
      b.addEventListener('click', async () => {
        await api().filesSetAllowance(d.key, to);
        loadDetails();
      });
      arrows.appendChild(b);
    }
    field.appendChild(arrows);
    return field;
  }

  /**
   * providers/swarm.md §9.2: what it published, the postage that took, its
   * feed identity; then its feeds and its publishes, a terminal line each.
   */
  function swarmTile(d, sec) {
    const { el, fmtBytes, copyButton, newTabLink, shorten, termLink } = kit();
    const swarm = sec.swarm || {};
    const box = tileBox('swarm', 'Swarm');
    box.appendChild(
      line(
        'Published',
        newTabLink(String(sec.published || 0), 'freedom://publish', { test: 'swarm-published' })
      )
    );
    box.appendChild(line('Postage used', fmtBytes(swarm.publishedBytes || 0), { test: 'swarm-postage' }));
    const id = swarm.identity;
    box.appendChild(
      line(
        'Feed identity',
        id?.address ? [shorten(id.address), copyButton(id.address, 'Copy the feed identity')] : '-',
        {
          mono: Boolean(id?.address),
          test: 'swarm-identity',
          // The whole address, and how the identity is kept (app-scoped, …).
          title: id?.address
            ? [id.address, id.mode ? `${id.mode}${id.label ? ` (${id.label})` : ''}` : ''].filter(Boolean).join(' · ')
            : undefined,
        }
      )
    );
    // Only what is on Swarm and can be acted on is listed: a feed once it
    // points at something, a publish once it has a reference. A feed with
    // nothing in it yet and a publish that failed are not lines of the tile
    // (a failure is in the activity log, where it belongs).
    const feeds = (swarm.feeds || []).filter((f) => f.reference && f.updatedAt);
    const history = (swarm.publishHistory || []).filter(
      (e) => e.reference && (!e.status || e.status === 'completed')
    );
    if (!feeds.length && !history.length) return box;
    /** `[copy | view]` for a reference: copy puts it on the clipboard, view opens it in a new tab. */
    const refActions = (reference, what) => {
      const copy = termLink('copy', {
        test: 'swarm-copy',
        label: `Copy the ${what}`,
        onClick: async () => {
          try {
            await api().copyText(String(reference));
            copy.textContent = 'copied';
            setTimeout(() => {
              copy.textContent = 'copy';
            }, 1200);
          } catch {
            /* the clipboard refused: the reference is whole in the line's title */
          }
        },
      });
      const view = termLink('view', { url: `bzz://${reference}/`, test: 'swarm-view' });
      const right = el('span', 'dp-pline-r');
      right.appendChild(termActions(copy, view));
      return right;
    };
    /** One line: what it is on the left (a name or a short reference, then a muted word), its actions at the right edge. */
    const refLine = (test, main, title, note, reference, what) => {
      const row = el('div', 'dp-pline');
      row.dataset.test = test;
      const left = el('span', 'dp-pline-l');
      const name = el('span', 'dp-ref', main);
      name.title = title;
      left.append(name, document.createTextNode('  '), el('span', 'dlog-dim dp-tkeep', note));
      row.append(left, refActions(reference, what));
      return row;
    };
    const term = termBox('swarm-term');
    // A feed: its name and the word "feed"; view opens what it points at now.
    for (const f of feeds)
      term.appendChild(refLine('swarm-feed', f.name, `${f.name} · ${f.reference}`, 'feed', f.reference, 'feed’s address'));
    // A publish: its reference cut short, and its size.
    for (const e of history)
      term.appendChild(
        refLine(
          'swarm-publish',
          shorten(e.reference, 8, 4),
          e.reference,
          Number.isFinite(e.bytesSize) ? fmtBytes(e.bytesSize) : '-',
          e.reference,
          'reference'
        )
      );
    box.appendChild(term);
    return box;
  }

  /**
   * providers/radicle.md §9.2: the repositories this dApp seeded, a terminal
   * line each as the Swarm tile's publishes are: the id cut short, then
   * `[copy | unseed]` at the right edge.
   */
  function radicleTile(d, sec) {
    const { el, shorten, termLink } = kit();
    const box = tileBox('radicle', 'Radicle');
    const seeds = sec.radicle?.seeds || [];
    box.appendChild(line('Seeded', seeds.length ? String(seeds.length) : '-', { test: 'radicle-seeded' }));
    if (!seeds.length) return box;
    const term = termBox('radicle-term');
    for (const rid of seeds) {
      const row = el('div', 'dp-pline');
      row.dataset.test = 'radicle-seed';
      const left = el('span', 'dp-pline-l');
      const ref = el('span', 'dp-ref', shorten(rid, 14, 4));
      ref.title = rid;
      left.appendChild(ref);
      const copy = termLink('copy', {
        test: 'radicle-seed-copy',
        label: 'Copy the repository id',
        onClick: async () => {
          try {
            await api().copyText(String(rid));
            copy.textContent = 'copied';
            setTimeout(() => {
              copy.textContent = 'copy';
            }, 1200);
          } catch {
            /* the clipboard refused: the id is whole in the line's title */
          }
        },
      });
      const unseed = termLink('unseed', {
        test: 'radicle-seed-unseed',
        label: `Unseed ${rid}`,
        onClick: async () => {
          await api().dappsRadicleUnseed(d.key, rid);
          loadDetails();
        },
      });
      const right = el('span', 'dp-pline-r');
      right.appendChild(termActions(copy, unseed));
      row.append(left, right);
      term.appendChild(row);
    }
    box.appendChild(term);
    return box;
  }

  const CHAIN_LOGO = /^[a-z0-9-]+\.(png|svg)$/;

  /** §6.14: the connection for the key: the account as a pill with its chain's icon, and Disconnect. */
  function walletTile(d) {
    const { el, copyButton, shorten } = kit();
    const w = d.wallet;
    const box = tileBox('wallet', 'Wallet');
    box.classList.add('wallet');
    const row = el('div', 'dp-card-row');
    const pill = el('span', 'dp-pill');
    pill.dataset.test = 'wallet-account';
    pill.title = w.chainName || `chain ${w.chainId}`;
    if (w.chainLogo && CHAIN_LOGO.test(w.chainLogo)) {
      const img = document.createElement('img');
      img.className = 'chain';
      img.src = `../assets/chains/${w.chainLogo}`;
      img.alt = w.chainName || '';
      pill.appendChild(img);
    }
    pill.appendChild(el('span', 'mono', w.address ? shorten(w.address) : `Wallet #${w.walletIndex}`));
    if (w.address) pill.appendChild(copyButton(w.address, 'Copy the account'));
    row.appendChild(pill);
    row.appendChild(
      act(
        'Disconnect',
        'disconnect',
        async () => {
          await api().dappsDisconnectWallet(d.key);
          loadDetails();
        },
        { danger: true, test: 'wallet-disconnect' }
      )
    );
    box.appendChild(row);
    return box;
  }

  const PROVIDER_TILES = { safe: safeTile, files: filesTile, swarm: swarmTile, radicle: radicleTile };

  // Which rows have their (i) note open, by capability id, while this page shows this dApp.
  const openNotes = new Set();

  /**
   * One permission (R2-16D): the provider's tag, the consent string with its
   * (i) where it has one, Auto-approve where the capability is eligible, and
   * the switch. Off revokes the grant and the row stays, muted; on grants it
   * again. Main decides and answers; the page repaints from what it holds.
   */
  function permissionRows(d, row) {
    const { el, providerTag, checkbox, toggle } = kit();
    const tr = el('tr', row.on ? '' : 'off');
    tr.dataset.test = `cap-row-${row.id}`;
    tr.dataset.on = String(row.on);
    const tag = el('td', 'p');
    tag.appendChild(providerTag(row.provider, row.providerName));
    const text = el('td', 't', row.label);
    const mid = el('td', 'mid');
    if (row.alwaysAllowEligible)
      mid.appendChild(
        checkbox({
          checked: row.on && row.alwaysAllow,
          text: 'Auto-approve',
          disabled: !row.on,
          test: 'cap-auto',
          onChange: async (on) => {
            await api().dappsSetAlwaysAllow(d.key, row.id, on);
            loadDetails();
          },
        })
      );
    const sw = el('td', 'c');
    sw.appendChild(
      toggle({
        checked: row.on,
        label: `${row.label}: allowed`,
        disabled: !row.on && !row.grantable,
        test: 'cap-switch',
        onChange: async (on) => {
          await api().dappsSetCapability(d.key, row.id, on);
          loadDetails();
        },
      })
    );
    tr.append(tag, text, mid, sw);
    if (!row.disclosure) return [tr];
    const info = el('button', 'dp-ibtn', 'i');
    info.type = 'button';
    info.setAttribute('aria-label', 'About this permission');
    info.setAttribute('aria-expanded', String(openNotes.has(row.id)));
    info.dataset.test = 'cap-info';
    text.appendChild(info);
    const noteRow = el('tr', 'note');
    noteRow.hidden = !openNotes.has(row.id);
    noteRow.appendChild(el('td'));
    const cell = el('td');
    // The note runs under the text and Auto-approve, and stops short of the switch.
    cell.colSpan = 2;
    // Words between backticks are set as code, as the pane's notes set them.
    const note = el('p', 'dp-note');
    String(row.disclosure)
      .split('`')
      .forEach((part, i) =>
        note.appendChild(i % 2 ? el('code', null, part) : document.createTextNode(part))
      );
    cell.appendChild(note);
    noteRow.appendChild(cell);
    noteRow.appendChild(el('td', 'c'));
    info.addEventListener('click', () => {
      const on = !openNotes.has(row.id);
      if (on) openNotes.add(row.id);
      else openNotes.delete(row.id);
      info.setAttribute('aria-expanded', String(on));
      noteRow.hidden = !on;
    });
    return [tr, noteRow];
  }

  // Which visits are open on the details page; the latest opens with the page.
  const ACTIVITY_VISITS = 8;
  const activityOpen = new Set();
  let activityFor = null;

  /**
   * SPEC §10.4, §6.12: the dApp's latest visits, newest first, each drawn as
   * the session log draws a visit: one line that opens to its calls. The
   * whole history is the session log's.
   */
  function renderActivity(d) {
    const { el } = kit();
    const box = $('d-activity');
    const visits = (d.activity || []).slice(0, ACTIVITY_VISITS);
    if (activityFor !== d.key) {
      activityFor = d.key;
      activityOpen.clear();
      if (visits[0]) activityOpen.add(visits[0].id);
    }
    const list = el('ol', 'dlog-rows');
    for (const v of visits) {
      const row = {
        kind: 'visit',
        id: v.id,
        time: v.start,
        end: v.end,
        // Who was using the dApp: the user, or Freedom Agent on a tab it held.
        by: v.by,
        dapp: { key: d.key, name: d.name },
        folded: v.folded,
        visits: v.visits,
        actions: v.actions,
        entries: v.entries,
      };
      const li = logView().rowElement(row, {
        visitWord: 'Visit',
        withDay: true,
        newestFirst: true,
        expanded: () => activityOpen.has(v.id),
        onToggle: (_row, on) => (on ? activityOpen.add(v.id) : activityOpen.delete(v.id)),
      });
      li.dataset.test = 'dapp-visit';
      list.appendChild(li);
    }
    box.replaceChildren(visits.length ? list : el('p', 'dlog-none', 'No activity yet'));
  }

  async function loadDetails({ openRemove = false } = {}) {
    const { el, checkbox, toggle } = kit();
    const key = currentKey;
    details = await api().dappsGet(key);
    if (key !== currentKey) return;
    const d = details;
    // The not-found state toggles its own element and leaves the details
    // markup in place: the page is routed again on every dapps:changed.
    // A dApp the pane is removing right now is on its way to the launcher.
    if (!d && removing === key) return;
    $('d-missing').classList.toggle('hidden', Boolean(d));
    $('d-body').classList.toggle('hidden', !d);
    if (!d) return;
    if (openNotesFor !== key) {
      openNotesFor = key;
      openNotes.clear();
    }

    // A notice waiting on the dApp's tab is answered there, in the dApps pane.
    const pend = $('d-pending');
    if (d.pendingModel) {
      pend.textContent =
        d.pendingModel.kind === 'update'
          ? `Update waiting: v${d.pendingModel.fromVersion} → v${d.pendingModel.toVersion}. Review it in the dApps pane on the dApp's tab.`
          : d.pendingModel.kind === 'key-change'
            ? 'The signing key changed. Re-add or remove the dApp from the dApps pane.'
            : 'The current build has no valid manifest; calls are blocked until a valid build is approved.';
      pend.classList.remove('hidden');
    } else pend.classList.add('hidden');

    // The tiles: About (which names the dApp), then a provider's tile for each
    // the dApp holds something under (in main's order), and Wallet last, only
    // while one is connected. A provider with no permission switched on now
    // has its tile greyed: what it shows is data, and rows that are off.
    const tiles = [aboutTile(d)];
    for (const sec of d.sections) {
      const render = PROVIDER_TILES[sec.id];
      if (!render || !sec.holds) continue;
      const box = render(d, sec);
      box.classList.toggle('idle', !sec.active);
      box.dataset.active = String(Boolean(sec.active));
      tiles.push(box);
    }
    if (d.wallet) tiles.push(walletTile(d));
    $('d-tiles').replaceChildren(...tiles);

    const body = $('d-permissions').querySelector('tbody');
    body.replaceChildren(...(d.permissions || []).flatMap((row) => permissionRows(d, row)));
    $('d-permissions').classList.toggle('hidden', !d.permissions?.length);
    $('d-permissions-none').classList.toggle('hidden', Boolean(d.permissions?.length));

    renderActivity(d);

    // Blocked (§5.6): the permissions and Agent control are kept but do
    // nothing until a valid build arrives, so they are greyed and inert.
    const blocked = isBlocked(d);
    const agentRow = document.querySelector('[data-test="dapp-agent-control-row"]');
    for (const part of [$('d-permissions'), agentRow]) {
      part.classList.toggle('dp-blocked', blocked);
      part.inert = blocked;
    }

    // The three Freedom Agent settings are worded by the specification's
    // registry (`custodySettings`), which main sends with the details.
    const agentWords = d.agentSettings;
    agentRow.querySelector('.dp-st').textContent = agentWords.control.label;
    agentRow.querySelector('.dp-help').textContent = agentWords.control.help;
    $('d-agent-control').replaceChildren(
      toggle({
        checked: d.agentControl !== false,
        label: agentWords.control.label,
        test: 'dapp-agent-control',
        onChange: async (on) => {
          await api().dappsSetAgentControl(d.key, on);
          loadDetails();
        },
      })
    );
    // Under it, what the Agent's tabs do with this dApp's files without asking:
    // gone while Agent control is off, and only for a dApp that stores files.
    const agentOn = d.agentControl !== false;
    const storesFiles = (d.permissions || []).some((r) => r.id === 'files:own' && r.on);
    const autoLine = (kind, text) => {
      const line = el('div', 'dp-subcheck');
      line.append(
        checkbox({
          checked: agentOn && d.agentAutoApprove?.[kind] === true,
          text,
          disabled: !storesFiles,
          test: `dapp-agent-auto-${kind}`,
          onChange: async (on) => {
            await api().dappsSetAgentControl(d.key, on, kind);
            loadDetails();
          },
        })
      );
      return line;
    };
    $('d-agent-auto').hidden = !agentOn;
    $('d-agent-auto').replaceChildren(
      autoLine('add', agentWords.add.label),
      autoLine('copy', agentWords.copy.label)
    );
    $('d-export-cell').replaceChildren(
      act('Export', 'export', () => api().dappsExport(d.key), { test: 'dapp-export' })
    );
    $('d-remove-cell').replaceChildren(
      act('Remove', 'trash', () => requestRemove(), { danger: true, test: 'dapp-remove' })
    );

    if (openRemove) {
      // Asked once: a later re-route of this page must not ask again.
      history.replaceState(null, '', `#${encodeURIComponent(key)}`);
      requestRemove();
    }
  }
  let openNotesFor = null;

  // ---- freedom://dapps/log (§10.9; R2-18A) ---------------------------------------

  const logFilter = { type: '', who: '', search: '' };
  const logExpanded = new Set();
  // Earlier sessions the user opened; the latest is always open.
  const logOpenSessions = new Set();
  // Whether the box is at its bottom: it then stays there as lines arrive and
  // as the window changes height.
  let logPinned = true;
  const logAtBottom = (box) => box.scrollHeight - box.scrollTop - box.clientHeight < 24;
  let logSessions = [];
  let logDropdowns = null;

  const LOG_TYPES = [
    { value: '', label: 'All' },
    { value: 'session', label: 'Session', dot: 'session' },
    { value: 'settings', label: 'Settings', dot: 'settings' },
    { value: 'files', label: 'Files', dot: 'files' },
    { value: 'safe', label: 'Safe', dot: 'safe' },
    { value: 'dapp', label: 'dApp', dot: 'dapp' },
  ];
  // Who acted, as the first column says it.
  const LOG_WHO = [
    { value: '', label: 'All' },
    { value: 'user', label: 'User' },
    { value: 'agent', label: 'Agent' },
    { value: 'browser', label: 'Browser' },
  ];

  /** A filter or the search changed: the box goes back to its bottom, and to its default once none is set. */
  // A string as one segment of a freedom:// address, which admits fewer
  // characters than a URL component does (navigation.js): a dApp's name can
  // hold any of them.
  const asSegment = (text) =>
    encodeURIComponent(text).replace(/[!'()*~.]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  // §10.4, §10.9: History opens the log with the dApp's name already typed in
  // its search. The words come once with the address: what the user types
  // after stays, also when the page is drawn again.
  let logSearchGiven = null;
  function logSearchFromRoute(encoded) {
    if (encoded === logSearchGiven) return;
    logSearchGiven = encoded;
    if (!encoded) return;
    try {
      logFilter.search = decodeURIComponent(encoded);
    } catch {
      return;
    }
    $('log-search').value = logFilter.search;
  }

  function logFilterChanged() {
    if (!logFilter.type && !logFilter.who && !logFilter.search) logOpenSessions.clear();
    renderLog({ toBottom: true });
  }

  function ensureLogDropdowns() {
    if (logDropdowns) return logDropdowns;
    const { dropdown } = kit();
    const type = dropdown({
      key: 'Type',
      options: () => LOG_TYPES,
      test: 'log-filter-type',
      onChange: (v) => {
        logFilter.type = v;
        logFilterChanged();
      },
    });
    const who = dropdown({
      key: 'Who',
      options: () => LOG_WHO,
      test: 'log-filter-who',
      onChange: (v) => {
        logFilter.who = v;
        logFilterChanged();
      },
    });
    $('log-filter-type-slot').replaceWith(type.root);
    $('log-filter-who-slot').replaceWith(who.root);
    logDropdowns = { type, who };
    return logDropdowns;
  }

  /**
   * The whole log in one box (§10.9), sessions oldest at the top. The latest
   * is open under its "new session" line; each earlier one is a line that
   * opens in place. Under a filter or a search the sessions with a matching
   * line are open with those lines only, and the others are left out. The box
   * keeps to its bottom as lines arrive, unless the user has scrolled up.
   */
  function renderLog({ toBottom = false } = {}) {
    const { el } = kit();
    const filtering = Boolean(logFilter.type || logFilter.who || logFilter.search);
    const box = $('log-sessions');
    const atBottom = logAtBottom(box);
    const top = box.scrollTop;
    // Main sends the sessions newest first.
    const latest = logSessions[0];
    const shown = logSessions
      .filter((s) => !filtering || s.rows.some((r) => logView().rowMatches(r, logFilter)))
      .reverse()
      .map((s) =>
        logView().sessionElement(s, {
          filter: filtering ? logFilter : null,
          collapsed: s !== latest,
          open: filtering || logOpenSessions.has(s.id),
          onSessionToggle: (view, on) => {
            // What is opened under a filter is not kept once it is cleared.
            if (filtering) return;
            if (on) logOpenSessions.add(view.id);
            else logOpenSessions.delete(view.id);
          },
          expanded: (row) => logExpanded.has(`${s.id}/${row.id}`),
          onToggle: (row, on) =>
            on ? logExpanded.add(`${s.id}/${row.id}`) : logExpanded.delete(`${s.id}/${row.id}`),
        })
      );
    box.replaceChildren(...shown);
    // The log holds a session whenever the page is open: an empty box is one the filters emptied.
    if (!shown.length && logSessions.length) box.appendChild(el('p', 'dlog-none', 'Nothing matches'));
    logPinned = toBottom || atBottom;
    box.scrollTop = logPinned ? box.scrollHeight : top;
  }

  async function loadLog() {
    const sessions = (await api().dappsLogSessions()) || [];
    if (location.hash.replace(/^#/, '').split('/')[0] !== LOG_ROUTE) return;
    logSessions = sessions;
    ensureLogDropdowns();
    // The page opens at the bottom of its box, on the latest session.
    renderLog({ toBottom: !logOpened });
    logOpened = true;
  }

  function wire() {
    $('back-link').addEventListener('click', (e) => {
      e.preventDefault();
      location.hash = '';
    });
    $('launcher-search').addEventListener('input', renderLauncher);
    $('open-log').addEventListener('click', () => {
      location.hash = LOG_ROUTE;
    });
    $('open-files').addEventListener('click', () => api().openInNewTab('freedom://files'));
    $('d-open-log').addEventListener('click', (e) => {
      e.preventDefault();
      const name = details?.name ? `/${asSegment(details.name)}` : '';
      api().openInNewTab(`freedom://dapps/log${name}`);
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
    // The box follows the window's height; at its bottom it stays there.
    $('log-sessions').addEventListener('scroll', (e) => {
      logPinned = logAtBottom(e.currentTarget);
    });
    window.addEventListener('resize', () => {
      const box = $('log-sessions');
      if (logOpened && logPinned) box.scrollTop = box.scrollHeight;
    });
    // The search filters as it is typed: it has no button.
    $('log-search').addEventListener('input', () => {
      logFilter.search = $('log-search').value;
      logFilterChanged();
    });
    // §10.9: the store as JSON lines, to a file the user picks; not gated by the lock.
    $('log-export').addEventListener('click', () => api().dappsLogExport());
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
      logOpenSessions.clear();
      loadLog();
    });
    window.addEventListener('hashchange', route);
    if (api().onDappsChanged) api().onDappsChanged(() => route());
  }

  /**
   * §8.4: Remove dApp is asked in the dApps pane. This page asks its window
   * for the sheet, which names the dApp and lists what goes with it; the
   * removal happens in main when the user answers Remove there.
   */
  let removing = null;
  async function requestRemove() {
    const key = currentKey;
    if (!key || removing) return;
    removing = key;
    try {
      const r = await api().dappsRequestRemove(key);
      if (r?.removed && currentKey === key) location.hash = '';
    } finally {
      removing = null;
    }
  }

  if (!api()) {
    document.body.textContent = 'freedomAPI is unavailable on this page.';
    return;
  }
  wire();
  route();
})();
