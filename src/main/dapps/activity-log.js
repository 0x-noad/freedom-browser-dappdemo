/**
 * The log store (SPEC.md §6.12): everything a dapp did and everything that
 * changed about the user's dapps, in one store shown three ways: each dapp's
 * activity log on its details page, the session log in the dApps pane, and
 * `freedom://dapps/log`. No page reads it.
 *
 * A session runs from the first unlock after launch until the browser exits;
 * nothing is recorded before that unlock or while no vault exists. One file
 * per session, encrypted under the files key (§8.1): readable through every
 * later lock. Entries are of four types: `dapp` (a call, in a visit),
 * `change` (what the user or the host did), `agent` (Freedom Agent's part)
 * and `session` (locked, unlocked). The log is bounded by folding, never by
 * dropping: every call is counted. Entries are kept 90 days. A store another
 * recovery phrase encrypted is dropped (§6.11).
 *
 * These are the stored types, and the export's. The views say who acted
 * first (User, Agent or Browser), which `by` says where it is known: `user`,
 * `host` (the browser on its own) or `dapp`; then they label each line
 * Session, Settings, Files, Safe or with the dApp's name
 * (src/renderer/pages/scripts/dapp-log-view.js). A dApp's own row (a visit,
 * a capability it gave up) has the one who was using the dApp as its actor:
 * `visitBy` below.
 *
 * No entry holds content, and a Safe entry never holds a key name.
 */

const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { encrypt, decrypt } = require('./files-blob');
const { writeAtomic } = require('./identity-store');
const identityKeys = require('./identity-keys');

const DIR = 'dapp-log';
// The per-dapp ring buffers of the earlier revision: nothing reads them now.
const LEGACY_DIR = 'dapp-activity';
const KEEP_MS = 90 * 24 * 60 * 60 * 1000;
const VISIT_TARGETED_MAX = 200;
const DAY_VISITS_MAX = 100;
const DAY_TARGETED_MAX = 2000;
const PATTERNS_MAX = 20;
const FLUSH_MS = 150;

let watching = false;
let storeId = null;
let session = null;
let lastLocked = null;
let dirty = false;
let timer = null;
let seq = 0;

// Fold state, never written: which entry a further call folds into, how many
// targeted entries a visit or a day holds, and the sets behind a count.
const folds = new Map();
const targeted = new Map();
const sets = new Map();
const days = new Map();
const visitIndex = new Map();
const groupRefs = new Map();
const past = new Map();

const root = () => path.join(app.getPath('userData'), DIR);
const dir = () => path.join(root(), storeId);
const fileOf = (id) => path.join(dir(), `${id}.enc`);
const aad = (id) => `dapp-log/${id}`;
const nextId = (prefix) => `${prefix}${(++seq).toString(36)}`;

function watch() {
  if (watching) return;
  watching = true;
  identityKeys.onChange(onIdentity);
  // A clean exit ends the session: every open visit gets its end.
  app.on?.('before-quit', endSession);
}

/**
 * Who locked or unlocked the identity. An unlock is always the user's; a
 * lock is the idle timer's (`by: 'host'`, `reason: 'idle'`, and `idleMs`, the
 * idle limit that ran out, in milliseconds, where the vault gave one) or the
 * user's. A lock that comes with no reason names no one.
 */
function sessionActor(locked, info) {
  if (!locked) return { by: 'user' };
  if (info?.reason === 'idle') {
    const limit = Number.isFinite(info.idleMs) && info.idleMs > 0 ? { idleMs: info.idleMs } : {};
    return { by: 'host', reason: 'idle', ...limit };
  }
  return info?.reason === 'user' ? { by: 'user' } : {};
}

function onIdentity(st, info = {}) {
  sync();
  if (!session) return;
  if (lastLocked !== null && Boolean(st.locked) !== lastLocked)
    push({
      type: 'session',
      event: st.locked ? 'locked' : 'unlocked',
      ...sessionActor(Boolean(st.locked), info),
    });
  lastLocked = Boolean(st.locked);
}

function resetState() {
  session = null;
  lastLocked = null;
  dirty = false;
  clearTimeout(timer);
  timer = null;
  for (const m of [folds, targeted, sets, days, visitIndex, groupRefs, past]) m.clear();
}

/** Follows the files key: its first appearance opens the session; another key is another store. */
function sync() {
  const id = identityKeys.storeIdFor('files');
  if (id === storeId) return;
  resetState();
  storeId = id;
  if (!id) return;
  dropOthers(id);
  prune();
  // Sessions are told apart, and ordered, by their start.
  const latest = Number(sessionFiles()[0]?.split('-')[0]) || 0;
  session = newSession(Math.max(Date.now(), latest + 1));
  lastLocked = Boolean(identityKeys.getState().locked);
  seedDays();
  markDirty();
}

function newSession(start) {
  return {
    v: 1,
    id: `${start}-${crypto.randomBytes(3).toString('hex')}`,
    start,
    end: null,
    visits: [],
    groups: [],
    entries: [],
  };
}

function dropOthers(id) {
  try {
    for (const name of fs.readdirSync(root()))
      if (name !== id) fs.rmSync(path.join(root(), name), { recursive: true, force: true });
  } catch {
    /* no store yet */
  }
  try {
    fs.rmSync(path.join(app.getPath('userData'), LEGACY_DIR), { recursive: true, force: true });
  } catch {
    /* nothing to drop */
  }
}

function sessionFiles() {
  try {
    return fs
      .readdirSync(dir())
      .filter((n) => n.endsWith('.enc'))
      .sort()
      .reverse();
  } catch {
    return [];
  }
}

/** §6.12: every entry is kept at least 90 days; a session untouched for longer goes. */
function prune() {
  const cutoff = Date.now() - KEEP_MS;
  for (const name of sessionFiles()) {
    try {
      const p = path.join(dir(), name);
      if (fs.statSync(p).mtimeMs < cutoff) fs.rmSync(p, { force: true });
    } catch {
      /* gone already */
    }
  }
}

function loadPast(name) {
  if (past.has(name)) return past.get(name);
  let parsed = null;
  try {
    const id = name.replace(/\.enc$/, '');
    const text = decrypt(
      identityKeys.keyFor('files'),
      fs.readFileSync(path.join(dir(), name)),
      aad(id)
    ).toString('utf8');
    const s = JSON.parse(text);
    if (s && Array.isArray(s.entries) && Array.isArray(s.visits)) parsed = s;
  } catch (err) {
    console.warn('[dapps] a session log could not be read:', err?.message || err);
  }
  past.set(name, parsed);
  return parsed;
}

/** Every session the store holds, newest first, the current one included. */
function allSessions() {
  if (!readable()) return [];
  const out = [session];
  for (const name of sessionFiles()) {
    if (name === `${session.id}.enc`) continue;
    const s = loadPast(name);
    if (s) out.push(s);
  }
  return out.sort((a, b) => b.start - a.start);
}

const dateOf = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

function dayOf(key) {
  const date = dateOf(Date.now());
  let d = days.get(key);
  if (!d || d.date !== date) {
    d = { date, visits: 0, targeted: {}, overflow: null };
    days.set(key, d);
  }
  return d;
}

/** The day's limits count across sessions: what earlier sessions of today already hold. */
function seedDays() {
  const today = dateOf(Date.now());
  for (const name of sessionFiles()) {
    if (dateOf(Number(name.split('-')[0])) !== today) continue;
    const s = loadPast(name);
    if (!s) continue;
    for (const v of s.visits) if (!v.folded && dateOf(v.start) === today) dayOf(v.key).visits++;
    for (const e of s.entries) {
      if (e.type !== 'dapp' || e.target === undefined || dateOf(e.time) !== today) continue;
      const d = dayOf(e.dapp.key);
      d.targeted[e.provider] = (d.targeted[e.provider] || 0) + 1;
    }
  }
}

/** True while the store can be read and written: a session is open. */
function readable() {
  watch();
  sync();
  return Boolean(session);
}

function markDirty() {
  dirty = true;
  if (timer) return;
  timer = setTimeout(flush, FLUSH_MS);
  timer.unref?.();
}

function flush() {
  clearTimeout(timer);
  timer = null;
  if (!dirty || !session) return;
  const key = identityKeys.keyFor('files');
  if (!key || identityKeys.storeIdFor('files') !== storeId) return;
  dirty = false;
  try {
    writeAtomic(
      fileOf(session.id),
      encrypt(key, Buffer.from(JSON.stringify(session), 'utf8'), aad(session.id))
    );
  } catch (err) {
    console.error('[dapps] failed to save the log:', err?.message || err);
  }
}

function endSession() {
  if (!session) return;
  const now = Date.now();
  for (const v of session.visits) if (v.end === null) v.end = now;
  session.end = now;
  dirty = true;
  flush();
}

function push(entry) {
  const e = { id: nextId('e'), time: Date.now(), ...entry };
  session.entries.push(e);
  markDirty();
  return e;
}

// ---------------------------------------------------------------------------
// Visits and dapp activity entries
// ---------------------------------------------------------------------------

const dappOf = (d) => ({ key: d.key, name: d.name || d.key, version: d.version || '' });

/**
 * Opens a visit: one top-level document of an added dapp for as long as it
 * is connected. Beyond 100 visits of a dapp in one day the further ones fold
 * into one row. `agent` says Freedom Agent held the tab when the visit
 * opened: the visit keeps it (`agent: true`), for `visitBy`. Returns the
 * visit id, or null while nothing is recorded.
 */
function openVisit(dapp, { agent = false } = {}) {
  if (!readable()) return null;
  const now = Date.now();
  const day = dayOf(dapp.key);
  if (day.visits >= DAY_VISITS_MAX) {
    let v = day.overflow && visitIndex.get(day.overflow);
    if (!v) {
      v = { id: nextId('v'), ...dappOf(dapp), start: now, end: null, folded: true, count: 0 };
      session.visits.push(v);
      visitIndex.set(v.id, v);
      day.overflow = v.id;
    }
    v.count++;
    v.end = null;
    markDirty();
    return v.id;
  }
  day.visits++;
  const v = { id: nextId('v'), ...dappOf(dapp), start: now, end: null };
  if (agent) v.agent = true;
  session.visits.push(v);
  visitIndex.set(v.id, v);
  markDirty();
  return v.id;
}

/**
 * Who was using the dapp in a visit, `agent` or `user`: the actor of the
 * visit's row and of a capability the dapp gave up in it. It is Freedom
 * Agent's when any of its calls was answered on a tab the Agent held
 * (`via: 'custody'`); with no such call, when the Agent held the tab as the
 * visit opened (`agent: true`) and no call of it was answered anywhere else.
 * Every other visit is the user's, as is one stored before visits kept
 * `agent` that has no custody call.
 */
function visitBy(visit, entries) {
  if (entries.some((e) => e.via === 'custody')) return 'agent';
  return visit.agent === true && !entries.some((e) => e.via) ? 'agent' : 'user';
}

/** True while `id` is a visit of the current session. */
function hasVisit(id) {
  return Boolean(id && session && visitIndex.has(id));
}

function closeVisit(id) {
  const v = id && visitIndex.get(id);
  if (!v || !session) return;
  v.end = Date.now();
  markDirty();
}

function foldKeyFor(visit, day, call) {
  const { provider, action, outcome, via, target, code, reason, fold, group } = call;
  const tail = `|${group || ''}`;
  if (outcome === 'failed' || outcome === 'limited')
    return { key: `x|${provider}|${action}|${outcome}|${code ?? ''}|${reason ?? ''}${tail}` };
  if (fold === 'read')
    return { key: `r|${action}|${call.fileType || ''}|${via}|${outcome}${tail}`, kind: 'read' };
  if (fold === 'listing') return { key: `l|${action}|${via}|${outcome}${tail}`, kind: 'listing' };
  const full = `t|${provider}|${action}|${target ?? ''}|${via}|${outcome}${tail}`;
  const coarse = `o|${provider}|${action}|${via}|${outcome}${tail}`;
  if (visit.folded) return { key: coarse };
  if (folds.has(`${visit.id}|${full}`) || target === undefined || target === null)
    return { key: full, kind: 'full' };
  const inVisit = targeted.get(`${visit.id}|${provider}`) || 0;
  if (inVisit >= VISIT_TARGETED_MAX || (day.targeted[provider] || 0) >= DAY_TARGETED_MAX)
    return { key: coarse };
  return { key: full, kind: 'full', counts: true };
}

function applySets(e, kind, call) {
  let s = sets.get(e.id);
  if (!s) {
    s = { files: new Set(), authors: new Set(), patterns: new Set() };
    sets.set(e.id, s);
  }
  if (kind === 'read') {
    if (call.file) s.files.add(call.file);
    if (call.author) s.authors.add(call.author);
    e.detail = { type: call.fileType || '', files: s.files.size, authors: s.authors.size };
  } else {
    for (const p of call.patterns || []) if (s.patterns.size < PATTERNS_MAX) s.patterns.add(p);
    e.detail = { patterns: [...s.patterns] };
  }
}

/**
 * One call of an added dapp (§6.12).
 * @param {{key:string,name?:string,version?:string}} dapp
 * @param {string|null} visitId its open visit; without one the call opens a visit of its own
 * @param {object} call provider, action, outcome (`ok`, `failed`, `refused`, `limited`), via,
 *   target, size, detail, code and reason; `fold: 'read'` with fileType, file and author for a
 *   shared-folder read, `fold: 'listing'` with patterns for a listing or a subscription;
 *   `mark` for a Files call that leaves a file with a mark: calls fold only while it is
 *   the same, so the time a file spent shared is never folded away (files.md §9.6);
 *   `group` for a call answered on a tab Freedom Agent held.
 */
function recordCall(dapp, visitId, call) {
  if (!readable()) return null;
  let visit = visitId && visitIndex.get(visitId);
  if (!visit) {
    visit = visitIndex.get(openVisit(dapp));
    if (!visit.folded) visit.end = visit.start;
  }
  const now = Date.now();
  const c = { outcome: 'ok', ...call };
  const day = dayOf(dapp.key);
  const { key, kind, counts } = foldKeyFor(visit, day, c);
  const ref = `${visit.id}|${key}`;
  let e = folds.get(ref);
  const size = Number.isFinite(c.size) ? c.size : null;
  const terse = c.outcome === 'failed' || c.outcome === 'limited';
  // A different resulting mark starts a new entry, which later calls fold into.
  const remarked =
    Boolean(e) && kind === 'full' && c.mark !== undefined && e.detail?.mark !== c.mark;
  if (remarked) e = null;
  if (e) {
    e.count = (e.count || 1) + 1;
    e.until = now;
    if (size !== null && !terse) e.size = (e.size || 0) + size;
    if (kind === 'full' && c.detail !== undefined) e.detail = c.detail;
  } else {
    e = {
      id: nextId('e'),
      type: 'dapp',
      time: now,
      dapp: dappOf(dapp),
      visit: visit.id,
      provider: c.provider,
      action: c.action,
      outcome: c.outcome,
    };
    if (c.via) e.via = c.via;
    if (terse) {
      if (c.code !== undefined) e.code = c.code;
      if (c.reason) e.reason = c.reason;
    } else {
      if (kind === 'full' && c.target !== undefined && c.target !== null) e.target = c.target;
      if (size !== null) e.size = size;
      if (kind === 'full' && c.detail !== undefined) e.detail = c.detail;
    }
    if (c.group) e.group = c.group;
    session.entries.push(e);
    folds.set(ref, e);
    if (counts || remarked) {
      targeted.set(`${visit.id}|${c.provider}`, (targeted.get(`${visit.id}|${c.provider}`) || 0) + 1);
      day.targeted[c.provider] = (day.targeted[c.provider] || 0) + 1;
    }
  }
  if (kind === 'read' || kind === 'listing') applySets(e, kind, c);
  if (c.group) touchGroup(c.group, now);
  markDirty();
  return e;
}

// ---------------------------------------------------------------------------
// Change, Agent and session entries
// ---------------------------------------------------------------------------

/**
 * What the user or the host did. `fold: true` folds into the entry before it
 * when that is the same event by the same hand for the same dapp, of the same
 * `detail.from` (the explorer's file actions; a previous build's files fold
 * with their own kind alone). `visit` is the open visit a dapp's own change
 * happened in (a capability it gave up): the entry keeps its id, and the
 * views give the row that visit's actor.
 */
function recordChange({ event, dapp = null, detail, by = 'user', fold = false, visit = null }) {
  if (!readable()) return null;
  const last = session.entries[session.entries.length - 1];
  if (
    fold &&
    last &&
    last.type === 'change' &&
    last.event === event &&
    last.by === by &&
    (last.dapp?.key || null) === (dapp?.key || null) &&
    (last.detail?.from || null) === (detail?.from || null)
  ) {
    last.count = (last.count || 1) + 1;
    last.until = Date.now();
    if (detail && Number.isFinite(detail.bytes))
      last.detail = { ...last.detail, bytes: (last.detail?.bytes || 0) + detail.bytes };
    markDirty();
    return last;
  }
  const e = { type: 'change', event, by };
  if (dapp) e.dapp = dappOf(dapp);
  if (detail !== undefined) e.detail = detail;
  if (hasVisit(visit)) e.visit = visit;
  return push(e);
}

function touchGroup(id, at) {
  const g = session.groups.find((x) => x.id === id);
  if (g) g.end = at;
}

/**
 * Freedom Agent's groups: one per conversation (`kind: 'conversation'`), one
 * per stretch it held a dapp's tab (`kind: 'custody'`). `ref` names it for
 * the session; the same ref returns the same group.
 */
function agentGroup(kind, ref, info = {}) {
  if (!readable()) return null;
  const k = `${kind}|${ref}`;
  if (groupRefs.has(k)) return groupRefs.get(k);
  const now = Date.now();
  const g = { id: nextId('g'), kind, start: now, end: now };
  if (info.conversation) g.conversation = info.conversation;
  if (info.dapp) g.dapp = dappOf(info.dapp);
  session.groups.push(g);
  groupRefs.set(k, g.id);
  markDirty();
  return g.id;
}

/**
 * Freedom Agent's part (§6.12): a switch (`event: 'switch'`), a shared file
 * it read or added (`event`, `file: { author, name, type, size }`), a listing
 * it made (`listing: { patterns, files }`: one entry, with the patterns asked
 * for and the number of files returned), or a prompt answered on a tab it
 * held (`event: 'safe-read'`). A group folds as a visit does.
 */
function recordAgent({ event, group = null, file = null, listing = null, dapp = null, outcome, detail }) {
  if (!readable()) return null;
  const now = Date.now();
  if (listing)
    detail = {
      patterns: (listing.patterns || []).slice(0, PATTERNS_MAX),
      files: Number(listing.files) || 0,
    };
  if (group && file) {
    const full = `a|${event}|${file.author}/${file.name}`;
    const coarse = `a|${event}`;
    const count = targeted.get(`${group}|agent`) || 0;
    const known = folds.has(`${group}|${full}`);
    const key = known || count < VISIT_TARGETED_MAX ? full : coarse;
    const ref = `${group}|${key}`;
    let e = folds.get(ref);
    if (e) {
      e.count = (e.count || 1) + 1;
      e.until = now;
      if (Number.isFinite(file.size)) e.size = (e.size || 0) + file.size;
    } else {
      e = { id: nextId('e'), type: 'agent', time: now, event, group };
      if (key === full) {
        e.author = file.author;
        e.name = file.name;
        e.fileType = file.type || '';
        targeted.set(`${group}|agent`, count + 1);
      }
      if (Number.isFinite(file.size)) e.size = file.size;
      session.entries.push(e);
      folds.set(ref, e);
    }
    touchGroup(group, now);
    markDirty();
    return e;
  }
  const e = { type: 'agent', event };
  if (group) e.group = group;
  if (dapp) e.dapp = dappOf(dapp);
  if (outcome) e.outcome = outcome;
  if (detail !== undefined) e.detail = detail;
  const out = push(e);
  if (group) touchGroup(group, now);
  return out;
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

const lastTime = (entries) => entries.reduce((t, e) => Math.max(t, e.until || e.time), 0);
const actionsOf = (entries) => entries.reduce((n, e) => n + (e.count || 1), 0);

/** A session as the pane and the log page draw it (§10.2, §10.9): rows oldest first. */
function viewOf(s) {
  const current = s === session;
  const byVisit = new Map();
  const byGroup = new Map();
  const rows = [];
  for (const e of s.entries) {
    if (e.type === 'dapp') {
      if (!byVisit.has(e.visit)) byVisit.set(e.visit, []);
      byVisit.get(e.visit).push(e);
    }
    if (e.group) {
      if (!byGroup.has(e.group)) byGroup.set(e.group, []);
      byGroup.get(e.group).push(e);
    } else if (e.type !== 'dapp') rows.push({ kind: e.type, ...e });
  }
  for (const v of s.visits) {
    const entries = byVisit.get(v.id) || [];
    // A visit cut short ends at its last entry.
    const end = v.end ?? (current ? null : lastTime(entries) || v.start);
    rows.push({
      kind: 'visit',
      id: v.id,
      time: v.start,
      end,
      by: visitBy(v, entries),
      dapp: { key: v.key, name: v.name, version: v.version },
      folded: Boolean(v.folded),
      visits: v.count || 1,
      actions: actionsOf(entries),
      entries,
    });
  }
  // A dapp's own change (a capability it gave up) takes the actor of the visit it happened in.
  for (const r of rows) {
    if (r.kind !== 'change' || !r.visit) continue;
    const v = s.visits.find((x) => x.id === r.visit);
    if (v) r.visitBy = visitBy(v, byVisit.get(v.id) || []);
  }
  for (const g of s.groups || []) {
    const entries = byGroup.get(g.id) || [];
    rows.push({
      kind: g.kind === 'custody' ? 'agent-custody' : 'agent-conversation',
      id: g.id,
      time: g.start,
      end: g.end,
      conversation: g.conversation || null,
      dapp: g.dapp || null,
      actions: actionsOf(entries),
      entries,
    });
  }
  rows.sort((a, b) => a.time - b.time);
  return { id: s.id, start: s.start, end: current ? s.end : endOf(s), current, rows };
}

/** When an earlier session ended: its recorded end, or the last thing it holds when it was cut short. */
function endOf(s) {
  if (s.end) return s.end;
  const visits = s.visits.reduce((t, v) => Math.max(t, v.end || v.start), 0);
  const groups = (s.groups || []).reduce((t, g) => Math.max(t, g.end || g.start), 0);
  return Math.max(s.start, lastTime(s.entries), visits, groups);
}

/** The current session (§10.2), and whether an earlier one is kept. */
function currentSession() {
  if (!readable()) return null;
  return { ...viewOf(session), earlier: sessionFiles().some((n) => n !== `${session.id}.enc`) };
}

/** Every session, newest first (§10.9). */
function sessions() {
  return allSessions().map(viewOf);
}

/**
 * A dapp's activity log (§10.4): its visits since `since`, newest first,
 * each with its entries newest first.
 */
function dappActivity(key, since = 0) {
  const out = [];
  for (const s of allSessions()) {
    const current = s === session;
    const mine = s.entries.filter((e) => e.type === 'dapp' && e.dapp.key === key);
    for (const v of s.visits.filter((x) => x.key === key).reverse()) {
      const all = mine.filter((e) => e.visit === v.id);
      const entries = all.filter((e) => e.time >= since).reverse();
      const end = v.end ?? (current ? null : lastTime(entries) || v.start);
      if (v.start < since && !entries.length && end !== null) continue;
      out.push({
        id: `${s.id}/${v.id}`,
        start: v.start,
        end,
        // Who was using the dapp, by every call of the visit, as the session log says it.
        by: visitBy(v, all),
        version: v.version,
        folded: Boolean(v.folded),
        visits: v.count || 1,
        actions: actionsOf(entries),
        entries,
      });
    }
  }
  return out.sort((a, b) => b.start - a.start);
}

/**
 * The store as JSON lines for the log page's **Export** (§10.9): every
 * session oldest first, each as a `session` line with its start and end, a
 * `visit` line per visit and per Agent group a `group` line, then its entries
 * as they are stored, oldest first, each naming its session. One JSON object
 * a line; nothing is added that the store does not hold.
 */
function exportLines() {
  const lines = [];
  for (const s of allSessions().reverse()) {
    lines.push({ type: 'session', event: 'new', session: s.id, time: s.start, end: s.end });
    const rows = [
      ...s.visits.map((v) => ({
        type: 'visit',
        session: s.id,
        id: v.id,
        time: v.start,
        end: v.end,
        dapp: { key: v.key, name: v.name, version: v.version },
        ...(v.folded ? { folded: true, visits: v.count || 1 } : {}),
        ...(v.agent ? { agent: true } : {}),
      })),
      ...(s.groups || []).map((g) => ({
        type: 'group',
        session: s.id,
        id: g.id,
        kind: g.kind,
        time: g.start,
        end: g.end,
        ...(g.dapp ? { dapp: g.dapp } : {}),
      })),
      ...s.entries.map((e) => ({ session: s.id, ...e })),
    ];
    rows.sort((a, b) => a.time - b.time);
    lines.push(...rows);
  }
  return lines.map((l) => JSON.stringify(l));
}

// ---------------------------------------------------------------------------
// Clearing
// ---------------------------------------------------------------------------

/** No entry folds across the moment a dapp's list is cleared on its details page (§6.12). */
function breakFolds(key) {
  const visits = new Set(session ? session.visits.filter((v) => v.key === key).map((v) => v.id) : []);
  for (const ref of [...folds.keys()]) if (visits.has(ref.split('|')[0])) folds.delete(ref);
}

/**
 * Clear on the log page: the whole store goes; the new one opens with a
 * "log cleared" entry and the current session's start. Never gated.
 */
function clearAll() {
  if (!readable()) return false;
  const start = session.start;
  const locked = lastLocked;
  const id = storeId;
  try {
    fs.rmSync(dir(), { recursive: true, force: true });
  } catch (err) {
    console.warn('[dapps] log not cleared:', err?.message || err);
  }
  resetState();
  storeId = id;
  session = newSession(start);
  lastLocked = locked;
  push({ type: 'change', event: 'log-cleared', by: 'user' });
  flush();
  return true;
}

function strip(s, isDev) {
  const before = s.entries.length + s.visits.length + (s.groups || []).length;
  s.entries = s.entries.filter((e) => !(e.dapp && isDev(e.dapp.key)));
  s.visits = s.visits.filter((v) => !isDev(v.key));
  s.groups = (s.groups || []).filter((g) => !(g.dapp && isDev(g.dapp.key)));
  return before !== s.entries.length + s.visits.length + s.groups.length;
}

/** Wipe dev data deletes the development realm's entries from every session (§10.8). */
function removeDev(isDev) {
  if (!readable()) return;
  const key = identityKeys.keyFor('files');
  for (const name of sessionFiles()) {
    if (name === `${session.id}.enc`) continue;
    const s = loadPast(name);
    if (!s || !strip(s, isDev)) continue;
    try {
      writeAtomic(
        path.join(dir(), name),
        encrypt(key, Buffer.from(JSON.stringify(s), 'utf8'), aad(s.id))
      );
    } catch (err) {
      console.warn('[dapps] dev entries not removed:', err?.message || err);
    }
  }
  const gone = new Set(session.visits.filter((v) => isDev(v.key)).map((v) => v.id));
  if (strip(session, isDev)) {
    for (const id of gone) visitIndex.delete(id);
    for (const ref of [...folds.keys()]) if (gone.has(ref.split('|')[0])) folds.delete(ref);
    for (const k of [...days.keys()]) if (isDev(k)) days.delete(k);
    dirty = true;
    flush();
  }
}

function _reset() {
  resetState();
  storeId = null;
  seq = 0;
}

module.exports = {
  watch,
  readable,
  openVisit,
  hasVisit,
  closeVisit,
  recordCall,
  recordChange,
  recordAgent,
  agentGroup,
  currentSession,
  sessions,
  dappActivity,
  exportLines,
  breakFolds,
  clearAll,
  removeDev,
  flush,
  endSession,
  KEEP_MS,
  VISIT_TARGETED_MAX,
  DAY_VISITS_MAX,
  DAY_TARGETED_MAX,
  PATTERNS_MAX,
  _reset,
};
