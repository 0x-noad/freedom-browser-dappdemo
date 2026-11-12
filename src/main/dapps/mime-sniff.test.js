const { sniff, checkDeclaredType, matchesAnyPattern } = require('./mime-sniff');

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64'
);

describe('sniff', () => {
  test('recognises common signatures', () => {
    expect(sniff(PNG)).toBe('image/png');
    expect(sniff(Buffer.from('%PDF-1.4'))).toBe('application/pdf');
    expect(sniff(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniff(Buffer.from('GIF89a'))).toBe('image/gif');
    expect(sniff(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP')]))).toBe(
      'image/webp'
    );
    expect(sniff(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe('application/zip');
    expect(sniff(Buffer.from('wOF2'))).toBe('font/woff2');
    expect(sniff(Buffer.from('{"a":1}'))).toBeNull();
    expect(sniff(Buffer.alloc(0))).toBeNull();
  });
  test('text that starts like a BMP, EXE or TrueType header is still text', () => {
    expect(sniff(Buffer.from('true'))).toBeNull();
    expect(sniff(Buffer.from('true story, no font here'))).toBeNull();
    expect(sniff(Buffer.from('BMW review'))).toBeNull();
    expect(sniff(Buffer.from('MZ is a text prefix'))).toBeNull();
    // The real headers carry NUL bytes within the first 16.
    expect(
      sniff(Buffer.concat([Buffer.from('true'), Buffer.from([0, 4, 0, 64, 0, 2, 0, 0])]))
    ).toBe('font/ttf');
    expect(sniff(Buffer.concat([Buffer.from('BM'), Buffer.from([54, 0, 0, 0, 0, 0, 0, 0])]))).toBe(
      'image/bmp'
    );
    expect(
      sniff(Buffer.concat([Buffer.from('MZ'), Buffer.from([0x90, 0, 3, 0, 0, 0, 4, 0])]))
    ).toBe('application/x-msdownload');
    expect(checkDeclaredType('application/json', Buffer.from('true'))).toEqual({
      ok: true,
      type: 'application/json',
    });
  });
});

describe('checkDeclaredType', () => {
  test('matching declaration passes and is lowercased', () => {
    expect(checkDeclaredType('Image/PNG', PNG)).toEqual({ ok: true, type: 'image/png' });
  });
  test('alias passes', () => {
    expect(checkDeclaredType('image/jpg', Buffer.from([0xff, 0xd8, 0xff, 0xe0])).ok).toBe(true);
  });
  test('contradiction is type_mismatch', () => {
    expect(checkDeclaredType('image/jpeg', PNG)).toMatchObject({
      ok: false,
      reason: 'type_mismatch',
    });
    expect(checkDeclaredType('text/plain', PNG)).toMatchObject({
      ok: false,
      reason: 'type_mismatch',
    });
    expect(checkDeclaredType('image/png', Buffer.from('hello'))).toMatchObject({
      ok: false,
      reason: 'type_mismatch',
    });
  });
  test('text and unknown types are stored as declared', () => {
    expect(checkDeclaredType('text/plain', Buffer.from('hello')).ok).toBe(true);
    expect(checkDeclaredType('application/json', Buffer.from('{}')).ok).toBe(true);
    expect(checkDeclaredType('application/octet-stream', Buffer.alloc(10)).ok).toBe(true);
    expect(checkDeclaredType('application/x-my-format', Buffer.from('xyz')).ok).toBe(true);
    expect(checkDeclaredType('image/svg+xml', Buffer.from('<svg/>')).ok).toBe(true);
  });
  test('invalid MIME strings are invalid_type', () => {
    expect(checkDeclaredType('nope', Buffer.from('x'))).toEqual({
      ok: false,
      reason: 'invalid_type',
    });
    expect(checkDeclaredType('', Buffer.from('x'))).toEqual({ ok: false, reason: 'invalid_type' });
  });
});

describe('matchesAnyPattern', () => {
  test('family and exact patterns', () => {
    expect(matchesAnyPattern('image/png', ['image/*'])).toBe(true);
    expect(matchesAnyPattern('image/png', ['image/jpeg'])).toBe(false);
    expect(matchesAnyPattern('application/json', ['image/*', 'application/json'])).toBe(true);
    expect(matchesAnyPattern('text/plain', [])).toBe(true);
    expect(matchesAnyPattern('text/plain', undefined)).toBe(true);
  });
});
