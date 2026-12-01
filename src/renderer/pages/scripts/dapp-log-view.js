// Draws the session log and a dapp's activity log (SPEC.md §6.12, §10.2,
// §10.4, §10.9). One drawing for the three places that show the log store:
// the dApps pane, a dapp's details page and freedom://dapps/log, so a visit's
// entries look the same wherever they are read. A classic script: the chrome
// and the internal pages both load it and read `window.DappLogView`. It draws
// what main sends (src/main/dapps/activity-log.js) and decides nothing.
//
// The log reads as a terminal: one monospace line per row, its time, its
// type in a word (and in the type's colour), then what happened. A visit or
// an Agent group opens to its entries, one line each.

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
    t
      ? new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
      : '';
  const fmtDateTime = (t) => (t ? new Date(t).toLocaleString() : '');
  /** The "new session" line's date: 26 Nov 2026 13:58. */
  const fmtSessionStart = (t) => {
    if (!t) return '';
    const d = new Date(t);
    const date = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    return `${date} ${fmtClock(t)}`;
  };
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const list = (items) => (Array.isArray(items) ? items.join(', ') : '');
  const versions = (d) =>
    d && (d.fromVersion || d.toVersion) ? `v${d.fromVersion || '?'} → v${d.toVersion || '?'}` : '';

  // Colour is never the only sign of a type: each row names it with a word.
  const TYPE_WORD = { visit: 'dapp', change: 'change', agent: 'agent', session: 'session' };
  const typeOf = (row) =>
    row.kind === 'visit' ? 'visit' : row.kind.startsWith('agent') ? 'agent' : row.kind;

  // A call that ran under the dapp's grant says nothing more: it is the usual case.
  const VIA = {
    grant: '',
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

  /** How an entry ended when it did not simply run: refused, failed, or stopped by a limit. */
  function badOutcome(e) {
    if (e.outcome === 'ok' || !e.outcome) return '';
    if (e.outcome === 'refused') return e.via === 'custody' ? 'refused (Agent tab)' : 'refused';
    const why = [e.reason, e.code].filter((x) => x !== undefined && x !== null && x !== '').join(', ');
    return `${e.outcome === 'limited' ? 'stopped by a limit' : 'failed'}${why ? `: ${why}` : ''}`;
  }

  /** An entry's line: the action and its count, the rest dimmed, a bad outcome in red. */
  function entryLine(action, count, dim, bad) {
    const line = el('div', 'dlog-entry');
    line.dataset.test = 'dlog-entry';
    line.appendChild(el('span', 'dlog-entry-action', action));
    if (count > 1) line.appendChild(el('span', 'dlog-count', ` ×${count}`));
    const rest = dim.filter(Boolean).join(' · ');
    if (rest || bad) {
      line.appendChild(document.createTextNode(' '));
      line.appendChild(el('span', 'dlog-dim', bad && rest ? `${rest} ·` : rest));
    }
    if (bad) {
      line.appendChild(document.createTextNode(' '));
      line.appendChild(el('span', 'dlog-bad', bad));
    }
    return line;
  }

  /** One dapp activity entry: the action, its target, what the provider adds, the size, how it was answered. */
  function entryRow(e) {
    const line = entryLine(
      e.action,
      e.count,
      [
        e.target,
        detailText(e),
        Number.isFinite(e.size) ? fmtBytes(e.size) : '',
        e.outcome === 'ok' ? VIA[e.via] || '' : '',
      ],
      badOutcome(e)
    );
    line.dataset.outcome = e.outcome;
    line.dataset.provider = e.provider;
    const when = e.until ? `${fmtDateTime(e.time)} to ${fmtClock(e.until)}` : fmtDateTime(e.time);
    line.title = `${e.provider} · ${when}`;
    return line;
  }

  /** The answer about safe reads on a tab the Agent held: the user's, or the dapp's Agent control being off. */
  const safeReadText = (e) =>
    e.outcome === 'allowed'
      ? 'you allowed safe reads on this tab'
      : e.detail?.setting
        ? 'safe reads refused on this tab: Freedom Agent control is off for this dApp'
        : 'you refused safe reads on this tab';

  /** What Freedom Agent did with a shared file, or the answer about safe reads on a tab it held. */
  function agentEntryRow(e) {
    let line;
    if (e.event === 'safe-read') {
      line = entryLine('safe', 1, [], '');
      line.appendChild(document.createTextNode(` ${safeReadText(e)}`));
    } else if (e.detail && Array.isArray(e.detail.patterns)) {
      // A listing is one entry: the patterns asked for and the number of files returned.
      line = entryLine(
        e.event,
        e.count,
        [e.detail.patterns.join(', ') || 'no type named', `${plural(e.detail.files || 0, 'file')} returned`],
        ''
      );
    } else if (e.name) {
      line = entryLine(
        e.event,
        e.count,
        [`${e.author}/${e.name}`, e.fileType, Number.isFinite(e.size) ? fmtBytes(e.size) : ''],
        ''
      );
    } else line = entryLine(e.event, e.count, ['more files'], '');
    line.title = fmtDateTime(e.time);
    return line;
  }

  /**
   * A visit's entries (or an Agent group's), one line each. `newestFirst`
   * follows the list they sit in: the details page reads newest first, the
   * session log oldest first.
   */
  function entriesTable(entries, { newestFirst = false, provider = '' } = {}) {
    let rows = entries.filter((e) => !provider || e.provider === provider);
    rows = rows.slice().sort((a, b) => (newestFirst ? b.time - a.time : a.time - b.time));
    if (!rows.length) return el('p', 'dlog-none', 'no actions');
    const box = el('div', 'dlog-entries');
    for (const e of rows) box.appendChild(e.type === 'agent' ? agentEntryRow(e) : entryRow(e));
    return box;
  }

  const SAFE_DELETED = {
    value: 'a safe value deleted',
    all: 'safe emptied',
    'previous-build': 'safe of a previous build deleted',
    'previous-identity': 'safe left by a previous identity deleted',
  };
  const EXPORTED = {
    dapp: 'dApp data exported',
    safe: 'safe exported',
    'held-safe': 'safe of a previous build exported',
    files: 'files exported',
    log: 'session log exported',
  };
  const NOTICE_RAISED = {
    update: 'update waiting',
    missing: 'manifest found missing',
    invalid: 'manifest found invalid',
    'key-change': 'signing key changed',
  };

  /** A copied file's mark and size, in brackets: " (private, 4.6 KB)". */
  function fileFacts(d) {
    const facts = [d.mark, Number.isFinite(d.size) ? fmtBytes(d.size) : ''].filter(Boolean);
    return facts.length ? ` (${facts.join(', ')})` : '';
  }

  /** A change entry in words: what the user or the host did (§6.12's table of events). */
  function changeText(row) {
    const d = row.detail || {};
    const many = row.count > 1 ? ` (×${row.count})` : '';
    switch (row.event) {
      case 'dapp-added':
        return `added, with ${list(d.capabilities) || 'no capability'}${d.alwaysAllow?.length ? `; auto-approve for ${list(d.alwaysAllow)}` : ''}`;
      case 'dapp-removed':
        return `removed${d.after === 'key-change' ? ' after the signing-key warning' : ''}; its shared files were ${d.shared === 'removed' ? 'removed too' : 'kept'}`;
      case 'dapp-readded':
        return 're-added after the signing-key warning; the previous build’s data was set aside';
      case 'capability-granted':
        return `granted ${list(d.capabilities)}`;
      case 'capability-revoked':
        return `revoked ${list(d.capabilities)}`;
      case 'capability-relinquished':
        return `gave up ${list(d.capabilities)}`;
      case 'capability-paused':
        return `paused ${d.id}`;
      case 'capability-resumed':
        return `resumed ${d.id}`;
      case 'always-allow':
        return `auto-approve turned ${d.on ? 'on' : 'off'} for ${d.id}`;
      case 'sheet-declined':
        return `request declined: ${list(d.capabilities)}`;
      case 'dapp-paused':
        return 'paused';
      case 'dapp-resumed':
        return 'resumed';
      case 'notice-raised':
        return `${NOTICE_RAISED[d.kind] || 'notice raised'}${d.kind === 'update' && versions(d) ? `: ${versions(d)}` : ''}${d.rotated ? ' (signing key rotated)' : ''}`;
      case 'update-approved':
        return `update${versions(d) ? ` ${versions(d)}` : ' approved'}${d.added?.length ? `; granted ${list(d.added)}` : ''}${d.removed?.length ? `; no longer has ${list(d.removed)}` : ''}`;
      case 'notice-declined':
        return d.kind === 'update' ? `update declined${versions(d) ? `: ${versions(d)}` : ''}` : 'notice closed without an answer';
      case 'notice-acknowledged':
        return `acknowledged: the manifest is ${d.kind === 'invalid' ? 'invalid' : 'missing'}`;
      case 'rotation-accepted':
        return 'signing-key rotation accepted';
      case 'allowance-changed':
        return `storage allowance ${fmtBytes(d.from)} → ${fmtBytes(d.to)}${d.prompt ? ', from the storage prompt' : ''}`;
      case 'pool-cap-changed':
        return `total dApp storage ${fmtBytes(d.from)} → ${fmtBytes(d.to)}`;
      case 'safe-deleted':
        return SAFE_DELETED[d.what] || 'safe data deleted';
      case 'safe-copied':
        return `a safe value copied to the clipboard${Number.isFinite(d.size) ? ` (${fmtBytes(d.size)})` : ''}`;
      case 'data-exported':
        return EXPORTED[d.what] || 'data exported';
      case 'files-deleted':
        return d.what === 'previous-identity'
          ? 'files left by a previous identity deleted'
          : `files deleted in freedom://files${many}`;
      case 'files-added':
        return `files added in freedom://files${many}`;
      case 'file-remarked':
        return row.count > 1
          ? `files re-marked in freedom://files${many}`
          : `${d.name || 'a file'} marked ${d.mark} in freedom://files`;
      case 'file-published':
        return `${d.name || 'a file'} published to ${d.provider === 'swarm' || !d.provider ? 'Swarm' : d.provider} from freedom://files`;
      case 'file-copied':
        return `${d.name || 'a file'} copied to the clipboard in freedom://files${fileFacts(d)}`;
      case 'provider-control':
        return `${d.provider}: ${d.action} ${d.target || ''}`.trim();
      case 'wallet-disconnected':
        return 'wallet disconnected';
      case 'developer-setting':
        return `development realm turned ${d.on ? 'on' : 'off'}`;
      case 'dev-wiped':
        return 'development data wiped';
      case 'agent-control':
        return `Freedom Agent control turned ${d.on ? 'on' : 'off'}`;
      case 'activity-cleared':
        return 'activity list cleared on its details page';
      case 'log-cleared':
        return 'log cleared';
      default:
        return row.event;
    }
  }

  const BY = { user: 'you', host: 'Freedom', dapp: 'the dApp' };

  /** An Agent row: the marked part (in the Agent's blue) and the plain rest. */
  function agentParts(row) {
    if (row.kind === 'agent-conversation')
      return { mark: 'conversation', text: plural(row.actions, 'file action') };
    if (row.kind === 'agent-custody')
      return {
        mark: `held ${row.dapp?.name || 'a dApp'}’s tab`,
        text: `${plural(row.entries.length, 'prompt')} answered`,
      };
    if (row.event === 'switch')
      return {
        mark: '',
        text: `shared ${row.detail?.switch === 'add' ? 'add' : 'read'} ${row.detail?.on ? 'on' : 'off'}`,
        by: 'you',
      };
    return { mark: '', text: row.event };
  }

  /** The day of a visit as a details page names it: today, yesterday, or "26 Nov". */
  function dayWord(t) {
    const d = new Date(t);
    const midnight = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const days = Math.round((midnight(new Date()) - midnight(d)) / 86400000);
    if (days === 0) return 'today';
    if (days === 1) return 'yesterday';
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  }

  /**
   * A visit in words: its calls, and how long it ran ("to now" while it is
   * open). `withDay` names the day and the start too ("today, 14:02 to now"),
   * for a list that is not under a session's own date line.
   */
  function visitParts(row, { withDay = false } = {}) {
    const span =
      row.end === null ? 'to now' : row.end === row.time ? '' : `to ${fmtClock(row.end)}`;
    const visits = row.folded ? `${plural(row.visits, 'more visit')} · ` : '';
    const when = withDay ? `${dayWord(row.time)}, ${fmtClock(row.time)}${span ? ` ${span}` : ''}` : span;
    return { text: `${visits}${plural(row.actions, 'call')}`, dim: when };
  }

  const MARK_CLOSED = '▸';
  const MARK_OPEN = '▾';

  /** One row of the session log (§10.2): its time, its type by word and colour, and what happened. */
  function rowElement(row, opts = {}) {
    const type = typeOf(row);
    const li = el('li', 'dlog-row');
    li.dataset.type = type;
    li.dataset.kind = row.kind;
    li.dataset.test = 'dlog-row';
    if (row.dapp?.key) li.dataset.dapp = row.dapp.key;
    if (row.kind === 'visit') li.dataset.visit = row.id;
    const expandable = row.kind === 'visit' || row.kind === 'agent-conversation' || row.kind === 'agent-custody';
    const head = el(expandable ? 'button' : 'div', 'dlog-row-head');
    head.appendChild(el('span', 'dlog-time', fmtClock(row.time)));
    head.firstChild.title = fmtDateTime(row.time);
    head.appendChild(el('span', 'dlog-type', TYPE_WORD[type] || type));
    const what = el('span', 'dlog-what');
    const marker = expandable ? el('span', 'dlog-marker', MARK_CLOSED) : null;
    let text = '';
    let dim = '';
    let markText = '';
    if (type === 'agent') {
      const parts = agentParts(row);
      markText = parts.mark;
      text = parts.text;
      dim = parts.by ? `· ${parts.by}` : '';
    } else if (row.kind === 'visit') ({ text, dim } = visitParts(row, opts));
    else if (type === 'change') {
      text = changeText(row);
      dim = `· ${BY[row.by] || row.by}`;
    } else if (type === 'session') text = row.event === 'locked' ? 'identity locked' : 'identity unlocked';
    // A dApp's own activity log names no dApp: each of its rows is marked "visit".
    const named = Boolean(row.dapp) && type !== 'agent' && !(opts.visitWord && row.kind === 'visit');
    if (named) markText = row.dapp.name || row.dapp.key;
    else if (row.kind === 'visit') markText = opts.visitWord || '';
    if (marker || markText) {
      // The marked part takes the type's colour: the dapp's name, or what the Agent held.
      const mark = el('span', 'dlog-dapp');
      if (marker) mark.append(marker, document.createTextNode(' '));
      mark.appendChild(document.createTextNode(markText));
      if (named) mark.title = row.dapp.added === false ? `${row.dapp.key} (removed)` : row.dapp.key;
      what.appendChild(mark);
      if (named) {
        // §10.8: a `dev:` dapp carries the DEV tag wherever it is shown.
        if (row.dapp.realm === 'dev') what.appendChild(el('span', 'dapps-dev-tag dlog-tag', 'DEV'));
        if (row.dapp.added === false) what.appendChild(el('span', 'dlog-dim dlog-tag', 'removed'));
      }
      what.appendChild(document.createTextNode(' '));
    }
    what.appendChild(el('span', 'dlog-text', text));
    if (dim) {
      what.appendChild(document.createTextNode(' '));
      what.appendChild(el('span', 'dlog-dim', dim));
    }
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
      marker.textContent = on ? MARK_OPEN : MARK_CLOSED;
      detail.hidden = !on;
      if (on && !detail.childElementCount)
        detail.appendChild(
          entriesTable(row.entries, {
            provider: opts.provider || '',
            newestFirst: Boolean(opts.newestFirst),
          })
        );
      if (opts.onToggle) opts.onToggle(row, on);
    });
    if (opts.expanded?.(row)) head.click();
    li.appendChild(detail);
    return li;
  }

  /** An entry of a visit or of an Agent group as the search reads it. */
  function entrySearchText(e) {
    if (e.type === 'agent')
      return [
        e.event,
        e.event === 'safe-read' ? safeReadText(e) : '',
        e.author,
        e.name,
        e.fileType,
        list(e.detail?.patterns),
      ]
        .filter(Boolean)
        .join(' ');
    return [e.action, e.target, detailText(e), e.outcome === 'ok' ? VIA[e.via] : '', badOutcome(e)]
      .filter(Boolean)
      .join(' ');
  }

  /**
   * Everything a row says, for the log page's search (§10.9): its type word,
   * its dApp's name and key, the row's own text and its entries' lines.
   */
  function rowSearchText(row) {
    const type = typeOf(row);
    const parts = [TYPE_WORD[type] || type];
    if (row.dapp) parts.push(row.dapp.name, row.dapp.key);
    if (type === 'agent') {
      const a = agentParts(row);
      parts.push(a.mark, a.text, a.by);
    } else if (row.kind === 'visit') {
      const v = visitParts(row);
      parts.push(v.text, v.dim);
    } else if (type === 'change') parts.push(changeText(row), BY[row.by] || row.by);
    else if (type === 'session') parts.push(row.event === 'locked' ? 'identity locked' : 'identity unlocked');
    for (const e of row.entries || []) parts.push(entrySearchText(e));
    return parts.filter(Boolean).join(' ').toLowerCase();
  }

  /**
   * True when the row passes the log page's filters (§10.9): by type, by
   * provider, and a search over the dApp's name and key and the row's text,
   * every word of it. (`dapp` narrows to one key, for callers that have one.)
   */
  function rowMatches(row, filter) {
    const { dapp = '', type = '', provider = '', search = '' } = filter || {};
    if (type && typeOf(row) !== type) return false;
    if (dapp && row.dapp?.key !== dapp) return false;
    if (provider && !(Array.isArray(row.entries) && row.entries.some((e) => e.provider === provider)))
      return false;
    const words = String(search || '')
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    if (!words.length) return true;
    const text = rowSearchText(row);
    return words.every((w) => text.includes(w));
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
    head.appendChild(el('span', 'dlog-new-rule', '──'));
    head.appendChild(el('b', 'dlog-new-word', 'new session'));
    head.appendChild(el('span', 'dlog-new-time', fmtSessionStart(view.start)));
    head.lastChild.title = fmtDateTime(view.start);
    box.appendChild(head);
    const rows = view.rows.filter((r) => rowMatches(r, opts.filter));
    const ol = el('ol', 'dlog-rows');
    for (const r of rows) ol.appendChild(rowElement(r, { ...opts, provider: opts.filter?.provider || '' }));
    if (!rows.length) {
      const none = el('li', 'dlog-none', opts.filter ? 'nothing matches' : 'nothing has happened yet');
      ol.appendChild(none);
    }
    box.appendChild(ol);
    return box;
  }

  const api = {
    sessionElement,
    rowElement,
    rowMatches,
    rowSearchText,
    entriesTable,
    changeText,
    fmtBytes,
    fmtClock,
    fmtDateTime,
  };
  if (typeof window !== 'undefined') window.DappLogView = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
