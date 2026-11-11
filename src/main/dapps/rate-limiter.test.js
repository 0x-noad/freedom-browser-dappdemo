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
});
