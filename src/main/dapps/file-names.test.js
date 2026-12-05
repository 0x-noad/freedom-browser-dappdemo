const { isValidFileName, toValidFileName } = require('./file-names');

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
  test('rejects names that read differently from what they are', () => {
    expect(isValidFileName('report\u202etxt.exe')).toBe(false); // bidi override
    expect(isValidFileName('a\u200bb.txt')).toBe(false); // zero-width space
    expect(isValidFileName('\ufeffnotes.txt')).toBe(false); // BOM / zero-width no-break space
    expect(isValidFileName('a\u2028b')).toBe(false); // line separator
    expect(isValidFileName('a\u2066b\u2069')).toBe(false); // bidi isolates
    expect(isValidFileName('a\u0085b')).toBe(false); // C1 control
    expect(isValidFileName('   ')).toBe(false);
    expect(isValidFileName('\u00a0')).toBe(false);
    // Joiners are part of emoji sequences and stay allowed.
    expect(isValidFileName('👩\u200d💻.png')).toBe(true);
    expect(isValidFileName('constructor')).toBe(true);
    expect(isValidFileName('__proto__')).toBe(true);
  });
  test('requires NFC', () => {
    expect(isValidFileName('é.txt')).toBe(false);
    expect(isValidFileName('é.txt')).toBe(true);
  });
});

describe('toValidFileName: a name the host takes from outside, made one the pool takes', () => {
  test('a name that is valid already is kept', () => {
    for (const name of ['Text', 'seed-list.json', '👩\u200d💻.png', 'constructor'])
      expect(toValidFileName(name)).toBe(name);
  });
  test('the last part of a path; what a name may not hold is taken out; composed', () => {
    expect(toValidFileName('notes/2026/readme.md')).toBe('readme.md');
    expect(toValidFileName('C:\\docs\\plan.txt')).toBe('plan.txt');
    expect(toValidFileName('site/')).toBe('site');
    expect(toValidFileName('  a\u2028b\u0000\u202e.txt ')).toBe('ab.txt');
    expect(toValidFileName('e\u0301.txt')).toBe('\u00e9.txt');
  });
  test('cut to the length a name may have, by whole characters', () => {
    const long = toValidFileName('é'.repeat(200));
    expect(Buffer.byteLength(long, 'utf8')).toBe(254);
    expect(isValidFileName(long)).toBe(true);
    expect(isValidFileName(toValidFileName(`${'x'.repeat(254)} y`))).toBe(true);
  });
  test('nothing left of it: no name', () => {
    for (const none of ['', '   ', '/', '..', 'a/..', '\u200b', null, 42]) expect(toValidFileName(none)).toBe('');
  });
});
