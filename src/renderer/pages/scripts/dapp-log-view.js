// Draws the session log and a dapp's activity log (SPEC.md §6.12, §10.2,
// §10.4, §10.9). One drawing for the three places that show the log store:
// the dApps pane, a dapp's details page and freedom://dapps/log, so a visit's
// entries look the same wherever they are read. A classic script: the chrome
// and the internal pages both load it and read `window.DappLogView`. It draws
// what main sends (src/main/dapps/activity-log.js) and decides nothing.

(function () {
  'use strict';

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };

  const fmtBytes = (n) => {
    if (!Number.isFinite(n)) return '';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let v = n;
    let i = 0;
    while (v >= 1024 && i < units.length - 1) {
      v /= 1024;
      i++;
    }
    return `${i === 0 ? v : v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
  };
  const fmtClock = (t) =>
    t ? new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  const fmtDateTime = (t) => (t ? new Date(t).toLocaleString() : '');
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const list = (items) => (Array.isArray(items) ? items.join(', ') : '');
  const versions = (d) =>
    d && (d.fromVersion || d.toVersion) ? `v${d.fromVersion || '?'} → v${d.toVersion || '?'}` : '';

  // Colour is never the only sign of a type: each row names it with a word.
  const TYPE_WORD = { visit: 'Dapp', change: 'Change', agent: 'Agent', session: 'Session' };
  const typeOf = (row) =>
    row.kind === 'visit' ? 'visit' : row.kind.startsWith('agent') ? 'agent' : row.kind;

  const VIA = {
    grant: 'by its grant',
    'always-allow': 'always allow',
    prompt: 'you approved',
    custody: 'you approved (Agent tab)',
    wallet: 'wallet approval',
  };

  /** What a provider's table adds to an entry, in words (each provider document's Activity log section). */
  function detailText(e) {
    const d = e.detail;
    if (!d || typeof d !== 'object') return '';
    const parts = [];
    if (d.mark) parts.push(d.mark);
    if (d.overwritten === true) parts.push('overwritten');
    if (d.overwritten === false) parts.push('created');
    if (d.from) parts.push(`was ${d.from}`);
    if (d.source) parts.push(`from ${d.source.author}/${d.source.name}`);
    if (d.provider) parts.push(`${d.provider} ${d.ref || ''}`.trim());
    if (d.type !== undefined) {
      parts.push(d.type || 'any type');
      if (d.files) parts.push(plural(d.files, 'file'));
      if (d.authors) parts.push(plural(d.authors, 'author'));
    }
    if (Array.isArray(d.patterns)) parts.push(d.patterns.length ? d.patterns.join(', ') : 'no type named');
    if (d.contentType) parts.push(d.contentType);
    if (Number.isFinite(d.files) && d.type === undefined) parts.push(plural(d.files, 'file'));
    if (d.reference) parts.push(d.reference);
    if (d.id) parts.push(`issue ${d.id}`);
    if (d.state) parts.push(`now ${d.state}`);
    if (d.value !== undefined) parts.push(`value ${d.value}`);
    if (d.hash) parts.push(d.hash);
    return parts.join(' · ');
  }

  function outcomeText(e) {
    if (e.outcome === 'ok') return VIA[e.via] || '';
    if (e.outcome === 'refused')
      return e.via === 'custody' ? 'you refused (Agent tab)' : 'you refused';
    const why = [e.reason, e.code].filter((x) => x !== undefined && x !== null && x !== '').join(', ');
    return `${e.outcome === 'limited' ? 'stopped by a limit' : 'failed'}${why ? `: ${why}` : ''}`;
  }

  /** One dapp activity entry as a table row: when, provider, action, target, size, how it was answered. */
  function entryRow(e) {
    const tr = el('tr', 'dlog-entry');
    tr.dataset.outcome = e.outcome;
    tr.dataset.provider = e.provider;
    tr.dataset.test = 'dlog-entry';
    const when = e.until ? `${fmtClock(e.time)} to ${fmtClock(e.until)}` : fmtClock(e.time);
    tr.appendChild(el('td', 'dlog-entry-time', when));
    tr.lastChild.title = fmtDateTime(e.time);
    tr.appendChild(el('td', 'dlog-entry-provider', e.provider));
    const action = el('td', 'dlog-entry-action');
    action.appendChild(el('code', null, e.action));
    if (e.count > 1) action.appendChild(el('span', 'dlog-count', ` ×${e.count}`));
    tr.appendChild(action);
    const what = el('td', 'dlog-entry-target');
    if (e.target) what.appendChild(el('code', null, e.target));
    const extra = detailText(e);
    if (extra) what.appendChild(el('span', 'dlog-entry-detail', e.target ? ` · ${extra}` : extra));
    tr.appendChild(what);
    tr.appendChild(el('td', 'dlog-entry-size', Number.isFinite(e.size) ? fmtBytes(e.size) : ''));
    tr.appendChild(el('td', 'dlog-entry-how', outcomeText(e)));
    return tr;
  }

  /** What Freedom Agent did with a shared file, or the answer about safe reads on a tab it held. */
  function agentEntryRow(e) {
    const tr = el('tr', 'dlog-entry');
    tr.dataset.test = 'dlog-entry';
    tr.appendChild(el('td', 'dlog-entry-time', fmtClock(e.time)));
    if (e.event === 'safe-read') {
      tr.appendChild(el('td', 'dlog-entry-provider', 'safe'));
      const td = el(
        'td',
        'dlog-entry-target',
        e.outcome === 'allowed' ? 'You allowed safe reads on this tab' : 'You refused safe reads on this tab'
      );
      td.colSpan = 4;
      tr.appendChild(td);
      return tr;
    }
    tr.appendChild(el('td', 'dlog-entry-provider', 'files'));
    const action = el('td', 'dlog-entry-action', e.event);
    if (e.count > 1) action.appendChild(el('span', 'dlog-count', ` ×${e.count}`));
    tr.appendChild(action);
    const what = el('td', 'dlog-entry-target');
    if (e.detail && Array.isArray(e.detail.patterns)) {
      // A listing is one entry: the patterns asked for and the number of files returned.
      what.appendChild(el('code', null, e.detail.patterns.join(', ') || 'no type named'));
      what.appendChild(el('span', 'dlog-entry-detail', ` · ${plural(e.detail.files || 0, 'file')} returned`));
    } else if (e.name) {
      what.appendChild(el('code', null, `${e.author}/${e.name}`));
      if (e.fileType) what.appendChild(el('span', 'dlog-entry-detail', ` · ${e.fileType}`));
    } else what.appendChild(el('span', 'dlog-entry-detail', 'more files'));
    tr.appendChild(what);
    tr.appendChild(el('td', 'dlog-entry-size', Number.isFinite(e.size) ? fmtBytes(e.size) : ''));
    tr.appendChild(el('td', 'dlog-entry-how', ''));
    return tr;
  }

  /**
   * A visit's entries (or an Agent group's), as one table. `newestFirst`
   * follows the list they sit in: the details page reads newest first, the
   * session log oldest first.
   */
  function entriesTable(entries, { newestFirst = false, provider = '' } = {}) {
    let rows = entries.filter((e) => !provider || e.provider === provider);
    rows = rows.slice().sort((a, b) => (newestFirst ? b.time - a.time : a.time - b.time));
    if (!rows.length) return el('p', 'dlog-none', 'No actions');
    const table = el('table', 'dlog-entries');
    const tbody = el('tbody');
    for (const e of rows) tbody.appendChild(e.type === 'agent' ? agentEntryRow(e) : entryRow(e));
    table.appendChild(tbody);
    return table;
  }

  const SAFE_DELETED = {
    value: 'A safe value deleted',
    all: 'Safe emptied',
    'previous-build': 'Safe of a previous build deleted',
    'previous-identity': 'Safe left by a previous identity deleted',
  };
  const EXPORTED = {
    dapp: 'Dapp data exported',
    safe: 'Safe exported',
    'held-safe': 'Safe of a previous build exported',
    files: 'Files exported',
  };
  const NOTICE_RAISED = {
    update: 'Update notice raised',
    missing: 'Manifest found missing',
    invalid: 'Manifest found invalid',
    'key-change': 'Signing-key warning raised: the key changed',
  };

  /** A change entry in words: what the user or the host did (§6.12's table of events). */
  function changeText(row) {
    const d = row.detail || {};
    const many = row.count > 1 ? ` (×${row.count})` : '';
    switch (row.event) {
      case 'dapp-added':
        return `Added, with ${list(d.capabilities) || 'no capability'}${d.alwaysAllow?.length ? `; always allow for ${list(d.alwaysAllow)}` : ''}`;
      case 'dapp-removed':
        return `Removed${d.after === 'key-change' ? ' after the signing-key warning' : ''}; its shared files were ${d.shared === 'removed' ? 'removed too' : 'kept'}`;
      case 'dapp-readded':
        return 'Re-added after the signing-key warning; the previous build’s data was set aside';
      case 'capability-granted':
        return `Granted ${list(d.capabilities)}`;
      case 'capability-revoked':
        return `Revoked ${list(d.capabilities)}`;
      case 'capability-relinquished':
        return `Gave up ${list(d.capabilities)}`;
      case 'capability-paused':
        return `Paused ${d.id}`;
      case 'capability-resumed':
        return `Resumed ${d.id}`;
      case 'always-allow':
        return `Always allow turned ${d.on ? 'on' : 'off'} for ${d.id}`;
      case 'sheet-declined':
        return `Request declined: ${list(d.capabilities)}`;
      case 'dapp-paused':
        return 'Paused';
      case 'dapp-resumed':
        return 'Resumed';
      case 'notice-raised':
        return `${NOTICE_RAISED[d.kind] || 'Notice raised'}${d.kind === 'update' && versions(d) ? `: ${versions(d)}` : ''}${d.rotated ? ' (signing key rotated)' : ''}`;
      case 'update-approved':
        return `Update approved${versions(d) ? `: ${versions(d)}` : ''}${d.added?.length ? `; granted ${list(d.added)}` : ''}${d.removed?.length ? `; no longer has ${list(d.removed)}` : ''}`;
      case 'notice-declined':
        return d.kind === 'update' ? `Update declined${versions(d) ? `: ${versions(d)}` : ''}` : 'Notice closed without an answer';
      case 'notice-acknowledged':
        return `Acknowledged: the manifest is ${d.kind === 'invalid' ? 'invalid' : 'missing'}`;
      case 'rotation-accepted':
        return 'Signing-key rotation accepted';
      case 'allowance-changed':
        return `Storage allowance ${fmtBytes(d.from)} → ${fmtBytes(d.to)}${d.prompt ? ', from the storage prompt' : ''}`;
      case 'pool-cap-changed':
        return `Total dapp storage ${fmtBytes(d.from)} → ${fmtBytes(d.to)}`;
      case 'safe-deleted':
        return SAFE_DELETED[d.what] || 'Safe data deleted';
      case 'data-exported':
        return EXPORTED[d.what] || 'Data exported';
      case 'files-deleted':
        return d.what === 'previous-identity'
          ? 'Files left by a previous identity deleted'
          : `Files deleted in freedom://files${many}`;
      case 'files-added':
        return `Files added in freedom://files${many}`;
      case 'file-remarked':
        return row.count > 1
          ? `Files re-marked in freedom://files${many}`
          : `${d.name || 'A file'} marked ${d.mark} in freedom://files`;
      case 'provider-control':
        return `${d.provider}: ${d.action} ${d.target || ''}`.trim();
      case 'wallet-disconnected':
        return 'Wallet disconnected';
      case 'developer-setting':
        return `Development realm turned ${d.on ? 'on' : 'off'}`;
      case 'dev-wiped':
        return 'Development data wiped';
      case 'activity-cleared':
        return 'Activity list cleared on its details page';
      case 'log-cleared':
        return 'Log cleared';
      default:
        return row.event;
    }
  }

  const BY = { user: 'you', host: 'Freedom', dapp: 'the dapp' };

  function agentText(row) {
    if (row.kind === 'agent-conversation')
      return `Shared files in a conversation · ${plural(row.actions, 'file action')}`;
    if (row.kind === 'agent-custody')
      return `Held ${row.dapp?.name || 'a dapp'}’s tab · ${plural(row.entries.length, 'prompt')} answered`;
    if (row.event === 'switch')
      return `Shared ${row.detail?.switch === 'add' ? 'add' : 'read'} turned ${row.detail?.on ? 'on' : 'off'}`;
    return row.event;
  }

  function paintIcon(node, icon, name) {
    node.replaceChildren();
    if (icon) {
      const img = document.createElement('img');
      img.src = icon;
      img.alt = '';
      node.appendChild(img);
    } else node.textContent = (name || '?').trim().slice(0, 1).toUpperCase() || '?';
  }

  function visitSummary(row) {
    const span =
      row.end === null
        ? `since ${fmtClock(row.time)}, open`
        : row.end === row.time
          ? fmtClock(row.time)
          : `${fmtClock(row.time)} to ${fmtClock(row.end)}`;
    const visits = row.folded ? `${plural(row.visits, 'more visit')} · ` : '';
    return `${visits}${span} · ${plural(row.actions, 'action')}`;
  }

  /** One row of the session log (§10.2): its time, its type by word and colour, and what happened. */
  function rowElement(row, opts = {}) {
    const type = typeOf(row);
    const li = el('li', 'dlog-row');
    li.dataset.type = type;
    li.dataset.kind = row.kind;
    li.dataset.test = 'dlog-row';
    if (row.dapp?.key) li.dataset.dapp = row.dapp.key;
    const expandable = row.kind === 'visit' || row.kind === 'agent-conversation' || row.kind === 'agent-custody';
    const head = el(expandable ? 'button' : 'div', 'dlog-row-head');
    head.appendChild(el('span', 'dlog-time', fmtClock(row.time)));
    head.firstChild.title = fmtDateTime(row.time);
    head.appendChild(el('span', 'dlog-type', TYPE_WORD[type] || type));
    const what = el('span', 'dlog-what');
    if (row.dapp && type !== 'agent') {
      const icon = el('span', 'dlog-icon');
      paintIcon(icon, row.dapp.icon, row.dapp.name);
      what.appendChild(icon);
      const name = el('span', 'dlog-dapp', row.dapp.name || row.dapp.key);
      name.title = row.dapp.added === false ? `${row.dapp.key} (removed)` : row.dapp.key;
      what.appendChild(name);
      if (row.dapp.realm === 'dev') what.appendChild(el('span', 'dlog-tag', 'dev'));
      if (row.dapp.added === false) what.appendChild(el('span', 'dlog-tag', 'removed'));
    }
    let text = '';
    if (row.kind === 'visit') text = visitSummary(row);
    else if (type === 'change') text = `${changeText(row)} · by ${BY[row.by] || row.by}`;
    else if (type === 'agent') text = agentText(row);
    else if (type === 'session') text = row.event === 'locked' ? 'Identity locked' : 'Identity unlocked';
    what.appendChild(el('span', 'dlog-text', text));
    head.appendChild(what);
    li.appendChild(head);
    if (!expandable) return li;
    head.type = 'button';
    head.setAttribute('aria-expanded', 'false');
    const detail = el('div', 'dlog-detail');
    detail.hidden = true;
    head.addEventListener('click', () => {
      const on = head.getAttribute('aria-expanded') !== 'true';
      head.setAttribute('aria-expanded', String(on));
      detail.hidden = !on;
      if (on && !detail.childElementCount)
        detail.appendChild(entriesTable(row.entries, { provider: opts.provider || '' }));
      if (opts.onToggle) opts.onToggle(row, on);
    });
    if (opts.expanded?.(row)) head.click();
    li.appendChild(detail);
    return li;
  }

  /** True when the row passes the log page's filters: by dapp, by type, by provider (§10.9). */
  function rowMatches(row, filter) {
    const { dapp = '', type = '', provider = '' } = filter || {};
    if (type && typeOf(row) !== type) return false;
    if (dapp && row.dapp?.key !== dapp) return false;
    if (provider) return Array.isArray(row.entries) && row.entries.some((e) => e.provider === provider);
    return true;
  }

  /**
   * One session: its "New session" line with the date and time of its first
   * unlock, then its rows, oldest first.
   */
  function sessionElement(view, opts = {}) {
    const box = el('section', 'dlog-session');
    box.dataset.test = 'dlog-session';
    box.dataset.session = view.id;
    const head = el('div', 'dlog-new');
    head.dataset.test = 'dlog-new-session';
    head.appendChild(el('span', 'dlog-new-word', 'New session'));
    head.appendChild(el('span', 'dlog-new-time', fmtDateTime(view.start)));
    box.appendChild(head);
    const rows = view.rows.filter((r) => rowMatches(r, opts.filter));
    const ol = el('ol', 'dlog-rows');
    for (const r of rows) ol.appendChild(rowElement(r, { ...opts, provider: opts.filter?.provider || '' }));
    if (!rows.length) {
      const none = el('li', 'dlog-none', opts.filter ? 'Nothing matches' : 'Nothing has happened yet');
      ol.appendChild(none);
    }
    box.appendChild(ol);
    return box;
  }

  const api = { sessionElement, rowElement, rowMatches, entriesTable, changeText, fmtBytes, fmtClock, fmtDateTime };
  if (typeof window !== 'undefined') window.DappLogView = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
