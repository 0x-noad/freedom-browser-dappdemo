// Draws the session log and a dapp's activity log (SPEC.md §6.12, §10.2,
// §10.4, §10.9). One drawing for the three places that show the log store:
// the dApps pane, a dapp's details page and freedom://dapps/log, so a visit's
// entries look the same wherever they are read. A classic script: the chrome
// and the internal pages both load it and read `window.DappLogView`. It draws
// what main sends (src/main/dapps/activity-log.js) and decides nothing.
//
// The log reads as a terminal: one monospace line per row, its time, its
// type in a word (and in the type's colour), then who acted and what they
// did: "User: paused Swarm Radio". The type says what kind of thing happened
// (session, settings, files, dapp, agent), never who did it; the actor leads
// the line: User, Agent (Freedom Agent), Browser (the browser on its own) or
// a dApp by name. A visit or an Agent group opens to its entries, one line
// each.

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
  const fmtClock = (t) =>
    t
      ? new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
      : '';
  const fmtDateTime = (t) => (t ? new Date(t).toLocaleString() : '');
  const fmtDate = (t) =>
    new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  /** The "new session" line's date: 26 Nov 2026 13:58. */
  const fmtSessionStart = (t) => (t ? `${fmtDate(t)} ${fmtClock(t)}` : '');
  /** An earlier session's span: "27 Nov 2026 09:12 – 11:40", the end's date too when it differs. */
  const fmtSessionSpan = (start, end) => {
    if (!start) return '';
    if (!end) return fmtSessionStart(start);
    const sameDay = fmtDate(start) === fmtDate(end);
    return `${fmtSessionStart(start)} – ${sameDay ? fmtClock(end) : fmtSessionStart(end)}`;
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
    'safe-copied',
    'safe-deleted',
    'data-exported',
    'dev-wiped',
  ]);

  /**
   * A row's type, the word it carries: `session`, `settings`, `files`, `dapp`
   * (a visit) or `agent` (what Freedom Agent itself did). Colour is never the
   * only sign of a type. Freedom Agent's two switches are stored with its
   * entries, and are the user's settings.
   */
  function typeOf(row) {
    if (row.kind === 'visit') return 'dapp';
    if (row.kind === 'session') return 'session';
    if (row.kind === 'agent') return row.event === 'switch' ? 'settings' : 'agent';
    if (row.kind === 'agent-conversation' || row.kind === 'agent-custody') return 'agent';
    if (row.kind === 'change') return FILES_EVENTS.has(row.event) ? 'files' : 'settings';
    return row.kind;
  }

  /**
   * Who acted: `user`, `agent`, `browser` or `dapp`. An entry says so in `by`
   * (`user`, `host`, `dapp`); one that does not is given the most likely
   * actor of its event: a notice raised or a lock is the browser's, a
   * relinquished capability the dApp's own, everything else the user's.
   */
  function actorOf(row) {
    if (row.kind === 'visit') return 'dapp';
    if (row.kind === 'agent-conversation' || row.kind === 'agent-custody') return 'agent';
    if (row.kind === 'agent') return row.event === 'switch' ? 'user' : 'agent';
    if (row.by === 'user') return 'user';
    if (row.by === 'host') return 'browser';
    if (row.by === 'dapp') return 'dapp';
    if (row.kind === 'session') return row.event === 'locked' ? 'browser' : 'user';
    if (row.event === 'notice-raised') return 'browser';
    if (row.event === 'capability-relinquished') return 'dapp';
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
  function entriesTable(entries, { newestFirst = false, provider = '' } = {}) {
    let rows = entries.filter((e) => !provider || e.provider === provider);
    rows = rows.slice().sort((a, b) => (newestFirst ? b.time - a.time : a.time - b.time));
    if (!rows.length) return el('p', 'dlog-none', 'no actions');
    const box = el('div', 'dlog-entries');
    for (const e of rows) box.appendChild(e.type === 'agent' ? agentEntryRow(e) : entryRow(e));
    return box;
  }

  // In a line's words, the place of the row's dApp: its name, "(DEV)" after a
  // `dev:` dApp's and "(removed)" after one that is no longer added.
  const DAPP = Object.freeze({ dapp: true });

  const PROVIDER_NAME = { safe: 'Safe', files: 'Files', swarm: 'Swarm', radicle: 'Radicle' };
  const providerName = (id) => PROVIDER_NAME[id] || id || 'a provider';
  const CONTROL_DONE = { unseed: 'unseeded', delete: 'deleted' };

  /** A copied file's mark and size, in brackets: " (private, 4.6 KB)". */
  function fileFacts(d) {
    const facts = [d.mark, Number.isFinite(d.size) ? fmtBytes(d.size) : ''].filter(Boolean);
    return facts.length ? ` (${facts.join(', ')})` : '';
  }

  /** A notice the browser raised about a dApp (§6.12): an update waiting, or what it found. */
  function noticeRaised(d) {
    const rotated = d.rotated ? ' (signing key rotated)' : '';
    if (d.kind === 'update')
      return ['update waiting for ', DAPP, `${versions(d) ? `, ${versions(d)}` : ''}${rotated}`];
    if (d.kind === 'missing') return ['found the manifest of ', DAPP, ' missing'];
    if (d.kind === 'invalid') return ['found the manifest of ', DAPP, ' invalid'];
    if (d.kind === 'key-change') return ['found the signing key of ', DAPP, ' changed'];
    return ['raised a notice for ', DAPP, rotated];
  }

  function safeDeleted(d) {
    if (d.what === 'value') return ['deleted a Safe value from ', DAPP];
    if (d.what === 'all') return ['emptied the Safe of ', DAPP];
    if (d.what === 'previous-build') return ['deleted the Safe of a previous build of ', DAPP];
    if (d.what === 'previous-identity')
      return ['deleted the Safe a previous identity left for ', DAPP];
    return ['deleted Safe data from ', DAPP];
  }

  function dataExported(d) {
    if (d.what === 'dapp') return ['exported the data of ', DAPP];
    if (d.what === 'safe') return ['exported the Safe of ', DAPP];
    if (d.what === 'held-safe') return ['exported the Safe of a previous build of ', DAPP];
    if (d.what === 'files') return ['exported files'];
    if (d.what === 'log') return ['exported the log'];
    return ['exported data'];
  }

  /**
   * What a change entry's actor did (§6.12's table of events), past tense,
   * the dApp named where it is the object: words, with `DAPP` where the
   * dApp's name goes.
   */
  function changeAction(row) {
    const d = row.detail || {};
    const many = row.count > 1 ? ` (×${row.count})` : '';
    const caps = list(d.capabilities);
    // A file's author, when the row names one dApp.
    const from = row.dapp ? [' from ', DAPP] : [];
    const file = d.name || 'a file';
    switch (row.event) {
      case 'dapp-added':
        return [
          'added ',
          DAPP,
          ` with ${caps || 'no capability'}${d.alwaysAllow?.length ? `; Auto-approve on for ${list(d.alwaysAllow)}` : ''}`,
        ];
      case 'dapp-removed':
        return [
          'removed ',
          DAPP,
          `${d.after === 'key-change' ? ' after the signing-key warning' : ''}; its shared files were ${d.shared === 'removed' ? 'removed too' : 'kept'}`,
        ];
      case 'dapp-readded':
        return [
          're-added ',
          DAPP,
          ' after the signing-key warning; the previous build’s data was set aside',
        ];
      case 'capability-granted':
        return [`granted ${caps} to `, DAPP];
      case 'capability-revoked':
        return [`revoked ${caps} from `, DAPP];
      case 'capability-relinquished':
        return [`gave up ${caps}`];
      case 'capability-paused':
        return [`paused ${d.id} in `, DAPP];
      case 'capability-resumed':
        return [`resumed ${d.id} in `, DAPP];
      case 'always-allow':
        return [`turned Auto-approve ${d.on ? 'on' : 'off'} for ${d.id} in `, DAPP];
      case 'sheet-declined':
        return ['declined a request from ', DAPP, ` for ${caps}`];
      case 'dapp-paused':
        return ['paused ', DAPP];
      case 'dapp-resumed':
        return ['resumed ', DAPP];
      case 'notice-raised':
        return noticeRaised(d);
      case 'update-approved':
        return [
          'approved the ',
          DAPP,
          ` update${versions(d) ? `, ${versions(d)}` : ''}${d.added?.length ? `; granted ${list(d.added)}` : ''}${d.removed?.length ? `; it no longer has ${list(d.removed)}` : ''}`,
        ];
      case 'notice-declined':
        return d.kind === 'update'
          ? ['declined the ', DAPP, ` update${versions(d) ? `, ${versions(d)}` : ''}`]
          : ['closed a notice for ', DAPP, ' without an answer'];
      case 'notice-acknowledged':
        return [`acknowledged the ${d.kind === 'invalid' ? 'invalid' : 'missing'} manifest of `, DAPP];
      case 'rotation-accepted':
        return ['accepted the signing-key rotation of ', DAPP];
      case 'allowance-changed':
        return [
          `set storage allowance ${fmtFigure(d.from)} → ${fmtFigure(d.to)} for `,
          DAPP,
          d.prompt ? ', from the storage prompt' : '',
        ];
      case 'pool-cap-changed':
        return [`set total dApp storage ${fmtFigure(d.from)} → ${fmtFigure(d.to)}`];
      case 'safe-deleted':
        return safeDeleted(d);
      case 'safe-copied':
        return [
          'copied a Safe value from ',
          DAPP,
          Number.isFinite(d.size) ? ` (${fmtBytes(d.size)})` : '',
        ];
      case 'data-exported':
        return dataExported(d);
      case 'files-deleted':
        if (d.what === 'previous-identity') return ['deleted the files left by a previous identity'];
        return [
          row.count > 1 || !Number.isFinite(d.files) ? 'deleted files' : `deleted ${plural(d.files, 'file')}`,
          ...from,
          many,
        ];
      case 'files-added':
        return [
          row.count > 1 || !Number.isFinite(d.files)
            ? `added files${many}`
            : `added ${plural(d.files, 'file')}`,
        ];
      case 'file-remarked':
        return row.count > 1
          ? ['re-marked files', ...from, many]
          : [`marked ${file}`, ...from, ` ${d.mark}`];
      case 'file-published':
        return [`published ${file}`, ...from, ` to ${providerName(d.provider || 'swarm')}`];
      case 'file-copied':
        return [`copied ${file}`, ...from, fileFacts(d)];
      case 'provider-control':
        return [
          `${CONTROL_DONE[d.action] || `used ${d.action} on`} ${d.target || 'an item'} (${providerName(d.provider)}) for `,
          DAPP,
        ];
      case 'wallet-disconnected':
        return ['disconnected the wallet from ', DAPP];
      case 'developer-setting':
        return [`turned the development realm ${d.on ? 'on' : 'off'}`];
      case 'dev-wiped':
        return ['wiped development data'];
      case 'agent-control':
        return [`turned Freedom Agent control ${d.on ? 'on' : 'off'} for `, DAPP];
      case 'activity-cleared':
        return ['cleared the activity list of ', DAPP];
      case 'log-cleared':
        return ['cleared the log'];
      default:
        return [row.event];
    }
  }

  /** What Freedom Agent did in a conversation, by its entries: "read 3 shared files". */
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
    return parts.join(', ') || 'no file actions';
  }

  /** An Agent row: one of its two switches (the user's setting), a conversation, or a tab it held. */
  function agentAction(row) {
    if (row.kind === 'agent-conversation') return [conversationAction(row)];
    if (row.kind === 'agent-custody')
      return ['held the ', DAPP, ` tab, ${plural((row.entries || []).length, 'prompt')} answered`];
    if (row.event === 'switch')
      return [
        `turned "Agent can ${row.detail?.switch === 'add' ? 'add' : 'read'} shared files" ${row.detail?.on ? 'on' : 'off'}`,
      ];
    return [row.event];
  }

  /** The identity unlocked or locked; a lock by the idle timer says so. */
  function sessionAction(row) {
    if (row.event !== 'locked') return ['unlocked your identity'];
    return [`locked your identity${row.reason === 'idle' ? ' (idle)' : ''}`];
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

  const WHO = { user: 'User', agent: 'Agent', browser: 'Browser' };

  /**
   * A row as its line reads: its type, who acted (`who`: words, or `DAPP`),
   * what they did (`action`: words, with `DAPP` where the dApp's name goes)
   * and a muted tail (`dim`, a visit's times). `visitWord` stands for the
   * dApp's name on a visit, for a list where every row is the same dApp's.
   */
  function rowParts(row, opts = {}) {
    const type = typeOf(row);
    const actor = actorOf(row);
    let who = actor === 'dapp' ? [DAPP] : [WHO[actor]];
    let action;
    let dim = '';
    if (row.kind === 'visit') {
      const v = visitParts(row, opts);
      if (opts.visitWord) who = [opts.visitWord];
      action = [v.text];
      dim = v.dim;
    } else if (row.kind === 'session') action = sessionAction(row);
    else if (row.kind === 'change') action = changeAction(row);
    else action = agentAction(row);
    return { type, actor, who, action, dim };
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

  /** A line's words as plain text: "Prompt lab (DEV)" where the dApp is named. */
  function plainWords(parts, row) {
    return parts
      .map((p) => {
        if (p !== DAPP) return p;
        const d = dappWords(row);
        return `${d.name}${d.dev ? ' (DEV)' : ''}${d.removed ? ' (removed)' : ''}`;
      })
      .join('');
  }

  /** A row's whole line in words, as it is read and searched: "User: paused Swarm Radio". */
  function rowText(row, opts = {}) {
    const p = rowParts(row, opts);
    return `${plainWords(p.who, row)}: ${plainWords(p.action, row)}${p.dim ? ` ${p.dim}` : ''}`;
  }

  /** Appends a line's words to `into`: plain text, and the dApp's name with its key behind it. */
  function appendWords(into, parts, row) {
    for (const p of parts) {
      if (p !== DAPP) {
        if (p) into.appendChild(document.createTextNode(p));
        continue;
      }
      const d = dappWords(row);
      const name = el('span', 'dlog-name', d.name);
      if (row.dapp) name.title = row.dapp.added === false ? `${row.dapp.key} (removed)` : row.dapp.key;
      into.appendChild(name);
      // §10.8: a `dev:` dApp is marked wherever it is named; in a log line, in words.
      if (d.dev) into.append(document.createTextNode(' '), el('span', 'dlog-dev', '(DEV)'));
      if (d.removed) into.append(document.createTextNode(' '), el('span', 'dlog-dim', '(removed)'));
    }
  }

  const MARK_CLOSED = '▸';
  const MARK_OPEN = '▾';

  /** One row of the session log (§10.2): its time, its type by word and colour, who acted and what they did. */
  function rowElement(row, opts = {}) {
    const { type, actor, who, action, dim } = rowParts(row, opts);
    const li = el('li', 'dlog-row');
    li.dataset.type = type;
    li.dataset.kind = row.kind;
    li.dataset.actor = actor;
    li.dataset.test = 'dlog-row';
    if (row.dapp?.key) li.dataset.dapp = row.dapp.key;
    if (row.kind === 'visit') li.dataset.visit = row.id;
    const expandable = row.kind === 'visit' || row.kind === 'agent-conversation' || row.kind === 'agent-custody';
    const head = el(expandable ? 'button' : 'div', 'dlog-row-head');
    head.appendChild(el('span', 'dlog-time', fmtClock(row.time)));
    head.firstChild.title = fmtDateTime(row.time);
    head.appendChild(el('span', 'dlog-type', type));
    const what = el('span', 'dlog-what');
    const marker = expandable ? el('span', 'dlog-marker', MARK_CLOSED) : null;
    // The actor leads the line, in the type's colour.
    const lead = el('span', 'dlog-who');
    if (marker) lead.append(marker, document.createTextNode(' '));
    appendWords(lead, who, row);
    lead.appendChild(document.createTextNode(':'));
    what.append(lead, document.createTextNode(' '));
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
   * its dApp's name and key, the row's own line and its entries' lines.
   */
  function rowSearchText(row) {
    const parts = [typeOf(row), rowText(row)];
    if (row.dapp) parts.push(row.dapp.name, row.dapp.key);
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

  /** A session's rows, oldest first: those the filter passes, or one line saying there are none. */
  function sessionRows(view, opts) {
    const rows = view.rows.filter((r) => rowMatches(r, opts.filter));
    const ol = el('ol', 'dlog-rows');
    for (const r of rows) ol.appendChild(rowElement(r, { ...opts, provider: opts.filter?.provider || '' }));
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
    entriesTable,
    fmtBytes,
    fmtClock,
    fmtDateTime,
    fmtSessionSpan,
  };
  if (typeof window !== 'undefined') window.DappLogView = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
