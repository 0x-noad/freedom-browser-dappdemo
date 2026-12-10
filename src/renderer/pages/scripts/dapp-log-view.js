// Draws the session log and a dapp's activity log (SPEC.md §6.12, §10.2,
// §10.4, §10.9). One drawing for the three places that show the log store:
// the dApps pane, a dapp's details page and freedom://dapps/log, so a visit's
// entries look the same wherever they are read. A classic script: the chrome
// and the internal pages both load it and read `window.DappLogView`. It draws
// what main sends (src/main/dapps/activity-log.js) and decides nothing.
//
// The log reads as a terminal: one monospace line per row, in two columns.
// The first is the time and who acted, both muted: User, Agent (Freedom
// Agent) or Browser (the browser on its own). The second is a coloured
// label, a colon and the action: "14:40  User  Settings: Paused Swarm
// Radio". The label says what kind of thing it is: Session, Settings,
// Files, Safe, or the dApp's name on a dApp's own row (its visit, a
// capability it gave up), whose actor is whoever was using the dApp: the
// user, or the Agent on a tab it held. A visit or an Agent group opens to
// its entries, one line each.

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
  /** A storage figure the user set: a whole one reads "8 GB", not "8.0 GB". */
  const fmtFigure = (n) => fmtBytes(n).replace(/\.0(?= )/, '');
  // One form of date and time on every surface and in every tooltip (SPEC
  // §10; surfaces/strings.json `format.time`): "2 Nov 2026 09:30", the day,
  // the month's first three letters, the year and the 24-hour clock, written
  // out here so it never follows the system's language or region. The
  // pages' kit has the same (dapps-page-kit.js `fmtTime`).
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const two = (n) => String(n).padStart(2, '0');
  const clockOf = (d) => `${two(d.getHours())}:${two(d.getMinutes())}`;
  const dayMonthOf = (d) => `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  const fmtClock = (t) => (t ? clockOf(new Date(t)) : '');
  /** The day and month alone: "2 Nov". */
  const fmtDayMonth = (t) => (t ? dayMonthOf(new Date(t)) : '');
  const fmtDate = (t) => {
    const d = new Date(t);
    return `${dayMonthOf(d)} ${d.getFullYear()}`;
  };
  const fmtDateTime = (t) => (t ? `${fmtDate(t)} ${fmtClock(t)}` : '');
  const sameDay = (a, b) => fmtDate(a) === fmtDate(b);
  /**
   * A line's time: the clock alone where its day is plain from its place,
   * the day and month before it ("5 Nov, 00:12") on a line of another day
   * than the one its session started on.
   */
  const fmtLineTime = (t, sessionStart) =>
    t && sessionStart && !sameDay(t, sessionStart) ? `${fmtDayMonth(t)}, ${fmtClock(t)}` : fmtClock(t);
  /** The "new session" line's date: 26 Nov 2026 13:58. */
  const fmtSessionStart = (t) => (t ? `${fmtDate(t)} ${fmtClock(t)}` : '');
  /** An earlier session's span: "27 Nov 2026 09:12 – 11:40", the end's date too when it differs. */
  const fmtSessionSpan = (start, end) => {
    if (!start) return '';
    if (!end) return fmtSessionStart(start);
    return `${fmtSessionStart(start)} – ${sameDay(start, end) ? fmtClock(end) : fmtSessionStart(end)}`;
  };
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const list = (items) => (Array.isArray(items) ? items.join(', ') : '');
  const versions = (d) =>
    d && (d.fromVersion || d.toVersion) ? `v${d.fromVersion || '?'} → v${d.toVersion || '?'}` : '';

  // What the user does to stored data from the browser's own pages; every
  // other change entry is a change to a setting, a permission or a dApp's standing.
  const FILES_EVENTS = new Set([
    'files-added',
    'files-deleted',
    'file-remarked',
    'file-published',
    'file-copied',
    'file-copied-to-shared',
    'node-entry-deleted',
    'data-exported',
    'dev-wiped',
  ]);

  // The changes that are a dApp's own lines (surfaces/log.md §3.4.2): its
  // name is their label, so their words do not repeat it. Every other change
  // to a dApp is Settings and names it in its words.
  const OWN_EVENTS = new Set(['dapp-added', 'dapp-readded', 'dapp-removed']);

  /** True for what is done to a dApp's Safe from the browser's pages: a value copied or deleted, a Safe emptied or exported. */
  function isSafeEvent(row) {
    if (row.event === 'safe-copied' || row.event === 'safe-deleted') return true;
    return row.event === 'data-exported' && ['safe', 'held-safe'].includes(row.detail?.what);
  }

  /**
   * The kind of a row's label, which the Type filter reads: `session`,
   * `settings`, `files`, `safe`, or `dapp` for a row labelled with a dApp's
   * name (its visits, its being added, re-added or removed, a capability it
   * gave up, a tab of its the Agent held).
   * Freedom Agent has no label of its own: what it did with shared files is
   * a `files` row, and its two switches, stored with its entries, are the
   * user's settings.
   */
  function typeOf(row) {
    if (row.kind === 'visit' || row.kind === 'agent-custody') return 'dapp';
    if (row.kind === 'session') return 'session';
    if (row.kind === 'agent') return row.event === 'switch' ? 'settings' : 'files';
    if (row.kind === 'agent-conversation') return 'files';
    if (row.kind === 'change') {
      if (row.event === 'capability-relinquished' || row.by === 'dapp' || OWN_EVENTS.has(row.event)) return 'dapp';
      if (isSafeEvent(row)) return 'safe';
      return FILES_EVENTS.has(row.event) ? 'files' : 'settings';
    }
    return row.kind;
  }

  /**
   * Who acted: `user`, `agent` or `browser`. An entry says so in `by`
   * (`user`, `host`); one that does not is given the most likely actor of its
   * event: a notice raised or a lock is the browser's, everything else the
   * user's. A dApp is never the actor. Its own row has the one who was using
   * it: main says so of a visit (`by`: `agent` when the visit ran on a tab
   * Freedom Agent held) and of the visit a capability was given up in
   * (`visitBy`); a row that says neither is the user's.
   */
  function actorOf(row) {
    if (row.kind === 'visit') return row.by === 'agent' ? 'agent' : 'user';
    if (row.kind === 'agent-conversation' || row.kind === 'agent-custody') return 'agent';
    if (row.kind === 'agent') return row.event === 'switch' ? 'user' : 'agent';
    if (row.by === 'dapp' || (!row.by && row.event === 'capability-relinquished'))
      return row.visitBy === 'agent' ? 'agent' : 'user';
    if (row.by === 'user') return 'user';
    if (row.by === 'host') return 'browser';
    if (row.kind === 'session') return row.event === 'locked' ? 'browser' : 'user';
    if (row.event === 'notice-raised') return 'browser';
    return 'user';
  }

  // A call that ran under the dapp's grant says nothing more: it is the usual case.
  const VIA = {
    grant: '',
    'always-allow': 'auto-approved',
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
  function entriesTable(entries, { newestFirst = false } = {}) {
    const rows = entries.slice().sort((a, b) => (newestFirst ? b.time - a.time : a.time - b.time));
    if (!rows.length) return el('p', 'dlog-none', 'no actions');
    const box = el('div', 'dlog-entries');
    for (const e of rows) box.appendChild(e.type === 'agent' ? agentEntryRow(e) : entryRow(e));
    return box;
  }

  // In a line's words, the place of the row's dApp: its name, "(DEV)" after a
  // `dev:` dApp's and "(removed)" after one that is no longer added.
  const DAPP = Object.freeze({ dapp: true });
  // The dApp's name in the possessive ("Field Notes'", "Prompt lab's"), and
  // the place of its "(DEV)" and "(removed)" after the noun it owns:
  // "Prompt lab's safe (DEV)".
  const DAPP_S = Object.freeze({ dapp: true, possessive: true });
  const MARKS = Object.freeze({ marks: true });
  /**
   * The author's own words in a line (§11 N12): kept as they were written,
   * line breaks and all, set in quotation marks and never read as markup or
   * as a link.
   */
  const authorWords = (text) => Object.freeze({ author: String(text) });
  const isAuthorWords = (p) => Boolean(p) && typeof p === 'object' && typeof p.author === 'string';
  /**
   * A file's name in a line (surfaces/log.md §3.4.3): longer than 32
   * characters, its first 31 and "…" (`log.file.cut`), the whole name its
   * tooltip. Characters are counted as the details page cuts an address.
   */
  const FILE_CUT = 32;
  const fileWords = (name) => Object.freeze({ file: String(name) });
  const isFileWords = (p) => Boolean(p) && typeof p === 'object' && typeof p.file === 'string';
  const cutFile = (name) => (name.length > FILE_CUT ? `${name.slice(0, FILE_CUT - 1)}…` : name);
  /** §6.12: the release note an approved update's notice showed, after the line's own words. */
  const releaseNoteParts = (note) =>
    note?.text ? ['. From the author: ', authorWords(note.text), note.url ? ` (${note.url})` : ''] : [];
  /** `'s` after a name that does not end in s, a bare `'` after one that does. */
  const possessive = (name) => `${name}${/s$/i.test(name) ? "'" : "'s"}`;
  /** A dApp's Safe as a line names it: "Field Notes' safe"; `kind` says which ("previous-build"). */
  const safeOf = (kind = '') => [DAPP_S, ` ${kind ? `${kind} ` : ''}safe`, MARKS];

  const PROVIDER_NAME = { safe: 'Safe', files: 'Files', swarm: 'Swarm', radicle: 'Radicle' };
  const providerName = (id) => PROVIDER_NAME[id] || id || 'a provider';
  const CONTROL_DONE = { unseed: 'Unseeded', delete: 'Deleted' };

  /** A copied file's mark and size, in brackets: " (private, 4.6 KB)". */
  function fileFacts(d) {
    const facts = [d.mark, Number.isFinite(d.size) ? fmtBytes(d.size) : ''].filter(Boolean);
    return facts.length ? ` (${facts.join(', ')})` : '';
  }

  /** A notice the browser raised about a dApp (§6.12): an update waiting, or what it found. */
  function noticeRaised(d) {
    const rotated = d.rotated ? ' (signing key rotated)' : '';
    if (d.kind === 'update')
      return ['Update waiting for ', DAPP, `${versions(d) ? `, ${versions(d)}` : ''}${rotated}`];
    if (d.kind === 'missing') return ['Found the manifest of ', DAPP, ' missing'];
    if (d.kind === 'invalid') return ['Found the manifest of ', DAPP, ' invalid'];
    if (d.kind === 'key-change') return ['Found the signing key of ', DAPP, ' changed'];
    return ['Raised a notice for ', DAPP, rotated];
  }

  function safeDeleted(d) {
    if (d.what === 'value') return ['Value deleted from ', ...safeOf()];
    if (d.what === 'all') return [...safeOf(), ' emptied'];
    if (d.what === 'previous-build') return [...safeOf('previous-build'), ' deleted'];
    if (d.what === 'previous-identity') return [...safeOf('previous-identity'), ' deleted'];
    return ['Data deleted from ', ...safeOf()];
  }

  function dataExported(d) {
    if (d.what === 'dapp') return ['Exported the data of ', DAPP];
    if (d.what === 'safe') return [...safeOf(), ' exported'];
    if (d.what === 'held-safe') return [...safeOf('previous-build'), ' exported'];
    if (d.what === 'files') return ['Exported files'];
    if (d.what === 'log') return ['Exported the log'];
    return ['Exported data'];
  }

  /**
   * What a change entry's actor did (§6.12's table of events), starting with
   * a capital, the dApp named where it is the object: words, with `DAPP`
   * where the dApp's name goes.
   */
  function changeAction(row) {
    const d = row.detail || {};
    const many = row.count > 1 ? ` (×${row.count})` : '';
    const caps = list(d.capabilities);
    // A file's author, when the row names one dApp.
    const from = row.dapp ? [' from ', DAPP] : [];
    const file = d.name ? fileWords(d.name) : 'a file';
    switch (row.event) {
      // The dApp's own lines: its name is the label (OWN_EVENTS).
      case 'dapp-added':
        return [
          `Added with ${caps || 'no capability'}${d.alwaysAllow?.length ? `; Auto-approve on for ${list(d.alwaysAllow)}` : ''}`,
        ];
      case 'dapp-removed':
        return [
          `Removed${d.after === 'key-change' ? ' after the signing-key warning' : ''}; its shared files were ${d.shared === 'removed' ? 'removed too' : 'kept'}`,
        ];
      case 'dapp-readded':
        return ['Re-added after the signing-key warning; the previous build’s data was set aside'];
      case 'capability-granted':
        return [`Granted ${caps} to `, DAPP];
      case 'capability-revoked':
        return [`Revoked ${caps} from `, DAPP];
      case 'capability-relinquished':
        return [`Gave up ${caps}`];
      case 'capability-paused':
        return [`Paused ${d.id} in `, DAPP];
      case 'capability-resumed':
        return [`Resumed ${d.id} in `, DAPP];
      case 'always-allow':
        return [`Auto-approve turned ${d.on ? 'on' : 'off'} for ${d.id} in `, DAPP];
      case 'sheet-declined':
        return ['Declined a request from ', DAPP, ` for ${caps}`];
      case 'dapp-paused':
        return ['Paused ', DAPP];
      case 'dapp-resumed':
        return ['Resumed ', DAPP];
      case 'notice-raised':
        return noticeRaised(d);
      case 'update-approved':
        return [
          'Approved the ',
          DAPP,
          ` update${versions(d) ? `, ${versions(d)}` : ''}${d.added?.length ? `; granted ${list(d.added)}` : ''}${d.removed?.length ? `; it no longer has ${list(d.removed)}` : ''}`,
          ...releaseNoteParts(d.releaseNote),
        ];
      case 'notice-declined':
        return d.kind === 'update'
          ? ['Declined the ', DAPP, ` update${versions(d) ? `, ${versions(d)}` : ''}`]
          : ['Closed a notice for ', DAPP, ' without an answer'];
      case 'notice-acknowledged':
        return [`Acknowledged the ${d.kind === 'invalid' ? 'invalid' : 'missing'} manifest of `, DAPP];
      case 'rotation-accepted':
        return ['Accepted the signing-key rotation of ', DAPP];
      case 'allowance-changed':
        return [
          `Storage allowance set ${fmtFigure(d.from)} → ${fmtFigure(d.to)} for `,
          DAPP,
          d.prompt ? ', from the storage prompt' : '',
        ];
      case 'pool-cap-changed':
        return [`Total dApp storage set ${fmtFigure(d.from)} → ${fmtFigure(d.to)}`];
      case 'safe-deleted':
        return safeDeleted(d);
      case 'safe-copied':
        return ['Value copied from ', ...safeOf(), Number.isFinite(d.size) ? ` (${fmtBytes(d.size)})` : ''];
      case 'data-exported':
        return dataExported(d);
      case 'files-deleted':
        if (d.what === 'previous-identity') return ['Deleted the files left by a previous identity'];
        return [
          row.count > 1 || !Number.isFinite(d.files) ? 'Deleted files' : `Deleted ${plural(d.files, 'file')}`,
          ...from,
          // A file a previous build left is named as one (§6.12).
          d.from === 'previous-build' ? ' (previous build)' : '',
          many,
        ];
      // One pick, one line: the first file it added and how many others
      // (§3.4.7). An entry an earlier log kept with no name, folded or not,
      // reads as it did.
      case 'files-added':
        if (typeof d.name === 'string' && d.name) {
          const others = Number.isFinite(d.files) ? d.files - 1 : 0;
          return ['Added ', file, others > 0 ? ` and ${others} more` : ''];
        }
        return [
          row.count > 1 || !Number.isFinite(d.files)
            ? `Added files${many}`
            : `Added ${plural(d.files, 'file')}`,
        ];
      case 'file-remarked':
        return row.count > 1
          ? ['Re-marked files', ...from, many]
          : ['Marked ', file, ...from, ` ${d.mark}`];
      case 'file-published':
        return ['Published ', file, ...from, ` to ${providerName(d.provider || 'swarm')}`];
      case 'file-copied':
        return ['Copied ', file, ...from, fileFacts(d)];
      // freedom://files, Copy to Shared: from a dApp's private file, from what
      // a previous build left, or from the one file a Swarm entry is.
      case 'file-copied-to-shared':
        if (d.from === 'swarm') return ['Copied ', file, ' from Swarm to Shared'];
        return [
          'Copied ',
          file,
          ...from,
          `${d.from === 'previous-build' ? ' (previous build)' : ''} to Shared`,
        ];
      // freedom://files, Delete on what a node holds: a pin, a seeded repository.
      case 'node-entry-deleted':
        return [`Deleted ${d.name || 'an entry'} from the ${providerName(d.provider)} node`];
      case 'provider-control':
        return [
          `${CONTROL_DONE[d.action] || `Used ${d.action} on`} ${d.target || 'an item'} (${providerName(d.provider)}) for `,
          DAPP,
        ];
      case 'wallet-disconnected':
        return ['Disconnected the wallet from ', DAPP];
      case 'developer-setting':
        return [`Development realm turned ${d.on ? 'on' : 'off'}`];
      case 'dev-wiped':
        return ['Wiped development data'];
      case 'agent-control':
        return [`Freedom Agent control turned ${d.on ? 'on' : 'off'} for `, DAPP];
      case 'agent-auto-approve':
        return [
          `Auto-approve ${d.what === 'copy' ? 'copying' : 'adding'} files under Freedom Agent turned ${d.on ? 'on' : 'off'} for `,
          DAPP,
        ];
      case 'activity-cleared':
        return ['Cleared the activity list of ', DAPP];
      case 'log-cleared':
        return ['Cleared the log'];
      default:
        return [row.event];
    }
  }

  /** What Freedom Agent did in a conversation, by its entries: "Read 3 shared files". */
  function conversationAction(row) {
    const n = { read: 0, added: 0, listed: 0 };
    let other = 0;
    for (const e of row.entries || []) {
      if (e.event in n) n[e.event] += e.count || 1;
      else other += e.count || 1;
    }
    const parts = [];
    if (n.read) parts.push(`read ${plural(n.read, 'shared file')}`);
    if (n.added) parts.push(`added ${plural(n.added, 'shared file')}`);
    if (n.listed) parts.push(`listed shared files${n.listed > 1 ? ` (×${n.listed})` : ''}`);
    if (other) parts.push(plural(other, 'other action'));
    const text = parts.join(', ') || 'no file actions';
    return text[0].toUpperCase() + text.slice(1);
  }

  /**
   * An Agent row: one of its two switches (the user's setting), a
   * conversation, or a tab it held, which the dApp's name labels.
   */
  function agentAction(row) {
    if (row.kind === 'agent-conversation') return [conversationAction(row)];
    if (row.kind === 'agent-custody')
      return [`Held the tab, ${plural((row.entries || []).length, 'prompt')} answered`];
    if (row.event === 'switch')
      return [
        `"Agent can ${row.detail?.switch === 'add' ? 'add' : 'read'} shared files" turned ${row.detail?.on ? 'on' : 'off'}`,
      ];
    return [row.event];
  }

  /** An idle limit in words: minutes ("15 min"), hours when it is whole hours ("2 h"); '' when none is known. */
  function idleLimit(ms) {
    if (!Number.isFinite(ms)) return '';
    const minutes = Math.round(ms / 60000);
    if (minutes < 1) return '';
    return minutes % 60 === 0 ? `${minutes / 60} h` : `${minutes} min`;
  }

  /**
   * The identity unlocked or locked. A lock by the idle timer says so, with
   * the idle limit that caused it where the entry holds one (`idleMs`).
   */
  function sessionAction(row) {
    if (row.event !== 'locked') return ['Identity unlocked'];
    if (row.reason !== 'idle') return ['Identity locked'];
    const limit = idleLimit(row.idleMs);
    return [`Identity locked (${limit ? `${limit} idle` : 'idle'})`];
  }

  /** The day of a visit as a details page names it: today, yesterday, or "26 Nov". */
  function dayWord(t) {
    const d = new Date(t);
    const midnight = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const days = Math.round((midnight(new Date()) - midnight(d)) / 86400000);
    if (days === 0) return 'today';
    if (days === 1) return 'yesterday';
    return dayMonthOf(d);
  }

  /**
   * A visit in words: its calls, then when it ran, from its start "to now"
   * while it is open ("21 calls, 14:02 to now"). `withDay` names the day too
   * ("today, 14:02 to now"), for a list that is not under a session's own
   * date line.
   */
  function visitParts(row, { withDay = false } = {}) {
    const span =
      row.end === null ? ' to now' : row.end === row.time ? '' : ` to ${fmtClock(row.end)}`;
    const visits = row.folded ? `${plural(row.visits, 'more visit')}, ` : '';
    return {
      text: `${visits}${plural(row.actions, 'call')},`,
      dim: `${withDay ? `${dayWord(row.time)}, ` : ''}${fmtClock(row.time)}${span}`,
    };
  }

  // The actor's word in the first column.
  const WHO = { user: 'User', agent: 'Agent', browser: 'Browser' };
  const actorWord = (row) => WHO[actorOf(row)];

  const LABEL = { session: 'Session', settings: 'Settings', files: 'Files', safe: 'Safe' };

  /**
   * A row as its line reads: who acted (`actor`, and its word `who`), the
   * kind of its label (`type`) and the label's words (`label`: a word, or
   * `DAPP` on a dApp's own row), what was done (`action`: words, with `DAPP`
   * where the dApp's name goes) and a muted tail (`dim`, a visit's times).
   * `visitWord` stands for the dApp's name on a visit, for a list where every
   * row is the same dApp's.
   */
  function rowParts(row, opts = {}) {
    const type = typeOf(row);
    const actor = actorOf(row);
    let label = type === 'dapp' ? [DAPP] : [LABEL[type] || type];
    let action;
    let dim = '';
    if (row.kind === 'visit') {
      const v = visitParts(row, opts);
      if (opts.visitWord) label = [opts.visitWord];
      action = [v.text];
      dim = v.dim;
    } else if (row.kind === 'session') action = sessionAction(row);
    else if (row.kind === 'change') action = changeAction(row);
    else action = agentAction(row);
    return { type, actor, who: WHO[actor], label, action, dim };
  }

  /** The row's dApp as a line names it: its name and, in brackets, what marks it. */
  function dappWords(row, { removedMark = true } = {}) {
    const d = row.dapp;
    if (!d) return { name: 'a dApp', dev: false, removed: false };
    return {
      name: d.name || d.key,
      dev: d.realm === 'dev' || String(d.key || '').startsWith('dev:'),
      // The row that says the dApp was removed needs no second "removed".
      removed: removedMark && d.added === false && row.event !== 'dapp-removed',
    };
  }

  /** The row's dApp where a line's words name it: plain, or in the possessive. A line does not start "a dApp". */
  function nameAt(row, part, first) {
    const { name } = dappWords(row);
    const said = first && !row.dapp ? 'A dApp' : name;
    return part === DAPP_S ? possessive(said) : said;
  }

  /** A line's words as plain text: "Prompt lab (DEV)" where the dApp is named, "Prompt lab's safe (DEV)" for its Safe. */
  function plainWords(parts, row) {
    return parts
      .map((p, n) => {
        if (isAuthorWords(p)) return `“${p.author}”`;
        if (isFileWords(p)) return cutFile(p.file);
        if (p !== DAPP && p !== DAPP_S && p !== MARKS) return p;
        const d = dappWords(row);
        const marks = `${d.dev ? ' (DEV)' : ''}${d.removed ? ' (removed)' : ''}`;
        if (p === MARKS) return marks;
        return `${nameAt(row, p, n === 0)}${p === DAPP ? marks : ''}`;
      })
      .join('');
  }

  /**
   * A row's second column in words, as it is read: "Settings: Paused Swarm
   * Radio", "Field Notes: 21 calls, 14:02 to now". (`actorWord` is the first
   * column's.)
   */
  function rowText(row, opts = {}) {
    const p = rowParts(row, opts);
    return `${plainWords(p.label, row)}: ${plainWords(p.action, row)}${p.dim ? ` ${p.dim}` : ''}`;
  }

  /** Appends the dApp's marks to `into`: "(DEV)" in the state yellow, "(removed)" muted. */
  function appendMarks(into, row) {
    const d = dappWords(row);
    // §10.8: a `dev:` dApp is marked wherever it is named; in a log line, in words.
    if (d.dev) into.append(document.createTextNode(' '), el('span', 'dlog-dev', '(DEV)'));
    if (d.removed) into.append(document.createTextNode(' '), el('span', 'dlog-dim', '(removed)'));
  }

  /**
   * Appends a line's words to `into`: plain text, and the dApp's name with
   * its key behind it. `nameClass` is the name's class: the label's, where
   * the name is the row's label.
   */
  function appendWords(into, parts, row, nameClass = 'dlog-name') {
    parts.forEach((p, n) => {
      if (p === MARKS) appendMarks(into, row);
      else if (isAuthorWords(p)) into.appendChild(el('span', 'dlog-author', p.author));
      else if (isFileWords(p)) {
        const shown = cutFile(p.file);
        const name = el('span', 'dlog-file', shown);
        if (shown !== p.file) name.title = p.file;
        into.appendChild(name);
      }
      else if (p === DAPP || p === DAPP_S) {
        const name = el('span', nameClass, nameAt(row, p, n === 0));
        if (row.dapp) name.title = row.dapp.added === false ? `${row.dapp.key} (removed)` : row.dapp.key;
        into.appendChild(name);
        if (p === DAPP) appendMarks(into, row);
      } else if (p) into.appendChild(document.createTextNode(p));
    });
  }

  const MARK_CLOSED = '▸';
  const MARK_OPEN = '▾';

  /**
   * One row of the session log (§10.2). The first column is its time and who
   * acted, both muted; the second its label in the label's colour, a colon,
   * and what was done in the text ink.
   */
  function rowElement(row, opts = {}) {
    const { type, actor, who, label, action, dim } = rowParts(row, opts);
    const li = el('li', 'dlog-row');
    li.dataset.type = type;
    li.dataset.kind = row.kind;
    li.dataset.actor = actor;
    li.dataset.test = 'dlog-row';
    if (row.dapp?.key) li.dataset.dapp = row.dapp.key;
    if (row.kind === 'visit') li.dataset.visit = row.id;
    const expandable = row.kind === 'visit' || row.kind === 'agent-conversation' || row.kind === 'agent-custody';
    const head = el(expandable ? 'button' : 'div', 'dlog-row-head');
    head.dataset.test = 'dlog-row-head';
    // A line of another day than its session's carries the day too, in a wider first column.
    if (row.time && opts.sessionStart && !sameDay(row.time, opts.sessionStart)) li.dataset.day = 'other';
    head.appendChild(el('span', 'dlog-time', fmtLineTime(row.time, opts.sessionStart)));
    head.firstChild.title = fmtDateTime(row.time);
    head.appendChild(el('span', 'dlog-actor', who));
    const what = el('span', 'dlog-what');
    const marker = expandable ? el('span', 'dlog-marker', MARK_CLOSED) : null;
    if (marker) what.append(marker, document.createTextNode(' '));
    // The label: a word, or the dApp's name with its marks after it.
    for (const p of label) {
      if (p === DAPP) appendWords(what, [p], row, 'dlog-label dlog-name');
      else what.appendChild(el('span', 'dlog-label', p));
    }
    what.appendChild(document.createTextNode(': '));
    const text = el('span', 'dlog-text');
    appendWords(text, action, row);
    what.appendChild(text);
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
        detail.appendChild(entriesTable(row.entries, { newestFirst: Boolean(opts.newestFirst) }));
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
   * Everything a row says, for the log page's search (§10.9): its actor's
   * word, its label and its action, its dApp's name and key, and its
   * entries' lines.
   */
  function rowSearchText(row) {
    const parts = [actorWord(row), rowText(row)];
    if (row.dapp) parts.push(row.dapp.name, row.dapp.key);
    // A cut file name is found by the whole of it.
    if (row.kind === 'change' && typeof row.detail?.name === 'string') parts.push(row.detail.name);
    for (const e of row.entries || []) parts.push(entrySearchText(e));
    return parts.filter(Boolean).join(' ').toLowerCase();
  }

  /**
   * True when the row passes the log page's filters (§10.9): by type (the
   * kind of its label, `dapp` for every row a dApp's name labels), by who
   * acted (`user`, `agent`, `browser`), and a search over the dApp's name and
   * key and the row's text, every word of it. (`dapp` narrows to one key,
   * for callers that have one.)
   */
  function rowMatches(row, filter) {
    const { dapp = '', type = '', who = '', search = '' } = filter || {};
    if (type && typeOf(row) !== type) return false;
    if (who && actorOf(row) !== who) return false;
    if (dapp && row.dapp?.key !== dapp) return false;
    const words = String(search || '')
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    if (!words.length) return true;
    const text = rowSearchText(row);
    return words.every((w) => text.includes(w));
  }

  /** A session's rows, oldest first: those the filter passes, or one line saying there are none. */
  function sessionRows(view, opts) {
    const rows = view.rows.filter((r) => rowMatches(r, opts.filter));
    const ol = el('ol', 'dlog-rows');
    for (const r of rows) ol.appendChild(rowElement(r, { ...opts, sessionStart: view.start }));
    if (!rows.length)
      ol.appendChild(el('li', 'dlog-none', opts.filter ? 'nothing matches' : 'nothing has happened yet'));
    return ol;
  }

  /**
   * One session: its "new session" line with the date and time of its first
   * unlock, then its rows, oldest first.
   *
   * `collapsed` draws an earlier session as the log page keeps it (§10.9):
   * one line, "▸ session 27 Nov 2026 09:12 – 11:40", that opens to its rows
   * in place and closes again. `open` says whether it starts open;
   * `onSessionToggle(view, on)` hears each change.
   */
  function sessionElement(view, opts = {}) {
    const box = el('section', 'dlog-session');
    box.dataset.test = 'dlog-session';
    box.dataset.session = view.id;
    if (!opts.collapsed) {
      const head = el('div', 'dlog-new');
      head.dataset.test = 'dlog-new-session';
      head.appendChild(el('span', 'dlog-new-rule', '──'));
      head.appendChild(el('b', 'dlog-new-word', 'new session'));
      head.appendChild(el('span', 'dlog-new-time', fmtSessionStart(view.start)));
      head.lastChild.title = fmtDateTime(view.start);
      box.append(head, sessionRows(view, opts));
      return box;
    }
    const head = el('button', 'dlog-past');
    head.type = 'button';
    head.dataset.test = 'dlog-past-session';
    const marker = el('span', 'dlog-marker', MARK_CLOSED);
    head.append(
      marker,
      document.createTextNode(' '),
      el('b', 'dlog-past-word', 'session'),
      document.createTextNode('  '),
      el('span', 'dlog-past-time', fmtSessionSpan(view.start, view.end))
    );
    head.title = view.end ? `${fmtDateTime(view.start)} to ${fmtDateTime(view.end)}` : fmtDateTime(view.start);
    box.appendChild(head);
    let rows = null;
    const set = (on) => {
      box.dataset.open = String(on);
      head.setAttribute('aria-expanded', String(on));
      marker.textContent = on ? MARK_OPEN : MARK_CLOSED;
      // Drawn when first opened: a long history stays one line a session.
      if (on && !rows) rows = box.appendChild(sessionRows(view, opts));
      if (rows) rows.hidden = !on;
    };
    set(Boolean(opts.open));
    head.addEventListener('click', () => {
      const on = head.getAttribute('aria-expanded') !== 'true';
      set(on);
      if (opts.onSessionToggle) opts.onSessionToggle(view, on);
    });
    return box;
  }

  const api = {
    sessionElement,
    rowElement,
    rowMatches,
    rowSearchText,
    rowText,
    typeOf,
    actorOf,
    actorWord,
    entriesTable,
    fmtBytes,
    fmtClock,
    fmtDateTime,
    fmtLineTime,
    fmtSessionSpan,
  };
  if (typeof window !== 'undefined') window.DappLogView = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
