// The log's lines and the log page's filters (SPEC.md §6.12, §10.2, §10.9;
// board R2-18A; docs/dapps.md, "After the hands-on pass (2026-12-01): the
// activity log"). Every line reads "who: action" under one of five types;
// the page filters by type, by provider and with a search over the dApp's
// name and key and the row's text. The view is a classic script the chrome
// and the internal pages both load; the wording and the matching are pure,
// so they run here without a document.

const view = require('../pages/scripts/dapp-log-view.js');

const NOTES = { key: 'fieldnotes.eth', name: 'Field Notes', version: '1.4.0' };
const LEDGER = { key: 'ledger.eth', name: 'Ledger Lite' };
const RADIO = { key: 'radio.eth', name: 'Swarm Radio' };
const LAB = { key: 'dev:lab:3000', name: 'Prompt lab', realm: 'dev' };
const GB = 1024 ** 3;

const visit = {
  kind: 'visit',
  id: 'v1',
  time: new Date(2026, 10, 26, 14, 2).getTime(),
  end: null,
  dapp: NOTES,
  actions: 21,
  entries: [
    {
      type: 'dapp',
      provider: 'files',
      action: 'files_write',
      target: 'trip/day-3.md',
      count: 2,
      outcome: 'ok',
      via: 'grant',
      detail: { mark: 'private' },
    },
    {
      type: 'dapp',
      provider: 'swarm',
      action: 'swarm_writeFeedEntry',
      target: 'journal',
      outcome: 'refused',
      via: 'prompt',
    },
    {
      type: 'dapp',
      provider: 'swarm',
      action: 'swarm_publishData',
      target: 's.json',
      outcome: 'ok',
      via: 'always-allow',
    },
  ],
};
const change = {
  kind: 'change',
  id: 'e2',
  time: 2,
  event: 'update-approved',
  by: 'user',
  dapp: LEDGER,
  detail: { fromVersion: '1.2.0', toVersion: '1.3.0' },
};
const copied = {
  kind: 'change',
  id: 'e5',
  time: 5,
  event: 'safe-copied',
  by: 'user',
  dapp: NOTES,
  detail: { kind: 'json', size: 41 },
};
const agentSwitch = {
  kind: 'agent',
  id: 'e3',
  time: 3,
  event: 'switch',
  detail: { switch: 'read', on: true },
};
const conversation = {
  kind: 'agent-conversation',
  id: 'g1',
  time: 6,
  actions: 3,
  entries: [
    { type: 'agent', event: 'read', author: 'atlas.eth', name: 'a.md', count: 2 },
    { type: 'agent', event: 'read', author: 'atlas.eth', name: 'b.md' },
  ],
};
const session = { kind: 'session', id: 'e4', time: 4, event: 'locked', by: 'host', reason: 'idle' };
const rows = [visit, change, agentSwitch, session, copied, conversation];
const ids = (filter) => rows.filter((r) => view.rowMatches(r, filter)).map((r) => r.id);

const row = (event, detail, extra = {}) => ({ kind: 'change', event, by: 'user', detail, ...extra });
/** A change entry's type, actor and line. */
const read = (r) => [view.typeOf(r), view.actorOf(r), view.rowText(r)];

describe('a line reads who: action, under its type', () => {
  test('the agreed examples', () => {
    expect(view.rowText({ kind: 'session', event: 'unlocked', by: 'user' })).toBe(
      'User: unlocked your identity'
    );
    expect(
      view.rowText(
        row('notice-raised', { kind: 'update', fromVersion: '1.2.0', toVersion: '1.3.0' }, { by: 'host', dapp: LEDGER })
      )
    ).toBe('Browser: update waiting for Ledger Lite, v1.2.0 → v1.3.0');
    expect(view.rowText(change)).toBe('User: approved the Ledger Lite update, v1.2.0 → v1.3.0');
    expect(view.rowText(visit)).toBe('Field Notes: 21 calls, 14:02 to now');
    expect(
      view.rowText(row('dapp-added', { capabilities: ['safe:store', 'files:own'] }, { dapp: LAB }))
    ).toBe('User: added Prompt lab (DEV) with safe:store, files:own');
    expect(view.rowText(row('always-allow', { id: 'swarm:publish', on: true }, { dapp: NOTES }))).toBe(
      'User: turned Auto-approve on for swarm:publish in Field Notes'
    );
    expect(view.rowText(agentSwitch)).toBe('User: turned "Agent can read shared files" on');
    expect(view.rowText(conversation)).toBe('Agent: read 3 shared files');
    expect(view.rowText(copied)).toBe('User: copied a Safe value from Field Notes (41 B)');
    expect(view.rowText(row('file-remarked', { name: 'day-3.md', mark: 'private' }))).toBe(
      'User: marked day-3.md private'
    );
    expect(view.rowText(row('file-published', { name: 's.json', provider: 'swarm' }))).toBe(
      'User: published s.json to Swarm'
    );
    expect(view.rowText(session)).toBe('Browser: locked your identity (idle)');
    expect(view.rowText(row('dapp-paused', undefined, { dapp: RADIO }))).toBe('User: paused Swarm Radio');
    expect(view.rowText(row('pool-cap-changed', { from: 8 * GB, to: 32 * GB }))).toBe(
      'User: set total dApp storage 8 GB → 32 GB'
    );
  });

  test('session: the identity unlocked or locked, by the user or by the idle timer', () => {
    expect(read({ kind: 'session', event: 'unlocked', by: 'user' })).toEqual([
      'session',
      'user',
      'User: unlocked your identity',
    ]);
    expect(read({ kind: 'session', event: 'locked', by: 'user' })).toEqual([
      'session',
      'user',
      'User: locked your identity',
    ]);
    expect(read(session)).toEqual(['session', 'browser', 'Browser: locked your identity (idle)']);
  });

  test('settings: a dApp added, removed, paused, resumed, re-added', () => {
    expect(read(row('dapp-added', { capabilities: [] }, { dapp: NOTES }))).toEqual([
      'settings',
      'user',
      'User: added Field Notes with no capability',
    ]);
    expect(view.rowText(row('dapp-removed', { shared: 'kept' }, { dapp: RADIO }))).toBe(
      'User: removed Swarm Radio; its shared files were kept'
    );
    expect(
      view.rowText(row('dapp-removed', { shared: 'removed', after: 'key-change' }, { dapp: RADIO }))
    ).toBe('User: removed Swarm Radio after the signing-key warning; its shared files were removed too');
    expect(view.rowText(row('dapp-readded', {}, { dapp: LEDGER }))).toBe(
      'User: re-added Ledger Lite after the signing-key warning; the previous build’s data was set aside'
    );
    expect(view.rowText(row('dapp-resumed', undefined, { dapp: RADIO }))).toBe('User: resumed Swarm Radio');
    for (const event of ['dapp-added', 'dapp-removed', 'dapp-readded', 'dapp-paused', 'dapp-resumed'])
      expect(view.typeOf(row(event, {}, { dapp: NOTES }))).toBe('settings');
  });

  test('settings: a capability granted, revoked, paused, resumed; Auto-approve; a request declined', () => {
    const caps = { capabilities: ['files:read', 'swarm:publish'] };
    expect(read(row('capability-granted', caps, { dapp: NOTES }))).toEqual([
      'settings',
      'user',
      'User: granted files:read, swarm:publish to Field Notes',
    ]);
    expect(view.rowText(row('capability-revoked', caps, { dapp: NOTES }))).toBe(
      'User: revoked files:read, swarm:publish from Field Notes'
    );
    expect(view.rowText(row('capability-paused', { id: 'swarm:publish' }, { dapp: NOTES }))).toBe(
      'User: paused swarm:publish in Field Notes'
    );
    expect(view.rowText(row('capability-resumed', { id: 'swarm:publish' }, { dapp: NOTES }))).toBe(
      'User: resumed swarm:publish in Field Notes'
    );
    expect(
      view.rowText(row('always-allow', { id: 'swarm:publish', on: false }, { dapp: NOTES }))
    ).toBe('User: turned Auto-approve off for swarm:publish in Field Notes');
    expect(read(row('sheet-declined', { capabilities: ['files:read'] }, { dapp: NOTES }))).toEqual([
      'settings',
      'user',
      'User: declined a request from Field Notes for files:read',
    ]);
  });

  test('settings: a capability the dApp gave up is the dApp’s own doing', () => {
    expect(
      read(row('capability-relinquished', { capabilities: ['files:read'] }, { by: 'dapp', dapp: NOTES }))
    ).toEqual(['settings', 'dapp', 'Field Notes: gave up files:read']);
  });

  test('settings: notices the browser raised and the user’s answers', () => {
    const v = { fromVersion: '1.2.0', toVersion: '1.3.0' };
    const raised = (detail) => row('notice-raised', detail, { by: 'host', dapp: LEDGER });
    expect(read(raised({ kind: 'update', ...v }))).toEqual([
      'settings',
      'browser',
      'Browser: update waiting for Ledger Lite, v1.2.0 → v1.3.0',
    ]);
    expect(view.rowText(raised({ kind: 'update', ...v, rotated: true }))).toBe(
      'Browser: update waiting for Ledger Lite, v1.2.0 → v1.3.0 (signing key rotated)'
    );
    expect(view.rowText(raised({ kind: 'missing' }))).toBe(
      'Browser: found the manifest of Ledger Lite missing'
    );
    expect(view.rowText(raised({ kind: 'invalid' }))).toBe(
      'Browser: found the manifest of Ledger Lite invalid'
    );
    expect(view.rowText(raised({ kind: 'key-change' }))).toBe(
      'Browser: found the signing key of Ledger Lite changed'
    );
    expect(
      view.rowText(
        row('update-approved', { ...v, added: ['files:read'], removed: ['swarm:feeds'] }, { dapp: LEDGER })
      )
    ).toBe(
      'User: approved the Ledger Lite update, v1.2.0 → v1.3.0; granted files:read; it no longer has swarm:feeds'
    );
    expect(read(row('notice-declined', { kind: 'update', ...v }, { dapp: LEDGER }))).toEqual([
      'settings',
      'user',
      'User: declined the Ledger Lite update, v1.2.0 → v1.3.0',
    ]);
    expect(view.rowText(row('notice-declined', { kind: 'missing' }, { dapp: LEDGER }))).toBe(
      'User: closed a notice for Ledger Lite without an answer'
    );
    expect(view.rowText(row('notice-acknowledged', { kind: 'missing' }, { dapp: LEDGER }))).toBe(
      'User: acknowledged the missing manifest of Ledger Lite'
    );
    expect(view.rowText(row('notice-acknowledged', { kind: 'invalid' }, { dapp: LEDGER }))).toBe(
      'User: acknowledged the invalid manifest of Ledger Lite'
    );
    expect(read(row('rotation-accepted', undefined, { dapp: LEDGER }))).toEqual([
      'settings',
      'user',
      'User: accepted the signing-key rotation of Ledger Lite',
    ]);
  });

  test('settings: storage, the developer setting, a wallet, a provider control, the Agent control, a clear', () => {
    expect(read(row('allowance-changed', { from: GB, to: 2 * GB }, { dapp: NOTES }))).toEqual([
      'settings',
      'user',
      'User: set storage allowance 1 GB → 2 GB for Field Notes',
    ]);
    expect(
      view.rowText(row('allowance-changed', { from: GB, to: 4 * GB, prompt: true }, { dapp: NOTES }))
    ).toBe('User: set storage allowance 1 GB → 4 GB for Field Notes, from the storage prompt');
    expect(read(row('pool-cap-changed', { from: 8 * GB, to: 32 * GB }))).toEqual([
      'settings',
      'user',
      'User: set total dApp storage 8 GB → 32 GB',
    ]);
    // A whole figure reads without its ".0"; any other keeps its decimal.
    expect(view.rowText(row('pool-cap-changed', { from: 8 * GB, to: 12.5 * GB }))).toBe(
      'User: set total dApp storage 8 GB → 13 GB'
    );
    expect(view.rowText(row('allowance-changed', { from: 512 * 1024 ** 2, to: 1.5 * GB }, { dapp: NOTES }))).toBe(
      'User: set storage allowance 512 MB → 1.5 GB for Field Notes'
    );
    expect(read(row('developer-setting', { on: true }))).toEqual([
      'settings',
      'user',
      'User: turned the development realm on',
    ]);
    expect(view.rowText(row('developer-setting', { on: false }))).toBe(
      'User: turned the development realm off'
    );
    expect(read(row('wallet-disconnected', undefined, { dapp: NOTES }))).toEqual([
      'settings',
      'user',
      'User: disconnected the wallet from Field Notes',
    ]);
    expect(
      read(row('provider-control', { provider: 'radicle', action: 'unseed', target: 'rad:z3gq' }, { dapp: NOTES }))
    ).toEqual(['settings', 'user', 'User: unseeded rad:z3gq (Radicle) for Field Notes']);
    expect(read(row('agent-control', { on: false }, { dapp: NOTES }))).toEqual([
      'settings',
      'user',
      'User: turned Freedom Agent control off for Field Notes',
    ]);
    expect(read(row('activity-cleared', undefined, { dapp: NOTES }))).toEqual([
      'settings',
      'user',
      'User: cleared the activity list of Field Notes',
    ]);
    expect(read(row('log-cleared'))).toEqual(['settings', 'user', 'User: cleared the log']);
  });

  test('settings: Freedom Agent’s two switches are the user’s settings, not something the Agent did', () => {
    const sw = (which, on) => ({ kind: 'agent', event: 'switch', detail: { switch: which, on } });
    expect(read(sw('read', true))).toEqual([
      'settings',
      'user',
      'User: turned "Agent can read shared files" on',
    ]);
    expect(read(sw('read', false))).toEqual([
      'settings',
      'user',
      'User: turned "Agent can read shared files" off',
    ]);
    expect(read(sw('add', true))).toEqual([
      'settings',
      'user',
      'User: turned "Agent can add shared files" on',
    ]);
    expect(read(sw('add', false))).toEqual([
      'settings',
      'user',
      'User: turned "Agent can add shared files" off',
    ]);
  });

  test('files: files added, deleted, re-marked, published and copied from the browser’s pages', () => {
    expect(read(row('files-added', { files: 2, bytes: 10 }))).toEqual(['files', 'user', 'User: added 2 files']);
    expect(view.rowText(row('files-added', { files: 1, bytes: 10 }))).toBe('User: added 1 file');
    expect(view.rowText(row('files-added', { files: 2, bytes: 30 }, { count: 3 }))).toBe(
      'User: added files (×3)'
    );
    expect(read(row('files-deleted', { files: 2 }, { dapp: NOTES }))).toEqual([
      'files',
      'user',
      'User: deleted 2 files from Field Notes',
    ]);
    expect(view.rowText(row('files-deleted', { files: 1 }))).toBe('User: deleted 1 file');
    expect(view.rowText(row('files-deleted', { files: 1 }, { count: 4, dapp: NOTES }))).toBe(
      'User: deleted files from Field Notes (×4)'
    );
    expect(read(row('files-deleted', { what: 'previous-identity' }))).toEqual([
      'files',
      'user',
      'User: deleted the files left by a previous identity',
    ]);
    expect(read(row('file-remarked', { name: 'day-3.md', mark: 'shared' }, { dapp: NOTES }))).toEqual([
      'files',
      'user',
      'User: marked day-3.md from Field Notes shared',
    ]);
    expect(view.rowText(row('file-remarked', { name: 'a.md', mark: 'private' }, { count: 3 }))).toBe(
      'User: re-marked files (×3)'
    );
    expect(read(row('file-published', { name: 'note.txt', provider: 'swarm' }, { dapp: NOTES }))).toEqual([
      'files',
      'user',
      'User: published note.txt from Field Notes to Swarm',
    ]);
    expect(view.rowText(row('file-published', {}))).toBe('User: published a file to Swarm');
    expect(read(row('file-copied', { name: 'p.txt', size: 4710, mark: 'private' }))).toEqual([
      'files',
      'user',
      'User: copied p.txt (private, 4.6 KB)',
    ]);
    expect(view.rowText(row('file-copied', { name: 'p.txt' }, { dapp: NOTES }))).toBe(
      'User: copied p.txt from Field Notes'
    );
  });

  test('files: a Safe value copied or deleted, a Safe emptied, data exported, development data wiped', () => {
    expect(read(copied)).toEqual(['files', 'user', 'User: copied a Safe value from Field Notes (41 B)']);
    const deleted = (what) => view.rowText(row('safe-deleted', { what }, { dapp: NOTES }));
    expect(read(row('safe-deleted', { what: 'value' }, { dapp: NOTES }))).toEqual([
      'files',
      'user',
      'User: deleted a Safe value from Field Notes',
    ]);
    expect(deleted('all')).toBe('User: emptied the Safe of Field Notes');
    expect(deleted('previous-build')).toBe('User: deleted the Safe of a previous build of Field Notes');
    expect(deleted('previous-identity')).toBe(
      'User: deleted the Safe a previous identity left for Field Notes'
    );
    const exported = (what, dapp) => read(row('data-exported', { what }, dapp ? { dapp } : {}));
    expect(exported('dapp', NOTES)).toEqual(['files', 'user', 'User: exported the data of Field Notes']);
    expect(exported('safe', NOTES)).toEqual(['files', 'user', 'User: exported the Safe of Field Notes']);
    expect(exported('held-safe', NOTES)).toEqual([
      'files',
      'user',
      'User: exported the Safe of a previous build of Field Notes',
    ]);
    expect(exported('files')).toEqual(['files', 'user', 'User: exported files']);
    expect(exported('log')).toEqual(['files', 'user', 'User: exported the log']);
    expect(read(row('dev-wiped', { dapps: 2 }))).toEqual(['files', 'user', 'User: wiped development data']);
  });

  test('dapp: a visit, by the dApp’s name with its calls and its times', () => {
    expect(read(visit)).toEqual(['dapp', 'dapp', 'Field Notes: 21 calls, 14:02 to now']);
    const end = new Date(2026, 10, 26, 14, 31).getTime();
    expect(view.rowText({ ...visit, end, actions: 1 })).toBe('Field Notes: 1 call, 14:02 to 14:31');
    // A call from a dApp that never connected is a visit of one moment.
    expect(view.rowText({ ...visit, end: visit.time, actions: 1 })).toBe('Field Notes: 1 call, 14:02');
    expect(view.rowText({ ...visit, folded: true, visits: 3 })).toBe(
      'Field Notes: 3 more visits, 21 calls, 14:02 to now'
    );
    // A dApp's own details page: every row is its own, so "visit" stands for its name.
    expect(
      view.rowText({ ...visit, time: new Date().setHours(14, 2, 0, 0) }, { visitWord: 'visit', withDay: true })
    ).toBe('visit: 21 calls, today, 14:02 to now');
  });

  test('agent: what Freedom Agent itself did, and a tab it held', () => {
    expect(read(conversation)).toEqual(['agent', 'agent', 'Agent: read 3 shared files']);
    const mixed = {
      kind: 'agent-conversation',
      entries: [
        { type: 'agent', event: 'read', name: 'a.md' },
        { type: 'agent', event: 'added', name: 'b.md' },
        { type: 'agent', event: 'listed', count: 2, detail: { patterns: ['text/*'], files: 4 } },
      ],
    };
    expect(view.rowText(mixed)).toBe('Agent: read 1 shared file, added 1 shared file, listed shared files (×2)');
    expect(view.rowText({ kind: 'agent-conversation', entries: [] })).toBe('Agent: no file actions');
    const custody = { kind: 'agent-custody', dapp: NOTES, entries: [{ type: 'agent', event: 'safe-read' }] };
    expect(read(custody)).toEqual(['agent', 'agent', 'Agent: held the Field Notes tab, 1 prompt answered']);
    // Any other entry of the Agent's is the Agent's.
    expect(read({ kind: 'agent', event: 'something' })).toEqual(['agent', 'agent', 'Agent: something']);
  });

  test('an entry that does not say who acted takes the likely actor of its event', () => {
    const bare = (event, extra = {}) => ({ kind: 'change', event, detail: {}, dapp: NOTES, ...extra });
    // A notice raised is the browser's; a relinquished capability the dApp's own.
    expect(view.actorOf(bare('notice-raised'))).toBe('browser');
    expect(view.actorOf(bare('capability-relinquished'))).toBe('dapp');
    expect(view.rowText(bare('capability-relinquished', { detail: { capabilities: ['files:read'] } }))).toBe(
      'Field Notes: gave up files:read'
    );
    // Everything else a person does on the browser's surfaces is the user's.
    for (const event of ['dapp-paused', 'file-copied', 'log-cleared', 'agent-control', 'an-event-of-a-later-build'])
      expect(view.actorOf(bare(event))).toBe('user');
    expect(view.rowText(bare('an-event-of-a-later-build'))).toBe('User: an-event-of-a-later-build');
    expect(view.typeOf(bare('an-event-of-a-later-build'))).toBe('settings');
    // An older lock entry names no one: the idle timer is the likely one, and it is not said to be.
    expect(read({ kind: 'session', event: 'locked' })).toEqual([
      'session',
      'browser',
      'Browser: locked your identity',
    ]);
    expect(view.actorOf({ kind: 'session', event: 'unlocked' })).toBe('user');
    // What the entry says wins over the event's likely actor.
    expect(view.actorOf(bare('notice-raised', { by: 'user' }))).toBe('user');
    expect(view.actorOf(bare('dapp-paused', { by: 'host' }))).toBe('browser');
  });

  test('a dev: dApp’s name is followed by (DEV), as actor and as object; a removed dApp says so', () => {
    expect(view.rowText({ ...visit, dapp: LAB })).toBe('Prompt lab (DEV): 21 calls, 14:02 to now');
    expect(view.rowText(row('dapp-paused', undefined, { dapp: LAB }))).toBe('User: paused Prompt lab (DEV)');
    expect(view.rowText({ ...change, dapp: LAB })).toBe(
      'User: approved the Prompt lab (DEV) update, v1.2.0 → v1.3.0'
    );
    // The key says it too, where main did not send the realm.
    expect(view.rowText(row('dapp-paused', undefined, { dapp: { key: 'dev:lab:3000', name: 'Prompt lab' } }))).toBe(
      'User: paused Prompt lab (DEV)'
    );
    expect(view.rowText(row('dapp-paused', undefined, { dapp: NOTES }))).not.toContain('(DEV)');
    const gone = { ...RADIO, added: false };
    expect(view.rowText(row('dapp-paused', undefined, { dapp: gone }))).toBe(
      'User: paused Swarm Radio (removed)'
    );
    expect(view.rowText({ ...visit, dapp: { ...LAB, added: false } })).toBe(
      'Prompt lab (DEV) (removed): 21 calls, 14:02 to now'
    );
    // The row that says it was removed does not say it twice.
    expect(view.rowText(row('dapp-removed', { shared: 'kept' }, { dapp: gone }))).toBe(
      'User: removed Swarm Radio; its shared files were kept'
    );
  });

  test('no line names the type "change" or ends with "· you"', () => {
    const every = [
      ...rows,
      row('dapp-added', { capabilities: ['files:own'] }, { dapp: NOTES }),
      row('files-added', { files: 1 }),
      row('log-cleared'),
    ];
    for (const r of every) {
      expect(view.typeOf(r)).not.toBe('change');
      expect(['session', 'settings', 'files', 'dapp', 'agent']).toContain(view.typeOf(r));
      expect(view.rowText(r)).not.toMatch(/· you$/);
      expect(view.rowText(r)).toMatch(/^(User|Agent|Browser|Field Notes|Ledger Lite): /);
    }
  });
});

describe('an earlier session’s line', () => {
  const at = (d, h, m) => new Date(2026, 10, d, h, m).getTime();
  test('its start date and time and its end time; the end’s date too when it differs', () => {
    expect(view.fmtSessionSpan(at(27, 9, 12), at(27, 11, 40))).toBe('27 Nov 2026 09:12 – 11:40');
    expect(view.fmtSessionSpan(at(27, 22, 10), at(28, 0, 40))).toBe('27 Nov 2026 22:10 – 28 Nov 2026 00:40');
    expect(view.fmtSessionSpan(at(27, 9, 12), null)).toBe('27 Nov 2026 09:12');
  });
});

describe('the session log page’s filters', () => {
  test('no filter, and an empty search, pass every row', () => {
    expect(ids(null)).toEqual(['v1', 'e2', 'e3', 'e4', 'e5', 'g1']);
    expect(ids({ type: '', provider: '', search: '   ' })).toHaveLength(6);
  });

  test('by type: Session, Settings, Files, dApp, Agent', () => {
    expect(ids({ type: 'session' })).toEqual(['e4']);
    // An update approved, and the Agent's switch the user turned on.
    expect(ids({ type: 'settings' })).toEqual(['e2', 'e3']);
    expect(ids({ type: 'files' })).toEqual(['e5']);
    expect(ids({ type: 'dapp' })).toEqual(['v1']);
    // What the Agent itself did; its switch is not among it.
    expect(ids({ type: 'agent' })).toEqual(['g1']);
    expect(ids({ type: 'change' })).toEqual([]);
  });

  test('by provider: the rows with an entry of that provider', () => {
    expect(ids({ provider: 'swarm' })).toEqual(['v1']);
    expect(ids({ provider: 'radicle' })).toEqual([]);
  });

  test('the search matches the dApp’s name and its key, whatever the case', () => {
    expect(ids({ search: 'field notes' })).toEqual(['v1', 'e5']);
    expect(ids({ search: 'FIELDNOTES.eth' })).toEqual(['v1', 'e5']);
    expect(ids({ search: 'ledger' })).toEqual(['e2']);
    expect(ids({ search: 'ledger.eth' })).toEqual(['e2']);
  });

  test('the search matches a row’s own line, its actor and its type, and its entries’ lines', () => {
    // What a line says, in the words the log shows.
    expect(ids({ search: 'v1.2.0' })).toEqual(['e2']);
    expect(ids({ search: 'locked your identity' })).toEqual(['e4']);
    expect(ids({ search: 'agent can read shared files' })).toEqual(['e3']);
    expect(ids({ search: 'browser:' })).toEqual(['e4']);
    expect(ids({ search: 'user:' })).toEqual(['e2', 'e3', 'e5']);
    expect(ids({ search: 'settings' })).toEqual(['e2', 'e3']);
    // A call inside a visit: its method, its target, how it ended.
    expect(ids({ search: 'files_write' })).toEqual(['v1']);
    expect(ids({ search: 'day-3' })).toEqual(['v1']);
    expect(ids({ search: 'refused' })).toEqual(['v1']);
    // A call the user's Auto-approve answered says so, in those words.
    expect(ids({ search: 'auto-approved' })).toEqual(['v1']);
    expect(ids({ search: 'always allow' })).toEqual([]);
    expect(ids({ search: 'nothing-like-this' })).toEqual([]);
  });

  test('every word must match, and the search works with the other filters', () => {
    expect(ids({ search: 'field journal' })).toEqual(['v1']);
    expect(ids({ search: 'field ledger' })).toEqual([]);
    expect(ids({ search: 'field', type: 'settings' })).toEqual([]);
    expect(ids({ search: 'field', type: 'files' })).toEqual(['e5']);
    expect(ids({ search: 'field', provider: 'files' })).toEqual(['v1']);
  });
});
