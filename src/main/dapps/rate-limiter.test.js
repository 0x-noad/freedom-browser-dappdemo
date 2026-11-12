const { RateLimiter } = require('./rate-limiter');

describe('RateLimiter', () => {
  test('allows up to maxCalls per window then reports retryAfterMs', () => {
    const rl = new RateLimiter({ maxCalls: 3, windowMs: 1000 });
    expect(rl.charge('k', 0, 0)).toBeNull();
    expect(rl.charge('k', 0, 10)).toBeNull();
    expect(rl.charge('k', 0, 20)).toBeNull();
    expect(rl.charge('k', 0, 30)).toBe(970);
    expect(rl.charge('other', 0, 30)).toBeNull();
    expect(rl.charge('k', 0, 1000)).toBeNull();
  });
  test('byte budget', () => {
    const rl = new RateLimiter({ maxCalls: 100, maxBytes: 10, windowMs: 1000 });
    expect(rl.charge('k', 6, 0)).toBeNull();
    expect(rl.charge('k', 6, 1)).toBe(999);
    expect(rl.charge('k', 4, 1)).toBeNull();
  });
  test('refund gives back bytes within the window only', () => {
    const rl = new RateLimiter({ maxCalls: 100, maxBytes: 10, windowMs: 1000 });
    expect(rl.charge('k', 8, 0)).toBeNull();
    rl.refund('k', 8, 1);
    expect(rl.charge('k', 8, 2)).toBeNull();
    rl.refund('k', 100, 3); // never below zero
    expect(rl.charge('k', 10, 4)).toBeNull();
    rl.refund('k', 10, 2000); // a later window: nothing to give back
    expect(rl.charge('k', 10, 2001)).toBeNull();
    expect(rl.charge('k', 1, 2002)).toBe(999);
  });
});
