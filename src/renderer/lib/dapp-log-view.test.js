// The log's lines and the log page's filters (SPEC.md §6.12, §10.2, §10.9;
// board R2-18A; docs/dapps.md, "After the hands-on pass (2026-12-01): the
// activity log"). Every line reads "time  who  Label: action": who acted is
// one of User, Agent, Browser; the label is Session, Settings, Files, Safe
// or the dApp's name. The page filters by the label's kind, by who acted
// and with a search over the dApp's name and key and the row's text. The
// view is a classic script the chrome and the internal pages both load; the
// wording and the matching are pure, so they run here without a document.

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
  // Main says who was using the dApp.
  by: 'user',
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
const session = {
  kind: 'session',
  id: 'e4',
  time: 4,
  event: 'locked',
  by: 'host',
  reason: 'idle',
  idleMs: 15 * 60 * 1000,
};
const rows = [visit, change, agentSwitch, session, copied, conversation];
const ids = (filter) => rows.filter((r) => view.rowMatches(r, filter)).map((r) => r.id);

const row = (event, detail, extra = {}) => ({ kind: 'change', event, by: 'user', detail, ...extra });
/** A row's first column (who acted), the kind of its label, and its second column. */
const read = (r) => [view.actorWord(r), view.typeOf(r), view.rowText(r)];
/** A row's whole line after its time: "User  Settings: Paused Swarm Radio". */
const line = (r, opts) => `${view.actorWord(r)}  ${view.rowText(r, opts)}`;

describe('a line reads who, then Label: action', () => {
  test('the agreed lines', () => {
    expect(line({ kind: 'session', event: 'unlocked', by: 'user' })).toBe('User  Session: Identity unlocked');
    expect(
      line(
        row('notice-raised', { kind: 'update', fromVersion: '1.2.0', toVersion: '1.3.0' }, { by: 'host', dapp: LEDGER })
      )
    ).toBe('Browser  Settings: Update waiting for Ledger Lite, v1.2.0 → v1.3.0');
    expect(line(change)).toBe('User  Settings: Approved the Ledger Lite update, v1.2.0 → v1.3.0');
    expect(line(visit)).toBe('User  Field Notes: 21 calls, 14:02 to now');
    const end = new Date(2026, 10, 26, 15, 12).getTime();
    expect(line({ ...visit, by: 'agent', time: new Date(2026, 10, 26, 15, 10).getTime(), end, actions: 4 })).toBe(
      'Agent  Field Notes: 4 calls, 15:10 to 15:12'
    );
    expect(line(row('dapp-added', { capabilities: ['safe:store', 'files:own'] }, { dapp: LAB }))).toBe(
      'User  Prompt lab (DEV): Added with safe:store, files:own'
    );
    expect(line(row('always-allow', { id: 'swarm:publish', on: true }, { dapp: NOTES }))).toBe(
      'User  Settings: Auto-approve turned on for swarm:publish in Field Notes'
    );
    expect(line(agentSwitch)).toBe('User  Settings: "Agent can read shared files" turned on');
    expect(line(conversation)).toBe('Agent  Files: Read 3 shared files');
    expect(line(copied)).toBe("User  Safe: Value copied from Field Notes' safe (41 B)");
    expect(line(row('file-remarked', { name: 'day-3.md', mark: 'private' }))).toBe(
      'User  Files: Marked day-3.md private'
    );
    expect(line(row('file-published', { name: 's.json', provider: 'swarm' }))).toBe(
      'User  Files: Published s.json to Swarm'
    );
    expect(line(session)).toBe('Browser  Session: Identity locked (15 min idle)');
    expect(line({ kind: 'session', event: 'locked', by: 'user' })).toBe('User  Session: Identity locked');
    expect(line(row('dapp-paused', undefined, { dapp: RADIO }))).toBe('User  Settings: Paused Swarm Radio');
    expect(line(row('pool-cap-changed', { from: 8 * GB, to: 32 * GB }))).toBe(
      'User  Settings: Total dApp storage set 8 GB → 32 GB'
    );
  });

  test('Session: the identity unlocked or locked, by the user or by the idle timer', () => {
    expect(read({ kind: 'session', event: 'unlocked', by: 'user' })).toEqual([
      'User',
      'session',
      'Session: Identity unlocked',
    ]);
    expect(read({ kind: 'session', event: 'locked', by: 'user' })).toEqual([
      'User',
      'session',
      'Session: Identity locked',
    ]);
    expect(read(session)).toEqual(['Browser', 'session', 'Session: Identity locked (15 min idle)']);
  });

  test('an idle lock shows the idle limit that caused it: minutes, hours when it is whole hours', () => {
    const idle = (idleMs) =>
      view.rowText({ kind: 'session', event: 'locked', by: 'host', reason: 'idle', ...(idleMs === undefined ? {} : { idleMs }) });
    const MIN = 60 * 1000;
    expect(idle(15 * MIN)).toBe('Session: Identity locked (15 min idle)');
    expect(idle(MIN)).toBe('Session: Identity locked (1 min idle)');
    expect(idle(45 * MIN)).toBe('Session: Identity locked (45 min idle)');
    expect(idle(90 * MIN)).toBe('Session: Identity locked (90 min idle)');
    expect(idle(60 * MIN)).toBe('Session: Identity locked (1 h idle)');
    expect(idle(120 * MIN)).toBe('Session: Identity locked (2 h idle)');
    // An entry stored without the limit, or with one that is no duration.
    expect(idle(undefined)).toBe('Session: Identity locked (idle)');
    expect(idle(0)).toBe('Session: Identity locked (idle)');
    expect(idle(100)).toBe('Session: Identity locked (idle)');
    expect(idle('15')).toBe('Session: Identity locked (idle)');
    // The limit is the idle timer's: a user's lock never shows one.
    expect(view.rowText({ kind: 'session', event: 'locked', by: 'user', idleMs: 15 * MIN })).toBe(
      'Session: Identity locked'
    );
  });

  test('a dApp added, re-added or removed is its own line; paused and resumed are Settings', () => {
    // The three are labelled with the dApp's name, so their words do not repeat it; who is User.
    expect(read(row('dapp-added', { capabilities: [] }, { dapp: NOTES }))).toEqual([
      'User',
      'dapp',
      'Field Notes: Added with no capability',
    ]);
    expect(
      view.rowText(row('dapp-added', { capabilities: ['files:own'], alwaysAllow: ['swarm:publish'] }, { dapp: NOTES }))
    ).toBe('Field Notes: Added with files:own; Auto-approve on for swarm:publish');
    expect(view.rowText(row('dapp-removed', { shared: 'kept' }, { dapp: RADIO }))).toBe(
      'Swarm Radio: Removed; its shared files were kept'
    );
    expect(
      view.rowText(row('dapp-removed', { shared: 'removed', after: 'key-change' }, { dapp: RADIO }))
    ).toBe('Swarm Radio: Removed after the signing-key warning; its shared files were removed too');
    expect(view.rowText(row('dapp-readded', {}, { dapp: LEDGER }))).toBe(
      'Ledger Lite: Re-added after the signing-key warning; the previous build’s data was set aside'
    );
    expect(view.rowText(row('dapp-paused', undefined, { dapp: RADIO }))).toBe('Settings: Paused Swarm Radio');
    expect(view.rowText(row('dapp-resumed', undefined, { dapp: RADIO }))).toBe('Settings: Resumed Swarm Radio');
    for (const event of ['dapp-added', 'dapp-removed', 'dapp-readded']) {
      expect(view.typeOf(row(event, {}, { dapp: NOTES }))).toBe('dapp');
      expect(view.actorOf(row(event, {}, { dapp: NOTES }))).toBe('user');
      expect(view.rowMatches(row(event, {}, { dapp: NOTES }), { type: 'dapp' })).toBe(true);
      expect(view.rowMatches(row(event, {}, { dapp: NOTES }), { type: 'settings' })).toBe(false);
    }
    for (const event of ['dapp-paused', 'dapp-resumed'])
      expect(view.typeOf(row(event, {}, { dapp: NOTES }))).toBe('settings');
    // A re-added dApp that was later removed is marked so on its own line.
    expect(view.rowText(row('dapp-readded', {}, { dapp: { ...LEDGER, added: false } }))).toBe(
      'Ledger Lite (removed): Re-added after the signing-key warning; the previous build’s data was set aside'
    );
  });

  test('Settings: a capability granted, revoked, paused, resumed; Auto-approve; a request declined', () => {
    const caps = { capabilities: ['files:read', 'swarm:publish'] };
    expect(read(row('capability-granted', caps, { dapp: NOTES }))).toEqual([
      'User',
      'settings',
      'Settings: Granted files:read, swarm:publish to Field Notes',
    ]);
    expect(view.rowText(row('capability-revoked', caps, { dapp: NOTES }))).toBe(
      'Settings: Revoked files:read, swarm:publish from Field Notes'
    );
    expect(view.rowText(row('capability-paused', { id: 'swarm:publish' }, { dapp: NOTES }))).toBe(
      'Settings: Paused swarm:publish in Field Notes'
    );
    expect(view.rowText(row('capability-resumed', { id: 'swarm:publish' }, { dapp: NOTES }))).toBe(
      'Settings: Resumed swarm:publish in Field Notes'
    );
    expect(view.rowText(row('always-allow', { id: 'swarm:publish', on: true }, { dapp: NOTES }))).toBe(
      'Settings: Auto-approve turned on for swarm:publish in Field Notes'
    );
    expect(
      view.rowText(row('always-allow', { id: 'swarm:publish', on: false }, { dapp: NOTES }))
    ).toBe('Settings: Auto-approve turned off for swarm:publish in Field Notes');
    expect(read(row('sheet-declined', { capabilities: ['files:read'] }, { dapp: NOTES }))).toEqual([
      'User',
      'settings',
      'Settings: Declined a request from Field Notes for files:read',
    ]);
  });

  test('a capability the dApp gave up is under the dApp’s name, with the actor of the visit it happened in', () => {
    const given = (extra) =>
      row('capability-relinquished', { capabilities: ['files:read'] }, { by: 'dapp', dapp: NOTES, ...extra });
    expect(read(given({ visitBy: 'user' }))).toEqual(['User', 'dapp', 'Field Notes: Gave up files:read']);
    expect(line(given({ visitBy: 'user' }))).toBe('User  Field Notes: Gave up files:read');
    expect(line(given({ visitBy: 'agent' }))).toBe('Agent  Field Notes: Gave up files:read');
    // An entry of a build that did not name its visit: the user's.
    expect(line(given({}))).toBe('User  Field Notes: Gave up files:read');
    expect(view.actorOf(given({ visitBy: 'dapp' }))).toBe('user');
  });

  test('Settings: notices the browser raised and the user’s answers', () => {
    const v = { fromVersion: '1.2.0', toVersion: '1.3.0' };
    const raised = (detail) => row('notice-raised', detail, { by: 'host', dapp: LEDGER });
    expect(read(raised({ kind: 'update', ...v }))).toEqual([
      'Browser',
      'settings',
      'Settings: Update waiting for Ledger Lite, v1.2.0 → v1.3.0',
    ]);
    expect(view.rowText(raised({ kind: 'update', ...v, rotated: true }))).toBe(
      'Settings: Update waiting for Ledger Lite, v1.2.0 → v1.3.0 (signing key rotated)'
    );
    expect(read(raised({ kind: 'missing' }))).toEqual([
      'Browser',
      'settings',
      'Settings: Found the manifest of Ledger Lite missing',
    ]);
    expect(view.rowText(raised({ kind: 'invalid' }))).toBe(
      'Settings: Found the manifest of Ledger Lite invalid'
    );
    expect(view.rowText(raised({ kind: 'key-change' }))).toBe(
      'Settings: Found the signing key of Ledger Lite changed'
    );
    expect(view.rowText(raised({ kind: 'a-kind-of-a-later-build' }))).toBe(
      'Settings: Raised a notice for Ledger Lite'
    );
    expect(read(row('update-approved', v, { dapp: LEDGER }))).toEqual([
      'User',
      'settings',
      'Settings: Approved the Ledger Lite update, v1.2.0 → v1.3.0',
    ]);
    expect(
      view.rowText(
        row('update-approved', { ...v, added: ['files:read'], removed: ['swarm:feeds'] }, { dapp: LEDGER })
      )
    ).toBe(
      'Settings: Approved the Ledger Lite update, v1.2.0 → v1.3.0; granted files:read; it no longer has swarm:feeds'
    );
    // §6.12: the release note the notice showed is kept on the approval, as
    // the author's words (in quotation marks, line breaks and all), with its address.
    const noted = row(
      'update-approved',
      { ...v, added: ['files:read'], releaseNote: { text: 'Fixes the export.\nSee <b>notes</b>.', url: 'https://example.org/n' } },
      { dapp: LEDGER }
    );
    expect(view.rowText(noted)).toBe(
      'Settings: Approved the Ledger Lite update, v1.2.0 → v1.3.0; granted files:read. From the author: “Fixes the export.\nSee <b>notes</b>.” (https://example.org/n)'
    );
    expect(
      view.rowText(row('update-approved', { ...v, releaseNote: { text: 'Small fixes.' } }, { dapp: LEDGER }))
    ).toBe('Settings: Approved the Ledger Lite update, v1.2.0 → v1.3.0. From the author: “Small fixes.”');
    expect(read(row('notice-declined', { kind: 'update', ...v }, { dapp: LEDGER }))).toEqual([
      'User',
      'settings',
      'Settings: Declined the Ledger Lite update, v1.2.0 → v1.3.0',
    ]);
    expect(view.rowText(row('notice-declined', { kind: 'missing' }, { dapp: LEDGER }))).toBe(
      'Settings: Closed a notice for Ledger Lite without an answer'
    );
    expect(view.rowText(row('notice-acknowledged', { kind: 'missing' }, { dapp: LEDGER }))).toBe(
      'Settings: Acknowledged the missing manifest of Ledger Lite'
    );
    expect(view.rowText(row('notice-acknowledged', { kind: 'invalid' }, { dapp: LEDGER }))).toBe(
      'Settings: Acknowledged the invalid manifest of Ledger Lite'
    );
    expect(read(row('rotation-accepted', undefined, { dapp: LEDGER }))).toEqual([
      'User',
      'settings',
      'Settings: Accepted the signing-key rotation of Ledger Lite',
    ]);
  });

  test('Settings: storage, the developer setting, a wallet, a provider control, the Agent control, a clear', () => {
    expect(read(row('allowance-changed', { from: GB, to: 2 * GB }, { dapp: NOTES }))).toEqual([
      'User',
      'settings',
      'Settings: Storage allowance set 1 GB → 2 GB for Field Notes',
    ]);
    expect(
      view.rowText(row('allowance-changed', { from: GB, to: 4 * GB, prompt: true }, { dapp: NOTES }))
    ).toBe('Settings: Storage allowance set 1 GB → 4 GB for Field Notes, from the storage prompt');
    expect(read(row('pool-cap-changed', { from: 8 * GB, to: 32 * GB }))).toEqual([
      'User',
      'settings',
      'Settings: Total dApp storage set 8 GB → 32 GB',
    ]);
    // A whole figure reads without its ".0"; any other keeps its decimal.
    expect(view.rowText(row('pool-cap-changed', { from: 8 * GB, to: 12.5 * GB }))).toBe(
      'Settings: Total dApp storage set 8 GB → 13 GB'
    );
    expect(view.rowText(row('allowance-changed', { from: 512 * 1024 ** 2, to: 1.5 * GB }, { dapp: NOTES }))).toBe(
      'Settings: Storage allowance set 512 MB → 1.5 GB for Field Notes'
    );
    expect(read(row('developer-setting', { on: true }))).toEqual([
      'User',
      'settings',
      'Settings: Development realm turned on',
    ]);
    expect(view.rowText(row('developer-setting', { on: false }))).toBe(
      'Settings: Development realm turned off'
    );
    expect(read(row('wallet-disconnected', undefined, { dapp: NOTES }))).toEqual([
      'User',
      'settings',
      'Settings: Disconnected the wallet from Field Notes',
    ]);
    const control = (action) =>
      row('provider-control', { provider: 'radicle', action, target: 'rad:z3gq' }, { dapp: NOTES });
    expect(read(control('unseed'))).toEqual(['User', 'settings', 'Settings: Unseeded rad:z3gq (Radicle) for Field Notes']);
    expect(view.rowText(control('delete'))).toBe('Settings: Deleted rad:z3gq (Radicle) for Field Notes');
    expect(view.rowText(control('pin'))).toBe('Settings: Used pin on rad:z3gq (Radicle) for Field Notes');
    expect(read(row('agent-control', { on: false }, { dapp: NOTES }))).toEqual([
      'User',
      'settings',
      'Settings: Freedom Agent control turned off for Field Notes',
    ]);
    expect(view.rowText(row('agent-control', { on: true }, { dapp: NOTES }))).toBe(
      'Settings: Freedom Agent control turned on for Field Notes'
    );
    expect(read(row('activity-cleared', undefined, { dapp: NOTES }))).toEqual([
      'User',
      'settings',
      'Settings: Cleared the activity list of Field Notes',
    ]);
    expect(read(row('log-cleared'))).toEqual(['User', 'settings', 'Settings: Cleared the log']);
  });

  test('Settings: Freedom Agent’s two switches are the user’s settings, not something the Agent did', () => {
    const sw = (which, on) => ({ kind: 'agent', event: 'switch', detail: { switch: which, on } });
    expect(read(sw('read', true))).toEqual([
      'User',
      'settings',
      'Settings: "Agent can read shared files" turned on',
    ]);
    expect(read(sw('read', false))).toEqual([
      'User',
      'settings',
      'Settings: "Agent can read shared files" turned off',
    ]);
    expect(read(sw('add', true))).toEqual([
      'User',
      'settings',
      'Settings: "Agent can add shared files" turned on',
    ]);
    expect(read(sw('add', false))).toEqual([
      'User',
      'settings',
      'Settings: "Agent can add shared files" turned off',
    ]);
  });

  test('Files: files added, deleted, re-marked, published and copied from the browser’s pages', () => {
    // A pick names the first file it added, and how many others.
    expect(read(row('files-added', { files: 1, bytes: 10, name: 'notes.md' }))).toEqual([
      'User',
      'files',
      'Files: Added notes.md',
    ]);
    expect(view.rowText(row('files-added', { files: 2, bytes: 10, name: 'notes.md' }))).toBe(
      'Files: Added notes.md and 1 more'
    );
    expect(view.rowText(row('files-added', { files: 4, bytes: 10, name: 'notes.md' }))).toBe(
      'Files: Added notes.md and 3 more'
    );
    // An entry an earlier log kept with no name reads as it did, folded or not.
    expect(read(row('files-added', { files: 2, bytes: 10 }))).toEqual(['User', 'files', 'Files: Added 2 files']);
    expect(view.rowText(row('files-added', { files: 1, bytes: 10 }))).toBe('Files: Added 1 file');
    expect(view.rowText(row('files-added', { files: 2, bytes: 30 }, { count: 3 }))).toBe(
      'Files: Added files (×3)'
    );
    expect(read(row('files-deleted', { files: 2 }, { dapp: NOTES }))).toEqual([
      'User',
      'files',
      'Files: Deleted 2 files from Field Notes',
    ]);
    expect(view.rowText(row('files-deleted', { files: 1 }))).toBe('Files: Deleted 1 file');
    expect(view.rowText(row('files-deleted', { files: 1 }, { count: 4, dapp: NOTES }))).toBe(
      'Files: Deleted files from Field Notes (×4)'
    );
    // A previous build's file is named as one, folded or not.
    expect(view.rowText(row('files-deleted', { files: 1, from: 'previous-build' }, { dapp: NOTES }))).toBe(
      'Files: Deleted 1 file from Field Notes (previous build)'
    );
    expect(
      view.rowText(row('files-deleted', { files: 1, from: 'previous-build' }, { count: 3, dapp: NOTES }))
    ).toBe('Files: Deleted files from Field Notes (previous build) (×3)');
    expect(read(row('files-deleted', { what: 'previous-identity' }))).toEqual([
      'User',
      'files',
      'Files: Deleted the files left by a previous identity',
    ]);
    expect(read(row('file-remarked', { name: 'day-3.md', mark: 'shared' }, { dapp: NOTES }))).toEqual([
      'User',
      'files',
      'Files: Marked day-3.md from Field Notes shared',
    ]);
    expect(view.rowText(row('file-remarked', { name: 'a.md', mark: 'private' }, { count: 3 }))).toBe(
      'Files: Re-marked files (×3)'
    );
    expect(read(row('file-published', { name: 'note.txt', provider: 'swarm' }, { dapp: NOTES }))).toEqual([
      'User',
      'files',
      'Files: Published note.txt from Field Notes to Swarm',
    ]);
    expect(view.rowText(row('file-published', {}))).toBe('Files: Published a file to Swarm');
    expect(read(row('file-copied', { name: 'p.txt', size: 4710, mark: 'private' }))).toEqual([
      'User',
      'files',
      'Files: Copied p.txt (private, 4.6 KB)',
    ]);
    expect(view.rowText(row('file-copied', { name: 'p.txt' }, { dapp: NOTES }))).toBe(
      'Files: Copied p.txt from Field Notes'
    );
  });

  test('Files: a file copied to Shared, an entry deleted from a node (freedom://files)', () => {
    const copied = (from, extra) => read(row('file-copied-to-shared', { name: 'journal.md', size: 13, from }, extra));
    expect(copied('private', { dapp: NOTES })).toEqual([
      'User',
      'files',
      'Files: Copied journal.md from Field Notes to Shared',
    ]);
    expect(copied('previous-build', { dapp: NOTES })[2]).toBe(
      'Files: Copied journal.md from Field Notes (previous build) to Shared'
    );
    // The dApp is no longer added: the entry names no one.
    expect(copied('previous-build')[2]).toBe('Files: Copied journal.md (previous build) to Shared');
    expect(copied('swarm')[2]).toBe('Files: Copied journal.md from Swarm to Shared');
    expect(view.rowText(row('file-copied-to-shared', {}))).toBe('Files: Copied a file to Shared');
    expect(read(row('node-entry-deleted', { provider: 'swarm', name: 'zine.pdf' }))).toEqual([
      'User',
      'files',
      'Files: Deleted zine.pdf from the Swarm node',
    ]);
    expect(view.rowText(row('node-entry-deleted', { provider: 'radicle', name: 'rad:z1' }))).toBe(
      'Files: Deleted rad:z1 from the Radicle node'
    );
  });

  test('Files: data exported, development data wiped', () => {
    const exported = (what, dapp) => read(row('data-exported', { what }, dapp ? { dapp } : {}));
    expect(exported('dapp', NOTES)).toEqual(['User', 'files', 'Files: Exported the data of Field Notes']);
    expect(exported('files')).toEqual(['User', 'files', 'Files: Exported files']);
    expect(exported('log')).toEqual(['User', 'files', 'Files: Exported the log']);
    expect(exported(undefined)).toEqual(['User', 'files', 'Files: Exported data']);
    expect(read(row('dev-wiped', { dapps: 2 }))).toEqual(['User', 'files', 'Files: Wiped development data']);
  });

  test('Safe: everything done to a Safe from the browser’s pages, the Safe named by its dApp in the possessive', () => {
    expect(read(copied)).toEqual(['User', 'safe', "Safe: Value copied from Field Notes' safe (41 B)"]);
    expect(view.rowText({ ...copied, detail: { kind: 'json' } })).toBe("Safe: Value copied from Field Notes' safe");
    const deleted = (what) => read(row('safe-deleted', { what }, { dapp: NOTES }));
    expect(deleted('value')).toEqual(['User', 'safe', "Safe: Value deleted from Field Notes' safe"]);
    expect(deleted('all')).toEqual(['User', 'safe', "Safe: Field Notes' safe emptied"]);
    expect(deleted('previous-build')).toEqual(['User', 'safe', "Safe: Field Notes' previous-build safe deleted"]);
    expect(deleted('previous-identity')).toEqual([
      'User',
      'safe',
      "Safe: Field Notes' previous-identity safe deleted",
    ]);
    expect(deleted(undefined)).toEqual(['User', 'safe', "Safe: Data deleted from Field Notes' safe"]);
    const exported = (what) => read(row('data-exported', { what }, { dapp: NOTES }));
    expect(exported('safe')).toEqual(['User', 'safe', "Safe: Field Notes' safe exported"]);
    expect(exported('held-safe')).toEqual(['User', 'safe', "Safe: Field Notes' previous-build safe exported"]);
  });

  test('the possessive: ’s after a name that does not end in s, a bare ’ after one that does', () => {
    const emptied = (dapp) => view.rowText(row('safe-deleted', { what: 'all' }, { dapp }));
    expect(emptied(NOTES)).toBe("Safe: Field Notes' safe emptied");
    expect(emptied(RADIO)).toBe("Safe: Swarm Radio's safe emptied");
    expect(emptied(LEDGER)).toBe("Safe: Ledger Lite's safe emptied");
    expect(emptied({ key: 'atlas.eth', name: 'Atlas' })).toBe("Safe: Atlas' safe emptied");
    expect(emptied({ key: 'ens.eth', name: 'ENS' })).toBe("Safe: ENS' safe emptied");
    // A dApp with no name is named by its key.
    expect(emptied({ key: 'radio.eth' })).toBe("Safe: radio.eth's safe emptied");
    expect(view.rowText(row('safe-copied', { size: 41 }, { dapp: RADIO }))).toBe(
      "Safe: Value copied from Swarm Radio's safe (41 B)"
    );
    // An entry that names no dApp.
    expect(view.rowText(row('safe-copied', { size: 41 }))).toBe("Safe: Value copied from a dApp's safe (41 B)");
    expect(emptied(undefined)).toBe("Safe: A dApp's safe emptied");
  });

  test('a dev or a removed dApp’s Safe: (DEV) and (removed) come after the word "safe"', () => {
    const gone = { ...NOTES, added: false };
    const goneLab = { ...LAB, added: false };
    expect(view.rowText(row('safe-copied', { size: 41 }, { dapp: LAB }))).toBe(
      "Safe: Value copied from Prompt lab's safe (DEV) (41 B)"
    );
    expect(view.rowText(row('safe-copied', { size: 41 }, { dapp: gone }))).toBe(
      "Safe: Value copied from Field Notes' safe (removed) (41 B)"
    );
    expect(view.rowText(row('safe-copied', { size: 41 }, { dapp: goneLab }))).toBe(
      "Safe: Value copied from Prompt lab's safe (DEV) (removed) (41 B)"
    );
    expect(view.rowText(row('safe-deleted', { what: 'value' }, { dapp: LAB }))).toBe(
      "Safe: Value deleted from Prompt lab's safe (DEV)"
    );
    expect(view.rowText(row('safe-deleted', { what: 'all' }, { dapp: LAB }))).toBe(
      "Safe: Prompt lab's safe (DEV) emptied"
    );
    expect(view.rowText(row('safe-deleted', { what: 'all' }, { dapp: gone }))).toBe(
      "Safe: Field Notes' safe (removed) emptied"
    );
    expect(view.rowText(row('safe-deleted', { what: 'previous-build' }, { dapp: LAB }))).toBe(
      "Safe: Prompt lab's previous-build safe (DEV) deleted"
    );
    expect(view.rowText(row('data-exported', { what: 'safe' }, { dapp: LAB }))).toBe(
      "Safe: Prompt lab's safe (DEV) exported"
    );
    expect(view.rowText(row('data-exported', { what: 'held-safe' }, { dapp: gone }))).toBe(
      "Safe: Field Notes' previous-build safe (removed) exported"
    );
  });

  test('a dApp’s own row: a visit under the dApp’s name, with its calls and its times', () => {
    expect(read(visit)).toEqual(['User', 'dapp', 'Field Notes: 21 calls, 14:02 to now']);
    const end = new Date(2026, 10, 26, 14, 31).getTime();
    expect(view.rowText({ ...visit, end, actions: 1 })).toBe('Field Notes: 1 call, 14:02 to 14:31');
    // A call from a dApp that never connected is a visit of one moment.
    expect(view.rowText({ ...visit, end: visit.time, actions: 1 })).toBe('Field Notes: 1 call, 14:02');
    expect(view.rowText({ ...visit, folded: true, visits: 3 })).toBe(
      'Field Notes: 3 more visits, 21 calls, 14:02 to now'
    );
    // A dApp's own details page: every row is its own, so the label is "Visit".
    const today = { ...visit, time: new Date().setHours(14, 2, 0, 0) };
    expect(view.rowText(today, { visitWord: 'Visit', withDay: true })).toBe('Visit: 21 calls, today, 14:02 to now');
    expect(line(today, { visitWord: 'Visit', withDay: true })).toBe('User  Visit: 21 calls, today, 14:02 to now');
    expect(line({ ...today, by: 'agent' }, { visitWord: 'Visit', withDay: true })).toBe(
      'Agent  Visit: 21 calls, today, 14:02 to now'
    );
    expect(view.typeOf(today)).toBe('dapp');
  });

  test('a visit’s actor is whoever was using the dApp: the user, or the Agent on a tab it held; never the dApp', () => {
    expect(view.actorOf(visit)).toBe('user');
    expect(read({ ...visit, by: 'agent' })).toEqual(['Agent', 'dapp', 'Field Notes: 21 calls, 14:02 to now']);
    // A visit main sent without saying (an older build's list): the user's.
    const unsaid = { ...visit };
    delete unsaid.by;
    expect(view.actorOf(unsaid)).toBe('user');
    expect(view.actorOf({ ...visit, by: 'dapp' })).toBe('user');
    // The row the Agent's custody makes of the same tab is the Agent's, under the dApp's name.
    expect(read({ kind: 'agent-custody', dapp: NOTES, entries: [] })).toEqual([
      'Agent',
      'dapp',
      'Field Notes: Held the tab, 0 prompts answered',
    ]);
  });

  test('Agent rows: what Freedom Agent did is a Files row; a tab it held is under the dApp’s name', () => {
    expect(read(conversation)).toEqual(['Agent', 'files', 'Files: Read 3 shared files']);
    const mixed = {
      kind: 'agent-conversation',
      entries: [
        { type: 'agent', event: 'read', name: 'a.md' },
        { type: 'agent', event: 'added', name: 'b.md' },
        { type: 'agent', event: 'listed', count: 2, detail: { patterns: ['text/*'], files: 4 } },
      ],
    };
    expect(read(mixed)).toEqual([
      'Agent',
      'files',
      'Files: Read 1 shared file, added 1 shared file, listed shared files (×2)',
    ]);
    const only = (event, extra = {}) =>
      view.rowText({ kind: 'agent-conversation', entries: [{ type: 'agent', event, ...extra }] });
    expect(only('added')).toBe('Files: Added 1 shared file');
    expect(only('listed')).toBe('Files: Listed shared files');
    expect(only('something', { count: 2 })).toBe('Files: 2 other actions');
    expect(view.rowText({ kind: 'agent-conversation', entries: [] })).toBe('Files: No file actions');
    const custody = {
      kind: 'agent-custody',
      dapp: NOTES,
      entries: [
        { type: 'agent', event: 'safe-read' },
        { type: 'agent', event: 'safe-read' },
      ],
    };
    expect(read(custody)).toEqual(['Agent', 'dapp', 'Field Notes: Held the tab, 2 prompts answered']);
    expect(line(custody)).toBe('Agent  Field Notes: Held the tab, 2 prompts answered');
    expect(view.rowText({ ...custody, dapp: LAB, entries: [custody.entries[0]] })).toBe(
      'Prompt lab (DEV): Held the tab, 1 prompt answered'
    );
    // Any other entry of the Agent's is the Agent's, under Files: there is no Agent label.
    expect(read({ kind: 'agent', event: 'something' })).toEqual(['Agent', 'files', 'Files: something']);
  });

  test('an entry that does not say who acted takes the likely actor of its event', () => {
    const bare = (event, extra = {}) => ({ kind: 'change', event, detail: {}, dapp: NOTES, ...extra });
    // A notice raised is the browser's; a relinquished capability is under the
    // dApp's name, and the user's when nothing says whose visit it was.
    expect(view.actorOf(bare('notice-raised'))).toBe('browser');
    expect(view.actorOf(bare('capability-relinquished'))).toBe('user');
    expect(read(bare('capability-relinquished', { detail: { capabilities: ['files:read'] } }))).toEqual([
      'User',
      'dapp',
      'Field Notes: Gave up files:read',
    ]);
    expect(view.actorOf(bare('capability-relinquished', { visitBy: 'agent' }))).toBe('agent');
    // Everything else a person does on the browser's surfaces is the user's.
    for (const event of ['dapp-paused', 'file-copied', 'log-cleared', 'agent-control', 'an-event-of-a-later-build'])
      expect(view.actorOf(bare(event))).toBe('user');
    expect(read(bare('an-event-of-a-later-build'))).toEqual([
      'User',
      'settings',
      'Settings: an-event-of-a-later-build',
    ]);
    // An older lock entry names no one: the idle timer is the likely one, and it is not said to be.
    expect(read({ kind: 'session', event: 'locked' })).toEqual(['Browser', 'session', 'Session: Identity locked']);
    expect(view.actorOf({ kind: 'session', event: 'unlocked' })).toBe('user');
    // What the entry says wins over the event's likely actor.
    expect(view.actorOf(bare('notice-raised', { by: 'user' }))).toBe('user');
    expect(view.actorOf(bare('dapp-paused', { by: 'host' }))).toBe('browser');
    // Whatever a dApp did itself is its own row, under its name, by whoever was using it.
    expect(read(bare('an-event-of-a-later-build', { by: 'dapp' }))).toEqual([
      'User',
      'dapp',
      'Field Notes: an-event-of-a-later-build',
    ]);
    expect(view.actorWord(bare('an-event-of-a-later-build', { by: 'dapp', visitBy: 'agent' }))).toBe('Agent');
  });

  test('the three actors, and only those, lead a line: there is no dApp actor', () => {
    expect(view.actorWord(change)).toBe('User');
    expect(view.actorWord(conversation)).toBe('Agent');
    expect(view.actorWord(session)).toBe('Browser');
    expect(view.actorWord(visit)).toBe('User');
    const every = [
      ...rows,
      row('dapp-added', { capabilities: ['files:own'] }, { dapp: NOTES }),
      row('capability-relinquished', { capabilities: ['files:read'] }, { by: 'dapp', dapp: NOTES }),
      row('capability-relinquished', { capabilities: ['files:read'] }, { by: 'dapp', visitBy: 'agent', dapp: NOTES }),
      { ...visit, by: 'agent' },
      row('files-added', { files: 1 }),
      row('safe-deleted', { what: 'all' }, { dapp: NOTES }),
      row('log-cleared'),
      { kind: 'agent-custody', dapp: NOTES, entries: [] },
    ];
    for (const r of every) {
      expect(['User', 'Agent', 'Browser']).toContain(view.actorWord(r));
      expect(['user', 'agent', 'browser']).toContain(view.actorOf(r));
      expect(['session', 'settings', 'files', 'safe', 'dapp']).toContain(view.typeOf(r));
      // No line has a type column, names an "agent" or a "change" label, or ends with "· you".
      expect(view.rowText(r)).toMatch(/^(Session|Settings|Files|Safe|Field Notes|Ledger Lite): [A-Z0-9"]/);
      expect(view.rowText(r)).not.toMatch(/· you$/);
    }
  });

  test('a dev: dApp’s name is followed by (DEV), as label and as object; a removed dApp says so', () => {
    expect(view.rowText({ ...visit, dapp: LAB })).toBe('Prompt lab (DEV): 21 calls, 14:02 to now');
    expect(view.rowText(row('dapp-paused', undefined, { dapp: LAB }))).toBe('Settings: Paused Prompt lab (DEV)');
    expect(view.rowText({ ...change, dapp: LAB })).toBe(
      'Settings: Approved the Prompt lab (DEV) update, v1.2.0 → v1.3.0'
    );
    // The key says it too, where main did not send the realm.
    expect(view.rowText(row('dapp-paused', undefined, { dapp: { key: 'dev:lab:3000', name: 'Prompt lab' } }))).toBe(
      'Settings: Paused Prompt lab (DEV)'
    );
    expect(view.rowText(row('dapp-paused', undefined, { dapp: NOTES }))).not.toContain('(DEV)');
    const gone = { ...RADIO, added: false };
    expect(view.rowText(row('dapp-paused', undefined, { dapp: gone }))).toBe(
      'Settings: Paused Swarm Radio (removed)'
    );
    expect(view.rowText({ ...visit, dapp: { ...LAB, added: false } })).toBe(
      'Prompt lab (DEV) (removed): 21 calls, 14:02 to now'
    );
    expect(
      view.rowText(row('capability-relinquished', { capabilities: ['files:read'] }, { by: 'dapp', dapp: gone }))
    ).toBe('Swarm Radio (removed): Gave up files:read');
    // The row that says it was removed does not say it twice.
    expect(view.rowText(row('dapp-removed', { shared: 'kept' }, { dapp: gone }))).toBe(
      'Swarm Radio: Removed; its shared files were kept'
    );
    expect(view.rowText(row('dapp-removed', { shared: 'kept' }, { dapp: { ...LAB, added: false } }))).toBe(
      'Prompt lab (DEV): Removed; its shared files were kept'
    );
  });

  test('a file named in a line longer than 32 characters is cut to its first 31 and "…"', () => {
    const long = 'a-very-long-file-name-for-the-log.txt'; // 37 characters
    const at32 = 'exactly-thirty-two-characters.md'; // 32
    expect(at32).toHaveLength(32);
    const cut = `${long.slice(0, 31)}…`;
    expect(view.rowText(row('files-added', { files: 1, name: long }))).toBe(`Files: Added ${cut}`);
    expect(view.rowText(row('files-added', { files: 3, name: long }))).toBe(`Files: Added ${cut} and 2 more`);
    expect(view.rowText(row('files-added', { files: 1, name: at32 }))).toBe(`Files: Added ${at32}`);
    expect(view.rowText(row('file-copied', { name: long, mark: 'shared', size: 10 }, { dapp: NOTES }))).toBe(
      `Files: Copied ${cut} from Field Notes (shared, 10 B)`
    );
    expect(view.rowText(row('file-copied-to-shared', { name: long, from: 'swarm' }))).toBe(
      `Files: Copied ${cut} from Swarm to Shared`
    );
    expect(view.rowText(row('file-published', { name: long, provider: 'swarm' }, { dapp: NOTES }))).toBe(
      `Files: Published ${cut} from Field Notes to Swarm`
    );
    expect(view.rowText(row('file-remarked', { name: long, mark: 'private' }, { dapp: NOTES }))).toBe(
      `Files: Marked ${cut} from Field Notes private`
    );
    // The search finds a cut name by the whole of it.
    expect(view.rowMatches(row('files-added', { files: 1, name: long }), { search: 'for-the-log.txt' })).toBe(true);
  });
});

describe('the drawn row: two columns, and only the label, (DEV) and a bad outcome coloured', () => {
  // The least of a document the view needs: elements that keep their class,
  // their children and their text.
  class FakeNode {
    constructor(tag) {
      this.tag = tag;
      this.className = '';
      this.dataset = {};
      this.children = [];
      this.attrs = {};
      this.listeners = [];
      this.own = '';
    }
    appendChild(n) {
      this.children.push(n);
      return n;
    }
    append(...nodes) {
      this.children.push(...nodes);
    }
    get firstChild() {
      return this.children[0];
    }
    get childElementCount() {
      return this.children.filter((c) => c.tag !== '#text').length;
    }
    get textContent() {
      return this.own + this.children.map((c) => c.textContent).join('');
    }
    set textContent(text) {
      this.own = text;
      this.children = [];
    }
    setAttribute(name, value) {
      this.attrs[name] = value;
    }
    getAttribute(name) {
      return this.attrs[name];
    }
    addEventListener(_event, fn) {
      this.listeners.push(fn);
    }
    click() {
      for (const fn of this.listeners) fn();
    }
    /** Every descendant with the class, in order. */
    all(cls) {
      const out = [];
      for (const c of this.children) {
        if (c.className.split(' ').includes(cls)) out.push(c);
        out.push(...c.all(cls));
      }
      return out;
    }
  }
  beforeAll(() => {
    global.document = {
      createElement: (tag) => new FakeNode(tag),
      createTextNode: (text) => Object.assign(new FakeNode('#text'), { own: text }),
    };
  });
  afterAll(() => {
    delete global.document;
  });

  const texts = (node, cls) => node.all(cls).map((n) => n.textContent);
  /** The classes of a row's second column, in order, with the plain text between them as ''. */
  const shape = (li) => li.all('dlog-what')[0].children.map((c) => c.className);

  test('the time’s tooltip is the moment whole; a line of another day than its session’s is marked for its wider column', () => {
    const at = (d, h, m) => new Date(2026, 10, d, h, m).getTime();
    const line = (time) =>
      view.rowElement(row('dapp-paused', undefined, { dapp: RADIO, time }), { sessionStart: at(4, 23, 50) });
    const same = line(at(4, 23, 58));
    expect(same.all('dlog-time')[0].textContent).toBe('23:58');
    expect(same.all('dlog-time')[0].title).toBe('4 Nov 2026 23:58');
    expect(same.dataset.day).toBeUndefined();
    const next = line(at(5, 0, 12));
    expect(next.all('dlog-time')[0].textContent).toBe('5 Nov, 00:12');
    expect(next.all('dlog-time')[0].title).toBe('5 Nov 2026 00:12');
    expect(next.dataset.day).toBe('other');
  });

  test('a cut file name has the whole name for its tooltip; a short one has none', () => {
    const long = 'a-very-long-file-name-for-the-log.txt';
    const cut = view.rowElement(row('files-added', { files: 2, name: long }));
    const [name] = cut.all('dlog-file');
    expect(name.textContent).toBe(`${long.slice(0, 31)}…`);
    expect(name.title).toBe(long);
    expect(cut.all('dlog-what')[0].textContent).toBe(`Files: Added ${long.slice(0, 31)}… and 1 more`);
    const [whole] = view.rowElement(row('files-added', { files: 1, name: 'notes.md' })).all('dlog-file');
    expect(whole.textContent).toBe('notes.md');
    expect(whole.title).toBeUndefined();
  });

  test('a dApp added or removed: its name is the label, in the dApp colour, with its marks', () => {
    const li = view.rowElement(row('dapp-added', { capabilities: ['files:own'] }, { dapp: LAB }));
    expect(li.dataset.type).toBe('dapp');
    expect(li.all('dlog-actor')[0].textContent).toBe('User');
    expect(texts(li, 'dlog-label')).toEqual(['Prompt lab']);
    expect(texts(li, 'dlog-dev')).toEqual(['(DEV)']);
    expect(li.all('dlog-what')[0].textContent).toBe('Prompt lab (DEV): Added with files:own');
  });

  test('column 1 is the time and the actor; column 2 the label, a colon and the action', () => {
    const li = view.rowElement(row('dapp-paused', undefined, { dapp: RADIO, time: new Date(2026, 11, 1, 14, 40).getTime() }));
    const head = li.children[0];
    expect(head.tag).toBe('div');
    expect(head.children.map((c) => c.className)).toEqual(['dlog-time', 'dlog-actor', 'dlog-what']);
    expect(head.children.map((c) => c.textContent)).toEqual(['14:40', 'User', 'Settings: Paused Swarm Radio']);
    // No type column.
    expect(li.all('dlog-type')).toHaveLength(0);
    expect(li.all('dlog-who')).toHaveLength(0);
    expect(li.dataset).toMatchObject({ type: 'settings', actor: 'user', kind: 'change', dapp: 'radio.eth' });
    // The label alone is in the label's class; the colon and the action are not.
    expect(shape(li)).toEqual(['dlog-label', '', 'dlog-text']);
    expect(texts(li, 'dlog-label')).toEqual(['Settings']);
    expect(texts(li, 'dlog-text')).toEqual(['Paused Swarm Radio']);
    // The dApp named in the action is plain: its name is no label.
    expect(li.all('dlog-name').map((n) => n.className)).toEqual(['dlog-name']);
  });

  test('every row’s drawn text is its actor’s word and its line', () => {
    const every = [
      ...rows,
      row('capability-relinquished', { capabilities: ['files:read'] }, { by: 'dapp', dapp: { ...LAB, added: false } }),
      { ...visit, by: 'agent' },
      row('safe-copied', { size: 41 }, { dapp: { ...LAB, added: false } }),
      row('safe-deleted', { what: 'all' }, { dapp: NOTES }),
      { kind: 'agent-custody', dapp: LAB, entries: [{ type: 'agent', event: 'safe-read' }] },
    ];
    for (const r of every) {
      const li = view.rowElement(r);
      const [, actor, what] = li.children[0].children;
      expect(actor.textContent).toBe(view.actorWord(r));
      expect(what.textContent.replace(/^▸ /, '')).toBe(view.rowText(r));
      expect(texts(li, 'dlog-label')).toHaveLength(1);
    }
  });

  test('a dApp’s own row: the marker, then its name as the label, (DEV) and (removed) after it', () => {
    const li = view.rowElement({ ...visit, dapp: { ...LAB, added: false } });
    const head = li.children[0];
    expect(head.tag).toBe('button');
    expect(head.children[1].textContent).toBe('User');
    expect(head.children[2].textContent).toBe('▸ Prompt lab (DEV) (removed): 21 calls, 14:02 to now');
    expect(shape(li)).toEqual(['dlog-marker', '', 'dlog-label dlog-name', '', 'dlog-dev', '', 'dlog-dim', '', 'dlog-text', '', 'dlog-dim']);
    expect(texts(li, 'dlog-label')).toEqual(['Prompt lab']);
    expect(texts(li, 'dlog-dev')).toEqual(['(DEV)']);
    expect(texts(li, 'dlog-dim')).toEqual(['(removed)', '14:02 to now']);
    expect(li.dataset).toMatchObject({ type: 'dapp', actor: 'user', kind: 'visit' });
    // A visit on a tab the Agent held: the same line, by Agent.
    const held = view.rowElement({ ...visit, by: 'agent' });
    expect(held.children[0].children[1].textContent).toBe('Agent');
    expect(held.dataset).toMatchObject({ type: 'dapp', actor: 'agent' });
    expect(texts(held, 'dlog-label')).toEqual(['Field Notes']);
    // On the dApp's details page the label is the word "Visit", in the same class.
    const own = view.rowElement(visit, { visitWord: 'Visit' });
    expect(texts(own, 'dlog-label')).toEqual(['Visit']);
    expect(own.children[0].children[1].textContent).toBe('User');
    expect(own.dataset.type).toBe('dapp');
    const heldOwn = view.rowElement({ ...visit, by: 'agent' }, { visitWord: 'Visit' });
    expect(heldOwn.children[0].children[1].textContent).toBe('Agent');
  });

  test('a Safe row: the possessive is one name, and (DEV) follows the word "safe" in its own class', () => {
    const li = view.rowElement(row('safe-copied', { size: 41 }, { dapp: LAB }));
    expect(li.dataset).toMatchObject({ type: 'safe', actor: 'user' });
    expect(texts(li, 'dlog-label')).toEqual(['Safe']);
    const text = li.all('dlog-text')[0];
    expect(text.textContent).toBe("Value copied from Prompt lab's safe (DEV) (41 B)");
    expect(text.children.map((c) => [c.className, c.textContent])).toEqual([
      ['', 'Value copied from '],
      ['dlog-name', "Prompt lab's"],
      ['', ' safe'],
      ['', ' '],
      ['dlog-dev', '(DEV)'],
      ['', ' (41 B)'],
    ]);
  });

  test('an Agent row opens to its lines, which keep their form; refused and failed are the bad ones', () => {
    const li = view.rowElement(conversation);
    const [head, detail] = li.children;
    expect(head.children.map((c) => c.textContent)).toEqual([
      view.fmtClock(conversation.time),
      'Agent',
      '▸ Files: Read 3 shared files',
    ]);
    expect(li.dataset).toMatchObject({ type: 'files', actor: 'agent' });
    head.click();
    expect(head.children[2].textContent).toBe('▾ Files: Read 3 shared files');
    expect(texts(detail, 'dlog-entry')).toEqual(['read ×2 atlas.eth/a.md', 'read atlas.eth/b.md']);
    const opened = view.rowElement(visit, { expanded: () => true });
    expect(texts(opened, 'dlog-entry')).toEqual([
      'files_write ×2 trip/day-3.md · private',
      'swarm_writeFeedEntry journal · refused',
      'swarm_publishData s.json · auto-approved',
    ]);
    expect(texts(opened, 'dlog-bad')).toEqual(['refused']);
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

describe('one form of date and time (SPEC §10; `format.time`)', () => {
  const at = (month, d, h, m) => new Date(2026, month, d, h, m).getTime();
  test('the day, the month’s first three letters, the year and the 24-hour clock, whatever the system’s language', () => {
    expect(view.fmtDateTime(at(10, 2, 9, 30))).toBe('2 Nov 2026 09:30');
    expect(view.fmtDateTime(at(8, 14, 0, 5))).toBe('14 Sep 2026 00:05');
    expect(view.fmtDateTime(at(5, 30, 23, 59))).toBe('30 Jun 2026 23:59');
    expect(view.fmtDateTime(0)).toBe('');
    expect(view.fmtClock(at(10, 2, 9, 3))).toBe('09:03');
  });

  test('a line has its time alone; a line of another day than its session’s has the day and month before it', () => {
    const start = at(10, 4, 23, 50);
    expect(view.fmtLineTime(at(10, 4, 23, 58), start)).toBe('23:58');
    expect(view.fmtLineTime(at(10, 5, 0, 12), start)).toBe('5 Nov, 00:12');
    // No session to compare with (a details page's list): the time alone.
    expect(view.fmtLineTime(at(10, 5, 0, 12))).toBe('00:12');
  });
});

describe('the session log page’s filters', () => {
  test('no filter, and an empty search, pass every row', () => {
    expect(ids(null)).toEqual(['v1', 'e2', 'e3', 'e4', 'e5', 'g1']);
    expect(ids({ type: '', who: '', search: '   ' })).toHaveLength(6);
  });

  test('by type, which is the label: Session, Settings, Files, Safe, dApp', () => {
    expect(ids({ type: 'session' })).toEqual(['e4']);
    // An update approved, and the Agent's switch the user turned on.
    expect(ids({ type: 'settings' })).toEqual(['e2', 'e3']);
    // What the Agent itself did is found under Files; its switch is not among it.
    expect(ids({ type: 'files' })).toEqual(['g1']);
    expect(ids({ type: 'safe' })).toEqual(['e5']);
    expect(ids({ type: 'dapp' })).toEqual(['v1']);
    // There is no Agent choice, and no "change".
    expect(ids({ type: 'agent' })).toEqual([]);
    expect(ids({ type: 'change' })).toEqual([]);
  });

  test('dApp is every row labelled with a dApp’s name: a visit, a capability given up, a tab the Agent held', () => {
    const own = [
      visit,
      { ...row('capability-relinquished', { capabilities: ['files:read'] }, { by: 'dapp', dapp: NOTES }), id: 'r1' },
      { kind: 'agent-custody', id: 'c1', dapp: NOTES, entries: [{ type: 'agent', event: 'safe-read' }] },
      { ...row('dapp-paused', undefined, { dapp: NOTES }), id: 'p1' },
      conversation,
    ];
    const of = (filter) => own.filter((r) => view.rowMatches(r, filter)).map((r) => r.id);
    expect(of({ type: 'dapp' })).toEqual(['v1', 'r1', 'c1']);
    // A row that only names a dApp as its object is not the dApp's own.
    expect(of({ type: 'settings' })).toEqual(['p1']);
    expect(of({ type: 'files' })).toEqual(['g1']);
    // With Who: the dApp's rows the user was behind, and the one the Agent was.
    expect(of({ type: 'dapp', who: 'user' })).toEqual(['v1', 'r1']);
    expect(of({ type: 'dapp', who: 'agent' })).toEqual(['c1']);
  });

  test('by who acted: User, Agent, Browser', () => {
    expect(ids({ who: 'user' })).toEqual(['v1', 'e2', 'e3', 'e5']);
    // What the Agent did; its switch is the user's.
    expect(ids({ who: 'agent' })).toEqual(['g1']);
    expect(ids({ who: 'browser' })).toEqual(['e4']);
    // No dApp is an actor.
    expect(ids({ who: 'dapp' })).toEqual([]);
    // A visit on a tab the Agent held is found under Agent, and not under User.
    const held = { ...visit, id: 'v2', by: 'agent' };
    expect(view.rowMatches(held, { who: 'agent' })).toBe(true);
    expect(view.rowMatches(held, { who: 'user' })).toBe(false);
    expect(view.rowMatches(held, { who: 'agent', type: 'dapp', search: 'field notes' })).toBe(true);
  });

  test('there is no provider filter: a row is not left out for the providers of its entries', () => {
    expect(ids({ provider: 'swarm' })).toHaveLength(6);
    expect(ids({ provider: 'radicle' })).toHaveLength(6);
  });

  test('the search matches the dApp’s name and its key, whatever the case', () => {
    expect(ids({ search: 'field notes' })).toEqual(['v1', 'e5']);
    expect(ids({ search: 'FIELDNOTES.eth' })).toEqual(['v1', 'e5']);
    expect(ids({ search: 'ledger' })).toEqual(['e2']);
    expect(ids({ search: 'ledger.eth' })).toEqual(['e2']);
  });

  test('the search matches a row’s own line, its actor’s word and its label, and its entries’ lines', () => {
    // What a line says, in the words the log shows.
    expect(ids({ search: 'v1.2.0' })).toEqual(['e2']);
    expect(ids({ search: 'identity locked' })).toEqual(['e4']);
    expect(ids({ search: '15 min idle' })).toEqual(['e4']);
    expect(ids({ search: 'agent can read shared files' })).toEqual(['e3']);
    // The actor's word, whatever the case.
    expect(ids({ search: 'browser' })).toEqual(['e4']);
    expect(ids({ search: 'user' })).toEqual(['v1', 'e2', 'e3', 'e5']);
    expect(ids({ search: 'User' })).toEqual(['v1', 'e2', 'e3', 'e5']);
    // "dapp" is no actor's word: it finds only a line that says it.
    expect(ids({ search: 'dapp' })).toEqual([]);
    expect(view.rowMatches(row('pool-cap-changed', { from: 8 * GB, to: 32 * GB }), { search: 'dapp' })).toBe(true);
    // "agent" is the actor of what the Agent did, and a word of its switch's line.
    expect(ids({ search: 'agent' })).toEqual(['e3', 'g1']);
    expect(view.rowSearchText(conversation)).toBe('agent files: read 3 shared files read atlas.eth a.md read atlas.eth b.md');
    // The label's word.
    expect(ids({ search: 'settings:' })).toEqual(['e2', 'e3']);
    expect(ids({ search: 'safe:' })).toEqual(['e5']);
    expect(ids({ search: "notes' safe" })).toEqual(['e5']);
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
    expect(ids({ search: 'field', type: 'safe' })).toEqual(['e5']);
    expect(ids({ search: 'field', type: 'files' })).toEqual([]);
    expect(ids({ search: 'agent', type: 'files' })).toEqual(['g1']);
    expect(ids({ search: 'field', who: 'user' })).toEqual(['v1', 'e5']);
    expect(ids({ search: 'field', who: 'user', type: 'safe' })).toEqual(['e5']);
    expect(ids({ search: 'field', who: 'agent' })).toEqual([]);
    expect(ids({ type: 'settings', who: 'browser' })).toEqual([]);
    expect(ids({ type: 'session', who: 'browser' })).toEqual(['e4']);
  });
});
