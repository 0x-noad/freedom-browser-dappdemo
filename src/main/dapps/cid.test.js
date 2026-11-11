const { cidOf, CHUNK } = require('./cid');

describe('cidOf', () => {
  test('empty bytes give the known raw CIDv1', () => {
    expect(cidOf(Buffer.alloc(0))).toBe(
      'bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku'
    );
  });

  test('"hello world" gives the known raw CIDv1 (ipfs add --cid-version 1)', () => {
    expect(cidOf(Buffer.from('hello world'))).toBe(
      'bafkreifzjut3te2nhyekklss27nh3k72ysco7y32koao5eei66wof36n5e'
    );
  });

  test('a file of exactly one chunk is raw; one byte more is dag-pb', () => {
    expect(cidOf(Buffer.alloc(CHUNK, 1)).startsWith('bafkrei')).toBe(true);
    const big = cidOf(Buffer.alloc(CHUNK + 1, 1));
    expect(big.startsWith('bafybei')).toBe(true);
  });

  test('is deterministic and content-sensitive', () => {
    const a = Buffer.alloc(CHUNK * 3 + 17, 2);
    const b = Buffer.from(a);
    b[CHUNK + 5] = 3;
    expect(cidOf(a)).toBe(cidOf(a));
    expect(cidOf(a)).not.toBe(cidOf(b));
  });

  test('Uint8Array input is accepted', () => {
    expect(cidOf(new Uint8Array([104, 101, 108, 108, 111, 32, 119, 111, 114, 108, 100]))).toBe(
      cidOf(Buffer.from('hello world'))
    );
  });
});
