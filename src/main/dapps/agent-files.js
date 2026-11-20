/**
 * Freedom Agent's access to the shared pool (providers/files.md §9.4): the
 * three tools `dapp_files_list`, `dapp_files_read` and `dapp_files_add`,
 * applied here under the Agent's own grant record (never a dapp's). The read
 * switch is a plain on/off: the Agent lists by type under the same rule as a
 * dapp (§4, `types_required`) and reads any shared file it names. The Agent
 * never touches a private folder. Reads are undetectable by dapps (no event,
 * no counter); an add is an ordinary change for readers whose subscription
 * names its type. Every read and add is logged for the user under the
 * `agent` key (§6.12).
 */

const grants = require('./grants-store');
const activity = require('./activity-log');
const { E } = require('./errors');
const { matchesAnyPattern, isMimeType } = require('./mime-sniff');
const { isValidFileName } = require('./file-names');
const { filesService, LIMITS } = require('./files-service');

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

function logEntry(action, target, size, conversationId) {
  activity.record(AGENT_KEY, {
    provider: 'files',
    action,
    target,
    size: size ?? null,
    auto: false,
    conversation: conversationId || null,
  });
}

/** `files_list` on `shared` by type (§4): `types` required and non-empty, `suffix` as for a dapp. */
function list(params = {}, conversationId = null) {
  requireRead();
  const { prefix, suffix, types, author, cursor } = params;
  let limit = params.limit === undefined ? LIMITS.LIST_DEFAULT : Number(params.limit);
  if (!Number.isInteger(limit) || limit < 1) throw E.invalidParams('invalid_params');
  limit = Math.min(limit, LIMITS.LIST_MAX);
  // The Agent is no dapp and has no "self": the rule is the dapp's without the exemption.
  const patterns = filesService.checkQueryTypes('shared', types, undefined);
  if (prefix !== undefined && typeof prefix !== 'string') throw E.invalidParams('invalid_params');
  if (suffix !== undefined && typeof suffix !== 'string') throw E.invalidParams('invalid_params');
  const items = filesService
    .userListShared(REALM)
    .filter((e) => author === undefined || author === null || e.author === String(author))
    .filter((e) => !prefix || e.name.startsWith(prefix))
    .filter((e) => !suffix || e.name.endsWith(suffix))
    .filter((e) => matchesAnyPattern(e.type, patterns))
    .map((e) => {
      const { ctime: _ctime, ...pub } = e;
      return pub;
    })
    .sort((x, y) => (x.author || '').localeCompare(y.author || '') || x.name.localeCompare(y.name));
  let offset = 0;
  if (cursor !== undefined) {
    try {
      const c = JSON.parse(Buffer.from(String(cursor), 'base64url').toString('utf8'));
      if (!Number.isInteger(c.o) || c.o < 0) throw new Error('bad');
      offset = c.o;
    } catch {
      throw E.invalidParams('invalid_cursor');
    }
  }
  const page = items.slice(offset, offset + limit);
  const out = { items: page };
  if (offset + limit < items.length) {
    out.nextCursor = Buffer.from(JSON.stringify({ o: offset + limit })).toString('base64url');
  }
  logEntry('agent_list', `${patterns.join(',')}${prefix ? ` ${prefix}*` : ''}`, null, conversationId);
  return out;
}

function isTextType(type) {
  return /^text\//i.test(type) || /^application\/(?:[\w.+-]+\+)?json$/i.test(type);
}

/** One shared file by { author, name }: the entry and its bytes (N4: absent reads as not_found). */
async function read({ author, name } = {}, conversationId = null) {
  requireRead();
  if (typeof author !== 'string' || !author) throw E.invalidParams('invalid_params');
  if (!isValidFileName(name)) throw E.invalidParams('invalid_name');
  const stat = filesService.userStatShared(REALM, author, name);
  if (!stat) throw E.invalidParams('not_found');
  // Judged on the index before the blob is decrypted: nothing larger than an
  // attachment may hold is read into memory.
  if (stat.size > MAX_READ_BYTES) throw E.quota('file_too_large', MAX_READ_BYTES, stat.size);
  const found = await filesService.userReadShared(REALM, author, name);
  if (!found) throw E.invalidParams('not_found');
  logEntry('agent_read', `${author}/${name}`, found.entry.size, conversationId);
  return {
    entry: found.entry,
    bytes: found.bytes,
    text:
      isTextType(found.entry.type) && found.bytes.length <= TEXT_LIMIT
        ? found.bytes.toString('utf8')
        : null,
  };
}

/** Create-only unless the existing file's author is `agent`; author `agent`, pool quota only. */
async function add({ name, type, data } = {}, conversationId = null) {
  requireAdd();
  if (!isValidFileName(name)) throw E.invalidParams('invalid_name');
  if (!isMimeType(type)) throw E.invalidParams('invalid_type');
  if (!Buffer.isBuffer(data)) throw E.invalidParams('invalid_params');
  const entry = await filesService.agentAddShared(REALM, { name, type, data });
  logEntry('agent_add', `${AGENT_KEY}/${name}`, data.length, conversationId);
  return entry;
}

/** The existing `agent` file of that name, or null (for the approval barrier's "overwrite" line). */
function existing(name) {
  const found = filesService
    .userListShared(REALM)
    .find((e) => e.author === AGENT_KEY && e.name === name);
  return found ? { size: found.size, type: found.type } : null;
}

module.exports = { access, list, read, add, existing, isTextType, AGENT_KEY, TEXT_LIMIT };
