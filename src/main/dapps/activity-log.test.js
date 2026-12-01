const path = require('path');
const fs = require('fs');
const os = require('os');

jest.mock('electron', () => ({
  app: { getPath: jest.fn(), isPackaged: false },
}));

const { app } = require('electron');
const identityKeys = require('./identity-keys');
const activity = require('./activity-log');

const OPEN = { exists: true, sealed: false, locked: false };
const NOTES = { key: 'name.eth', name: 'Notes', version: '1.0.0' };
const DEV = { key: 'dev:lab:8080', name: 'Lab', version: '0.1.0' };

let tmpDir;
beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dapp-log-'));
  app.getPath.mockReturnValue(tmpDir);
  identityKeys._reset();
  identityKeys._setForTests(OPEN);
  activity._reset();
});
afterEach(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

/** Every session file on disk, as paths. */
const files = () => {
  const out = [];
  const root = path.join(tmpDir, 'dapp-log');
  try {
    for (const id of fs.readdirSync(root))
      for (const f of fs.readdirSync(path.join(root, id))) out.push(path.join(root, id, f));
  } catch {
    /* no store yet */
  }
  return out;
};
const write = (name, extra = {}) => ({
  provider: 'files',
  action: 'files_write',
  via: 'grant',
  target: name,
  size: 10,
  ...extra,
});
const rowsOf = (kind) => activity.currentSession().rows.filter((r) => r.kind === kind);

test('the store is encrypted under the files key: no name is on disk in clear (§6.12, §8.1)', () => {
  const v = activity.openVisit(NOTES);
  activity.recordCall(NOTES, v, write('secret-plan.txt', { detail: { mark: 'private' } }));
  activity.flush();
  const [file] = files();
  expect(file).toBeDefined();
  const enc = fs.readFileSync(file, 'latin1');
  expect(enc).not.toContain('secret-plan');
  expect(enc).not.toContain('name.eth');
  // A later launch reads it back as an earlier session.
  activity._reset();
  expect(activity.currentSession().earlier).toBe(true);
  const [now, before] = activity.sessions();
  expect(now.current).toBe(true);
  expect(before.rows.find((r) => r.kind === 'visit').entries[0]).toMatchObject({
    type: 'dapp',
    action: 'files_write',
    target: 'secret-plan.txt',
    via: 'grant',
    outcome: 'ok',
    dapp: NOTES,
  });
});

test('a session runs from the first unlock; nothing is recorded before it or without a vault', () => {
  identityKeys._setForTests({ ...OPEN, sealed: true });
  activity._reset();
  expect(activity.readable()).toBe(false);
  expect(activity.openVisit(NOTES)).toBeNull();
  expect(activity.recordChange({ event: 'dapp-paused', dapp: NOTES })).toBeNull();
  expect(activity.currentSession()).toBeNull();
  expect(activity.sessions()).toEqual([]);
  identityKeys._setForTests(OPEN);
  const s = activity.currentSession();
  expect(s.rows).toEqual([]);
  expect(s.start).toBeLessThanOrEqual(Date.now());
  // Each later lock and unlock is a session entry; the store stays readable through the lock.
  identityKeys._setForTests({ ...OPEN, locked: true });
  expect(activity.readable()).toBe(true);
  identityKeys._setForTests(OPEN);
  expect(rowsOf('session').map((r) => r.event)).toEqual(['locked', 'unlocked']);
  identityKeys._setForTests({ exists: false, sealed: true, locked: true });
  expect(activity.readable()).toBe(false);
});

test('a lock or an unlock says who did it: the user, or the browser when the idle timer locked', () => {
  activity.currentSession();
  identityKeys._setForTests({ ...OPEN, locked: true }, { reason: 'idle' });
  identityKeys._setForTests(OPEN);
  identityKeys._setForTests({ ...OPEN, locked: true }, { reason: 'user' });
  identityKeys._setForTests(OPEN);
  // A lock that comes with no reason names no one: the view takes the likely actor.
  identityKeys._setForTests({ ...OPEN, locked: true });
  const rows = rowsOf('session');
  expect(rows.map((r) => [r.event, r.by, r.reason])).toEqual([
    ['locked', 'host', 'idle'],
    ['unlocked', 'user', undefined],
    ['locked', 'user', undefined],
    ['unlocked', 'user', undefined],
    ['locked', undefined, undefined],
  ]);
  expect(rows[4]).not.toHaveProperty('by');
  // The export carries the entries as they are stored.
  const stored = activity
    .exportLines()
    .map((l) => JSON.parse(l))
    .filter((l) => l.type === 'session' && l.event === 'locked');
  expect(stored[0]).toMatchObject({ by: 'host', reason: 'idle' });
  expect(stored[1]).toMatchObject({ by: 'user' });
});

test('an earlier session has an end: the one recorded at a clean exit, or its last entry when it was cut short', () => {
  activity.recordCall(NOTES, activity.openVisit(NOTES), write('a.txt'));
  const last = activity.recordChange({ event: 'dapp-paused', dapp: NOTES });
  activity.flush();
  activity._reset();
  const [now, cut] = activity.sessions();
  // The current session is still running.
  expect(now.end).toBeNull();
  expect(cut.end).toBe(last.time);
  expect(cut.end).toBeGreaterThanOrEqual(cut.start);
  activity.endSession();
  activity._reset();
  const clean = activity.sessions()[1];
  expect(clean.end).toEqual(expect.any(Number));
  expect(clean.end).toBeGreaterThanOrEqual(clean.start);
  // The stored session is unchanged: the export still says a cut session has no end.
  const first = JSON.parse(activity.exportLines()[0]);
  expect(first).toMatchObject({ type: 'session', event: 'new', end: null });
});

test('a visit with no entry is still recorded, with its start and end', () => {
  const v = activity.openVisit(NOTES);
  expect(rowsOf('visit')[0]).toMatchObject({ dapp: NOTES, end: null, actions: 0, entries: [] });
  activity.closeVisit(v);
  expect(rowsOf('visit')[0].end).toEqual(expect.any(Number));
  // A call from a dapp that never connected opens a visit of its own.
  activity.recordCall(NOTES, null, {
    provider: 'wallet',
    action: 'transaction',
    via: 'wallet',
    target: 'chain 100 · 0xabc',
  });
  const [, own] = rowsOf('visit');
  expect(own.end).toBe(own.time);
  expect(own.entries).toHaveLength(1);
});

test('folding: the same action, target and via fold with a count and the summed size', () => {
  const v = activity.openVisit(NOTES);
  for (let i = 0; i < 3; i++) activity.recordCall(NOTES, v, write('a.txt'));
  activity.recordCall(NOTES, v, write('b.txt'));
  activity.recordCall(NOTES, v, write('a.txt', { via: 'custody' }));
  activity.recordCall(NOTES, v, write('a.txt', { outcome: 'refused', via: 'custody' }));
  const entries = rowsOf('visit')[0].entries;
  expect(entries.map((e) => [e.target, e.via, e.outcome, e.count || 1, e.size])).toEqual([
    ['a.txt', 'grant', 'ok', 3, 30],
    ['b.txt', 'grant', 'ok', 1, 10],
    ['a.txt', 'custody', 'ok', 1, 10],
    ['a.txt', 'custody', 'refused', 1, 10],
  ]);
  expect(entries[0].until).toEqual(expect.any(Number));
  expect(rowsOf('visit')[0].actions).toBe(6);
});

test('failed and limited calls fold by action, outcome, code and reason, and carry no target', () => {
  const v = activity.openVisit(NOTES);
  for (const name of ['a.txt', 'b.txt', 'c.txt'])
    activity.recordCall(
      NOTES,
      v,
      write(name, { outcome: 'limited', code: 4300, reason: 'dapp_quota', via: undefined })
    );
  activity.recordCall(NOTES, v, write('a.txt', { outcome: 'failed', code: -32603, reason: 'io_error' }));
  const entries = rowsOf('visit')[0].entries;
  expect(entries).toHaveLength(2);
  expect(entries[0]).toMatchObject({ outcome: 'limited', code: 4300, reason: 'dapp_quota', count: 3 });
  expect(entries[0]).not.toHaveProperty('target');
  expect(entries[0]).not.toHaveProperty('size');
  expect(entries[1]).toMatchObject({ outcome: 'failed', code: -32603, reason: 'io_error' });
  expect(entries[1]).not.toHaveProperty('target');
});

test('reads of the shared folder fold per type with no file name; listings keep their patterns', () => {
  const v = activity.openVisit(NOTES);
  const read = (author, name, fileType, size) =>
    activity.recordCall(NOTES, v, {
      provider: 'files',
      action: 'files_read',
      via: 'grant',
      fold: 'read',
      fileType,
      file: `${author}/${name}`,
      author,
      size,
    });
  read('a.eth', 'one.md', 'text/markdown', 5);
  read('a.eth', 'one.md', 'text/markdown', 5);
  read('b.eth', 'two.md', 'text/markdown', 7);
  read('b.eth', 'pic.png', 'image/png', 100);
  for (let i = 0; i < 25; i++)
    activity.recordCall(NOTES, v, {
      provider: 'files',
      action: 'files_list',
      via: 'grant',
      fold: 'listing',
      patterns: [`text/x-${i}`],
    });
  const entries = rowsOf('visit')[0].entries;
  expect(entries).toHaveLength(3);
  expect(entries[0]).toMatchObject({
    action: 'files_read',
    count: 3,
    size: 17,
    detail: { type: 'text/markdown', files: 2, authors: 2 },
  });
  expect(entries[1]).toMatchObject({ detail: { type: 'image/png', files: 1, authors: 1 } });
  expect(entries[2]).toMatchObject({ action: 'files_list', count: 25 });
  expect(entries[2].detail.patterns).toHaveLength(activity.PATTERNS_MAX);
  expect(JSON.stringify(entries)).not.toContain('one.md');
});

test('a visit keeps 200 targeted entries per provider; further calls fold by action and via alone', () => {
  const v = activity.openVisit(NOTES);
  const n = activity.VISIT_TARGETED_MAX;
  for (let i = 0; i < n + 30; i++) activity.recordCall(NOTES, v, write(`f${i}.txt`));
  // A target already listed keeps folding into its own entry.
  activity.recordCall(NOTES, v, write('f0.txt'));
  const entries = rowsOf('visit')[0].entries;
  expect(entries).toHaveLength(n + 1);
  expect(entries[0]).toMatchObject({ target: 'f0.txt', count: 2 });
  expect(entries.at(-1)).toMatchObject({ action: 'files_write', count: 30, size: 300 });
  expect(entries.at(-1)).not.toHaveProperty('target');
  // Every call is counted and none is dropped.
  expect(rowsOf('visit')[0].actions).toBe(n + 31);
});

test('a dapp keeps 100 visits in one day; the further ones fold into one row', () => {
  for (let i = 0; i < activity.DAY_VISITS_MAX; i++) activity.closeVisit(activity.openVisit(NOTES));
  const a = activity.openVisit(NOTES);
  const b = activity.openVisit(NOTES);
  expect(b).toBe(a);
  activity.recordCall(NOTES, a, write('a.txt'));
  activity.recordCall(NOTES, b, write('b.txt'));
  const visits = rowsOf('visit');
  expect(visits).toHaveLength(activity.DAY_VISITS_MAX + 1);
  expect(visits.at(-1)).toMatchObject({ folded: true, visits: 2, actions: 2 });
  expect(visits.at(-1).entries).toHaveLength(1);
  expect(visits.at(-1).entries[0]).not.toHaveProperty('target');
  // Another dapp has its own count.
  expect(activity.openVisit(DEV)).not.toBe(a);
});

test('change, Agent and session entries; a custody answer is seen from both sides', () => {
  activity.recordChange({ event: 'dapp-added', dapp: NOTES, detail: { capabilities: ['files:own'] } });
  activity.recordChange({ event: 'files-deleted', detail: { files: 1 }, fold: true });
  activity.recordChange({ event: 'files-deleted', detail: { files: 1 }, fold: true });
  activity.recordAgent({ event: 'switch', detail: { switch: 'read', on: true } });
  const conv = activity.agentGroup('conversation', 'c1', { conversation: 'c1' });
  expect(activity.agentGroup('conversation', 'c1')).toBe(conv);
  const file = { author: 'name.eth', name: 'a.md', type: 'text/markdown', size: 4 };
  activity.recordAgent({ event: 'read', group: conv, file });
  activity.recordAgent({ event: 'read', group: conv, file });
  const held = activity.agentGroup('custody', 'tab1', { dapp: NOTES });
  const v = activity.openVisit(NOTES);
  activity.recordCall(NOTES, v, write('a.txt', { via: 'custody', group: held }));
  activity.recordAgent({ event: 'safe-read', group: held, dapp: NOTES, outcome: 'refused' });

  const [added, deleted] = rowsOf('change');
  expect(added).toMatchObject({ event: 'dapp-added', by: 'user', dapp: NOTES });
  expect(deleted).toMatchObject({ event: 'files-deleted', count: 2 });
  expect(rowsOf('agent')[0]).toMatchObject({ event: 'switch', detail: { switch: 'read', on: true } });
  const [conversation] = rowsOf('agent-conversation');
  expect(conversation).toMatchObject({ conversation: 'c1', actions: 2 });
  expect(conversation.entries).toEqual([
    expect.objectContaining({ event: 'read', author: 'name.eth', name: 'a.md', count: 2, size: 8 }),
  ]);
  const [custody] = rowsOf('agent-custody');
  expect(custody.dapp).toEqual(NOTES);
  expect(custody.entries.map((e) => e.type)).toEqual(['dapp', 'agent']);
  // The same write is in its dapp's visit, with `via: custody`.
  expect(rowsOf('visit')[0].entries[0]).toMatchObject({ via: 'custody', group: held });
});

test("a dapp's activity log: its visits since a moment, newest first; no entry folds across a clear", () => {
  const v = activity.openVisit(NOTES);
  activity.recordCall(NOTES, v, write('a.txt'));
  activity.recordCall(DEV, activity.openVisit(DEV), write('other.txt'));
  const real = Date.now;
  let now = real() + 1000;
  Date.now = () => now;
  try {
    const cleared = now;
    activity.breakFolds(NOTES.key);
    now += 1000;
    activity.recordCall(NOTES, v, write('a.txt'));
    expect(activity.dappActivity(NOTES.key)[0].entries.map((e) => e.count || 1)).toEqual([1, 1]);
    const since = activity.dappActivity(NOTES.key, cleared);
    expect(since).toHaveLength(1);
    expect(since[0].entries).toHaveLength(1);
    // The cleared entries stay in the session log.
    expect(rowsOf('visit')[0].entries).toHaveLength(2);
    expect(activity.dappActivity(DEV.key)[0].entries[0].target).toBe('other.txt');
  } finally {
    Date.now = real;
  }
});

test('Clear deletes the whole store and leaves a "log cleared" entry under the session\'s start', () => {
  activity.recordCall(NOTES, activity.openVisit(NOTES), write('a.txt'));
  activity.flush();
  activity._reset();
  const start = activity.currentSession().start;
  expect(activity.sessions()).toHaveLength(2);
  expect(activity.clearAll()).toBe(true);
  const all = activity.sessions();
  expect(all).toHaveLength(1);
  expect(all[0].start).toBe(start);
  expect(all[0].rows).toEqual([expect.objectContaining({ kind: 'change', event: 'log-cleared' })]);
  expect(files()).toHaveLength(1);
});

test("Wipe dev data deletes the development realm's entries from every session", () => {
  const isDev = (key) => key.startsWith('dev:');
  activity.recordCall(DEV, activity.openVisit(DEV), write('d.txt'));
  activity.recordCall(NOTES, activity.openVisit(NOTES), write('n.txt'));
  activity.flush();
  activity._reset();
  activity.recordCall(DEV, activity.openVisit(DEV), write('d2.txt'));
  activity.recordChange({ event: 'dapp-paused', dapp: DEV });
  activity.removeDev(isDev);
  activity._reset();
  const text = JSON.stringify(activity.sessions());
  expect(text).not.toContain('dev:lab');
  expect(text).toContain('n.txt');
});

test('a store another recovery phrase encrypted is dropped; a damaged session is skipped', () => {
  activity.recordCall(NOTES, activity.openVisit(NOTES), write('a.txt'));
  activity.flush();
  identityKeys._setForTests({ ...OPEN, keyring: 'another phrase' });
  expect(activity.sessions()).toHaveLength(1);
  expect(activity.currentSession().rows).toEqual([]);
  activity.recordChange({ event: 'dapp-paused', dapp: NOTES });
  activity.flush();
  expect(files()).toHaveLength(1);
  fs.writeFileSync(files()[0], 'garbage');
  activity._reset();
  expect(activity.sessions()).toHaveLength(1);
});

test('entries are kept 90 days: a session untouched for longer goes at the next session', () => {
  activity.recordChange({ event: 'dapp-paused', dapp: NOTES });
  activity.flush();
  const [file] = files();
  const old = new Date(Date.now() - activity.KEEP_MS - 60000);
  fs.utimesSync(file, old, old);
  activity._reset();
  expect(activity.sessions()).toHaveLength(1);
  expect(fs.existsSync(file)).toBe(false);
});

test('a visit cut short ends at its last entry; a clean exit ends every open visit', () => {
  activity.recordCall(NOTES, activity.openVisit(NOTES), write('a.txt'));
  activity.flush();
  activity._reset();
  const cut = activity.sessions()[1].rows.find((r) => r.kind === 'visit');
  expect(cut.end).toBe(cut.entries[0].time);
  activity.openVisit(NOTES);
  activity.endSession();
  activity._reset();
  const ended = activity.sessions()[1];
  expect(ended.end).toEqual(expect.any(Number));
  expect(ended.rows.find((r) => r.kind === 'visit').end).toBe(ended.end);
});

describe('the log page’s Export (§10.9)', () => {
  test('JSON lines: a session line, its visits and its entries oldest first, one object a line', () => {
    const dapp = { key: 'a.eth', name: 'A', version: '1.0.0' };
    const visit = activity.openVisit(dapp);
    activity.recordChange({ event: 'dapp-added', dapp, detail: { capabilities: ['files:own'] } });
    activity.recordCall(dapp, visit, { provider: 'files', action: 'files_write', target: 'a.txt', via: 'grant', size: 3 });
    activity.closeVisit(visit);
    const lines = activity.exportLines();
    for (const l of lines) expect(l).not.toContain('\n');
    const rows = lines.map((l) => JSON.parse(l));
    expect(rows[0]).toMatchObject({ type: 'session', event: 'new', session: expect.any(String) });
    expect(rows.slice(1).map((r) => r.type).sort()).toEqual(['change', 'dapp', 'visit']);
    for (const r of rows) expect(r.session).toBe(rows[0].session);
    expect(rows.find((r) => r.type === 'visit')).toMatchObject({ id: visit, dapp, end: expect.any(Number) });
    expect(rows.find((r) => r.type === 'dapp')).toMatchObject({
      visit,
      provider: 'files',
      action: 'files_write',
      target: 'a.txt',
      size: 3,
      outcome: 'ok',
    });
    const times = rows.slice(1).map((r) => r.time);
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });
});
