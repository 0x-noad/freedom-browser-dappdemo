/**
 * Per-key budgets for the `window.dapp` dispatcher (SPEC.md §7.12): calls
 * per dapp key per fixed 60 s window, and optionally bytes per window.
 * Over budget the caller rejects `-32005` with `data.retryAfterMs`.
 */

class RateLimiter {
  /**
   * @param {{ windowMs?: number, maxCalls: number, maxBytes?: number }} opts
   */
  constructor({ windowMs = 60000, maxCalls, maxBytes = Infinity }) {
    this.windowMs = windowMs;
    this.maxCalls = maxCalls;
    this.maxBytes = maxBytes;
    this.buckets = new Map();
  }

  _bucket(key, now) {
    let b = this.buckets.get(key);
    if (!b || now - b.start >= this.windowMs) {
      b = { start: now, calls: 0, bytes: 0 };
      this.buckets.set(key, b);
    }
    return b;
  }

  /**
   * Charges one call (and `bytes`) to `key`. Returns null when within
   * budget, or the number of ms until the window resets when over it.
   */
  charge(key, bytes = 0, now = Date.now()) {
    const b = this._bucket(key, now);
    if (b.calls + 1 > this.maxCalls || b.bytes + bytes > this.maxBytes) {
      return Math.max(1, b.start + this.windowMs - now);
    }
    b.calls += 1;
    b.bytes += bytes;
    return null;
  }

  /** Gives back bytes charged for work that did not happen (same window only). */
  refund(key, bytes, now = Date.now()) {
    const b = this.buckets.get(key);
    if (!b || now - b.start >= this.windowMs) return;
    b.bytes = Math.max(0, b.bytes - Math.max(0, bytes || 0));
  }

  reset(key) {
    if (key === undefined) this.buckets.clear();
    else this.buckets.delete(key);
  }
}

module.exports = { RateLimiter };
