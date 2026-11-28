/**
 * Freedom Agent's access to the user's shared files (providers/files.md
 * §9.4): the three tools `dapp_files_list`, `dapp_files_read` and
 * `dapp_files_add`, applied here under the Agent's own grant record (never a
 * dapp's). The Agent lists by type under the same rule as a dapp (§4,
 * `types_required`) and reads any shared file it names; a private file does
 * not exist for it, and it has no tool that reaches a safe. Reads are
 * undetectable by dapps (no event, no counter); an add is an ordinary change
 * for readers whose subscription names its type. Every file it read or added
 * is recorded in the session log, grouped by conversation, with the file's
 * author, name, type and size, and each listing as one entry with its
 * patterns and the number of files returned (SPEC.md §6.12); the user sees each
 * tool call in the Agent's own conversation too. While the vault is sealed
 * every tool fails `locked`.
 */

const grants = require('./grants-store');
const activity = require('./activity-log');
const { E } = require('./errors');
const { isMimeType } = require('./mime-sniff');
const { isValidFileName } = require('./file-names');
const { filesService, matchesQuery, page } = require('./files-service');

const AGENT_KEY = 'agent';
const REALM = 'web';
const TEXT_LIMIT = 256 * 1024;
// The largest file the Agent may read: what a conversation attachment may hold.
const MAX_READ_BYTES = 20 * 1024 * 1024;

function access() {
  return grants.getAgentAccess();
}

function requireRead() {
  const a = access();
  if (!a.read.enabled) throw E.unauthorized('unauthorized');
  return a.read;
}

function requireAdd() {
  const a = access();
  if (!a.add.enabled) throw E.unauthorized('unauthorized');
  return a.add;
}

const groupFor = (conversationId) =>
  activity.agentGroup('conversation', conversationId || 'none', {
    conversation: conversationId || null,
  });

/** One session-log entry per file, in the group of the conversation it served. */
function logFiles(event, files, conversationId) {
  const group = groupFor(conversationId);
  for (const f of files)
    activity.recordAgent({
      event,
      group,
      file: { author: f.author, name: f.name, type: f.type, size: f.size },
    });
}

/** `files_list` over shared files, by type (§4); the Agent is no dapp and has no "self". */
function list(params = {}, conversationId = null) {
  requireRead();
  if (params.author === 'self') throw E.invalidParams('invalid_params');
  const q = filesService.checkQuery(params);
  const items = filesService
    .userList(REALM)
    .filter((e) => e.visibility === 'shared' && (!q.author || e.author === q.author))
    .filter((e) => matchesQuery(q, e.name, e.type))
    .map(({ ctime: _ctime, ...pub }) => pub);
  const out = page(items, params);
  activity.recordAgent({
    event: 'listed',
    group: groupFor(conversationId),
    listing: { patterns: q.types, files: (out.items || []).length },
  });
  return out;
}

function isTextType(type) {
  return /^text\//i.test(type) || /^application\/(?:[\w.+-]+\+)?json$/i.test(type);
}

/** One shared file by { author, name }: the entry and its bytes (N4: absent and private alike are not_found). */
async function read({ author, name } = {}, conversationId = null) {
  requireRead();
  if (typeof author !== 'string' || !author) throw E.invalidParams('invalid_params');
  if (!isValidFileName(name)) throw E.invalidParams('invalid_name');
  const stat = filesService.entryOf(REALM, author, name);
  if (!stat || stat.visibility !== 'shared') throw E.invalidParams('not_found');
  // Judged on the index before the blob is decrypted: nothing larger than an
  // attachment may hold is read into memory.
  if (stat.size > MAX_READ_BYTES) throw E.quota('file_too_large', MAX_READ_BYTES, stat.size);
  const found = await filesService.userRead(REALM, author, name);
  if (!found) throw E.invalidParams('not_found');
  logFiles('read', [{ author, name, type: found.entry.type, size: found.entry.size }], conversationId);
  return {
    entry: found.entry,
    bytes: found.bytes,
    text:
      isTextType(found.entry.type) && found.bytes.length <= TEXT_LIMIT
        ? found.bytes.toString('utf8')
        : null,
  };
}

/** Author `agent`, always shared, pool quota only; overwrites the Agent's own file of that name and no one else's. */
async function add({ name, type, data } = {}, conversationId = null) {
  requireAdd();
  if (!isValidFileName(name)) throw E.invalidParams('invalid_name');
  if (!isMimeType(type)) throw E.invalidParams('invalid_type');
  if (!Buffer.isBuffer(data)) throw E.invalidParams('invalid_params');
  const entry = await filesService.agentAdd({ name, type, data });
  logFiles('added', [{ author: AGENT_KEY, name, type, size: data.length }], conversationId);
  return entry;
}

/** The existing `agent` file of that name, or null (for the approval barrier's "overwrite" line). */
function existing(name) {
  const found = filesService.entryOf(REALM, AGENT_KEY, name);
  return found ? { size: found.size, type: found.type } : null;
}

module.exports = { access, list, read, add, existing, isTextType, AGENT_KEY, TEXT_LIMIT };
