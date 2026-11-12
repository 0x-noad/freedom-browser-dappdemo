/**
 * Error helpers for the `window.dapp` surface (SPEC.md §7.13).
 *
 * Every error that crosses the wire is `{ code, message, data? }`. Numeric
 * codes are core-only; providers add `data.reason` strings. The helpers here
 * build plain objects (not Error instances) so they survive structured clone
 * unchanged; the page shim turns them back into Error instances.
 */

const CODES = Object.freeze({
  USER_REJECTED: 4001,
  UNAUTHORIZED: 4100,
  UNKNOWN_METHOD: 4200,
  QUOTA: 4300,
  CONFLICT: 4409,
  UNAVAILABLE: 4900,
  INVALID_PARAMS: -32602,
  RATE_LIMITED: -32005,
  INTERNAL: -32603,
});

const DEFAULT_MESSAGES = Object.freeze({
  4001: 'The user rejected the request',
  4100: 'Not authorized',
  4200: 'Unknown method',
  4300: 'Quota exceeded',
  4409: 'Conflict',
  4900: 'Provider unavailable',
  '-32602': 'Invalid params',
  '-32005': 'Rate limited',
  '-32603': 'Internal error',
});

class DappError extends Error {
  constructor(code, message, data) {
    super(message || DEFAULT_MESSAGES[String(code)] || 'Error');
    this.name = 'DappError';
    this.code = code;
    if (data !== undefined) this.data = data;
  }

  toJSON() {
    const out = { code: this.code, message: this.message };
    if (this.data !== undefined) out.data = this.data;
    return out;
  }
}

function dappError(code, reason, extra, message) {
  const data = reason || extra ? { ...(reason ? { reason } : {}), ...(extra || {}) } : undefined;
  return new DappError(code, message, data);
}

const E = {
  userRejected: (reason = 'user_rejected', extra) => dappError(CODES.USER_REJECTED, reason, extra),
  unauthorized: (reason = 'unauthorized', extra) => dappError(CODES.UNAUTHORIZED, reason, extra),
  unknownMethod: (method) =>
    dappError(CODES.UNKNOWN_METHOD, undefined, undefined, `Unknown method: ${method}`),
  quota: (reason, limit, actual) =>
    dappError(CODES.QUOTA, reason, { limit, actual }, `Quota exceeded: ${reason}`),
  conflict: (reason) => dappError(CODES.CONFLICT, reason, undefined, `Conflict: ${reason}`),
  unavailable: (reason, extra) => dappError(CODES.UNAVAILABLE, reason, extra),
  invalidParams: (reason, extra, message) =>
    dappError(CODES.INVALID_PARAMS, reason, extra, message || `Invalid params: ${reason}`),
  rateLimited: (retryAfterMs) =>
    dappError(CODES.RATE_LIMITED, undefined, { retryAfterMs }, 'Rate limited'),
  internal: (reason, message, extra) =>
    dappError(CODES.INTERNAL, reason, extra, message || DEFAULT_MESSAGES['-32603']),
};

/** Serialise any thrown value into the wire shape. */
function toWire(err) {
  if (err && typeof err.code === 'number' && typeof err.message === 'string') {
    const out = { code: err.code, message: err.message };
    if (err.data !== undefined) out.data = err.data;
    return out;
  }
  // Anything else is the host's own failure: its text (paths, stack) stays in the log.
  return { code: CODES.INTERNAL, message: DEFAULT_MESSAGES['-32603'] };
}

module.exports = { CODES, DappError, dappError, E, toWire };
