const { isValidFileName } = require('./file-names');

describe('isValidFileName', () => {
  test('accepts ordinary names, case-sensitively', () => {
    expect(isValidFileName('notes.json')).toBe(true);
    expect(isValidFileName('A.txt')).toBe(true);
    expect(isValidFileName('with spaces and ünïcode.png')).toBe(true);
    expect(isValidFileName('.hidden')).toBe(true);
  });
  test('rejects separators, controls, dots and overlong names', () => {
    expect(isValidFileName('a/b.txt')).toBe(false);
    expect(isValidFileName('a\\b.txt')).toBe(false);
    expect(isValidFileName('a\u0000b')).toBe(false);
    expect(isValidFileName('a\nb')).toBe(false);
    expect(isValidFileName('.')).toBe(false);
    expect(isValidFileName('..')).toBe(false);
    expect(isValidFileName('')).toBe(false);
    expect(isValidFileName('x'.repeat(256))).toBe(false);
    expect(isValidFileName('é'.repeat(128))).toBe(false);
    expect(isValidFileName(42)).toBe(false);
  });
  test('requires NFC', () => {
    expect(isValidFileName('é.txt')).toBe(false);
    expect(isValidFileName('é.txt')).toBe(true);
  });
});
