const { E, toWire, DappError, CODES } = require('./errors');

describe('dapp errors', () => {
  test('builds the wire shape', () => {
    expect(E.unauthorized('disabled').toJSON()).toEqual({
      code: 4100,
      message: 'Not authorized',
      data: { reason: 'disabled' },
    });
    expect(E.quota('file_too_large', 10, 20).toJSON()).toEqual({
      code: 4300,
      message: 'Quota exceeded: file_too_large',
      data: { reason: 'file_too_large', limit: 10, actual: 20 },
    });
    expect(E.unknownMethod('x_y').toJSON()).toEqual({ code: 4200, message: 'Unknown method: x_y' });
    expect(E.rateLimited(5).data).toEqual({ retryAfterMs: 5 });
  });
  test('toWire wraps foreign errors as internal', () => {
    // The host's own failure text (paths, stack) never reaches a page.
    expect(toWire(new Error('boom'))).toEqual({ code: CODES.INTERNAL, message: 'Internal error' });
    expect(toWire(new DappError(4409, undefined, { reason: 'exists' }))).toEqual({
      code: 4409,
      message: 'Conflict',
      data: { reason: 'exists' },
    });
  });
});
